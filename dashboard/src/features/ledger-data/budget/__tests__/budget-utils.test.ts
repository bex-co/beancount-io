import { describe, expect, it } from "vitest";
import {
  budgetGroupDirection,
  budgetHistoryAsRead,
  budgetPeriodStart,
  budgetSpanEnded,
  budgetSpanStart,
  calculateBudgetForInterval,
  groupBudgetEntries,
  readSparseBalanceAmount,
  budgetAmountForAccount,
} from "../budget-utils";
import type { BudgetEntry, BudgetHistoryEntry } from "../types";

function budgetEntry(
  date: string,
  account: string,
  interval: string,
  number: string,
  currency: string,
  hash: string,
): BudgetEntry {
  return {
    date,
    entry_hash: hash,
    directive_type: "Custom",
    type: "budget",
    values: [account, interval, { number, currency }],
  };
}

function historyEntry(
  date: string,
  interval: string,
  amount: string,
): BudgetHistoryEntry {
  return { date, interval, amount, entry_hash: `${date}-${interval}` };
}

describe("groupBudgetEntries", () => {
  it("makes the later of two same-date directives current (w4/232)", () => {
    // Newest first, as the journal returns them; the second write is a cadence change.
    const groups = groupBudgetEntries(
      [
        budgetEntry(
          "2026-10-20",
          "Expenses:Food",
          "weekly",
          "50",
          "USD",
          "newer",
        ),
        budgetEntry(
          "2026-10-20",
          "Expenses:Food",
          "monthly",
          "123.45",
          "USD",
          "older",
        ),
        budgetEntry(
          "2026-09-01",
          "Expenses:Food",
          "monthly",
          "100",
          "USD",
          "first",
        ),
      ],
      "2026-10-25",
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      interval: "weekly",
      amount: "50 USD",
      entry_hash: "newer",
    });
    expect(groups[0].budgetHistory.map((entry) => entry.entry_hash)).toEqual([
      "first",
      "older",
      "newer",
    ]);
    // From 2026-10-20 on, the weekly 50 applies, never the older monthly target.
    // 50 / 7 = 7.142857…, rounded once to the two places asked for.
    expect(
      calculateBudgetForInterval(
        "2026-10-25",
        "day",
        groups[0].budgetHistory,
        2,
      ),
    ).toBe("7.14");
  });

  it("keeps one history per account and currency when cadence changes", () => {
    const groups = groupBudgetEntries([
      budgetEntry(
        "2025-01-01",
        "Expenses:Food",
        "monthly",
        "300",
        "USD",
        "usd-old",
      ),
      budgetEntry(
        "2025-03-01",
        "Expenses:Food",
        "weekly",
        "80",
        "USD",
        "usd-new",
      ),
      budgetEntry(
        "2025-02-01",
        "Expenses:Food",
        "monthly",
        "250",
        "EUR",
        "eur",
      ),
    ]);

    expect(groups).toHaveLength(2);
    const usd = groups.find((group) => group.currency === "USD");
    expect(usd).toMatchObject({
      account: "Expenses:Food",
      interval: "weekly",
      amount: "80 USD",
      entry_hash: "usd-new",
    });
    expect(usd?.budgetHistory.map((entry) => entry.interval)).toEqual([
      "monthly",
      "weekly",
    ]);
  });

  it("ignores malformed directives instead of rendering empty cards", () => {
    const malformed: BudgetEntry = {
      date: "2025-01-01",
      entry_hash: "bad",
      directive_type: "Custom",
      type: "budget",
      values: ["", "monthly", { number: "100", currency: "USD" }],
    };

    expect(groupBudgetEntries([malformed])).toEqual([]);
  });

  it("does not label a future directive as the current budget", () => {
    const groups = groupBudgetEntries(
      [
        budgetEntry(
          "2025-01-01",
          "Expenses:Travel",
          "monthly",
          "200",
          "USD",
          "current",
        ),
        budgetEntry(
          "2025-03-01",
          "Expenses:Travel",
          "weekly",
          "75",
          "USD",
          "future",
        ),
      ],
      "2025-02-01",
    );

    expect(groups[0]).toMatchObject({
      interval: "monthly",
      amount: "200 USD",
      entry_hash: "current",
    });
  });
});

