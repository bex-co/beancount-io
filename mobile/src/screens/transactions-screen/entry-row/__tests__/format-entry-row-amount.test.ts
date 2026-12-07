import {
  formatEntryRowAmount,
  selectEntryRowAmount,
} from "../format-entry-row-amount";
import { DirectiveType, JournalPosting, JournalTransaction } from "../../types";

type Leg = [account: string, number: string, currency?: string];

const MIXED = "Multiple postings";

const transaction = (legs: Leg[]): JournalTransaction => ({
  entry_hash: "row",
  date: "2026-03-31",
  directive_type: DirectiveType.TRANSACTION,
  flag: "*",
  payee: "Q1 2026 Revenue",
  narration: "",
  postings: legs.map(([account, number, currency = "USD"]) => ({
    account,
    units: { number, currency },
  })),
  tags: [],
  links: [],
});

/** The string a row renders for these postings, through the real selector. */
const rowAmount = (legs: Leg[]): string =>
  selectEntryRowAmount(transaction(legs), MIXED).amountStr;

describe("formatEntryRowAmount", () => {
  it("signs a negative entry", () => {
    expect(
      rowAmount([
        ["Assets:US:Cash-Equivalents", "-180000000.00"],
        ["Income:US:Hedging-Losses", "180000000.00"],
      ]),
    ).toBe("-$180,000,000.00");
  });

  it("keeps the plus sign on money in", () => {
    expect(
      rowAmount([
        ["Assets:US:Checking", "2550.60"],
        ["Income:US:Hoogle:Salary", "-2550.60"],
      ]),
    ).toBe("+$2,550.60");
  });

  it("signs an expense the way its transaction detail does", () => {
    expect(
      rowAmount([
        ["Expenses:Software", "102.00"],
        ["Liabilities:US:Amex", "-102.00"],
      ]),
    ).toBe("-$102.00");
  });

  it("leaves a transfer between cash accounts unsigned", () => {
    expect(
      rowAmount([
        ["Assets:US:Checking", "6931.48"],
        ["Liabilities:US:Chase:Slate", "-6931.48"],
      ]),
    ).toBe("$6,931.48");
  });

  it("leaves a zero unsigned and signs a commodity amount", () => {
    expect(formatEntryRowAmount("$0.00", 0)).toBe("$0.00");
    expect(formatEntryRowAmount("360.00 VACHR", -360)).toBe("-360.00 VACHR");
  });

  it("lets the rows under a merchant add up to its total", () => {
    // The seven Q1 2026 Revenue entries on the public example ledger; the
    // merchant header shows 109,896,000,000.00 for them.
    const cashLegs = [
      "-180000000.00",
      "411000000.00",
      "20028000000.00",
      "12384000000.00",
      "6971000000.00",
      "9883000000.00",
      "60399000000.00",
    ];
    const total = cashLegs
      .map((number) =>
        rowAmount([
          ["Assets:US:Cash-Equivalents", number],
          [
            "Income:US:Revenue",
            number.startsWith("-") ? number.slice(1) : `-${number}`,
          ],
        ]),
      )
      .map((text) => Number(text.replace(/[$,+]/g, "")))
      .reduce((sum, value) => sum + value, 0);

    expect(total).toBe(109896000000);
  });
});

describe("selectEntryRowAmount", () => {
  /** A real-estate trade: the property leg at cost, then the given legs. */
  const trade = (units: string, legs: Leg[]): JournalTransaction => {
    const txn = transaction(legs);
    const property: JournalPosting = {
      account: "Assets:RealEstate:Property",
      units: { number: units, currency: "PROP123MAIN" },
      cost: { number: "400000", currency: "USD", date: "2026-01-02" },
    };
    return { ...txn, postings: [property, ...txn.postings] };
  };

  it("shows a disposal's mixed settlement as a neutral summary", () => {
    expect(
      selectEntryRowAmount(
        trade("-1", [
          ["Assets:RealEstate:CapitalImprovements", "-6000"],
          ["Assets:RealEstate:AccumDepreciation", "19394"],
          ["Assets:Bank:Checking", "408900"],
          ["Income:RealEstate:DepreciationRecapture", "-19394"],
          ["Income:CapitalGains:LongTerm", "-2900"],
        ]),
        MIXED,
      ),
    ).toEqual({ amountStr: MIXED, isPositive: null });
  });

  it("shows a financed purchase as a neutral summary", () => {
    expect(
      selectEntryRowAmount(
        trade("1", [
          ["Assets:Bank:Checking", "-80000"],
          ["Liabilities:Mortgage", "-320000"],
        ]),
        MIXED,
      ),
    ).toEqual({ amountStr: MIXED, isPositive: null });
  });

  it("keeps the signed inflow for an ordinary deposit", () => {
    expect(
      selectEntryRowAmount(
        transaction([
          ["Assets:US:Checking", "2550.60"],
          ["Income:US:Hoogle:Salary", "-2550.60"],
        ]),
        MIXED,
      ),
    ).toEqual({ amountStr: "+$2,550.60", isPositive: true });
  });

  it("shows nothing for a transaction without postings", () => {
    expect(selectEntryRowAmount(transaction([]), MIXED)).toEqual({
      amountStr: "",
      isPositive: null,
    });
  });
});

