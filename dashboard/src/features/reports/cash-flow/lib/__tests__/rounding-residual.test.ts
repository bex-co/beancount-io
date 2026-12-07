import { describe, expect, it } from "vitest";
import { sumBalanceRecords } from "@/features/reports/export/model";
import { ledgerConversionsAccount } from "../account-roots";
import {
  buildCashFlowStatement,
  type CashFlowIntervalPoint,
  type CashFlowStatement,
  type IntervalAccountChanges,
} from "../model";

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
