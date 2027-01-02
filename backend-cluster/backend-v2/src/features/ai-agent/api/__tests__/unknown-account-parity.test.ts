import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerDataQueryResolver } from "@/features/ledger/api/resolvers/ledger-data-resolver.query";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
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
 * w31-routine/812. Asked what `Expenses:Food:Grocery` cost on a ledger that
 * has `Expenses:Food:Groceries`, every report answered 0, as it does for an
 * account without postings, and an agent told its user that they had spent
 * nothing. The summaries and the account report now say that there is no such
 * account, and name the closest ones.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const envelope = (data: unknown) => ({ data: { success: true, data } });

type Posting = { month: string; account: string; number: number };
interface Ledger {
  opens: string[];
  postings: Posting[];
  /** What a `custom "budget"` names, which is no account by itself. */
  budgets: string[];
  roots: string[];
}

const LEDGER: Ledger = {
  opens: [
    "Assets:Bank:Checking",
    "Assets:Idle:Savings",
    "Expenses:Food:Coffee",
    "Expenses:Food:Groceries",
    "Expenses:Housing:Rent",
  ],
  postings: [
    { month: "2026-08", account: "Expenses:Food:Groceries", number: 180.85 },
    { month: "2026-08", account: "Assets:Bank:Checking", number: -180.85 },
    // Posted to and never opened, which the ledger reports as an error.
    { month: "2026-07", account: "Expenses:Travel", number: 40 },
    { month: "2026-07", account: "Assets:Bank:Checking", number: -40 },
  ],
  budgets: ["Expenses:Vacation"],
  roots: ["Assets", "Liabilities", "Equity", "Income", "Expenses"],
};

/** The ledger service's reading of `account`: a name, a part of one or a pattern. */
const keeps = (account: string) =>
  new RegExp(
    /[|^$]/.test(account)
      ? account
      : `${account.startsWith(":") ? "" : "(^|:)"}${account}${account.endsWith(":") ? "" : "(:|$)"}`,
    "i",
  );

/** The reads of the ledger service that the reports make, over one ledger. */
function ledgerService({ opens, postings, budgets, roots }: Ledger) {
  type Query = { account?: string; account_name?: string; time?: string };
  /** The entries `account` and `time` keep: both legs, as Fava's filter does. */
  const kept = ({ account, time }: Query) =>
    postings.filter(
      ({ month }) =>
        (time === undefined || time === month) &&
        (account === undefined ||
          postings.some(
            (leg) => leg.month === month && keeps(account).test(leg.account),
          )),
    );
  const amounts = (legs: Posting[]): Record<string, string> => {
    const sum = legs.reduce((total, { number }) => total + number, 0);
    return legs.length > 0 ? { USD: sum.toFixed(2) } : {};
  };
  const under = (root: string) => (leg: Posting) =>
    leg.account === root || leg.account.startsWith(`${root}:`);
  const tree = (root: string, legs: Posting[]) => ({
    account: root,
    balance: {},
    balance_children: amounts(legs.filter(under(root))),
    has_txns: false,
    children: [...new Set(legs.filter(under(root)).map((l) => l.account))].map(
      (account) => ({
        account,
        balance: amounts(legs.filter((leg) => leg.account === account)),
        balance_children: {},
        has_txns: true,
        children: [],
      }),
    ),
  });
  const point = (query: Query, legs: Posting[]) => [
    { date: `${query.time ?? "2026-08"}-31`, balance: amounts(legs) },
  ];
  const [assets, liabilities, equity, income, expenses] = roots;
  const worth = (query: Query) =>
    point(
      query,
      kept(query).filter((l) => under(assets)(l) || under(liabilities)(l)),
    );
  const read = (answer: (query: Query) => unknown) =>
    jest.fn(async (_owner: string, _name: string, query: Query = {}) =>
      envelope(answer(query)),
    );
  return {
    getLedgerIntervalTotals: read((query) => {
      const legs = kept(query).filter(
        (leg) => !query.account_name || under(query.account_name)(leg),
      );
      return point(query, legs).map((row) => ({
        ...row,
        account_balances: Object.fromEntries(
          legs.map((leg) => [leg.account, amounts([leg])]),
        ),
      }));
    }),
    getLedgerAccountReport: read((query) => {
      const rows = point(
        query,
        kept(query).filter(under(query.account_name ?? "")),
      );
      return {
        linechart_data: rows.filter((row) => row.balance.USD),
        interval_totals_data: rows,
        account_balance_data: rows,
      };
    }),
    getLedgerIncomeStatement: read((query) => ({
      net_profit_data: point(
        query,
        kept(query).filter((l) => under(income)(l) || under(expenses)(l)),
      ),
      income_hierarchy_data: tree(income, kept(query)),
      expenses_hierarchy_data: tree(expenses, kept(query)),
    })),
    getLedgerBalanceSheet: read((query) => ({
      net_worth_data: worth(query),
      assets_hierarchy_data: tree(assets, kept(query)),
      liabilities_hierarchy_data: tree(liabilities, kept(query)),
      equity_hierarchy_data: tree(equity, kept(query)),
    })),
    getLedgerOverview: read((query) => ({
      net_worth_data: worth(query),
      assets_hierarchy_data: tree(assets, kept(query)),
      liabilities_hierarchy_data: tree(liabilities, kept(query)),
    })),
    getLedgerOptions: read(() => ({
      operating_currency: ["USD"],
      name_assets: assets,
      name_liabilities: liabilities,
      name_equity: equity,
      name_income: income,
      name_expenses: expenses,
    })),
    getLedgerAccounts: read(() =>
      Object.fromEntries(opens.map((name) => [name, { close_date: null }])),
    ),
    getLedgerPostingsPerAccount: read(() =>
      [...new Set(postings.map(({ account }) => account))].map((account) => ({
        account,
        count: 1,
      })),
    ),
    getLedgerEntriesCountPerType: read(({ account = "" }) => {
      const count = (names: string[]) =>
        names.filter((name) => keeps(account).test(name)).length;
      return [
        { type: "Custom", number: count(budgets) },
        { type: "Open", number: count(opens) },
        { type: "Transaction", number: kept({ account }).length / 2 },
      ];
    }),
  };
}

