import { pageSignal } from "@/server/api/page-signals";
import {
  SOCIAL_V1_ROUTES,
  setSocialRoutes,
} from "@/features/gitea/user-profile/api/social-read-routes";
import {
  ACCOUNT_V1_ROUTES,
  setAccountRoutes,
} from "@/features/auth/api/account-routes";
import {
  CLI_AUTH_V1_ROUTES,
  setCliAuthRoutes,
} from "@/features/auth/api/cli-auth-routes";
import {
  CONFIGURATION_V1_ROUTES,
  setConfigurationRoutes,
} from "@/features/healthz/api/configuration-routes";
import Router from "@koa/router";
import type http from "http";
import type { GraphQLSchema } from "graphql";
import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UriTemplate } from "@modelcontextprotocol/sdk/shared/uriTemplate.js";
import { Protocol } from "@modelcontextprotocol/sdk/shared/protocol.js";
import {
  CallToolRequestSchema,
  CallToolResultSchema,
  ErrorCode,
  GetPromptRequestSchema,
  InitializeRequestSchema,
  LATEST_PROTOCOL_VERSION,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  PingRequestSchema,
  ReadResourceRequestSchema,
  SUPPORTED_PROTOCOL_VERSIONS,
  type CallToolRequest,
  type GetPromptResult,
  type InitializeResult,
  type ListToolsResult,
} from "@modelcontextprotocol/sdk/types.js";
import type {
  CallToolResult,
  ListResourcesResult,
  ReadResourceResult,
} from "@modelcontextprotocol/sdk/types.js";
import { z, type ZodTypeAny } from "zod";

import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { BadUserInputError, cutChars, NotFoundError } from "@/shared/errors";
import { assertNoNulDeep } from "@/shared/assert-no-nul";
import { NUL_EXEMPT_PATHS } from "@/shared/nul-exempt-paths";
import { logger } from "@/shared/logger";
import { runWithOperationId } from "@/shared/async-context";

import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { restIdentityMiddleware } from "@/server/rest/identity-middleware";
import { restScopeMiddleware } from "@/server/rest/scope-middleware";
import { restRateLimitMiddleware } from "@/server/rest/rate-limit-middleware";
import { setOpenApiRoutes } from "@/server/rest/openapi-routes";
import {
  buildGraphqlSchema,
  registerGraphqlSdlRoute,
  registerGraphqlTransport,
} from "@/server/graphql/api-gateway";
import { buildResolverContainer } from "@/server/graphql/resolver-registry";

import { setOidcRoutes } from "@/features/oauth/api/oidc-route";
import {
  ISSUED_OAUTH_RESOURCES,
  OAUTH_CONFIG,
  type OAuthResource,
} from "@/features/oauth/data/config";
import { setHealthzHandler } from "@/features/healthz/api/healthz-handler";
import { setMetricHandler } from "@/metrics";
import { setAdminApiRoute } from "@/features/admin/api/admin-api-handler";
import { setStripeWebhookHandler } from "@/features/stripe/api/stripe-webhook-handler";
import { setPlaidWebhookHandler } from "@/features/plaid/api/rest/plaid-webhook-handler";
import { setAppStoreNotificationsRoute } from "@/features/store-billing/api/app-store-notifications-route";
import { setGooglePlayNotificationsRoute } from "@/features/store-billing/api/google-play-notifications-route";
import { setV1CompatRedirectRoutes } from "@/features/v1-compat/api/redirect-handler";
import { setOidcLoginRoutes } from "@/features/auth/api/oidc-login-routes";
import { setLedgerApiHandler } from "@/features/ledger/api/rest/ledger-api-handler";
import {
  setLedgerV1Routes,
  V1_ROUTES as LEDGER_V1_ROUTES,
} from "@/features/ledger/api/rest/v1";
import {
  setApiKeyRoutes,
  API_KEY_V1_ROUTES,
} from "@/features/apikeys/api/api-key-rest";
import {
  setTokenIntrospectionRoutes,
  TOKEN_INTROSPECTION_V1_ROUTES,
} from "@/features/apikeys/api/token-introspection-rest";
import { setSitemapHandler } from "@/features/sitemap/api/sitemap-handler";
import { setWellKnownRoutes } from "@/features/well-known/api/well-known-route";
import {
  setMcpArchiveRoute,
  setMcpRoute,
  setupAiAgentRoutes,
} from "@/features/ai-agent/api";
import { setGitProxyHandler } from "@/features/gitea/api/git-proxy-handler";
import { MCP_TOOLS } from "@/features/ai-agent/api/mcp-tools";
import { MCP_PROMPTS, renderPrompt } from "@/features/ai-agent/api/mcp-prompts";
import {
  MCP_RESOURCES,
  RESOURCE_SCHEME,
  listLedgerResources,
  resourceListPage,
  resourceTemplateFor,
} from "@/features/ai-agent/api/mcp-resources";
import {
  parseResourceUri,
  withRequiredQueryNames,
} from "@/features/ai-agent/api/mcp-resource-template";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import { buildInstructions } from "@/features/ai-agent/api/mcp-context";
import {
  envelopeFromThrown,
  maskingFor,
  splitToolFailure,
  McpRequestFailure,
  renderErrorText,
  type McpErrorEnvelope,
  type McpHintSurface,
} from "@/features/ai-agent/api/mcp-errors";
import {
  renderToolText,
  withStructuredContent,
} from "@/features/ai-agent/api/mcp-result-text";
import {
  refusalWithin,
  writeResultWithin,
} from "@/features/ai-agent/api/mcp-result-ceiling";

import {
  gqlOpId,
  mcpOpId,
  mcpResourceOpId,
  mcpToolSecuritySchemes,
  requireScopeClass,
  restOpId,
} from "./op-class";
import { enforceRateLimit, isPreviewRequest } from "./rate-limit";
import { normalizeRestPath, opMethodsForLayer } from "./rest-op-id";

const mcpLogger = logger.child({ module: "mcp-registry" });

/**
 * The composition root (ADR 0006 D1).
 *
 * Three surfaces, one place each is born: one REST router, one GraphQL schema,
 * one MCP registry. Features contribute registration fragments and never stand
 * up a server of their own; the root imports features, and no feature imports
 * the root — which is what keeps the graph acyclic and lets the guard tests in
 * `__tests__/` introspect the whole API without booting it.
 *
 * Before this existed, the three were assembled in three unrelated places: a
 * per-feature call list for REST, a separate Apollo bootstrap for GraphQL, and
 * an `McpServer` constructed inline inside the MCP route handler. Nothing could
 * answer "every op this process serves", so nothing could check the three
 * against each other — which is why the surfaces drifted (ADR 0006 problem 6).
 */

/** Everything a registration fragment may need. */
export interface ApiDeps {
  readonly layers: AppLayers;
  readonly config: AppConfig;
}

/**
 * Whether a mount sits under the scope gate.
 *
 * - `scoped` — the op-class matrix applies; the caller's scopes are checked
 *   against the op's class, at whatever strength `config.api.scopeEnforcement`
 *   is currently set to.
 * - `enforced` — the matrix applies and *denies*, whatever the global setting.
 *   For a surface with no clients yet: shadow mode exists so that
 *   misclassifying a live op cannot refuse somebody's working integration, and
 *   a surface published for the first time has no working integrations to
 *   protect. Publishing a documented scope model that does not actually refuse
 *   would be the worse risk (w1/m21, the v1 REST surface).
 * - `outside` — the matrix does not apply, and the mount owes the always-public
 *   census a reason why (ADR 0006 D9 test 3). Webhooks authenticated by
 *   signature, the OIDC ceremony, liveness probes, and the surface transports
 *   whose own ops are gated one level in all live here.
 */
