import { describe, expect, it } from "vitest";
import { sumBalanceRecords } from "@/features/reports/export/model";
import { ledgerConversionsAccount } from "../account-roots";
import {
  buildCashFlowStatement,
  CashFlowReconciliationError,
  type CashFlowIntervalPoint,
  type CashFlowStatement,
  type IntervalAccountChanges,
} from "../model";
import { pricedTransactionsOf } from "../priced-transactions";
import { BUY_EUROS, DINNER } from "./fixtures/priced-exchange";
import type { JournalDirectiveType } from "@/common/types/journal";

/**
 * Fractional fund purchases at cost, as on open_ledger/example: Beancount
 * accepts `3.430 VBMPX {139.94 USD}` (479.9942) against `-479.99 USD` of
 * cash, so the non-cash legs carry fractions of a cent no cash account moved
 * (w5/1258).
 */
const FEBRUARY: IntervalAccountChanges = {
  date: "2015-02-28",
  accountChanges: {
    "Income:US:Hoogle:Salary": { USD: "-2000.00" },
    // 3.430 VBMPX {139.94 USD} and 8.196 RGAGX {87.85 USD}.
    "Assets:US:Vanguard:VBMPX": { USD: "479.9942" },
    "Assets:US:Vanguard:RGAGX": { USD: "720.0186" },
    // +2000.00 salary, -479.99 and -720.02 for the funds.
    "Assets:US:BofA:Checking": { USD: "799.99" },
  },
};
const MARCH: IntervalAccountChanges = {
  date: "2015-03-31",
  accountChanges: {
    "Income:US:Hoogle:Salary": { USD: "-2000.00" },
    // Two purchases of 360.0049 each, paid 360.00 apiece.
    "Assets:US:Vanguard:RGAGX": { USD: "720.0098" },
    "Assets:US:BofA:Checking": { USD: "1280.00" },
  },
};
const CLOSING = [
  {
    account: "Assets:US:BofA:Checking",
    balance: { USD: "2079.99" },
    roleSource: "heuristic" as const,
  },
];
const CONVERSIONS = ledgerConversionsAccount({});

/** The clamp's period-end entry: the negated residue of both months. */
const MARCH_CLAMPED: IntervalAccountChanges = {
  ...MARCH,
  accountChanges: {
    ...MARCH.accountChanges,
    [CONVERSIONS]: { USD: "-0.0126" },
  },
};

const WHOLE_CENTS = /^-?\d+(?:\.\d{1,2})?$/;

function statementOf(intervals: IntervalAccountChanges[]) {
  return buildCashFlowStatement({
    intervals,
    closingCashAccounts: CLOSING,
    primaryCurrency: "USD",
    conversionsAccount: CONVERSIONS,
  });
}

function activitiesPlusRounding(point: CashFlowIntervalPoint) {
  return sumBalanceRecords([
    ...Object.values(point.activities),
    point.rounding,
  ]);
}

function totalsPlusRounding(statement: CashFlowStatement) {
  return sumBalanceRecords([
    ...Object.values(statement.totals),
    statement.rounding,
  ]);
}

