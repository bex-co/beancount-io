import type Koa from "koa";
import bodyParser from "koa-bodyparser";
import {
  MCP_ENDPOINT_PATH,
  mcpBodyParseFailure,
} from "@/features/ai-agent/api/mcp-route";
import { isV1Path, writeV1Error } from "@/server/rest/v1-envelope";
import { ErrorCategory } from "@/shared/errors";
import {
  holdsPrototypeKey,
  PROTOTYPE_KEY_REFUSAL,
} from "@/shared/prototype-key";

/** The JSON body cap, and how an over-cap MCP refusal names it. */
const JSON_LIMIT = { bytes: "2mb", label: "2 MiB" } as const;

/** A body the parser refused, carried past koa-bodyparser's own handling. */
class BodyParseFailure extends Error {
  constructor(readonly cause: Error & { status?: number; body?: unknown }) {
    super(cause.message);
  }
}

/**
 * `Content-Encoding` names Brotli, alone or anywhere in a list of encodings.
 *
 * koa-bodyparser hands such a body to zlib's Brotli decoder (via co-body and
 * inflation) before anyone has authenticated. CVE-2026-111497 was an
 * out-of-bounds write in exactly that decoder; patching Node closes it, and
 * this keeps the next decoder bug off the unauthenticated surface too. No
 * client of ours compresses a request body with Brotli — git gzips large
 * upload-pack requests, so gzip and deflate stay accepted.
 */
const BROTLI_ENCODING = /(^|,)\s*br\s*(,|$)/i;

/** GraphQL's one endpoint, where Apollo answers its own refusals in JSON. */
const GRAPHQL_ENDPOINT_PATH = "/api-gateway";

/** Whether a refused body is JSON the parser turned away for a `__proto__` key. */
function refusedForPrototypeKey(cause: { body?: unknown }): boolean {
  if (typeof cause.body !== "string") return false;
  try {
    return holdsPrototypeKey(JSON.parse(cause.body));
  } catch {
    return false;
  }
}

/** What a refused body was, in words a caller can act on. */
function describeBodyFailure(
  status: number,
  cause: Error & { body?: unknown },
): string {
  if (status === 413) {
    return `The request body exceeds the ${JSON_LIMIT.label} limit`;
  }
  if (status === 415) return cause.message;
  if (refusedForPrototypeKey(cause)) {
    return `The request body ${PROTOTYPE_KEY_REFUSAL}`;
  }
  return `The request body is not a JSON object: ${cause.message}`;
}

function brotliBodyRefusal(): BodyParseFailure {
  return new BodyParseFailure(
    Object.assign(new Error("Brotli-encoded request bodies are not accepted"), {
      status: 415,
      expose: true,
    }),
  );
}

/**
 * The application's one body parser.
 *
 * Two paths are special. oidc-provider's core routes parse their own body from
 * the raw stream, so they are skipped. And a body the parser cannot read on
 * the MCP endpoint is answered as a JSON-RPC error rather than with Koa's
 * plain-text `Bad Request`: that endpoint speaks JSON-RPC to clients that
 * parse every response as JSON, and the refusal happened here, before the
 * route that knows that ever ran (w5/048). Every other path keeps the parser's
 * own error, translated by whatever error middleware sits above it.
 *
 * A Brotli-encoded body is refused on every path, the OIDC core included,
 * before any decoder sees it.
 */
export function bodyParserMiddleware(): Koa.Middleware {
  const parse = bodyParser({
    // A 1 MiB file needs ~1.4 MiB as base64, plus the request envelope.
    // Explicit file-write boundaries enforce the separate decoded-byte cap.
    jsonLimit: JSON_LIMIT.bytes,
    formLimit: "56kb",
    // koa-bodyparser carries on to the next middleware after `onerror`
    // returns, so the failure is thrown to stop the request here.
    onerror: (error) => {
      throw new BodyParseFailure(error);
    },
  });
  return async (ctx, next) => {
    // @koa/router matches static paths case-insensitively and accepts one
    // optional trailing slash (w31-routine/618).
    const lowerPath = ctx.path.toLowerCase();
    // Interaction routes (/interaction/*) still need bodyParser — our handlers
    // read ctx.request.body there.
    const isOidcCore =
      lowerPath.startsWith("/api-gateway/oauth/") &&
      !lowerPath.startsWith("/api-gateway/oauth/interaction/");
    try {
      if (BROTLI_ENCODING.test(ctx.get("Content-Encoding"))) {
        throw brotliBodyRefusal();
      }
      if (isOidcCore) return await next();
      // Type cast: root @types/koa and @koa/router's bundled copy are
      // structurally incompatible
      return await parse(ctx as unknown as Parameters<typeof parse>[0], next);
    } catch (error) {
      if (!(error instanceof BodyParseFailure)) throw error;
      const status = error.cause.status ?? 400;
      // The REST and GraphQL surfaces answer every refusal in JSON, and this
      // one happens before either sees the request (w1/222).
      if (isV1Path(ctx.path)) {
        writeV1Error(
          ctx,
          status,
          status === 400
            ? ErrorCategory.VALIDATION_FAILED
            : ErrorCategory.BAD_USER_INPUT,
          describeBodyFailure(status, error.cause),
        );
        return;
      }
      const normalizedPath = lowerPath.replace(/\/$/, "");
      if (normalizedPath === GRAPHQL_ENDPOINT_PATH) {
        ctx.status = status;
        ctx.body = {
          errors: [
            {
              message: describeBodyFailure(status, error.cause),
              extensions: { code: "BAD_REQUEST" },
            },
          ],
        };
        return;
      }
      if (normalizedPath !== MCP_ENDPOINT_PATH) throw error.cause;
      ctx.status = status;
      ctx.body = mcpBodyParseFailure(
        error.cause.body,
        ctx.status === 413 ? JSON_LIMIT.label : undefined,
      );
    }
  };
}
