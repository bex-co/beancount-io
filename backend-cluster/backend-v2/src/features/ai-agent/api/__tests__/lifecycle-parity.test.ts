import { requestPlatform } from "@/server/api/request-platform";
import "reflect-metadata";
import {
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
import { request } from "node:http";
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);
jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: (stored: string) => stored.replace("encrypted:", "token:"),
}));
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { LedgerMutationResolver } from "@/features/ledger/api/resolvers/ledger-resolver.mutation";
import { LedgerQueryResolver } from "@/features/ledger/api/resolvers/ledger-resolver.query";
import {
  defaultLedgerTemplate,
  ledgerWithMultipleFilesTemplate,
} from "@/features/ledger/utils/ledger-template";
import { gitBlobSha } from "@/features/ledger/utils/unanswered-commit";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
  AUTHORIZATION_ACTIONS,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { graphqlRateLimitMiddleware } from "@/server/graphql/rate-limit-middleware";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { formatError } from "@/server/graphql/format-error";
import { FavaApiError } from "@/foundation/fava";
import { CACHE_KEYS } from "@/shared/cache";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";
import {
  APP_CALLERS,
  NON_APP_CALLERS,
  sendingAppIds,
  viaApp,
} from "@/server/api/__tests__/helpers/plan-exemption-callers";

/**
 * The MCP tool for one manageLedgers operation (ADR 019, 2026-10-18; w1/m38):
 * each operation is its own tool, so the call names it and drops `operation`.
 * An unknown operation names a tool that does not exist.
 */
const MCP_TOOL_FOR: Readonly<Record<string, string>> = {
  create: "createLedger",
  update: "updateLedger",
  delete: "deleteLedger",
};
function perOperation(args: Record<string, unknown>) {
  const { operation, ...rest } = args;
  return {
    name:
      MCP_TOOL_FOR[String(operation)] ?? `no-such-tool-${String(operation)}`,
    arguments: rest,
  };
}

const config = {
  api: { scopeEnforcement: "enforce" },
  gitea: { hostname: "example.com", externalHttpPort: 443, sshPort: 22 },
} as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.admin"]),
  tokenId: "tok_lifecycle",
};
const seed = {
  id: 42,
  name: "main",
  full_name: "alice/main",
  empty: false,
  private: true,
  size: 42,
  created_at: "2026-01-01",
  updated_at: "2026-09-01",
  description: "books",
  permissions: { admin: true, pull: true, push: true },
};
const fields =
  "id name fullName sshUrl httpUrl empty private size createdAt updatedAt description permissions{admin pull push}";
