/**
 * w1/455: a budget on the ledger's income root (`name_income`) is a target to
 * earn whatever its sign. Add Budget stores one negative (w4/039, w21/302),
 * but a line written by hand or by `bea add custom` before w1/454 is positive,
 * and the app read it by its sign as a spending cap: a 4,000 month against a
 * 5,000 salary target was "Below target" in green, its actual -4,000.
 */
import fs from "fs";
import path from "path";
import {
  groupBudgetEntries,
  groupDirection,
  type BudgetEntry,
} from "../budget-selectors";
import { selectBudgetPanelRows } from "../../../home-screen/selectors/select-budget-panel";
import { DirectiveType } from "../../../transactions-screen/types";

function target(account: string, date: string, number: string): BudgetEntry {
  return {
    date,
    entry_hash: `${account}-${date}`,
    directive_type: DirectiveType.CUSTOM,
    type: "budget",
    values: [account, "monthly", { number, currency: "USD" }],
  };
}

const groupOf = (entries: BudgetEntry[], incomeRoot?: string) =>
  groupBudgetEntries(entries, "2026-01-31", incomeRoot)[0];

/**
 * January as the Home panel reads it once the month is over, so its verdict is
 * final: 4,000.00 earned (income is negative). On the 31st it is still in
 * progress (w23-routine/315).
 */
const january = (entries: BudgetEntry[], incomeRoot = "Income") =>
  selectBudgetPanelRows(
    [
      {
        group: groupOf(entries, incomeRoot),
        actual: "-4000.00",
        periodEnd: "2026-01-31",
      },
    ],
    3,
    "2026-02-01",
  )[0];

describe("a budget on the income root", () => {
  it("reads a positive target as one to earn, as Add Budget stores it", () => {
    const group = groupOf(
      [target("Income:Salary", "2026-01-01", "5000.00")],
      "Income",
    );
    expect(groupDirection(group)).toBe(-1);
    expect(group.income).toBe(true);
    expect(group.amount).toBe("-5000.00 USD");
    expect(group.value).toBe(-5000);
    expect(group.budgetHistory.map((entry) => entry.amount)).toEqual([
      "-5000.00 USD",
    ]);
  });

  it("judges a positive target missed when the month earned less", () => {
    const row = january([target("Income:Salary", "2026-01-01", "5000.00")]);
    expect(row.income).toBe(true);
    expect(row.budgetExact).toBe("5000.00");
    expect(row.actualExact).toBe("4000.00");
    expect(row.status).toBe("below");
    expect(row.favorable).toBe(false);
  });

  it("reads the negative target Add Budget stores the same way", () => {
    const row = january([target("Income:Salary", "2026-01-01", "-5000.00")]);
    expect(row.budgetExact).toBe("5000.00");
    expect(row.actualExact).toBe("4000.00");
    expect(row.favorable).toBe(false);
  });

  it("prorates a positive line and a later negative one as one target", () => {
    const row = january([
      target("Income:Salary", "2026-01-01", "5000.00"),
      target("Income:Salary", "2026-01-16", "-5000.00"),
    ]);
    expect(row.budgetExact).toBe("5000.00");
    expect(row.favorable).toBe(false);
  });

  it("marks a positive target met when the month earned more", () => {
    const row = january([target("Income:Salary", "2026-01-01", "3500")]);
    expect(row.status).toBe("above");
    expect(row.favorable).toBe(true);
  });

  it("keeps a zero target on the income root an income target", () => {
    const group = groupOf(
      [target("Income:Salary", "2026-01-01", "0")],
      "Income",
    );
    expect(group.amount).toBe("0 USD");
    expect(groupDirection(group)).toBe(-1);
  });

  it("reads the ledger's own income root, not the literal Income", () => {
    expect(
      groupDirection(
        groupOf([target("Revenue:Salary", "2026-01-01", "5000")], "Revenue"),
      ),
    ).toBe(-1);
    expect(
      groupDirection(
        groupOf([target("Income:Salary", "2026-01-01", "5000")], "Revenue"),
      ),
    ).toBe(1);
    expect(
      groupDirection(
        groupOf([target("IncomeTax:Refund", "2026-01-01", "5000")], "Income"),
      ),
    ).toBe(1);
  });

  it("leaves any other budget as written", () => {
    const group = groupOf(
      [target("Expenses:Food", "2026-01-01", "300.00")],
      "Income",
    );
    expect(group.income).toBe(undefined);
    expect(group.amount).toBe("300.00 USD");
    expect(groupDirection(group)).toBe(1);
  });

  it("lets the sign decide when the root is not known", () => {
    const positive = groupOf([target("Income:Salary", "2026-01-01", "5000")]);
    expect(positive.amount).toBe("5000 USD");
    expect(groupDirection(positive)).toBe(1);
    expect(
      groupDirection(groupOf([target("Income:Salary", "2026-01-01", "-5000")])),
    ).toBe(-1);
  });
});

describe("the budget groups both screens read", () => {
  // The hook needs the native runtime, so its wiring is checked on its source.
  it("are grouped by the ledger's own income root", () => {
    const hook = fs
      .readFileSync(
        path.join(__dirname, "..", "..", "hooks", "use-budget-groups.ts"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      hook.includes(
        "readContext?.getLedger.options.nameIncome||DEFAULT_INCOME_ROOT;",
      ),
    ).toBe(true);
    expect(
      hook.includes(
        "today,incomeRoot,needsFiscalYear?fiscalYearEnd:undefined,),",
      ),
    ).toBe(true);
  });
});
