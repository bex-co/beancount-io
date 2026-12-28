import { describe, expect, it } from "vitest";
import {
  amountDifference,
  buildAccountBalanceRows,
  formatPeriodMonth,
  getBalanceAmounts,
  getMovementSnapshot,
  getLatestActiveIntervalDate,
  hasOverviewActivity,
  isPartialMonthlyPeriod,
} from "../overview-utils";

describe("overview financial selectors", () => {
  it("finds the latest active income or expense interval instead of a trailing empty one", () => {
    expect(
      getLatestActiveIntervalDate(
        [{ date: "2026-04-30", balance: { USD: "-50" }, accountBalances: {} }],
        [
          { date: "2027-01-31", balance: { USD: 0 }, accountBalances: {} },
          { date: "2026-05-31", balance: { USD: "12" }, accountBalances: {} },
        ],
      ),
    ).toBe("2026-05-31");
  });

  it("recognizes offsetting accounts even when the period total is zero", () => {
    const offsetting = {
      date: "2026-06-30",
      balance: { USD: 0 },
      accountBalances: {
        "Expenses:Fees": { USD: 10 },
        "Expenses:Refund": { USD: -10 },
      },
    };
    // The page must also display its report modules for this same activity.
    expect(hasOverviewActivity({ expensesIntervalData: [offsetting] })).toBe(
      true,
    );
    expect(
      getLatestActiveIntervalDate(
        [],
        [
          offsetting,
          {
            date: "2026-07-31",
            balance: { USD: 0 },
            accountBalances: { "Expenses:Fees": { USD: 0 } },
          },
        ],
      ),
    ).toBe("2026-06-30");
  });

  it("does not invent activity for empty or zero-filled intervals", () => {
    expect(getLatestActiveIntervalDate([], [])).toBeUndefined();
    expect(
      getLatestActiveIntervalDate(
        [],
        [
          {
            date: "2027-01-31",
            balance: { USD: 0 },
            accountBalances: { "Expenses:Fees": { USD: 0 } },
          },
        ],
      ),
    ).toBeUndefined();
  });

  it("returns real leaf accounts and keeps currencies separate", () => {
    const rows = buildAccountBalanceRows({
      assets: {
        account: "Assets",
        children: [
          {
            account: "Assets:Bank:Checking",
            balance: { USD: "1250.50" },
            children: [],
          },
          {
            account: "Assets:Brokerage",
            balance: { EUR: "200", GBP: "300" },
            children: [],
          },
        ],
      },
      liabilities: {
        account: "Liabilities",
        children: [
          {
            account: "Liabilities:Card",
            balance: { USD: "-400" },
            children: [],
          },
        ],
      },
      preferredCurrency: "USD",
      invertLiabilities: true,
    });

    expect(rows.map((row) => row.account)).toEqual([
      "Assets:Bank:Checking",
      "Liabilities:Card",
      "Assets:Brokerage",
    ]);
    // The ledger's decimal travels with each amount, inverted exactly.
    expect(rows[1].amounts).toEqual([
      { currency: "USD", value: 400, exact: "400" },
    ]);
    expect(rows[2].amounts).toEqual([
      { currency: "EUR", value: 200, exact: "200" },
      { currency: "GBP", value: 300, exact: "300" },
    ]);
  });

  it("derives interval totals, prior averages, and ranked categories", () => {
    const snapshot = getMovementSnapshot({
      date: "2026-04-30",
      preferredCurrency: "USD",
      inverted: true,
      series: [
        {
          date: "2026-01-31",
          balance: { USD: "-100" },
          accountBalances: {},
        },
        {
          date: "2026-02-28",
          balance: { USD: "-200" },
          accountBalances: {},
        },
        {
          date: "2026-03-31",
          balance: { USD: "-300" },
          accountBalances: {},
        },
        {
          date: "2026-04-30",
          balance: { USD: "-500" },
          accountBalances: {
            "Income:Salary": { USD: "-450" },
            "Income:Interest": { USD: "-50" },
          },
        },
      ],
    });

    expect(snapshot.total).toEqual([
      { currency: "USD", value: 500, exact: "500" },
    ]);
    expect(snapshot.average).toEqual([
      { currency: "USD", value: 200, exact: "200.00" },
    ]);
    expect(snapshot.categories.map((category) => category.account)).toEqual([
      "Income:Salary",
      "Income:Interest",
    ]);
  });

  it("only marks the current unfinished monthly interval as partial", () => {
    expect(isPartialMonthlyPeriod("2026-07-31", "2026-07-15")).toBe(true);
    expect(isPartialMonthlyPeriod("2026-07-31", "2026-07-31")).toBe(false);
    expect(isPartialMonthlyPeriod("2026-06-30", "2026-07-15")).toBe(false);
  });

  it("treats empty and zero-filled overview responses as no activity", () => {
    expect(hasOverviewActivity(undefined)).toBe(false);
    expect(
      hasOverviewActivity({
        netWorthData: [{ date: "2026-07-31", balance: { USD: 0 } }],
        assetsHierarchyData: {
          account: "Assets",
          balance: { USD: 0 },
          hasTxns: false,
          children: [],
        },
      }),
    ).toBe(false);
  });

  it("detects overview activity in series and nested account hierarchies", () => {
    expect(
      hasOverviewActivity({
        expensesData: [{ date: "2026-07-31", balance: { USD: 42 } }],
      }),
    ).toBe(true);
    expect(
      hasOverviewActivity({
        assetsHierarchyData: {
          account: "Assets",
          children: [
            {
              account: "Assets:Cash",
              balance: { USD: 0 },
              hasTxns: true,
            },
          ],
        },
      }),
    ).toBe(true);
  });
});

