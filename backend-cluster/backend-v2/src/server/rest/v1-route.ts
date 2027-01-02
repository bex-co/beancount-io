import { PAGED_READ_NAMES, pageSignal } from "@/server/api/page-signals";
import { PAGE_HEADER_DOCS, setPageHeaders } from "./page-headers";
import Router, { RouterContext } from "@koa/router";
import bodyParser from "koa-bodyparser";
import type { RouteConfig } from "@asteasolutions/zod-to-openapi";
import type { ZodType } from "zod";
import { z } from "@/shared/zod-openapi-setup";

import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { isCookieCredential } from "@/features/auth/utils/auth";
import { isForeignPageRequest } from "@/server/api/allowed-origin";
import { credentialRejection, type Identity } from "@/server/api/identity";
import { restOpId } from "@/server/api/op-class";
import { normalizeRestPath } from "@/server/api/rest-op-id";
import { identityFromState } from "./identity-middleware";
import { markPreviewFlagRoute } from "./rate-limit-middleware";
import { registerRoute, V1_TAG } from "./openapi-registry";
import {
  validateRequest,
  validatedFromState,
  type RequestSchemas,
} from "./validation-middleware";
import {
  ErrorCategory,
  ForbiddenError,
  UnauthenticatedError,
} from "@/shared/errors";
import { updateRequestContext } from "@/shared/async-context";
import { V1_PREFIX, writeV1Error } from "./v1-envelope";
import { errorSchema, json } from "./v1-schemas";

/**
 * One declaration per v1 endpoint, mounted and documented from the same object.
 *
 * The drift this prevents is not hypothetical: the pre-v1 archive route
 * declares `/ledgers/{ledgerId}/archive/{archive}` to the spec while mounting
 * `/api-gateway/ledgers/:ledgerId/archive/:archive`, so the published contract
 * names a URL that 404s. That is possible because mounting and documenting were
 * two calls with two path strings. Here they are one string, transformed by
 * this module for each consumer — a route cannot be mounted without being
 * documented, and neither can name a path the other does not.
 *
 * `openapi-completeness.test.ts` then checks the invariant from the outside,
 * because a helper is only a guarantee for the routes that use it.
 */

export { V1_PREFIX };

/**
 * Path syntax for a route declaration: OpenAPI-style `{param}`, plus `{*param}`
 * for a trailing wildcard that swallows slashes (file paths).
 */
type V1Path = `${typeof V1_PREFIX}/${string}`;

type V1Method = "get" | "post" | "put" | "delete";

export interface V1Deps {
  readonly layers: AppLayers;
  readonly config: AppConfig;
}

interface V1Input<P, Q, B> {
  readonly params: P;
  readonly query: Q;
  readonly body: B;
  /** The authenticated caller, required for every v1 resource route. */
  readonly identity: Identity;
  readonly ctx: RouterContext;
}

export interface V1Route<P = unknown, Q = unknown, B = unknown> {
  readonly authentication?: "required";
  /**
   * Take only a credential the caller sends itself, never the sign-in cookie;
   * the published description says so. For a GET that spends the caller's AI
   * allowance, since `requireOwnPage` covers writes only.
   */
  readonly refusesCookie?: true;
  readonly method: V1Method;
  /** Declared path including the `/api-gateway/v1` prefix, in `{param}` form. */
  readonly path: V1Path;
  /**
   * Stable client-facing name for generated SDK methods. Optional: set it on
   * routes a generated client consumes; path-derived names serve the rest.
   */
  readonly operationId?: string;
  readonly summary: string;
  readonly description: string;
  /** Still served for released clients, and marked so nobody adopts it. */
  readonly deprecated?: boolean;
  readonly params?: ZodType<P>;
  readonly query?: ZodType<Q>;
  readonly body?: ZodType<B>;
  /** Response documentation, minus the shared error responses. */
  readonly responses: RouteConfig["responses"];
  /**
   * The name of a paginated read in `server/api/page-signals.ts`. Set, the
   * route answers with `X-Has-More`, `X-Total-Count` and `Link` headers beside
   * an unchanged body (w23-routine/m28).
   */
  readonly pagedRead?: string;
  /**
   * Return a value (including null) to send as JSON; return `undefined` after
   * setting `ctx.body` yourself (streams, negotiated content types).
   */
  handler(deps: V1Deps, input: V1Input<P, Q, B>): Promise<unknown>;
}

/** Public or nullable identity probes explicitly opt in to anonymous callers. */
interface AnonymousV1Route<P, Q, B> extends Omit<
  V1Route<P, Q, B>,
  "authentication" | "handler"
> {
  readonly authentication: "optional";
  handler(
    deps: V1Deps,
    input: Omit<V1Input<P, Q, B>, "identity"> & {
      identity: Identity | undefined;
    },
  ): Promise<unknown>;
}

type RouteDeclaration<P, Q, B> = V1Route<P, Q, B> | AnonymousV1Route<P, Q, B>;

