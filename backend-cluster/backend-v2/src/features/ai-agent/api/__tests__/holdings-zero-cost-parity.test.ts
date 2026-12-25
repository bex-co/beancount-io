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
 * w31-routine/354. A lot bought at a zero cost (an airdrop, `100 QAUNI {0 USD}`) has
 * an empty `cost(sum(position))`, in the ledger service's money map as in
 * stock beanquery's inventory, and holdings left it out on every surface:
 * beside 10 QAUNI bought at 5.00 USD, REST, MCP and GraphQL read 10 QAUNI
 * worth 75 USD where `bea report holdings` reads 110 QAUNI worth 825.00 USD.
 * The stub answers each BQL read with the ledger service's own rows for the
 * note's repro (run in process), and the expected figures are `bea`'s on the
 * same text, its trailing zeros aside.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const envelope = (data: unknown) => ({ data: { success: true, data } });

const CRYPTO = "Assets:Qa20261205r1:Crypto";
const BANK = "Assets:Qa20261205r1:Bank";
const DETAIL_COLUMNS = [
  "account",
  "currency",
  "cost_currency",
  "cost_number",
  "cost_date",
  "cost_label",
  "units",
  "book_value",
];
const AIRDROP = [
  CRYPTO,
  "QAUNI",
  "USD",
  "0",
  "2026-08-30",
  null,
  { QAUNI: "100" },
  {},
];
const BUY = [
  CRYPTO,
  "QAUNI",
  "USD",
  "5.00",
  "2026-08-31",
  null,
  { QAUNI: "10" },
  { USD: "50.00" },
];
const CASH = [
  BANK,
  "USD",
  null,
  null,
  null,
  "",
  { USD: "-50.00" },
  { USD: "-50.00" },
];
const PRICES = [["2026-08-31", "QAUNI", { USD: "7.50" }, "USD"]];

let resolver: LedgerFinanceQueryResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture(detail: unknown[][], prices: unknown[][] = PRICES) {
  const table = (columns: string[], rows: unknown[][]) => ({
    types: columns.map((name) => ({ name, dtype: "str" })),
    rows,
  });
  const queryShellPost = jest.fn(
    async (_o: string, _n: string, { query }: { query: string }) =>
      envelope({
        result: query.includes("FROM prices")
          ? table(["date", "currency", "amount", "quote"], prices)
          : query.includes("currency(price)")
            ? table(["price_currency"], [[null]])
            : table(DETAIL_COLUMNS, detail),
      }),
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
  };
  const factory = {
    getPublicApiClient: jest
      .fn()
      .mockResolvedValue({ reports, shell: { queryShellPost } }),
  };
  const services = {
    ledgerFinance: new LedgerFinanceService(factory as never, {} as never),
  };
  resolver = new LedgerFinanceQueryResolver(services.ledgerFinance);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerFinanceQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const schema = await schemaPromise;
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
  const client = new Client({ name: "holdings-zero-cost", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  type Money = { number: string; currency: string } | null;
  type Group = {
    account?: string | null;
    accounts?: string[] | null;
    commodity: string;
    units: Money;
    average: Money;
    basis: Money;
    market: Money;
    price: Money;
  };
  type Read = {
    groups: Group[];
    totals: unknown;
    valuation: unknown;
    summary: string[];
  };
  const fromSnake = (body: {
    groups: Record<string, Money & string & string[]>[];
    totals: unknown;
    valuation: unknown;
    missing_price_summary: string[];
  }): Read => ({
    groups: body.groups.map((group) => ({
      account: group.account ?? null,
      accounts: group.accounts ?? null,
      commodity: group.commodity,
      units: group.units,
      average: group.average_cost,
      basis: group.cost_basis,
      market: group.market_value,
      price: group.price,
    })),
    totals: body.totals,
    valuation: body.valuation,
    summary: body.missing_price_summary,
  });

  /** One holdings read on each surface, in one shape. */
  const holdings = async (
    groupBy: "account" | "commodity",
    account = "Assets:Qa20261205r1",
  ) => {
    const query = new URLSearchParams({ account, groupBy });
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/holdings?${query}`,
    );
    expect(response.status).toBe(200);
    const resource = await client.readResource({
      uri: `beancount://alice/main/holdings?${query}`,
    });
    const content = resource.contents[0]!;
    if (!("text" in content)) throw new Error("Expected JSON");
    const money = "{ number currency }";
    const gql = await graphql({
      schema,
      source: `query($a: String, $g: String) { getLedgerHoldings(ledgerId: "alice/main", account: $a, groupBy: $g) { groups { account accounts commodity units ${money} averageCost ${money} costBasis ${money} marketValue ${money} price ${money} } totals valuation missingPriceSummary } }`,
      variableValues: { a: account, g: groupBy },
      contextValue: { identity: pinnedReadToken },
    });
    expect(gql.errors).toBeUndefined();
    const data = (
      gql.data as {
        getLedgerHoldings: {
          groups: (Record<string, Money> & {
            account: string | null;
            accounts: string[] | null;
            commodity: string;
          })[];
          totals: unknown;
          valuation: unknown;
          missingPriceSummary: string[];
        };
      }
    ).getLedgerHoldings;
    return {
      rest: fromSnake((await response.json()) as never),
      mcp: fromSnake(JSON.parse(content.text) as never),
      gql: {
        groups: data.groups.map((group) => ({
          account: group.account,
          accounts: group.accounts,
          commodity: group.commodity,
          units: group.units!,
          average: group.averageCost!,
          basis: group.costBasis!,
          market: group.marketValue!,
          price: group.price!,
        })),
        totals: data.totals,
        valuation: data.valuation,
        summary: data.missingPriceSummary,
      },
    };
  };

  return {
    holdings,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const usd = (number: string) => ({ number, currency: "USD" });
const alike = (read: unknown) => ({ rest: read, mcp: read, gql: read });

describe.each([
  {
    ledger: "airdropped QAUNI beside QAUNI bought at 5.00 USD",
    detail: [CASH, AIRDROP, BUY],
    units: "110",
    average: "0.4545454545454545454545454545",
    basis: "50",
    market: "825",
  },
  {
    ledger: "airdropped QAUNI alone",
    detail: [AIRDROP],
    units: "100",
    average: "0",
    basis: "0",
    market: "750",
  },
])("holdings of $ledger", ({ detail, units, average, basis, market }) => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    f = await fixture(detail);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each(["account", "commodity"] as const)(
    "count the zero-cost lot under %s grouping on REST, MCP and GraphQL, as bea does",
    async (groupBy) => {
      expect(await f.holdings(groupBy)).toEqual(
        alike({
          groups: [
            {
              account: groupBy === "account" ? CRYPTO : null,
              accounts: groupBy === "commodity" ? [CRYPTO] : null,
              commodity: "QAUNI",
              units: { number: units, currency: "QAUNI" },
              average: usd(average),
              basis: usd(basis),
              market: usd(market),
              price: usd("7.5"),
            },
          ],
          totals: { cost_basis: { USD: basis }, market_value: { USD: market } },
          valuation: "complete",
          summary: [],
        }),
      );
    },
  );
});

/**
 * w1/731. KES held without a cost, quoted in EUR, with EUR quoted in USD, was
 * 770 USD in holdings and unvalued in the balance sheet of the same ledger, in
 * `bea` and hosted alike. Holdings now leave it in units, and the line says
 * which price would value it.
 */
describe("holdings of units a second currency quotes", () => {
  const DEPOSIT = "Assets:Qa20261205r1:Deposit";
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    const kes = { KES: "100000" };
    f = await fixture(
      [CASH, [DEPOSIT, "KES", null, null, null, "", kes, kes]],
      [
        ["2026-01-01", "EUR", { USD: "1.10" }, "USD"],
        ["2026-01-01", "KES", { EUR: "0.0070" }, "EUR"],
      ],
    );
  });
  afterAll(async () => {
    await f.close();
  });

  it("stay in units on REST, MCP and GraphQL, as in bea and on the balance sheet", async () => {
    const units = { number: "100000", currency: "KES" };
    expect(await f.holdings("account")).toEqual(
      alike({
        groups: [
          {
            account: DEPOSIT,
            accounts: null,
            commodity: "KES",
            units,
            average: null,
            basis: null,
            market: units,
            price: null,
          },
        ],
        totals: { cost_basis: {}, market_value: { KES: "100000" } },
        valuation: "partial",
        summary: [
          expect.stringMatching(
            /^KES has no USD quote at \d{4}-\d\d-\d\d; shown in units \(KES is priced in EUR only; add a direct KES price in USD\)$/,
          ),
        ],
      }),
    );
  });
});

