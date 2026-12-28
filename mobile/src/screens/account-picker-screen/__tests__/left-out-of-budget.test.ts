import { AccountCreated } from "../../../common/globalFnFactory";
import { openPicker } from "./fixtures/open-picker";

// w23-routine/521: a budget takes Income and Expenses accounts only (w21/304),
// but its picker created whatever root was typed, and called `Assets:Savings`
// "No matching accounts" without a reason.
const ONLY = "budgetAccountsOnly";
const NONE = "accountPickerNoResults";
const create = (name: string) => `accountPickerCreate ${name}`;

const LEDGER = [
  "Assets:Checking",
  "Assets:Savings",
  "Assets:Gifts",
  "Assets:Current",
  "Assets:工行储蓄",
  "Liabilities:Visa",
  "Liabilities:CreditCard",
  "Income:Salary",
  "Expenses:Food",
  "Expenses:Gifts",
  "Expenses:Vehicle:Insurance",
];

const open = (options: Partial<Parameters<typeof openPicker>[0]> = {}) =>
  openPicker({
    accounts: LEDGER,
    params: { type: "budget", entryDate: "2026-12-25" },
    ...options,
  });

/** What a search shows: its rows, what is said, and the Create row if any. */
const search = (picker: ReturnType<typeof open>, text: string) => {
  picker.type(text);
  const rows = picker.rows();
  if (rows.length > 0) return { rows, footer: picker.footer() };
  const { says, row } = picker.empty();
  return { rows, says, row };
};

const empty = (says: string, row?: string) => ({ rows: [], says, row });

describe("a name typed into a budget's picker under another root", () => {
  it("gets the reason and no Create, however the root is written", () => {
    const picker = open();
    for (const text of [
      "liabilities:amex",
      "Liabilities:Amex",
      "LIABILITIES:AMEX",
      " assets : rainy day ",
      "assets:savings",
      "equity:opening",
      "liabilities:",
      "liabilities",
      "Equity",
    ]) {
      expect([text, search(picker, text)]).toEqual([text, empty(ONLY)]);
    }
  });

  it("gets it under results that only hold the letters, too", () => {
    // e-q-u-i-t-y in Expenses:Equipment:Toys.
    const picker = open({ accounts: ["Expenses:Equipment:Toys"] });
    expect(search(picker, "equity")).toEqual({
      rows: ["Expenses:Equipment:Toys"],
      footer: [ONLY],
    });
  });

  it("does not hand the name to Open Account", () => {
    const pushed: unknown[] = [];
    const picker = open({ onPush: (route) => pushed.push(route) });
    picker.type("liabilities:amex");
    picker.empty().press();
    expect(pushed).toEqual([]);
  });

  it("goes by the ledger's own root names", () => {
    const picker = open({
      accounts: ["Activos:Ahorros", "Pasivos:Visa", "Gastos:Comida"],
      roots: {
        assets: "Activos",
        liabilities: "Pasivos",
        equity: "Patrimonio",
        income: "Ingresos",
        expenses: "Gastos",
      },
    });
    expect(search(picker, "pasivos:amex")).toEqual(empty(ONLY));
    expect(search(picker, "ahorros")).toEqual(empty(ONLY, create("ahorros")));
    expect(search(picker, "gastos:viajes")).toEqual(
      empty(NONE, create("gastos:viajes")),
    );
    expect(search(picker, "comida")).toEqual({
      rows: ["Gastos:Comida"],
      footer: [],
    });
  });

  // "Change the date to use it" would be untrue of a card.
  it("is not told of a day it closed or opens", () => {
    const directives = [
      { account: "Expenses:Food", openedAt: "2026-01-01" },
      {
        account: "Liabilities:Old",
        openedAt: "2026-01-01",
        closedAt: "2026-06-30",
      },
      { account: "Assets:Later", openedAt: "2027-02-01" },
    ];
    const picker = open({
      accounts: directives.map(({ account }) => account),
      directives,
    });
    expect(search(picker, "liabilities:old")).toEqual(empty(ONLY));
    expect(search(picker, "assets:later")).toEqual(empty(ONLY));
    expect(search(picker, "later")).toEqual(empty(ONLY, create("later")));
  });
});