/** `{param}` → `:param`; `{*param}` passes through as path-to-regexp's wildcard. */
export function toKoaPath(path: string): string {
  return path.replace(/\{([A-Za-z0-9_]+)\}/g, ":$1");
}

/** `{*param}` → `{param}`: OpenAPI has no wildcard syntax, only a parameter. */
export function toOpenApiPath(path: string): string {
  return path.replace(/\{\*([A-Za-z0-9_]+)\}/g, "{$1}");
}

/**
 * The error responses every v1 route can produce, documented once. Handlers
 * throw `DomainError`s and `restErrorMiddleware` renders them; repeating the
 * shapes per route would be four copies of one fact. This set mirrors
 * `CATEGORY_HTTP_STATUS` — a status the middleware can produce but the spec
 * does not document is a response generated clients cannot parse.
 */
const SHARED_ERROR_RESPONSES: RouteConfig["responses"] = {
  400: json(
    "Request failed validation against the documented schema",
    errorSchema,
  ),
  401: json(
    "No credential, or a credential that no longer resolves",
    errorSchema,
  ),
  402: json("The action needs a paid plan", errorSchema),
  403: json(
    "The credential lacks the permission this business action requires",
    errorSchema,
  ),
  404: json("No such ledger, or no access to it", errorSchema),
  409: json(
    "The change conflicts with the resource's current state",
    errorSchema,
  ),
  429: json("Rate limited", errorSchema),
  500: json("The server failed; the request may be retried", errorSchema),
  503: json(
    "A dependency is unavailable (`SERVICE_UNAVAILABLE`; retry later), or the deployment lacks configuration this operation needs (`CONFIGURATION_ERROR`; retrying will not help, `error.metadata.hint` names what the operator must set)",
    errorSchema,
  ),
};

async function requireIdentity(
  ctx: RouterContext,
  config: AppConfig,
): Promise<Identity> {
  const identity = identityFromState(ctx);
  if (!identity) {
    throw new UnauthenticatedError(
      (await credentialRejection(ctx, config)) ??
        "This endpoint requires a credential: send `x-api-key: <personal-access-token>` or `Authorization: Bearer <token>`.",
    );
  }
  return identity;
}

/**
 * The caller of a route anonymous callers may use. When it sent a credential
 * that was refused, the refusal a private ledger raises below the handler says
 * so instead of asking for a credential (w31-routine/025), as `requireIdentity` does.
 */
async function optionalIdentity(
  ctx: RouterContext,
  config: AppConfig,
): Promise<Identity | undefined> {
  const identity = identityFromState(ctx);
  if (!identity) {
    const rejection = await credentialRejection(ctx, config);
    if (rejection) updateRequestContext({ credentialRejection: rejection });
  }
  return identity;
}

/** The route's responses, with the page headers described on a registered paginated read's 200. */
function documentPageHeaders(
  route: Pick<
    RouteDeclaration<unknown, unknown, unknown>,
    "pagedRead" | "responses"
  >,
): RouteConfig["responses"] {
  const ok = route.responses[200];
  if (
    !route.pagedRead ||
    !PAGED_READ_NAMES.includes(route.pagedRead) ||
    !ok ||
    "$ref" in ok
  )
    return route.responses;
  return {
    ...route.responses,
    200: { ...ok, headers: { ...ok.headers, ...PAGE_HEADER_DOCS } },
  } as RouteConfig["responses"];
}

/**
 * What a route that declares no query or body accepts: nothing (w1/218). An
 * undeclared part used to pass unchecked, so `?dry_run=true` on a route that
 * reads the preview flag from its body, or a body `dryRun` on one that reads
 * it from the query, was dropped and the write committed. An empty body, or
 * none, still passes.
 */
const NO_QUERY = z.strictObject({}).optional();
const NO_BODY = z.strictObject({}).optional();

const requireJsonBody: Router.Middleware = async (ctx, next) => {
  // A request with no body, or an empty one, has no content type to check
  // (`is` answers null without a body).
  if (ctx.request.length !== 0 && ctx.is("json") === false) {
    writeV1Error(
      ctx,
      415,
      ErrorCategory.BAD_USER_INPUT,
      `This endpoint reads a JSON body: send it with Content-Type: application/json, not ${ctx.request.type}`,
    );
    return;
  }
  await next();
};

/**
 * Accept a write signed in by the cookie only from a page that may use it. A
 * bearer token or API key is sent by whoever holds it, so it passes anywhere.
 */
export function requireOwnPage(config: AppConfig): Router.Middleware {
  return async (ctx, next) => {
    if (
      identityFromState(ctx) &&
      isCookieCredential(ctx) &&
      isForeignPageRequest(ctx, config)
    ) {
      throw new ForbiddenError(
        "A page on another site sent this request with your sign-in cookie. Use the dashboard, or authenticate with `x-api-key: <personal-access-token>` or `Authorization: Bearer <token>`.",
      );
    }
    await next();
  };
}