describe("formatPeriodMonth", () => {
  it("uses the supplied application language, not the runtime default", () => {
    expect(formatPeriodMonth("2016-12-31", "en")).toBe("December 2016");
    expect(formatPeriodMonth("2016-12-31", "fr")).toBe("décembre 2016");
    expect(formatPeriodMonth("2016-12-31", "de")).toBe("Dezember 2016");
  });

  it("falls back to the raw value for an unparseable date", () => {
    expect(formatPeriodMonth("not-a-date", "fr")).toBe("not-a-date");
  });
});

describe("amountDifference (w4/m52)", () => {
  const usd = (text: string) => getBalanceAmounts({ USD: text })[0]!;

  it("subtracts the ledger's decimals exactly", () => {
    expect(
      amountDifference(usd("9007199254740993"), usd("9007199254740992")),
    ).toBe("1");
    expect(
      amountDifference(usd("9007199254740992"), usd("9007199254740993")),
    ).toBe("-1");
    expect(amountDifference(usd("10.50"), usd("4"))).toBe("6.50");
  });

  it("falls back to the number for an amount without a decimal", () => {
    expect(
      amountDifference(
        { currency: "USD", value: 200 },
        { currency: "USD", value: 150.25 },
      ),
    ).toBe("49.75");
  });
});

describe("getBalanceAmounts", () => {
  it("skips a null or empty amount instead of rowing a zero", () => {
    // `balanceToAmounts` already skips a null amount (unit-amounts.test.ts);
    // a zero row here would put the currency on the chart's legend with a
    // flat line for a point that holds nothing.
    expect(getBalanceAmounts({ USD: null })).toEqual([]);
    expect(getBalanceAmounts({ USD: "" })).toEqual([]);
    expect(getBalanceAmounts({ USD: 0 })).toEqual([
      { currency: "USD", value: 0, exact: "0" },
    ]);
  });
});

/**
 * Money movement averages come from the ledger's decimals (w4/1029): rounding
 * a double to cents made a 0.003 BTC average 0 and turned
 * 9007199254740993 USD into …992.
 */
