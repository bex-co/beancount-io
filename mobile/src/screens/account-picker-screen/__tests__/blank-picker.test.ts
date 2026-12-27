import {
  AccountCreated,
  SelectedAccount,
} from "../../../common/globalFnFactory";
import { openPicker } from "./fixtures/open-picker";

// w23-routine/520: a budget takes Income and Expenses accounts only, yet its
// picker asked whether the ledger had any account at all. One bank account left
// it on "No matching accounts" with nothing typed, no reason and no way on.
const TODAY = "2026-12-25";
const BANK = { account: "Assets:Checking", openedAt: "2026-01-01" };
const CARD = { account: "Liabilities:Card", openedAt: "2026-01-01" };
const RENT = {
  account: "Expenses:Rent",
  openedAt: "2026-01-01",
  closedAt: "2026-06-30",
};
const FOOD = { account: "Expenses:Food", openedAt: "2027-03-01" };
const SALARY = { account: "Income:Salary", openedAt: "2027-02-01" };

type Directive = { account: string; openedAt: string; closedAt?: string };

const pick = (
  type: string,
  directives: Directive[],
  options: Partial<Parameters<typeof openPicker>[0]> & { on?: string } = {},
) =>
  openPicker({
    accounts: directives.map(({ account }) => account),
    directives,
    params: { type, entryDate: options.on ?? TODAY },
    ...options,
  });

const says = (picker: ReturnType<typeof pick>) => {
  const { says: text, row } = picker.empty();
  return [text, row];
};

// w23-routine/542: the picker had no row for it on any day after the close.
describe("an account opened again after its close", () => {
  const opens = [
    { ...RENT, openedAt: "2026-09-01", closedAt: undefined },
    RENT,
    BANK,
  ];
  const picker = (type: string, on: string) =>
    openPicker({
      accounts: [BANK.account, RENT.account],
      directives: opens,
      params: { type, entryDate: on },
    });

  it("is offered on a day it is open, and once", () => {
    for (const on of [TODAY, "2026-09-01", "2026-06-30", "2026-03-15"]) {
      expect([on, ...picker("expense", on).rows()]).toEqual([
        on,
        BANK.account,
        RENT.account,
      ]);
    }
  });

  it("is not offered between its opens, and says so when searched for", () => {
    expect(picker("expense", "2026-07-15").rows()).toEqual([BANK.account]);
    expect(says(picker("budget", "2026-07-15"))).toEqual([
      "accountPickerBudgetOpensLater 2026-09-01",
      undefined,
    ]);
  });
});

