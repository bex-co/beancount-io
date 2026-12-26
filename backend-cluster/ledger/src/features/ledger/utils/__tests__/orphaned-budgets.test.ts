import { orphanedBudgets, unopenedBudgetAccount } from "../orphaned-budgets";

// w31-routine/170: an entry edit or delete that drops the only `open` a budget relies
// on read as clean, because bean-check never reads a `custom "budget"`
// account.
const GROCERIES = "2026-01-01 open Expenses:Food:Groceries USD";
const COFFEE = "2026-01-01 open Expenses:Food:Coffee USD";
const BUDGET = (account: string, date = "2026-09-01") =>
  `${date} custom "budget" ${account} "monthly" 500.00 USD`;
const ORPHANED =
  "budget account Expenses:Food:Groceries is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee";
const at = (filename: string, lineno: number, message = ORPHANED) => ({
  message,
  source: { filename, lineno },
});

/** main.bean includes the opens and the budgets; budgets.bean:2 budgets groceries. */
function ledger(files: Record<string, string> = {}): Record<string, string> {
  return {
    "main.bean": 'include "accounts.bean"\ninclude "budgets.bean"\n',
    "accounts.bean": `${GROCERIES}\n${COFFEE}\n`,
    "budgets.bean": `* Budgets\n${BUDGET("Expenses:Food:Groceries")}\n`,
    ...files,
  };
}

/** `before` with `changes` written, and the paths they touch. */
function write(
  before: Record<string, string>,
  changes: Record<string, string>,
): [Record<string, string>, Record<string, string>, string, string[]] {
  return [before, { ...before, ...changes }, "main.bean", Object.keys(changes)];
}