export type ApiGate = "scoped" | "enforced" | "outside";

/** A feature's REST contribution: routes, plus where they sit w.r.t. the gate. */
interface RestFragment {
  readonly feature: string;
  readonly gate: ApiGate;
  /**
   * The OAuth resources whose tokens these routes accept, tried in order, when
   * it is not the application API alone. The shared identity middleware
   * resolves bearers on them against these, so the limiter charges the
   * credential rather than the IP.
   */
  readonly oauthResources?: readonly OAuthResource[];
  register(router: Router, deps: ApiDeps): void;
}

/** One live REST mount, as read back off the assembled router. */
export interface RestMount {
  readonly feature: string;
  readonly gate: ApiGate;
  /** Uppercase HTTP method, or `ALL` for a method-agnostic mount. */
  readonly method: string;
  /** Path with `{param}` placeholders. */
  readonly path: string;
  /** `REST <METHOD> <path>` (ADR 0006 D3). */
  readonly opId: string;
  /** The OAuth audiences its bearer tokens resolve against, when not the API's alone. */
  readonly oauthResources?: readonly OAuthResource[];
}

/**
 * The REST fragments, in registration order — which is also matching order, so
 * this list is behaviour, not just bookkeeping (the OIDC interaction routes
 * must precede the OIDC catch-all).
 */
const REST_FRAGMENTS: readonly RestFragment[] = [
  {
    // OAuth 2.1 + OIDC provider: dynamic client registration for MCP/AI-agent
    // clients, plus the static client for third-party identity login.
    feature: "oauth",
    gate: "outside",
    register: (router, { layers, config }) =>
      setOidcRoutes(router, layers, config),
  },
  {
    // Sign-in through an outside OIDC provider. Kept off `/api-gateway/oauth/`
    // so the provider's catch-all does not swallow it.
    feature: "oidc-login",
    gate: "outside",
    register: (router, { layers }) => setOidcLoginRoutes(router, layers),
  },
  {
    feature: "well-known",
    gate: "outside",
    register: (router, { config }) => setWellKnownRoutes(router, config),
  },
  {
    feature: "healthz",
    gate: "outside",
    register: (router, { layers, config }) =>
      setHealthzHandler(router, layers, config),
  },
  {
    // OpenAPI spec + Swagger UI. Registers nothing in production (w1/m21 makes
    // the public half production-visible).
    feature: "openapi",
    gate: "outside",
    register: (router, { config }) => setOpenApiRoutes(router, config),
  },
  {
    feature: "metrics",
    gate: "outside",
    register: (router, { config }) => setMetricHandler(router, config),
  },
  {
    feature: "admin",
    gate: "outside",
    register: (router, { layers, config }) =>
      setAdminApiRoute(router, layers, config),
  },
  {
    feature: "stripe",
    gate: "outside",
    register: (router, { layers }) => setStripeWebhookHandler(router, layers),
  },
  {
    feature: "plaid",
    gate: "outside",
    register: (router, { layers }) => setPlaidWebhookHandler(router, layers),
  },
  {
    feature: "store-billing",
    gate: "outside",
    register: (router, { layers }) =>
      setAppStoreNotificationsRoute(router, layers),
  },
  {
    feature: "store-billing",
    gate: "outside",
    register: (router, { layers }) =>
      setGooglePlayNotificationsRoute(router, layers),
  },
  {
    feature: "v1-compat",
    gate: "outside",
    register: (router, { layers, config }) =>
      setV1CompatRedirectRoutes(router, layers, config),
  },
  {
    feature: "ledger",
    gate: "scoped",
    register: (router, { layers, config }) =>
      setLedgerApiHandler(router, layers, config),
  },
  {
    // The v1 REST surface (ADR 0006 D7). Enforced rather than shadowed: it is
    // published with a documented scope model and has no existing clients that
    // a misclassification could break.
    feature: "ledger-v1",
    gate: "enforced",
    register: (router, { layers, config }) =>
      setLedgerV1Routes(router, layers, config),
  },
  {
    feature: "configuration-v1",
    gate: "enforced",
    register: (router, deps) => setConfigurationRoutes(router, deps),
  },
  {
    feature: "account-v1",
    gate: "enforced",
    register: (router, deps) => setAccountRoutes(router, deps),
  },
  {
    // The CLI's side of the device-authorization ceremony plus logout. The
    // three ceremony routes are anonymous (the terminal has no credential
    // yet); the op-class table keeps all four session-only, so a delegated
    // credential still cannot drive them.
    feature: "cli-auth-v1",
    gate: "enforced",
    register: (router, deps) => setCliAuthRoutes(router, deps),
  },
  {
    feature: "social-v1",
    gate: "enforced",
    register: (router, deps) => setSocialRoutes(router, deps),
  },
  {
    // API-key management. The transport gate admits authenticated calls to the
    // shared API-key workflow; its centralized PDP decision (including no key
    // self-replication) holds on all three surfaces.
    feature: "apikeys",
    gate: "enforced",
    register: (router, { layers, config }) =>
      setApiKeyRoutes(router, layers, config),
  },
  {
    // Token introspection (ADR 0017). Gated like any other v1 route, and
    // deliberately mounted here rather than under `/api-gateway/oauth/`, whose
    // blanket always-public entry would make it anonymous without the census
    // test noticing — the catch-all would already cover the path.
    //
    // It admits an OAuth token of every audience, because a gateway asks about
    // a credential with that credential itself: beancount.io's price gate does
    // so for every token backend-v2 relays to the ledger, MCP ones included
    // (ADR 0017, 2026-12-29 amendment).
    feature: "token-introspection",
    gate: "enforced",
    oauthResources: ISSUED_OAUTH_RESOURCES,
    register: (router, { layers, config }) =>
      setTokenIntrospectionRoutes(router, layers, config),
  },
  {
    feature: "sitemap",
    gate: "outside",
    register: (router, { layers, config }) =>
      setSitemapHandler(router, layers, config),
  },
  {
    // The MCP transport. Outside the REST matrix on purpose: one HTTP request
    // carries a whole JSON-RPC conversation, so the class of the request is not
    // the class of what it asks for — the gate runs per tool call, inside
    // `assembleMcpRegistry`.
    //
    // Registered ahead of the AI streaming routes so that `setupAiAgentRoutes`'s
    // trailing `allowedMethods()` layer stays the last of the group, exactly
    // where it sat when MCP lived inside that sub-router. Its 405/501 logic runs
    // after `next()`, so a terminal handler that never calls `next()` — which is
    // every route here — must sit downstream of it, not upstream.
    feature: "ai-agent-mcp",
    gate: "outside",
    oauthResources: [OAUTH_CONFIG.resourceBindings.mcp],
    register: (router, { layers, config }) =>
      setMcpRoute(router, layers, config, (toolCtx) =>
        assembleMcpRegistry(toolCtx, config),
      ),
  },
  {
    // The MCP resource's one non-JSON-RPC path: it streams a ledger archive
    // of any size to an MCP-audience token (w23-routine/026, ADR 0007). Outside the
    // matrix like the transport it extends: it authenticates the MCP audience
    // itself, checks the read capability and goes through the same ledger
    // archive service as the v1 route. The shared limiter spends the archive
    // budget once, against the credential (w31-routine/112).
    feature: "ai-agent-mcp-archive",
    gate: "outside",
    oauthResources: [OAUTH_CONFIG.resourceBindings.mcp],
    register: (router, { layers, config }) =>
      setMcpArchiveRoute(router, layers, config),
  },
  {
    feature: "ai-agent",
    gate: "scoped",
    register: (router, { layers, config }) =>
      setupAiAgentRoutes(router, layers, config),
  },
  {
    // Git over HTTP. Outside the matrix because it authenticates with git's own
    // basic-auth credentials, which the proxy translates to Gitea's.
    feature: "gitea-git-proxy",
    gate: "outside",
    register: (router, { layers, config }) =>
      setGitProxyHandler(router, layers, config),
  },
];

