import type { DirectiveJson } from "@rustledger/wasm";
import type { SerializableTreeNodePublic } from "@/foundation/ledger-api-types";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerFinanceService } from "../ledger-finance-service";

/**
 * w21/710: Fava's `Tree.cap` gives the balance sheet a Conversions line (the
 * negated residual at cost) and an Unrealized line (gains at value). Without a
 * time filter the service had neither, so a multi-currency ledger's assets,
 * liabilities and equity did not net to zero, and at value no path showed the
 * gain. The parse is scripted (WASM-free).
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

type Tree = SerializableTreeNodePublic;
type Posting = Extract<DirectiveJson, { type: "transaction" }>["postings"][0];
const params = { ledgerId: "synthetic/company", userId: "synthetic-user" };
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };

const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2024-01-01",
  account,
  currencies: [],
});
const txn = (date: string, postings: Posting[]): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "QA",
  tags: [],
  links: [],
  postings,
});
const units = (account: string, number: string, currency: string): Posting => ({
  account,
  units: { number, currency },
});

function configure(directives: DirectiveJson[], source = "") {
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": `option "operating_currency" "USD"\n${source}` },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    sourceFiles: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
  jest.mocked(parseLedgerFiles).mockResolvedValue({
    valid: true,
    errors: [],
    options: { operating_currencies: ["USD"], title: null },
    directives,
    directiveCount: directives.length,
  });
}

function find(node: Tree, account: string): Tree | undefined {
  if (node.account === account) return node;
  for (const child of node.children) {
    const found = find(child, account);
    if (found) return found;
  }
  return undefined;
}

/** Assets + liabilities + equity, per currency, without zeros. */
function net(
  report: Awaited<ReturnType<LedgerFinanceService["getBalanceSheet"]>>,
) {
  const sum: Record<string, number> = {};
  for (const tree of [
    report.assets_hierarchy_data,
    report.liabilities_hierarchy_data,
    report.equity_hierarchy_data,
  ]) {
    for (const [currency, value] of Object.entries(tree.balance_children)) {
      sum[currency] = Number(((sum[currency] ?? 0) + Number(value)).toFixed(8));
    }
  }
  return Object.fromEntries(Object.entries(sum).filter(([, v]) => v !== 0));
}

const finance = () => new LedgerFinanceService(factory as never, {} as never);

/** Fava's legacy `unrealized` option, as `custom "fava-option"` writes it. */
const favaUnrealized = (value: string): DirectiveJson => ({
  type: "custom",
  date: "2024-03-01",
  custom_type: "fava-option",
  values: [
    { type: "string", value: "unrealized" },
    { type: "string", value },
  ],
});

describe("the balance sheet of a ledger that exchanged currencies", () => {
  beforeEach(() =>
    configure([
      ...["Assets:Usd", "Assets:Eur", "Expenses:Travel", "Equity:Open"].map(
        open,
      ),
      txn("2024-01-02", [
        units("Assets:Usd", "1000", "USD"),
        units("Equity:Open", "-1000", "USD"),
      ]),
      txn("2024-01-03", [
        {
          ...units("Assets:Eur", "100", "EUR"),
          price: { number: "1.1", currency: "USD" },
        },
        units("Assets:Usd", "-110", "USD"),
      ]),
      txn("2024-01-04", [
        units("Expenses:Travel", "50", "EUR"),
        units("Assets:Eur", "-50", "EUR"),
      ]),
    ]),
  );

  it.each([undefined, "2024"])(
    "nets to zero per currency and lists Conversions (time %s)",
    async (time) => {
      const report = await finance().getBalanceSheet({
        ...params,
        time,
        conversion: "at_cost",
      });
      expect(net(report)).toEqual({});
      expect(
        find(report.equity_hierarchy_data, "Equity:Conversions:Current")
          ?.balance_children,
      ).toEqual({ EUR: "-100", USD: "110" });
    },
  );
});