/**
 * w1/734. A transfer that pays its network fee in coin leaves the fee's lot
 * under Expenses, and every surface listed it as still held: 0.100 BTC where
 * 0.099 was left. Only the Assets and Liabilities roots hold a lot, in `bea`
 * and here.
 */
describe("holdings beside a fee and a dinner paid with their lots", () => {
  const lot = (
    account: string,
    commodity: string,
    cost: string,
    date: string,
    units: string,
    book: string,
  ) => [
    account,
    commodity,
    "USD",
    cost,
    date,
    null,
    { [commodity]: units },
    { USD: book },
  ];
  const btc = (account: string, units: string, book: string) =>
    lot(account, "BTC", "60000.00", "2026-01-10", units, book);
  const eur = (account: string, units: string, book: string) =>
    lot(account, "EUR", "1.10", "2026-05-01", units, book);
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    f = await fixture(
      [
        eur("Assets:Cash:EUR", "254.50", "279.95"),
        btc("Assets:Coinbase", "0.050", "3000.00"),
        btc("Assets:Ledger", "0.049", "2940.00"),
        btc("Expenses:Fees", "0.001", "60.00"),
        eur("Expenses:Food", "45.50", "50.05"),
      ],
      [
        ["2026-05-01", "EUR", { USD: "1.10" }, "USD"],
        ["2026-05-01", "BTC", { USD: "90000.00" }, "USD"],
      ],
    );
  });
  afterAll(async () => {
    await f.close();
  });

  it("count what is left on REST, MCP and GraphQL, as bea does", async () => {
    const group = (
      accounts: string[],
      commodity: string,
      units: string,
      average: string,
      basis: string,
      market: string,
      price: string,
    ) => ({
      account: null,
      accounts,
      commodity,
      units: { number: units, currency: commodity },
      average: usd(average),
      basis: usd(basis),
      market: usd(market),
      price: usd(price),
    });
    expect(await f.holdings("commodity", ".*")).toEqual(
      alike({
        groups: [
          group(
            ["Assets:Coinbase", "Assets:Ledger"],
            "BTC",
            "0.099",
            "60000",
            "5940",
            "8910",
            "90000",
          ),
          group(
            ["Assets:Cash:EUR"],
            "EUR",
            "254.5",
            "1.1",
            "279.95",
            "279.95",
            "1.1",
          ),
        ],
        totals: {
          cost_basis: { USD: "6219.95" },
          market_value: { USD: "9189.95" },
        },
        valuation: "complete",
        summary: [],
      }),
    );
  });

  it("list nothing under an expense account", async () => {
    expect(await f.holdings("account", "Expenses:Fees")).toEqual(
      alike({
        groups: [],
        totals: { cost_basis: {}, market_value: {} },
        valuation: "complete",
        summary: [],
      }),
    );
  });
});
