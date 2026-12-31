import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PlaidItemService } from "@/features/plaid/service/plaid-item-service";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import { PlaidQueryResolver } from "@/features/plaid/api/resolvers/plaid-resolver.query";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { BANK_NOT_FOUND_HINT } from "@/shared/errors/lookup-hints";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w23-routine/004. `banks/{itemId}` looked the item up before authorizing and ignored
 * the ledger in its path: a missing id answered BAD_USER_INPUT "Plaid Item
 * not found" while an existing foreign one answered the concealed NOT_FOUND,
 * a credential without bank authority learned which ids exist, and another
 * ledger's bank was returned under this ledger's URI.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const REPOS: Record<string, number> = {
  "alice/main": 1,
  "alice/other": 2,
  "bob/private": 3,
};
const ITEMS = {
  pitm_main: { userId: "usr_alice", ledgerRepoId: 1 },
  pitm_fresh: { userId: "usr_alice", ledgerRepoId: 1 },
  pitm_other: { userId: "usr_alice", ledgerRepoId: 2 },
  pitm_bob: { userId: "usr_bob", ledgerRepoId: 1 },
  pitm_elsewhere: { userId: "usr_bob", ledgerRepoId: 3 },
} as const;
/**
 * The newest sync log per connection, as the sync service writes them: a
 * success with its completion time, a failure with its error and none.
 * `pitm_fresh` never synced.
 */
const SYNC_LOGS: Record<string, object> = {
  pitm_main: {
    status: "success",
    startedAt: new Date("2026-12-01T10:00:00Z"),
    completedAt: new Date("2026-12-01T10:00:09Z"),
    transactionsAdded: 3,
  },
  pitm_other: {
    status: "failed",
    startedAt: new Date("2026-12-02T08:30:00Z"),
    transactionsAdded: 0,
    errorMessage: "ITEM_LOGIN_REQUIRED",
  },
};
const admin: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};
const readWrite: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_rw",
  ledgerScope: "alice/main",
};

const stored = (id: keyof typeof ITEMS) => ({
  id,
  itemId: `plaid-${id}`,
  institutionId: "ins_1",
  institutionName: "Fixture Bank",
  status: "active",
  createdAt: new Date("2026-10-01T00:00:00Z"),
  updatedAt: new Date("2026-10-01T00:00:00Z"),
  ...ITEMS[id],
});

