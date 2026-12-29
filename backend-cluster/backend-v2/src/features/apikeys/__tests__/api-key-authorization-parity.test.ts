import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { ApiKeyResolver } from "@/features/apikeys/api/api-key-resolver";
import { ApiKeyService } from "@/features/apikeys/service/api-key-service";
import type {
  ApiKey,
  CreateApiKeyInput,
  IApiKeyModel,
} from "@/features/apikeys/data/api-key-model";
import {
  AuthorizationDeniedError,
  AuthorizationService,
  type IRelationshipEvaluator,
} from "@/server/api/authorization";
import type { Identity } from "@/server/api/identity";
import { ErrorCategory } from "@/shared/errors";
import type { IContext } from "@/server/graphql/context";
import {
  startV1TestServer,
  type V1TestServer,
} from "@/server/rest/__tests__/v1-test-server";

const storedKey = {
  id: "akey_1",
  userId: "usr_alice",
  name: "CI",
  keyDigest: "digest",
  keyPrefix: "bcio_public",
  scopes: ["ledger.read"],
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
} as ApiKey;

const writeOAuth: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.write"]),
};

const adminApiKey: Identity = {
  ...writeOAuth,
  method: "apikey",
  scopes: new Set(["ledger.admin"]),
  tokenId: "akey_caller",
};

const adminOAuth: Identity = {
  ...writeOAuth,
  scopes: new Set(["ledger.admin"]),
};

const session: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
};

const cliSession: Identity = { ...session, cli: true };

const relationships: IRelationshipEvaluator = {
  check: jest.fn(async () => true),
};

const model = {
  listByUserId: jest.fn(async () => [storedKey]),
  create: jest.fn(async (_db: never, input: CreateApiKeyInput) => ({
    ...storedKey,
    ...input,
  })),
  revoke: jest.fn(
    async (_db: never, _id: string, _ownerUserId: string, revokedAt: Date) => ({
      ...storedKey,
      revokedAt,
    }),
  ),
  findByDigest: jest.fn(),
  findById: jest.fn(),
  countLiveByUserId: jest.fn(),
  touchLastUsedAt: jest.fn(),
  deleteByUserId: jest.fn(),
} as unknown as jest.Mocked<IApiKeyModel>;

const notifyAccessAdded = jest.fn();

const makeService = (authorization: AuthorizationService) =>
  new ApiKeyService({
    db: {} as never,
    models: { apiKey: model } as never,
    authorization,
    isPremium: async () => true,
    notifyAccessAdded,
  });

const service = makeService(new AuthorizationService(relationships));
const resolver = new ApiKeyResolver(service);
const layers = { services: { apiKey: service } } as unknown as AppLayers;
const config = {
  env: "test",
  api: { scopeEnforcement: "enforce" },
} as unknown as AppConfig;

const gqlContext = (identity: Identity): IContext =>
  ({
    identity,
    userId: identity.userId,
    getCurrentIdentity: () => identity,
    getCurrentUserId: () => identity.userId,
  }) as unknown as IContext;

