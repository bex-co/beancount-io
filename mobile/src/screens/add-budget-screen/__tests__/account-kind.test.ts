import { openForm } from "./fixtures/budget-form";

// w23-routine/521: the form took whatever account came back to it. A link to the
// picker or to Open Account resets the one the budget opened in place: it then
// offers every account, and hands its pick to the same receiver.
describe("the account that comes back to Add Budget", () => {
  it("is taken when a budget may be on it", () => {
    for (const account of ["Expenses", "Expenses:Travel", "Income:Salary"]) {
      const form = openForm();
      form.pickAccount(account);
      expect([form.account(), form.errors()]).toEqual([account, []]);
    }
  });

  it("is refused with the reason when it is not, keeping the one chosen", () => {
    const form = openForm();
    form.pickAccount("Expenses:Travel");
    for (const account of ["Liabilities:Visa", "Assets:Savings", "Equity:X"]) {
      form.pickAccount(account);
      expect(form.account()).toBe("Expenses:Travel");
      expect(form.errors()).toEqual(["budgetAccountsOnly"]);
    }
    form.pickAccount("Income:Salary");
    expect([form.account(), form.errors()]).toEqual(["Income:Salary", []]);
  });

  it("goes by the ledger's own root names", () => {
    const form = openForm({
      roots: { income: "Ingresos", expenses: "Gastos" },
    });
    form.pickAccount("Gastos:Viajes");
    expect(form.account()).toBe("Gastos:Viajes");
    form.pickAccount("Activos:Ahorros");
    expect(form.account()).toBe("Gastos:Viajes");
  });
});