/**
 * Every v1 route declaration, from every feature that contributes one.
 *
 * `openapi-completeness.test.ts` reads this to check the other direction —
 * that a documented route is actually mounted. It sits beside `REST_FRAGMENTS`
 * so adding a v1 fragment without adding it here is visible in the same diff.
 */
export const V1_DECLARED_ROUTES = [
  ...SOCIAL_V1_ROUTES,
  ...ACCOUNT_V1_ROUTES,
  ...CLI_AUTH_V1_ROUTES,
  ...CONFIGURATION_V1_ROUTES,
  ...LEDGER_V1_ROUTES,
  ...API_KEY_V1_ROUTES,
  ...TOKEN_INTROSPECTION_V1_ROUTES,
] as const;

// ---------------------------------------------------------------------------
// REST assembly + enumeration
// ---------------------------------------------------------------------------

/**
 * Assemble the one REST router and report what got mounted.
 *
 * The manifest is read back off the router after registration rather than
 * declared alongside it: a hand-written list of routes is exactly the thing
 * that drifts, and drift is what this milestone exists to make impossible.
 */
function assembleRestRouter(router: Router, deps: ApiDeps): RestMount[] {
  // The gate index the scope middleware reads. It is handed over empty and
  // filled by the loop below, because the middleware has to be registered
  // ahead of the routes it guards (Koa matches layers in registration order)
  // while its contents are only known once those routes exist. Registration
  // finishes long before the first request, so the middleware never sees it
  // half-built.
  const gates = new Map<string, ApiGate>();
  // The audience index the identity middleware reads, filled the same way.
  const oauthResources = new Map<string, readonly OAuthResource[]>();

  // Outermost: the error adapter, so it wraps every route below. Then the
  // identity resolver (non-blocking — public routes simply see no caller), then
  // the scope gate, which needs the identity the previous one published.
  router.use(restErrorMiddleware());
  router.use(restIdentityMiddleware(deps.layers, deps.config, oauthResources));
  // Budget before authorization, and both before any handler reads a body.
  router.use(restRateLimitMiddleware());
  router.use(restScopeMiddleware(deps.config, gates));

  const mounts: RestMount[] = [];
  for (const fragment of REST_FRAGMENTS) {
    const before = router.stack.length;
    fragment.register(router, deps);
    for (const mount of collectMounts(router, before, fragment)) {
      mounts.push(mount);
      gates.set(mount.opId, mount.gate);
      if (mount.oauthResources)
        oauthResources.set(mount.opId, mount.oauthResources);
    }
  }
  return mounts;
}

function collectMounts(
  router: Router,
  fromIndex: number,
  fragment: Pick<RestFragment, "feature" | "gate" | "oauthResources">,
): RestMount[] {
  const mounts: RestMount[] = [];
  for (const layer of router.stack.slice(fromIndex)) {
    // Middleware layers (`router.use`) carry no methods and are not ops.
    if (layer.methods.length === 0) continue;
    const path = normalizeRestPath(layer.path);
    for (const method of opMethodsForLayer(layer.methods)) {
      mounts.push({
        feature: fragment.feature,
        gate: fragment.gate,
        method,
        path,
        opId: restOpId(method, path),
        ...(fragment.oauthResources
          ? { oauthResources: fragment.oauthResources }
          : {}),
      });
    }
  }
  return mounts;
}

// ---------------------------------------------------------------------------
// GraphQL enumeration
// ---------------------------------------------------------------------------

/** Every root field of the schema, as op ids (`GQL Query.x` / `GQL Mutation.y`). */
function listGraphqlOps(schema: GraphQLSchema): string[] {
  const ops: string[] = [];
  const collect = (parent: "Query" | "Mutation", fields: object) => {
    for (const field of Object.keys(fields)) {
      ops.push(gqlOpId(`${parent}.${field}`));
    }
  };
  const query = schema.getQueryType();
  if (query) collect("Query", query.getFields());
  const mutation = schema.getMutationType();
  if (mutation) collect("Mutation", mutation.getFields());
  return ops;
}

// ---------------------------------------------------------------------------
// MCP assembly + enumeration
// ---------------------------------------------------------------------------

/** Every tool and resource in the MCP fragment, as op ids. */
function listMcpOps(): string[] {
  return [
    ...MCP_TOOLS.map((tool) => mcpOpId(tool.name)),
    ...MCP_RESOURCES.map((resource) => mcpResourceOpId(resource.name)),
  ];
}

/**
 * The `tools/list` result, built by the first call in this process and served
 * to every later one (w31-routine/477). Nothing in it depends on the caller:
 * every entry comes from the static `MCP_TOOLS` and op-class tables, and it is
 * the same for every credential and scope mode. The SDK's handler converts
 * every tool's schemas to JSON Schema on each call, about 5 ms of synchronous
 * work, and a JSON-RPC batch ran it once per member.
 */
let servedToolList: ListToolsResult | undefined;

/**
 * Adds each tool's `securitySchemes` as a top-level field of its `tools/list`
 * entry (ADR 019 D2), where OpenAI's Apps SDK reference places it. The SDK
 * builds that list from its own private registry and its descriptor has no
 * slot for the field, so this wraps the list handler as the SDK installs it —
 * through the public `setRequestHandler` — and leaves every other field the
 * SDK's own. It must run before the first `registerTool`, which is when the
 * SDK installs the handler.
 *
 * The list it answers is built once per process, into {@link servedToolList}.
 */
function publishToolSecuritySchemes(server: McpServer): void {
  // The SDK's handler generics do not survive a wrapper; the schema is
  // matched by identity and the result typed where it is read.
  type Handler = (request: unknown, extra: unknown) => unknown;
  type SetHandler = (schema: unknown, handler: Handler) => void;
  const inner = server.server as unknown as { setRequestHandler: SetHandler };
  const setRequestHandler = inner.setRequestHandler.bind(inner);
  inner.setRequestHandler = (schema, handler) => {
    if (schema !== ListToolsRequestSchema) {
      setRequestHandler(schema, handler);
      return;
    }
    setRequestHandler(schema, async (request, extra) => {
      if (servedToolList) return servedToolList;
      const listed = (await handler(request, extra)) as ListToolsResult;
      servedToolList = {
        ...listed,
        tools: listed.tools.map((tool) => ({
          ...tool,
          securitySchemes: mcpToolSecuritySchemes(tool.name),
        })),
      };
      return servedToolList;
    });
  };
}

/**
 * Assemble the one MCP registry for a caller.
 *
 * Per tool call, not per session: the scope gate runs inside the handler, so a
 * grant narrowed or revoked mid-session takes effect on the very next call —
 * the same reasoning that moved `authorizeLedger` into every tool in w1/m19.
 */
/** The server identity both the constructor and the `initialize` override answer. */
const MCP_SERVER_INFO = { name: "beancount-mcp", version: "1.0.0" } as const;

