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
  LEDGER_RELATIONSHIPS,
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
 * w1/223, w31-routine/419. The ledger-wide bank actions name no connection:
 * the account and staged-transaction reads, category suggestions for every
 * staged row, and importing or discarding staged rows by their
 * `transactionId`. Yet a reader of a public ledger, or a caller who mistyped
 * one, was told "Bank connection not found", as if no bank were linked, with
 * a hint to fix a connection id it never passed. They now refuse as the
 * connection list does: a reader is FORBIDDEN naming admin access, and a
 * ledger the caller cannot see is "Ledger not found", alike on every surface.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const PUBLIC = "open_ledger/example";
const OWN = "alice/main";
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};

interface Refusal {
  code: unknown;
  message: string;
  hint: unknown;
}
type Outcome = Record<"rest" | "mcp" | "gql", Refusal>;

let queries: PlaidQueryResolver;
let mutations: PlaidMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [PlaidQueryResolver, PlaidMutationResolver],
    container: {
      get: (ctor) => (ctor === PlaidMutationResolver ? mutations : queries),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

async function fixture() {
  // Everyone reads the public ledger, nobody administers it, and Alice
  // administers only her own; no other ledger is visible.
  const authorization = new AuthorizationService(
    {
      check: async ({ relation, object }) =>
        object === `ledger:${OWN}` ||
        object === `bank_connection:${encodeURIComponent(OWN)}` ||
        object.startsWith(`bank_connection:${encodeURIComponent(OWN)}?`) ||
        (relation === LEDGER_RELATIONSHIPS.READ_CONTENTS &&
          object === `ledger:${PUBLIC}`),
    },
    jest.fn(),
  );
  // Any of these would mean a refusal came after a lookup it should precede.
  const lookups = {
    getEnabledByLedgerRepoIdAndUserId: jest.fn(async () => []),
    getByTransactionIds: jest.fn(async () => []),
  };
  const models = {
    plaidItem: { getById: jest.fn(async () => null) },
    plaidAccount: {
      getById: jest.fn(async () => null),
      getEnabledByLedgerRepoIdAndUserId:
        lookups.getEnabledByLedgerRepoIdAndUserId,
    },
    plaidTransaction: { getByTransactionIds: lookups.getByTransactionIds },
    plaidSyncLog: {},
    user: {},
  };
  const fava = {
    getAdminClient: () => ({
      ledgers: {
        getLedger: async () => ({ data: { success: true, data: { id: 1 } } }),
      },
    }),
  };
  const plaidItem = new PlaidItemService(
    {} as never,
    fava as never,
    models as never,
    {} as never,
    authorization,
    {} as never,
  );
  const plaidSync = new PlaidSyncService(
    {} as never,
    fava as never,
    models as never,
    {} as never,
    authorization,
  );
  const services = { plaidItem, plaidSync };
  queries = new PlaidQueryResolver(plaidItem);
  mutations = new PlaidMutationResolver(plaidItem, plaidSync);
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "bank-ledger-wide", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const gql = async (source: string): Promise<Refusal> => {
    const result = await graphql({
      schema,
      source,
      contextValue: { identity, getCurrentIdentity: () => identity },
    });
    const error = result.errors?.[0];
    if (!error) throw new Error("Expected a GraphQL error");
    const formatted = formatError(error.toJSON(), error);
    return {
      code: formatted.extensions?.code,
      message: formatted.message,
      hint: formatted.extensions?.hint,
    };
  };
  const restCall = async (
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Refusal> => {
    const response = await fetch(`${rest.url}/api-gateway/v1/ledgers/${path}`, {
      method,
      ...(body !== undefined && {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    const { error } = (await response.json()) as {
      error: { code: string; message: string; metadata?: { hint?: string } };
    };
    return {
      code: error.code,
      message: error.message,
      hint: error.metadata?.hint,
    };
  };
  const mcpTool = async (
    name: string,
    args: Record<string, unknown>,
  ): Promise<Refusal> => {
    const tool = await client.callTool({ name, arguments: args });
    const { error } = tool.structuredContent as { error: Refusal };
    return { code: error.code, message: error.message, hint: error.hint };
  };
  const mcpResource = (uri: string): Promise<Refusal> =>
    client.readResource({ uri }).then(
      () => {
        throw new Error(`Expected ${uri} to refuse`);
      },
      (error: { data: Refusal }) => ({
        code: error.data.code,
        message: error.data.message,
        hint: error.data.hint,
      }),
    );
  const ledgerArg = (ledger: string) => JSON.stringify(ledger);

  const calls = {
    accounts: async (ledger: string): Promise<Outcome> => ({
      rest: await restCall("GET", `${ledger}/bank-accounts`),
      mcp: await mcpResource(`beancount://${ledger}/bank-accounts`),
      gql: await gql(
        `query { getPlaidAccountsForLedger(ledgerId: ${ledgerArg(ledger)}) { id } }`,
      ),
    }),
    transactions: async (ledger: string): Promise<Outcome> => ({
      rest: await restCall("GET", `${ledger}/bank-transactions/unsynced`),
      mcp: await mcpTool("listStagedBankTransactions", { ledger }),
      gql: await gql(
        `query { getUnsyncedPlaidTransactions(ledgerId: ${ledgerArg(ledger)}) { id } }`,
      ),
    }),
    suggest: async (ledger: string, accountId?: string): Promise<Outcome> => {
      const query = accountId ? `?accountId=${accountId}` : "";
      const gqlAccount = accountId
        ? `, accountId: ${JSON.stringify(accountId)}`
        : "";
      return {
        rest: await restCall(
          "GET",
          `${ledger}/bank-transactions/suggested-categories${query}`,
        ),
        mcp: await mcpResource(
          `beancount://${ledger}/bank-transactions/suggested-categories${query}`,
        ),
        gql: await gql(
          `query { suggestPlaidTransactionCategories(ledgerId: ${ledgerArg(ledger)}${gqlAccount}) { targetAccount } }`,
        ),
      };
    },
    import: async (ledger: string): Promise<Outcome> => ({
      rest: await restCall(
        "POST",
        `${ledger}/bank-transactions/submit?dry_run=true`,
        {
          transactions: [
            { transactionId: "x", targetAccount: "Expenses:Food:Coffee" },
          ],
        },
      ),
      mcp: await mcpTool("importStagedBankTransactions", {
        ledger,
        transactions: [
          { transaction_id: "x", target_account: "Expenses:Food:Coffee" },
        ],
        dry_run: true,
      }),
      gql: await gql(
        `mutation { submitPlaidTransactionsToLedger(ledgerId: ${ledgerArg(ledger)}, transactions: [{ transactionId: "x", targetAccount: "Expenses:Food:Coffee" }], dryRun: true) { success } }`,
      ),
    }),
    discard: async (ledger: string): Promise<Outcome> => ({
      rest: await restCall(
        "DELETE",
        `${ledger}/bank-transactions?dry_run=true`,
        {
          transactionIds: ["x"],
        },
      ),
      mcp: await mcpTool("discardStagedBankTransactions", {
        ledger,
        transaction_ids: ["x"],
        dry_run: true,
      }),
      gql: await gql(
        `mutation { deletePlaidTransactions(ledgerId: ${ledgerArg(ledger)}, transactionIds: ["x"], dryRun: true) { success } }`,
      ),
    }),
  };

  return {
    ...calls,
    lookups,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const SURFACES = ["rest", "mcp", "gql"] as const;

/** What a reader is told it lacks, per action, in the w1/194 wording. */
const READER_REFUSAL = {
  accounts: `Listing the bank accounts of ${PUBLIC} requires admin access to it`,
  transactions: `Listing the staged bank transactions of ${PUBLIC} requires admin access to it`,
  suggest: `Suggesting categories for the staged bank transactions of ${PUBLIC} requires admin access to it`,
  import: `Importing staged bank transactions into ${PUBLIC} requires admin access to it`,
  discard: `Discarding the staged bank transactions of ${PUBLIC} requires admin access to it`,
} as const;

/**
 * The read each action's refusal must match on the same surface: the MCP
 * resources against the accounts resource, the tools against the
 * staged-transaction tool, so the MCP fallback hint compares like with like.
 */
const CONTROL = {
  suggest: "accounts",
  import: "transactions",
  discard: "transactions",
} as const;

describe.each(Object.keys(READER_REFUSAL) as (keyof typeof READER_REFUSAL)[])(
  "the ledger-wide bank %s action",
  (action) => {
    it("tells a reader of the ledger that it needs admin access", async () => {
      const f = await fixture();
      try {
        const outcome = await f[action](PUBLIC);
        for (const surface of SURFACES) {
          expect(outcome[surface].code).toBe("FORBIDDEN");
          expect(outcome[surface].message).toContain(READER_REFUSAL[action]);
        }
        expect(
          f.lookups.getEnabledByLedgerRepoIdAndUserId,
        ).not.toHaveBeenCalled();
        expect(f.lookups.getByTransactionIds).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it.each(["alice/missing", "nobody-qa/x"])(
      "conceals %s, which the caller cannot see, as Ledger not found",
      async (ledger) => {
        const f = await fixture();
        try {
          const outcome = await f[action](ledger);
          for (const surface of SURFACES) {
            expect(outcome[surface].code).toBe("NOT_FOUND");
            expect(outcome[surface].message).toContain("Ledger not found");
            expect(outcome[surface].message).not.toContain("Bank connection");
            expect(String(outcome[surface].hint)).not.toContain(
              "listBankConnections",
            );
          }
          expect(f.lookups.getByTransactionIds).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );
  },
);

// w31-routine/409: a suggestion read that names an account is about that
// account's connection, so a miss on a ledger the caller administers stays
// the connection's own, with the bank-listing hint.
it("keeps the connection's refusal for a suggestion read that names an account", async () => {
  const f = await fixture();
  try {
    const outcome = await f.suggest(OWN, "pacc_missing");
    for (const surface of SURFACES) {
      expect(outcome[surface]).toMatchObject({
        code: "NOT_FOUND",
        message: "Bank connection not found",
        hint: BANK_NOT_FOUND_HINT,
      });
    }
  } finally {
    await f.close();
  }
});

describe.each(Object.keys(CONTROL) as (keyof typeof CONTROL)[])(
  "the ledger-wide bank %s action",
  (action) => {
    it("refuses an unknown ledger exactly as the ledger-wide reads do", async () => {
      const f = await fixture();
      try {
        const outcome = await f[action]("alice/missing");
        const control = await f[CONTROL[action]]("alice/missing");
        for (const surface of SURFACES) {
          expect(outcome[surface]).toEqual(control[surface]);
        }
      } finally {
        await f.close();
      }
    });

    it("refuses a reader with the code and hint the ledger-wide reads give", async () => {
      const f = await fixture();
      try {
        const outcome = await f[action](PUBLIC);
        const control = await f[CONTROL[action]](PUBLIC);
        for (const surface of SURFACES) {
          expect(outcome[surface].code).toEqual(control[surface].code);
          expect(outcome[surface].hint).toEqual(control[surface].hint);
        }
      } finally {
        await f.close();
      }
    });
  },
);