describe("calculateBudgetForInterval", () => {
  const fiscalYearEnd = { month: 6, day: 30 };
  const rent = [historyEntry("2026-01-01", "fiscal_year", "21600.00 USD")];

  it("prorates the first and window-clipped fiscal years as Fava does", () => {
    expect(
      calculateBudgetForInterval(
        "2026-06-30",
        "fiscal_year",
        rent,
        2,
        null,
        null,
        fiscalYearEnd,
      ),
    ).toBe("10711.23");
    expect(
      calculateBudgetForInterval(
        "2026-12-31",
        "fiscal_year",
        rent,
        2,
        null,
        "2026-01-01",
        fiscalYearEnd,
      ),
    ).toBe("10888.77");
    expect(
      calculateBudgetForInterval(
        "2027-06-30",
        "fiscal_year",
        rent,
        2,
        null,
        null,
        fiscalYearEnd,
      ),
    ).toBe("21600.00");
  });

  it("counts a fiscal quarter from the ledger's first fiscal month", () => {
    const history = [
      historyEntry("2026-01-01", "FISCAL_QUARTER", "600.00 USD"),
    ];
    const end = { month: 5, day: 31 };
    expect(budgetPeriodStart("2026-08-31", "fiscal_quarter", null, end)).toBe(
      "2026-06-01",
    );
    expect(
      calculateBudgetForInterval(
        "2026-08-31",
        "fiscal_quarter",
        history,
        2,
        null,
        null,
        end,
      ),
    ).toBe("600.00");
  });

  it("converts a monthly target to its daily equivalent", () => {
    const history = [historyEntry("2025-01-01", "monthly", "310 USD")];

    expect(
      calculateBudgetForInterval("2025-01-31", "monthly", history, 2),
    ).toBe("310.00");
    expect(calculateBudgetForInterval("2025-01-12", "weekly", history, 2)).toBe(
      "70.00",
    );
  });

  it("does not apply a later directive before its effective date", () => {
    const history = [
      historyEntry("2025-01-01", "monthly", "310 USD"),
      historyEntry("2025-01-16", "monthly", "620 USD"),
    ];

    // 15 days at 10, then 16 at 20.
    expect(
      calculateBudgetForInterval("2025-01-31", "monthly", history, 2),
    ).toBe("470.00");
  });

  it("prorates a cadence change in the middle of a chart period", () => {
    const history = [
      historyEntry("2025-01-01", "monthly", "310 USD"),
      historyEntry("2025-01-16", "daily", "20 USD"),
    ];

    expect(
      calculateBudgetForInterval("2025-01-31", "monthly", history, 2),
    ).toBe("470.00");
  });

  it("preserves negative income targets", () => {
    const history = [historyEntry("2025-01-01", "monthly", "-310 USD")];

    expect(
      calculateBudgetForInterval("2025-01-31", "monthly", history, 2),
    ).toBe("-310.00");
  });
});

/**
 * A time span that begins inside a period: its first bucket holds only the
 * days from the span's first day, and so does its target (w5/1251).
 */
describe("calculateBudgetForInterval from the span's first day", () => {
  const weekly = [historyEntry("2025-01-01", "weekly", "70.00 USD")];
  const monthly = [historyEntry("2025-01-01", "monthly", "300.00 USD")];

  it("budgets This year's first week, Thursday to Sunday, for four days", () => {
    // 1 January 2026 is a Thursday; its week's bucket ends on Sunday the 4th.
    expect(
      calculateBudgetForInterval(
        "2026-01-04",
        "weekly",
        weekly,
        2,
        null,
        "2026-01-01",
      ),
    ).toBe("40.00");
  });

  it("budgets Last 12 months' first month for 27–30 November", () => {
    expect(
      calculateBudgetForInterval(
        "2025-11-30",
        "monthly",
        monthly,
        2,
        null,
        "2025-11-27",
      ),
    ).toBe("40.00");
  });

  it("keeps the whole target for a period inside the span", () => {
    expect(
      calculateBudgetForInterval(
        "2026-01-11",
        "weekly",
        weekly,
        2,
        null,
        "2026-01-01",
      ),
    ).toBe("70.00");
    expect(
      calculateBudgetForInterval(
        "2025-12-31",
        "monthly",
        monthly,
        2,
        null,
        "2025-11-27",
      ),
    ).toBe("300.00");
    // A span that starts on the period's first day cuts nothing off.
    expect(
      calculateBudgetForInterval(
        "2026-01-31",
        "monthly",
        monthly,
        2,
        null,
        "2026-01-01",
      ),
    ).toBe("300.00");
  });

  it("back-fills the first target no further than the span's first day (w5/1252)", () => {
    // Last year's first week runs Wednesday 1 to Sunday 5 January 2025. A
    // budget first set on Friday the 3rd covers its whole week, Monday 30
    // December on, but the span holds only the five days from the 1st.
    const lateStart = [historyEntry("2025-01-03", "weekly", "70.00 USD")];
    expect(
      calculateBudgetForInterval("2025-01-05", "weekly", lateStart, 2),
    ).toBe("70.00");
    expect(
      calculateBudgetForInterval(
        "2025-01-05",
        "weekly",
        lateStart,
        2,
        null,
        "2025-01-01",
      ),
    ).toBe("50.00");
  });
});

