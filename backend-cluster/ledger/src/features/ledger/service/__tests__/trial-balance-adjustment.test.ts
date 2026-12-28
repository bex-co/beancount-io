import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import type {
  SerializableTreeNodePublic,
  TrialBalanceDataPublic,
} from "@/foundation/ledger-api-types";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerFinanceService } from "../ledger-finance-service";

/**
 * w1/291: valued at market, the hosted trial balance's five trees did not net
 * (Assets 1,109.00 USD against Equity -1,000.00 USD), and with a time filter
 * the clamp's conversion booking split equity another way (-1,009.00). It now
 * carries `bea`'s `valuation_adjustment` line and folds that booking into it,
 * so every valued form nets and splits equity alike with and without `time`.
 * The fixture is w1/287's repro, scripted (WASM-free).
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
const params = { ledgerId: "synthetic/trial", userId: "synthetic-user" };
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };

const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2024-01-01",
  account,
  currencies: [],
});
const txn = (date: string, postings: Posting[], flag = "*"): DirectiveJson => ({
  type: "transaction",
  date,
  flag,
  narration: "synthetic",
  tags: [],
  links: [],
  postings,
});
const units = (account: string, number: string, currency: string): Posting => ({
  account,
  units: { number, currency },
});
const price = (currency: string, number: string): DirectiveJson => ({
  type: "price",
  date: "2024-01-31",
  currency,
  amount: { number, currency: "USD" },
});

/** w1/287's repro: a lot bought at 100, quoted at 120; EUR bought at 1.10, quoted at 1.20. */
const HOLDINGS: DirectiveJson[] = [
  ...[
    "Assets:Wallet",
    "Assets:Euro",
    "Assets:Broker",
    "Equity:Opening-Balances",
  ].map(open),
  txn("2024-01-02", [
    units("Assets:Wallet", "1000.00", "USD"),
    units("Equity:Opening-Balances", "-1000.00", "USD"),
  ]),
  txn("2024-01-10", [
    {
      ...units("Assets:Broker", "5", "AAPL"),
      cost: { number: { kind: "per_unit", value: "100.00" }, currency: "USD" },
    },
    units("Assets:Wallet", "-500.00", "USD"),
  ]),
  txn("2024-01-20", [
    {
      ...units("Assets:Euro", "90.00", "EUR"),
      price: { number: "1.10", currency: "USD" },
    },
    units("Assets:Wallet", "-99.00", "USD"),
  ]),
  price("AAPL", "120.00"),
  price("EUR", "1.20"),
];

/** A ledger with no holdings and no priced exchange: a working control. */
const PLAIN: DirectiveJson[] = [
  ...["Assets:Bank", "Equity:Opening-Balances", "Expenses:Food"].map(open),
  txn("2024-01-02", [
    units("Assets:Bank", "1000.00", "USD"),
    units("Equity:Opening-Balances", "-1000.00", "USD"),
  ]),
  txn("2024-01-05", [
    units("Expenses:Food", "12.00", "USD"),
    units("Assets:Bank", "-12.00", "USD"),
  ]),
];

function configure(directives: DirectiveJson[], errors: BeancountError[] = []) {
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": 'option "operating_currency" "USD"\n' },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    sourceFiles: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
  jest.mocked(parseLedgerFiles).mockResolvedValue({
    valid: errors.length === 0,
    errors,
    options: { operating_currencies: ["USD"], title: null },
    directives,
    directiveCount: directives.length,
  });
}

const finance = () => new LedgerFinanceService(factory as never, {} as never);

const ROOTS = [
  "assets_hierarchy_data",
  "liabilities_hierarchy_data",
  "equity_hierarchy_data",
  "income_hierarchy_data",
  "expenses_hierarchy_data",
] as const;

