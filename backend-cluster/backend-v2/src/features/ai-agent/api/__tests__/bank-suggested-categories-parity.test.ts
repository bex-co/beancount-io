import "reflect-metadata";
jest.mock("@/features/llm/utils/categorize-transactions", () => ({
  categorizeTransactions: jest.fn(),
}));
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { categorizeTransactions } from "@/features/llm/utils/categorize-transactions";
import { PlaidItemService } from "@/features/plaid/service/plaid-item-service";
import { PlaidQueryResolver } from "@/features/plaid/api/resolvers/plaid-resolver.query";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";
import { answering } from "@/features/llm/service/__tests__/helpers/answering";

/**
 * w4/m62 (w5/1411, w5/1447). A Bank Sync category suggestion names the
 * staged row it was made for by `transactionId`, so a client pairs it with
 * its row even when the staging queue changed since it read it; and the call
 * is held against the caller's AI allowance, a spent one refused alike on
 * GraphQL, REST and MCP. Each surface goes through its real adapter.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const LEDGER = "alice/main";
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};

/** Newest first, as the staging read returns them. */
const STAGED = [
  { transactionId: "plaid_coffee", name: "Coffee House", amount: "4.50" },
  { transactionId: "plaid_grocer", name: "Grocer", amount: "45.67" },
  { transactionId: "plaid_payroll", name: "Payroll", amount: "-2500.00" },
].map((row, i) => ({
  ...row,
  id: `ptxn_${i}`,
  plaidAccountId: "pacc_1",
  date: new Date("2026-12-04T00:00:00Z"),
  merchantName: row.name,
  isPending: false,
  syncedToLedger: false,
  createdAt: new Date("2026-12-04T00:00:00Z"),
}));
const SPENT = {
  allowed: false,
  currentCount: 20_000,
  maxAllowed: 20_000,
  billingMonth: "2026-12",
};

let queries: PlaidQueryResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [PlaidQueryResolver],
    container: { get: () => queries },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});
beforeEach(() => {
  jest.mocked(categorizeTransactions).mockReset();
  // Row 1 is a low guess and row 2 gets none: the server passes on what the
  // model said, each named by its row, and leaves the choosing to the client.
  jest.mocked(categorizeTransactions).mockImplementation(
    answering(400, {
      suggestions: [
        {
          rowIndex: 0,
          targetAccount: "Expenses:Food:Coffee",
          confidence: 0.95,
          reasoning: "coffee shop",
        },
        {
          rowIndex: 1,
          targetAccount: "Expenses:Food:Groceries",
          confidence: 0.2,
          reasoning: "maybe groceries",
        },
        {
          rowIndex: 3,
          targetAccount: "Income:Salary",
          confidence: 0.9,
          reasoning: "a row it was never sent",
        },
      ],
    }),
  );
});