describe("cash flow net and rounding residual (w5/1258)", () => {
  it.each([
    ["without", [FEBRUARY, MARCH]],
    ["with", [FEBRUARY, MARCH_CLAMPED]],
  ])(
    "measures the net by the cash accounts %s a period-end conversions entry",
    (_, intervals) => {
      const statement = statementOf(intervals);

      expect(statement.intervals.map((point) => point.net)).toEqual([
        { USD: "799.99" },
        { USD: "1280.00" },
      ]);
      statement.intervals.forEach((point) => {
        expect(point.net.USD).toMatch(WHOLE_CENTS);
        expect(activitiesPlusRounding(point)).toEqual(point.net);
      });
      // March's two 360.0049 purchases show as 720.01 against 720.00 paid.
      expect(statement.intervals.map((point) => point.rounding)).toEqual([
        {},
        { USD: "0.01" },
      ]);

      expect(statement.netChange).toEqual({ USD: "2079.99" });
      expect(statement.opening).toEqual({ USD: "0.00" });
      expect(statement.rounding).toEqual({ USD: "0.01" });
      expect(totalsPlusRounding(statement)).toEqual(statement.netChange);
    },
  );

  it("keeps the clamp's conversions entry out of the financing rows", () => {
    const statement = statementOf([FEBRUARY, MARCH_CLAMPED]);

    expect(statement.rows.map((row) => row.accountPath)).not.toContain(
      CONVERSIONS,
    );
    expect(statement.totals.financing).toEqual({});
    // The clamped period reads as the unclamped one.
    expect(statement).toEqual(statementOf([FEBRUARY, MARCH]));
  });

  it("names the conversions account under the ledger's own equity root", () => {
    expect(CONVERSIONS).toBe("Equity:Conversions:Current");
    expect(
      ledgerConversionsAccount({
        nameEquity: "Capitaux",
        accountCurrentConversions: "Conv",
      }),
    ).toBe("Capitaux:Conv");
  });

  it("foots each section on its rows, as the page shows them", () => {
    // open_ledger/example's 2017-Q2 fund purchases, measured at cost:
    // RGAGX 6480.12617 and VBMPX 4319.80580 rounded on their own read
    // -6,480.13 and -4,319.81 over a -10,799.93 subtotal.
    const months = [
      ["2017-04-30", "2159.97537", "1439.88456", "-3599.86"],
      ["2017-05-31", "2160.04176", "1440.00692", "-3600.05"],
      ["2017-06-30", "2160.10904", "1439.91432", "-3600.02"],
    ];
    const statement = buildCashFlowStatement({
      intervals: months.map(([date, rgagx, vbmpx, cash]) => ({
        date,
        accountChanges: {
          "Assets:US:Vanguard:RGAGX": { USD: rgagx },
          "Assets:US:Vanguard:VBMPX": { USD: vbmpx },
          "Assets:US:Vanguard:Cash": { USD: cash },
        },
      })),
      closingCashAccounts: [],
      primaryCurrency: "USD",
    });

    expect(statement.rows.map((row) => [row.accountPath, row.amounts])).toEqual(
      [
        ["Assets:US:Vanguard:RGAGX", { USD: "-6480.13" }],
        ["Assets:US:Vanguard:VBMPX", { USD: "-4319.81" }],
      ],
    );
    expect(statement.totals.investing).toEqual({ USD: "-10799.94" });
    expect(statement.netChange).toEqual({ USD: "-10799.93" });
    expect(statement.rounding).toEqual({ USD: "0.01" });
    // Each interval rounds its own movements the same way.
    expect(
      statement.intervals.map((point) => point.activities.investing),
    ).toEqual([{ USD: "-3599.86" }, { USD: "-3600.05" }, { USD: "-3600.02" }]);
  });

  it("keeps every digit of a unit without minor units", () => {
    const statement = buildCashFlowStatement({
      intervals: [
        {
          date: "2026-01-31",
          accountChanges: {
            "Expenses:Taxes:PreTax401k": { IRAUSD: "18000.125" },
            "Assets:Bank:Checking": { IRAUSD: "-18000.125" },
          },
        },
      ],
      closingCashAccounts: [],
      primaryCurrency: "USD",
    });

    expect(statement.rows[0].amounts).toEqual({ IRAUSD: "-18000.125" });
    expect(statement.rounding).toEqual({});
  });

  it("rounds half a cent away from zero, as the page writes it", () => {
    const statement = buildCashFlowStatement({
      intervals: [
        {
          date: "2026-01-31",
          accountChanges: {
            "Expenses:Fees": { USD: "10.005" },
            "Income:Refund": { USD: "-10.005" },
            "Assets:Bank:Checking": { USD: "0.00" },
          },
        },
      ],
      closingCashAccounts: [],
      primaryCurrency: "USD",
    });

    expect(
      Object.fromEntries(
        statement.rows.map((row) => [row.accountPath, row.amounts]),
      ),
    ).toEqual({
      "Expenses:Fees": { USD: "-10.01" },
      "Income:Refund": { USD: "10.01" },
    });
    expect(statement.rounding).toEqual({});
  });
});

/**
 * w5/1521's ledger: 1,000.00 EUR bought for 1,100.00 USD from checking on
 * 2025-03-10, and a 50.00 EUR dinner paid 56.00 USD on 2025-06-10. At cost
 * each priced leg reads in its own units; a time filter's clamp books the
 * period's residue to the conversions account on its last day.
 */