describe("orphanedBudgets", () => {
  it("names a budget whose account loses its only open, at its line in the files the write leaves", () => {
    expect(
      orphanedBudgets(...write(ledger(), { "accounts.bean": `${COFFEE}\n` })),
    ).toEqual([at("budgets.bean", 2)]);
  });

  it("names it in the file the open leaves too, and the account opened instead as the nearest", () => {
    const before = ledger({
      "accounts.bean": `${GROCERIES}\n${COFFEE}\n${BUDGET("Expenses:Food:Groceries")}\n`,
      "budgets.bean": "",
    });
    const renamed = GROCERIES.replace("Groceries", "Grocery");
    expect(
      orphanedBudgets(
        ...write(before, {
          "accounts.bean": `${renamed}\n${COFFEE}\n${BUDGET("Expenses:Food:Groceries")}\n`,
        }),
      ),
    ).toEqual([at("accounts.bean", 3, `${ORPHANED}, Expenses:Food:Grocery`)]);
  });

  it("names every budget left on the account, and on a parent with no opened account under it", () => {
    const before = ledger({
      "budgets.bean": [
        BUDGET("Expenses:Food:Groceries"),
        BUDGET("Expenses:Food:Groceries", "2026-10-01"),
        BUDGET("Expenses:Food"),
        "",
      ].join("\n"),
      "accounts.bean": `${GROCERIES}\n`,
    });
    const errors = orphanedBudgets(...write(before, { "accounts.bean": "" }));
    expect(errors.map(({ source }) => source)).toEqual([
      { filename: "budgets.bean", lineno: 1 },
      { filename: "budgets.bean", lineno: 2 },
      { filename: "budgets.bean", lineno: 3 },
    ]);
    expect(errors[2]?.message).toBe(
      "budget account Expenses:Food is not opened in this ledger, nor is any account under it",
    );
  });

  it("passes a write that keeps the open, re-dated or with other currencies", () => {
    for (const kept of [
      GROCERIES.replace("2026-01-01", "2025-12-01"),
      `${GROCERIES},EUR`,
      `${GROCERIES} ; groceries`,
    ]) {
      expect(
        orphanedBudgets(
          ...write(ledger(), { "accounts.bean": `${kept}\n${COFFEE}\n` }),
        ),
      ).toEqual([]);
    }
  });

  it("passes when another loaded file still opens the account", () => {
    const before = ledger({
      "main.bean": `include "accounts.bean"\ninclude "budgets.bean"\n${GROCERIES}\n`,
    });
    expect(
      orphanedBudgets(...write(before, { "accounts.bean": `${COFFEE}\n` })),
    ).toEqual([]);
  });

  it("names it when the other copy of the open sits in a file the ledger does not load", () => {
    const before = ledger({ "scratch.bean": `${GROCERIES}\n` });
    expect(
      orphanedBudgets(...write(before, { "accounts.bean": `${COFFEE}\n` })),
    ).toEqual([at("budgets.bean", 2)]);
  });

  it("passes when the write drops the budget with its open, or moves the open to another loaded file", () => {
    expect(
      orphanedBudgets(
        ...write(ledger(), {
          "accounts.bean": `${COFFEE}\n`,
          "budgets.bean": "* Budgets\n",
        }),
      ),
    ).toEqual([]);
    const before = ledger({
      "main.bean":
        'include "accounts.bean"\ninclude "budgets.bean"\ninclude "2026.bean"\n',
      "2026.bean": "",
    });
    expect(
      orphanedBudgets(
        ...write(before, {
          "accounts.bean": `${COFFEE}\n`,
          "2026.bean": `${GROCERIES}\n`,
        }),
      ),
    ).toEqual([]);
  });

  it("passes when an account under the budgeted parent stays opened", () => {
    const before = ledger({
      "budgets.bean": `${BUDGET("Expenses:Food")}\n`,
    });
    expect(
      orphanedBudgets(...write(before, { "accounts.bean": `${COFFEE}\n` })),
    ).toEqual([]);
  });

  it("leaves a budget that matched nothing before, or sits in a file the ledger does not load, as it was", () => {
    const before = ledger({
      "budgets.bean": `${BUDGET("Expenses:Food:Groceries")}\n${BUDGET("Expenses:Travel")}\n`,
      "scratch.bean": `${BUDGET("Expenses:Food:Groceries")}\n`,
    });
    expect(
      orphanedBudgets(...write(before, { "accounts.bean": `${COFFEE}\n` })),
    ).toEqual([at("budgets.bean", 1)]);
  });

  it("reads nothing past the written files when none of them loses an open", () => {
    const reads: string[] = [];
    const watched = (files: Record<string, string>) =>
      new Proxy(files, {
        get: (target, path: string) => {
          reads.push(path);
          return target[path];
        },
      });
    const before = ledger();
    const after = {
      ...before,
      "accounts.bean": `${GROCERIES}\n${COFFEE}\n2026-09-02 open Expenses:Food:Tea USD\n`,
    };
    expect(
      orphanedBudgets(watched(before), watched(after), "main.bean", [
        "accounts.bean",
      ]),
    ).toEqual([]);
    expect(reads).toEqual(["accounts.bean", "accounts.bean"]);
    // Once one does, the rest of the loaded ledger is read.
    reads.length = 0;
    after["accounts.bean"] = `${COFFEE}\n`;
    expect(
      orphanedBudgets(watched(before), watched(after), "main.bean", [
        "accounts.bean",
      ]),
    ).toEqual([at("budgets.bean", 2)]);
    expect(reads).toContain("budgets.bean");
  });

  it("reads opens and budgets as the slice writes split blocks: dates in any spelling, a byte-order mark, comments and strings", () => {
    const before = ledger({
      "accounts.bean": `\uFEFF2026/1/1 open Expenses:Food:Groceries USD\n${COFFEE}\n`,
      "budgets.bean": [
        '; 2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 1 USD',
        '2026-08-01 note Assets:Cash "multi',
        '2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 2 USD',
        'line"',
        '2026/9/1 custom "budget" Expenses:Food:Groceries "monthly" 3 USD',
        "",
      ].join("\n"),
    });
    expect(
      orphanedBudgets(...write(before, { "accounts.bean": `${COFFEE}\n` })),
    ).toEqual([at("budgets.bean", 5)]);
  });

  // w31-routine/450: stock reads a quoted first value as a string, and Fava
  // 1.31 keys the budget by its text, so the budget matches the account it
  // spells, each escape read as stock's lexer reads it.
  it("names a budget whose account is quoted", () => {
    const before = ledger({
      "budgets.bean": [
        BUDGET('"Expenses:Food:Groceries"'),
        '2026-09-01 custom "budget""Expenses:Food:Groc\\eries" "monthly" 1 USD',
        BUDGET('"Expenses:Food:Groceries\\t"'),
        BUDGET('"Expenses:Food"'),
        "",
      ].join("\n"),
    });
    expect(
      orphanedBudgets(...write(before, { "accounts.bean": `${COFFEE}\n` })),
    ).toEqual([at("budgets.bean", 1), at("budgets.bean", 2)]);
  });

  // w31-routine/551: tight spacing and escaped custom types (`custom"budget"`,
  // `custom "bud\get"`, `custom"budget"Expenses:Food:Groceries"monthly"`)
  // declare real Fava budgets too.
  it("names a budget written without spaces or with an escaped custom type", () => {
    const before = ledger({
      "budgets.bean": [
        '2026-09-01 custom"budget" Expenses:Food:Groceries "monthly" 1 USD',
        String.raw`2026-09-01 custom "bud\get" Expenses:Food:Groceries "monthly" 1 USD`,
        '2026-09-01 custom"budget"Expenses:Food:Groceries"monthly"1 USD',
        String.raw`2026-09-01 custom"bud\get""Expenses:Food:Groceries""monthly"1 USD`,
        String.raw`2026-09-01 custom "bud\nget" Expenses:Food:Groceries "monthly" 1 USD`,
        "",
      ].join("\n"),
    });
    expect(
      orphanedBudgets(...write(before, { "accounts.bean": `${COFFEE}\n` })),
    ).toEqual([
      at("budgets.bean", 1),
      at("budgets.bean", 2),
      at("budgets.bean", 3),
      at("budgets.bean", 4),
    ]);
  });

  // w31-routine/568: date-glued, indented, and recovered opens and budgets
  // are parsed by stock Beancount and rustledger and must be tracked here too.
  it("tracks date-glued, indented, and recovered opens and budgets (w31-routine/568)", () => {
    const before = ledger({
      "accounts.bean": `2026-01-01open Expenses:Food:Groceries USD\n${COFFEE}\n`,
      "budgets.bean": [
        '2026-09-01custom "budget" Expenses:Food:Groceries "monthly" 1 USD',
        "",
        '  2026-09-02 custom "budget" Expenses:Food:Groceries "monthly" 2 USD',
        "",
        'junk 2026-09-03 custom "budget" Expenses:Food:Groceries "monthly" 3 USD',
        "",
      ].join("\n"),
    });
    expect(
      orphanedBudgets(...write(before, { "accounts.bean": `${COFFEE}\n` })),
    ).toEqual([
      at("budgets.bean", 1),
      at("budgets.bean", 3),
      at("budgets.bean", 5),
    ]);
  });

  // The twin in backend-v2 (w31-routine/576) reads an open or budget on a
  // date no calendar day has as no directive at all, as stock refuses the
  // date; this side must read them alike, or a write that removes such an
  // open is refused for a budget that matched nothing before either.
  it("does not count an open on a date stock refuses as an open", () => {
    for (const date of [
      "2026-13-01",
      "2026-02-30",
      "2026-02-29",
      "02026-02-030",
      "10000-01-01",
      "0000-01-01",
    ]) {
      const before = ledger({
        "accounts.bean": `${date} open Expenses:Food:Groceries USD\n${COFFEE}\n`,
      });
      expect(
        orphanedBudgets(
          ...write(before, { "accounts.bean": `${COFFEE}\n` }),
        ),
      ).toEqual([]);
    }
  });

  it("does not count a budget on a date stock refuses as a budget", () => {
    const before = ledger();
    expect(
      orphanedBudgets(
        ...write(before, {
          "accounts.bean": `${COFFEE}\n`,
          "budgets.bean": `${BUDGET("Expenses:Food:Groceries", "2026-02-30")}\n`,
        }),
      ),
    ).toEqual([]);
  });

  it("still counts opens and budgets on extended zero-padded and leap-day dates", () => {
    for (const date of ["02026-01-01", "2026-001-002", "2028-02-29"]) {
      const before = ledger({
        "accounts.bean": `${date} open Expenses:Food:Groceries USD\n${COFFEE}\n`,
      });
      expect(
        orphanedBudgets(
          ...write(before, { "accounts.bean": `${COFFEE}\n` }),
        ),
      ).toEqual([at("budgets.bean", 2)]);
    }
  });
});

describe("unopenedBudgetAccount", () => {
  it("passes an opened account or a parent of one, and names up to three nearest accounts otherwise", () => {
    const opened = [
      "Expenses:Food:Coffee",
      "Expenses:Food:Tea",
      "Expenses:Food:Bakery",
      "Expenses:Food:Restaurants",
    ];
    expect(
      unopenedBudgetAccount("Expenses:Food:Coffee", opened),
    ).toBeUndefined();
    expect(unopenedBudgetAccount("Expenses:Food", opened)).toBeUndefined();
    expect(unopenedBudgetAccount("Expenses:Food:Groceries", opened)).toBe(
      "budget account Expenses:Food:Groceries is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Bakery, Expenses:Food:Coffee, Expenses:Food:Restaurants",
    );
    expect(unopenedBudgetAccount("Income:Salary", opened)).toBe(
      "budget account Income:Salary is not opened in this ledger, nor is any account under it",
    );
  });
});
