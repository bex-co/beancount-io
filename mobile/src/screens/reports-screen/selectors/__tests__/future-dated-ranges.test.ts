import fs from "fs";
import path from "path";
import { filterFlowSeriesByRange } from "../../../../common/series-util";
import { selectAccountTransactions } from "../select-account-transactions";
import {
  selectIncomeExpenseChartSeries,
  selectStatementAnchorMonth,
  staleAnchorMonth,
} from "../select-income-expense-chart";
import { selectRangedAccountTree } from "../select-ranged-account-tree";
import { withMonthToDateStatement } from "../month-to-date-statement";
import { latestEntryMonth, latestEntryThroughBql } from "../latest-entry-month";
import {
  DirectiveType,
  JournalDirectiveType,
} from "../../../transactions-screen/types";

/**
 * w21/166: one pre-entered rent cheque for November moved every Reports range
 * onto November, so "1M" on 21 October showed only November.
 */
const TODAY_MONTH = "2026-10";
const expenses = [
  { date: "2026-09-30", value: 10 },
  { date: "2026-10-31", value: 40 },
  { date: "2026-11-30", value: 1500 },
];

describe("Reports ranges with a future-dated entry", () => {
  it("end on the current month, never a future one", () => {
    const anchor = selectStatementAnchorMonth(TODAY_MONTH, null, [
      { date: "2026-11-30", balance: {} },
    ])!;
    expect(anchor).toBe("2026-10");
    expect(
      filterFlowSeriesByRange(expenses, "1M", anchor).map((p) => p.date),
    ).toEqual(["2026-10-31"]);
    expect(
      filterFlowSeriesByRange(expenses, "3M", anchor).map((p) => p.date),
    ).toEqual(["2026-09-30", "2026-10-31"]);
    expect(filterFlowSeriesByRange(expenses, "ALL", anchor)).toEqual(expenses);
  });

  it("still show a stale ledger's last active months", () => {
    const stale = [
      { date: "2025-05-31", value: 1 },
      { date: "2025-06-30", value: 2 },
    ];
    const anchor = selectStatementAnchorMonth(TODAY_MONTH, null, [
      { date: "2025-06-30", balance: {} },
    ])!;
    expect(
      filterFlowSeriesByRange(stale, "1M", anchor).map((p) => p.date),
    ).toEqual(["2025-06-30"]);
  });

  it("anchor Recent transactions on October, without November's rent", () => {
    const anchor = selectStatementAnchorMonth(TODAY_MONTH, null, [
      { date: "2026-10-31", balance: {} },
      { date: "2026-11-30", balance: {} },
    ]);
    expect(anchor).toBe("2026-10");
    const entry = (date: string, hash: string) =>
      ({
        entry_hash: hash,
        date,
        directive_type: DirectiveType.TRANSACTION,
        flag: "*",
        payee: null,
        narration: null,
        tags: [],
        links: [],
        postings: [
          {
            account: "Expenses:Transport",
            units: { number: "40", currency: "USD" },
          },
        ],
      }) as unknown as JournalDirectiveType;
    expect(
      selectAccountTransactions(
        [entry("2026-10-14", "bus"), entry("2026-11-01", "rent")],
        "Expenses",
        "1M",
        anchor,
      ).map((e) => e.entry_hash),
    ).toEqual(["bus"]);
  });

  it("leave next month out of the breakdowns", () => {
    const { total } = selectRangedAccountTree(
      "USD",
      [
        {
          date: "2026-10-31",
          accountBalances: { "Expenses:Transport": { USD: 40 } },
        },
        {
          date: "2026-11-30",
          accountBalances: { "Expenses:Housing:Rent": { USD: 1500 } },
        },
      ],
      "1M",
      "expenses",
      "2026-10",
    );
    expect(total).toBe(40);
  });
});

/**
 * w23-routine/320: a ledger last caught up in August, with one entry
 * pre-entered for after today, opened Reports' 1M on an empty current month,
 * and the w21/727 note "Showing through August 2026" disappeared. The ranges
 * now end on the latest month with an entry dated on or before today.
 */
type Point = {
  date: string;
  balance: Record<string, string>;
  accountBalances: Record<string, Record<string, string>>;
};
const point = (
  date: string,
  accounts: Record<string, string> = {},
  balance: Record<string, string> = {},
): Point => ({
  date,
  balance,
  accountBalances: Object.fromEntries(
    Object.entries(accounts).map(([account, usd]) => [account, { USD: usd }]),
  ),
});
const empty = (...dates: string[]) => dates.map((date) => point(date));