const envelope = (data: unknown) => ({ data: { success: true, data } });
let resolvers: Map<unknown, object>;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;
type Surface = "rest" | "mcp" | "gql";
const surfaces: Surface[] = ["rest", "mcp", "gql"];
beforeEach(() => {
  clearRateLimitShadows();
  fakeRedisCounterState.reset();
});
async function fixture(caller = identity, appId?: string, rateLimited = false) {
  const headers: Record<string, string> = appId ? { "x-app-id": appId } : {};
  const platform = requestPlatform(headers, caller, config);
  const records = new Map<string, typeof seed>([["alice/main", { ...seed }]]);
  const existingContent =
    '2026-01-01 * "Existing entry"\n  Assets:Cash  25 USD\n  Equity:Initial  -25 USD\n';
  const files = new Map<string, Record<string, string>>([
    ["alice/main", { "main.bean": existingContent }],
  ]);
  // Two members of the ledger, each with a bank of their own on it.
  let bankRows = [
    { id: "item_alice", accessToken: "encrypted:alice" },
    { id: "item_bob", accessToken: "encrypted:bob" },
  ];
  const events: string[] = [];
  const repoGet = jest.fn(async (owner: string, name: string) => {
    const r = records.get(`${owner}/${name}`);
    if (!r) throw { status: 404 };
    return { data: r };
  });
  const getUserByUsername = jest.fn(async () => ({ id: identity.userId }));
  const adminGet = jest.fn(async (owner: string, name: string) =>
    envelope(records.get(`${owner}/${name}`)),
  );
  const collaboratorPermission = jest.fn(async () =>
    envelope({ permission: null }),
  );
  const evaluator = new SourceBackedRelationshipEvaluator(
    {} as never,
    {
      user: {
        getUserByUsername,
        getById: async () => ({ ledger_username: "bob" }),
      },
    } as never,
    { getUserApiClient: async () => ({ repos: { repoGet } }) } as never,
    {
      getApiContext: async () => ({
        favaApiClient: {
          collaborators: {
            getLedgerCollaboratorPermission: collaboratorPermission,
          },
        },
      }),
      getAdminClient: () => ({
        ledgers: { getLedger: adminGet },
      }),
    } as never,
  );
  const authorization = new AuthorizationService(evaluator, jest.fn());
  const authorize = jest.spyOn(authorization, "authorizeOrThrow");
  const list = jest.fn(async () => envelope([...records.values()]));
  const create = jest.fn(
    async (input: {
      name: string;
      description?: string | null;
      private?: boolean | null;
      files: Record<string, string>;
    }) => {
      const value = {
        ...seed,
        id: 43,
        name: input.name,
        full_name: `alice/${input.name}`,
        description: input.description ?? "",
        private: input.private ?? false,
      };
      records.set(value.full_name, value);
      files.set(value.full_name, { ...input.files });
      return envelope(value);
    },
  );
  const update = jest.fn(
    async (
      owner: string,
      name: string,
      input: {
        name?: string | null;
        description?: string | null;
        private?: boolean | null;
      },
    ) => {
      const id = `${owner}/${name}`;
      const old = records.get(id)!;
      const value = {
        ...old,
        name: input.name ?? old.name,
        description: input.description ?? old.description,
        private: input.private ?? old.private,
      };
      value.full_name = `${owner}/${value.name}`;
      records.delete(id);
      records.set(value.full_name, value);
      return envelope(value);
    },
  );
  const get = jest.fn(async (owner: string, name: string) =>
    envelope(records.get(`${owner}/${name}`)),
  );
  const remove = jest.fn(async (owner: string, name: string) => {
    events.push("repository-delete");
    records.delete(`${owner}/${name}`);
    return envelope(null);
  });
  const readFile = (owner: string, name: string, path: string) => {
    const content = files.get(`${owner}/${name}`)?.[path];
    if (content === undefined) throw { status: 404 };
    return {
      name: path.split("/").at(-1),
      path,
      type: "file",
      sha: "fixture-blob",
      size: Buffer.byteLength(content),
      content: Buffer.from(content).toString("base64"),
      encoding: "base64",
    };
  };
  const ledgers = {
    listLedgers: list,
    // The owner's own list, which the ledger limit counts.
    listUserLedgers: jest.fn(async (owner: string) =>
      envelope(
        [...records.values()].filter((ledger) =>
          ledger.full_name.startsWith(`${owner}/`),
        ),
      ),
    ),
    createLedger: create,
    updateLedger: update,
    getLedger: get,
    deleteLedger: remove,
    getLedgerFile: async (
      owner: string,
      name: string,
      { path }: { path: string },
    ) => envelope(readFile(owner, name, path)),
    getLedgerFilesContent: async (
      owner: string,
      name: string,
      { files: paths }: { files: string[] },
    ) => envelope(paths.map((path) => readFile(owner, name, path))),
  };
  const reports = {
    checkLedgerFiles: jest.fn(async () => envelope([])),
  };
  const getApiContext = jest.fn(async () => ({
    favaApiClient: { ledgers, reports },
    favaUser: { username: "alice" },
  }));
  // The Git host itself, for a creation nobody answered: one commit a ledger.
  const gitea = {
    repos: {
      repoGetAllCommits: async () => ({ data: [{ sha: "first" }] }),
      repoGetContents: async (owner: string, name: string, path: string) => {
        const file = readFile(owner, name, path);
        const text = Buffer.from(file.content, "base64").toString("utf8");
        return { data: { ...file, sha: gitBlobSha(text) } };
      },
    },
  };
  const getPublicApiClient = jest.fn(async () => ({ ledgers }));
  const subscriptions = jest.fn(async () => [
    {
      status: "active",
      livemode: true,
      clientId: "beancount-web-prod",
      customer: "cus_synthetic",
      items: { data: [{ price: { id: "price_1RrSOGEqsEqs2tLVFnyB34qG" } }] },
    },
  ]);
  const deleteBankRows = jest.fn(async () => {
    events.push("local-bank-delete");
    bankRows = [];
  });
  const removeItem = jest.fn(async (token: string) => {
    events.push(`bank-revoke:${token}`);
  });
  const recorder = (event: string) =>
    jest.fn(async (_db: unknown, repoId: number) => {
      events.push(`${event}:${repoId}`);
    });
  /** The host's own answer for a repository ID, asked as its administrator. */
  const adminGetById = jest.fn(async (id: number) => {
    const found = [...records.values()].find((record) => record.id === id);
    if (!found) throw new FavaApiError("missing", 404);
    return envelope(found);
  });
  const models = {
    user: { getById: async () => ({ ledger_username: "alice" }) },
    paidCustomer: {
      findByUserIdWithActivePeriod: async () => null,
      findByUserId: async () => [],
    },
    plaidItem: {
      getByLedgerRepoId: async () => bankRows,
      deleteByLedgerRepoId: deleteBankRows,
    },
    oauthGrant: { revokePinnedToLedger: recorder("oauth-revoke") },
    apiKey: { revokePinnedToLedger: recorder("api-key-revoke") },
    receiptCleanup: {
      record: async (_db: unknown, row: { ledgerRepoId: number }) => {
        events.push(`receipts-queued:${row.ledgerRepoId}`);
      },
    },
  };
  // The strict store creation idempotency records live in (ADR026).
  const idempotencyRecords = new Map<string, unknown>();
  const idempotencyStore = {
    getStrict: async (key: string) => idempotencyRecords.get(key),
    setStrict: async (key: string, value: unknown) => {
      idempotencyRecords.set(key, value);
    },
    delStrict: async (key: string) => {
      idempotencyRecords.delete(key);
    },
  };
  const workflow = new LedgerWorkflow(
    {
      getApiContext,
      getPublicApiClient,
      getAdminClient: () => ({ admin: { getLedgerByRepoId: adminGetById } }),
    } as never,
    { getUserApiClient: async () => gitea } as never,
    { removeItem } as never,
    {
      stripe: { listSubscriptions: subscriptions },
      stores: { grantedStoreTiers: async () => [] },
    } as never,
    {} as never,
    models as never,
    {} as never,
    config,
    authorization,
    idempotencyStore as never,
  );
  const services = {
    ledgerRepo: new LedgerRepoService(
      { getPublicApiClient } as never,
      authorization,
    ),
  };
  resolvers = new Map<unknown, object>([
    [LedgerMutationResolver, new LedgerMutationResolver(workflow)],
    [LedgerQueryResolver, new LedgerQueryResolver(workflow)],
  ]);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerMutationResolver, LedgerQueryResolver],
    container: { get: (ctor) => resolvers.get(ctor) },
    globalMiddlewares: [
      (data, next) =>
        data.context.rateLimited
          ? graphqlRateLimitMiddleware()(data, next)
          : next(),
      graphqlScopeMiddleware("enforce"),
    ],
    validate: true,
  });
  const schema = await schemaPromise;
  const rest = await startV1TestServer(
    { workflows: { ledger: workflow }, services } as unknown as AppLayers,
    config,
    { apiKeys: false },
    rateLimited,
  );
  rest.setIdentity(caller);
  const server = assembleMcpRegistry(
    {
      identity: caller,
      platform,
      ledgerWorkflow: workflow,
      services,
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "lifecycle-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    records,
    idempotencyRecords,
    events,
    bankRows: () => bankRows,
    create,
    update,
    remove,
    removeItem,
    get,
    subscriptions,
    deleteBankRows,
    adminGetById,
    authorize,
    getApiContext,
    getPublicApiClient,
    repoGet,
    getUserByUsername,
    adminGet,
    collaboratorPermission,
    client,
    files,
    existingContent,
    readFile: async (surface: Surface, ledgerId: string, path: string) => {
      if (surface === "rest") {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/${ledgerId}/files/${path}`,
        );
        expect(response.status).toBe(200);
        return ((await response.json()) as { content: string }).content;
      }
      if (surface === "mcp") {
        const response = await client.readResource({
          uri: `beancount://${ledgerId}/files/${path}`,
        });
        const content = response.contents[0];
        if (!("text" in content)) throw new Error("Expected file text");
        return content.text;
      }
      const response = await graphql({
        schema,
        source: `{getLedgerFile(ledgerId:${JSON.stringify(ledgerId)},path:${JSON.stringify(path)}){content encoding}}`,
        contextValue: { identity: caller },
      });
      expect(response.errors).toBeUndefined();
      const file = response.data?.getLedgerFile as {
        content: string;
        encoding: string;
      };
      return file.encoding === "base64"
        ? Buffer.from(file.content, "base64").toString("utf8")
        : file.content;
    },
    call: async (
      surface: Surface,
      operation: "create" | "read" | "update" | "delete",
      input: Record<string, unknown> = {},
      target: string | readonly [owner: string, name: string] = "alice/main",
    ) => {
      const parts =
        typeof target === "string"
          ? [
              target.slice(0, target.indexOf("/")),
              target.slice(target.indexOf("/") + 1),
            ]
          : target;
      const ledgerId = parts.join("/");
      if (surface === "rest") {
        const suffix =
          operation === "create"
            ? ""
            : `/${parts.map(encodeURIComponent).join("/")}`;
        // Send the exact path: fetch normalizes dot segments before Koa can
        // reject them, hiding the boundary behavior these tests exercise.
        return new Promise<{
          failed: boolean;
          data: unknown;
          status: number;
          retryAfter?: string;
          error?: { code: string; message: string };
        }>((resolve, reject) => {
          const r = request(
            rest.url,
            {
              path: `/api-gateway/v1/ledgers${suffix}`,
              method: {
                create: "POST",
                read: "GET",
                update: "PUT",
                delete: "DELETE",
              }[operation],
              headers: { "Content-Type": "application/json", ...headers },
            },
            (response) => {
              let text = "";
              response.setEncoding("utf8");
              response.on("data", (chunk: string) => {
                text += chunk;
              });
              response.on("end", () => {
                const status = response.statusCode!;
                try {
                  const data = JSON.parse(text);
                  resolve({
                    failed: status >= 400,
                    data,
                    status,
                    retryAfter: response.headers["retry-after"],
                    error: data.error,
                  });
                } catch (error) {
                  reject(error);
                }
              });
            },
          );
          r.on("error", reject);
          r.end(
            operation === "create" || operation === "update"
              ? JSON.stringify(input)
              : undefined,
          );
        });
      }
      if (surface === "mcp") {
        if (operation === "read") {
          try {
            const response = await client.readResource({
              uri: `beancount://${parts.map(encodeURIComponent).join("/")}/metadata`,
            });
            const content = response.contents[0];
            if (!("text" in content)) throw new Error("Expected metadata text");
            return {
              failed: false,
              data: JSON.parse(content.text),
              error: undefined,
            };
          } catch (error) {
            const failure = error as {
              data?: { code: string; message: string };
              message: string;
            };
            return { failed: true, data: undefined, error: failure.data };
          }
        }
        const r = await client.callTool(
          perOperation({
            operation,
            ...(operation !== "create" && { ledger: ledgerId }),
            ...input,
          }),
        );
        return {
          failed: r.isError === true,
          data: (r.structuredContent as { result?: unknown } | undefined)
            ?.result,
          error: (
            r.structuredContent as
              | { error?: { code: string; message: string } }
              | undefined
          )?.error,
          retryAfter: (
            r.structuredContent as
              | { error?: { retryAfter?: number } }
              | undefined
          )?.error?.retryAfter,
        };
      }
      const args = { ...(operation !== "create" && { ledgerId }), ...input };
      const field = operation === "read" ? "getLedger" : `${operation}Ledger`;
      let r: Awaited<ReturnType<typeof graphql>>;
      if (operation === "create" && "setup" in args) {
        const { setup, ...rest } = args;
        const formattedRest = Object.entries(rest)
          .map(
            ([k, v]) =>
              `${k}:${k === "template" && v !== null ? v : JSON.stringify(v)}`,
          )
          .join(",");
        const argList = formattedRest
          ? `${formattedRest},setup:$setup`
          : "setup:$setup";
        r = await graphql({
          schema,
          source: `mutation($setup:LedgerSetupInput){${field}(${argList}){${fields}}}`,
          variableValues: { setup },
          contextValue: {
            identity: caller,
            rateLimited,
            getCurrentIdentity: () => caller,
            platform,
          },
        });
      } else {
        const formatted = Object.entries(args)
          .map(
            ([k, v]) =>
              `${k}:${k === "template" && v !== null ? v : JSON.stringify(v)}`,
          )
          .join(",");
        r = await graphql({
          schema,
          source: `${operation === "read" ? "query" : "mutation"}{${field}(${formatted}){${operation === "delete" ? "ledgerId" : fields}}}`,
          contextValue: {
            identity: caller,
            rateLimited,
            getCurrentIdentity: () => caller,
            platform,
          },
        });
      }
      const error = r.errors?.[0];
      const formattedError = error && formatError(error.toJSON(), error);
      return {
        failed: Boolean(r.errors),
        data: r.data?.[field],
        error: formattedError && {
          code: formattedError.extensions?.code,
          message: formattedError.message,
        },
        retryAfter: formattedError?.extensions?.retryAfter,
        extensions: formattedError?.extensions,
      };
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}
function expected(name: string, description: string, privateValue: boolean) {
  return {
    id: `alice/${name}`,
    name,
    fullName: `alice/${name}`,
    sshUrl: `ssh://git@example.com:22/alice/${name}.git`,
    httpUrl: `https://example.com/alice/${name}.git`,
    empty: false,
    private: privateValue,
    size: 42,
    createdAt: seed.created_at,
    updatedAt: seed.updated_at,
    description,
    permissions: seed.permissions,
  };
}
describe("ledger lifecycle through actual adapters and workflow", () => {
  it("shares the user budget across real adapters and rotating credentials before mutation", async () => {
    const caller = { ...identity };
    const f = await fixture(caller, undefined, true);
    try {
      // Neither credential spends its own 30-call admin allowance. Together,
      // all three canonical aliases must spend one user's 30-call allowance.
      for (let index = 0; index < 30; index++) {
        caller.tokenId = `tok_rotation_${index % 2}`;
        const description = `accepted ${index}`;
        const result = await f.call(surfaces[index % 3], "update", {
          description,
        });
        expect(result.failed).toBe(false);
        expect(f.records.get("alice/main")?.description).toBe(description);
      }
      expect(f.update).toHaveBeenCalledTimes(30);
      caller.tokenId = "tok_fresh_after_limit";
      for (const surface of surfaces) {
        const result = await f.call(surface, "update", {
          description: "refused",
        });
        expect(result.failed).toBe(true);
        expect(result.error).toMatchObject({ code: "RATE_LIMITED" });
        expect(Number(result.retryAfter)).toBeGreaterThan(0);
        expect(Number(result.retryAfter)).toBeLessThanOrEqual(60);
        if (surface === "rest") expect(result).toMatchObject({ status: 429 });
      }
      expect(f.update).toHaveBeenCalledTimes(30);
      expect(f.records.get("alice/main")?.description).toBe("accepted 29");
      // A spent write/admin operation must not consume an unrelated read.
      for (const surface of surfaces)
        expect((await f.call(surface, "read")).failed).toBe(false);
    } finally {
      await f.close();
    }
  });
  describe.each(surfaces)("ledger denial contract via %s", (surface) => {
    it.each(["missing", "inaccessible"] as const)(
      "conceals %s ledgers identically for reads and deletion",
      async (state) => {
        const f = await fixture({ ...identity, userId: "usr_bob" });
        f.repoGet.mockRejectedValue({ status: 404 });
        if (state === "missing") {
          f.records.delete("alice/main");
          f.adminGet.mockRejectedValue(new FavaApiError("Not found", 404));
        }
        try {
          const deletion = await f.call(surface, "delete");
          const read = await f.call(surface, "read");
          for (const response of [deletion, read]) {
            expect(response.failed).toBe(true);
            expect(response.error).toMatchObject({
              code: "NOT_FOUND",
              message: "Ledger not found",
            });
            if ("status" in response) expect(response.status).toBe(404);
          }
          expect(f.get).not.toHaveBeenCalled();
          expect(f.getPublicApiClient).not.toHaveBeenCalled();
          expect(f.getApiContext).not.toHaveBeenCalled();
          expect(f.remove).not.toHaveBeenCalled();
          if (state === "inaccessible")
            expect(f.collaboratorPermission).toHaveBeenCalledWith(
              "alice",
              "main",
              "bob",
            );
        } finally {
          await f.close();
        }
      },
    );
    // w23-routine/069: a reader was told "Ledger not found" about a ledger it reads.
    it("tells a public-ledger reader that changing it needs admin access", async () => {
      const f = await fixture({ ...identity, userId: "usr_bob" });
      f.records.set("alice/main", {
        ...seed,
        private: false,
        permissions: { admin: false, pull: true, push: false },
      });
      try {
        expect((await f.call(surface, "read")).failed).toBe(false);
        for (const [operation, doing] of [
          ["update", "Changing the settings of"],
          ["delete", "Deleting"],
        ] as const) {
          const response = await f.call(surface, operation);
          expect(response.failed).toBe(true);
          expect(response.error).toMatchObject({
            code: "FORBIDDEN",
            message: `${doing} alice/main requires admin access to it`,
          });
          if ("status" in response) expect(response.status).toBe(403);
        }
        expect(f.remove).not.toHaveBeenCalled();
        expect(f.records.get("alice/main")?.description).toBe("books");
      } finally {
        await f.close();
      }
    });
    it("keeps credential denials distinct from missing ledgers", async () => {
      const f = await fixture({ ...identity, scopes: new Set() });
      try {
        const response = await f.call(surface, "read");
        expect(response.failed).toBe(true);
        expect(response.error?.code).toBe("FORBIDDEN");
        if ("status" in response) expect(response.status).toBe(403);
        expect(f.adminGet).not.toHaveBeenCalled();
        expect(f.get).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
    it("keeps authorization source outages distinct from missing ledgers", async () => {
      const f = await fixture();
      f.adminGet.mockRejectedValue(new Error("source unavailable"));
      try {
        const response = await f.call(surface, "read");
        expect(response.failed).toBe(true);
        expect(response.error?.code).toBe("SERVICE_UNAVAILABLE");
        if ("status" in response) expect(response.status).toBe(503);
        expect(f.get).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });
  });
  it.each(surfaces)(
    "denies the owner a malformed privacy probe before reading ledger content via %s",
    async (surface) => {
      const f = await fixture();
      f.adminGet.mockResolvedValueOnce(envelope({ id: seed.id }));
      try {
        const response = await f.call(surface, "read");
        expect(response.failed).toBe(true);
        expect(response.error?.code).toBe("NOT_FOUND");
        if ("status" in response) expect(response.status).toBe(404);
        expect(f.authorize).toHaveBeenCalledTimes(1);
        expect(f.getUserByUsername).toHaveBeenCalledTimes(1);
        expect(f.adminGet).toHaveBeenCalledTimes(1);
        expect(f.adminGet).toHaveBeenCalledWith("alice", "main");
        expect(f.getApiContext).not.toHaveBeenCalled();
        expect(f.getPublicApiClient).not.toHaveBeenCalled();
        expect(f.get).not.toHaveBeenCalled();
        expect(f.repoGet).not.toHaveBeenCalled();
        expect(f.update).not.toHaveBeenCalled();
        expect(f.remove).not.toHaveBeenCalled();
        expect(f.records.get("alice/main")).toEqual(seed);
      } finally {
        await f.close();
      }
    },
  );
  describe.each(surfaces)("ledger slug validation via %s", (surface) => {
    it.each(["read", "update", "delete"] as const)(
      "rejects malformed targets before any upstream lookup during %s",
      async (operation) => {
        const f = await fixture();
        const names = [
          "main/branches",
          "main%2fbranches",
          "main%252fbranches",
          "main?x=1",
          "main#x",
          "..",
          "%2e%2e",
          "%252e%252e",
          "MAIN",
          "bad name",
          "a".repeat(101),
        ];
        const owners = [
          "alice/other",
          "alice%2fother",
          "alice%252fother",
          "alice?x=1",
          "alice#x",
          ".",
          "..",
          "bad owner",
          "alice\\other",
        ];
        const targets: (readonly [string, string])[] = [
          ...names.map((name) => ["alice", name] as const),
          ...owners.map((owner) => [owner, "main"] as const),
        ];
        try {
          for (const target of targets) {
            const response = await f.call(surface, operation, {}, target);
            expect(response.failed).toBe(true);
            expect(response.error?.code).toBe(
              surface === "rest" ? "VALIDATION_FAILED" : "BAD_USER_INPUT",
            );
            if (surface !== "mcp")
              expect(response.error?.message).toMatch(/slug/i);
            if ("status" in response) expect(response.status).toBe(400);
            expect(f.authorize).not.toHaveBeenCalled();
            expect(f.getUserByUsername).not.toHaveBeenCalled();
            expect(f.repoGet).not.toHaveBeenCalled();
            expect(f.adminGet).not.toHaveBeenCalled();
            expect(f.getApiContext).not.toHaveBeenCalled();
            expect(f.getPublicApiClient).not.toHaveBeenCalled();
            expect(f.get).not.toHaveBeenCalled();
            expect(f.update).not.toHaveBeenCalled();
            expect(f.remove).not.toHaveBeenCalled();
            expect(f.removeItem).not.toHaveBeenCalled();
          }
          expect(f.records.get("alice/main")).toEqual(seed);
        } finally {
          await f.close();
        }
      },
    );
    it("preserves accepted owner casing and punctuation", async () => {
      const f = await fixture();
      try {
        for (const owner of ["ALICE", "Alice.Smith", "User_123", "user-name"]) {
          const ledgerId = `${owner}/main`;
          f.records.set(ledgerId, { ...seed, full_name: ledgerId });
          for (const operation of ["read", "update", "delete"] as const) {
            const response = await f.call(surface, operation, {}, [
              owner,
              "main",
            ]);
            expect(response.failed).toBe(false);
            expect(response.data).toMatchObject(
              operation === "delete" ? { ledgerId } : { id: ledgerId },
            );
          }
          expect(f.records.has(ledgerId)).toBe(false);
        }
      } finally {
        await f.close();
      }
    });
  });
  it.each(surfaces)(
    "creates empty Starter books via %s and reads their contents on every surface",
    async (surface) => {
      const f = await fixture();
      try {
        for (const [name, template] of [
          ["default", undefined],
          ["nullable", null],
          ["starter", "STARTER"],
          ["sample", "SAMPLE"],
        ] as const) {
          const result = await f.call(surface, "create", {
            name,
            ...(template !== undefined && { template }),
          });
          expect(result.failed).toBe(false);
          const ledgerId = `alice/${name}`;
          const paths = Object.keys(f.files.get(ledgerId)!);
          if (template !== "SAMPLE") expect(paths).toEqual(["main.bean"]);
          for (const reader of surfaces) {
            const contents = await Promise.all(
              paths.map((path) => f.readFile(reader, ledgerId, path)),
            );
            const content = contents.join("\n");
            if (template === "SAMPLE") {
              expect(content).toMatch(/^\d{4}-\d{2}-\d{2} [*!] /m);
              expect(paths.length).toBeGreaterThan(1);
            } else {
              expect(content).toContain('option "operating_currency" "USD"');
              expect(content).toContain("1970-01-01 open Assets:Cash");
              expect(content).toContain("1970-01-01 open Equity:Initial");
              // Only account-opening directives: no transactions, balance
              // assertions, pads, or prices can introduce demonstration money.
              const directives = content
                .split("\n")
                .filter((line) => /^\d{4}-\d{2}-\d{2}\s/.test(line));
              expect(directives.length).toBeGreaterThan(20);
              expect(
                directives.every((line) => /^\S+ open \S+$/.test(line)),
              ).toBe(true);
            }
            expect(await f.readFile(reader, "alice/main", "main.bean")).toBe(
              f.existingContent,
            );
          }
        }
      } finally {
        await f.close();
      }
    },
  );
  // w3-routine/m62: one optional argument, the same rules on every surface.
  it.each(surfaces)(
    "creates a Starter in the currency asked for via %s, and refuses it where it does not apply",
    async (surface) => {
      const f = await fixture();
      try {
        const created = await f.call(surface, "create", {
          name: "euro",
          currency: "EUR",
        });
        expect(created.failed).toBe(false);
        const main = f.files.get("alice/euro")!["main.bean"];
        expect(main).toContain('option "operating_currency" "EUR"');
        expect(main.replace('"EUR"', '"USD"')).toBe(
          defaultLedgerTemplate["main.bean"],
        );
        for (const [name, input] of [
          ["lower", { currency: "eur" }],
          ["unknown", { currency: "XXX" }],
          ["sample", { currency: "EUR", template: "SAMPLE" }],
          // This harness writes GraphQL arguments as JSON, which cannot spell
          // an input object; GraphQL reaches the same workflow check, which
          // ledger-workflow.test.ts covers.
          ...(surface === "gql"
            ? []
            : ([
                ["setup", { currency: "EUR", setup: { preset: "blank@1" } }],
              ] as const)),
        ] as const) {
          const refused = await f.call(surface, "create", { name, ...input });
          expect(refused.failed).toBe(true);
          expect(refused.error?.message).toContain("currency");
          expect(f.records.has(`alice/${name}`)).toBe(false);
        }
        expect(f.create).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "creates both templates and updates repository state via %s",
    async (surface) => {
      const f = await fixture();
      try {
        for (const template of [undefined, "SAMPLE"]) {
          const name = template ? "sample" : "starter";
          const result = await f.call(surface, "create", {
            name,
            description: "café",
            private: false,
            ...(template && { template }),
          });
          expect(result.failed).toBe(false);
          expect(result.data).toEqual(expected(name, "café", false));
          expect(f.create.mock.calls.at(-1)?.[0].files).toEqual(
            template ? ledgerWithMultipleFilesTemplate : defaultLedgerTemplate,
          );
        }
        const result = await f.call(surface, "update", {
          name: "renamed",
          description: "",
          private: false,
        });
        expect(result.failed).toBe(false);
        // w23-routine/m13/t002: commits echo the flag — dryRun on REST, dry_run on
        // MCP; this file's GraphQL selection predates the echo.
        expect(result.data).toEqual(
          surface === "gql"
            ? expected("renamed", "", false)
            : {
                ...expected("renamed", "", false),
                ...(surface === "mcp" ? { dry_run: false } : { dryRun: false }),
              },
        );
        expect(f.records.has("alice/main")).toBe(false);
        expect(f.records.get("alice/renamed")?.private).toBe(false);
        expect(f.authorize.mock.calls.map(([v]) => v.action)).toEqual([
          AUTHORIZATION_ACTIONS.LEDGER_CREATE,
          AUTHORIZATION_ACTIONS.LEDGER_CREATE,
          AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_UPDATE,
        ]);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "preserves nullable lifecycle inputs via %s",
    async (surface) => {
      const f = await fixture();
      try {
        expect(
          (
            await f.call(surface, "create", {
              name: "nullable",
              description: null,
              private: null,
              template: null,
            })
          ).failed,
        ).toBe(false);
        // A null `private` means "not specified", which creates a private
        // ledger (w1/173).
        expect(f.create.mock.calls[0][0]).toMatchObject({
          description: null,
          private: true,
        });
        expect(
          (
            await f.call(surface, "update", {
              name: null,
              description: null,
              private: null,
            })
          ).failed,
        ).toBe(false);
        expect(f.update.mock.calls[0][2]).toEqual({
          name: null,
          description: null,
          private: null,
        });
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "creates a private ledger unless publishing is asked for, via %s",
    async (surface) => {
      // Ledgers are financial records. The repository host creates a
      // repository public when `private` is unset, so the workflow decides
      // instead: unset is private, and only an explicit false publishes
      // (w1/173).
      const f = await fixture();
      try {
        for (const [name, privacy, expected] of [
          ["omitted", undefined, true],
          ["null", null, true],
          ["public", false, false],
          ["private", true, true],
        ] as const) {
          const response = await f.call(surface, "create", {
            name,
            ...(privacy === undefined ? {} : { private: privacy }),
          });
          expect(response.failed).toBe(false);
          expect(response.data).toMatchObject({ private: expected });
          expect(f.create.mock.calls.at(-1)?.[0]).toMatchObject({
            private: expected,
          });
        }
      } finally {
        await f.close();
      }
    },
  );
  // w23-routine/037: the repository host's limit came back as a bare
  // "[Description]: MaxSize", and no schema declared it.
  it.each(surfaces)(
    "refuses a description over 2048 characters before the host via %s",
    async (surface) => {
      const f = await fixture();
      const before = f.records.get("alice/main")!.description;
      try {
        for (const [operation, input] of [
          ["create", { name: "long", description: "x".repeat(2049) }],
          ["update", { description: "x".repeat(2049) }],
        ] as const) {
          const r = await f.call(surface, operation, input);
          expect(r.failed).toBe(true);
          expect(r.error?.message).toContain("at most 2048");
        }
        expect(f.records.has("alice/long")).toBe(false);
        expect(f.records.get("alice/main")!.description).toBe(before);
        const atLimit = await f.call(surface, "update", {
          description: "x".repeat(2048),
        });
        expect(atLimit.failed).toBe(false);
        expect(f.records.get("alice/main")!.description).toHaveLength(2048);
      } finally {
        await f.close();
      }
    },
  );
  // w31-routine/645: REST and MCP counted UTF-16 units, so they refused 1,025
  // emoji as "at most 2048 characters" while GraphQL and Gitea accepted them.
  it.each(surfaces)(
    "counts a description in characters, not UTF-16 units, via %s",
    async (surface) => {
      const f = await fixture();
      const preview = surface === "mcp" ? { dry_run: true } : { dryRun: true };
      try {
        for (const description of [
          "💰".repeat(1100),
          "a".repeat(1024) + "💰".repeat(1024),
        ]) {
          const r = await f.call(surface, "update", {
            description,
            ...preview,
          });
          expect(r.error).toBeUndefined();
          expect(r.failed).toBe(false);
        }
        expect(f.records.get("alice/main")!.description).toBe("books");
        for (const description of [
          "💰".repeat(2049),
          "a".repeat(2048) + "💰",
        ]) {
          const r = await f.call(surface, "update", {
            description,
            ...preview,
          });
          expect(r.failed).toBe(true);
          expect(r.error?.message).toContain("at most 2048");
        }
        const atLimit = await f.call(surface, "update", {
          description: "💰".repeat(2048),
        });
        expect(atLimit.failed).toBe(false);
        expect(f.records.get("alice/main")!.description).toBe(
          "💰".repeat(2048),
        );
        const created = await f.call(surface, "create", {
          name: "emoji",
          description: "💰".repeat(2048),
        });
        expect(created.failed).toBe(false);
        expect(f.records.get("alice/emoji")!.description).toBe(
          "💰".repeat(2048),
        );
      } finally {
        await f.close();
      }
    },
  );
  // The requestId bound names characters on every surface (its refusal and
  // its published description), so 200 emoji fit and 201 do not, as the
  // description counts above.
  it.each(surfaces)(
    "counts a create requestId in characters, not UTF-16 units, via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const over = await f.call(surface, "create", {
          name: "emoji-over",
          requestId: "💰".repeat(201),
        });
        expect(over.failed).toBe(true);
        const atLimit = await f.call(surface, "create", {
          name: "emoji",
          requestId: "💰".repeat(200),
        });
        expect(atLimit.failed).toBe(false);
      } finally {
        await f.close();
      }
    },
  );
  // w23-routine/064: the service slugified `x-` into `x` and `a--b` into `a-b`, so
  // the next call by the name sent found nothing.
  it.each(surfaces)(
    "refuses a name the service would store differently via %s",
    async (surface) => {
      const f = await fixture();
      try {
        for (const [name, use] of [
          ["qa-x-", "use 'qa-x'"],
          ["-qa-x", "use 'qa-x'"],
          ["qa--x", "use 'qa-x'"],
          ["_", "at least one letter or number"],
        ] as const) {
          for (const operation of ["create", "update"] as const) {
            const r = await f.call(surface, operation, { name });
            expect(r.failed).toBe(true);
            expect(r.error?.message).toContain("joined by single hyphens");
            expect(r.error?.message).toContain(use);
          }
        }
        expect(f.create).not.toHaveBeenCalled();
        expect(f.update).not.toHaveBeenCalled();
        expect(f.records.has("alice/main")).toBe(true);
        for (const name of ["qa-x", "qa_x"]) {
          const created = await f.call(surface, "create", { name });
          expect(created.failed).toBe(false);
          expect(f.records.has(`alice/${name}`)).toBe(true);
        }
      } finally {
        await f.close();
      }
    },
  );
  // w31-routine/397: over 100 characters the whole slug was offered, so doing what
  // the refusal said was refused again, for the length.
  it.each(surfaces)(
    "refuses a name over 100 characters without offering one as long via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const offers = [
          ["Qa 20261206 " + "x".repeat(95), "qa-20261206-" + "x".repeat(88)],
          [
            "Qa-20261206--" + "y".repeat(90) + "--",
            "qa-20261206-" + "y".repeat(88),
          ],
        ] as const;
        for (const [name, use] of offers) {
          for (const operation of ["create", "update"] as const) {
            const r = await f.call(surface, operation, { name });
            expect(r.failed).toBe(true);
            expect(r.error?.code).toBe(
              surface === "rest" ? "VALIDATION_FAILED" : "BAD_USER_INPUT",
            );
            // REST reports the first issue only, the length, and names no
            // name; MCP and GraphQL name the cut slug.
            if (surface === "rest") {
              expect(r.error?.message).not.toContain("use '");
            } else {
              expect(r.error?.message).toContain(`use '${use}'`);
            }
          }
        }
        expect(f.create).not.toHaveBeenCalled();
        expect(f.update).not.toHaveBeenCalled();
        const created = await f.call(surface, "create", { name: offers[0][1] });
        expect(created.failed).toBe(false);
        expect(f.records.has(`alice/${offers[0][1]}`)).toBe(true);
        const renamed = await f.call(surface, "update", { name: offers[1][1] });
        expect(renamed.failed).toBe(false);
        expect(f.records.has(`alice/${offers[1][1]}`)).toBe(true);
      } finally {
        await f.close();
      }
    },
  );
  // Everything an ordinary delete does, in order. The pinned credentials of
  // both kinds go at the same time.
  const DELETED = [
    "receipts-queued:42",
    "repository-delete",
    "bank-revoke:token:alice",
    "bank-revoke:token:bob",
    "local-bank-delete",
    "oauth-revoke:42",
    "api-key-revoke:42",
  ];
  it.each(surfaces)(
    "deletes the repository, then every member's bank link and the pinned credentials via %s",
    async (surface) => {
      const f = await fixture();
      try {
        const r = await f.call(surface, "delete");
        expect(r.failed).toBe(false);
        // w23-routine/m13/t003: commits echo the flag — dryRun on REST, dry_run on
        // MCP; this file's GraphQL selection predates the echo.
        expect(r.data).toEqual(
          surface === "gql"
            ? { ledgerId: "alice/main" }
            : {
                ledgerId: "alice/main",
                ...(surface === "mcp" ? { dry_run: false } : { dryRun: false }),
              },
        );
        expect(f.records.size).toBe(0);
        expect(f.bankRows()).toEqual([]);
        expect(f.events).toEqual(DELETED);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "changes nothing when the repository delete fails and the ledger is still there via %s",
    async (surface) => {
      const f = await fixture();
      f.remove.mockRejectedValue(new FavaApiError("unavailable", 503));
      try {
        const r = await f.call(surface, "delete");
        expect(r.failed).toBe(true);
        expect(r.error?.code).toBe("SERVICE_UNAVAILABLE");
        expect(f.events).toEqual(["receipts-queued:42"]);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "tells an admin collaborator that only the owner can delete the ledger, and changes nothing, via %s",
    async (surface) => {
      const f = await fixture({ ...identity, userId: "usr_bob" });
      // What Gitea answers everyone but the owner.
      f.remove.mockRejectedValue(
        new FavaApiError("Forbidden", 403, {
          success: false,
          error: "user should be the owner of the repo",
        } as never),
      );
      try {
        const r = await f.call(surface, "delete");
        expect(r.failed).toBe(true);
        expect(r.error).toMatchObject({
          code: "FORBIDDEN",
          message: "Only the owner of alice/main can delete it",
        });
        expect(f.remove).toHaveBeenCalledTimes(1);
        expect(f.events).toEqual(["receipts-queued:42"]);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "finishes a delete whose answer was lost once the ledger is gone via %s",
    async (surface) => {
      const f = await fixture();
      const remove = f.remove.getMockImplementation()!;
      f.remove.mockImplementationOnce(async (owner, name) => {
        await remove(owner, name);
        throw new FavaApiError("late", undefined, undefined, true);
      });
      try {
        const r = await f.call(surface, "delete");
        expect(r.failed).toBe(false);
        expect(r.data).toMatchObject({ ledgerId: "alice/main" });
        expect(f.adminGetById).toHaveBeenCalledWith(42);
        expect(f.bankRows()).toEqual([]);
        expect(f.events).toEqual(DELETED);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "tolerates remote bank cleanup failure as GraphQL does via %s",
    async (surface) => {
      const f = await fixture();
      f.removeItem.mockRejectedValue(new Error("bank unavailable"));
      try {
        expect((await f.call(surface, "delete")).failed).toBe(false);
        expect(f.records.size).toBe(0);
        expect(f.bankRows()).toEqual([]);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "enforces ledger quota before creating any repository via %s",
    async (surface) => {
      const f = await fixture();
      f.subscriptions.mockResolvedValue([]);
      try {
        expect(
          (await f.call(surface, "create", { name: "over-limit" })).failed,
        ).toBe(true);
        expect(f.create).not.toHaveBeenCalled();
        expect(f.records.size).toBe(1);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "lets a refused creation retry with the same requestId via %s",
    async (surface) => {
      // w23-routine/008: the refusal used to leave the requestId "in progress" for
      // 24 hours, so the documented retry answered CONFLICT.
      const f = await fixture();
      const paid = await f.subscriptions();
      f.subscriptions.mockResolvedValue([]);
      const input = { name: "retried", requestId: "req-retry" };
      try {
        const refused = await f.call(surface, "create", input);
        expect(refused.failed).toBe(true);
        expect(refused.error?.code).toBe("RESOURCE_LIMIT_REACHED");
        expect(f.idempotencyRecords.size).toBe(0);

        f.subscriptions.mockResolvedValue(paid);
        const created = await f.call(surface, "create", input);
        expect(created.failed).toBe(false);
        expect(created.data).toMatchObject({ fullName: "alice/retried" });
        const replayed = await f.call(surface, "create", input);
        expect(replayed.failed).toBe(false);
        expect(replayed.data).toMatchObject({ fullName: "alice/retried" });
        expect(f.create).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "returns the ledger of a creation whose answer was lost to the same requestId via %s",
    async (surface) => {
      // w23-routine/567: the lost answer freed the requestId, so the documented
      // retry met its own ledger, as the plan's limit or as a taken name.
      const f = await fixture();
      f.subscriptions.mockResolvedValue([]);
      f.records.clear();
      const make = f.create.getMockImplementation()!;
      f.create.mockImplementationOnce(async (input) => {
        const { data } = await make(input);
        const made = data.data as typeof seed;
        made.created_at = new Date().toISOString();
        throw new FavaApiError("fetch failed");
      });
      const input = { name: "lost", requestId: "req-lost" };
      try {
        const first = await f.call(surface, "create", input);
        expect(first.failed).toBe(true);
        expect(first.error?.code).toBe("SERVICE_UNAVAILABLE");
        const repeated = await f.call(surface, "create", input);
        expect(repeated.failed).toBe(false);
        expect(repeated.data).toMatchObject({ fullName: "alice/lost" });
        const plain = await f.call(surface, "create", { name: "lost" });
        expect(plain.error?.code).toBe("RESOURCE_LIMIT_REACHED");
        expect(f.create).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );
  it("replays a createLedger requestId across GraphQL, REST, and MCP regardless of setup key order, GraphQL null optionals, or omitted vs explicit private: true (w31-routine/503)", async () => {
    const f = await fixture();
    try {
      const fromGql = await f.call("gql", "create", {
        name: "cross-surface",
        description: null,
        private: null,
        requestId: "req-cross-503",
        setup: {
          preset: "PERSONAL",
          title: null,
          operatingCurrency: "EUR",
          historyStart: "2026-02-01",
          capabilities: null,
          modules: [{ id: "INVESTMENTS", propertyName: null }],
          accounts: [
            {
              name: "Assets:Cash",
              currency: null,
              openingState: "KNOWN",
              amount: "100",
            },
          ],
        },
      });
      expect(fromGql.failed).toBe(false);

      const fromRest = await f.call("rest", "create", {
        name: "cross-surface",
        private: true,
        requestId: "req-cross-503",
        setup: {
          accounts: [
            { amount: "100", openingState: "known", name: "Assets:Cash" },
          ],
          modules: [{ id: "investments@1" }],
          historyStart: "2026-02-01",
          operatingCurrency: "EUR",
          preset: "personal@1",
        },
      });
      expect(fromRest.failed).toBe(false);
      expect(fromRest.data).toEqual(fromGql.data);

      const fromMcp = await f.call("mcp", "create", {
        name: "cross-surface",
        requestId: "req-cross-503",
        setup: {
          operatingCurrency: "EUR",
          preset: "personal@1",
          modules: [{ id: "investments@1" }],
          historyStart: "2026-02-01",
          accounts: [
            { openingState: "known", name: "Assets:Cash", amount: "100" },
          ],
        },
      });
      expect(fromMcp.failed).toBe(false);
      expect(fromMcp.data).toEqual(fromGql.data);

      // A genuine mismatch (private: false) is refused on every surface.
      for (const surface of surfaces) {
        const refused = await f.call(surface, "create", {
          name: "cross-surface",
          private: false,
          requestId: "req-cross-503",
          setup:
            surface === "gql"
              ? {
                  preset: "PERSONAL",
                  operatingCurrency: "EUR",
                  historyStart: "2026-02-01",
                  modules: [{ id: "INVESTMENTS" }],
                  accounts: [
                    {
                      name: "Assets:Cash",
                      openingState: "KNOWN",
                      amount: "100",
                    },
                  ],
                }
              : {
                  preset: "personal@1",
                  operatingCurrency: "EUR",
                  historyStart: "2026-02-01",
                  modules: [{ id: "investments@1" }],
                  accounts: [
                    {
                      name: "Assets:Cash",
                      openingState: "known",
                      amount: "100",
                    },
                  ],
                },
        });
        expect(refused.failed).toBe(true);
        expect(refused.error?.code).toBe("VALIDATION_FAILED");
      }
      expect(f.create).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });
  /**
   * w31-routine/391: what tells one CONFLICT from another, where each surface's
   * client reads it — REST `error.metadata`, GraphQL extensions, the MCP
   * envelope — kept only when present.
   */
  const conflictFields = (
    surface: Surface,
    result: {
      error?: unknown;
      extensions?: Record<string, unknown>;
    },
  ) => {
    const error = result.error as
      | ({ metadata?: Record<string, unknown> } & Record<string, unknown>)
      | undefined;
    const source =
      surface === "rest"
        ? error?.metadata
        : surface === "gql"
          ? result.extensions
          : error;
    return {
      code: error?.code,
      ...(source?.requestInProgress !== undefined && {
        requestInProgress: source.requestInProgress,
      }),
      ...(source?.reasonCode !== undefined && {
        reasonCode: source.reasonCode,
      }),
    };
  };
  it.each(surfaces)(
    "refuses a creation whose requestId another attempt is still running with requestInProgress and its reasonCode via %s (w31-routine/391)",
    async (surface) => {
      const f = await fixture();
      const key = (requestId: string) =>
        CACHE_KEYS.ledger.createRequestByUserAndId(identity.userId, requestId);
      try {
        // The request as this surface sends it, fingerprinted by a creation
        // that finished.
        const first = await f.call(surface, "create", {
          name: "twin",
          requestId: "req-first",
        });
        expect(first.failed).toBe(false);
        const { requestHash } = JSON.parse(
          f.idempotencyRecords.get(key("req-first")) as string,
        ) as { requestHash: string };
        // The same creation under another id, still running on another
        // instance: this instance's per-user lock does not see it.
        f.idempotencyRecords.set(
          key("req-twin"),
          JSON.stringify({ requestHash, status: "in-progress" }),
        );
        const refused = await f.call(surface, "create", {
          name: "twin",
          requestId: "req-twin",
        });
        expect(refused.failed).toBe(true);
        expect(conflictFields(surface, refused)).toEqual({
          code: "CONFLICT",
          requestInProgress: true,
          reasonCode: "REQUEST_IN_PROGRESS",
        });
        expect(f.create).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "keeps a taken name's own reasonCode, without requestInProgress, via %s (w31-routine/391)",
    async (surface) => {
      const f = await fixture();
      f.create.mockRejectedValueOnce(
        new FavaApiError("Ledger name conflict", 400, {
          success: false,
          error: "Ledger name conflict",
          code: "LEDGER_NAME_ALREADY_EXISTS",
        }),
      );
      try {
        const refused = await f.call(surface, "create", {
          name: "taken",
          requestId: "req-taken",
        });
        expect(refused.failed).toBe(true);
        expect(conflictFields(surface, refused)).toEqual({
          code: "CONFLICT",
          reasonCode: "LEDGER_NAME_ALREADY_EXISTS",
        });
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "refuses all lifecycle operations without admin authority via %s",
    async (surface) => {
      const f = await fixture({
        ...identity,
        scopes: new Set(["ledger.write"]),
      });
      try {
        for (const operation of ["create", "update", "delete"] as const)
          expect(
            (
              await f.call(
                surface,
                operation,
                operation === "create" ? { name: "denied" } : {},
              )
            ).failed,
          ).toBe(true);
        expect(f.getApiContext).not.toHaveBeenCalled();
        expect(f.getPublicApiClient).not.toHaveBeenCalled();
        expect(f.removeItem).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "refuses ledger creation on a pinned credential via %s",
    async (surface) => {
      // w23-routine/086 reverses the old "account operation even when pinned" rule:
      // a created ledger lands outside the pin, so the creating credential
      // could never see, use, or delete it — permanent litter, plus a spam
      // vector for a leaked pinned key.
      const f = await fixture({ ...identity, ledgerScope: "other/books" });
      try {
        const refused = await f.call(surface, "create", { name: "no-litter" });
        expect(refused.failed).toBe(true);
        expect(JSON.stringify(refused)).toContain("other/books");
        for (const operation of ["update", "delete"] as const)
          expect((await f.call(surface, operation)).failed).toBe(true);
        expect(f.create).not.toHaveBeenCalled();
        expect(f.update).not.toHaveBeenCalled();
        expect(f.remove).not.toHaveBeenCalled();
        expect(f.removeItem).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "rejects invalid ledger names without side effects via %s",
    async (surface) => {
      const f = await fixture();
      try {
        for (const name of ["Bad Name", "a".repeat(101), ""])
          for (const operation of ["create", "update"] as const)
            expect((await f.call(surface, operation, { name })).failed).toBe(
              true,
            );
        expect(f.create).not.toHaveBeenCalled();
        expect(f.update).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it("rejects unknown MCP branches and incompatible arguments", async () => {
    const f = await fixture();
    try {
      for (const args of [
        { operation: "invalid" },
        { operation: "create" },
        { operation: "create", name: "new", ledger: "alice/main" },
        { operation: "update", ledger: "alice/main", template: "SAMPLE" },
        { operation: "delete", ledger: "alice/main", name: "other" },
        // w23-routine/m13/t003: delete + dry_run is a valid preview now (covered in
        // delete-preview-parity); conflicting twins are still incompatible.
        {
          operation: "delete",
          ledger: "alice/main",
          dryRun: true,
          dry_run: false,
        },
      ])
        expect((await f.client.callTool(perOperation(args))).isError).toBe(
          true,
        );
      expect(f.create).not.toHaveBeenCalled();
      expect(f.update).not.toHaveBeenCalled();
      expect(f.remove).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it.each(surfaces)(
    "refuses revoked administrative relationships and source outages via %s",
    async (surface) => {
      const f = await fixture();
      try {
        f.records.get("alice/main")!.permissions = {
          ...seed.permissions,
          admin: false,
        };
        for (const operation of ["update", "delete"] as const)
          expect((await f.call(surface, operation)).failed).toBe(true);
        f.repoGet.mockRejectedValue(new Error("repository source unavailable"));
        for (const operation of ["update", "delete"] as const)
          expect((await f.call(surface, operation)).failed).toBe(true);
        expect(f.update).not.toHaveBeenCalled();
        expect(f.remove).not.toHaveBeenCalled();
        expect(f.removeItem).not.toHaveBeenCalled();
        expect(f.getPublicApiClient).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "preserves best-effort metadata lookup during deletion via %s",
    async (surface) => {
      const f = await fixture();
      f.get.mockRejectedValue(new Error("metadata unavailable"));
      try {
        expect((await f.call(surface, "delete")).failed).toBe(false);
        expect(f.records.size).toBe(0);
        expect(f.bankRows()).toHaveLength(2);
        expect(f.removeItem).not.toHaveBeenCalled();
        expect(f.deleteBankRows).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it("uses a pinned target when the MCP mutation omits ledger", async () => {
    const f = await fixture({ ...identity, ledgerScope: "alice/main" });
    try {
      const result = await f.client.callTool(
        perOperation({ operation: "update", description: "pinned" }),
      );
      expect(result.isError).not.toBe(true);
      expect(f.records.get("alice/main")?.description).toBe("pinned");
    } finally {
      await f.close();
    }
  });
});

// ADR 001 D2: the app signs in through GraphQL and REST, never MCP, which
// refuses sessions and is not the app OAuth client's audience.
it.each(
  (["rest", "gql"] as const).flatMap((surface) =>
    APP_CALLERS.map(([name, caller]) => ({ surface, name, caller })),
  ),
)(
  "$name creates beyond the free ledger cap via $surface only with the app's header",
  async ({ surface, caller }) => {
    for (const [appId, mobile] of [
      [undefined, false],
      ["unknown-app", false],
      ["beancount-mobile,unknown-app", false],
      ["BEANCOUNT-MOBILE", false],
      ["beancount-mobile", true],
      ["mobile-beancount", true],
    ] as const) {
      const f = await fixture(caller, appId);
      f.subscriptions.mockResolvedValue([]);
      try {
        const result = await f.call(surface, "create", { name: "second" });
        expect(result.failed).toBe(!mobile);
        expect(f.records.has("alice/second")).toBe(mobile);
        if (mobile) {
          // No `private` given: created private (w1/173).
          expect(result.data).toEqual(expected("second", "", true));
          expect(f.files.get("alice/second")).toEqual(defaultLedgerTemplate);
        }
        expect(f.create).toHaveBeenCalledTimes(mobile ? 1 : 0);
        if (mobile) expect(f.subscriptions).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    }
  },
);
it.each(
  surfaces.flatMap((surface) =>
    sendingAppIds(NON_APP_CALLERS).map((c) => ({ surface, ...c })),
  ),
)(
  "holds $name sending $appId to the free ledger cap via $surface",
  async ({ surface, caller, appId }) => {
    const f = await fixture(caller, appId);
    f.subscriptions.mockResolvedValue([]);
    try {
      const result = await f.call(surface, "create", { name: "second" });
      expect(result.failed).toBe(true);
      expect(result.error?.code).toBe("RESOURCE_LIMIT_REACHED");
      expect(f.records.has("alice/second")).toBe(false);
      expect(f.create).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);
it.each(surfaces)(
  "mobile cannot create without administrative scope via %s",
  async (surface) => {
    const f = await fixture(
      viaApp(
        { ...identity, scopes: new Set(["ledger.read"]) },
        "beancount-mobile",
      ),
      "beancount-mobile",
    );
    try {
      expect((await f.call(surface, "create", { name: "second" })).failed).toBe(
        true,
      );
      expect(f.create).not.toHaveBeenCalled();
      expect(f.subscriptions).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);
it.each(surfaces)(
  "refuses a whitespace-only requestId on createLedger via %s without touching Redis (w31-routine/044)",
  async (surface) => {
    const f = await fixture();
    try {
      for (const requestId of ["   ", "\t\n"]) {
        const result = await f.call(surface, "create", {
          name: "blank-req",
          requestId,
        });
        expect(result.failed).toBe(true);
        expect(result.error).toMatchObject({
          code: "VALIDATION_FAILED",
          message: expect.stringContaining("requestId"),
        });
        if (surface === "rest") {
          expect(result).toMatchObject({
            status: 400,
            error: { metadata: { field: "requestId" } },
          });
        }
      }
      expect(f.idempotencyRecords.size).toBe(0);
      expect(f.create).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);