describe("a budget's picker with nothing to offer", () => {
  it("says the ledger has no income or expense account, and opens one", () => {
    expect(says(pick("budget", [BANK, CARD]))).toEqual([
      "accountPickerNoBudgetAccounts",
      "openAccount",
    ]);
  });

  it("says none is open that day when they are all closed by then", () => {
    expect(says(pick("budget", [BANK, RENT]))).toEqual([
      "accountPickerNoBudgetAccountOpen 2026-12-25",
      "openAccount",
    ]);
    // Closed only after today: true on the budget's date, not on today's.
    const closing = { ...RENT, closedAt: "2026-12-31" };
    expect(pick("budget", [BANK, closing]).rows()).toEqual([
      "Expenses",
      "Expenses:Rent",
    ]);
    expect(says(pick("budget", [BANK, closing], { on: "2027-01-01" }))).toEqual(
      ["accountPickerNoBudgetAccountOpen 2027-01-01", "openAccount"],
    );
  });

  it("names the day the next one opens, whatever else is open or closed", () => {
    const later = ["accountPickerBudgetOpensLater 2027-02-01", undefined];
    expect(says(pick("budget", [BANK, FOOD, SALARY]))).toEqual(later);
    expect(says(pick("budget", [BANK, RENT, FOOD, SALARY]))).toEqual(later);
    // Not the bank account's day: on it the picker would still be blank.
    const bank = { ...BANK, openedAt: "2027-01-15" };
    expect(says(pick("budget", [bank, FOOD, SALARY]))).toEqual(later);
    // Changing the date as told lists it.
    expect(
      pick("budget", [BANK, FOOD, SALARY], { on: "2027-02-01" }).rows(),
    ).toEqual(["Income", "Income:Salary"]);
  });

  it("goes by the ledger's own root names", () => {
    const roots = { income: "Ingresos", expenses: "Gastos" };
    const bank = { ...BANK, account: "Activos:Banco" };
    expect(says(pick("budget", [bank], { roots }))).toEqual([
      "accountPickerNoBudgetAccounts",
      "openAccount",
    ]);
    const food = { ...RENT, account: "Gastos:Comida" };
    expect(says(pick("budget", [bank, food], { roots }))).toEqual([
      "accountPickerNoBudgetAccountOpen 2026-12-25",
      "openAccount",
    ]);
    // Another root called Expenses is not the ledger's expenses.
    expect(says(pick("budget", [RENT], { roots }))).toEqual([
      "accountPickerNoBudgetAccounts",
      "openAccount",
    ]);
  });

  it("gives a reader the reason without the row", () => {
    const canWrite = false;
    expect(says(pick("budget", [BANK, CARD], { canWrite }))).toEqual([
      "accountPickerNoBudgetAccounts",
      undefined,
    ]);
    expect(says(pick("budget", [BANK, RENT], { canWrite }))).toEqual([
      "accountPickerNoBudgetAccountOpen 2026-12-25",
      undefined,
    ]);
  });

  it("still calls a ledger with no accounts at all just that", () => {
    expect(says(pick("budget", []))).toEqual([
      "accountPickerNoAccounts",
      "openAccount",
    ]);
  });

  it("opens an expense account on the budget's date and hands it back", () => {
    const pushed: { pathname: string; params: object }[] = [];
    const picked: string[] = [];
    SelectedAccount.setFn((account: string) => picked.push(account));
    pick("budget", [BANK, CARD], {
      on: "2027-01-01",
      onPush: (route) => pushed.push(route),
    })
      .empty()
      .press();
    expect(pushed).toEqual([
      {
        pathname: "/(app)/open-account",
        params: {
          ledger: "alice/books",
          prefill: "",
          prefillRoot: "Expenses",
          openDate: "2027-01-01",
          purpose: "budget",
        },
      },
    ]);
    AccountCreated.getFn()?.("Expenses:Food");
    expect(picked).toEqual(["Expenses:Food"]);
  });

  // The chip of a root whose last account closed under it: others are open.
  it("claims nothing for a root chip with no accounts left", () => {
    const picker = pick("budget", [BANK, { ...FOOD, openedAt: "2026-01-01" }]);
    picker.chip("Income");
    expect(says(picker)).toEqual(["accountPickerNoResults", undefined]);
  });

  // "Відкрити рахунок" lost its second word at AX2 on one line.
  it("lets the row's own words wrap, and a typed name keep one line", () => {
    const picker = pick("budget", [BANK]);
    expect(picker.empty().rowLines).toBe(2);
    picker.type("gym");
    expect(picker.empty().rowLines).toBe(1);
  });

  it("answers a typed name as before", () => {
    for (const ledger of [
      [BANK, CARD],
      [BANK, RENT],
      [BANK, FOOD],
    ]) {
      const picker = pick("budget", ledger);
      picker.type("gym");
      expect(says(picker)).toEqual([
        "accountPickerNoResults",
        "accountPickerCreate gym",
      ]);
    }
  });
});

describe("the other pickers with nothing to offer", () => {
  it("leave a posting's as it was", () => {
    for (const type of ["posting", "assets", "expenses"]) {
      expect(pick(type, [BANK, CARD]).rows()).toEqual([
        "Assets:Checking",
        "Liabilities:Card",
      ]);
      expect(says(pick(type, [FOOD, SALARY]))).toEqual([
        "accountPickerOpenLater 2027-02-01",
        undefined,
      ]);
      expect(says(pick(type, [RENT]))).toEqual([
        "accountPickerNoResults",
        undefined,
      ]);
      expect(says(pick(type, []))).toEqual([
        "accountPickerNoAccounts",
        "openAccount",
      ]);
    }
  });

  it("leave a filter's as it was: closed and later accounts, never Create", () => {
    expect(pick("filter", [RENT, FOOD]).rows()).toEqual([
      "Expenses:Food",
      "Expenses:Rent",
    ]);
    expect(says(pick("filter", []))).toEqual([
      "accountPickerNoAccounts",
      undefined,
    ]);
    const picker = pick("filter", [BANK]);
    picker.type("gym");
    expect(says(picker)).toEqual(["accountPickerNoResults", undefined]);
  });
});