/** The report as Reports builds it, from one statement and one anchor. */
function report(
  statement: {
    incomeData: Point[];
    expensesData: Point[];
    netProfitData: Point[];
  },
  range: "1M" | "3M" | "6M" | "ALL",
  today: string,
  latestEntry: string | null,
) {
  const currentMonth = today.slice(0, 7);
  const anchor = selectStatementAnchorMonth(
    currentMonth,
    latestEntry,
    statement.incomeData,
    statement.expensesData,
    statement.netProfitData,
  );
  return {
    anchor,
    note: staleAnchorMonth(anchor, currentMonth, range),
    chart: selectIncomeExpenseChartSeries(
      "USD",
      statement.incomeData,
      statement.expensesData,
      statement.netProfitData,
      range,
      anchor,
    ),
    expenses: selectRangedAccountTree(
      "USD",
      statement.expensesData,
      range,
      "expenses",
      anchor,
    ),
    income: selectRangedAccountTree(
      "USD",
      statement.incomeData,
      range,
      "income",
      anchor,
    ),
  };
}

describe("a ledger last caught up in August, with an entry pre-entered after today", () => {
  const today = "2026-12-09";
  const august = {
    incomeData: [
      point("2026-07-31", { "Income:Salary": "-3900.00" }, { USD: "-3900" }),
      point("2026-08-31", { "Income:Salary": "-4000.00" }, { USD: "-4000" }),
    ],
    expensesData: [
      point("2026-07-31", { "Expenses:Rent": "2000.00" }, { USD: "2000" }),
      point("2026-08-31", { "Expenses:Rent": "2100.00" }, { USD: "2100" }),
    ],
    netProfitData: [
      point("2026-07-31", {}, { USD: "-1900" }),
      point("2026-08-31", {}, { USD: "-1900" }),
    ],
  };
  // The statement runs on to the pre-entered entry through empty months.
  const through = (
    months: string[],
    last: string,
    groceries: Record<string, string>,
  ) => ({
    incomeData: [...august.incomeData, ...empty(...months, last)],
    expensesData: [
      ...august.expensesData,
      ...empty(...months),
      point(last, groceries, { USD: "1.23" }),
    ],
    netProfitData: [
      ...august.netProfitData,
      ...empty(...months),
      point(last, {}, { USD: "1.23" }),
    ],
  });
  const probe = { "Expenses:Food:Groceries": "1.23" };

  describe("dated later this month (2026-12-13)", () => {
    const whole = through(
      ["2026-09-30", "2026-10-31", "2026-11-30"],
      "2026-12-31",
      probe,
    );
    // Something is scheduled this month, so this month is read to today: one
    // empty point dated today, as production answered.
    const asRun = withMonthToDateStatement(
      whole,
      {
        incomeData: empty(today),
        expensesData: empty(today),
        netProfitData: empty(today),
      },
      today,
    )!;

    it("shows August under the note on 1M", () => {
      const r = report(asRun, "1M", today, "2026-08");
      expect(r.anchor).toBe("2026-08");
      expect(r.note).toBe("2026-08");
      expect(r.chart.months).toEqual(["2026-08"]);
      expect(r.chart.income).toEqual([4000]);
      expect(r.chart.expense).toEqual([2100]);
      expect(r.expenses.total).toBe(2100);
      expect(r.income.total).toBe(4000);
    });

    it("ends 6M on August too", () => {
      const r = report(asRun, "6M", today, "2026-08");
      expect(r.note).toBe("2026-08");
      expect(r.chart.months).toEqual(["2026-07", "2026-08"]);
    });

    it("keeps the entry's month in ALL", () => {
      // ALL reads the whole month (w21/671).
      const r = report(whole, "ALL", today, "2026-08");
      expect(r.note).toBe(null);
      expect(r.chart.months.at(-1)).toBe("2026-12");
      expect(r.expenses.total).toBe(4101.23);
    });

    it("used the empty current month without the latest-entry read", () => {
      // The fallback until the read lands, and the bug it replaces.
      const r = report(asRun, "1M", today, null);
      expect(r.anchor).toBe("2026-12");
      expect(r.note).toBe(null);
    });
  });

  describe("dated next month (2027-01-13)", () => {
    const whole = through(
      ["2026-09-30", "2026-10-31", "2026-11-30", "2026-12-31"],
      "2027-01-31",
      probe,
    );

    it("shows August under the note on 1M and 3M", () => {
      const oneMonth = report(whole, "1M", today, "2026-08");
      expect(oneMonth.note).toBe("2026-08");
      expect(oneMonth.chart.months).toEqual(["2026-08"]);
      expect(oneMonth.expenses.total).toBe(2100);
      const threeMonths = report(whole, "3M", today, "2026-08");
      expect(threeMonths.chart.months).toEqual(["2026-07", "2026-08"]);
    });

    it("keeps the entry's month in ALL", () => {
      const r = report(whole, "ALL", today, "2026-08");
      expect(r.chart.months.at(-1)).toBe("2027-01");
    });
  });
});