/**
 * A budget added mid-period: Add Budget dates it today, and the period's
 * actual holds the spending from before today, so the target is the whole
 * period's, not the share from today on (w5/1252, as mobile's w21/301).
 */
describe("calculateBudgetForInterval from the first target's period", () => {
  it("budgets the whole period for a first target set inside it", () => {
    // Friday 27 November 2026, as in the report: 300.00, not 4/30 of it.
    expect(
      calculateBudgetForInterval(
        "2026-11-30",
        "monthly",
        [historyEntry("2026-11-27", "monthly", "300.00 USD")],
        2,
      ),
    ).toBe("300.00");
    // Thursday 26 November: the week from Monday the 23rd.
    expect(
      calculateBudgetForInterval(
        "2026-11-29",
        "weekly",
        [historyEntry("2026-11-26", "weekly", "70.00 USD")],
        2,
      ),
    ).toBe("70.00");
    // The quarter from 1 October, not 35 of its 92 days.
    expect(
      calculateBudgetForInterval(
        "2026-12-31",
        "quarterly",
        [historyEntry("2026-11-27", "quarterly", "900.00 USD")],
        2,
      ),
    ).toBe("900.00");
  });

  it("back-fills to the start of the target's own period on another chart", () => {
    const monthly = [historyEntry("2026-11-26", "monthly", "300.00 USD")];
    // The week of Monday 23 November: seven days of the month's 30.
    expect(calculateBudgetForInterval("2026-11-29", "weekly", monthly, 2)).toBe(
      "70.00",
    );
    // The year: November and December, not January to October.
    expect(calculateBudgetForInterval("2026-12-31", "yearly", monthly, 2)).toBe(
      "600.00",
    );
  });

  it("budgets a same-day correction for the whole period (w21/622)", () => {
    const corrected = [
      historyEntry("2026-11-27", "monthly", "500.00 USD"),
      historyEntry("2026-11-27", "monthly", "300.00 USD"),
    ];
    expect(
      calculateBudgetForInterval("2026-11-30", "monthly", corrected, 2),
    ).toBe("300.00");
  });

  it("does not back-fill the year for a yearly target set the next day (w21/762)", () => {
    const history = [
      historyEntry("2025-10-21", "monthly", "310.00 USD"),
      historyEntry("2025-10-22", "yearly", "365.00 USD"),
    ];
    // 1–21 October at 10 a day, then 22 October to 31 December at 1 a day.
    expect(calculateBudgetForInterval("2025-12-31", "yearly", history, 2)).toBe(
      "281.00",
    );
  });

  it("still prorates a raise later in the same period", () => {
    const history = [
      historyEntry("2026-11-03", "monthly", "300.00 USD"),
      historyEntry("2026-11-21", "monthly", "600.00 USD"),
    ];
    // 1–20 November at 10 a day, 21–30 November at 20.
    expect(
      calculateBudgetForInterval("2026-11-30", "monthly", history, 2),
    ).toBe("400.00");
  });

  it("budgets nothing in a period before the first target", () => {
    const history = [historyEntry("2026-11-27", "monthly", "300.00 USD")];
    expect(
      calculateBudgetForInterval("2026-10-31", "monthly", history, 2),
    ).toBe("0.00");
    expect(
      calculateBudgetForInterval("2026-12-31", "monthly", history, 2),
    ).toBe("300.00");
  });

  it("budgets nothing once the budget ended before its first target", () => {
    // The account closed on the 20th, before a target dated the 27th.
    const history = [historyEntry("2026-11-27", "monthly", "300.00 USD")];
    expect(
      calculateBudgetForInterval(
        "2026-11-30",
        "monthly",
        history,
        2,
        "2026-11-20",
      ),
    ).toBe("0.00");
  });
});