let resolver: LedgerDataQueryResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture(ledger: Ledger = LEDGER) {
  const reports = ledgerService(ledger);
  const factory = { getPublicApiClient: async () => ({ reports }) };
  const services = {
    ledgerData: new LedgerDataService(factory as never, {} as never),
    ledgerFinance: new LedgerFinanceService(factory as never, {} as never),
  };
  resolver = new LedgerDataQueryResolver(services.ledgerData);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerDataQueryResolver],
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
  const client = new Client({ name: "unknown-account-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const overRest = async (path: string) => {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
    );
    expect(response.status).toBe(200);
    return response.json();
  };
  const overMcp = async (path: string) => {
    const { contents } = await client.readResource({
      uri: `beancount://alice/main/${path}`,
    });
    const content = contents[0]!;
    if (!("text" in content)) throw new Error("Expected JSON");
    return JSON.parse(content.text);
  };
  return {
    reports,
    /** One report over REST and MCP, which answer alike. */
    read: async (path: string, query: Record<string, string>) => {
      const url = `${path}?${new URLSearchParams(query)}`;
      const answer = await overRest(url);
      expect(await overMcp(url)).toEqual(answer);
      return answer;
    },
    /** The account report over REST, MCP, which has the name in the path, and GraphQL. */
    accountReport: async (query: Record<string, string>) => {
      const { accountName, ...others } = query;
      const answer = await overRest(
        `account-report?${new URLSearchParams(query)}`,
      );
      expect(
        await overMcp(
          `account-report/${encodeURIComponent(accountName)}?${new URLSearchParams(others)}`,
        ),
      ).toEqual(answer);
      const args = Object.entries(query)
        .map(([key, value]) => `, ${key}: ${JSON.stringify(value)}`)
        .join("");
      const gql = await graphql({
        schema,
        source: `{ getLedgerAccountReport(ledgerId: "alice/main"${args}) { accountBalanceData { date balance } warnings } }`,
        contextValue: { identity: pinnedReadToken },
      });
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getLedgerAccountReport).toEqual({
        accountBalanceData: answer.account_balance_data,
        warnings: answer.warnings,
      });
      return answer;
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const line = (asked: string, closest?: string) =>
  `No account matches ${asked}, so these totals are 0.${closest ? ` Closest: ${closest}.` : ""}`;
const GROCERIES = "Expenses:Food:Groceries";
const AUGUST = { time: "2026-08" };

describe("a report on an account that the ledger does not have", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    f = await fixture();
  });
  afterAll(async () => {
    await f.close();
  });

  it.each([
    ["Expenses:Food:Grocery", GROCERIES],
    ["Expenses:food:groceries", GROCERIES],
    ["groceries", GROCERIES],
    ["Expenses:", "Expenses"],
    ["Expenses:food", "Expenses:Food"],
    ["Expenses:Vacation", undefined],
  ])("says so for accountName=%s", async (accountName, closest) => {
    const query = { ...AUGUST, accountName };
    expect(await f.read("interval-totals", query)).toEqual({
      warnings: [line(accountName, closest)],
      currency: "USD",
      intervals: [{ period: "2026-08-31", total: 0, byAccount: [] }],
    });
    expect(await f.accountReport(query)).toEqual({
      linechart_data: [],
      interval_totals_data: [{ date: "2026-08-31", balance: {} }],
      account_balance_data: [{ date: "2026-08-31", balance: {} }],
      warnings: [line(accountName, closest)],
    });
  });

  it.each([
    ["Assets:Checking", "Assets:Bank:Checking"],
    ["Expenses:Food:Grocery", GROCERIES],
    // A budget names it, and the ledger neither opens it nor posts to it.
    ["Expenses:Vacation", undefined],
    ["Grocery|Cofee", undefined],
  ])("says so for account=%s on every summary", async (account, closest) => {
    for (const path of [
      "interval-totals",
      "overview",
      "statements/balance-sheet",
      "statements/income-statement",
    ]) {
      for (const time of [{}, AUGUST]) {
        const answer = await f.read(path, { account, ...time });
        expect({ path, warnings: answer.warnings }).toEqual({
          path,
          warnings: [line(account, closest)],
        });
        // Before the figures, which can be long.
        expect(Object.keys(answer)[0]).toBe("warnings");
      }
    }
    expect(
      (await f.accountReport({ account, accountName: GROCERIES })).warnings,
    ).toEqual([line(account, closest)]);
  });

  it("has one line for each of the two arguments", async () => {
    const lines = [
      line("Expenses:Cofee", "Expenses:Food:Coffee"),
      line("Assets:Checking", "Assets:Bank:Checking"),
    ];
    const query = { accountName: "Expenses:Cofee", account: "Assets:Checking" };
    expect((await f.read("interval-totals", query)).warnings).toEqual(lines);
    expect((await f.accountReport(query)).warnings).toEqual(lines);
    const same = { accountName: "Assets:Checking", account: "Assets:Checking" };
    expect((await f.read("interval-totals", same)).warnings).toEqual([
      lines[1],
    ]);
  });

  it.each([
    GROCERIES,
    "Expenses:Food",
    "Expenses:Travel",
    // No postings at all, and a root without an account under it.
    "Assets:Idle:Savings",
    "Assets:Idle",
    "Income",
  ])("says nothing for %s, whatever the period", async (account) => {
    for (const time of ["2026-07", "2026-08", "2026-09"]) {
      for (const query of [{ accountName: account }, { account }] as Record<
        string,
        string
      >[]) {
        expect(
          await f.read("interval-totals", { ...query, time }),
        ).not.toHaveProperty("warnings");
      }
      for (const path of [
        "overview",
        "statements/balance-sheet",
        "statements/income-statement",
      ]) {
        expect(await f.read(path, { account, time })).not.toHaveProperty(
          "warnings",
        );
      }
      expect(
        (await f.accountReport({ accountName: account, account, time }))
          .warnings,
      ).toEqual([]);
    }
  });

  it("says nothing for a pattern or a part of a name that finds an account", async () => {
    for (const account of ["Food|Rent", "^Expenses:", "groceries", ":Food:"]) {
      for (const time of ["2026-08", "2026-09"]) {
        expect(
          await f.read("statements/income-statement", { account, time }),
        ).not.toHaveProperty("warnings");
      }
    }
  });

  it("says nothing without an account, and reads no more of the ledger for an answer with an amount", async () => {
    f.reports.getLedgerAccounts.mockClear();
    expect(
      await f.read("interval-totals", { time: "2026-09" }),
    ).not.toHaveProperty("warnings");
    const answer = await f.read("interval-totals", {
      ...AUGUST,
      accountName: GROCERIES,
    });
    expect(answer.intervals[0].total).toBe(180.85);
    await f.accountReport({ ...AUGUST, accountName: GROCERIES });
    expect(f.reports.getLedgerAccounts).not.toHaveBeenCalled();
  });
});

it("knows the roots by the names that the ledger gives them", async () => {
  const f = await fixture({
    opens: ["Aktiva:Bank"],
    postings: [],
    budgets: [],
    roots: ["Aktiva", "Passiva", "Kapital", "Einnahmen", "Ausgaben"],
  });
  try {
    for (const query of [
      { accountName: "Ausgaben" },
      { account: "ausgaben" },
    ] as Record<string, string>[])
      expect(await f.read("interval-totals", query)).not.toHaveProperty(
        "warnings",
      );
    expect(
      (await f.read("interval-totals", { accountName: "Expenses" })).warnings,
    ).toEqual([line("Expenses")]);
  } finally {
    await f.close();
  }
});