describe("Money movement averages are exact", () => {
  const month = (date: string, balance: Record<string, string>) => ({
    date,
    balance,
    accountBalances: {},
  });
  const averageOn = (
    date: string,
    series: ReturnType<typeof month>[],
    inverted = true,
  ) =>
    getMovementSnapshot({ series, date, preferredCurrency: "USD", inverted })
      .average;

  it("keeps a commodity's small means and the USD controls", () => {
    const income = [
      month("2026-01-31", { BTC: "-0.003", USD: "-3.00" }),
      month("2026-02-28", { BTC: "-0.003", USD: "-3.00" }),
      month("2026-03-31", { BTC: "-0.003", USD: "-3.00" }),
    ];
    expect(averageOn("2026-03-31", income)).toEqual([
      { currency: "USD", value: 3, exact: "3.0000" },
      { currency: "BTC", value: 0.003, exact: "0.00300" },
    ]);
    const spending = income.map((point) =>
      month(point.date, { BTC: "0.001", USD: "1.00" }),
    );
    expect(averageOn("2026-02-28", spending, false)).toEqual([
      { currency: "USD", value: 1, exact: "1.0000" },
      { currency: "BTC", value: 0.001, exact: "0.00100" },
    ]);
  });

  it("keeps every whole-unit digit beyond what a double holds", () => {
    const income = ["2026-01-31", "2026-02-28", "2026-03-31"].map((date) =>
      month(date, { USD: "-9007199254740993" }),
    );
    expect(averageOn("2026-02-28", income)[0]!.exact).toBe(
      "9007199254740993.00",
    );
    expect(averageOn("2026-03-31", income)[0]!.exact).toBe(
      "9007199254740993.00",
    );
  });

  it("rounds a repeating mean once, two places past its sources", () => {
    const income = [
      month("2026-01-31", { USD: "-10" }),
      month("2026-02-28", {}),
      month("2026-03-31", {}),
      month("2026-04-30", { USD: "-1" }),
    ];
    // (10 + 0 + 0) / 3, with no binary residue.
    expect(averageOn("2026-04-30", income)).toEqual([
      { currency: "USD", value: 3.33, exact: "3.33" },
    ]);
  });

  it("averages cancelling amounts to a genuine zero, and has none for the first month", () => {
    const income = [
      month("2026-01-31", { BTC: "-0.005" }),
      month("2026-02-28", { BTC: "0.005" }),
      month("2026-03-31", { BTC: "-1" }),
    ];
    expect(averageOn("2026-03-31", income)).toEqual([
      { currency: "BTC", value: 0, exact: "0.00000" },
    ]);
    expect(averageOn("2026-01-31", income)).toEqual([]);
  });
});

/**
 * Top spending and Top sources list only accounts that moved money the
 * card's way, each a share of their sum (w5/1271). A −12.00 USD Groceries
 * refund was listed at 35.8% of a 33.50 USD Money out, and Restaurants'
 * 45.50 USD was capped at 100% of it.
 */
