import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { Context, Middleware } from "koa";
import {
  isForeignPageRequest,
  type CredentialedOriginConfig,
} from "@/server/api/allowed-origin";

const gzipAsync = promisify(gzip);

/** Below this an answer fits in one packet, so gzip would save no time. */
export const GZIP_MIN_BYTES = 1024;

/** Text that shrinks. Archives and pictures are compressed already. */
const TEXT_TYPE = /^(?:text\/|application\/(?:[\w.-]+\+)?(?:json|xml)$)/;

/** Whether the client would rather have gzip than the plain bytes. */
export function prefersGzip(ctx: Pick<Context, "acceptsEncodings">): boolean {
  return ctx.acceptsEncodings("gzip", "identity") === "gzip";
}

/**
 * The bytes Koa would send for a body that is complete, or undefined for a
 * stream (an archive, a Git answer), which passes through as it comes.
 */
function completeBody(body: unknown): string | Buffer | undefined {
  if (typeof body === "string" || Buffer.isBuffer(body)) return body;
  const isPlainJson =
    Array.isArray(body) ||
    Object.prototype.toString.call(body) === "[object Object]";
  const isStream = typeof (body as { pipe?: unknown })?.pipe === "function";
  return isPlainJson && !isStream ? JSON.stringify(body) : undefined;
}

/**
 * Gzips large text answers here, not only at the edge: the link between the
 * two carried about 100 KB a second, so a client waited for the uncompressed
 * size whatever it accepted (w31-routine/790).
 *
 * Only a complete `ctx.body` is compressed. What writes to `ctx.res` itself is
 * left alone: the OAuth provider's token answers and Ask's live stream. The MCP
 * route compresses its own events (`mcp-gzip.ts`).
 *
 * BREACH reads a secret from the lengths of many compressed answers that hold
 * it beside text the attacker picks, so the attacker has to make the victim's
 * browser ask again and again. Such a request comes from a page of another
 * site, and its answer is not compressed here. Everything else is asked for by
 * the user's own client, and a credential in an answer (a sign-in, a new API
 * key) is new each time.
 */
export function compressionMiddleware(
  config: CredentialedOriginConfig,
): Middleware {
  return async (ctx, next) => {
    await next();
    if (
      ctx.respond === false ||
      !TEXT_TYPE.test(ctx.type) ||
      ctx.response.get("Content-Encoding")
    )
      return;
    ctx.vary("Accept-Encoding");
    if (!prefersGzip(ctx) || isForeignPageRequest(ctx, config)) return;
    const body = completeBody(ctx.body);
    if (body === undefined || Buffer.byteLength(body) < GZIP_MIN_BYTES) return;
    ctx.body = await gzipAsync(body);
    ctx.set("Content-Encoding", "gzip");
  };
}