/** Per-currency sum of balance maps, exact, zeros dropped. */
function sum(...balances: Array<Record<string, string> | null>) {
  const total = new Map<string, BigNumber>();
  for (const balance of balances) {
    for (const [currency, value] of Object.entries(balance ?? {})) {
      total.set(
        currency,
        (total.get(currency) ?? new BigNumber(0)).plus(value),
      );
    }
  }
  return Object.fromEntries(
    [...total]
      .filter(([, value]) => !value.isZero())
      .map(([currency, value]) => [currency, value.toFixed()]),
  );
}

/** All root totals plus the adjustment and rounding lines. */
const net = (report: TrialBalanceDataPublic) =>
  sum(
    ...ROOTS.map((root) => report[root].balance_children),
    ...(report.other_hierarchy_data ?? []).map((root) => root.balance_children),
    report.valuation_adjustment,
    report.rounding_residual,
  );

function accounts(node: Tree): string[] {
  return [node.account, ...node.children.flatMap(accounts)];
}

function find(node: Tree, account: string): Tree | undefined {
  if (node.account === account) return node;
  for (const child of node.children) {
    const found = find(child, account);
    if (found) return found;
  }
  return undefined;
}

const FORMS = [
  { form: "market", conversion: undefined, time: undefined },
  { form: "market, time", conversion: undefined, time: "2024-01" },
  { form: "at cost", conversion: "at_cost", time: undefined },
  { form: "at cost, time", conversion: "at_cost", time: "2024-01" },
];

describe("accounts outside the entry file's roots (w5/1495)", () => {
  const bank = "Vermögen:Bank:Girokonto";
  const sharedPrefix = "AssetsReserve:Cash";
  const unposted = "Vermögen:Unused";

  beforeEach(() => {
    configure([
      ...PLAIN,
      ...[bank, sharedPrefix, unposted, "Income:Salary"].map(open),
      txn("2024-01-10", [
        units(bank, "3000.00", "USD"),
        units(sharedPrefix, "20.00", "USD"),
        units("Income:Salary", "-3020.00", "USD"),
      ]),
    ]);
  });

  it.each(FORMS)(
    "keeps those balances in their own root trees at $form",
    async ({ conversion, time }) => {
      const report = await finance().getTrialBalance({
        ...params,
        conversion,
        time,
      });
      expect(report).toMatchObject({
        other_hierarchy_data: [
          {
            account: "AssetsReserve",
            balance_children: { USD: "20.00" },
            children: [{ account: sharedPrefix }],
          },
          {
            account: "Vermögen",
            balance_children: { USD: "3000.00" },
            children: expect.arrayContaining([
              expect.objectContaining({
                account: "Vermögen:Bank",
                balance_children: { USD: "3000.00" },
                children: [expect.objectContaining({ account: bank })],
              }),
            ]),
          },
        ],
        valuation_adjustment: {},
        rounding_residual: {},
      });
      expect(net(report)).toEqual({});
    },
  );

  it("identifies the posted paths omitted by each statement without including open-only accounts", async () => {
    const service = finance();
    const [balance, income] = await Promise.all([
      service.getBalanceSheet(params),
      service.getIncomeStatement(params),
    ]);
    expect(balance).toMatchObject({ unrooted_accounts: [sharedPrefix, bank] });
    expect(income).toMatchObject({ unrooted_accounts: [sharedPrefix, bank] });
    expect(balance.assets_hierarchy_data.balance_children).toEqual({
      USD: "988.00",
    });
    expect(income.income_hierarchy_data.balance_children).toEqual({
      USD: "-3020.00",
    });
  });

  it("leaves the fields absent when the applied filter keeps only the entry file's roots", async () => {
    const service = finance();
    const filtered = { ...params, account: "Assets:Bank" };
    expect(await service.getTrialBalance(filtered)).not.toHaveProperty(
      "other_hierarchy_data",
    );
    expect(await service.getBalanceSheet(filtered)).not.toHaveProperty(
      "unrooted_accounts",
    );
    expect(await service.getIncomeStatement(filtered)).not.toHaveProperty(
      "unrooted_accounts",
    );
  });
});

const LINE: Record<string, Record<string, string>> = {
  market: { USD: "-109.0000" },
  "at cost": { EUR: "-90.00", USD: "99.00" },
};