describe("budgetPeriodStart and budgetSpanStart", () => {
  it("starts a period on the later of its calendar start and the span's", () => {
    expect(budgetPeriodStart("2025-11-30", "monthly")).toBe("2025-11-01");
    expect(budgetPeriodStart("2025-11-30", "monthly", "2025-11-27")).toBe(
      "2025-11-27",
    );
    expect(budgetPeriodStart("2025-12-31", "monthly", "2025-11-27")).toBe(
      "2025-12-01",
    );
  });

  it("reads the first day of an explicit range and none for All time", () => {
    expect(budgetSpanStart("2025-11-27 - 2026-11-27")).toBe("2025-11-27");
    expect(budgetSpanStart("2026-01-01 - 2026-12-31")).toBe("2026-01-01");
    expect(budgetSpanStart(undefined)).toBeNull();
  });

  // The server's lexer reads a range with the spaces at its dash closed up,
  // one-digit fields, or non-ASCII decimal digits; the span is the same.
  it("reads an explicit range however its days are spelled", () => {
    expect(budgetSpanStart("2025-11-27-2026-11-27")).toBe("2025-11-27");
    expect(budgetSpanStart("2025-11-27 -2026-11-27")).toBe("2025-11-27");
    expect(budgetSpanStart("2025-1-1 - 2025-12-31")).toBe("2025-01-01");
    expect(budgetSpanStart("٢٠٢٥-١١-٢٧ - ٢٠٢٦-١١-٢٧")).toBe("2025-11-27");
  });
});

describe("readSparseBalanceAmount", () => {
  it("treats a missing currency on a returned interval as zero", () => {
    expect(readSparseBalanceAmount({}, "USD")).toBe("0");
    expect(readSparseBalanceAmount({ EUR: "10" }, "USD", 1)).toBe("0");
  });

  it("parses present amounts and applies display direction", () => {
    expect(readSparseBalanceAmount({ USD: "600" }, "USD")).toBe("600");
    expect(readSparseBalanceAmount({ USD: "1650" }, "USD", -1)).toBe("-1650");
    // The ledger's decimal, not a double (w4/m55).
    expect(readSparseBalanceAmount({ USD: "9007199254740993" }, "USD")).toBe(
      "9007199254740993",
    );
  });

  it("keeps malformed amounts distinct from sparse zeros", () => {
    expect(readSparseBalanceAmount({ USD: "not-a-number" }, "USD")).toBeNull();
  });
});

// w21/475: a zeroed income target stores "0", whose sign says nothing, and the
// chart ran on expense rules.
describe("budgetGroupDirection", () => {
  // The ledger's roots unknown (not loaded): the sign decides.
  const direction = (
    amounts: string[],
    account = "Income:Salary",
    incomeRoot = "",
  ) =>
    budgetGroupDirection(
      {
        account,
        amount: amounts[amounts.length - 1]!,
        budgetHistory: amounts.map((amount, index) =>
          historyEntry(`2026-0${index + 1}-01`, "monthly", amount),
        ),
      },
      incomeRoot,
    );

  it("is income for a negative target and expense for a positive one", () => {
    expect(direction(["-3000 USD"])).toBe(-1);
    expect(direction(["300 USD"])).toBe(1);
  });

  it("keeps an income target's direction after it is zeroed", () => {
    expect(direction(["-3000 USD", "0 USD"])).toBe(-1);
    expect(direction(["-3000 USD", "-3500 USD", "0 USD", "0 USD"])).toBe(-1);
  });

  it("lets the newest entry with a sign decide", () => {
    expect(direction(["-3000 USD", "200 USD"])).toBe(1);
    expect(direction(["200 USD", "-3000 USD", "0 USD"])).toBe(-1);
  });

  it("reads a budget that was only ever zero as an expense cap", () => {
    expect(direction(["0 USD"])).toBe(1);
    expect(direction(["0 USD", "0 USD"])).toBe(1);
  });

  // w1/455: a positive line on the income root, written by hand or by `bea`
  // before w1/454, read as a spending cap.
  it("reads any budget on the income root as an income target", () => {
    const income = (amounts: string[], account = "Income:Salary") =>
      direction(amounts, account, "Income");
    expect(income(["5000 USD"])).toBe(-1);
    expect(income(["-5000 USD"])).toBe(-1);
    expect(income(["-5000 USD", "5000 USD"])).toBe(-1);
    expect(income(["0 USD"])).toBe(-1);
    expect(income(["5000 USD"], "Income")).toBe(-1);
    expect(income(["5000 USD"], "IncomeTax:Refund")).toBe(1);
    expect(income(["300 USD"], "Expenses:Food")).toBe(1);
  });

  it("reads the ledger's own income root, not the literal Income", () => {
    expect(direction(["5000 USD"], "Revenue:Salary", "Revenue")).toBe(-1);
    expect(direction(["5000 USD"], "Income:Salary", "Revenue")).toBe(1);
  });
});

