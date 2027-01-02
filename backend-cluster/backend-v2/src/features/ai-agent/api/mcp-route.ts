import type { ServerResponse } from "node:http";
import Router from "@koa/router";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MAX_BATCH_SIZE } from "@modelcontextprotocol/sdk/server/requestBody.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isJsonContentType } from "@modelcontextprotocol/sdk/shared/mediaType.js";
import {
  CancelledNotificationSchema,
  ErrorCode,
  isJSONRPCRequest,
  type JSONRPCErrorResponse,
  JSONRPCMessageSchema,
  JSONRPCNotificationSchema,
  JSONRPCRequestSchema,
  type RequestId,
} from "@modelcontextprotocol/sdk/types.js";
import { ZodError } from "zod";
import { logger } from "@/shared/logger";
import {
  holdsPrototypeKey,
  PROTOTYPE_KEY_REFUSAL,
} from "@/shared/prototype-key";
import { type AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import { OAUTH_CONFIG } from "@/features/oauth/utils/oauth-config";
import { isAllowedOrigin } from "@/server/api/allowed-origin";
import { requestPlatform } from "@/server/api/request-platform";
import type { McpRequestContext } from "./mcp-context";
import { API_SCOPES, resolveIdentity } from "@/server/api/identity";
import { setRouteRateLimitPolicy } from "@/server/api/rate-limit";
import { requestOpId } from "@/server/api/rest-op-id";
import { prefersGzip } from "@/server/middleware/compression-middleware";
import { envelopeFromThrown, McpRequestFailure } from "./mcp-errors";
import { gzipEventStream } from "./mcp-gzip";
import { mcpRateLimitPolicy } from "./mcp-rate-policy";

const mcpLogger = logger.child({ module: "mcp-handler" });

type JsonRpcError = JSONRPCErrorResponse["error"];

/** w6/002's answer for a body that is not JSON-RPC messages. */
const INVALID_REQUEST: JsonRpcError = {
  code: ErrorCode.InvalidRequest,
  message: "Invalid Request: the body must contain valid JSON-RPC messages",
};

/**
 * The answer for a JSON-RPC batch over the transport's cap. Each message in a
 * batch is charged as if it were posted alone (w31-routine/477), so splitting
 * one costs nothing extra.
 */
const BATCH_TOO_LARGE: JsonRpcError = {
  code: ErrorCode.InvalidRequest,
  message: `Invalid Request: a batch must not exceed ${MAX_BATCH_SIZE} messages; send the rest in another request, or one message per request`,
};

/** What to do about a malformed `params._meta`; the message names the field. */
const META_HINT =
  "`params._meta` must be a JSON object, and a `progressToken` in it a string or an integer. Omit `_meta`, or the key, when there is nothing to send.";

/** What to do about a `params` that is not an object (w31-routine/664). */
const PARAMS_HINT =
  "MCP takes `params` as a JSON object of named fields, not a by-position array. Omit `params` when there is nothing to send.";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A message whose one fault is its `params` (w31-routine/664) or its
 * `params._meta` (w31-routine/474).
 *
 * `JSONRPCMessageSchema` checks more than the JSON-RPC envelope: it also types
 * `params` (an object, though JSON-RPC allows a by-position array) and
 * `params._meta` (an object, its `progressToken` a string or an integer). So a
 * well-formed request with either of another shape was refused as a body that
 * is not JSON-RPC at all, `-32600` with `id: null`, although its id is
 * readable and the spec says an error answers it. The message without the
 * field decides: when that is a valid request or notification, the field is
 * the only fault. `stripped` is then what the transport accepts, and `refusal`
 * is the `-32602` `BAD_USER_INPUT` answer naming the field. A notification's
 * refusal answers its whole body, so in a batch its field leads with its index
 * there.
 */
function paramsFault(
  message: unknown,
  batchIndex: number | undefined,
):
  | { stripped: object; id: RequestId | undefined; refusal: JsonRpcError }
  | undefined {
  if (!isObject(message) || !("params" in message)) return undefined;
  let stripped: Record<string, unknown>;
  let hint: string;
  if (!isObject(message.params)) {
    const { params: _, ...rest } = message;
    stripped = rest;
    hint = PARAMS_HINT;
  } else if ("_meta" in message.params) {
    const { _meta: _, ...params } = message.params;
    stripped = { ...message, params };
    hint = META_HINT;
  } else return undefined;
  const request = JSONRPCRequestSchema.safeParse(stripped);
  if (
    !request.success &&
    !JSONRPCNotificationSchema.safeParse(stripped).success
  )
    return undefined;
  const schema = request.success
    ? JSONRPCRequestSchema
    : JSONRPCNotificationSchema;
  const issues = schema.safeParse(message).error?.issues;
  if (!issues) return undefined;
  const member =
    request.success || batchIndex === undefined ? [] : [`[${batchIndex}]`];
  const failure = new McpRequestFailure({
    ...envelopeFromThrown(
      new ZodError(
        issues.map((issue) => ({ ...issue, path: [...member, ...issue.path] })),
      ),
    ),
    hint,
  });
  return {
    stripped,
    id: request.data?.id,
    refusal: {
      code: failure.code,
      message: failure.message,
      data: failure.data,
    },
  };
}

/**
 * Check a POST body before the transport sees it.
 *
 * The transport would answer a body that fails `JSONRPCMessageSchema` with
 * `-32700`, the code for text that is not JSON, so the route answers it here.
 * A body that is not JSON-RPC messages gets `-32600` with `id: null` (w6/002),
 * and so does a batch over the transport's cap, before any member is read
 * (w31-routine/477). A request whose only fault is its `params` or its
 * `params._meta` is passed on without it, with its `-32602` refusal in
 * `refusals` for `answerParamsFaults` to send on its own id. A notification
 * with one has no id to answer, so its body is refused here with that `-32602`
 * and `id: null` (w31-routine/474, w31-routine/664).
 */
function checkBody(
  body: unknown,
):
  | { refuse: JsonRpcError }
  | { body: unknown; refusals: Map<RequestId, JsonRpcError> } {
  const batch = Array.isArray(body);
  const members: unknown[] = batch ? body : [body];
  // JSON-RPC 2.0 §6: an empty batch is an Invalid Request (the transport
  // would answer it with 202, as if it carried only notifications).
  if (members.length === 0) return { refuse: INVALID_REQUEST };
  // The transport refuses a batch over its cap too, but only after this
  // function has schema-checked every member: a 2 MiB body of ~45,000 pings
  // held the event loop for ~120 ms for one unit of budget. Refused first,
  // it costs the JSON parse (w31-routine/477).
  if (members.length > MAX_BATCH_SIZE) return { refuse: BATCH_TOO_LARGE };
  const refusals = new Map<RequestId, JsonRpcError>();
  let unanswerable: JsonRpcError | undefined;
  const accepted = members.map((message, index) => {
    if (JSONRPCMessageSchema.safeParse(message).success) return message;
    const fault = paramsFault(message, batch ? index : undefined);
    if (!fault) return undefined;
    if (fault.id === undefined) unanswerable ??= fault.refusal;
    else refusals.set(fault.id, fault.refusal);
    return fault.stripped;
  });
  if (accepted.includes(undefined)) return { refuse: INVALID_REQUEST };
  if (unanswerable) return { refuse: unanswerable };
  return { body: batch ? accepted : accepted[0], refusals };
}

/**
 * Answer each request `checkBody` refused for its `params` or `_meta` on its
 * own id, instead of dispatching it. The transport has already accepted the
 * body, checked the protocol version and opened the request's stream, so the
 * answer leaves the way every other error does, and the rest of a batch still
 * runs.
 */
function answerParamsFaults(
  transport: StreamableHTTPServerTransport,
  refusals: Map<RequestId, JsonRpcError>,
): void {
  if (refusals.size === 0) return;
  const dispatch = transport.onmessage;
  transport.onmessage = (message, extra) => {
    if (isJSONRPCRequest(message)) {
      const refusal = refusals.get(message.id);
      if (refusal) {
        transport
          .send({ jsonrpc: "2.0", id: message.id, error: refusal })
          .catch((err: unknown) =>
            mcpLogger.error("MCP params refusal was not sent", {
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return;
      }
    }
    dispatch?.(message, extra);
  };
}

/**
 * Builds the one MCP registry for a request's caller. Injected rather than
 * imported: the registry is assembled by the composition root, from this
 * feature's `MCP_TOOLS` fragment and with the scope gate wrapped round each
 * handler, and a feature that reached back into the root to get it would put a
 * cycle where the whole point is that there is none (ADR 0006 D1/参考实现 2).
 */
export type McpServerFactory = (toolCtx: McpRequestContext) => McpServer;

/**
 * The scopes a client needs here, named in every 401 (w31-routine/446). The
 * MCP authorization spec says a server SHOULD send `scope` (RFC 6750 §3), and
 * a client that follows it requests what the challenge names before it reads
 * `scopes_supported`. A client that skipped both sent no scope at all. This is
 * the set the protected-resource metadata advertises, so either way a host
 * gets the same grant, refresh token included: a narrower set would leave it
 * without write access, and nothing here asks for more scope later.
 */
const CHALLENGE_SCOPE = [
  ...OAUTH_CONFIG.dynamicRegistration.scopePrefix,
  ...API_SCOPES,
].join(" ");

/**
 * Refuse the request the way the MCP authorization spec expects: 401 carrying
 * the RFC 9728 pointer to our protected-resource metadata, which is how an
 * unauthenticated client discovers the authorization server, and the scopes to
 * request there. Every refusal that means "get a proper token" goes through
 * here so the hint is never dropped.
 */
export function refuseUnauthenticated(
  ctx: Router.RouterContext,
  config: AppConfig,
): void {
  // A bearer that was presented and rejected is `invalid_token` (RFC 6750
  // §3.1), so the client knows to refresh or replace it rather than read the
  // refusal as "no credential sent" (w1/206). No credential, or a browser
  // session, keeps the plain challenge.
  const rejectedBearer = /^Bearer\s+\S/i.test(ctx.get("Authorization"));
  ctx.set(
    "WWW-Authenticate",
    `Bearer ${rejectedBearer ? 'error="invalid_token", ' : ""}resource_metadata="${config.oauth.issuer}/.well-known/oauth-protected-resource", scope="${CHALLENGE_SCOPE}"`,
  );
  ctx.status = 401;
  ctx.body = { error: "unauthorized" };
}

async function handleMcpRequest(
  ctx: Router.RouterContext,
  layers: AppLayers,
  config: AppConfig,
  buildMcpServer: McpServerFactory,
): Promise<void> {
  // Authentication itself happens in the one shared gate (ADR 0006 D2); this
  // route only decides what an unacceptable MCP credential looks like on the
  // wire. Browser sessions are deliberately not an MCP credential — MCP clients
  // are agents that completed the OAuth ceremony — so a session is refused the
  // same way as no credential at all, discovery hint included, which is what
  // lets a browser-hosted client go get a real token.
  const identity = await resolveIdentity(ctx, layers.database, config, {
    oauthResource: OAUTH_CONFIG.resourceBindings.mcp,
  });
  if (!identity || identity.method === "session") {
    refuseUnauthenticated(ctx, config);
    return;
  }

  // The MCP transport spec: a present `Origin` that is not trusted MUST get
  // 403 (DNS-rebinding defence). Requests without `Origin` (native and
  // server-side clients) are untouched. This runs after the credential gate so
  // an anonymous caller still gets the 401 discovery hint whatever it sends.
  const origin = ctx.get("Origin");
  if (origin && !isAllowedOrigin(origin, config)) {
    ctx.status = 403;
    ctx.body = {
      jsonrpc: "2.0",
      error: { code: -32000, message: "Forbidden: untrusted Origin" },
      id: null,
    };
    return;
  }

  // Every method but POST is refused here, before any transport exists.
  //
  // This endpoint is stateless (`sessionIdGenerator: undefined`, below): the
  // server and transport are built per request and thrown away, so there is no
  // session for a standalone SSE stream to belong to and no server-initiated
  // message that could ever reach one. The transport does not know that, and
  // answers GET by opening a stream it holds open forever — and because
  // `handleRequest` only resolves once that stream ends, the `finally` that
  // closes the server never runs. The observed result was a 200
  // `text/event-stream` that sent nothing and never closed, one leaked
  // McpServer per connection.
  //
  // 405 is what the Streamable HTTP spec prescribes for both: for GET when the
  // server offers no stream at this endpoint, and for DELETE when it does not
  // let clients terminate sessions. The routes stay registered so the answer
  // comes from here rather than from `allowedMethods()`, which would skip
  // authentication and hand an unauthenticated caller the same 405.
  if (ctx.method !== "POST") {
    ctx.set("Allow", "POST");
    ctx.status = 405;
    ctx.body = {
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message:
          "Method Not Allowed: this MCP endpoint is stateless and serves POST only",
      },
      id: null,
    };
    return;
  }

  // The SDK labels a schema-invalid parsed JSON value as a parse error.
  // Classify it after authentication without preempting media refusals.
  // Empty/unparsed bodies and duplicate Content-Type headers stay with the
  // transport: Koa sees only the first Content-Type, while the SDK joins them.
  const accept = ctx.get("Accept");
  const contentTypeCount = ctx.req.rawHeaders.filter(
    (header, index) =>
      index % 2 === 0 && header.toLowerCase() === "content-type",
  ).length;
  let body: unknown = ctx.request.body;
  let paramsRefusals = new Map<RequestId, JsonRpcError>();
  if (
    ctx.request.rawBody?.length > 0 &&
    contentTypeCount === 1 &&
    accept.includes("application/json") &&
    accept.includes("text/event-stream") &&
    isJsonContentType(ctx.get("Content-Type"))
  ) {
    const checked = checkBody(body);
    if ("refuse" in checked) {
      ctx.status = 400;
      ctx.body = { jsonrpc: "2.0", error: checked.refuse, id: null };
      return;
    }
    ({ body, refusals: paramsRefusals } = checked);
  }

  const toolCtx: McpRequestContext = {
    platform: requestPlatform(ctx.headers, identity, config),
    services: {
      ledgerShell: layers.services.ledgerShell,
      ledgerRepo: layers.services.ledgerRepo,
      ledgerData: layers.services.ledgerData,
      ledgerFinance: layers.services.ledgerFinance,
      ledgerJournal: layers.services.ledgerJournal,
      ledgerAccount: layers.services.ledgerAccount,
      plaidItem: layers.services.plaidItem,
      plaidSync: layers.services.plaidSync,
    },
    identity,
    ledgerId: identity.ledgerScope,
    llmService: layers.services.llm,
    socialService: layers.services.userProfile,
    feedService: layers.services.feed,
    accountService: layers.services.account,
    assetStorage: layers.services.assetStorage,
    ledgerEntryService: layers.services.ledgerEntry,
    ledgerReceiptWorkflow: layers.workflows.ledgerReceipt,
    legacyEntryWorkflow: layers.workflows.legacyEntry,
    ledgerWorkflow: layers.workflows.ledger,
    ledgerAssetService: layers.services.ledgerAsset,
    ledgerArchiveService: layers.services.ledgerArchive,
    pullRequestWorkflow: layers.workflows.pullRequest,
    commitsService: layers.services.commits,
    collaboratorsWorkflow: layers.workflows.ledgerCollaborators,
  };

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  const server = buildMcpServer(toolCtx);
  // Cancellation is accepted and ignored (w31-routine/473). This endpoint never
  // stops a call it has started: handlers take no signal, and aborting a write
  // after it commits would make a retry write it twice (w23-routine/m34). The
  // SDK's default handler aborts the named request anyway, and a request it
  // aborted runs to completion and has its result dropped. Only a cancellation
  // batched with its request reaches the server running it, and there the
  // dropped result left the transport waiting on a response that never came:
  // the stream sent keep-alives until the client hung up, so the `finally`
  // below never closed the server, and a cancelled write committed unreported.
  // The spec lets a receiver ignore a cancellation for a request that cannot
  // be cancelled, and tells the sender to ignore a late response.
  server.server.setNotificationHandler(CancelledNotificationSchema, () => {});

  try {
    await server.connect(transport);
    answerParamsFaults(transport, paramsRefusals);
    ctx.vary("Accept-Encoding");
    ctx.respond = false;
    const res = ctx.res as ServerResponse;
    // ctx.request.body requires koa-bodyparser (or equivalent) middleware
    // upstream; `body` is it, less any `params` or `_meta` `checkBody` refused.
    await transport.handleRequest(
      ctx.req,
      prefersGzip(ctx) ? gzipEventStream(res) : res,
      body,
    );
  } catch (err) {
    mcpLogger.error("MCP request failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    if (!ctx.res.headersSent) {
      ctx.res.writeHead(500, { "Content-Type": "application/json" });
      ctx.res.end(JSON.stringify({ error: "Internal server error" }));
    }
  } finally {
    await server.close();
  }
}

/** The one spelling of this endpoint's path; everything else derives from it. */
export const MCP_ENDPOINT_PATH = "/api-gateway/mcp";

/**
 * The JSON-RPC answer for a request body the HTTP body parser refused.
 *
 * The parser runs before this route, so a body it cannot read never reaches
 * the transport, which is what would otherwise say so in JSON-RPC. `-32700`
 * is the spec's code for text that is not JSON; `-32600` for JSON that is not
 * a request — a bare scalar, or a body past the size limit. `id` is null
 * because no request was read to take one from. A body refused for its size
 * says so, with `sizeLimit`: "could not be read" read like a bug in the
 * client, not a cap to split a batch under (w23-routine/073). A request
 * refused for a `__proto__` key is still a request: it is told about the key
 * and answered on its own id (w31-routine/663).
 */
export function mcpBodyParseFailure(
  rawBody: unknown,
  sizeLimit?: string,
): {
  jsonrpc: "2.0";
  error: { code: number; message: string };
  id: RequestId | null;
} {
  const answer = (code: number, message: string, id: RequestId | null = null) =>
    ({ jsonrpc: "2.0", error: { code, message }, id }) as const;
  if (sizeLimit !== undefined) {
    return answer(
      -32600,
      `Invalid Request: the body exceeds the ${sizeLimit} limit (including JSON escaping and the envelope); split large batches into separate requests`,
    );
  }
  if (typeof rawBody !== "string") {
    return answer(
      -32600,
      "Invalid Request: the body could not be read as a JSON-RPC request",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return answer(-32700, "Parse error: the body is not valid JSON");
  }
  if (holdsPrototypeKey(parsed)) {
    const id = isObject(parsed) ? parsed.id : undefined;
    return answer(
      -32600,
      `Invalid Request: the body ${PROTOTYPE_KEY_REFUSAL}`,
      typeof id === "string" || typeof id === "number" ? id : null,
    );
  }
  return answer(
    -32600,
    "Invalid Request: the body must be a JSON-RPC request object",
  );
}

export function setMcpRoute(
  router: Router,
  layers: AppLayers,
  config: AppConfig,
  buildMcpServer: McpServerFactory,
): void {
  const handler: Router.Middleware = (ctx) =>
    handleMcpRequest(ctx, layers, config, buildMcpServer);
  router.post(MCP_ENDPOINT_PATH, handler);
  router.get(MCP_ENDPOINT_PATH, handler);
  router.delete(MCP_ENDPOINT_PATH, handler);
  // `OPTIONS`, `PUT` and `PATCH` are refused here too (w23-routine/229). Left to
  // `allowedMethods()` they answer with every method registered on the path,
  // so `OPTIONS` advertised `GET, DELETE, HEAD` and a client probing for a
  // standalone SSE stream was told one exists, then got 405. A CORS preflight
  // never reaches this: the CORS layer answers it first.
  router.options(MCP_ENDPOINT_PATH, handler);
  router.put(MCP_ENDPOINT_PATH, handler);
  router.patch(MCP_ENDPOINT_PATH, handler);

  // How this mount wants its POSTs charged (w2/014). Registered from the same
  // path the route just mounted, and through the same `requestOpId` the
  // limiter uses to identify it, so the two cannot drift — renaming the route
  // moves the policy with it instead of silently re-charging the handshake.
  setRouteRateLimitPolicy(
    requestOpId(["POST"], MCP_ENDPOINT_PATH, "POST"),
    mcpRateLimitPolicy,
  );
}