describe("a valued trial balance of holdings and a priced exchange (w1/291)", () => {
  beforeEach(() => configure(HOLDINGS));

  it.each(FORMS)(
    "nets through the adjustment line, which takes the clamp's conversion ($form)",
    async ({ form, conversion, time }) => {
      const report = await finance().getTrialBalance({
        ...params,
        conversion,
        time,
      });

      expect(report.valuation_adjustment).toEqual(
        LINE[form.replace(", time", "")],
      );
      expect(report.rounding_residual).toEqual({});
      expect(net(report)).toEqual({});
      expect(report.equity_hierarchy_data.balance_children).toEqual({
        USD: "-1000.00",
      });
      expect(accounts(report.equity_hierarchy_data)).not.toContain(
        "Equity:Conversions:Current",
      );
    },
  );

  it.each([undefined, "at_cost", "at_value"])(
    "splits equity the same with and without a time filter (%s)",
    async (conversion) => {
      const plain = await finance().getTrialBalance({ ...params, conversion });
      const ranged = await finance().getTrialBalance({
        ...params,
        conversion,
        time: "2024-01",
      });

      expect(ranged.equity_hierarchy_data).toEqual(plain.equity_hierarchy_data);
      expect(ranged.valuation_adjustment).toEqual(plain.valuation_adjustment);
      expect(net(ranged)).toEqual({});
    },
  );

  it.each(FORMS)(
    "is what the balance sheet's equity holds beyond booked equity and earnings ($form)",
    async ({ conversion, time }) => {
      const trial = await finance().getTrialBalance({
        ...params,
        conversion,
        time,
      });
      const sheet = await finance().getBalanceSheet({
        ...params,
        conversion,
        time,
      });

      expect(sum(sheet.equity_hierarchy_data.balance_children)).toEqual(
        sum(
          trial.equity_hierarchy_data.balance_children,
          trial.income_hierarchy_data.balance_children,
          trial.expenses_hierarchy_data.balance_children,
          trial.valuation_adjustment,
          trial.rounding_residual,
        ),
      );
    },
  );

  it.each(["units", "units_by_cost"])(
    "derives no line under %s and keeps the conversions row",
    async (conversion) => {
      const report = await finance().getTrialBalance({
        ...params,
        conversion,
        time: "2024-01",
      });

      expect(report.valuation_adjustment).toBeNull();
      expect(report.rounding_residual).toBeNull();
      expect(accounts(report.equity_hierarchy_data)).toContain(
        "Equity:Conversions:Current",
      );
    },
  );

  it("withholds the line while the ledger has an error", async () => {
    configure(HOLDINGS, [
      {
        message: "Transaction does not balance",
        severity: "error",
      } as BeancountError,
    ]);

    const report = await finance().getTrialBalance(params);

    expect(report.valuation_adjustment).toBeNull();
    expect(report.rounding_residual).toBeNull();
  });

  it("keeps the line when the ledger has only warnings", async () => {
    configure(HOLDINGS, [
      {
        message: "Single-posting entry",
        severity: "warning",
      } as BeancountError,
    ]);

    const report = await finance().getTrialBalance(params);

    expect(report.valuation_adjustment).toEqual({ USD: "-109.0000" });
  });
});

