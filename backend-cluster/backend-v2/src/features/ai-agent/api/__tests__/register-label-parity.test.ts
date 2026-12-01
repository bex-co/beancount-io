import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerFinanceQueryResolver } from "@/features/ledger/api/resolvers/ledger-finance-resolver.query";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  startV1TestServer,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

jest.mock("@/features/ledger/utils/authorize-ledger", () => ({
  ...jest.requireActual("@/features/ledger/utils/authorize-ledger"),
  authorizeLedger: jest.fn().mockResolvedValue({}),
}));

/**
 * w1/409. A lot label (`{100.00 USD, "grant-1"}`) is how Beancount tells
 * apart lots with the same cost and date, such as two RSU grants vested on
 * one day. `bea report register` names it since w1/407 and hosted capital
 * gains since w1/408, but the hosted register built each posting's `cost`
 * without it, so the two grants' vests and sales came back as identical
 * postings through REST, the MCP `register` resource and GraphQL. Every
 * surface now carries `label` on the cost, null without one. The stub
 * answers the account journal with w1/407's repro — two grants vested on
 * one day at one cost and a sale from each — plus an unlabelled lot, as
 * the ledger service answers it (newest first, `label: null` when the
 * ledger wrote none).
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const ACCOUNT = "Assets:Broker";
const envelope = (data: unknown) => ({ data: { success: true, data } });

const lot = (label: string | null) => ({
  number: "100.00",
  currency: "USD",
  date: "2024-02-01",
  label,
});
const leg = (units: string, label: string | null) => ({
  account: ACCOUNT,
  units: { number: units, currency: "HOOL" },
  cost: lot(label),
  price: null,
  meta: null,
  flag: null,
});
const item = (
  date: string,
  narration: string,
  postings: unknown[],
  change: string,
  balance: string,
) => ({
  entry: {
    date,
    entry_hash: `h-${date}`,
    directive_type: "Transaction",
    meta: null,
    flag: "*",
    payee: null,
    narration,
    postings: [
      ...postings,
      {
        account: "Income:Comp",
        units: { number: "-1", currency: "USD" },
        cost: null,
        price: null,
        meta: null,
        flag: null,
      },
    ],
    tags: [],
    links: [],
  },
  change: { HOOL: change },
  balance: { HOOL: balance },
});
const SALE = item(
  "2024-03-01",
  "Sell",
  [leg("-1", "grant-1"), leg("-1", "grant-2")],
  "-2",
  "3",
);
const VEST = item(
  "2024-02-01",
  "Vest",
  [leg("2", "grant-1"), leg("2", "grant-2"), leg("1", null)],
  "5",
  "5",
);

/** Newest first, as the account journal answers; `2024-03` keeps the sale. */
function accountJournal(time: string | undefined) {
  return time === "2024-03" ? [SALE] : [SALE, VEST];
}

/** One expected subtree posting: units of HOOL at the 100 USD lot. */
const posting = (units: string, label: string | null) => ({
  account: ACCOUNT,
  amount: { number: units, currency: "HOOL" },
  cost: lot(label),
});
const SALE_ROW = {
  date: "2024-03-01",
  entry: "transaction",
  payee: null,
  narration: "Sell",
  postings: [posting("-1", "grant-1"), posting("-1", "grant-2")],
  change: { HOOL: "-2" },
  balance: { HOOL: "3" },
  asserted: null,
  difference: null,
};
const VEST_ROW = {
  date: "2024-02-01",
  entry: "transaction",
  payee: null,
  narration: "Vest",
  postings: [
    posting("2", "grant-1"),
    posting("2", "grant-2"),
    posting("1", null),
  ],
  change: { HOOL: "5" },
  balance: { HOOL: "5" },
  asserted: null,
  difference: null,
};

const ROW_SELECTION = `date entry payee narration postings { account amount { number currency } cost { number currency date label } } change balance asserted { account number currency } difference { number currency }`;