export function assembleMcpRegistry(
  toolCtx: McpRequestContext,
  config: AppConfig,
): McpServer {
  const server = new McpServer(
    { ...MCP_SERVER_INFO },
    { instructions: buildInstructions(toolCtx.identity) },
  );

  publishToolSecuritySchemes(server);

  // `Protocol._onrequest` checks `assertTaskHandlerCapability(request.method)`
  // before any registered handler runs whenever `params.task` matches
  // `TaskMetadataSchema`. The SDK's default throws a plain `Error` (no `code`,
  // no `data`), which serializes as uncoded `-32603` and bypasses handler
  // parameter checks (w31-routine/080). Refuse every task-augmented request in
  // this server's coded `-32602` `BAD_USER_INPUT` envelope instead; the
  // per-handler guard at the end of assembly catches malformed `params.task`
  // values that skip `assertTaskHandlerCapability` (w31-routine/597).
  (
    server.server as unknown as {
      assertTaskHandlerCapability(method: string): void;
    }
  ).assertTaskHandlerCapability = refuseTaskAugmentedRequest;

  const toolHandlers = new Map<
    string,
    {
      descriptor: (typeof MCP_TOOLS)[number];
      handle: ReturnType<typeof makeMcpToolHandler>;
    }
  >();
  for (const descriptor of MCP_TOOLS) {
    const handle = makeMcpToolHandler(toolCtx, descriptor, config);
    toolHandlers.set(descriptor.name, { descriptor, handle });
    server.registerTool(
      descriptor.name,
      {
        title: descriptor.title,
        description: descriptor.description,
        inputSchema: descriptor.inputSchema,
        outputSchema: descriptor.outputSchema,
        // The title is mirrored into the annotations: the MCP spec allows it in
        // both places, and Claude's directory portal reads `annotations.title`
        // (ADR 019, 2026-10-09 amendment).
        annotations: { ...descriptor.annotations, title: descriptor.title },
        // OpenAI's back-compat mirror; `publishToolSecuritySchemes` adds the
        // top-level field the SDK's descriptor has no slot for.
        _meta: { securitySchemes: mcpToolSecuritySchemes(descriptor.name) },
      },
      handle as unknown as ToolCallback<ZodTypeAny>,
    );
  }

  // `tools/list` still publishes each schema registered above, but `tools/call`
  // is answered here. The SDK's own dispatcher validates arguments before any
  // handler of ours runs and refuses in bare prose — no `structuredContent`,
  // no code, no hint — through a helper it keeps private (w1/035). Validating
  // against the same descriptor schema here, and refusing in the one envelope,
  // is what lets a malformed argument read like every other refusal on this
  // surface. Invalid input is still refused before the gate or any domain work.
  const dispatchTool = async (
    request: CallToolRequest,
  ): Promise<CallToolResult> => {
    const { name } = request.params;
    // U+0000 in any argument is the caller's mistake on every tool: refuse it
    // before lookup, schema validation, or any domain work, so no parameter —
    // nested or added later — reaches a store that cannot hold it (w23-routine/m22).
    try {
      assertNoNulDeep(request.params.arguments, NUL_EXEMPT_PATHS);
    } catch (error) {
      return toolFailureResult(name, envelopeFromThrown(error));
    }
    const entry = toolHandlers.get(name);
    if (!entry) {
      return toolFailureResult(
        name,
        envelopeFromThrown(
          new NotFoundError(
            "Tool",
            name,
            "No tool by that name. Call `tools/list` for the inventory.",
          ),
        ),
      );
    }
    const parsed = await refusingUnknownArguments(
      entry.descriptor.inputSchema,
    ).safeParseAsync(request.params.arguments ?? {});
    if (!parsed.success) {
      // A Zod error's issues, which `envelopeFromThrown` reduces to
      // `path: reason` per wrong field, nested paths included. Masked like
      // every other tool failure, should one ever not reduce (w31-routine/135).
      const envelope = envelopeFromThrown(parsed.error);
      mcpLogger.info("MCP tool arguments refused", {
        tool: name,
        error: envelope.message,
      });
      return toolFailureResult(
        name,
        envelopeFromThrown(parsed.error, maskingFor(config)),
      );
    }
    const result = await entry.handle(parsed.data as never);
    // The output check the SDK dispatcher ran: a success must match the
    // schema `tools/list` published for it.
    if (!result.isError) {
      const output = entry.descriptor.outputSchema.safeParse(
        result.structuredContent,
      );
      if (!output.success) {
        mcpLogger.error("MCP tool output failed its schema", {
          tool: name,
          error: output.error.message,
        });
        return toolFailureResult(
          name,
          envelopeFromThrown(
            new Error(
              `Tool ${name} returned a result that does not match its published output schema.`,
            ),
          ),
        );
      }
    }
    return result;
  };

  // Server.setRequestHandler adds its own full tools/call validation before
  // our callback. Register through the public Protocol API so we can classify
  // outer parameter failures ourselves, retaining full request/result checks.
  const callToolParamsHint =
    "Fix the named request field; `tools/list` publishes tool names and input schemas.";
  Protocol.prototype.setRequestHandler.call(
    server.server,
    CallToolRequestSchema.pick({ method: true }).passthrough(),
    async (raw) => {
      assertMcpToolOuterParams(raw, callToolParamsHint);
      const parsed = CallToolRequestSchema.safeParse(raw);
      if (!parsed.success) {
        const named = CallToolRequestSchema.shape.params
          .pick({ name: true })
          .safeParse(raw.params);
        if (
          named.success &&
          parsed.error.issues.every(
            ({ path }) => path[0] === "params" && path[1] === "arguments",
          )
        ) {
          return CallToolResultSchema.parse(
            toolFailureResult(
              named.data.name,
              envelopeFromThrown(parsed.error, maskingFor(config)),
            ),
          );
        }
        return refuseMcpParameters(parsed.error, callToolParamsHint);
      }
      const result = await dispatchTool(parsed.data);
      const output = CallToolResultSchema.safeParse(result);
      if (!output.success) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `Invalid tools/call result: ${output.error.message}`,
        );
      }
      return output.data;
    },
  );

  // Every template with its read handler, in registration order, for the
  // `resources/read` dispatcher below.
  const resourceReaders: {
    template: ResourceTemplate;
    read: (
      uri: URL,
      variables: Record<string, string | string[]>,
    ) => ReadResourceResult | Promise<ReadResourceResult>;
  }[] = [];
  const registerReadableResource = (
    name: string,
    template: ResourceTemplate,
    metadata: { title: string; description: string; mimeType: string },
    read: (typeof resourceReaders)[number]["read"],
  ) => {
    resourceReaders.push({ template, read });
    server.registerResource(name, template, metadata, read);
  };

  for (const descriptor of MCP_RESOURCES) {
    registerReadableResource(
      descriptor.name,
      resourceTemplateFor(descriptor),
      {
        title: descriptor.title,
        description: descriptor.description,
        mimeType: descriptor.mimeType,
      },
      makeMcpResourceHandler(toolCtx, descriptor, config),
    );
  }

  // Registered last, so every template above wins: the SDK reads a resource
  // through the first template whose URI matches, and answers an unmatched one
  // itself — with `-32602` where a missing resource is `-32002`, no
  // `data.code`, no hint, and a message the client prefixes a second time
  // (w4/070). Claiming the miss is what makes it answerable in the envelope
  // every other refusal on this surface uses. There is no `gateMcpCall`: this
  // reaches no service and always refuses, and the transport limiter has
  // already charged the request by the time it arrives.
  registerReadableResource(
    UNKNOWN_RESOURCE,
    new ResourceTemplate(new UriTemplate(`${RESOURCE_SCHEME}://{+rest}`), {
      list: undefined,
    }),
    {
      title: "Unknown Resource",
      description: `Not a resource. Any \`${RESOURCE_SCHEME}://\` URI matching no template above reads as NOT_FOUND with the grammar to use; \`resources/templates/list\` is the inventory.`,
      mimeType: "text/plain",
    },
    (uri): never =>
      refuseMcpRequest(
        new NotFoundError(
          "Resource",
          uri.href,
          `No resource template matches that URI. Call \`resources/templates/list\` for the inventory; a ledger read is \`${RESOURCE_SCHEME}://{owner}/{name}/<segment>\`.`,
        ),
        "MCP resource read failed",
        { resource: UNKNOWN_RESOURCE },
        config,
      ),
  );

  // `resources/templates/list` stays the SDK's, but `resources/read` is
  // answered here, as `tools/call` is above. The SDK's dispatcher parses the
  // URI with `new URL()` before it consults any template, so a string that
  // is not a URI at all threw a bare `TypeError`
  // — `-32603 Invalid URL`, no `data.code`, no hint — and one in another
  // scheme matched nothing and got the SDK's own uncoded "not found" (w5/041).
  // Dispatching over the same templates in the same order keeps every other
  // read exactly as it was.
  server.server.setRequestHandler(
    ReadResourceRequestSchema.pick({ method: true }).passthrough(),
    async (rawRequest): Promise<ReadResourceResult> => {
      try {
        assertNoNulDeep(
          (rawRequest as { params?: unknown }).params,
          undefined,
          "params",
        );
      } catch (error) {
        return refuseMcpRequest(
          error,
          "MCP resource read failed",
          { resource: UNKNOWN_RESOURCE },
          config,
        );
      }
      const parsed = ReadResourceRequestSchema.safeParse(rawRequest);
      if (!parsed.success) {
        return refuseMcpParameters(
          parsed.error,
          "Supply a string `params.uri`; `resources/templates/list` publishes the resource URI templates.",
        );
      }
      const request = parsed.data;
      const raw = request.params.uri;
      let uri: URL;
      try {
        uri = parseResourceUri(raw, RESOURCE_SCHEME);
      } catch (error) {
        return refuseMcpRequest(
          error,
          "MCP resource read failed",
          { resource: UNKNOWN_RESOURCE },
          config,
        );
      }
      for (const { template, read } of resourceReaders) {
        const variables = template.uriTemplate.match(uri.toString());
        if (variables) return read(uri, variables);
      }
      return refuseMcpRequest(
        new NotFoundError(
          "Resource",
          uri.href,
          `No resource template matches that URI. Call \`resources/templates/list\` for the inventory; a ledger read is \`${RESOURCE_SCHEME}://{owner}/{name}/<segment>\`.`,
        ),
        "MCP resource read failed",
        { resource: UNKNOWN_RESOURCE },
        config,
      );
    },
  );

  // `resources/list` is answered here too. The SDK's handler merges the
  // templates' list callbacks and sends no `nextCursor`, so an unpinned
  // credential saw only its first 20 ledgers, as if that were all of them,
  // and a `cursor` was ignored (w31-routine/472). This one pages by the
  // ledger catalog and keeps the SDK's order: entries grouped by template.
  const listableResources = MCP_RESOURCES.filter(
    (descriptor) =>
      descriptor.listSegment !== undefined ||
      descriptor.listPerSourceFile === true,
  );
  const resourcesListHint =
    "`resources/list` takes an optional string `params.cursor` and no other parameters.";
  server.server.setRequestHandler(
    ListResourcesRequestSchema.pick({ method: true }).passthrough(),
    async (rawRequest): Promise<ListResourcesResult> => {
      assertMcpParams(rawRequest, resourcesListHint);
      const validated = ListResourcesRequestSchema.safeParse(rawRequest);
      if (!validated.success) {
        return refuseMcpParameters(validated.error, resourcesListHint);
      }
      let page: number;
      try {
        page = resourceListPage(validated.data.params?.cursor);
      } catch (error) {
        return refuseMcpParameters(
          error,
          "Omit `params.cursor` for the first page, then send each `nextCursor` back unchanged.",
        );
      }
      // Listing is gated like a read of each op it lists: enumeration
      // authorizes per service call, and the shared budget applies.
      for (const descriptor of listableResources) {
        try {
          await gateMcpCall(mcpResourceOpId(descriptor.name), toolCtx, config);
        } catch (error) {
          return refuseMcpRequest(
            error,
            "MCP resource listing failed",
            { resource: descriptor.name },
            config,
          );
        }
      }
      // A failed enumeration lists nothing rather than failing the call —
      // discovery is advisory, and the per-read gate still guards every fetch.
      const listed = await listLedgerResources(toolCtx, page).catch((error) => {
        mcpLogger.error("MCP resource listing failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        return { resources: [], nextCursor: undefined };
      });
      return {
        resources: listableResources.flatMap((descriptor) =>
          listed.resources
            .filter((entry) => entry.template === descriptor.name)
            .map(({ uri, title, mimeType }) => ({
              uri,
              name: descriptor.name,
              title,
              description: descriptor.description,
              mimeType,
            })),
        ),
        ...(listed.nextCursor !== undefined && {
          nextCursor: listed.nextCursor,
        }),
      };
    },
  );

  // Prompts are static playbook text (w2/008): user-initiated, selected
  // explicitly by name, and performing no domain work of their own. So there
  // is no `gateMcpCall` here and no op in the matrix — everything a playbook
  // tells the agent to do is charged and authorized by the tool or resource
  // it names, at the moment the agent actually calls it. Building the body
  // per request is what lets it address this caller's ledger pin.
  const promptBuilders = new Map<
    string,
    (args: Record<string, string | undefined>) => GetPromptResult
  >();
  for (const descriptor of MCP_PROMPTS) {
    const build = (
      args: Record<string, string | undefined>,
    ): GetPromptResult => {
      try {
        // The fixed-shape arguments are checked here rather than in the
        // advertised `argsSchema`, so a malformed one is refused in this
        // server's envelope instead of the SDK's prose (w4/070). An empty
        // one counts as omitted (w31-routine/011).
        return {
          messages: [
            {
              role: "user" as const,
              content: {
                type: "text" as const,
                text: renderPrompt(descriptor, args, toolCtx.identity),
              },
            },
          ],
        };
      } catch (err) {
        return refuseMcpRequest(
          err,
          "MCP prompt fetch failed",
          { prompt: descriptor.name },
          config,
        );
      }
    };
    promptBuilders.set(descriptor.name, build);
    server.registerPrompt(
      descriptor.name,
      {
        title: descriptor.title,
        description: descriptor.description,
        argsSchema: descriptor.argsSchema,
      },
      build,
    );
  }

  // `initialize` is answered here, like `tools/call`, `resources/read` and
  // `prompts/get`. The SDK's own handler lets a validation failure escape as
  // `-32603` with a raw zod dump and no `data` — every other method answers
  // `-32602` with this server's envelope, and the handshake is the worst
  // method to shape differently (w23-routine/118). The success path reproduces the
  // SDK's negotiation exactly; the client-capability side effects it drops
  // are unobserved — this server does no sampling, elicitation, or tasks —
  // and must be revisited if it ever does.
  //
  // `getCapabilities` is d.ts-private but present at runtime; reading it
  // through a structural cast (the file's `publishToolSecuritySchemes`
  // precedent) answers the live capability set rather than a frozen copy
  // that would silently drop whatever a future SDK minor adds. The
  // negotiation test below is the tripwire if the SDK ever removes it.
  const sdkServer = server.server as unknown as {
    getCapabilities(): InitializeResult["capabilities"];
  };
  const initializeParamsHint =
    "Supply `params.protocolVersion`, `params.capabilities`, and `params.clientInfo` ({name, version}); the handshake takes no other parameters.";
  server.server.setRequestHandler(
    InitializeRequestSchema.pick({ method: true }).passthrough(),
    async (rawRequest): Promise<InitializeResult> => {
      assertMcpParams(rawRequest, initializeParamsHint);
      const validated = InitializeRequestSchema.safeParse(rawRequest);
      if (!validated.success) {
        return refuseMcpParameters(validated.error, initializeParamsHint);
      }
      const requestedVersion = validated.data.params.protocolVersion;
      return {
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
          ? requestedVersion
          : LATEST_PROTOCOL_VERSION,
        capabilities: withoutListChanged(sdkServer.getCapabilities()),
        serverInfo: { ...MCP_SERVER_INFO },
        instructions: buildInstructions(toolCtx.identity),
      };
    },
  );

  // `prompts/list` stays the SDK's; `prompts/get` is answered here, like
  // `tools/call` and `resources/read` above. The SDK refuses an unknown name,
  // and an argument of the wrong type, as its own `McpError` before any
  // callback of ours runs: no `data.code`, no hint, and a message the client
  // prefixes a second time (w5/045). It also refused a prompt fetched with no
  // `arguments` at all, though every argument here is optional.
  server.server.setRequestHandler(
    GetPromptRequestSchema.pick({ method: true }).passthrough(),
    async (rawRequest): Promise<GetPromptResult> => {
      const rawParams = (rawRequest as { params?: unknown }).params;
      const rawName =
        rawParams !== null && typeof rawParams === "object"
          ? (rawParams as { name?: unknown }).name
          : undefined;
      try {
        assertNoNulDeep(rawParams, undefined, "params");
      } catch (error) {
        return refuseMcpRequest(
          error,
          "MCP prompt fetch failed",
          {
            prompt:
              typeof rawName === "string" && promptBuilders.has(rawName)
                ? rawName
                : "unknown",
          },
          config,
        );
      }
      const validated = GetPromptRequestSchema.safeParse(rawRequest);
      if (!validated.success) {
        return refuseMcpParameters(
          validated.error,
          "Supply a string `params.name` and optional string-valued `params.arguments`; `prompts/list` publishes prompt names and arguments.",
        );
      }
      const request = validated.data;
      const { name } = request.params;
      const build = promptBuilders.get(name);
      if (!build) {
        return refuseMcpRequest(
          new NotFoundError(
            "Prompt",
            cutChars(name, 120),
            "No prompt by that name. Call `prompts/list` for the inventory.",
          ),
          "MCP prompt fetch failed",
          { prompt: "unknown" },
          config,
        );
      }
      const descriptor = MCP_PROMPTS.find((prompt) => prompt.name === name)!;
      // Strict like tools and resources: a misspelled argument must refuse
      // with the unknown key named, not render with the intent silently
      // dropped (w23-routine/117).
      const parsed = z
        .object(descriptor.argsSchema)
        .strict()
        .safeParse(request.params.arguments ?? {});
      if (!parsed.success) {
        return refuseMcpRequest(
          parsed.error,
          "MCP prompt fetch failed",
          { prompt: name },
          config,
        );
      }
      return build(parsed.data);
    },
  );

  // The other three list methods keep the SDK's handlers, but a malformed
  // `params` (a non-string `cursor`) failed the SDK's own parse as `-32603`
  // with the raw zod dump. Each is wrapped to answer like the methods above.
  // Each comes in one page and never sends a `nextCursor`, so any cursor is
  // one this server did not issue: it is refused like a stale `resources/list`
  // cursor, not answered with the whole list again (w31-routine/640).
  const sdkHandlers = (
    server.server as unknown as {
      _requestHandlers: Map<
        string,
        (request: unknown, extra: unknown) => Promise<unknown>
      >;
    }
  )._requestHandlers;
  for (const [schema, inventory] of [
    [ListToolsRequestSchema, "tools/list"],
    [ListResourceTemplatesRequestSchema, "resources/templates/list"],
    [ListPromptsRequestSchema, "prompts/list"],
  ] as const) {
    const sdkHandler = sdkHandlers.get(inventory)!;
    const listParamsHint = `\`${inventory}\` sends its whole list in one page; send it without \`params.cursor\`.`;
    Protocol.prototype.setRequestHandler.call(
      server.server,
      schema.pick({ method: true }).passthrough(),
      async (rawRequest, extra) => {
        assertMcpParams(rawRequest, listParamsHint);
        const validated = schema.safeParse(rawRequest);
        if (!validated.success) {
          return refuseMcpParameters(validated.error, listParamsHint);
        }
        if (validated.data.params?.cursor !== undefined) {
          return refuseMcpParameters(
            new BadUserInputError(
              "`params.cursor` is not a cursor this server issued",
              "params.cursor",
            ),
            listParamsHint,
          );
        }
        return sdkHandler(rawRequest, extra);
      },
    );
  }

  // `ping` keeps the SDK's `{}` success response, wrapped so its `params`
  // observe the same argument boundary and coded parameter refusals (w31-routine/079).
  const pingParamsHint =
    "`ping` takes no required parameters; omit `params` or pass `{}`.";
  server.server.setRequestHandler(
    PingRequestSchema.pick({ method: true }).passthrough(),
    async (rawRequest) => {
      assertMcpParams(rawRequest, pingParamsHint);
      const validated = PingRequestSchema.safeParse(rawRequest);
      if (!validated.success) {
        return refuseMcpParameters(validated.error, pingParamsHint);
      }
      return {};
    },
  );

  // Refuse any present `params.task` across every registered request handler
  // before method-specific parsing or dispatch. `Protocol._onrequest` resolves
  // unknown methods as `-32601` before consulting `_requestHandlers`, and only
  // invokes `assertTaskHandlerCapability` when `params.task` satisfies
  // `TaskMetadataSchema`; without this guard, malformed `params.task` values
  // (`{ ttl: "later" }`, `null`, `"bad"`, `123`, `[]`) bypass capability
  // refusal and are silently stripped by loose SDK schemas on 8 of 9 methods
  // (w31-routine/597).
  for (const [method, handler] of [...sdkHandlers.entries()]) {
    sdkHandlers.set(method, async (rawRequest, extra) => {
      assertNoMcpTaskParam(rawRequest, method);
      return handler(rawRequest, extra);
    });
  }

  return server;
}