// w21/970: a double printed digits the ledger never wrote for 17+ significant
// digits, and the row disagreed with the detail's posting list.
describe("a row's amount past what a double holds", () => {
  const holding = (number: string, currency = "SHIB"): string =>
    selectEntryRowAmount(
      transaction([
        ["Assets:QaWallet", number, currency],
        ["Income:QaAirdrop", `-${number}`, currency],
      ]),
      MIXED,
    ).amountStr;

  it("keeps the digits as written", () => {
    expect(holding("1234567890.12345678")).toBe("+1,234,567,890.12345678 SHIB");
    expect(holding("98765432109.87654321")).toBe(
      "+98,765,432,109.87654321 SHIB",
    );
    expect(holding("1000000000000.00000001")).toBe(
      "+1,000,000,000,000.00000001 SHIB",
    );
    expect(holding("9007199254740993", "ETH")).toBe(
      "+9,007,199,254,740,993 ETH",
    );
    expect(holding("1.234567890123456789", "ETH")).toBe(
      "+1.234567890123456789 ETH",
    );
  });

  it("adds two legs of a bucket exactly", () => {
    const text = selectEntryRowAmount(
      transaction([
        ["Assets:QaWallet", "1000000000000.00000001", "SHIB"],
        ["Assets:QaWallet", "2.00000002", "SHIB"],
        ["Income:QaAirdrop", "-1000000000002.00000003", "SHIB"],
      ]),
      MIXED,
    ).amountStr;
    expect(text).toBe("+1,000,000,000,002.00000003 SHIB");
  });

  it("leaves amounts of 15 digits or fewer as they were", () => {
    expect(holding("1234.56", "USD")).toBe("+$1,234.56");
    expect(holding("0.004", "ETH")).toBe("+0.004 ETH");
  });
});

// w21/971: a transaction the ledger could not interpolate has a leg with no
// number and no currency.
describe("a transaction with a leg the ledger could not interpolate", () => {
  const elided = (legs: Leg[]): string =>
    selectEntryRowAmount(
      transaction(legs.map(([a, n, c]) => [a, n, c ?? ""] as Leg)),
      MIXED,
    ).amountStr;

  it("is not read as a spend from the legs that remain", () => {
    expect(
      elided([
        ["Expenses:Food", "12.50", "USD"],
        ["Assets:Cash", "", ""],
      ]),
    ).toBe(MIXED);
    expect(
      elided([
        ["Expenses:Food", "", ""],
        ["Assets:Cash", "", ""],
      ]),
    ).toBe(MIXED);
  });
});

