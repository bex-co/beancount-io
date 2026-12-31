import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql, type GraphQLObjectType } from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PlaidItemService } from "@/features/plaid/service/plaid-item-service";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { PlaidQueryResolver } from "@/features/plaid/api/resolvers/plaid-resolver.query";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/681. A staged row carried an amount and no currency, so an agent
 * could not say which one an import would write. The currency each surface
 * lists is compared here with the postings that surface's own import sends to
 * the ledger, by the real services over accounts kept in memory.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const LEDGER = "alice/main";
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};
const ITEM = {
  id: "pitm_1",
  userId: identity.userId,
  ledgerRepoId: 1,
  institutionName: "First Bank",
};

let query: PlaidQueryResolver;
let mutation: PlaidMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [PlaidQueryResolver, PlaidMutationResolver],
    container: {
      get: (ctor) => (ctor === PlaidQueryResolver ? query : mutation),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

interface Entry {
  meta: Record<string, string>;
  postings: { units: { currency: string } }[];
}
type Row = { transactionId: string; currency?: string };
/** `transactionId` to currency, of a list or of what an import wrote. */
type Currencies = Record<string, string | undefined>;

async function fixture() {
  const accounts = [
    { id: "pacc_cad", currency: "CAD" },
    { id: "pacc_usd", currency: "USD" },
  ].map((account) => ({
    ...account,
    plaidItemId: ITEM.id,
    institutionName: ITEM.institutionName,
    accountName: "Chequing",
    ledgerAccount: "Assets:Bank:Chequing",
  }));
  const rows = accounts.map(({ id }) => ({
    id: `ptxn_${id}`,
    transactionId: `tx_${id}`,
    plaidAccountId: id,
    date: new Date("2026-12-20T00:00:00Z"),
    amount: "12.50",
    name: "TIM HORTONS #0412",
    isPending: false,
    syncedToLedger: false,
    createdAt: new Date("2026-12-21T00:00:00Z"),
  }));
  const models = {
    plaidItem: { getById: async () => ITEM },
    plaidAccount: {
      getById: async (_db: unknown, id: string) =>
        accounts.find((account) => account.id === id) ?? null,
      getEnabledByLedgerRepoIdAndUserId: async () => accounts,
      updateForItem: async (
        _db: unknown,
        id: string,
        _itemId: string,
        input: { currency: string },
      ) =>
        Boolean(
          Object.assign(accounts.find((account) => account.id === id)!, input),
        ),
    },
    plaidTransaction: {
      getUnsyncedByAccountId: async (_db: unknown, id: string) =>
        rows.filter((row) => row.plaidAccountId === id),
      getUnsyncedByAccountIds: async () => rows,
      getByTransactionIds: async () => rows,
      // Left staged, so that every surface imports the same rows.
      markAsSyncedForAccounts: async (_db: unknown, ids: string[]) =>
        ids.length,
    },
  };

  /** The entries of the last import. */
  let entries: Entry[] = [];
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const getLedger = async () => envelope({ id: 1, full_name: LEDGER });
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger },
      admin: { getLedgerByRepoId: getLedger },
    }),
    getPublicApiClient: async () => ({
      reports: { getLedgerBcioOptions: async () => envelope({}) },
      ledgers: { getLedgerFile: async () => envelope({}) },
      shell: { queryShellPost: async () => envelope({ result: { rows: [] } }) },
      entries: {
        addBulkEntries: async (
          _owner: string,
          _repo: string,
          body: { entries: { item: Entry }[] },
        ) => {
          entries = body.entries.map(({ item }) => item);
          return envelope({ entry_hashes: [] });
        },
      },
    }),
  };
  const authorization = new AuthorizationService(
    { check: async () => true },
    jest.fn(),
  );
  const shared = [fava, models, {}, authorization] as unknown as [
    never,
    never,
    never,
    AuthorizationService,
  ];
  const plaidSync = new PlaidSyncService({} as never, ...shared);
  const plaidItem = new PlaidItemService({} as never, ...shared, {} as never);
  query = new PlaidQueryResolver(plaidItem);
  mutation = new PlaidMutationResolver(plaidItem, plaidSync);

  const services = {
    plaidSync,
    plaidItem,
    ledgerData: { getErrors: async () => [] },
  };
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "staged-currency", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const call = async (name: string, args: Record<string, unknown>) => {
    const tool = await client.callTool({
      name,
      arguments: { ledger: LEDGER, ...args },
    });
    expect(tool.isError).toBeFalsy();
    return (tool.structuredContent as { result: unknown }).result;
  };
  const request = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/${LEDGER}/${path}`,
      {
        method,
        ...(body !== undefined && {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      },
    );
    expect(response.status).toBe(200);
    return response.json();
  };
  const gql = async (source: string, variableValues = {}) => {
    const { data, errors } = await graphql({
      schema,
      source,
      variableValues,
      contextValue: { identity, getCurrentIdentity: () => identity },
    });
    expect(errors).toBeUndefined();
    return data!;
  };

  const list: Record<Surface, (accountId?: string) => Promise<unknown>> = {
    mcp: (accountId) => call("listStagedBankTransactions", { accountId }),
    rest: (accountId) =>
      request(
        "GET",
        `bank-transactions/unsynced${accountId ? `?accountId=${accountId}` : ""}`,
      ),
    gql: async (accountId) =>
      (
        await gql(
          `query($accountId: String) {
            getUnsyncedPlaidTransactions(ledgerId: "${LEDGER}", accountId: $accountId) { transactionId currency }
          }`,
          { accountId },
        )
      ).getUnsyncedPlaidTransactions,
  };
  const transactions = rows.map(({ transactionId }) => ({
    transactionId,
    targetAccount: "Expenses:Food",
  }));
  const submit: Record<Surface, () => Promise<unknown>> = {
    mcp: () => call("importStagedBankTransactions", { transactions }),
    rest: () => request("POST", "bank-transactions/submit", { transactions }),
    gql: () =>
      gql(
        `mutation($transactions: [PlaidTransactionSubmitInput!]!) {
          submitPlaidTransactionsToLedger(ledgerId: "${LEDGER}", transactions: $transactions) { success }
        }`,
        { transactions },
      ),
  };

  return {
    client,
    /** The currency each row names, in the list of one account or of all. */
    listed: async (surface: Surface, accountId?: string) =>
      Object.fromEntries(
        ((await list[surface](accountId)) as Row[]).map((row) => [
          row.transactionId,
          row.currency,
        ]),
      ) as Currencies,
    /** The currency that an import of every row writes, on both postings. */
    booked: async (surface: Surface) => {
      entries = [];
      await submit[surface]();
      return Object.fromEntries(
        entries.map(({ meta, postings }) => [
          meta["import-id"].replace("plaid:", ""),
          [...new Set(postings.map(({ units }) => units.currency))].join(),
        ]),
      ) as Currencies;
    },
    setCurrency: (accountId: string, currency: string) =>
      call("setBankAccountCurrency", { accountId, currency }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const SURFACES = ["mcp", "rest", "gql"] as const;
type Surface = (typeof SURFACES)[number];

let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => {
  f = await fixture();
});
afterEach(() => f.close());

describe.each(SURFACES)("a staged row's currency on %s", (surface) => {
  it("is its account's, the one that an import writes", async () => {
    const currencies = { tx_pacc_cad: "CAD", tx_pacc_usd: "USD" };
    expect(await f.listed(surface)).toEqual(currencies);
    expect(await f.booked(surface)).toEqual(currencies);
    expect(await f.listed(surface, "pacc_cad")).toEqual({ tx_pacc_cad: "CAD" });
  });

  it("follows the account's setting, also for a row staged before", async () => {
    await f.setCurrency("pacc_cad", "EUR");
    const currencies = { tx_pacc_cad: "EUR", tx_pacc_usd: "USD" };
    expect(await f.listed(surface)).toEqual(currencies);
    expect(await f.booked(surface)).toEqual(currencies);
    expect(await f.listed(surface, "pacc_cad")).toEqual({ tx_pacc_cad: "EUR" });
  });
});

it("each listing says that the currency is the account's current setting", async () => {
  const { tools } = await f.client.listTools();
  const { resourceTemplates } = await f.client.listResourceTemplates();
  const row = schema.getType("PlaidTransactionType") as GraphQLObjectType;
  for (const described of [
    tools.find((tool) => tool.name === "listStagedBankTransactions"),
    resourceTemplates.find((one) => one.name === "bankUnsyncedTransactions"),
    row.getFields().currency,
  ]) {
    expect(described?.description).toMatch(
      /import books .* row in.* account's current setting/,
    );
  }
});
