import "reflect-metadata";

import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from "jose";
import type { AppConfig } from "@/config/config";
import type { AppLayers, DatabaseLayer } from "@/foundation/composition";
import { setApiKeyRoutes } from "@/features/apikeys/api/api-key-rest";
import { setTokenIntrospectionRoutes } from "@/features/apikeys/api/token-introspection-rest";
import { TokenIntrospectionService } from "@/features/apikeys/service/token-introspection-service";
import {
  ISSUED_OAUTH_RESOURCES,
  type OAuthResource,
} from "@/features/oauth/data/config";
import { AuthorizationService } from "@/server/api/authorization";
import type { ApiGate } from "@/server/api/composition-root";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { restIdentityMiddleware } from "@/server/rest/identity-middleware";
import { restScopeMiddleware } from "@/server/rest/scope-middleware";
import { assembleTestApi } from "./api-surface";

/**
 * Token introspection admits a caller holding an OAuth token of either
 * audience (ADR 0017, 2026-12-29 amendment).
 *
 * beancount.io's price gate asks introspection about a credential with that
 * credential itself. backend-v2 relays the caller's token to the ledger for
 * login-gated price feeds, and a caller working over MCP holds an MCP-audience
 * token. Introspection resolved its caller against the application API
 * audience alone, so that token was refused with a 401, the gate answered
 * every feed fetch with a redirect to sign-in, and a ledger read only over MCP
 * never refreshed its managed prices.
 *
 * Proven through the production chain (error adapter, identity resolver, scope
 * gate, route), with the audience and gate indexes read off the assembled
 * router, because the fix is a wiring decision: a test that hand-built the
 * index would pass while the composition root still left the route on one
 * audience.
 */

const ISSUER = "https://beancount.io";
const API_AUDIENCE = `${ISSUER}/v1`;
const MCP_AUDIENCE = `${ISSUER}/api-gateway/mcp`;
const INTROSPECT_PATH = "/api-gateway/v1/token/introspect";
const INTROSPECT_OP = `REST POST ${INTROSPECT_PATH}`;
const ALL_SCOPES =
  "openid offline_access ledger.read ledger.write ledger.admin";

let privateKey: CryptoKey;
let config: AppConfig;
let server: http.Server;
let url: string;

function mint(audience: string, scope = ALL_SCOPES): Promise<string> {
  return new SignJWT({ scope, grant_id: "grant_live", client_id: "mcp_host" })
    .setProtectedHeader({ alg: "ES256", kid: "test-key" })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setSubject("usr_1")
    .setJti(`tok_${audience.length}_${scope.length}`)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privateKey);
}

const database = {
  db: {} as DatabaseLayer["db"],
  models: {
    jwt: { verify: async () => null },
    apiKey: { findByDigest: async () => null, touchLastUsedAt: async () => {} },
    user: { getById: async (_db: unknown, id: string) => ({ id }) },
    oauthGrant: {
      findLive: async () => ({ accountId: "usr_1", clientId: "mcp_host" }),
    },
  } as unknown as DatabaseLayer["models"],
} satisfies DatabaseLayer;

beforeAll(async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  privateKey = pair.privateKey;
  const pub = await exportJWK(pair.publicKey);
  pub.kid = "test-key";
  pub.alg = "ES256";
  config = {
    api: { scopeEnforcement: "enforce" },
    jwt: { secret: "s" },
    oauth: { issuer: ISSUER, jwks: { keys: [pub] } },
  } as unknown as AppConfig;

  const { restMounts } = await assembleTestApi();
  const gates = new Map<string, ApiGate>(
    restMounts.map((mount) => [mount.opId, mount.gate]),
  );
  const audiences = new Map<string, readonly OAuthResource[]>(
    restMounts.flatMap((mount) =>
      mount.oauthResources ? [[mount.opId, mount.oauthResources]] : [],
    ),
  );

  const layers = {
    database,
    services: {
      tokenIntrospection: new TokenIntrospectionService({
        database,
        config,
        // The real PDP over a relationship graph in which every caller owns
        // the user it asks about, as each caller here asks about itself; what
        // it still decides is capability.
        authorization: new AuthorizationService(
          { check: async () => true },
          () => {},
        ),
      }),
    },
  } as unknown as AppLayers;

  const router = new Router();
  router.use(restErrorMiddleware());
  router.use(restIdentityMiddleware(layers, config, audiences));
  router.use(restScopeMiddleware(config, gates));
  setTokenIntrospectionRoutes(router, layers, config);
  // An ordinary v1 route, which must still admit the API audience alone.
  setApiKeyRoutes(router, layers, config);

  const app = new Koa();
  app.silent = true;
  app.use(router.routes()).use(router.allowedMethods());
  server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Ask about `token` with `token`, as the price gate does. */
async function introspectSelf(token: string) {
  const response = await fetch(`${url}${INTROSPECT_PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ token }),
  });
  return { status: response.status, body: await response.json() };
}

describe("the introspection route's caller audiences", () => {
  it("is mounted resolving bearers against every audience this server issues", async () => {
    const { restMounts } = await assembleTestApi();
    const mount = restMounts.find(
      (candidate) => candidate.opId === INTROSPECT_OP,
    );

    expect(mount?.oauthResources).toEqual(ISSUED_OAUTH_RESOURCES);
  });

  it("is the only REST route that admits more than one audience", async () => {
    const { restMounts } = await assembleTestApi();
    const multiAudience = restMounts
      .filter((mount) => (mount.oauthResources?.length ?? 0) > 1)
      .map((mount) => mount.opId);

    expect(multiAudience).toEqual([INTROSPECT_OP]);
  });
});

describe("introspecting a token with that token", () => {
  it("answers an MCP-audience token, naming the MCP audience", async () => {
    const token = await mint(MCP_AUDIENCE);

    const { status, body } = await introspectSelf(token);

    expect(status).toBe(200);
    expect(body).toMatchObject({
      active: true,
      sub: "usr_1",
      aud: MCP_AUDIENCE,
      bio_credential_kind: "oauth",
    });
  });

  it("still answers an application-API token", async () => {
    const token = await mint(API_AUDIENCE);

    const { status, body } = await introspectSelf(token);

    expect(status).toBe(200);
    expect(body).toMatchObject({ active: true, aud: API_AUDIENCE });
  });

  // Introspection is an admin-class operation (ADR 0017 D2), on either audience.
  it("refuses an MCP token without the admin scope, never as inactive", async () => {
    const token = await mint(MCP_AUDIENCE, "openid ledger.read ledger.write");

    const { status, body } = await introspectSelf(token);

    expect(status).toBe(403);
    expect(body).not.toMatchObject({ active: false });
  });
});

describe("the rest of the v1 API", () => {
  it("still refuses an MCP-audience token", async () => {
    const token = await mint(MCP_AUDIENCE);

    const response = await fetch(`${url}/api-gateway/v1/api-keys`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = (await response.json()) as {
      error: { code: string; message: string };
    };

    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHENTICATED");
    expect(body.error.message).toMatch(/issued for the MCP endpoint/);
  });
});