/**
 * The schema a tool call is validated against: the advertised one, except
 * that an argument it does not name is refused instead of dropped.
 *
 * A plain Zod object strips unknown keys, so a misspelt `dryrun: true` on a
 * write tool was discarded, `dry_run` took its default of false, and the call
 * committed what the caller meant to preview (w5/039). Refusing here covers
 * every tool at once without publishing `additionalProperties: false` on each
 * schema, which `tools/list` has no byte budget left for. A schema that
 * already decided — strict, or with its own catchall — is left alone.
 */
function refusingUnknownArguments(schema: ZodTypeAny): ZodTypeAny {
  // Nested objects too, through arrays, optionals, defaults and unions: a
  // misspelt `startLine` in `readLedgerFiles` items was dropped and the whole
  // file returned, and a misspelt `sourceAccount` in a bank import booked
  // rows against the default account (w23-routine/057). Cloning keeps each schema's
  // own checks and defaults.
  if (schema instanceof z.ZodObject) {
    if (schema.def.catchall !== undefined) return schema;
    const shape = Object.fromEntries(
      Object.entries(schema.shape).map(([key, value]) => [
        key,
        refusingUnknownArguments(value as ZodTypeAny),
      ]),
    );
    return schema.clone({ ...schema.def, shape, catchall: z.never() });
  }
  if (schema instanceof z.ZodArray) {
    return schema.clone({
      ...schema.def,
      element: refusingUnknownArguments(schema.def.element as ZodTypeAny),
    });
  }
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    return schema.clone({
      ...schema.def,
      innerType: refusingUnknownArguments(schema.def.innerType as ZodTypeAny),
    } as never);
  }
  if (schema instanceof z.ZodUnion) {
    return schema.clone({
      ...schema.def,
      options: schema.def.options.map((option) =>
        refusingUnknownArguments(option as ZodTypeAny),
      ),
    } as never);
  }
  return schema;
}