async function fixture() {
  const getAccountJournal = jest.fn(
    async (_owner: string, _name: string, query: { time?: string }) => {
      const items = accountJournal(query.time);
      return envelope({
        items,
        total: items.length,
        account: ACCOUNT,
        with_children: true,
      });
    },
  );
  const reports = {
    getLedgerOptions: async () =>
      envelope({
        operating_currency: ["USD"],
        name_assets: "Assets",
        name_liabilities: "Liabilities",
        name_equity: "Equity",
        name_income: "Income",
        name_expenses: "Expenses",
      }),
    getLedgerPostingsPerAccount: async () =>
      envelope([{ account: ACCOUNT }, { account: "Income:Comp" }]),
  };
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({
      reports,
      journal: {
        getJournal: async () => envelope({ items: [], total: 0 }),
        getAccountJournal,
      },
    }),
  };
  const services = {
    ledgerFinance: new LedgerFinanceService(factory as never, {} as never),
  };
  const resolver = new LedgerFinanceQueryResolver(services.ledgerFinance);
  const schema = await buildSchema({
    resolvers: [LedgerFinanceQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(pinnedReadToken);
  const server = assembleMcpRegistry(
    { identity: pinnedReadToken, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "register-label-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  /** Each surface's register for one query. */
  const register = async (query: Record<string, string>) => {
    const search = new URLSearchParams({ account: ACCOUNT, ...query });
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/register?${search}`,
    );
    expect(response.status).toBe(200);
    const viaRest = await response.json();
    const extra = new URLSearchParams(query);
    const resource = await client.readResource({
      uri: `beancount://alice/main/register/${ACCOUNT}${extra.size ? `?${extra}` : ""}`,
    });
    const content = resource.contents[0]!;
    if (!("text" in content)) throw new Error("Expected JSON");
    const viaMcp = JSON.parse(content.text);
    const args = Object.entries(query)
      .map(([key, value]) => `, ${key}: ${JSON.stringify(value)}`)
      .join("");
    const gql = await graphql({
      schema,
      source: `{ getLedgerRegister(ledgerId: "alice/main", account: "${ACCOUNT}"${args}) { account rows { ${ROW_SELECTION} } } }`,
      contextValue: { identity: pinnedReadToken },
    });
    expect(gql.errors).toBeUndefined();
    const viaGraphql = (gql.data as { getLedgerRegister: unknown })
      .getLedgerRegister;
    return { rest: viaRest, mcp: viaMcp, graphql: viaGraphql };
  };

  return {
    register,
    getAccountJournal,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("the register names each lot's label", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    f = await fixture();
  });
  afterAll(async () => {
    await f.close();
  });

  it.each([
    ["the whole ledger", {}, [VEST_ROW, SALE_ROW]],
    ["a window after the grants vested", { time: "2024-03" }, [SALE_ROW]],
  ])(
    "tells the two grants apart on REST, MCP and GraphQL for %s",
    async (_, query: Record<string, string>, rows) => {
      const expected = { account: ACCOUNT, rows };
      const surfaces = await f.register(query);
      expect(surfaces.rest).toEqual(expected);
      expect(surfaces.mcp).toEqual(expected);
      expect(surfaces.graphql).toEqual(expected);
    },
  );

  it("reads the label from the journal under every conversion", async () => {
    // The label is the booked lot's, so valuing the money columns another
    // way leaves it alone; each surface sends the mode to the journal.
    f.getAccountJournal.mockClear();
    const surfaces = await f.register({ conversion: "at_cost" });
    for (const answer of [surfaces.rest, surfaces.mcp, surfaces.graphql]) {
      expect(answer).toEqual({ account: ACCOUNT, rows: [VEST_ROW, SALE_ROW] });
    }
    expect(f.getAccountJournal).toHaveBeenCalledTimes(3);
    for (const [, , query] of f.getAccountJournal.mock.calls) {
      expect(query).toMatchObject({ conversion: "at_cost" });
    }
  });
});