describe("Money movement leaves refunds out of its top categories", () => {
  const snapshotOf = (
    balance: Record<string, string>,
    accountBalances: Record<string, Record<string, string>>,
    inverted = false,
  ) =>
    getMovementSnapshot({
      series: [{ date: "2026-11-30", balance, accountBalances }],
      date: "2026-11-30",
      preferredCurrency: "USD",
      inverted,
    });
  const rows = (snapshot: ReturnType<typeof getMovementSnapshot>) =>
    snapshot.categories.map(({ account, share }) => [account, share]);

  it("lists the spending alone, at 100%, under a total the refund lowered", () => {
    const snapshot = snapshotOf(
      { USD: "33.50" },
      {
        "Expenses:Food:Restaurants": { USD: "45.50" },
        "Expenses:Food:Groceries": { USD: "-12.00" },
      },
    );
    expect(snapshot.total).toEqual([
      { currency: "USD", value: 33.5, exact: "33.50" },
    ]);
    expect(rows(snapshot)).toEqual([["Expenses:Food:Restaurants", 1]]);
  });

  it("keeps a month without refunds as it was, its shares summing to 1", () => {
    const snapshot = snapshotOf(
      { USD: "65.50" },
      {
        "Expenses:Food:Groceries": { USD: "20.00" },
        "Expenses:Food:Restaurants": { USD: "45.50" },
      },
    );
    expect(rows(snapshot)).toEqual([
      ["Expenses:Food:Restaurants", 45.5 / 65.5],
      ["Expenses:Food:Groceries", 20 / 65.5],
    ]);
    expect(snapshot.categories[0]!.share).toBeCloseTo(0.695, 3);
  });

  it("never ranks a refund larger than the month's spending first", () => {
    const snapshot = snapshotOf(
      { USD: "80.00" },
      {
        "Expenses:Shopping": { USD: "-120.00" },
        "Expenses:Rent": { USD: "150.00" },
        "Expenses:Food": { USD: "50.00" },
      },
    );
    expect(rows(snapshot)).toEqual([
      ["Expenses:Rent", 0.75],
      ["Expenses:Food", 0.25],
    ]);
  });

  it("lists nothing in a month whose only spending account nets to a refund", () => {
    const snapshot = snapshotOf(
      { USD: "-12.00" },
      { "Expenses:Food:Groceries": { USD: "-12.00" } },
    );
    expect(snapshot.total[0]!.value).toBe(-12);
    expect(snapshot.categories).toEqual([]);
  });

  it("lists spending in each unit when the month's net balance is empty", () => {
    const snapshot = snapshotOf(
      {},
      {
        "Expenses:Food": { USD: "20.00" },
        "Expenses:Food:Refund": { USD: "-20.00" },
        "Expenses:Travel": { EUR: "30.00" },
        "Expenses:Travel:Refund": { EUR: "-30.00" },
      },
    );
    expect(snapshot.total).toEqual([{ currency: "USD", value: 0, exact: "0" }]);
    expect(rows(snapshot)).toEqual([
      ["Expenses:Travel", undefined],
      ["Expenses:Food", undefined],
    ]);
  });

  it("applies the same rule to Money in: a reversed income is no top source", () => {
    // Income is recorded negative; the reversal is booked back positive.
    const snapshot = snapshotOf(
      { USD: "-420.00" },
      {
        "Income:Salary": { USD: "-400.00" },
        "Income:Interest": { USD: "-100.00" },
        "Income:Bonus": { USD: "80.00" },
      },
      true,
    );
    expect(snapshot.total[0]!.value).toBe(420);
    expect(rows(snapshot)).toEqual([
      ["Income:Salary", 0.8],
      ["Income:Interest", 0.2],
    ]);
  });

  it("shares only the total's unit and leaves other units unranked", () => {
    const snapshot = snapshotOf(
      { USD: "90.00", VACHR: "8" },
      {
        "Expenses:Vacation": { VACHR: "8" },
        "Expenses:Travel": { USD: "-10.00", EUR: "300.00" },
        "Expenses:Food": { USD: "60.00" },
        "Expenses:Fuel": { USD: "40.00" },
      },
    );
    expect(rows(snapshot)).toEqual([
      ["Expenses:Food", 0.6],
      ["Expenses:Fuel", 0.4],
    ]);
  });

  it("lists a month with no comparable unit without shares, refunds still out", () => {
    const snapshot = snapshotOf(
      { EUR: "70.00", GBP: "-5.00" },
      {
        "Expenses:Hotel": { EUR: "70.00" },
        "Expenses:Taxi": { GBP: "-5.00" },
      },
    );
    expect(rows(snapshot)).toEqual([["Expenses:Hotel", undefined]]);
  });
});
