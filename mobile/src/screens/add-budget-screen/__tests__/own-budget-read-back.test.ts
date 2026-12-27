import { budgetSince, openForm } from "./fixtures/budget-form";

// w23-routine/564: the form closes once the ledger is read back, and the new
// budget in that answer made it say "Replaces this account's current budget."
const FOOD = "Expenses:Food";
const NOT_CONFIRMED = "The server didn't confirm the save.";

/** Done tapped on a budget for Food dated 10 Feb 2020, its save on its way. */
function saveFood(budgets: ReturnType<typeof budgetSince>[]) {
  let holds: string | undefined;
  const form = openForm({ budgets, onlyCurrency: () => holds });
  form.pickAccount(FOOD);
  form.pickDate(new Date(2020, 1, 10));
  form.typeAmount("50");
  const before = form.saysReplaces();
  let pressed = form.pressDone();
  form.render();
  return {
    ...form,
    before,
    /** The budgets land, one for Food since `date` among them. */
    readBack: (date: string) => {
      budgets.splice(0, budgets.length, budgetSince(FOOD, date));
      form.render();
      form.render();
    },
    /** The balances land: the account holds only `currency`. */
    readBalances: (currency: string) => {
      holds = currency;
      form.render();
      form.render();
    },
    settle: async (result: { ok: boolean; message?: string }) => {
      form.write.settle(result);
      await pressed;
      form.render();
      form.render();
    },
    pressAgain: () => {
      pressed = form.pressDone();
      form.render();
    },
  };
}

describe("Add Budget when its own budget is read back", () => {
  it("does not say that a first budget replaces one", async () => {
    const form = saveFood([]);
    expect(form.before).toBe(false);
    form.readBack("2020-02-10");
    expect(form.saysReplaces()).toBe(false);
    await form.settle({ ok: true });
    expect(form.saysReplaces()).toBe(false);
  });

  it("says it of a second one from before Done to the close", async () => {
    const form = saveFood([budgetSince(FOOD, "2020-01-01")]);
    expect(form.before).toBe(true);
    expect(form.saysReplaces()).toBe(true);
    form.readBack("2020-02-10");
    expect(form.saysReplaces()).toBe(true);
    await form.settle({ ok: true });
    expect(form.saysReplaces()).toBe(true);
  });

  it("says it once a save without an answer turns out to have landed", async () => {
    const form = saveFood([]);
    await form.settle({ ok: false, message: NOT_CONFIRMED });
    expect(form.saysReplaces()).toBe(false);
    form.readBack("2020-02-10");
    expect(form.saysReplaces()).toBe(true);
  });

  it("keeps the date it sent when the budgets land during the save", async () => {
    const form = saveFood([]);
    form.readBack("2020-02-20");
    expect(form.date()).toBe("2020-02-10");
    await form.settle({ ok: false, message: "Refused" });
    // The budget there starts later: the date moves on, as before Done, and
    // the next Done sends the date shown.
    expect(form.saysReplaces()).toBe(true);
    expect(form.date()).toBe("2020-02-20");
    form.pressAgain();
    expect(form.sent).toEqual(["2020-02-10", "2020-02-20"]);
  });

  it("does not take up a budget in the currency its balances then name", () => {
    const form = saveFood([budgetSince(FOOD, "2020-02-20", "EUR")]);
    form.readBalances("EUR");
    expect(form.saysReplaces()).toBe(false);
    expect(form.date()).toBe("2020-02-10");
  });
});
