import "reflect-metadata";
import http from "node:http";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import Router from "@koa/router";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AppConfig } from "@/config/config";
import type { ApiKey } from "@/features/apikeys/data/api-key-model";
import { apiKeyDigest } from "@/features/apikeys/service/api-key-service";
import { setMcpRoute } from "@/features/ai-agent/api/mcp-route";
import { setLedgerV1Routes } from "@/features/ledger/api/rest/v1";
import type { AppLayers, DatabaseLayer } from "@/foundation/composition";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization";
import {
  configureLedgerPinResolver,
  type Identity,
} from "@/server/api/identity";
import { createContext } from "@/server/graphql/context";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { restIdentityMiddleware } from "@/server/rest/identity-middleware";

/**
 * A key pinned to a ledger that was renamed after its holder lost access to
 * it is refused by each surface's own transport, as a revoked key is: none of
 * them gets an identity to show the new name to. While the holder can still
 * read the ledger, the same key works under the new name. The adapters are
 * the real ones over the real `resolveIdentity`; the key table, the ledger
 * service's name lookup and the PDP's answer are stand-ins.
 */

const PLAINTEXT = "bcio_7wXzK9mNpQrSt2VxYaBcDeF3gH4jK5mN";
const REFUSED = /not accepted: it is expired, revoked, malformed/;
const config = {
  api: { scopeEnforcement: "enforce" },
  oauth: { issuer: "https://beancount.io" },
} as unknown as AppConfig;

const key: ApiKey = {
  id: "akey_bob",
  userId: "usr_bob",
  name: "agent",
  keyDigest: apiKeyDigest(PLAINTEXT),
  keyPrefix: PLAINTEXT.slice(0, 13),
  scopes: ["ledger.read"],
  ledgerScope: "alice/books",
  ledgerScopeRepoId: 1,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
};
const database = {
  db: {},
  models: {
    apiKey: {
      findByDigest: async (_db: unknown, digest: string) =>
        digest === key.keyDigest ? { ...key } : undefined,
      touchLastUsedAt: async () => undefined,
    },
    user: {
      getById: async (_db: unknown, id: string) => ({
        id,
        ledger_username: "bob",
      }),
    },
    jwt: { verify: async () => null },
  },
} as unknown as DatabaseLayer;

/** The ledger's name now, and whether the key's holder may read it. */
let current: string;
let readable: boolean;
const authorize = jest.fn(async (_input: unknown) => ({ allowed: readable }));
const getYears = jest.fn(async (_input: { identity: Identity }) => ["2026"]);

let server: http.Server;
let base: string;

beforeAll(async () => {
  const layers = {
    database,
    services: {
      ledgerData: { getYears },
      ledgerShell: {},
      ledgerRepo: {},
      apiKey: {},
      llm: {},
    },
    workflows: { ledgerReceipt: {} },
  } as unknown as AppLayers;
  const app = new Koa();
  app.silent = true;
  app.use(bodyParser());
  // REST in the production order: error adapter, then the shared resolver.
  const rest = new Router();
  rest.use(restErrorMiddleware());
  rest.use(restIdentityMiddleware(layers, config));
  setLedgerV1Routes(rest, layers, config);
  app.use(rest.routes());
  const mcp = new Router();
  mcp.use(restErrorMiddleware());
  setMcpRoute(
    mcp,
    layers,
    config,
    () => new McpServer({ name: "test", version: "1.0.0" }),
  );
  app.use(mcp.routes());
  server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  current = "alice/household";
  readable = true;
  authorize.mockClear();
  getYears.mockClear();
  configureLedgerPinResolver(
    {
      repoIdOf: async (name) => (name === current ? 1 : undefined),
      nameOf: async (repoId) => (repoId === 1 ? current : undefined),
    },
    { authorize } as never,
  );
});

afterEach(() => configureLedgerPinResolver(undefined));

const rest = () =>
  fetch(`${base}/api-gateway/v1/ledgers/${current}/years`, {
    headers: { "x-api-key": PLAINTEXT, connection: "close" },
  }).then(async (response) => ({
    status: response.status,
    body: await response.text(),
  }));

const graphqlIdentity = async () =>
  (
    await createContext(
      { headers: { authorization: `Bearer ${PLAINTEXT}` } },
      database,
      config,
    )
  ).getCurrentIdentity();

const mcpInitialize = () =>
  fetch(`${base}/api-gateway/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${PLAINTEXT}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      connection: "close",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "probe", version: "1" },
      },
    }),
  }).then(async (response) => ({
    status: response.status,
    body: await response.text(),
  }));

describe("a key pinned to a renamed ledger", () => {
  it("works under the new name on REST, GraphQL and MCP while its holder can read the ledger", async () => {
    const answer = await rest();
    expect(answer).toEqual({ status: 200, body: '["2026"]' });
    expect(getYears).toHaveBeenCalledWith(
      expect.objectContaining({
        identity: expect.objectContaining({ ledgerScope: "alice/household" }),
      }),
    );
    await expect(graphqlIdentity()).resolves.toMatchObject({
      ledgerScope: "alice/household",
    });
    expect((await mcpInitialize()).status).toBe(200);
    expect(authorize).toHaveBeenCalledWith({
      principal: expect.objectContaining({
        userId: "usr_bob",
        ledgerScope: "alice/household",
      }),
      action: AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
      resource: "ledger:alice/household",
    });
  });

  it("is refused on REST, GraphQL and MCP once its holder cannot, and no answer names the ledger", async () => {
    readable = false;

    const answer = await rest();
    expect(answer.status).toBe(401);
    expect(JSON.parse(answer.body).error).toMatchObject({
      code: "UNAUTHENTICATED",
      message: expect.stringMatching(REFUSED),
    });
    expect(getYears).not.toHaveBeenCalled();
    await expect(graphqlIdentity()).rejects.toMatchObject({
      category: "UNAUTHENTICATED",
      message: expect.stringMatching(REFUSED),
    });
    const initialize = await mcpInitialize();
    expect(initialize.status).toBe(401);
    for (const body of [answer.body, initialize.body]) {
      expect(body).not.toContain("household");
    }
  });

  it("asks nothing while the ledger keeps the name the key was minted for", async () => {
    current = "alice/books";
    readable = false;

    expect((await rest()).status).toBe(200);
    await expect(graphqlIdentity()).resolves.toMatchObject({
      ledgerScope: "alice/books",
    });
    expect((await mcpInitialize()).status).toBe(200);
    expect(authorize).not.toHaveBeenCalled();
  });
});