describe("priced exchanges and purchases on Cash Flow (w5/1521)", () => {
  const withConversions = (
    interval: IntervalAccountChanges,
    residue: Record<string, string>,
  ): IntervalAccountChanges => ({
    ...interval,
    accountChanges: { ...interval.accountChanges, [CONVERSIONS]: residue },
  });
  const JUNE: IntervalAccountChanges = {
    date: "2025-06-30",
    accountChanges: {
      "Expenses:Travel": { EUR: "50.00" },
      "Assets:Checking": { USD: "-56.00" },
    },
  };
  const JUNE_CLAMPED = withConversions(JUNE, { USD: "56.00", EUR: "-50.00" });
  const MARCH_EXCHANGE: IntervalAccountChanges = {
    date: "2025-03-31",
    accountChanges: {
      "Assets:EurBank": { EUR: "1000.00" },
      "Assets:Checking": { USD: "-1100.00" },
    },
  };
  const quiet = (date: string): IntervalAccountChanges => ({
    date,
    accountChanges: {},
  });
  const priced = pricedTransactionsOf([
    BUY_EUROS,
    DINNER,
  ] as JournalDirectiveType[]);

  function pricedStatement(
    intervals: IntervalAccountChanges[],
    pricedTransactions = priced,
  ) {
    return buildCashFlowStatement({
      intervals,
      closingCashAccounts: [
        {
          account: "Assets:Checking",
          balance: { USD: "3844.00" },
          roleSource: "heuristic",
        },
      ],
      primaryCurrency: "USD",
      conversionsAccount: CONVERSIONS,
      pricedTransactions,
    });
  }

  function refusal(build: () => unknown): CashFlowReconciliationError {
    try {
      build();
    } catch (error) {
      if (error instanceof CashFlowReconciliationError) return error;
      throw error;
    }
    throw new Error("the statement was not refused");
  }

  it.each([
    ["without", JUNE],
    ["with", JUNE_CLAMPED],
  ])(
    "reads a priced purchase at its weight, as bea does, %s the clamp's conversions entry",
    (_, june) => {
      const statement = pricedStatement([june]);

      expect(
        statement.rows.map((row) => [row.accountPath, row.amounts]),
      ).toEqual([["Expenses:Travel", { USD: "-56.00" }]]);
      expect(statement.totals.operating).toEqual({ USD: "-56.00" });
      expect(statement.netChange).toEqual({ USD: "-56.00" });
      expect(statement.rounding).toEqual({});
      expect(statement.intervals.map((point) => point.rounding)).toEqual([{}]);
    },
  );

  it("puts no priced purchase on the rounding line when its weight is unknown", () => {
    // Under another conversion there is no priced read: the conversions
    // entry's 56.00 USD / -50.00 EUR is not rounding, so the period refuses.
    const error = refusal(() => pricedStatement([JUNE_CLAMPED], []));

    expect(error.date).toBe("2025-06-30");
    expect(error.differences).toEqual({ USD: "-56.00", EUR: "50.00" });
    expect(error.exchanges).toEqual([]);
  });

  it.each([
    [
      "?time=2025-03",
      [withConversions(MARCH_EXCHANGE, { USD: "1100.00", EUR: "-1000.00" })],
      "2025-03-31",
    ],
    [
      "?time=2025-Q1 monthly",
      [
        quiet("2025-01-31"),
        quiet("2025-02-28"),
        withConversions(MARCH_EXCHANGE, { USD: "1100.00", EUR: "-1000.00" }),
      ],
      "2025-03-31",
    ],
    [
      "?time=2025 monthly",
      [
        quiet("2025-01-31"),
        quiet("2025-02-28"),
        MARCH_EXCHANGE,
        quiet("2025-04-30"),
        quiet("2025-05-31"),
        JUNE,
        withConversions(quiet("2025-12-31"), {
          USD: "1156.00",
          EUR: "-1050.00",
        }),
      ],
      "2025-03-31",
    ],
    [
      "?time=2025 yearly",
      [
        {
          date: "2025-12-31",
          accountChanges: {
            "Assets:EurBank": { EUR: "1000.00" },
            "Assets:Checking": { USD: "-1156.00" },
            "Expenses:Travel": { EUR: "50.00" },
            [CONVERSIONS]: { USD: "1156.00", EUR: "-1050.00" },
          },
        },
      ],
      "2025-12-31",
    ],
  ])(
    "refuses a priced exchange of cash, naming it, under %s",
    (_, intervals, date) => {
      const error = refusal(() => pricedStatement(intervals));

      expect(error.date).toBe(date);
      expect(error.exchanges).toEqual([
        {
          date: "2025-03-10",
          description: "buy euros",
          postings: [
            {
              account: "Assets:EurBank",
              units: { number: "1000.00", currency: "EUR" },
              price: { number: "1.10", currency: "USD" },
            },
          ],
        },
      ]);
      // The exchange's USD and EUR, never a rounding line.
      expect(Object.keys(error.differences).sort()).toEqual(["EUR", "USD"]);
    },
  );

  it("keeps the tolerated cost rounding beside a priced purchase on the rounding line", () => {
    // w5/1258's March fund purchases (360.0049 twice for 720.00 of cash)
    // with the dinner in the same month; the clamp's entry offsets both.
    const march: IntervalAccountChanges = {
      date: "2015-03-31",
      accountChanges: {
        ...MARCH.accountChanges,
        "Assets:US:BofA:Checking": { USD: "1224.00" },
        "Expenses:Travel": { EUR: "50.00" },
        [CONVERSIONS]: { USD: "55.9874", EUR: "-50.00" },
      },
    };
    const dinner = pricedTransactionsOf([
      { ...DINNER, date: "2015-03-20" },
    ] as JournalDirectiveType[]);
    const statement = buildCashFlowStatement({
      intervals: [FEBRUARY, march],
      closingCashAccounts: CLOSING,
      primaryCurrency: "USD",
      conversionsAccount: CONVERSIONS,
      pricedTransactions: dinner,
    });

    expect(
      Object.fromEntries(
        statement.rows.map((row) => [row.accountPath, row.amounts]),
      ),
    ).toMatchObject({
      "Expenses:Travel": { USD: "-56.00" },
      "Assets:US:Vanguard:RGAGX": { USD: "-1440.03" },
    });
    expect(statement.netChange).toEqual({ USD: "2023.99" });
    expect(statement.rounding).toEqual({ USD: "0.01" });
    expect(totalsPlusRounding(statement)).toEqual(statement.netChange);
  });
});