describe("the adjustment line elsewhere (w1/291)", () => {
  it("is empty for books that already net", async () => {
    configure(PLAIN);

    for (const time of [undefined, "2024-01"]) {
      const report = await finance().getTrialBalance({ ...params, time });
      expect(report.valuation_adjustment).toEqual({});
      expect(report.rounding_residual).toEqual({});
      expect(net(report)).toEqual({});
    }
  });

  it("is withheld while a root holds a commodity the currency cannot value", async () => {
    configure([
      ...HOLDINGS,
      open("Assets:Points"),
      txn("2024-01-25", [
        units("Assets:Points", "50", "PTS"),
        units("Equity:Opening-Balances", "-50", "PTS"),
      ]),
    ]);

    const report = await finance().getTrialBalance(params);

    expect(report.assets_hierarchy_data.balance_children).toHaveProperty("PTS");
    expect(report.valuation_adjustment).toBeNull();
    expect(report.rounding_residual).toBeNull();
  });

  it("leaves a conversion the ledger wrote itself in equity", async () => {
    configure([
      ...HOLDINGS,
      open("Equity:Conversions:Current"),
      txn(
        "2024-01-25",
        [
          units("Assets:Wallet", "1.00", "USD"),
          units("Equity:Conversions:Current", "-1.00", "USD"),
        ],
        "C",
      ),
    ]);

    for (const time of [undefined, "2024-01"]) {
      const report = await finance().getTrialBalance({ ...params, time });
      expect(
        find(report.equity_hierarchy_data, "Equity:Conversions:Current")
          ?.balance_children,
      ).toEqual({ USD: "-1.00" });
      expect(net(report)).toEqual({});
    }
  });
});

/**
 * w1/305: on a USD-only ledger with no prices, two 3.333 USD legs against
 * -6.67 USD leave 0.004 USD inside Beancount's tolerance. The hosted trial
 * balance reported it as a valuation/translation adjustment; it is now its
 * own `rounding_residual` line, as `bea`'s is (w1/304), and valuation holds
 * only what valuing moves.
 */
const SPLIT = (date: string, currency: string, account: string) =>
  txn(date, [
    units("Expenses:Food", "3.333", currency),
    units("Expenses:Rent", "3.333", currency),
    units(account, "-6.67", currency),
  ]);

/** w1/304's repro, scripted. */
const ROUNDING: DirectiveJson[] = [
  ...["Assets:Cash", "Expenses:Food", "Expenses:Rent", "Equity:Opening"].map(
    open,
  ),
  txn("2024-01-01", [
    units("Assets:Cash", "100.00", "USD"),
    units("Equity:Opening", "-100.00", "USD"),
  ]),
  SPLIT("2024-01-02", "USD", "Assets:Cash"),
];