/** Added to the published description of a route with `refusesCookie`. */
const NO_COOKIE_NOTE =
  "Send `x-api-key` or `Authorization: Bearer`: the browser's sign-in cookie is refused with 403.";

/** Refuse a caller signed in by the cookie, whichever page sent the request. */
const refuseCookie: Router.Middleware = async (ctx, next) => {
  if (identityFromState(ctx) && isCookieCredential(ctx)) {
    throw new ForbiddenError(
      "This endpoint does not accept the sign-in cookie. Send `x-api-key: <personal-access-token>` or `Authorization: Bearer <token>`.",
    );
  }
  await next();
};

/** The schemas a route's request is validated against. */
export function v1RequestSchemas(
  route: Pick<
    RouteDeclaration<unknown, unknown, unknown>,
    "params" | "query" | "body"
  >,
): RequestSchemas {
  return {
    params: route.params,
    query: route.query ?? NO_QUERY,
    body: route.body ?? NO_BODY,
  };
}

/** Mount one route and register it with the spec, from one declaration. */
function registerV1Route<P, Q, B>(
  router: Router,
  deps: V1Deps,
  route: RouteDeclaration<P, Q, B>,
): void {
  const middlewares: Router.Middleware[] = [
    // The router answers HEAD from a GET route, so GET stands for both.
    ...(route.method === "get" ? [] : [requireOwnPage(deps.config)]),
    ...(route.refusesCookie ? [refuseCookie] : []),
    // A declared body is JSON. Sent as a form or text it was parsed anyway
    // and refused as a missing field, never naming the content type (w1/222).
    ...(route.body ? [requireJsonBody] : []),
    // Every route parses its body, so one it does not declare is checked too.
    bodyParser(),
    validateRequest(v1RequestSchemas(route)),
  ];

  // Validation reads or refuses a preview flag in the query and the body, so
  // the limiter may charge one to the preview bucket (w31-routine/442).
  markPreviewFlagRoute(
    restOpId(
      route.method.toUpperCase(),
      normalizeRestPath(toKoaPath(route.path)),
    ),
  );
  router[route.method](toKoaPath(route.path), ...middlewares, async (ctx) => {
    const validated = validatedFromState(ctx);
    const input = {
      params: validated.params as P,
      query: validated.query as Q,
      body: validated.body as B,
      ctx,
    };
    const result =
      route.authentication === "optional"
        ? await route.handler(deps, {
            ...input,
            identity: await optionalIdentity(ctx, deps.config),
          })
        : await route.handler(deps, {
            ...input,
            identity: await requireIdentity(ctx, deps.config),
          });
    if (result === null) {
      // Koa preserves null as JSON only when its type and status are set first.
      ctx.status = 200;
      ctx.type = "application/json";
    }
    if (result !== undefined) ctx.body = result;
    if (route.pagedRead && result !== undefined && result !== null)
      setPageHeaders(
        ctx,
        pageSignal(
          route.pagedRead,
          validated.query as Record<string, unknown>,
          result,
        ),
      );
  });

  registerRoute({
    method: route.method,
    path: toOpenApiPath(route.path),
    ...(route.operationId ? { operationId: route.operationId } : {}),
    ...(route.deprecated ? { deprecated: true } : {}),
    summary: route.summary,
    description: route.refusesCookie
      ? `${route.description} ${NO_COOKIE_NOTE}`
      : route.description,
    tags: [V1_TAG],
    security:
      route.authentication === "optional"
        ? [{}, { bearerAuth: [] }, { apiKey: [] }]
        : [{ bearerAuth: [] }, { apiKey: [] }],
    request: {
      ...(route.params ? { params: route.params } : {}),
      ...(route.query ? { query: route.query } : {}),
      ...(route.body
        ? { body: { content: { "application/json": { schema: route.body } } } }
        : {}),
    },
    responses: {
      ...documentPageHeaders(route),
      ...SHARED_ERROR_RESPONSES,
    },
  } as RouteConfig);
}

/** Mount a fragment's routes in declaration order. */
export function registerV1Routes(
  router: Router,
  deps: V1Deps,
  routes: readonly RouteDeclaration<never, never, never>[],
): void {
  for (const route of routes) {
    registerV1Route(router, deps, route);
  }
}

/**
 * Declare a route with its schema types inferred, then erase them so a list of
 * differently-shaped routes still type-checks. The handler keeps its precise
 * input types at the definition site, which is the only place they matter.
 */
export function v1Route<P, Q, B>(
  route: V1Route<P, Q, B>,
): V1Route<never, never, never> {
  return route as unknown as V1Route<never, never, never>;
}

/** Declare anonymous access explicitly while keeping identity optional in the handler. */
export function anonymousV1Route<P, Q, B>(
  route: Omit<AnonymousV1Route<P, Q, B>, "authentication">,
): AnonymousV1Route<never, never, never> {
  return {
    ...route,
    authentication: "optional",
  } as unknown as AnonymousV1Route<never, never, never>;
}