async function fixture() {
  const authorization = new AuthorizationService(
    {
      check: async ({ object }) =>
        object === `ledger:${LEDGER}` ||
        object.startsWith(`bank_connection:${encodeURIComponent(LEDGER)}`),
    },
    jest.fn(),
  );
  const models = {
    plaidItem: {},
    plaidAccount: {
      getEnabledByLedgerRepoIdAndUserId: jest.fn(async () => [
        { id: "pacc_1", accountName: "Checking", institutionName: "Bank" },
      ]),
    },
    plaidTransaction: { getUnsyncedByAccountIds: jest.fn(async () => STAGED) },
    plaidSyncLog: {},
    user: {},
  };
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope({ id: 1 }) },
    }),
    getPublicApiClient: async () => ({
      reports: {
        getLedgerAccounts: async () =>
          envelope({
            "Expenses:Food:Coffee": { close_date: null },
            "Expenses:Food:Groceries": { close_date: null },
            "Income:Salary": { close_date: null },
          }),
      },
    }),
  };
  const allowance = {
    check: jest.fn(async () => ({
      allowed: true,
      currentCount: 0,
      maxAllowed: 20_000,
      billingMonth: "2026-12",
    })),
    reserve: jest.fn(async (_userId: string, tokens: number) => ({
      allowed: true,
      currentCount: tokens,
      maxAllowed: 20_000,
      billingMonth: "2026-12",
      reservedTokens: tokens,
    })),
    settle: jest.fn(async () => undefined),
  };
  const plaidItem = new PlaidItemService(
    {} as never,
    fava as never,
    models as never,
    {} as never,
    authorization,
    allowance,
  );
  const services = { plaidItem };
  queries = new PlaidQueryResolver(plaidItem);
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({
    name: "bank-suggested-categories",
    version: "1",
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  return {
    allowance,
    rest: () =>
      fetch(
        `${rest.url}/api-gateway/v1/ledgers/${LEDGER}/bank-transactions/suggested-categories`,
      ),
    gql: () =>
      graphql({
        schema,
        source: `query { suggestPlaidTransactionCategories(ledgerId: ${JSON.stringify(LEDGER)}) { rowIndex transactionId targetAccount confidence source reasoning } }`,
        contextValue: { identity, getCurrentIdentity: () => identity },
      }),
    mcp: () =>
      client.readResource({
        uri: `beancount://${LEDGER}/bank-transactions/suggested-categories`,
      }),
    close: async () => {
      await client.close();
      await rest.close();
    },
  };
}

it("names each suggestion's staged row by transactionId, alike on every surface", async () => {
  const f = await fixture();
  try {
    const expected = [
      {
        rowIndex: 0,
        transactionId: "plaid_coffee",
        targetAccount: "Expenses:Food:Coffee",
        confidence: 0.95,
        source: "ai",
        reasoning: "coffee shop",
      },
      {
        rowIndex: 1,
        transactionId: "plaid_grocer",
        targetAccount: "Expenses:Food:Groceries",
        confidence: 0.2,
        source: "ai",
        reasoning: "maybe groceries",
      },
    ];

    const response = await f.rest();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(expected);

    const gql = await f.gql();
    expect(gql.errors).toBeUndefined();
    expect(gql.data).toEqual({ suggestPlaidTransactionCategories: expected });

    const content = (await f.mcp()).contents[0];
    if (!content || !("text" in content)) throw new Error("Expected JSON");
    expect(JSON.parse(content.text as string)).toEqual(expected);

    // Each read is one model call, held and settled.
    expect(f.allowance.reserve).toHaveBeenCalledTimes(3);
    expect(f.allowance.settle).toHaveBeenCalledTimes(3);
    for (const [, , used] of f.allowance.settle.mock.calls as unknown[][])
      expect(used).toBe(400);
  } finally {
    await f.close();
  }
});

it.each([
  ["checked before the work", "check"],
  ["reserved before the model call", "reserve"],
] as const)(
  "refuses a spent AI allowance %s alike on every surface",
  async (_when, method) => {
    const f = await fixture();
    f.allowance[method].mockResolvedValue(SPENT as never);
    try {
      const response = await f.rest();
      const { error } = (await response.json()) as {
        error: { code: string; metadata: Record<string, unknown> };
      };
      expect(response.status).toBe(403);
      expect(error).toMatchObject({
        code: "RESOURCE_LIMIT_REACHED",
        metadata: expect.objectContaining({
          resource: "AI CFO Token",
          limitOwner: "REQUESTER",
        }),
      });

      const gql = await f.gql();
      const gqlError = gql.errors?.[0];
      if (!gqlError) throw new Error("Expected a GraphQL error");
      expect(formatError(gqlError.toJSON(), gqlError).extensions).toMatchObject(
        { code: "RESOURCE_LIMIT_REACHED", limitOwner: "REQUESTER" },
      );

      await expect(f.mcp()).rejects.toMatchObject({
        code: -32003,
        data: { code: "RESOURCE_LIMIT_REACHED", limitOwner: "REQUESTER" },
      });

      expect(categorizeTransactions).not.toHaveBeenCalled();
      expect(f.allowance.settle).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);
