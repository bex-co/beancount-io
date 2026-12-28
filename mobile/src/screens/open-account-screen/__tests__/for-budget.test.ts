import { openForm } from "./fixtures/open-form";

// w23-routine/521: opened from Add Budget, the form still offered every account
// type, and the budget it came back to took a card or a savings account.
const ONLY = "Budgets apply only to income and expense accounts.";
const plain = (texts: string[]) =>
  texts.map((text) => text.replace(/\u200b/g, ""));
const forBudget = (
  prefill: string,
  params: Record<string, string> = {},
  roots = {},
) => openForm(prefill, [], { purpose: "budget", ...params }, roots);

describe("Open Account for a budget", () => {
  it("offers the two types a budget takes, and opens one", async () => {
    const form = forBudget("Travel");
    expect(form.types()).toEqual(["Income", "Expenses"]);
    expect(form.root()).toBe("Expenses:");
    form.chooseType("Income");
    expect(plain(form.preview())).toEqual(["Will be created as Income:Travel"]);
    await form.pressDone();
    expect(form.sent.map(({ account }) => account)).toEqual(["Income:Travel"]);
  });

  it("holds a name pasted under another root, and says why", async () => {
    const form = forBudget("");
    for (const text of ["Assets:", "Assets:Rainy", "liabilities:Visa"]) {
      form.typeName(text);
      expect([text, form.notices()]).toEqual([text, [ONLY]]);
      expect(form.preview()).toEqual([]);
      expect(form.canSubmit()).toBe(false);
    }
    await form.pressDone();
    expect(form.sent).toEqual([]);
    form.chooseType("Expenses");
    expect(form.notices()).toEqual([]);
    expect(form.canSubmit()).toBe(true);
  });

  it("says that rather than that the account is already open", () => {
    const form = openForm("", ["Assets:Bank", "Expenses:Food"], {
      purpose: "budget",
    });
    form.typeName("Assets:Bank");
    expect(form.notices()).toEqual([ONLY]);
    form.typeName("Expenses:Food");
    expect(plain(form.notices())).toEqual([
      "Expenses:Food is already open in this ledger.",
    ]);
  });

  it("goes by the ledger's own root names", () => {
    const roots = {
      assets: "Activos",
      liabilities: "Pasivos",
      equity: "Patrimonio",
      income: "Ingresos",
      expenses: "Gastos",
    };
    const form = forBudget("Viajes", {}, roots);
    expect(form.types()).toEqual(["Income", "Expenses"]);
    expect(form.root()).toBe("Gastos:");
    expect(form.canSubmit()).toBe(true);
    form.typeName("Activos:Banco");
    expect(form.notices()).toEqual([ONLY]);
  });

  it("is not got round by the rest of the link", () => {
    for (const prefillRoot of ["Assets", "Liabilities", "Nonsense"]) {
      const form = forBudget("Rainy", { prefillRoot });
      expect(form.root()).toBe("Expenses:");
      expect(form.canSubmit()).toBe(true);
    }
    const form = forBudget("Assets:Rainy");
    expect(form.notices()).toEqual([ONLY]);
    expect(form.canSubmit()).toBe(false);
  });
});

describe("Open Account from anywhere else", () => {
  it("offers and opens all five types", () => {
    const links: Record<string, string>[] = [{}, { purpose: "other" }];
    for (const params of links) {
      const form = openForm("", [], { prefillRoot: "Nonsense", ...params });
      expect(form.root()).toBe("Assets:");
      expect(form.types()).toEqual([
        "Assets",
        "Liabilities",
        "Equity",
        "Income",
        "Expenses",
      ]);
      form.typeName("Liabilities:Visa");
      expect(form.notices()).toEqual([]);
      expect(form.canSubmit()).toBe(true);
    }
  });
});