describe("a search in a budget's picker for an account it leaves out", () => {
  it("says why, and still creates an income or expense account of that name", () => {
    const pushed: { params: object }[] = [];
    const picker = open({ onPush: (route) => pushed.push(route) });
    for (const text of [
      "savings",
      "SAV",
      "liab",
      "credit card",
      "card",
      "liab:visa",
      "储蓄",
    ]) {
      expect([text, search(picker, text)]).toEqual([
        text,
        empty(ONLY, create(text)),
      ]);
    }
    picker.type("savings");
    picker.empty().press();
    expect(pushed.map(({ params }) => params)).toEqual([
      {
        ledger: "alice/books",
        prefill: "Savings",
        prefillRoot: "Expenses",
        openDate: "2026-12-25",
        purpose: "budget",
      },
    ]);
    AccountCreated.deleteFn();
  });

  it("says it under results that only hold the letters", () => {
    const picker = open();
    // v-i-s-a in Expenses:Vehicle:Insurance.
    expect(search(picker, "visa")).toEqual({
      rows: ["Expenses:Vehicle:Insurance"],
      footer: [ONLY, create("visa")],
    });
  });

  it("tells a reader why, without the row", () => {
    const picker = open({ canWrite: false });
    expect(search(picker, "savings")).toEqual(empty(ONLY));
    expect(search(picker, "visa")).toEqual({
      rows: ["Expenses:Vehicle:Insurance"],
      footer: [ONLY],
    });
  });

  it("says nothing of it when the picker offers the name", () => {
    const picker = open();
    expect(search(picker, "gifts")).toEqual({
      rows: ["Expenses:Gifts"],
      footer: [],
    });
    expect(search(picker, "gif")).toEqual({
      rows: ["Expenses:Gifts"],
      footer: [create("gif")],
    });
  });

  it("lets the day an expense account closed or opens come first", () => {
    const directives = [
      { account: "Assets:Rent-Deposit", openedAt: "2026-01-01" },
      {
        account: "Expenses:Rent",
        openedAt: "2026-01-01",
        closedAt: "2026-06-30",
      },
    ];
    const picker = open({
      accounts: directives.map(({ account }) => account),
      directives,
    });
    expect(search(picker, "rent")).toEqual(empty(NONE));
  });
});

describe("any other search in a budget's picker", () => {
  it("creates a new name as before", () => {
    const picker = open();
    for (const text of [
      "travel",
      "expenses:travel",
      "EXPENSES:Travel",
      "income:bonus",
      // Not a word of Assets:Current, only inside one.
      "rent",
      // One word of Liabilities:CreditCard, not both.
      "credit union",
    ]) {
      expect([text, search(picker, text)]).toEqual([
        text,
        empty(NONE, create(text)),
      ]);
    }
    // No word at all.
    expect(search(open({ accounts: ["Assets:Savings"] }), "-")).toEqual(
      empty(NONE, create("-")),
    );
  });

  it("does not call a closed expense account one a budget cannot be on", () => {
    const directives = [
      {
        account: "Expenses:Rent:Flat",
        openedAt: "2026-01-01",
        closedAt: "2026-06-30",
      },
    ];
    const picker = open({ accounts: ["Expenses:Rent:Flat"], directives });
    expect(search(picker, "flat")).toEqual(empty(NONE, create("flat")));
  });
});

describe("the other pickers", () => {
  it("offer and create accounts under any root", () => {
    for (const type of ["posting", "assets", "expenses"]) {
      const pushed: { params: object }[] = [];
      const picker = open({
        params: { type, entryDate: "2026-12-25" },
        onPush: (route) => pushed.push(route),
      });
      expect(search(picker, "savings").rows).toEqual(["Assets:Savings"]);
      expect(search(picker, "liabilities:amex")).toEqual(
        empty(NONE, create("liabilities:amex")),
      );
      picker.empty().press();
      expect(pushed.map(({ params }) => "purpose" in params)).toEqual([false]);
      AccountCreated.deleteFn();
    }
    const filter = open({ params: { type: "filter" } });
    expect(search(filter, "savings").rows).toEqual(["Assets:Savings"]);
    expect(search(filter, "liabilities:amex")).toEqual(empty(NONE));
  });
});