// w23-routine/245: when Transactions is filtered to an account, each row shows
// the signed change of the postings matching that filter, not the whole
// transaction summed across unrelated accounts or an unsigned transfer.
describe("selectEntryRowAmount with accountFilter", () => {
  const openingBalances = transaction([
    ["Assets:Bank:Checking", "3000.00"],
    ["Assets:Bank:Savings", "10000.00"],
    ["Assets:Cash", "200.00"],
    ["Equity:Opening-Balances", "-13200.00"],
  ]);

  const cardPayment = transaction([
    ["Assets:Bank:Checking", "-120.40"],
    ["Liabilities:CreditCard:Visa", "120.40"],
  ]);

  const transferToSavings = transaction([
    ["Assets:Bank:Checking", "-500.00"],
    ["Assets:Bank:Savings", "500.00"],
  ]);

  it("scopes multi-account opening balances to the filtered account", () => {
    expect(
      selectEntryRowAmount(
        openingBalances,
        MIXED,
        "USD",
        undefined,
        "Assets:Cash",
      ),
    ).toEqual({ amountStr: "+$200.00", isPositive: true });

    expect(
      selectEntryRowAmount(
        openingBalances,
        MIXED,
        "USD",
        undefined,
        "Assets:Bank:Checking",
      ),
    ).toEqual({ amountStr: "+$3,000.00", isPositive: true });

    // Unfiltered control keeps whole-transaction balance-sheet total.
    expect(selectEntryRowAmount(openingBalances, MIXED, "USD")).toEqual({
      amountStr: "+$13,200.00",
      isPositive: true,
    });
  });

  it("signs transfers and card payments from the filtered account's perspective", () => {
    expect(
      selectEntryRowAmount(
        cardPayment,
        MIXED,
        "USD",
        undefined,
        "Assets:Bank:Checking",
      ),
    ).toEqual({ amountStr: "-$120.40", isPositive: false });

    expect(
      selectEntryRowAmount(
        cardPayment,
        MIXED,
        "USD",
        undefined,
        "Liabilities:CreditCard:Visa",
      ),
    ).toEqual({ amountStr: "+$120.40", isPositive: true });

    expect(
      selectEntryRowAmount(
        transferToSavings,
        MIXED,
        "USD",
        undefined,
        "Assets:Bank:Checking",
      ),
    ).toEqual({ amountStr: "-$500.00", isPositive: false });

    expect(
      selectEntryRowAmount(
        transferToSavings,
        MIXED,
        "USD",
        undefined,
        "Assets:Bank:Savings",
      ),
    ).toEqual({ amountStr: "+$500.00", isPositive: true });

    // Unfiltered controls remain unsigned transfers.
    expect(selectEntryRowAmount(cardPayment, MIXED, "USD")).toEqual({
      amountStr: "$120.40",
      isPositive: false,
    });
    expect(selectEntryRowAmount(transferToSavings, MIXED, "USD")).toEqual({
      amountStr: "$500.00",
      isPositive: false,
    });
  });

  it("sums matching descendants for a subtree parent filter and nets internal moves to unsigned zero", () => {
    expect(
      selectEntryRowAmount(
        openingBalances,
        MIXED,
        "USD",
        undefined,
        "Assets:Bank",
      ),
    ).toEqual({ amountStr: "+$13,000.00", isPositive: true });

    expect(
      selectEntryRowAmount(
        transferToSavings,
        MIXED,
        "USD",
        undefined,
        "Assets:Bank",
      ),
    ).toEqual({ amountStr: "$0.00", isPositive: false });
  });

  it("sums split postings to the same account and isolates split-funded payments", () => {
    const splitPayment = transaction([
      ["Expenses:Travel:Hotel", "100.00"],
      ["Assets:Bank:Checking", "-60.00"],
      ["Assets:Bank:Checking", "-40.00"],
    ]);
    expect(
      selectEntryRowAmount(
        splitPayment,
        MIXED,
        "USD",
        undefined,
        "Assets:Bank:Checking",
      ),
    ).toEqual({ amountStr: "-$100.00", isPositive: false });

    const splitFunding = transaction([
      ["Expenses:Dining", "75.00"],
      ["Assets:Bank:Checking", "-50.00"],
      ["Assets:Cash", "-25.00"],
    ]);
    expect(
      selectEntryRowAmount(
        splitFunding,
        MIXED,
        "USD",
        undefined,
        "Assets:Cash",
      ),
    ).toEqual({ amountStr: "-$25.00", isPositive: false });
  });

  it("falls back to mixedLabel when matching postings span multiple currencies", () => {
    const multiCurrency = transaction([
      ["Assets:Wallet", "100.00", "USD"],
      ["Assets:Wallet", "50.00", "EUR"],
      ["Income:Client", "-100.00", "USD"],
      ["Income:Client", "-50.00", "EUR"],
    ]);
    expect(
      selectEntryRowAmount(
        multiCurrency,
        MIXED,
        "USD",
        undefined,
        "Assets:Wallet",
      ),
    ).toEqual({ amountStr: MIXED, isPositive: null });

    const stockBuy: JournalTransaction = {
      ...transaction([
        ["Assets:Brokerage:Cash", "-1200.00", "USD"],
        ["Assets:Brokerage:VTI", "10", "VTI"],
      ]),
      postings: [
        {
          account: "Assets:Brokerage:Cash",
          units: { number: "-1200.00", currency: "USD" },
        },
        {
          account: "Assets:Brokerage:VTI",
          units: { number: "10", currency: "VTI" },
          cost: { number: "120.00", currency: "USD", date: "2026-03-31" },
        },
      ],
    };
    expect(
      selectEntryRowAmount(
        stockBuy,
        MIXED,
        "USD",
        undefined,
        "Assets:Brokerage",
      ),
    ).toEqual({ amountStr: MIXED, isPositive: null });
    expect(
      selectEntryRowAmount(
        stockBuy,
        MIXED,
        "USD",
        undefined,
        "Assets:Brokerage:VTI",
      ),
    ).toEqual({ amountStr: "+10 VTI", isPositive: true });
    expect(
      selectEntryRowAmount(
        stockBuy,
        MIXED,
        "USD",
        undefined,
        "Assets:Brokerage:Cash",
      ),
    ).toEqual({ amountStr: "-$1,200.00", isPositive: false });
  });

  it("honors root anchoring, renamed roots, folded spelling and regex patterns", () => {
    const siblingCollision = transaction([
      ["Assets:Cash", "20.00"],
      ["Assets:CashApp", "80.00"],
      ["Liabilities:Assets:Cash", "10.00"],
      ["Income:Misc", "-110.00"],
    ]);
    expect(
      selectEntryRowAmount(
        siblingCollision,
        MIXED,
        "USD",
        undefined,
        "Assets:Cash",
      ),
    ).toEqual({ amountStr: "+$20.00", isPositive: true });

    const renamed = transaction([
      ["Activos:Efectivo", "200.00", "EUR"],
      ["Activos:Banco", "3000.00", "EUR"],
      ["Patrimonio:Apertura", "-3200.00", "EUR"],
    ]);
    const esRoots = {
      assets: "Activos",
      equity: "Patrimonio",
      expenses: "Gastos",
    };
    expect(
      selectEntryRowAmount(renamed, MIXED, "EUR", esRoots, "Activos:Efectivo"),
    ).toEqual({ amountStr: "+200.00 EUR", isPositive: true });

    // Renamed root path is anchored just like English roots.
    const nestedRenamed = transaction([
      ["Gastos:Comida", "15.00", "EUR"],
      ["Activos:Reembolsable:Gastos:Comida", "45.00", "EUR"],
      ["Activos:Banco", "-60.00", "EUR"],
    ]);
    expect(
      selectEntryRowAmount(
        nestedRenamed,
        MIXED,
        "EUR",
        esRoots,
        "Gastos:Comida",
      ),
    ).toEqual({ amountStr: "+15.00 EUR", isPositive: false });

    // Folded Turkish dotless ı matches ASCII i; regex filters work too.
    const folded = transaction([
      ["Expenses:Akaryakıt", "40.00", "TRY"],
      ["Assets:Bank", "-40.00", "TRY"],
    ]);
    expect(
      selectEntryRowAmount(folded, MIXED, "USD", undefined, "Akaryakit"),
    ).toEqual({ amountStr: "+40.00 TRY", isPositive: false });

    expect(
      selectEntryRowAmount(
        openingBalances,
        MIXED,
        "USD",
        undefined,
        "^Assets:(Cash|Bank:Checking)$",
      ),
    ).toEqual({ amountStr: "+$3,200.00", isPositive: true });

    expect(
      selectEntryRowAmount(
        openingBalances,
        MIXED,
        "USD",
        undefined,
        "\\AAssets:Cash\\Z",
      ),
    ).toEqual({ amountStr: "+$200.00", isPositive: true });

    // Bare component from a link matches whole component only.
    expect(
      selectEntryRowAmount(cardPayment, MIXED, "USD", undefined, "Checking"),
    ).toEqual({ amountStr: "-$120.40", isPositive: false });
  });

  it("keeps exact digits past double precision under an account filter", () => {
    const exactTx = transaction([
      ["Assets:QaWallet", "9007199254740993", "ETH"],
      ["Assets:QaWallet", "-9007199254740992", "ETH"],
      ["Income:QaAirdrop", "-1", "ETH"],
    ]);
    expect(
      selectEntryRowAmount(exactTx, MIXED, "USD", undefined, "Assets:QaWallet"),
    ).toEqual({ amountStr: "+1 ETH", isPositive: true });
  });

  // w23-routine/264: account-filtered amounts keep the ledger sign on the text
  // but color by net-worth direction (NET_WORTH_SIGN: +1 for Assets/Liabilities,
  // -1 for Income/Expenses/Equity), matching AccountDetailScreen (w0/033).
  it("colors Expenses, Income, Equity, Assets and Liabilities by NET_WORTH_SIGN", () => {
    const coffee = transaction([
      ["Expenses:Food:Coffee", "6.75"],
      ["Liabilities:CreditCard:Visa", "-6.75"],
    ]);
    expect(
      selectEntryRowAmount(
        coffee,
        MIXED,
        "USD",
        undefined,
        "Expenses:Food:Coffee",
      ),
    ).toEqual({ amountStr: "+$6.75", isPositive: false });
    expect(
      selectEntryRowAmount(coffee, MIXED, "USD", undefined, "Expenses:Food"),
    ).toEqual({ amountStr: "+$6.75", isPositive: false });
    expect(
      selectEntryRowAmount(
        coffee,
        MIXED,
        "USD",
        undefined,
        "Liabilities:CreditCard:Visa",
      ),
    ).toEqual({ amountStr: "-$6.75", isPositive: false });
    // Unfiltered control keeps whole-transaction spend sign and neutral tone.
    expect(selectEntryRowAmount(coffee, MIXED, "USD")).toEqual({
      amountStr: "-$6.75",
      isPositive: false,
    });

    const expenseRefund = transaction([
      ["Expenses:Food", "-10.00"],
      ["Assets:Bank:Checking", "10.00"],
    ]);
    expect(
      selectEntryRowAmount(
        expenseRefund,
        MIXED,
        "USD",
        undefined,
        "Expenses:Food",
      ),
    ).toEqual({ amountStr: "-$10.00", isPositive: true });

    const cancelledExpense = transaction([
      ["Expenses:Food", "10.00"],
      ["Expenses:Food", "-10.00"],
    ]);
    expect(
      selectEntryRowAmount(
        cancelledExpense,
        MIXED,
        "USD",
        undefined,
        "Expenses:Food",
      ),
    ).toEqual({ amountStr: "$0.00", isPositive: false });

    const salary = transaction([
      ["Assets:Bank:Checking", "4000.00"],
      ["Income:Salary", "-4000.00"],
    ]);
    expect(
      selectEntryRowAmount(salary, MIXED, "USD", undefined, "Income:Salary"),
    ).toEqual({ amountStr: "-$4,000.00", isPositive: true });

    const incomeLoss = transaction([
      ["Assets:Brokerage:Cash", "-250.00"],
      ["Income:CapitalGains", "250.00"],
    ]);
    expect(
      selectEntryRowAmount(
        incomeLoss,
        MIXED,
        "USD",
        undefined,
        "Income:CapitalGains",
      ),
    ).toEqual({ amountStr: "+$250.00", isPositive: false });

    expect(
      selectEntryRowAmount(
        openingBalances,
        MIXED,
        "USD",
        undefined,
        "Equity:Opening-Balances",
      ),
    ).toEqual({ amountStr: "-$13,200.00", isPositive: true });

    const equityDraw = transaction([
      ["Equity:Draw", "500.00"],
      ["Assets:Bank:Checking", "-500.00"],
    ]);
    expect(
      selectEntryRowAmount(equityDraw, MIXED, "USD", undefined, "Equity:Draw"),
    ).toEqual({ amountStr: "+$500.00", isPositive: false });
  });

  it("honors renamed roots when applying NET_WORTH_SIGN", () => {
    const esRoots = {
      assets: "Activos",
      liabilities: "Pasivos",
      equity: "Patrimonio",
      income: "Ingresos",
      expenses: "Gastos",
    };

    const spend = transaction([
      ["Gastos:Comida", "23.50", "EUR"],
      ["Pasivos:Tarjeta", "-23.50", "EUR"],
    ]);
    expect(
      selectEntryRowAmount(spend, MIXED, "EUR", esRoots, "Gastos:Comida"),
    ).toEqual({ amountStr: "+23.50 EUR", isPositive: false });
    expect(
      selectEntryRowAmount(spend, MIXED, "EUR", esRoots, "Pasivos:Tarjeta"),
    ).toEqual({ amountStr: "-23.50 EUR", isPositive: false });

    const refund = transaction([
      ["Gastos:Comida", "-10.00", "EUR"],
      ["Activos:Banco", "10.00", "EUR"],
    ]);
    expect(
      selectEntryRowAmount(refund, MIXED, "EUR", esRoots, "Gastos:Comida"),
    ).toEqual({ amountStr: "-10.00 EUR", isPositive: true });

    const paycheck = transaction([
      ["Activos:Banco", "3000.00", "EUR"],
      ["Ingresos:Salario", "-3000.00", "EUR"],
    ]);
    expect(
      selectEntryRowAmount(paycheck, MIXED, "EUR", esRoots, "Ingresos:Salario"),
    ).toEqual({ amountStr: "-3,000.00 EUR", isPositive: true });

    const opening = transaction([
      ["Activos:Banco", "3200.00", "EUR"],
      ["Patrimonio:Apertura", "-3200.00", "EUR"],
    ]);
    expect(
      selectEntryRowAmount(
        opening,
        MIXED,
        "EUR",
        esRoots,
        "Patrimonio:Apertura",
      ),
    ).toEqual({ amountStr: "-3,200.00 EUR", isPositive: true });

    // Unrecognized root (e.g. before renamed roots load) stays neutral.
    expect(
      selectEntryRowAmount(spend, MIXED, "EUR", undefined, "Gastos:Comida"),
    ).toEqual({ amountStr: "+23.50 EUR", isPositive: false });
  });

  it("uses shared NET_WORTH_SIGN for same-direction regex filters and neutral for cross-root patterns", () => {
    // Opposite NET_WORTH_SIGN roots matched together -> neutral (isPositive: false).
    const crossRootPositiveNet = transaction([
      ["Assets:Cash", "20.00"],
      ["Expenses:Food", "-5.00"],
      ["Income:Rebate", "-15.00"],
    ]);
    expect(
      selectEntryRowAmount(
        crossRootPositiveNet,
        MIXED,
        "USD",
        undefined,
        "^(Assets:Cash|Expenses:Food)$",
      ),
    ).toEqual({ amountStr: "+$15.00", isPositive: false });

    const crossRootNegativeNet = transaction([
      ["Assets:Cash", "-20.00"],
      ["Expenses:Food", "5.00"],
      ["Expenses:Other", "15.00"],
    ]);
    expect(
      selectEntryRowAmount(
        crossRootNegativeNet,
        MIXED,
        "USD",
        undefined,
        "^(Assets:Cash|Expenses:Food)$",
      ),
    ).toEqual({ amountStr: "-$15.00", isPositive: false });

    // Same NET_WORTH_SIGN (-1) across Expenses and Income -> uses -1.
    const payrollWithFee = transaction([
      ["Assets:Bank:Checking", "3990.00"],
      ["Expenses:Payroll:Fee", "10.00"],
      ["Income:Salary", "-4000.00"],
    ]);
    expect(
      selectEntryRowAmount(
        payrollWithFee,
        MIXED,
        "USD",
        undefined,
        "^(Expenses|Income):",
      ),
    ).toEqual({ amountStr: "-$3,990.00", isPositive: true });

    const spendWithRebate = transaction([
      ["Assets:Bank:Checking", "-40.00"],
      ["Expenses:Food", "50.00"],
      ["Income:Cashback", "-10.00"],
    ]);
    expect(
      selectEntryRowAmount(
        spendWithRebate,
        MIXED,
        "USD",
        undefined,
        "^(Expenses|Income):",
      ),
    ).toEqual({ amountStr: "+$40.00", isPositive: false });

    // Same NET_WORTH_SIGN (+1) across Assets and Liabilities -> uses +1.
    const cashAndCard = transaction([
      ["Assets:Bank:Checking", "-100.00"],
      ["Liabilities:CreditCard:Visa", "150.00"],
      ["Income:Bonus", "-50.00"],
    ]);
    expect(
      selectEntryRowAmount(
        cashAndCard,
        MIXED,
        "USD",
        undefined,
        "^(Assets|Liabilities):",
      ),
    ).toEqual({ amountStr: "+$50.00", isPositive: true });
  });
});