describe("the rounding the ledger's tolerance accepted (w1/305)", () => {
  it.each([
    { conversion: undefined, time: undefined },
    { conversion: undefined, time: "2024-01" },
    { conversion: "USD", time: undefined },
    { conversion: "at_cost", time: undefined },
    { conversion: "at_value", time: "2024-01" },
  ])(
    "is a rounding residual beside a zero valuation adjustment ($conversion, $time)",
    async ({ conversion, time }) => {
      configure(ROUNDING);

      const report = await finance().getTrialBalance({
        ...params,
        conversion,
        time,
      });

      expect(report.rounding_residual).toEqual({ USD: "0.004" });
      expect(report.valuation_adjustment).toEqual({});
      expect(net(report)).toEqual({});
    },
  );

  it.each(["units", "units_by_cost"])(
    "derives neither line under %s",
    async (conversion) => {
      configure(ROUNDING);

      const report = await finance().getTrialBalance({ ...params, conversion });

      expect(report.valuation_adjustment).toBeNull();
      expect(report.rounding_residual).toBeNull();
    },
  );

  it("keeps every digit the ledger wrote", async () => {
    configure([
      ...ROUNDING.slice(0, -1),
      txn("2024-01-02", [
        units("Expenses:Food", "3.333333333333333333333333333", "USD"),
        units("Expenses:Rent", "3.333333333333333333333333333", "USD"),
        units("Assets:Cash", "-6.67", "USD"),
      ]),
    ]);

    const report = await finance().getTrialBalance(params);

    expect(report.rounding_residual).toEqual({
      USD: "0.003333333333333333333333334",
    });
    expect(report.valuation_adjustment).toEqual({});
  });

  it.each(FORMS)(
    "leaves holdings and a priced exchange their adjustment ($form)",
    async ({ form, conversion, time }) => {
      configure([...HOLDINGS, SPLIT("2024-01-25", "USD", "Assets:Wallet")]);

      const report = await finance().getTrialBalance({
        ...params,
        conversion,
        time,
      });

      // The same amounts; subtracting the rounding may widen the scale, as
      // Python's `Decimal` does in `bea`.
      expect(sum(report.valuation_adjustment)).toEqual(
        sum(LINE[form.replace(", time", "")]),
      );
      expect(report.rounding_residual).toEqual({ USD: "0.004" });
      expect(net(report)).toEqual({});
    },
  );

  it("values foreign rounding at the as-of price, as the roots are", async () => {
    // Split on the day EUR is quoted, so its expenses, valued on their own
    // date (w1/m49), read the as-of price too.
    configure([...HOLDINGS, SPLIT("2024-01-31", "EUR", "Assets:Euro")]);

    const market = await finance().getTrialBalance(params);
    const cost = await finance().getTrialBalance({
      ...params,
      conversion: "at_cost",
    });

    expect(market.rounding_residual).toEqual({ USD: "0.00480" });
    expect(new BigNumber(market.valuation_adjustment?.USD ?? "")).toEqual(
      new BigNumber("-109"),
    );
    expect(net(market)).toEqual({});
    expect(cost.rounding_residual).toEqual({ EUR: "0.004" });
    expect(sum(cost.valuation_adjustment)).toEqual({ EUR: "-90", USD: "99" });
    expect(net(cost)).toEqual({});
  });

  it("counts earlier rounding in a period, which its opening legs carry (w31-routine/647)", async () => {
    configure([...ROUNDING, SPLIT("2024-02-05", "USD", "Assets:Cash")]);

    const whole = await finance().getTrialBalance(params);
    const february = await finance().getTrialBalance({
      ...params,
      time: "2024-02",
    });

    // `bea`'s figures: no plug on Opening-Balances nets January's 0.004.
    expect(whole.rounding_residual).toEqual({ USD: "0.008" });
    expect(february.rounding_residual).toEqual({ USD: "0.008" });
    expect(
      find(february.equity_hierarchy_data, "Equity:Opening-Balances"),
    ).toBeUndefined();
    expect(february.valuation_adjustment).toEqual({});
    expect(net(february)).toEqual({});
  });

  it("withholds both lines while the ledger has an error", async () => {
    configure(ROUNDING, [
      {
        message: "Transaction does not balance",
        severity: "error",
      } as BeancountError,
    ]);

    const report = await finance().getTrialBalance(params);

    expect(report.valuation_adjustment).toBeNull();
    expect(report.rounding_residual).toBeNull();
  });
});

/**
 * w31-routine/647: a period opens with one summary per account, its own leg
 * and a plug on `Equity:Opening-Balances` at the leg's cost. Foreign cash and
 * `@`-bought shares have no cost, so they plugged in their own units:
 * valued at February's rate, Opening-Balances read -1,010.00 USD where the
 * ledger holds -1,000.00, and the month's translation never reached the
 * adjustment, which read `{}`. The plugs now fold into the adjustment, as
 * `bea report trial-balance` folds them (w1/296, w1/298); the expected
 * figures are `bea`'s on the same text. w1/296's ledgers, scripted.
 */