describe("an active ledger with rent pre-entered for later this month", () => {
  // 3 December: the last entry is 28 November, the rent is on the 15th.
  const today = "2026-12-03";
  const whole = {
    incomeData: [
      point("2026-11-30", { "Income:Salary": "-5000.00" }),
      ...empty("2026-12-31"),
    ],
    expensesData: [
      point("2026-11-30", { "Expenses:Food": "300.00" }, { USD: "300" }),
      point("2026-12-31", { "Expenses:Rent": "1500.00" }, { USD: "1500" }),
    ],
    netProfitData: [point("2026-11-30"), point("2026-12-31")],
  };
  const asRun = withMonthToDateStatement(
    whole,
    {
      incomeData: empty(today),
      expensesData: empty(today),
      netProfitData: empty(today),
    },
    today,
  )!;

  it("shows November under the note", () => {
    const r = report(asRun, "1M", today, "2026-11");
    expect(r.anchor).toBe("2026-11");
    expect(r.note).toBe("2026-11");
    expect(r.chart.months).toEqual(["2026-11"]);
    expect(r.expenses.total).toBe(300);
  });
});

describe("a ledger with entries this month and next month's rent (w21/166)", () => {
  const today = "2026-10-21";
  const whole = {
    incomeData: [] as Point[],
    expensesData: [
      point("2026-09-30", { "Expenses:Bus": "10.00" }, { USD: "10" }),
      point("2026-10-31", { "Expenses:Bus": "40.00" }, { USD: "40" }),
      point("2026-11-30", { "Expenses:Rent": "1500.00" }, { USD: "1500" }),
    ],
    netProfitData: [] as Point[],
  };

  it("keeps 1M on this month with no note", () => {
    const r = report(whole, "1M", today, "2026-10");
    expect(r.anchor).toBe("2026-10");
    expect(r.note).toBe(null);
    expect(r.chart.months).toEqual(["2026-10"]);
    expect(r.expenses.total).toBe(40);
  });
});

describe("the latest-entry read", () => {
  it("asks for the newest posting dated by today", () => {
    expect(latestEntryThroughBql("2026-12-09")).toBe(
      "SELECT date WHERE date <= 2026-12-09 ORDER BY date DESC LIMIT 1",
    );
  });

  it("reads the month of its one row, and nothing from no row", () => {
    expect(latestEntryMonth({ rows: [["2026-08-28"]] })).toBe("2026-08");
    expect(latestEntryMonth({ rows: [] })).toBe(null);
    expect(latestEntryMonth({ rows: [[null]] })).toBe(null);
    expect(latestEntryMonth(null)).toBe(null);
    expect(latestEntryMonth(undefined)).toBe(null);
  });

  it("never moves the anchor past the statement or the current month", () => {
    const statement = [{ date: "2026-09-30", balance: {} }];
    expect(selectStatementAnchorMonth("2026-12", "2026-11", statement)).toBe(
      "2026-09",
    );
    expect(selectStatementAnchorMonth("2026-08", "2026-08", statement)).toBe(
      "2026-08",
    );
  });

  it("is what Reports anchors every card on", () => {
    const screen = fs
      .readFileSync(
        path.join(__dirname, "..", "..", "reports-screen.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    for (const wiring of [
      "useLatestEntryMonth(ledgerId,today,Boolean(guest))",
      "selectStatementAnchorMonth(currentMonth,latestEntryMonth,",
      "timeRange,anchorMonth,),[currency,stmt,timeRange,anchorMonth]",
      '"expenses",anchorMonth,)',
      '"income",anchorMonth,)',
      "anchorMonth={anchorMonth}",
      "latestEntryRefetch(),",
    ]) {
      expect(screen.includes(wiring)).toBe(true);
    }
  });
});