describe("budgetHistoryAsRead", () => {
  const history = [
    historyEntry("2026-01-01", "monthly", "5000.00 USD"),
    historyEntry("2026-02-01", "monthly", "-5500 USD"),
    historyEntry("2026-03-01", "monthly", "0 USD"),
  ];

  it("reads every target on the income root as Add Budget stores it", () => {
    expect(
      budgetHistoryAsRead(
        { account: "Income:Salary", budgetHistory: history },
        "Income",
      ).map((entry) => entry.amount),
    ).toEqual(["-5000.00 USD", "-5500 USD", "0 USD"]);
  });

  it("reads any other budget as written", () => {
    const expenses = { account: "Expenses:Food", budgetHistory: history };
    expect(budgetHistoryAsRead(expenses, "Income")).toBe(history);
  });

  it("prorates a positive line and a negative one as one target", () => {
    // 5000 a month through January 15, then -5000 written by Add Budget.
    const mixed = budgetHistoryAsRead(
      {
        account: "Income:Salary",
        budgetHistory: [
          historyEntry("2026-01-01", "monthly", "5000 USD"),
          historyEntry("2026-01-16", "monthly", "-5000 USD"),
        ],
      },
      "Income",
    );
    expect(calculateBudgetForInterval("2026-01-31", "monthly", mixed, 2)).toBe(
      "-5000.00",
    );
  });
});

/** A new budget's stored sign comes from its account (w2/117). */
describe("budgetAmountForAccount", () => {
  it.each([
    ["3500", "Income:Salary", "Income", "-3500"],
    ["-3500", "Income:Salary", "Income", "-3500"],
    ["+3500.50", "Income:Salary", "Income", "-3500.50"],
    ["100", "Income", "Income", "-100"],
    ["3500", "Revenue:Salary", "Revenue", "-3500"],
    ["5000", "Expenses:Rent", "Income", "5000"],
    ["-5000", "Expenses:Rent", "Income", "5000"],
    ["+500", "Expenses:Rent", "Income", "500"],
    ["3500", "IncomeTax:Refund", "Income", "3500"],
    ["3500", "Income:Salary", "", "3500"],
    ["0", "Income:Salary", "Income", "0"],
    ["-0.00", "Income:Salary", "Income", "0.00"],
  ])("stores %s for %s (root %j) as %s", (typed, account, root, stored) => {
    expect(budgetAmountForAccount(typed, account, root)).toBe(stored);
  });
});

describe("budgetSpanEnded", () => {
  it.each([
    ["Last year", "2025-01-01 - 2025-12-31", "2026-01-01", true],
    [
      "Last year on its own last day",
      "2025-01-01 - 2025-12-31",
      "2025-12-31",
      false,
    ],
    ["This year", "2026-01-01 - 2026-12-31", "2026-12-31", false],
    [
      "a rolling year chosen today",
      "2025-12-04 - 2026-12-04",
      "2026-12-04",
      false,
    ],
    [
      "Last year, its dash closed up",
      "2025-01-01-2025-12-31",
      "2026-01-01",
      true,
    ],
    [
      "Last year in Arabic-Indic digits",
      "٢٠٢٥-٠١-٠١ - ٢٠٢٥-١٢-٣١",
      "2026-01-01",
      true,
    ],
    ["All time", undefined, "2026-12-04", false],
    ["a relative word", "year-1", "2026-12-04", false],
  ])("%s", (_, time, today, ended) => {
    expect(budgetSpanEnded(time, today)).toBe(ended);
  });
});
