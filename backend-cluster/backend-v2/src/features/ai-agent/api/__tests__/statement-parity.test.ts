import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpError } from "@modelcontextprotocol/sdk/types.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerFinanceQueryResolver } from "@/features/ledger/api/resolvers/ledger-finance-resolver.query";
import { LedgerAccountQueryResolver } from "@/features/ledger/api/resolvers/ledger-account-resolver.query";
import { LedgerDataQueryResolver } from "@/features/ledger/api/resolvers/ledger-data-resolver.query";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { AuthorizationService } from "@/server/api/authorization";
import { FavaApiError } from "@/foundation/fava";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  startV1TestServer,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";
import { resourceQuery } from "./resource-query";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const balance = { USD: "9007199254740993.12", EUR: "-45.60" };
// The same value as a JS number. Written via `Number` rather than as a
// literal because it is deliberately past 2^53 — the point of the fixture is
// that transports do not reformat it — and the summary reports it as a
// number, so the rounding below is the contract, not an accident.
const usd = Number(balance.USD);
// A full daily year proves that transport mappings preserve more than 100 rows.
const series = Array.from({ length: 365 }, (_, day) => ({
  date: new Date(Date.UTC(2026, 0, day + 1)).toISOString().slice(0, 10),
  balance,
}));
const intervals = series.map((point) => ({
  ...point,
  account_balances: { "Assets:Bank": balance },
}));
const tree = {
  account: "Assets",
  balance,
  balance_children: balance,
  children: [],
  has_txns: true,
  cost: balance,
  cost_children: balance,
};
const fixtures = [
  {
    path: "statements/balance-sheet",
    field: "getLedgerBalanceSheet",
    payload: {
      net_worth_data: series,
      assets_data: series,
      liabilities_data: series,
      equity_data: series,
      assets_hierarchy_data: tree,
      liabilities_hierarchy_data: tree,
      equity_hierarchy_data: tree,
    },
    intervalFields: [] as string[],
  },
  {
    path: "statements/income-statement",
    field: "getLedgerIncomeStatement",
    payload: {
      net_profit_data: series,
      income_data: intervals,
      expenses_data: intervals,
      income_hierarchy_data: tree,
      expenses_hierarchy_data: tree,
    },
    intervalFields: ["income_data", "expenses_data"],
  },
  {
    path: "overview",
    field: "getLedgerOverview",
    payload: {
      net_worth_data: series,
      assets_data: series,
      liabilities_data: series,
      income_data: series,
      expenses_data: series,
      income_interval_data: intervals,
      expenses_interval_data: intervals,
      assets_hierarchy_data: tree,
      liabilities_hierarchy_data: tree,
      income_hierarchy_data: tree,
      expenses_hierarchy_data: tree,
    },
    intervalFields: ["income_interval_data", "expenses_interval_data"],
  },
];
const camel = (key: string) =>
  key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