/** The catch-all template's name, in `resources/templates/list` and the logs. */
const UNKNOWN_RESOURCE = "unknownResource";

/**
 * The capability set with every `listChanged` false (w1/196). The SDK sets it
 * true as each primitive registers, but this endpoint is stateless and serves
 * POST only — no session, and an authenticated GET is 405 — so it can never
 * send `notifications/tools/list_changed` or its resource and prompt twins.
 * Advertising them had a client wait for notifications instead of listing
 * again.
 */
function withoutListChanged(
  capabilities: InitializeResult["capabilities"],
): InitializeResult["capabilities"] {
  const out = { ...capabilities };
  for (const key of ["tools", "resources", "prompts"] as const) {
    const primitive = out[key];
    if (primitive) out[key] = { ...primitive, listChanged: false };
  }
  return out;
}

/** Classify method parameter failures before any SDK or domain dispatch. */
function refuseMcpParameters(error: unknown, hint: string): never {
  throw new McpRequestFailure({ ...envelopeFromThrown(error), hint });
}

/**
 * Refuse any task-augmented MCP request in this server's coded `-32602`
 * `BAD_USER_INPUT` envelope (w31-routine/080, w31-routine/597).
 */
function refuseTaskAugmentedRequest(method: string): never {
  return refuseMcpParameters(
    new BadUserInputError(
      `Task-augmented requests (\`params.task\`) are not supported for \`${method}\`.`,
      "params.task",
    ),
    "This stateless MCP endpoint does not support tasks. Omit `params.task` and send the request directly.",
  );
}

