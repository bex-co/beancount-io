import { openForm as openAccountForm } from "../../open-account-screen/__tests__/fixtures/open-form";
import { openForm as openBudgetForm } from "./fixtures/budget-form";

/**
 * w23-routine/532: right after a save the ledger's currencies are still being
 * read back. Open Account said "No currency", and Add Budget's picker offered a
 * euro ledger "USD".
 */
describe("a form's Currency row before the ledger's currencies are known", () => {
  it("says it is loading, and opens no picker", () => {
    expect(openBudgetForm({ metaWaiting: true }).currency()).toEqual({
      spoken: "loading",
      held: true,
      tiles: 1,
    });
    const waiting = openAccountForm("Food", [], {}, {}, "waiting");
    expect(waiting.currency()).toEqual({
      spoken: "loading…",
      held: true,
      tiles: 1,
    });
    expect(waiting.canSubmit()).toBe(false);
  });

  it("takes a choice once they are read, or cannot be", () => {
    expect(openBudgetForm().currency()).toEqual({
      spoken: "USD",
      held: false,
      tiles: 0,
    });
    for (const meta of ["read", "failed"] as const) {
      const form = openAccountForm("Food", [], {}, {}, meta).currency();
      expect(form.held).toBe(false);
      expect(form.tiles).toBe(0);
    }
  });
});