let currentResolver: PlaidQueryResolver;
let currentMutation: PlaidMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [PlaidQueryResolver, PlaidMutationResolver],
    container: {
      get: (ctor) =>
        ctor === PlaidMutationResolver ? currentMutation : currentResolver,
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

async function fixture(identity: Identity) {
  const getById = jest.fn(async (_db: unknown, id: string) =>
    id in ITEMS ? stored(id as keyof typeof ITEMS) : null,
  );
  const getLedger = jest.fn(async (owner: string, name: string) => ({
    data: { success: true, data: { id: REPOS[`${owner}/${name}`] } },
  }));
  const fava = {
    getAdminClient: () => ({
      ledgers: {
        getLedger,
      },
      admin: {
        getLedgerByRepoId: async (repoId: number) => ({
          data: {
            success: true,
            data: {
              full_name: Object.keys(REPOS).find((k) => REPOS[k] === repoId),
            },
          },
        }),
      },
    }),
  };
  const gitea = {
    getUserApiClient: async () => ({
      repos: {
        repoGet: async (owner: string, name: string) => ({
          data: {
            id: REPOS[`${owner}/${name}`],
            permissions: { admin: true, push: true, pull: true },
          },
        }),
      },
    }),
  };
  const getAccountById = jest.fn(async (_db: unknown, id: string) =>
    id === "pacc_main"
      ? { id, plaidItemId: "pitm_main", accountName: "Checking" }
      : null,
  );
  const updateForItem = jest.fn(async () => true);
  const getLatestByItemIds = jest.fn(async (_db: unknown, ids: string[]) => {
    return new Map(
      ids.filter((id) => id in SYNC_LOGS).map((id) => [id, SYNC_LOGS[id]]),
    );
  });
  const models = {
    plaidItem: {
      getById,
      getByLedgerRepoIdAndUserId: async (
        _db: unknown,
        repoId: number,
        userId: string,
      ) =>
        (Object.keys(ITEMS) as (keyof typeof ITEMS)[])
          .filter(
            (id) =>
              ITEMS[id].ledgerRepoId === repoId && ITEMS[id].userId === userId,
          )
          .map(stored),
    },
    plaidAccount: {
      getById: getAccountById,
      updateForItem,
      getEnabledByLedgerRepoIdAndUserId: async (
        _db: unknown,
        repoId: number,
        userId: string,
      ) =>
        repoId === 1 && userId === "usr_alice"
          ? [
              {
                id: "pacc_main",
                plaidItemId: "pitm_main",
                accountId: "plaid-acc-main",
                accountName: "Checking",
                accountType: "depository",
                currency: "USD",
                enabled: true,
                institutionName: "Fixture Bank",
                createdAt: new Date("2026-10-01T00:00:00Z"),
                updatedAt: new Date("2026-10-01T00:00:00Z"),
              },
            ]
          : [],
    },
    plaidSyncLog: { getLatestByItemIds },
  };
  const authorization = new AuthorizationService(
    new SourceBackedRelationshipEvaluator(
      {} as never,
      models as never,
      gitea as never,
      fava as never,
    ),
    jest.fn(),
  );
  const authorizeOrThrow = jest.spyOn(authorization, "authorizeOrThrow");
  const service = new PlaidItemService(
    {} as never,
    fava as never,
    models as never,
    {} as never,
    authorization,
    {} as never,
  );
  // Plaid itself is never reached: every case here is refused first.
  const sync = new PlaidSyncService(
    {} as never,
    fava as never,
    models as never,
    {} as never,
    authorization,
  );
  currentResolver = new PlaidQueryResolver(service);
  currentMutation = new PlaidMutationResolver(service, sync);
  const rest = await startV1TestServer(
    { services: { plaidItem: service } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    {
      identity,
      services: { plaidItem: service },
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "bank-item-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const gqlData = async (source: string, variableValues = {}) => {
    const result = await graphql({
      schema,
      source,
      variableValues,
      contextValue: { identity, getCurrentIdentity: () => identity },
    });
    expect(result.errors).toBeUndefined();
    return result.data as Record<string, unknown>;
  };
  const resourceJson = async (uri: string) => {
    const content = (await client.readResource({ uri })).contents[0];
    if (!("text" in content)) throw new Error("Expected text");
    return JSON.parse(content.text);
  };
  const LAST_SYNC =
    "lastSync { status timestamp transactionsAdded errorMessage }";
  return {
    authorizeOrThrow,
    getLatestByItemIds,
    /**
     * Each surface's bank listings, the reads the not-found hint names, as
     * the id fields it tells a caller to tell apart (w31-routine/409).
     */
    listings: async () => {
      const ids = (
        rows: Record<string, unknown>[],
        plaid: "itemId" | "accountId",
      ) => rows.map((row) => ({ id: row.id, [plaid]: row[plaid] }));
      const restRows = async (path: string) => {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
        );
        expect(response.status).toBe(200);
        return (await response.json()) as Record<string, unknown>[];
      };
      const tool = await client.callTool({
        name: "listBankConnections",
        arguments: { ledger: "alice/main" },
      });
      expect(tool.isError).toBeFalsy();
      const listed = JSON.parse(
        JSON.stringify((tool.structuredContent as { result: unknown }).result),
      ) as Record<"connections" | "accounts", Record<string, unknown>[]>;
      const gql = await gqlData(
        `{ getPlaidItems(ledgerId: "alice/main") { id itemId } getPlaidAccountsForLedger(ledgerId: "alice/main") { id accountId } }`,
      );
      return {
        rest: {
          connections: ids(await restRows("banks"), "itemId"),
          accounts: ids(await restRows("bank-accounts"), "accountId"),
        },
        mcp: {
          connections: ids(listed.connections, "itemId"),
          accounts: ids(listed.accounts, "accountId"),
        },
        gql: {
          connections: ids(
            gql.getPlaidItems as Record<string, unknown>[],
            "itemId",
          ),
          accounts: ids(
            gql.getPlaidAccountsForLedger as Record<string, unknown>[],
            "accountId",
          ),
        },
      };
    },
    /** Each surface's connection rows, as `{ id, lastSync }` (w31-routine/m1). */
    lastSyncs: async (ledger = "alice/main") => {
      const pick = (rows: { id: string; lastSync: unknown }[]) =>
        rows.map(({ id, lastSync }) => ({ id, lastSync }));
      const restList = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/${ledger}/banks`,
      );
      expect(restList.status).toBe(200);
      const tool = await client.callTool({
        name: "listBankConnections",
        arguments: { ledger },
      });
      expect(tool.isError).toBeFalsy();
      const gql = await gqlData(
        `query($ledgerId: String!) { getPlaidItems(ledgerId: $ledgerId) { id ${LAST_SYNC} } }`,
        { ledgerId: ledger },
      );
      return {
        rest: pick(await restList.json()),
        mcp: pick(await resourceJson(`beancount://${ledger}/banks`)),
        // The in-memory transport hands over the result object as built;
        // the HTTP transport sends JSON, so compare what a client receives.
        tool: pick(
          JSON.parse(
            JSON.stringify(
              (
                tool.structuredContent as {
                  result: { connections: { id: string; lastSync: unknown }[] };
                }
              ).result.connections,
            ),
          ),
        ),
        gql: pick(gql.getPlaidItems as { id: string; lastSync: unknown }[]),
      };
    },
    /** One connection's `lastSync` on each surface (w31-routine/m1). */
    lastSyncOf: async (id: string, ledger = "alice/main") => {
      const restOne = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/${ledger}/banks/${id}`,
      );
      expect(restOne.status).toBe(200);
      const gql = await gqlData(
        `query($id: String!) { getPlaidItem(id: $id) { ${LAST_SYNC} } }`,
        { id },
      );
      return {
        rest: (await restOne.json()).lastSync,
        mcp: (await resourceJson(`beancount://${ledger}/banks/${id}`)).lastSync,
        gql: (gql.getPlaidItem as { lastSync: unknown }).lastSync,
      };
    },
    getLedger,
    getById,
    getAccountById,
    updateForItem,
    /** Map a bank account on each surface; each result's code, or `ok`. */
    map: async (accountId: string, ledgerAccount = "Assets:Bank") => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/bank-accounts/${accountId}/mapping`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ledgerAccount }),
        },
      );
      const restBody =
        response.status === 200
          ? undefined
          : ((await response.json()) as {
              error: {
                code: string;
                message?: string;
                metadata?: { field?: string; hint?: string };
              };
            });
      const restCode = response.status === 200 ? "ok" : restBody!.error.code;
      const tool = await client.callTool({
        name: "mapBankAccount",
        arguments: {
          ledger: "alice/main",
          account_id: accountId,
          ledger_account: ledgerAccount,
        },
      });
      const mcpError = tool.isError
        ? (
            tool.structuredContent as {
              error: { code: string; message?: string; hint?: string };
            }
          ).error
        : undefined;
      const mcpCode = mcpError ? mcpError.code : "ok";
      const gql = await graphql({
        schema,
        source: `mutation($accountId: String!, $ledgerAccount: String!) { updatePlaidAccountMapping(accountId: $accountId, ledgerAccount: $ledgerAccount, ledgerId: "alice/main") }`,
        variableValues: { accountId, ledgerAccount },
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      const gqlError = gql.errors?.[0];
      const gqlFormatted = gqlError
        ? formatError(gqlError.toJSON(), gqlError)
        : undefined;
      const gqlCode = gqlFormatted ? gqlFormatted.extensions?.code : "ok";
      return {
        rest: restCode,
        mcp: mcpCode,
        gql: gqlCode,
        restStatus: response.status,
        restError: restBody?.error,
        mcpError,
        gqlExtensions: gqlFormatted?.extensions,
      };
    },
    /** Set a bank account's currency on each surface; each result's code, or `ok`. */
    setCurrency: async (accountId: string, currency = "USD") => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/bank-accounts/${accountId}/currency`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ currency }),
        },
      );
      const restBody =
        response.status === 200
          ? undefined
          : ((await response.json()) as {
              error: {
                code: string;
                message?: string;
                metadata?: { field?: string; hint?: string };
              };
            });
      const restCode = response.status === 200 ? "ok" : restBody!.error.code;
      const tool = await client.callTool({
        name: "setBankAccountCurrency",
        arguments: {
          ledger: "alice/main",
          accountId,
          currency,
        },
      });
      const mcpError = tool.isError
        ? (
            tool.structuredContent as {
              error: { code: string; message?: string; hint?: string };
            }
          ).error
        : undefined;
      const mcpCode = mcpError ? mcpError.code : "ok";
      const gql = await graphql({
        schema,
        source: `mutation($accountId: String!, $currency: String!) { updatePlaidAccountCurrency(accountId: $accountId, currency: $currency, ledgerId: "alice/main") }`,
        variableValues: { accountId, currency },
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      const gqlError = gql.errors?.[0];
      const gqlFormatted = gqlError
        ? formatError(gqlError.toJSON(), gqlError)
        : undefined;
      const gqlCode = gqlFormatted ? gqlFormatted.extensions?.code : "ok";
      return {
        rest: restCode,
        mcp: mcpCode,
        gql: gqlCode,
        restStatus: response.status,
        restError: restBody?.error,
        mcpError,
        gqlExtensions: gqlFormatted?.extensions,
      };
    },
    rest: async (id: string, ledger = "alice/main") => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/${ledger}/banks/${id}`,
      );
      const body = (await response.json()) as {
        id?: string;
        error?: {
          code: string;
          message: string;
          metadata?: { hint?: string };
        };
      };
      return { status: response.status, body };
    },
    mcp: (id: string, ledger = "alice/main") =>
      client.readResource({ uri: `beancount://${ledger}/banks/${id}` }),
    gql: async (id: string) => {
      const result = await graphql({
        schema,
        source: `query($id: String!) { getPlaidItem(id: $id) { id } }`,
        variableValues: { id },
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      return result;
    },
    /** GraphQL's sync, with the ledger it requires sent blank. */
    gqlSyncBlankLedger: (itemId: string) =>
      graphql({
        schema,
        source: `mutation($itemId: String!) { syncPlaidTransactions(itemId: $itemId, ledgerId: "") { success } }`,
        variableValues: { itemId },
        contextValue: { identity, getCurrentIdentity: () => identity },
      }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const gqlCode = (result: Awaited<ReturnType<typeof graphql>>) => {
  const error = result.errors?.[0];
  if (!error) throw new Error("Expected a GraphQL error");
  return formatError(error.toJSON(), error).extensions?.code;
};
const gqlHint = (result: Awaited<ReturnType<typeof graphql>>) => {
  const error = result.errors?.[0];
  if (!error) throw new Error("Expected a GraphQL error");
  return formatError(error.toJSON(), error).extensions?.hint;
};
/** The error as a GraphQL client receives it. */
const gqlFormatted = (result: Awaited<ReturnType<typeof graphql>>) => {
  const error = result.errors?.[0];
  if (!error) throw new Error("Expected a GraphQL error");
  return JSON.parse(JSON.stringify(formatError(error.toJSON(), error)));
};

/**
 * Where each surface lists bank connections and accounts, which a bank
 * NOT_FOUND names (w31-routine/409). It named only MCP's `listBankConnections` on all
 * three.
 */
const BANK_LISTING = {
  mcp: "MCP `listBankConnections`",
  gql: "GraphQL `getPlaidItems` and `getPlaidAccountsForLedger`",
  rest: "REST `GET /api-gateway/v1/ledgers/{owner}/{name}/banks` and `GET /api-gateway/v1/ledgers/{owner}/{name}/bank-accounts`",
};
const expectBankHints = (hints: Record<keyof typeof BANK_LISTING, unknown>) => {
  for (const surface of ["rest", "mcp", "gql"] as const) {
    expect(hints[surface]).toBe(BANK_NOT_FOUND_HINT);
    expect(hints[surface]).toContain(BANK_LISTING[surface]);
  }
};

describe("the bank listings a bank NOT_FOUND names, on REST, MCP and GraphQL", () => {
  it("each carries the row `id` beside Plaid's `itemId` and `accountId`", async () => {
    const f = await fixture(admin);
    try {
      const listings = await f.listings();
      const expected = {
        connections: [
          { id: "pitm_main", itemId: "plaid-pitm_main" },
          { id: "pitm_fresh", itemId: "plaid-pitm_fresh" },
        ],
        accounts: [{ id: "pacc_main", accountId: "plaid-acc-main" }],
      };
      expect(listings).toEqual({
        rest: expected,
        mcp: expected,
        gql: expected,
      });
    } finally {
      await f.close();
    }
  });
});

describe("one linked bank on REST, MCP and GraphQL", () => {
  it("returns the ledger's own bank on every surface", async () => {
    const f = await fixture(admin);
    try {
      const rest = await f.rest("pitm_main");
      expect(rest.status).toBe(200);
      expect(rest.body.id).toBe("pitm_main");
      const mcp = await f.mcp("pitm_main");
      const content = mcp.contents[0];
      if (!("text" in content)) throw new Error("Expected text");
      expect(JSON.parse(content.text).id).toBe("pitm_main");
      const gql = await f.gql("pitm_main");
      expect(gql.errors).toBeUndefined();
      expect(gql.data).toEqual({ getPlaidItem: { id: "pitm_main" } });
    } finally {
      await f.close();
    }
  });

  it.each([
    ["a missing id", "pitm_missing"],
    ["another user's bank on this ledger", "pitm_bob"],
  ])(
    "conceals %s as the same NOT_FOUND on every surface",
    async (_case, id) => {
      const f = await fixture(admin);
      try {
        const rest = await f.rest(id);
        expect(rest.status).toBe(404);
        expect(rest.body.error).toMatchObject({
          code: "NOT_FOUND",
          message: "Bank connection not found",
        });
        const mcp = await f.mcp(id).then(
          () => undefined,
          (error: { data?: { code?: string; hint?: string } }) => error.data,
        );
        expect(mcp?.code).toBe("NOT_FOUND");
        expect(gqlCode(await f.gql(id))).toBe("NOT_FOUND");
        expect((await f.gql(id)).errors?.[0]?.message).toBe(
          "Bank connection not found",
        );
        // w31-routine/409: each surface is pointed at its own bank listings.
        expectBankHints({
          rest: rest.body.error?.metadata?.hint,
          mcp: mcp?.hint,
          gql: gqlHint(await f.gql(id)),
        });
      } finally {
        await f.close();
      }
    },
  );

  it("does not return another ledger's bank under this ledger's path", async () => {
    const f = await fixture(admin);
    try {
      const rest = await f.rest("pitm_other");
      expect(rest.status).toBe(404);
      expect(rest.body.error).toMatchObject({
        code: "NOT_FOUND",
        message: "Bank connection not found",
      });
      await expect(f.mcp("pitm_other")).rejects.toMatchObject({
        data: { code: "NOT_FOUND" },
      });
      // Under its own ledger it is still reachable, and GraphQL, which names
      // no ledger, resolves the item's own.
      expect((await f.rest("pitm_other", "alice/other")).status).toBe(200);
      expect((await f.gql("pitm_other")).data).toEqual({
        getPlaidItem: { id: "pitm_other" },
      });
    } finally {
      await f.close();
    }
  });

  it("refuses a credential without bank authority before looking the id up", async () => {
    const f = await fixture(readWrite);
    try {
      for (const id of ["pitm_main", "pitm_missing"]) {
        const rest = await f.rest(id);
        expect(rest.status).toBe(403);
        expect(rest.body.error?.code).toBe("FORBIDDEN");
        await expect(f.mcp(id)).rejects.toMatchObject({
          data: { code: "FORBIDDEN" },
        });
        // GraphQL names no ledger; a pinned credential is held to its pin.
        expect(gqlCode(await f.gql(id))).toBe("FORBIDDEN");
      }
      expect(f.getById).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

/**
 * GraphQL `getPlaidItem` names no ledger. For every caller a missing id and
 * another user's bank answer alike, naming neither that user nor their
 * ledger, and a pinned key is held to its pin. So does its sync when the
 * ledger is sent blank.
 */
describe("a bank id on GraphQL, which names no ledger", () => {
  const session: Identity = {
    userId: "usr_alice",
    method: "session",
    scopes: new Set(),
    tokenId: "tok_session",
  };
  const unpinnedKey: Identity = {
    userId: "usr_alice",
    method: "apikey",
    scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
    tokenId: "tok_key",
  };
  const pinnedKey: Identity = {
    ...unpinnedKey,
    tokenId: "tok_pinned",
    ledgerScope: "alice/main",
  };
  const CALLERS = [
    ["a session", session],
    ["an unpinned key", unpinnedKey],
    ["a pinned key", pinnedKey],
  ] as const;
  // Another user's bank on the caller's ledger, and on that user's own.
  const FOREIGN = ["pitm_bob", "pitm_elsewhere"];
  const NAMES_FOREIGN_OWNER = /usr_bob|bob(\/|%2F)private/i;

  it.each(CALLERS)(
    "answers %s the same for a missing id and another user's bank",
    async (_caller, identity) => {
      const f = await fixture(identity);
      try {
        const missing = gqlFormatted(await f.gql("pitm_missing"));
        expect(missing).toMatchObject({
          message: "Bank connection not found",
          extensions: { code: "NOT_FOUND", hint: BANK_NOT_FOUND_HINT },
        });
        for (const id of FOREIGN) {
          const foreign = gqlFormatted(await f.gql(id));
          expect(foreign).toEqual(missing);
          expect(JSON.stringify(foreign)).not.toMatch(NAMES_FOREIGN_OWNER);
        }
      } finally {
        await f.close();
      }
    },
  );

  it.each(CALLERS)(
    "syncs nothing for %s with a blank ledger, answering a missing id and another user's bank alike",
    async (_caller, identity) => {
      const f = await fixture(identity);
      try {
        const missing = gqlFormatted(
          await f.gqlSyncBlankLedger("pitm_missing"),
        );
        expect(missing.extensions.code).toBe("NOT_FOUND");
        for (const id of FOREIGN) {
          const foreign = gqlFormatted(await f.gqlSyncBlankLedger(id));
          expect(foreign).toEqual(missing);
          expect(JSON.stringify(foreign)).not.toMatch(NAMES_FOREIGN_OWNER);
        }
        expect(f.getById).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each([[["ledger.read"]], [["ledger.read", "ledger.write"]]])(
    "refuses an unpinned token with %j the same for every id, before any lookup",
    async (scopes) => {
      const f = await fixture({
        userId: "usr_alice",
        method: "oauth",
        scopes: new Set(scopes),
        tokenId: "tok_unpinned",
      });
      try {
        const missing = gqlFormatted(await f.gql("pitm_missing"));
        expect(missing.extensions).toMatchObject({
          code: "FORBIDDEN",
          action: "bank.connection.read",
          reason: "credential_not_permitted",
          hint: expect.stringContaining('"ledger.admin"'),
        });
        for (const id of ["pitm_main", "pitm_other", ...FOREIGN]) {
          expect(gqlFormatted(await f.gql(id))).toEqual(missing);
        }
        expect(f.getById).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("still returns the caller's own bank on any of its ledgers", async () => {
    for (const identity of [session, unpinnedKey]) {
      const f = await fixture(identity);
      try {
        for (const id of ["pitm_main", "pitm_other"]) {
          expect((await f.gql(id)).data).toEqual({ getPlaidItem: { id } });
        }
      } finally {
        await f.close();
      }
    }
    const f = await fixture(pinnedKey);
    try {
      expect((await f.gql("pitm_main")).data).toEqual({
        getPlaidItem: { id: "pitm_main" },
      });
      // Its own bank on a ledger the pin does not reach reads as missing.
      expect(gqlFormatted(await f.gql("pitm_other"))).toEqual(
        gqlFormatted(await f.gql("pitm_missing")),
      );
    } finally {
      await f.close();
    }
  });
});

/**
 * w23-routine/024. The account-level bank tools looked the account up before
 * authorizing: a credential without bank authority was told "Account not
 * found" (BAD_USER_INPUT) for a missing id, an argument error for a scope
 * problem, and the answer differed by whether the id existed.
 */
describe("mapping a bank account on REST, MCP and GraphQL", () => {
  it("maps the ledger's own account", async () => {
    const f = await fixture(admin);
    try {
      expect(await f.map("pacc_main")).toMatchObject({
        rest: "ok",
        mcp: "ok",
        gql: "ok",
      });
      expect(f.updateForItem).toHaveBeenCalledTimes(3);
    } finally {
      await f.close();
    }
  });

  it("answers a missing account with the concealed NOT_FOUND", async () => {
    const f = await fixture(admin);
    try {
      const missing = await f.map("nope");
      expect(missing).toMatchObject({
        rest: "NOT_FOUND",
        mcp: "NOT_FOUND",
        gql: "NOT_FOUND",
      });
      // w31-routine/409: an account miss names each surface's own listings too.
      expectBankHints({
        rest: missing.restError?.metadata?.hint,
        mcp: missing.mcpError?.hint,
        gql: missing.gqlExtensions?.hint,
      });
      expect(f.updateForItem).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("refuses a credential without bank authority before any lookup", async () => {
    const f = await fixture(readWrite);
    try {
      for (const accountId of ["pacc_main", "nope"]) {
        expect(await f.map(accountId)).toMatchObject({
          rest: "FORBIDDEN",
          mcp: "FORBIDDEN",
          gql: "FORBIDDEN",
        });
        expect(await f.setCurrency(accountId)).toMatchObject({
          rest: "FORBIDDEN",
          mcp: "FORBIDDEN",
          gql: "FORBIDDEN",
        });
      }
      expect(f.getAccountById).not.toHaveBeenCalled();
      expect(f.updateForItem).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it.each([
    "Assets:Bank:Checking",
    "Assets:Bank:日本",
    // A ledger can have these open, though no form opens one (w23-routine/581).
    "Assets:银行",
    "Assets:Bank:Melli:۱۲۳۴",
  ])(
    "accepts valid ledgerAccount %j on every surface",
    async (ledgerAccount) => {
      const f = await fixture(admin);
      try {
        expect(await f.map("pacc_main", ledgerAccount)).toMatchObject({
          rest: "ok",
          mcp: "ok",
          gql: "ok",
        });
        expect(f.updateForItem).toHaveBeenCalledTimes(3);
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    "",
    "   ",
    "not-an-account",
    "Assets:Bad Account",
    "assets:checking",
    "Assets",
    // No option can name this root, so no ledger opens it (w31-routine/252).
    "资产:银行",
  ])(
    "refuses invalid ledgerAccount %j as BAD_USER_INPUT before auth, Fava, or Postgres",
    async (ledgerAccount) => {
      const f = await fixture(admin);
      try {
        const res = await f.map("pacc_nonexistent", ledgerAccount);
        expect(res).toMatchObject({
          rest: "BAD_USER_INPUT",
          mcp: "BAD_USER_INPUT",
          gql: "BAD_USER_INPUT",
          restStatus: 400,
          restError: expect.objectContaining({
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("ledgerAccount"),
          }),
          mcpError: expect.objectContaining({
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("ledgerAccount"),
          }),
          gqlExtensions: expect.objectContaining({
            code: "BAD_USER_INPUT",
            field: "ledgerAccount",
          }),
        });
        expect(f.authorizeOrThrow).not.toHaveBeenCalled();
        expect(f.getLedger).not.toHaveBeenCalled();
        expect(f.getAccountById).not.toHaveBeenCalled();
        expect(f.updateForItem).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(["USD", "EUR", "VBTLX", "QA20261205RLONGCURRENCYTOKEN", "/QAESZ26"])(
    "accepts valid currency %j on every surface",
    async (currency) => {
      const f = await fixture(admin);
      try {
        expect(await f.setCurrency("pacc_main", currency)).toMatchObject({
          rest: "ok",
          mcp: "ok",
          gql: "ok",
        });
        expect(f.updateForItem).toHaveBeenCalledTimes(3);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["", "   ", "usd", "123", "not a currency"])(
    "refuses invalid currency %j as BAD_USER_INPUT before auth, Fava, or Postgres",
    async (currency) => {
      const f = await fixture(admin);
      try {
        const res = await f.setCurrency("pacc_nonexistent", currency);
        expect(res).toMatchObject({
          rest: "BAD_USER_INPUT",
          mcp: "BAD_USER_INPUT",
          gql: "BAD_USER_INPUT",
          restStatus: 400,
          restError: expect.objectContaining({
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("currency"),
          }),
          mcpError: expect.objectContaining({
            code: "BAD_USER_INPUT",
            message: expect.stringContaining("currency"),
          }),
          gqlExtensions: expect.objectContaining({
            code: "BAD_USER_INPUT",
            field: "currency",
          }),
        });
        expect(f.authorizeOrThrow).not.toHaveBeenCalled();
        expect(f.getLedger).not.toHaveBeenCalled();
        expect(f.getAccountById).not.toHaveBeenCalled();
        expect(f.updateForItem).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w31-routine/m1. GraphQL resolved `PlaidItemType.lastSync` from a loader of its own,
 * and the REST and MCP rows had no such field, so a client off GraphQL could
 * not tell when a bank feed last synced or what that sync reported. The rows
 * now carry it from the service read every surface shares.
 */
describe("a bank connection's last sync on REST, MCP and GraphQL", () => {
  const succeeded = {
    status: "success",
    timestamp: "2026-12-01T10:00:09.000Z",
    transactionsAdded: 3,
    errorMessage: null,
  };

  it("lists the same last sync on every surface, null for a connection that never synced", async () => {
    const f = await fixture(admin);
    try {
      const rows = [
        { id: "pitm_main", lastSync: succeeded },
        { id: "pitm_fresh", lastSync: null },
      ];
      expect(await f.lastSyncs()).toEqual({
        rest: rows,
        mcp: rows,
        tool: rows,
        gql: rows,
      });
      // One sync-log read per list, never one per connection.
      expect(f.getLatestByItemIds).toHaveBeenCalledTimes(4);
      for (const [, ids] of f.getLatestByItemIds.mock.calls)
        expect(ids).toEqual(["pitm_main", "pitm_fresh"]);
    } finally {
      await f.close();
    }
  });

  it("reads one connection's last sync the same way on every surface", async () => {
    const f = await fixture(admin);
    try {
      expect(await f.lastSyncOf("pitm_main")).toEqual({
        rest: succeeded,
        mcp: succeeded,
        gql: succeeded,
      });
      // A failed sync is logged with no completion time: it reads when it
      // began, and says why it failed.
      const failed = {
        status: "failed",
        timestamp: "2026-12-02T08:30:00.000Z",
        transactionsAdded: 0,
        errorMessage: "ITEM_LOGIN_REQUIRED",
      };
      expect(await f.lastSyncOf("pitm_other", "alice/other")).toEqual({
        rest: failed,
        mcp: failed,
        gql: failed,
      });
      expect(await f.lastSyncOf("pitm_fresh")).toEqual({
        rest: null,
        mcp: null,
        gql: null,
      });
    } finally {
      await f.close();
    }
  });

  it("refuses a credential without bank authority before reading any sync", async () => {
    const f = await fixture(readWrite);
    try {
      expect((await f.rest("pitm_main")).status).toBe(403);
      await expect(f.mcp("pitm_main")).rejects.toMatchObject({
        data: { code: "FORBIDDEN" },
      });
      expect(f.getLatestByItemIds).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});