/**
 * Refuse any MCP request whose `params` object carries a defined `task`
 * property — valid or malformed — before method dispatch (w31-routine/597).
 */
function assertNoMcpTaskParam(rawRequest: unknown, method: string): void {
  const params = (rawRequest as { params?: unknown }).params;
  if (
    typeof params === "object" &&
    params !== null &&
    !Array.isArray(params) &&
    Object.prototype.hasOwnProperty.call(params, "task") &&
    (params as { task?: unknown }).task !== undefined
  ) {
    refuseTaskAugmentedRequest(method);
  }
}

/** Enforce `assertNoNulDeep` on an MCP method's raw `params` (w31-routine/079). */
function assertMcpParams(rawRequest: unknown, hint: string): void {
  try {
    assertNoNulDeep(
      (rawRequest as { params?: unknown }).params,
      undefined,
      "params",
    );
  } catch (error) {
    return refuseMcpParameters(error, hint);
  }
}

/**
 * Enforce `assertNoNulDeep` on `tools/call` outer `params` (`name`, `_meta`,
 * `task`, and extra keys) while leaving `params.arguments` to `dispatchTool`
 * so `NUL_EXEMPT_PATHS` and the tool error envelope keep applying (w31-routine/079).
 */
function assertMcpToolOuterParams(rawRequest: unknown, hint: string): void {
  const params = (rawRequest as { params?: unknown }).params;
  try {
    if (
      params === null ||
      typeof params !== "object" ||
      Array.isArray(params)
    ) {
      assertNoNulDeep(params, undefined, "params");
      return;
    }
    const outer: Record<string, unknown> = Object.create(null);
    for (const [key, value] of Object.entries(params)) {
      if (key === "arguments") continue;
      outer[key] = value;
    }
    assertNoNulDeep(outer, undefined, "params");
  } catch (error) {
    return refuseMcpParameters(error, hint);
  }
}

/**
 * Refuse a resource read or a prompt fetch in this server's one envelope.
 *
 * Neither primitive has an `isError` result to put a refusal in — the only
 * channel is the JSON-RPC error — so the envelope travels as `data` beside the
 * right code, and the message stays unprefixed so the client's own `McpError`
 * adds exactly one prefix (w2/m28:t003).
 */
function refuseMcpRequest(
  err: unknown,
  logMessage: string,
  meta: Record<string, unknown>,
  config: AppConfig,
): never {
  // The log keeps the unexpected error's own message; the caller gets the
  // masked one in production (ADR 0007 D7). The meta already names which
  // primitive refused, so the fallback hint points at its catalog: a
  // resource-param refusal that named `tools/list` would send the agent
  // to the wrong inventory (w23-routine/099).
  const surface: McpHintSurface =
    typeof meta.resource === "string"
      ? "resource"
      : typeof meta.prompt === "string"
        ? "prompt"
        : "tool";
  const options = {
    surface,
    ...(typeof meta.resource === "string" && meta.resource !== UNKNOWN_RESOURCE
      ? { template: meta.resource }
      : {}),
  } as const;
  const envelope = envelopeFromThrown(err, options);
  mcpLogger.error(logMessage, {
    ...meta,
    code: envelope.code,
    error: envelope.message,
  });
  throw new McpRequestFailure(
    envelopeFromThrown(err, { ...maskingFor(config), ...options }),
  );
}

/**
 * The per-call gate both MCP primitives run.
 *
 * Extracted so "a resource read is gated exactly like a tool call" is a fact
 * about the code rather than a claim in a comment — two copies would be free to
 * drift, and the copy that drifts is the one nobody is reading.
 *
 * MCP conversations arrive over one long-lived HTTP request, so there is no
 * per-call socket to key the limiter on; the credential is the budget, and MCP
 * always has one.
 */
async function gateMcpCall(
  opId: string,
  toolCtx: McpRequestContext,
  config: AppConfig,
  args?: unknown,
): Promise<void> {
  await enforceRateLimit({
    opId,
    identity: toolCtx.identity,
    ip: "mcp",
    preview: isPreviewRequest(args),
  });
  requireScopeClass(toolCtx.identity, opId, config.api.scopeEnforcement);
}

/**
 * A paginated read's result with its has-more signal beside `result`
 * (w23-routine/m28); every other tool's result passes through untouched.
 */
function withPageSignal(
  tool: string,
  input: Record<string, unknown>,
  result: Record<string, unknown>,
): Record<string, unknown> {
  const page = pageSignal(tool, input, result.result);
  return page ? { ...result, page } : result;
}

/**
 * A resource read runs the same gate a tool call does.
 *
 * Resources are the surface where the shortcut is tempting — authorize once
 * when the template list is built, then serve reads cheaply — and that is
 * exactly what ADR 0006 D4/D9 removed from MCP in the first place. Per read,
 * every read: the rate limiter, the scope gate, and the service's own
 * `authorizeLedger`. A grant revoked between two fetches bites on the second.
 */