// Only transport field names are mapped; currency and account dictionary keys remain intact.
const normalizeTree = (node: typeof tree) => ({
  account: node.account,
  balance: node.balance,
  balanceChildren: node.balance_children,
  children: [],
  hasTxns: node.has_txns,
  cost: node.cost,
  costChildren: node.cost_children,
});
const params = {
  account: "Expenses:Café",
  filter: "#travel + #work",
  time: "2026",
  conversion: "EUR",
  interval: "quarterly",
};
const envelope = (data: unknown) => ({ data: { success: true, data } });
let resolvers: Map<unknown, object>;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture() {
  const check = jest.fn().mockResolvedValue(true);
  const auth = new AuthorizationService({ check }, jest.fn());
  const reports = Object.fromEntries(
    fixtures.map((entry) => [
      entry.field,
      jest.fn().mockResolvedValue(envelope(entry.payload)),
    ]),
  );
  // The summaries' headline currency defers to these (w1/216).
  reports.getLedgerOptions = jest
    .fn()
    .mockResolvedValue(envelope({ operating_currency: ["USD"] }));
  reports.getLedgerAccounts = jest.fn().mockResolvedValue(
    envelope({
      "Assets:Open": { close_date: null },
      "Assets:Closed": { close_date: "2026-01-01" },
    }),
  );
  const document = {
    date: "2026-01-01",
    account: "Assets:Open",
    filename: "receipts/café.pdf",
    tags: ["travel"],
    links: ["receipt-1"],
    meta: { reviewed: true },
  };
  reports.getLedgerDocuments = jest
    .fn()
    .mockResolvedValue(envelope([document]));
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({ reports }),
  };
  const services = {
    ledgerFinance: new LedgerFinanceService(factory as never, auth),
    ledgerAccount: new LedgerAccountService(factory as never, auth),
    ledgerData: new LedgerDataService(factory as never, auth),
  };
  resolvers = new Map<unknown, object>([
    [
      LedgerFinanceQueryResolver,
      new LedgerFinanceQueryResolver(services.ledgerFinance),
    ],
    [
      LedgerAccountQueryResolver,
      new LedgerAccountQueryResolver(services.ledgerAccount),
    ],
    [LedgerDataQueryResolver, new LedgerDataQueryResolver(services.ledgerData)],
  ]);
  schemaPromise ??= buildSchema({
    resolvers: [
      LedgerFinanceQueryResolver,
      LedgerAccountQueryResolver,
      LedgerDataQueryResolver,
    ],
    container: { get: (ctor) => resolvers.get(ctor) },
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
  const client = new Client({ name: "statement-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    reports,
    check,
    document,
    rest: (path: string) =>
      fetch(`${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`),
    mcp: async (path: string) => {
      const result = await client.readResource({
        uri: `beancount://alice/main/${path}`,
      });
      const content = result.contents[0];
      if (!("text" in content)) throw new Error("Expected JSON");
      return JSON.parse(content.text);
    },
    gql: (query: string) =>
      graphql({
        schema,
        source: `{ ${query} }`,
        contextValue: { identity: pinnedReadToken },
      }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("statement adapter contracts", () => {
  it.each(fixtures.filter(({ path }) => path.startsWith("statements/")))(
    "identifies the accounts omitted by $field in both statement shapes",
    async (entry) => {
      const f = await fixture();
      const omitted = ["Vermögen:Bank:Girokonto"];
      f.reports[entry.field].mockResolvedValue(
        envelope({ ...entry.payload, unrooted_accounts: omitted }),
      );
      try {
        const graph = await f.gql(
          `${entry.field}(ledgerId: "alice/main") { unrootedAccounts }`,
        );
        expect(graph.errors).toBeUndefined();
        expect(graph.data?.[entry.field]).toEqual({
          unrootedAccounts: omitted,
        });
        const fullPath = `${entry.path}?shape=fava`;
        for (const result of [
          await f.mcp(fullPath),
          await (await f.rest(fullPath)).json(),
        ]) {
          expect(result).toMatchObject({ unrooted_accounts: omitted });
        }
        for (const result of [
          await f.mcp(entry.path),
          await (await f.rest(entry.path)).json(),
        ]) {
          expect(result).toMatchObject({ unrootedAccounts: omitted });
        }
      } finally {
        await f.close();
      }
    },
  );

  it.each(
    fixtures.flatMap((entry) =>
      [false, true].map((filtered) => ({ ...entry, filtered })),
    ),
  )("preserves $field with filters=$filtered", async (entry) => {
    const f = await fixture();
    try {
      const query = entry.filtered ? params : {};
      // `shape=fava` is the chart payload this test has always pinned; the
      // default is now the agent summary (w2/m28:t002), covered below. It is
      // a REST/MCP switch only — GraphQL keeps the one payload it always had.
      const uri = `${entry.path}?${resourceQuery({ ...query, shape: "fava" })}`;
      const response = await f.rest(uri);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(entry.payload);
      expect(await f.mcp(uri)).toEqual(entry.payload);
      const selection = Object.keys(entry.payload)
        .map(
          (key) =>
            `${camel(key)} { ${key.includes("hierarchy") ? "account balance balanceChildren children hasTxns cost costChildren" : `date balance ${entry.intervalFields.includes(key) ? "accountBalances" : ""}`} }`,
        )
        .join(" ");
      const args = Object.entries(query)
        .map(([key, value]) => `, ${key}: ${JSON.stringify(value)}`)
        .join("");
      const result = await f.gql(
        `${entry.field}(ledgerId: "alice/main"${args}) { ${selection} }`,
      );
      expect(result.errors).toBeUndefined();
      const normalized = Object.fromEntries(
        Object.entries(entry.payload).map(([key, value]) => [
          camel(key),
          key.includes("hierarchy")
            ? normalizeTree(value as typeof tree)
            : (value as typeof intervals).map((point) => ({
                date: point.date,
                balance: point.balance,
                ...(entry.intervalFields.includes(key)
                  ? { accountBalances: point.account_balances }
                  : {}),
              })),
        ]),
      );
      expect(result.data?.[entry.field]).toEqual(normalized);
      const expectedParams = entry.filtered
        ? params
        : // No conversion on any surface: each values in the ledger's operating
          // currency rather than GraphQL alone defaulting to USD (w21/202).
          { interval: "monthly" };
      expect(f.reports[entry.field]).toHaveBeenCalledTimes(3);
      for (const call of f.reports[entry.field].mock.calls)
        expect(call).toEqual(["alice", "main", expectedParams]);
    } finally {
      await f.close();
    }
  });

  /**
   * w2/m28:t002. The audit's agents never used the statements — they
   * recomputed net worth with BQL, because pulling a number out of a chart
   * payload is harder than writing a query. These pin the shape that made
   * them usable and the size that made them affordable.
   */
  describe("the agent summary is what a statement returns by default", () => {
    it("reduces the balance sheet to totals and non-zero accounts", async () => {
      const f = await fixture();
      try {
        const summary = await f.mcp("statements/balance-sheet");
        expect(summary).toEqual({
          asOf: "2026-12-31",
          currency: "USD",
          valuation: "latest-price",
          // One `tree` node stands in for each of the three hierarchies, so
          // each contributes its own balance plus its children's.
          assets: 2 * usd,
          liabilities: 2 * usd,
          equity: 2 * usd,
          // The accounts' own basis, not the series point's (w6/009).
          netWorth: 2 * usd + 2 * usd,
          // The fixture's EUR side is stated, not summed as zero (w23-routine/050).
          otherCurrencies: { EUR: -182.4 },
          byAccount: [
            { account: "Assets", balance: usd },
            { account: "Assets", balance: usd },
            { account: "Assets", balance: usd },
          ],
        });
        // REST is the same seam, so it answers identically.
        expect(await (await f.rest("statements/balance-sheet")).json()).toEqual(
          summary,
        );
      } finally {
        await f.close();
      }
    });

    it("honours conversion when choosing the currency to report in", async () => {
      const f = await fixture();
      try {
        const summary = await f.mcp("statements/balance-sheet?conversion=EUR");
        expect(summary.currency).toBe("EUR");
        expect(summary.assets).toBe(-91.2);
        expect(summary.netWorth).toBe(summary.assets + summary.liabilities);
      } finally {
        await f.close();
      }
    });

    it("states income, expenses, and the profit they imply", async () => {
      const f = await fixture();
      try {
        const summary = await f.mcp("statements/income-statement");
        // Chart points carry bucket ends, never a start (w6/005).
        expect(summary.period).toEqual({
          from: null,
          to: "2026-12-31",
          time: null,
        });
        expect(summary.currency).toBe("USD");
        expect(summary.income).toBe(2 * usd);
        expect(summary.expenses).toBe(2 * usd);
        // Beancount signs income negative, so profit is the negated sum.
        expect(summary.net).toBe(-(summary.income + summary.expenses));
      } finally {
        await f.close();
      }
    });

    it("reduces the overview to the net-worth series", async () => {
      const f = await fixture();
      try {
        const summary = await f.mcp("overview");
        expect(summary.currency).toBe("USD");
        expect(summary.netWorth).toBe(usd);
        expect(summary.series).toHaveLength(365);
        expect(summary.series[0]).toEqual({
          date: "2026-01-01",
          netWorth: usd,
          otherCurrencies: { EUR: Number(balance.EUR) },
        });
        // The chart payload is still one query away.
        expect(Object.keys(await f.mcp("overview?shape=fava"))).toContain(
          "assets_hierarchy_data",
        );
      } finally {
        await f.close();
      }
    });

    it("is an order of magnitude smaller than the chart payload", async () => {
      const f = await fixture();
      try {
        const summary = JSON.stringify(
          await f.mcp("statements/balance-sheet"),
        ).length;
        const fava = JSON.stringify(
          await f.mcp("statements/balance-sheet?shape=fava"),
        ).length;
        expect(summary).toBeLessThan(fava / 10);
      } finally {
        await f.close();
      }
    });
  });

  it.each([undefined, "open", "closed", "all"])(
    "preserves account status %s",
    async (status) => {
      const f = await fixture();
      try {
        const path = `accounts${status ? `?status=${status}` : ""}`;
        const expected =
          status === "open"
            ? ["Assets:Open"]
            : status === "closed"
              ? ["Assets:Closed"]
              : ["Assets:Open", "Assets:Closed"];
        expect(await (await f.rest(path)).json()).toEqual(expected);
        expect(await f.mcp(path)).toEqual(expected);
        const gql = await f.gql(
          `getLedgerAccounts(ledgerId: "alice/main"${status ? `, status: "${status}"` : ""})`,
        );
        expect(gql.errors).toBeUndefined();
        expect(gql.data?.getLedgerAccounts).toEqual(expected);
      } finally {
        await f.close();
      }
    },
  );

  it("preserves document fields and all filters", async () => {
    const f = await fixture();
    try {
      const query = {
        account: params.account,
        filter: params.filter,
        time: params.time,
      };
      const path = `documents?${resourceQuery(query)}`;
      expect(await (await f.rest(path)).json()).toEqual([f.document]);
      expect(await f.mcp(path)).toEqual([f.document]);
      const args = Object.entries(query)
        .map(([key, value]) => `, ${key}: ${JSON.stringify(value)}`)
        .join("");
      const gql = await f.gql(
        `getLedgerDocuments(ledgerId: "alice/main"${args}) { date account filename tags links meta }`,
      );
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getLedgerDocuments).toEqual([f.document]);
      for (const call of f.reports.getLedgerDocuments.mock.calls)
        expect(call).toEqual(["alice", "main", query]);
    } finally {
      await f.close();
    }
  });
});

/**
 * w31-routine/362. On a USD ledger, a day whose only entry moves 40 EUR from Travel to
 * Meals nets to nothing: the net-profit point and the roots are empty maps.
 * The income statement fell back to USD, read both accounts as zero there and
 * dropped them, on REST and MCP alike, while interval totals and the balance
 * sheet read the accounts' own currency (w6/004, w6/006). GraphQL returns the
 * raw payload, which must not change.
 */
describe("a zero-net statement in a non-operating currency", () => {
  const day = "2026-09-15";
  const leaf = (account: string, value: Record<string, string>) => ({
    account,
    balance: value,
    balance_children: {},
    children: [],
    has_txns: true,
  });
  const root = (account: string, children: ReturnType<typeof leaf>[] = []) => ({
    account,
    balance: {},
    balance_children: {},
    children,
    has_txns: false,
  });
  const moved = (prefix: string, currency: string, amount: string) => [
    leaf(`${prefix}:Meals`, { [currency]: amount }),
    leaf(`${prefix}:Travel`, { [currency]: `-${amount}` }),
  ];
  const reclass = (
    top: "Income" | "Expenses",
    currency = "EUR",
    amount = "40.00",
  ) => ({
    net_profit_data: [{ date: day, balance: {} }],
    income_data: [],
    expenses_data: [],
    income_hierarchy_data: root(
      "Income",
      top === "Income" ? moved("Income:Qa", currency, amount) : [],
    ),
    expenses_hierarchy_data: root(
      "Expenses",
      top === "Expenses" ? moved("Expenses:Qa", currency, amount) : [],
    ),
  });
  const rows = (prefix: string, amount = 40) => [
    { account: `${prefix}:Meals`, balance: amount },
    { account: `${prefix}:Travel`, balance: -amount },
  ];
  /** The REST and MCP answers, asserted equal before either is returned. */
  const read = async (f: Awaited<ReturnType<typeof fixture>>, path: string) => {
    const response = await f.rest(path);
    expect(response.status).toBe(200);
    const mcp = await f.mcp(path);
    expect(await response.json()).toEqual(mcp);
    return mcp;
  };
  const incomePath = (conversion?: string, shape?: string) =>
    `statements/income-statement?${resourceQuery({
      time: day,
      ...(conversion === undefined ? {} : { conversion }),
      ...(shape === undefined ? {} : { shape }),
    })}`;

  it.each(
    (["Expenses", "Income"] as const).flatMap((top) =>
      [undefined, "units", "at_cost", "at_value"].map(
        (conversion) => [top, conversion] as const,
      ),
    ),
  )(
    "keeps a USD ledger's EUR %s reclassification with conversion=%s",
    async (top, conversion) => {
      const f = await fixture();
      f.reports.getLedgerIncomeStatement.mockResolvedValue(
        envelope(reclass(top)),
      );
      try {
        expect(await read(f, incomePath(conversion))).toEqual({
          period: { from: null, to: day, time: day },
          currency: "EUR",
          income: 0,
          expenses: 0,
          net: 0,
          byAccount: rows(`${top}:Qa`),
        });
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    ["USD", undefined, "12.00", 12],
    ["EUR", "EUR", "40.00", 40],
  ])(
    "keeps the controls: a %s reclassification with conversion=%s",
    async (currency, conversion, amount, value) => {
      const f = await fixture();
      f.reports.getLedgerIncomeStatement.mockResolvedValue(
        envelope(reclass("Expenses", currency, amount)),
      );
      try {
        expect(await read(f, incomePath(conversion))).toMatchObject({
          currency,
          byAccount: rows("Expenses:Qa", value),
        });
      } finally {
        await f.close();
      }
    },
  );

  it.each(["units", "USD"])(
    "leaves the raw and GraphQL income statements untouched with conversion=%s",
    async (conversion) => {
      const f = await fixture();
      const payload = reclass("Expenses");
      f.reports.getLedgerIncomeStatement.mockResolvedValue(envelope(payload));
      try {
        expect(await read(f, incomePath(conversion, "fava"))).toEqual(payload);
        const gql = await f.gql(
          `getLedgerIncomeStatement(ledgerId: "alice/main", time: "${day}", conversion: "${conversion}") {
          netProfitData { date balance }
          expensesHierarchyData { account balance balanceChildren children }
        }`,
        );
        expect(gql.errors).toBeUndefined();
        expect(gql.data?.getLedgerIncomeStatement).toEqual({
          netProfitData: payload.net_profit_data,
          expensesHierarchyData: {
            account: "Expenses",
            balance: {},
            balanceChildren: {},
            children: payload.expenses_hierarchy_data.children.map((child) => ({
              account: child.account,
              balance: child.balance,
              balanceChildren: child.balance_children,
              children: [],
              hasTxns: child.has_txns,
            })),
          },
        });
      } finally {
        await f.close();
      }
    },
  );

  /**
   * w31-routine/363. With an explicit `conversion=USD` and no EUR price, the EUR
   * stays EUR on both accounts while no total holds any. `missingPrices`
   * read only the totals, so every summary read as an empty USD period. It
   * now names EUR on REST and MCP alike, and the EUR accounts stay out of
   * `byAccount`, as a period whose EUR does not net to zero leaves them.
   */
  it.each(["Expenses", "Income"] as const)(
    "names the EUR a USD conversion could not price in a %s reclassification",
    async (top) => {
      const f = await fixture();
      f.reports.getLedgerIncomeStatement.mockResolvedValue(
        envelope(reclass(top)),
      );
      try {
        expect(await read(f, incomePath("USD"))).toEqual({
          period: { from: null, to: day, time: day },
          currency: "USD",
          income: 0,
          expenses: 0,
          net: 0,
          missingPrices: [{ from: "EUR", to: "USD" }],
          byAccount: [],
        });
      } finally {
        await f.close();
      }
    },
  );

  it("answers as a EUR period that does not net to zero answers", async () => {
    const f = await fixture();
    const dinner = reclass("Expenses");
    dinner.net_profit_data = [{ date: day, balance: { EUR: "40.00" } }];
    dinner.expenses_hierarchy_data = {
      ...root("Expenses", [leaf("Expenses:Qa:Meals", { EUR: "40.00" })]),
      balance_children: { EUR: "40.00" },
    };
    f.reports.getLedgerIncomeStatement.mockResolvedValue(envelope(dinner));
    try {
      expect(await read(f, incomePath("USD"))).toEqual({
        period: { from: null, to: day, time: day },
        currency: "USD",
        income: 0,
        expenses: 0,
        net: 0,
        otherCurrencies: { EUR: -40 },
        missingPrices: [{ from: "EUR", to: "USD" }],
        byAccount: [],
      });
    } finally {
      await f.close();
    }
  });

  it("names the same EUR on the balance sheet and the overview", async () => {
    const f = await fixture();
    const assets = {
      ...root("Assets", [
        leaf("Assets:Bank:Checking", { USD: "100.00" }),
        ...moved("Assets:Bank", "EUR", "40.00"),
      ]),
      balance_children: { USD: "100.00" },
    };
    const netWorth = [{ date: day, balance: { USD: "100.00" } }];
    f.reports.getLedgerBalanceSheet.mockResolvedValue(
      envelope({
        net_worth_data: netWorth,
        assets_data: [],
        liabilities_data: [],
        equity_data: [],
        assets_hierarchy_data: assets,
        liabilities_hierarchy_data: root("Liabilities"),
        equity_hierarchy_data: {
          ...root("Equity", [leaf("Equity:Opening", { USD: "-100.00" })]),
          balance_children: { USD: "-100.00" },
        },
      }),
    );
    f.reports.getLedgerOverview.mockResolvedValue(
      envelope({
        as_of: day,
        net_worth_data: netWorth,
        assets_data: [],
        liabilities_data: [],
        income_data: [],
        expenses_data: [],
        income_interval_data: [],
        expenses_interval_data: [],
        assets_hierarchy_data: assets,
        liabilities_hierarchy_data: root("Liabilities"),
        income_hierarchy_data: root("Income"),
        expenses_hierarchy_data: root("Expenses"),
      }),
    );
    const query = (conversion?: string) =>
      resourceQuery({
        time: day,
        ...(conversion === undefined ? {} : { conversion }),
      });
    try {
      expect(await read(f, `statements/balance-sheet?${query("USD")}`)).toEqual(
        {
          asOf: day,
          currency: "USD",
          valuation: "latest-price",
          missingPrices: [{ from: "EUR", to: "USD" }],
          assets: 100,
          liabilities: 0,
          equity: -100,
          netWorth: 100,
          byAccount: [
            { account: "Assets:Bank:Checking", balance: 100 },
            { account: "Equity:Opening", balance: -100 },
          ],
        },
      );
      expect(await read(f, `overview?${query("USD")}`)).toEqual({
        asOf: day,
        currency: "USD",
        netWorth: 100,
        missingPrices: [{ from: "EUR", to: "USD" }],
        series: [{ date: day, netWorth: 100 }],
      });
      // Nothing was asked to convert without an explicit currency.
      for (const path of ["statements/balance-sheet", "overview"])
        expect(await read(f, `${path}?${query()}`)).not.toHaveProperty(
          "missingPrices",
        );
    } finally {
      await f.close();
    }
  });

  it.each([undefined, "units", "at_cost", "at_value"])(
    "reads the balance sheet's EUR-only transfer in EUR with conversion=%s",
    async (conversion) => {
      const f = await fixture();
      f.reports.getLedgerBalanceSheet.mockResolvedValue(
        envelope({
          net_worth_data: [{ date: day, balance: {} }],
          assets_data: [],
          liabilities_data: [],
          equity_data: [],
          assets_hierarchy_data: root(
            "Assets",
            moved("Assets:Bank", "EUR", "40.00"),
          ),
          liabilities_hierarchy_data: root("Liabilities"),
          equity_hierarchy_data: root("Equity"),
        }),
      );
      try {
        const path = `statements/balance-sheet?${resourceQuery({
          time: day,
          ...(conversion === undefined ? {} : { conversion }),
        })}`;
        expect(await read(f, path)).toMatchObject({
          currency: "EUR",
          netWorth: 0,
          byAccount: rows("Assets:Bank"),
        });
      } finally {
        await f.close();
      }
    },
  );
});

describe("report refusals", () => {
  it.each([
    [
      "statements/income-statement",
      'getLedgerIncomeStatement(ledgerId: "alice/main") { netProfitData { date balance } }',
    ],
    [
      "statements/balance-sheet",
      'getLedgerBalanceSheet(ledgerId: "alice/main") { assetsData { date balance } }',
    ],
    [
      "overview",
      'getLedgerOverview(ledgerId: "alice/main") { assetsData { date balance } }',
    ],
    ["documents", 'getLedgerDocuments(ledgerId: "alice/main") { filename }'],
    ["accounts", 'getLedgerAccounts(ledgerId: "alice/main")'],
  ])("refuses revoked access to %s before reading", async (path, query) => {
    const f = await fixture();
    f.check.mockResolvedValue(false);
    try {
      expect((await f.rest(path)).status).toBe(404);
      await expect(f.mcp(path)).rejects.toThrow();
      expect((await f.gql(query)).errors).toHaveLength(1);
      for (const call of Object.values(f.reports))
        expect(call).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

/**
 * w31-routine/308. The ledger refuses an unknown `interval` or `conversion` quoting
 * it, and a value that holds `"` (a pasted CSV row) ended the quoted span
 * early, so every surface relayed the rest of it whole: a 1,981-character
 * interval refusal for 400 short words.
 */
describe("a relayed refusal of a value that holds a quote", () => {
  const WORDS = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
  const values = [
    ["a quote", `x" ${WORDS}`],
    ["a CSV row", `"2026-01-01","Coffee Shop","4.50" ${WORDS}`],
  ] as const;
  /** The ledger's wording around the value (`interval-series.ts`, `cost-valuation.ts`). */
  const refusals = {
    interval: [
      "Unsupported interval",
      '": pass day, week, month, quarter, or year (each also accepts its -ly spelling), or fiscal_year or fiscal_quarter on a ledger with a fiscal-year-end option.',
    ],
    conversion: [
      "Unsupported conversion",
      '": pass "units", "at_cost", "at_value", "units_by_cost", or a currency in this ledger (EUR, USD).',
    ],
  } as const;

  it.each(
    fixtures.flatMap((entry) =>
      (["interval", "conversion"] as const).flatMap((key) =>
        values.map(
          ([holding, value]) =>
            [entry.field, key, holding, entry, value] as const,
        ),
      ),
    ),
  )(
    "%s bounds a %s holding %s on every surface",
    async (_field, key, _holding, entry, value) => {
      const f = await fixture();
      const [lead, rule] = refusals[key];
      f.reports[entry.field].mockRejectedValue(
        new FavaApiError("Bad Request", 400, {
          error: `${lead} "${value}${rule}`,
        }),
      );
      const expected = `${lead} "${value.slice(0, 120)}…${rule}`;
      try {
        const path = `${entry.path}?${resourceQuery({ [key]: value })}`;
        const rest = await f.rest(path);
        expect(rest.status).toBe(400);
        const body = await rest.json();
        expect(body.error.message).toBe(expected);
        expect(JSON.stringify(body)).not.toContain("w399");

        const resource = await f.mcp(path).catch((error: McpError) => error);
        expect(resource).toMatchObject({ data: { code: "BAD_USER_INPUT" } });
        expect((resource as McpError).message).toContain(expected);
        expect(JSON.stringify(resource)).not.toContain("w399");

        const gql = await f.gql(
          `${entry.field}(ledgerId: "alice/main", ${key}: ${JSON.stringify(value)}) { __typename }`,
        );
        const error = gql.errors?.[0];
        expect(error).toBeDefined();
        const formatted = formatError(error!.toJSON(), error!);
        expect(formatted.extensions?.code).toBe("BAD_USER_INPUT");
        expect(formatted.message).toBe(expected);
        expect(JSON.stringify(formatted)).not.toContain("w399");
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w31-routine/392. The ledger service refuses a report whose `interval` splits its
 * span into more intervals than a report holds, instead of building them all
 * (an anonymous daily overview of 1980-2020 held the API for 12 s) or cutting
 * the last row short. Every surface relays the refusal whole, as
 * BAD_USER_INPUT, for each read that takes `interval`, in both shapes.
 */
describe("a relayed refusal of too many intervals", () => {
  const refusal =
    'Too many intervals: "day" splits 1000-01-01 through 9000-01-01 into 2,921,941 intervals, and a report holds at most 3,660 (ten years of days). Pass a coarser interval or a shorter time.';
  const query = { interval: "day", time: "1000-01-01 - 9000-01-01" };
  /**
   * Field, REST and MCP path, the GraphQL arguments beside the query's, and
   * the shapes the read serves (the account report has one).
   */
  const reads: Array<[string, string, string, string, string[]]> = [
    ...fixtures.map(
      ({ field, path }): [string, string, string, string, string[]] => [
        field,
        path,
        path,
        "",
        ["summary", "fava"],
      ],
    ),
    [
      "getLedgerIntervalTotals",
      "interval-totals?accountName=Expenses",
      "interval-totals?accountName=Expenses",
      'accountName: "Expenses", ',
      ["summary", "fava"],
    ],
    [
      "getLedgerAccountReport",
      "account-report?accountName=Expenses",
      "account-report/Expenses",
      'accountName: "Expenses", ',
      ["summary"],
    ],
  ];
  const withQuery = (path: string, shape?: string) =>
    `${path}${path.includes("?") ? "&" : "?"}${resourceQuery({
      ...query,
      ...(shape === "fava" ? { shape } : {}),
    })}`;

  it.each(reads)(
    "%s refuses it on every surface",
    async (field, restPath, mcpPath, args, shapes) => {
      const f = await fixture();
      const refused = jest
        .fn()
        .mockRejectedValue(
          new FavaApiError("Bad Request", 400, { error: refusal }),
        );
      Object.assign(f.reports, { [field]: refused });
      try {
        for (const shape of shapes) {
          const rest = await f.rest(withQuery(restPath, shape));
          expect(rest.status).toBe(400);
          expect((await rest.json()).error).toMatchObject({
            code: "BAD_USER_INPUT",
            message: refusal,
          });

          const resource = await f
            .mcp(withQuery(mcpPath, shape))
            .catch((error: McpError) => error);
          expect(resource).toMatchObject({ data: { code: "BAD_USER_INPUT" } });
          expect((resource as McpError).message).toContain(refusal);
        }

        const gql = await f.gql(
          `${field}(ledgerId: "alice/main", ${args}interval: "day", time: "1000-01-01 - 9000-01-01") { __typename }`,
        );
        const error = gql.errors?.[0];
        expect(error).toBeDefined();
        const formatted = formatError(error!.toJSON(), error!);
        expect(formatted.extensions?.code).toBe("BAD_USER_INPUT");
        expect(formatted.message).toBe(refusal);
        expect(refused).toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w31-routine/480. On a USD ledger whose first QA price is dated 2026-11-20,
 * a 100 QA expense on 2026-11-10 stays 100 QA: it is valued on its own date
 * (w1/m49). The summaries named the leg `{from, to}` alone, which the docs
 * read as "no price path", and nothing named the day that needs a price.
 * The ledger now dates the row, and every surface carries the day and the
 * pair's first price; a pair with no price at all stays undated.
 */
describe("a flow dated before its currency's first price", () => {
  const QA = "QA20261211R6";
  const end = "2026-11-30";
  const travel = "Expenses:Qa-20261211-R6:Travel";
  const dated = [
    { from: QA, to: "USD", date: "2026-11-10", first_price_date: "2026-11-20" },
  ];
  const row = (missing?: typeof dated) => ({
    date: end,
    balance: { [QA]: "100" },
    account_balances: { [travel]: { [QA]: "100" } },
    ...(missing && { missing_price_dates: missing }),
  });
  const node = (
    account: string,
    balance: Record<string, string>,
    children: unknown[] = [],
  ) => ({
    account,
    balance,
    balance_children: { [QA]: "100" },
    children,
    has_txns: children.length === 0,
  });
  const statement = (missing?: typeof dated) => ({
    net_profit_data: [{ date: end, balance: { [QA]: "100" } }],
    income_data: [{ date: end, balance: {}, account_balances: {} }],
    expenses_data: [row(missing)],
    income_hierarchy_data: {
      account: "Income",
      balance: {},
      balance_children: {},
      children: [],
      has_txns: false,
    },
    expenses_hierarchy_data: node("Expenses", {}, [
      node("Expenses:Qa-20261211-R6", {}, [node(travel, { [QA]: "100" })]),
    ]),
  });
  const query = resourceQuery({ time: "2026-11", conversion: "USD" });
  const paths = {
    statement: `statements/income-statement?${query}`,
    intervals: `interval-totals?accountName=Expenses&interval=month&${query}`,
  };
  const graph = {
    statement: `getLedgerIncomeStatement(ledgerId: "alice/main", time: "2026-11", conversion: "USD") {
      expensesData { date missingPriceDates { from to date firstPriceDate } }
    }`,
    intervals: `getLedgerIntervalTotals(ledgerId: "alice/main", accountName: "Expenses", interval: "month", time: "2026-11", conversion: "USD") {
      date missingPriceDates { from to date firstPriceDate }
    }`,
  };
  async function serve(missing?: typeof dated) {
    const f = await fixture();
    f.reports.getLedgerIncomeStatement.mockResolvedValue(
      envelope(statement(missing)),
    );
    Object.assign(f.reports, {
      getLedgerIntervalTotals: jest
        .fn()
        .mockResolvedValue(envelope([row(missing)])),
    });
    return f;
  }
  /** REST and MCP, asserted equal; then the one answer. */
  async function both(f: Awaited<ReturnType<typeof fixture>>, path: string) {
    const response = await f.rest(path);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(await f.mcp(path)).toEqual(body);
    return body;
  }

  it.each([
    [
      "dates the leg with the posting's day and the first price",
      dated,
      {
        from: QA,
        to: "USD",
        dates: ["2026-11-10"],
        firstPriceDate: "2026-11-20",
      },
    ],
    [
      "keeps a pair with no price at any date undated",
      undefined,
      { from: QA, to: "USD" },
    ],
  ])("%s on REST and MCP", async (_name, missing, leg) => {
    const f = await serve(missing);
    try {
      expect(await both(f, paths.statement)).toEqual({
        period: { from: null, to: end, time: "2026-11" },
        currency: "USD",
        income: 0,
        expenses: 0,
        net: 0,
        otherCurrencies: { [QA]: -100 },
        missingPrices: [leg],
        byAccount: [],
      });
      expect(await both(f, paths.intervals)).toEqual({
        currency: "USD",
        missingPrices: [leg],
        intervals: [
          {
            period: end,
            total: 0,
            otherCurrencies: { [QA]: 100 },
            byAccount: [],
          },
        ],
      });
      // The full payloads pass the ledger's rows through unchanged.
      expect(await both(f, `${paths.statement}&shape=fava`)).toEqual(
        statement(missing),
      );
      expect(await both(f, `${paths.intervals}&shape=fava`)).toEqual([
        row(missing),
      ]);
    } finally {
      await f.close();
    }
  });

  it.each([
    [
      "the same day",
      dated,
      [
        {
          from: QA,
          to: "USD",
          date: "2026-11-10",
          firstPriceDate: "2026-11-20",
        },
      ],
    ],
    ["no day", undefined, null],
  ])("gives GraphQL %s", async (_name, missing, expected) => {
    const f = await serve(missing);
    try {
      const statementRead = await f.gql(graph.statement);
      expect(statementRead.errors).toBeUndefined();
      expect(statementRead.data?.getLedgerIncomeStatement).toEqual({
        expensesData: [{ date: end, missingPriceDates: expected }],
      });
      const intervalsRead = await f.gql(graph.intervals);
      expect(intervalsRead.errors).toBeUndefined();
      expect(intervalsRead.data?.getLedgerIntervalTotals).toEqual([
        { date: end, missingPriceDates: expected },
      ]);
    } finally {
      await f.close();
    }
  });

  // A day's QA can net to nothing in the account and still have gone
  // unvalued: the ledger's day names the leg on its own.
  it("names a leg from its dates alone", async () => {
    const f = await serve();
    const quiet = {
      date: end,
      balance: {},
      account_balances: {},
      missing_price_dates: [
        ...dated,
        { ...dated[0], date: "2026-11-12" },
        { ...dated[0], date: "2026-11-12" },
      ],
    };
    Object.assign(f.reports, {
      getLedgerIntervalTotals: jest.fn().mockResolvedValue(envelope([quiet])),
      getLedgerPostingsPerAccount: jest
        .fn()
        .mockResolvedValue(envelope([{ account: travel, count: 1 }])),
    });
    try {
      expect(await both(f, paths.intervals)).toEqual({
        currency: "USD",
        missingPrices: [
          {
            from: QA,
            to: "USD",
            dates: ["2026-11-10", "2026-11-12"],
            firstPriceDate: "2026-11-20",
          },
        ],
        intervals: [{ period: end, total: 0, byAccount: [] }],
      });
    } finally {
      await f.close();
    }
  });
});

/**
 * w31-routine/788. The overview's series read one currency of each point and
 * named what was left out of the latest alone: 8,000 USD and 20 VT, first
 * quoted on 2026-04-30, read 8000, 8000, 8000, 10200, and an agent told its
 * user that 2,200 USD came in April. Each point now says what it leaves out.
 */
describe("a holding the overview has no price for until April", () => {
  const ends = [
    "2026-01-31",
    "2026-02-28",
    "2026-03-31",
    "2026-04-30",
    "2026-05-31",
  ];
  const early = ends.slice(0, 3);
  const rows = (
    held: Record<string, string>,
    valued: string,
    firstPriceDate?: string,
  ) =>
    ends.map((date) => {
      if (!early.includes(date)) return { date, balance: { USD: valued } };
      const [from] = Object.keys(held).filter((code) => code !== "USD");
      return {
        date,
        balance: held,
        ...(firstPriceDate && {
          missing_price_dates: [
            { from, to: "USD", date, first_price_date: firstPriceDate },
          ],
        }),
      };
    });
  const overview = (netWorth: ReturnType<typeof rows>, valued: string) => {
    const root = (account: string, held: Record<string, string>) => ({
      account,
      balance: held,
      balance_children: held,
      children: [],
      has_txns: true,
    });
    const flat = ends.map((date) => ({ date, balance: {} }));
    const flows = flat.map((row) => ({ ...row, account_balances: {} }));
    return {
      as_of: "2026-05-31",
      net_worth_data: netWorth,
      assets_data: netWorth,
      liabilities_data: flat,
      income_data: flat,
      expenses_data: flat,
      income_interval_data: flows,
      expenses_interval_data: flows,
      assets_hierarchy_data: root("Assets", { USD: valued }),
      liabilities_hierarchy_data: root("Liabilities", {}),
      income_hierarchy_data: root("Income", {}),
      expenses_hierarchy_data: root("Expenses", {}),
    };
  };
  const fund = overview(
    rows({ USD: "8000", VT: "20" }, "10200", "2026-04-30"),
    "10200",
  );
  // Euros exchanged at `@ 1.10 USD`: an annotation is no price, so the ledger
  // has none for the pair at any date.
  const cash = overview(rows({ USD: "500", EUR: "9000" }, "10400"), "10400");
  async function serve(payload: typeof fund) {
    const f = await fixture();
    f.reports.getLedgerOverview.mockResolvedValue(envelope(payload));
    return f;
  }

  it.each([
    [
      "a fund, with the days and its first price",
      fund,
      { currency: "VT", units: 20, before: 8000, after: 10200 },
      { dates: early, firstPriceDate: "2026-04-30" },
    ],
    [
      "money the ledger never prices, undated",
      cash,
      { currency: "EUR", units: 9000, before: 500, after: 10400 },
      {},
    ],
  ])(
    "names %s on REST and MCP, and the later points nothing",
    async (_name, payload, { currency, units, before, after }, leg) => {
      const f = await serve(payload);
      const expected = {
        asOf: "2026-05-31",
        currency: "USD",
        netWorth: after,
        series: ends.map((date) =>
          early.includes(date)
            ? { date, netWorth: before, otherCurrencies: { [currency]: units } }
            : { date, netWorth: after },
        ),
      };
      try {
        for (const conversion of [undefined, "USD"]) {
          const path = `overview?${resourceQuery({
            time: "2026-01 - 2026-05",
            interval: "month",
            ...(conversion && { conversion }),
          })}`;
          const response = await f.rest(path);
          expect(response.status).toBe(200);
          const body = await response.json();
          expect(body).toEqual({
            ...expected,
            ...(conversion && {
              missingPrices: [{ from: currency, to: "USD", ...leg }],
            }),
          });
          expect(await f.mcp(path)).toEqual(body);
          const raw = await f.rest(`${path}&shape=fava`);
          expect(await raw.json()).toEqual(payload);
        }
      } finally {
        await f.close();
      }
    },
  );

  it("gives GraphQL the full balance and the same days at each point", async () => {
    const f = await serve(fund);
    try {
      const read = await f.gql(
        `getLedgerOverview(ledgerId: "alice/main", time: "2026-01 - 2026-05", conversion: "USD") {
          netWorthData { date balance missingPriceDates { from to date firstPriceDate } }
        }`,
      );
      expect(read.errors).toBeUndefined();
      expect(read.data?.getLedgerOverview).toEqual({
        netWorthData: ends.map((date) =>
          early.includes(date)
            ? {
                date,
                balance: { USD: "8000", VT: "20" },
                missingPriceDates: [
                  { from: "VT", to: "USD", date, firstPriceDate: "2026-04-30" },
                ],
              }
            : { date, balance: { USD: "10200" }, missingPriceDates: null },
        ),
      });
    } finally {
      await f.close();
    }
  });
});