const quote = (
  date: string,
  currency: string,
  number: string,
): DirectiveJson => ({
  ...price(currency, number),
  date,
});
const opening: DirectiveJson[] = [
  ...[
    "Assets:Wallet",
    "Assets:Euro",
    "Assets:Broker",
    "Equity:Opening-Balances",
  ].map(open),
  txn("2026-01-02", [
    units("Assets:Wallet", "1000.00", "USD"),
    units("Equity:Opening-Balances", "-1000.00", "USD"),
  ]),
];
/** January buys `bought` for `paid` USD; February quotes it higher. */
const held = (
  bought: Posting,
  paid: string,
  [january, february]: [string, string],
): DirectiveJson[] => {
  const currency = bought.units?.currency ?? "";
  return [
    ...opening,
    txn("2026-01-10", [bought, units("Assets:Wallet", `-${paid}`, "USD")]),
    quote("2026-01-10", currency, january),
    quote("2026-02-15", currency, february),
  ];
};
const EURO = units("Assets:Euro", "100.00", "EUR");
const AAPL = units("Assets:Broker", "2", "AAPL");
const usd = (number: string) => ({ number, currency: "USD" });
const PERIOD_HOLDINGS = {
  "foreign cash": held({ ...EURO, price: usd("1.10") }, "110.00", [
    "1.10",
    "1.20",
  ]),
  "@-bought shares": held({ ...AAPL, price: usd("50.00") }, "100.00", [
    "50.00",
    "60.00",
  ]),
  "shares at cost": held(
    {
      ...AAPL,
      cost: { number: { kind: "per_unit", value: "50.00" }, currency: "USD" },
    },
    "100.00",
    ["50.00", "60.00"],
  ),
};
const PERIOD_LINE: Record<string, Record<string, Record<string, string>>> = {
  "foreign cash": {
    market: { USD: "-10.0000" },
    "at cost": { USD: "110.00", EUR: "-100.00" },
  },
  "@-bought shares": {
    market: { USD: "-20.00" },
    "at cost": { USD: "100.00", AAPL: "-2" },
  },
  "shares at cost": { market: { USD: "-20.00" }, "at cost": {} },
};
/** January's trip: yen bought and spent in full, quoted on the day. */
const TRIP: DirectiveJson[] = [
  open("Assets:Yen"),
  open("Expenses:Travel"),
  txn("2026-01-12", [
    { ...units("Assets:Yen", "10000", "JPY"), price: usd("0.0070") },
    units("Assets:Wallet", "-70.00", "USD"),
  ]),
  quote("2026-01-12", "JPY", "0.0070"),
  txn("2026-01-14", [
    units("Expenses:Travel", "10000", "JPY"),
    units("Assets:Yen", "-10000", "JPY"),
  ]),
];
/** Interleave `extra` into `base` by date, as the engine sorts them. */
const merged = (base: DirectiveJson[], extra: DirectiveJson[]) =>
  [...base, ...extra]
    .map((directive, index) => ({ directive, index }))
    .sort(
      (left, right) =>
        left.directive.date.localeCompare(right.directive.date) ||
        left.index - right.index,
    )
    .map(({ directive }) => directive);
const opened = (report: TrialBalanceDataPublic) =>
  find(report.equity_hierarchy_data, "Equity:Opening-Balances")?.balance;
const previous = (report: TrialBalanceDataPublic) =>
  find(report.equity_hierarchy_data, "Equity:Earnings:Previous")?.balance;