function makeMcpResourceHandler(
  toolCtx: McpRequestContext,
  descriptor: (typeof MCP_RESOURCES)[number],
  config: AppConfig,
) {
  return async (
    uri: URL,
    variables: Record<string, string | string[]>,
  ): Promise<ReadResourceResult> => {
    const opId = mcpResourceOpId(descriptor.name);
    return runWithOperationId(opId, async () => {
      mcpLogger.info("MCP resource read", {
        resource: descriptor.name,
        ledgerId: toolCtx.ledgerId,
        userId: toolCtx.identity.userId,
      });
      try {
        assertNoNulDeep(variables);
        await gateMcpCall(opId, toolCtx, config);
        const result = await descriptor.read(toolCtx, variables);
        if (typeof result === "string")
          return {
            contents: [
              { uri: uri.href, mimeType: descriptor.mimeType, text: result },
            ],
          };
        // A paginated read's signal rides in `_meta`, which a host that shows
        // only content text never sees, and a bare-array body cannot say
        // whether more remains. So it also travels as a second content item;
        // the first stays byte-identical to the REST body (w23-routine/m44/t004).
        const page = (result._meta as { page?: unknown } | undefined)?.page;
        return {
          contents: [
            { uri: uri.href, ...result },
            ...(page === undefined
              ? []
              : [
                  {
                    uri: uri.href,
                    mimeType: "application/json",
                    text: JSON.stringify({ page }),
                  },
                ]),
          ],
        };
      } catch (err) {
        // A resource has no `isError` result to put a refusal in — the only
        // channel is the JSON-RPC error — so the envelope travels as `data`
        // beside the right code, and the message stays unprefixed so the
        // client's own `McpError` adds the one prefix (w2/m28:t003).
        return refuseMcpRequest(
          withRequiredQueryNames(err, descriptor.queryNames ?? [], variables),
          "MCP resource read failed",
          { resource: descriptor.name },
          config,
        );
      }
    });
  };
}

/**
 * One refusal, in both channels (w2/m28:t003).
 *
 * `isError` is what an agent branches on, the structured half is what it
 * reads, and the text half says the same thing in the words a person would
 * use — never a different failure from the structured one, which is how the
 * four dialects arose in the first place.
 */
function toolFailureResult(
  tool: string,
  envelope: McpErrorEnvelope,
  /**
   * What the failing result carried besides its error. Some tools refuse with
   * a domain payload attached — a pull-request review returns the PR's
   * current state alongside "PR is no longer open" — and that payload is the
   * reason the caller does not have to go read it back.
   */
  rest: Record<string, unknown> = {},
): CallToolResult {
  // A refusal that names its new errors stays within the ceiling every MCP
  // result shares (w31-routine/633).
  const bounded = refusalWithin(envelope, rest);
  const structuredContent = { ...rest, ok: false, error: { ...bounded } };
  return {
    isError: true,
    // The serialized envelope follows the readable lines: it is the only
    // place a text-only client finds `newLedgerErrors`, `limitOwner`, or the
    // payload a refusal attached.
    content: [
      {
        type: "text" as const,
        text: withStructuredContent(
          renderErrorText(bounded),
          structuredContent,
        ),
      },
    ],
    structuredContent,
    _meta: { "beancount/tool": tool },
  };
}

function makeMcpToolHandler(
  toolCtx: McpRequestContext,
  descriptor: (typeof MCP_TOOLS)[number],
  config: AppConfig,
) {
  return async (input: never): Promise<CallToolResult> => {
    const opId = mcpOpId(descriptor.name);
    return runWithOperationId(opId, async () => {
      mcpLogger.info("MCP tool invoked", {
        tool: descriptor.name,
        ledgerId: toolCtx.ledgerId,
        userId: toolCtx.identity.userId,
      });
      try {
        // MCP's refusal dialect is an `isError` result, not a transport-level
        // status: the client is an agent mid-conversation, and a thrown HTTP
        // error would end the session instead of telling it what it lacks. The
        // catch below turns the ForbiddenError into exactly that.
        await gateMcpCall(opId, toolCtx, config, input);
        const result = await descriptor.execute(toolCtx, input);
        // `runToolSafely` is the tools' error boundary: it turns a throw into the
        // ordinary-looking value `{ ok: false, error }` and returns it. Without
        // the flag below, that reaches the client as a *successful* tool result —
        // so a revoked ledger grant, which every tool re-checks per call through
        // `authorizeLedger` precisely so revocation bites on the next call, was
        // announced to the agent as success. `isError` is MCP's dialect for a
        // failure inside a tool, and it is the one an agent branches on.
        const failed =
          typeof result === "object" &&
          result !== null &&
          (result as { ok?: unknown }).ok === false;
        if (failed) {
          // Normalized here rather than in each tool: the boundary is the one
          // place every failure passes through, so it is the only place that
          // can promise a client `error.code` and `error.hint` exist
          // (w2/m28:t003).
          // `runToolSafely` already logged the failure's own message; the
          // mask covers only what the caller reads (ADR 0007 D7).
          const { envelope, rest } = splitToolFailure(
            result as Record<string, unknown>,
            maskingFor(config),
          );
          return toolFailureResult(descriptor.name, envelope, rest);
        }
        // A write's preview and error list are cut to the ceiling every MCP
        // result shares; its verdict arrives whole (w31-routine/633).
        const fitted = writeResultWithin(result as Record<string, unknown>);
        // Text leads with what a person would read and then carries the same
        // payload as the structured channel, because some clients hand the
        // model only the text (w2/m28:t001).
        const structuredContent = withPageSignal(
          descriptor.name,
          input as Record<string, unknown>,
          fitted,
        );
        return {
          content: [
            {
              type: "text" as const,
              text: renderToolText(descriptor.name, fitted, structuredContent),
            },
          ],
          structuredContent,
        };
      } catch (err) {
        // A throw that got past the tool's own boundary — the per-call gate's
        // rate-limit and scope refusals arrive here. It stays an `isError`
        // result rather than a transport error: the caller is an agent
        // mid-conversation, and ending the session tells it nothing.
        const envelope = envelopeFromThrown(err);
        mcpLogger.error("MCP tool execution failed", {
          tool: descriptor.name,
          code: envelope.code,
          error: envelope.message,
        });
        return toolFailureResult(
          descriptor.name,
          envelopeFromThrown(err, maskingFor(config)),
        );
      }
    });
  };
}

// ---------------------------------------------------------------------------
// Whole-API assembly
// ---------------------------------------------------------------------------

/** What one assembly produced, for the guard tests and for logging. */
export interface ApiManifest {
  readonly restMounts: readonly RestMount[];
  readonly graphqlOps: readonly string[];
  readonly mcpOps: readonly string[];
}

/**
 * Assemble all three surfaces onto one router. The single entry point
 * `start-server.ts` calls, and the only place the three are brought together.
 */
export async function assembleApi(
  httpServer: http.Server,
  router: Router,
  deps: ApiDeps,
): Promise<ApiManifest> {
  const { layers, config } = deps;

  const schema = await buildGraphqlSchema({
    container: buildResolverContainer(
      layers.services,
      layers.workflows,
      layers.clients,
    ),
    scopeEnforcement: config.api.scopeEnforcement,
  });

  const restMounts: RestMount[] = [];

  // GraphQL is mounted before the REST middleware stack, as it always has been.
  // Koa matches layers in registration order, so `restErrorMiddleware` and the
  // scope gate do not wrap it — correct in both cases: Apollo formats its own
  // errors through `format-error.ts`, and GraphQL's scope gate is per root
  // field, inside the schema.
  //
  // The GraphQL mounts are REST-shaped too — they are HTTP routes on the same
  // router — so they are collected the same way, which is what puts them in
  // front of the always-public census rather than in a blind spot beside it.
  const beforeSdl = router.stack.length;
  registerGraphqlSdlRoute(router, schema);
  restMounts.push(
    ...collectMounts(router, beforeSdl, {
      feature: "graphql-sdl",
      gate: "outside",
    }),
  );

  const beforeTransport = router.stack.length;
  await registerGraphqlTransport(httpServer, router, schema, layers, config);
  restMounts.push(
    ...collectMounts(router, beforeTransport, {
      feature: "graphql-transport",
      gate: "outside",
    }),
  );

  restMounts.push(...assembleRestRouter(router, deps));

  return {
    restMounts,
    graphqlOps: listGraphqlOps(schema),
    mcpOps: listMcpOps(),
  };
}