const restCall = async (
  server: V1TestServer,
  method: string,
  path: string,
  body?: unknown,
) => {
  const response = await fetch(`${server.url}${path}`, {
    method,
    // These assertions cover authorization, not pooled-connection lifetime.
    // Avoid reusing an idle socket that can close during a slow GraphQL check.
    headers: {
      connection: "close",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  await response.arrayBuffer();
  return response.status;
};

describe("API-key authorization parity", () => {
  let server: V1TestServer;
  let schema: Awaited<ReturnType<typeof buildSchema>>;

  beforeAll(async () => {
    schema = await buildSchema({
      resolvers: [ApiKeyResolver],
      container: { get: () => resolver },
      globalMiddlewares: [graphqlScopeMiddleware("enforce")],
      validate: true,
    });
    server = await startV1TestServer(layers, config, {
      apiKeys: true,
      ledger: false,
    });
  });

  afterAll(async () => server.close());

  beforeEach(() => jest.clearAllMocks());

  it("denies list before domain work on GraphQL and REST", async () => {
    server.setIdentity(writeOAuth);
    await expect(
      resolver.apiKeys(gqlContext(writeOAuth)),
    ).rejects.toBeInstanceOf(AuthorizationDeniedError);
    await expect(
      restCall(server, "GET", "/api-gateway/v1/api-keys"),
    ).resolves.toBe(403);
    expect(model.listByUserId).not.toHaveBeenCalled();
  });

  it("denies a non-admin OAuth minter before domain work on both surfaces", async () => {
    const input = { name: "CI", scopes: ["ledger.read"] };
    server.setIdentity(writeOAuth);
    await expect(
      resolver.createApiKey(input, gqlContext(writeOAuth)),
    ).rejects.toThrow('requires the "ledger.admin" scope');
    await expect(
      restCall(server, "POST", "/api-gateway/v1/api-keys", input),
    ).resolves.toBe(403);
    expect(model.create).not.toHaveBeenCalled();
  });

  it("denies key self-replication before domain work on both surfaces", async () => {
    const input = { name: "CI", scopes: ["ledger.read"] };
    server.setIdentity(adminApiKey);
    await expect(
      resolver.createApiKey(input, gqlContext(adminApiKey)),
    ).rejects.toBeInstanceOf(AuthorizationDeniedError);
    await expect(
      restCall(server, "POST", "/api-gateway/v1/api-keys", input),
    ).resolves.toBe(403);
    expect(model.create).not.toHaveBeenCalled();
  });

  it("denies revoke before domain work on GraphQL and REST", async () => {
    server.setIdentity(writeOAuth);
    await expect(
      resolver.revokeApiKey(storedKey.id, gqlContext(writeOAuth)),
    ).rejects.toBeInstanceOf(AuthorizationDeniedError);
    await expect(
      restCall(server, "DELETE", `/api-gateway/v1/api-keys/${storedKey.id}`),
    ).resolves.toBe(403);
    expect(model.revoke).not.toHaveBeenCalled();
  });

  it("conceals a blank REST revoke id as not found", async () => {
    server.setIdentity(adminOAuth);
    await expect(
      restCall(server, "DELETE", "/api-gateway/v1/api-keys/%20"),
    ).resolves.toBe(404);
    expect(model.revoke).not.toHaveBeenCalled();
  });

  it("surfaces a relationship-source failure as 503 without revoking", async () => {
    const unavailableService = makeService(
      new AuthorizationService({
        check: async () => {
          throw new Error("database unavailable");
        },
      }),
    );
    const unavailableServer = await startV1TestServer(
      {
        services: { apiKey: unavailableService },
      } as unknown as AppLayers,
      config,
      { apiKeys: true, ledger: false },
    );
    try {
      unavailableServer.setIdentity(adminOAuth);
      await expect(
        restCall(
          unavailableServer,
          "DELETE",
          `/api-gateway/v1/api-keys/${storedKey.id}`,
        ),
      ).resolves.toBe(503);
      expect(model.revoke).not.toHaveBeenCalled();
    } finally {
      await unavailableServer.close();
    }
  });

  // Another API key reaches every ledger on the account, so a credential
  // pinned to one ledger may not list or revoke the account's keys.
  it.each([
    ["API key", { ...adminApiKey, ledgerScope: "alice/books" }],
    ["OAuth grant", { ...adminOAuth, ledgerScope: "alice/books" }],
  ] as const)(
    "refuses a ledger-pinned %s list and revoke with 403 on GraphQL and REST, before domain work",
    async (_label, caller) => {
      server.setIdentity(caller);
      for (const source of [
        "{apiKeys{id}}",
        `mutation{revokeApiKey(id:"${storedKey.id}"){id}}`,
      ]) {
        const gql = await graphql({
          schema,
          source,
          contextValue: gqlContext(caller),
        });
        expect(gql.errors).toHaveLength(1);
        expect(gql.errors?.[0]?.originalError).toBeInstanceOf(
          AuthorizationDeniedError,
        );
        expect(gql.errors?.[0]?.originalError).toMatchObject({
          category: ErrorCategory.FORBIDDEN,
          metadata: { reason: "credential_not_permitted" },
        });
      }
      for (const [method, path] of [
        ["GET", "/api-gateway/v1/api-keys"],
        ["DELETE", `/api-gateway/v1/api-keys/${storedKey.id}`],
      ]) {
        const response = await fetch(`${server.url}${path}`, {
          method,
          headers: { connection: "close" },
        });
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({
          error: {
            code: ErrorCategory.FORBIDDEN,
            metadata: {
              reason: "credential_not_permitted",
              hint: expect.stringContaining("ledger pin"),
            },
          },
        });
      }
      expect(model.listByUserId).not.toHaveBeenCalled();
      expect(model.revoke).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["an unpinned API key", adminApiKey],
    ["a session", session],
    ["a CLI sign-in", cliSession],
  ] as const)(
    "lets %s list and revoke on GraphQL and REST",
    async (_label, caller) => {
      server.setIdentity(caller);
      for (const source of [
        "{apiKeys{id}}",
        `mutation{revokeApiKey(id:"${storedKey.id}"){id}}`,
      ]) {
        const gql = await graphql({
          schema,
          source,
          contextValue: gqlContext(caller),
        });
        expect(gql.errors).toBeUndefined();
      }
      await expect(
        restCall(server, "GET", "/api-gateway/v1/api-keys"),
      ).resolves.toBe(200);
      await expect(
        restCall(server, "DELETE", `/api-gateway/v1/api-keys/${storedKey.id}`),
      ).resolves.toBe(200);
      expect(model.listByUserId).toHaveBeenCalledTimes(2);
      expect(model.revoke).toHaveBeenCalledTimes(2);
    },
  );

  it("holds a CLI sign-in to short-lived read and write keys on GraphQL and REST", async () => {
    server.setIdentity(cliSession);
    const expiresAt = new Date(Date.now() + 90 * 86_400_000).toISOString();
    const mint = async (input: Record<string, unknown>) => {
      const gql = await graphql({
        schema,
        source: `mutation($input: CreateApiKeyInputType!){createApiKey(input:$input){plaintext}}`,
        variableValues: { input },
        contextValue: gqlContext(cliSession),
      });
      const rest = await restCall(
        server,
        "POST",
        "/api-gateway/v1/api-keys",
        input,
      );
      return { rest, gql: gql.errors?.[0]?.originalError };
    };

    for (const input of [
      { name: "bea git", scopes: ["ledger.admin"], expiresAt },
      { name: "bea git", scopes: ["ledger.write"] },
    ]) {
      expect(await mint(input)).toEqual({
        rest: 403,
        gql: expect.objectContaining({ category: ErrorCategory.FORBIDDEN }),
      });
    }
    expect(model.create).not.toHaveBeenCalled();
    expect(notifyAccessAdded).not.toHaveBeenCalled();

    expect(
      await mint({
        name: "bea git",
        scopes: ["ledger.read", "ledger.write"],
        expiresAt,
      }),
    ).toEqual({ rest: 200, gql: undefined });
    expect(model.create).toHaveBeenCalledTimes(2);
    // The account's owner is told of each key made.
    expect(notifyAccessAdded.mock.calls).toEqual(
      Array(2).fill([
        cliSession,
        "usr_alice",
        {
          kind: "api-key",
          name: "bea git",
          scopes: ["ledger.read", "ledger.write"],
          expiresAt: Date.parse(expiresAt),
        },
      ]),
    );
  });

  it("allows the same admin list decision on both surfaces", async () => {
    server.setIdentity(adminOAuth);
    await expect(
      resolver.apiKeys(gqlContext(adminOAuth)),
    ).resolves.toHaveLength(1);
    await expect(
      restCall(server, "GET", "/api-gateway/v1/api-keys"),
    ).resolves.toBe(200);
    expect(model.listByUserId).toHaveBeenCalledTimes(2);
  });

  it.each([undefined, "", "ada/personal"])(
    "preserves expiry and inherited restrictions through actual adapters: %s",
    async (ledgerScope) => {
      const caller = { ...adminOAuth, ledgerScope: "ada/personal" };
      const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
      const input = {
        name: "Automation",
        scopes: ["ledger.read"],
        ledgerScope,
        expiresAt,
      };
      server.setIdentity(caller);
      const response = await fetch(`${server.url}/api-gateway/v1/api-keys`, {
        method: "POST",
        headers: { "content-type": "application/json", connection: "close" },
        body: JSON.stringify(input),
      });
      expect(response.status).toBe(200);
      const rest = (await response.json()) as {
        key: { expiresAt: string; ledgerScope: string };
        plaintext: string;
      };
      const gql = await graphql({
        schema,
        source: `mutation($input: CreateApiKeyInputType!){createApiKey(input:$input){key{expiresAt ledgerScope} plaintext}}`,
        variableValues: { input },
        contextValue: gqlContext(caller),
      });
      expect(gql.errors).toBeUndefined();
      expect(rest.key).toMatchObject({
        expiresAt,
        ledgerScope: "ada/personal",
      });
      expect(gql.data?.createApiKey).toMatchObject({
        key: { expiresAt, ledgerScope: "ada/personal" },
        plaintext: expect.stringMatching(/^bcio_/),
      });
      expect(model.create).toHaveBeenCalledTimes(2);
      for (const [, written] of model.create.mock.calls) {
        expect(written).toMatchObject({
          expiresAt: new Date(expiresAt),
          ledgerScope: "ada/personal",
          scopes: ["ledger.read"],
        });
        expect(written.keyDigest).not.toContain("bcio_");
      }
    },
  );
});