describe("a period opens at the ledger's own equity (w31-routine/647)", () => {
  const VALUED = [
    { form: "market", conversion: undefined },
    { form: "market", conversion: "USD" },
    { form: "at cost", conversion: "at_cost" },
  ];
  const CASES = Object.keys(PERIOD_HOLDINGS).flatMap((holding) =>
    VALUED.map((valued) => ({ holding, ...valued })),
  );

  it.each(CASES)(
    "splits equity as the whole ledger does: $holding, $form ($conversion)",
    async ({ holding, form, conversion }) => {
      configure(PERIOD_HOLDINGS[holding as keyof typeof PERIOD_HOLDINGS]);

      const plain = await finance().getTrialBalance({ ...params, conversion });
      const ranged = await finance().getTrialBalance({
        ...params,
        conversion,
        time: "2026-02",
      });

      expect(opened(ranged)).toEqual({ USD: "-1000.00" });
      expect(ranged.equity_hierarchy_data).toEqual(plain.equity_hierarchy_data);
      expect(ranged.valuation_adjustment).toEqual(PERIOD_LINE[holding][form]);
      expect(ranged.valuation_adjustment).toEqual(plain.valuation_adjustment);
      expect(ranged.rounding_residual).toEqual({});
      expect(net(ranged)).toEqual({});
    },
  );

  it.each([
    { holding: "foreign cash", line: { USD: "-10.0000" } },
    { holding: "@-bought shares", line: { USD: "-20.0000" } },
  ])(
    "keeps the split after a spent trip in a priced currency: $holding (w1/298)",
    async ({ holding, line }) => {
      configure(
        merged(PERIOD_HOLDINGS[holding as keyof typeof PERIOD_HOLDINGS], TRIP),
      );

      const plain = await finance().getTrialBalance(params);
      const ranged = await finance().getTrialBalance({
        ...params,
        time: "2026-02",
      });

      expect(opened(ranged)).toEqual({ USD: "-1000.00" });
      expect(previous(ranged)).toEqual({ USD: "70.0000" });
      expect(ranged.valuation_adjustment).toEqual(line);
      expect(plain.valuation_adjustment).toEqual(line);
      expect(net(ranged)).toEqual({});
    },
  );

  it("keeps the plugs at cost, where the spent yen cannot be valued", async () => {
    configure(merged(PERIOD_HOLDINGS["foreign cash"], TRIP));

    const ranged = await finance().getTrialBalance({
      ...params,
      conversion: "at_cost",
      time: "2026-02",
    });

    expect(previous(ranged)).toEqual({ JPY: "10000" });
    expect(opened(ranged)).toEqual({
      EUR: "-100.00",
      USD: "-820.00",
      JPY: "-10000",
    });
    expect(ranged.valuation_adjustment).toEqual({});
    expect(net(ranged)).toEqual({});
  });

  it("keeps the plugs when only they net earlier earnings in an unpriced currency (w5/790)", async () => {
    // Euros bought with `@` and spent in full on a January dinner; nothing
    // ever quotes EUR, so the period's trees can value it only as a pair.
    configure([
      ...[
        "Assets:Bank",
        "Assets:Wallet",
        "Expenses:Food",
        "Equity:Opening-Balances",
      ].map(open),
      txn("2026-01-01", [
        units("Assets:Bank", "1000.00", "USD"),
        units("Equity:Opening-Balances", "-1000.00", "USD"),
      ]),
      txn("2026-01-10", [
        { ...units("Assets:Wallet", "100.00", "EUR"), price: usd("1.10") },
        units("Assets:Bank", "-110.0000", "USD"),
      ]),
      txn("2026-01-12", [
        { ...units("Expenses:Food", "100.00", "EUR"), price: usd("1.10") },
        { ...units("Assets:Wallet", "-100.00", "EUR"), price: usd("1.10") },
      ]),
      txn("2026-02-10", [
        units("Expenses:Food", "5.00", "USD"),
        units("Assets:Bank", "-5.00", "USD"),
      ]),
    ]);

    const ranged = await finance().getTrialBalance({
      ...params,
      time: "2026-02",
    });

    expect(previous(ranged)).toEqual({ EUR: "100.00" });
    expect(opened(ranged)).toEqual({ USD: "-890.0000", EUR: "-100.00" });
    expect(ranged.valuation_adjustment).toEqual({});
    expect(net(ranged)).toEqual({});
  });

  it("leaves the plugs of an opening summary the ledger wrote itself", async () => {
    configure([
      ...PERIOD_HOLDINGS["foreign cash"],
      txn(
        "2026-02-01",
        [
          units("Assets:Wallet", "5.00", "USD"),
          units("Equity:Opening-Balances", "-5.00", "USD"),
        ],
        "S",
      ),
    ]);

    const ranged = await finance().getTrialBalance({
      ...params,
      time: "2026-02",
    });

    expect(opened(ranged)).toEqual({ USD: "-1005.00" });
    expect(ranged.valuation_adjustment).toEqual({ USD: "-10.0000" });
    expect(net(ranged)).toEqual({});
  });

  it("keeps the clamp's trees under units", async () => {
    configure(PERIOD_HOLDINGS["foreign cash"]);

    const ranged = await finance().getTrialBalance({
      ...params,
      conversion: "units",
      time: "2026-02",
    });

    expect(opened(ranged)).toEqual({ EUR: "-100.00", USD: "-890.00" });
    expect(ranged.valuation_adjustment).toBeNull();
  });
});