describe("the balance sheet of a lot worth more than it cost", () => {
  const lot = (equity = "Equity"): DirectiveJson[] => [
    ...["Assets:Cash", "Assets:Broker", `${equity}:Open`].map(open),
    txn("2024-01-02", [
      units("Assets:Cash", "1500", "USD"),
      units(`${equity}:Open`, "-1500", "USD"),
    ]),
    txn("2024-01-03", [
      {
        ...units("Assets:Broker", "10", "VTI"),
        cost: { number: { kind: "per_unit", value: "150" }, currency: "USD" },
      },
      units("Assets:Cash", "-1500", "USD"),
    ]),
    {
      type: "price",
      date: "2024-02-01",
      currency: "VTI",
      amount: { number: "300", currency: "USD" },
    },
  ];

  const laterDirectives: DirectiveJson[] = [
    {
      type: "custom",
      date: "2036-10-30",
      custom_type: "budget",
      values: [{ type: "string", value: "monthly" }],
    },
    {
      type: "balance",
      date: "2036-10-30",
      account: "Assets:Cash",
      amount: { number: "0", currency: "USD" },
    },
  ];

  it.each(laterDirectives)(
    "ends every Daily series at the last price with a later $type directive",
    async (later) => {
      configure([...lot(), later]);
      const report = await finance().getBalanceSheet({
        ...params,
        interval: "day",
        conversion: "at_value",
      });
      const dates = report.net_worth_data.map(({ date }) => date);
      expect(dates).toHaveLength(31);
      expect(dates[0]).toBe("2024-01-02");
      expect(dates.at(-1)).toBe("2024-02-01");
      for (const series of [
        report.assets_data,
        report.liabilities_data,
        report.equity_data,
      ]) {
        expect(series.map(({ date }) => date)).toEqual(dates);
      }
      expect(report.equity_data.at(-1)?.balance).toEqual({ USD: "-3000" });
      expect(report.equity_data.at(-1)?.balance).toEqual(
        report.equity_hierarchy_data.balance_children,
      );
    },
  );

  it("still uses the explicit Time filter's endpoint", async () => {
    const query = {
      ...params,
      time: "2024-01",
      interval: "day",
      conversion: "at_value",
    };
    configure(lot());
    const expected = await finance().getBalanceSheet(query);
    expect(expected.equity_data.at(-1)?.date).toBe("2024-01-31");

    configure([...lot(), ...laterDirectives]);
    expect(await finance().getBalanceSheet(query)).toEqual(expected);
  });

  it.each([undefined, "2024"])(
    "includes unrealized gains in the Earnings subtotal at value (time %s)",
    async (time) => {
      configure(lot());
      const report = await finance().getBalanceSheet({
        ...params,
        time,
        conversion: "at_value",
      });
      expect(report.assets_hierarchy_data.balance_children).toEqual({
        USD: "3000",
      });
      expect(
        find(report.equity_hierarchy_data, "Equity:Earnings:Unrealized")
          ?.balance_children,
      ).toEqual({ USD: "-1500" });
      expect(
        find(report.equity_hierarchy_data, "Equity:Earnings")?.balance_children,
      ).toEqual({ USD: "-1500" });
      expect(
        find(report.equity_hierarchy_data, "Equity:Unrealized"),
      ).toBeUndefined();
      expect(net(report)).toEqual({});
    },
  );

  it("uses the Beancount gains account under the configured equity root", async () => {
    configure(
      lot("Capital"),
      'option "name_equity" "Capital"\noption "account_unrealized_gains" "Gains:Unrealized"\n',
    );
    const report = await finance().getBalanceSheet({
      ...params,
      conversion: "at_value",
    });
    expect(
      find(report.equity_hierarchy_data, "Capital:Gains:Unrealized")
        ?.balance_children,
    ).toEqual({ USD: "-1500" });
    expect(net(report)).toEqual({});
  });

  it.each([
    ["", "Equity:Unrealized", "preserves the explicit legacy Fava account"],
    [
      'option "account_unrealized_gains" "lowercase"\n',
      "Equity:Unrealized",
      "ignores an invalid Beancount account",
    ],
    [
      'option "account_unrealized_gains" "Earnings:Unrealized"\n',
      "Equity:Earnings:Unrealized",
      "prefers the explicit Beancount account over the legacy Fava account",
    ],
  ])("with Beancount source %j uses %s and %s", async (source, expected) => {
    configure([...lot(), favaUnrealized("Unrealized")], source);
    const report = await finance().getBalanceSheet({
      ...params,
      conversion: "at_value",
    });
    expect(
      find(report.equity_hierarchy_data, expected)?.balance_children,
    ).toEqual({ USD: "-1500" });
    expect(net(report)).toEqual({});
  });

  // The legacy option is free text; only a valid account name is an account.
  it.each([
    ["<b>", "Equity:Earnings:Unrealized"],
    ["lowercase", "Equity:Earnings:Unrealized"],
    ["Gains:Unrealized", "Equity:Gains:Unrealized"],
  ])("with the legacy Fava account %j uses %s", async (legacy, expected) => {
    configure([...lot(), favaUnrealized(legacy)]);
    const report = await finance().getBalanceSheet({
      ...params,
      conversion: "at_value",
    });
    expect(
      find(report.equity_hierarchy_data, expected)?.balance_children,
    ).toEqual({ USD: "-1500" });
    expect(JSON.stringify(report.equity_hierarchy_data)).not.toContain("<");
    expect(net(report)).toEqual({});
  });

  it("shows no gain at cost", async () => {
    configure(lot());
    const report = await finance().getBalanceSheet({
      ...params,
      conversion: "at_cost",
    });
    expect(net(report)).toEqual({});
    expect(
      Number(
        find(report.equity_hierarchy_data, "Equity:Earnings:Unrealized")
          ?.balance_children.USD ?? 0,
      ),
    ).toBe(0);
  });
});
