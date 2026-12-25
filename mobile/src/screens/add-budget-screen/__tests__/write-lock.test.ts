import { openForm } from "./fixtures/budget-form";

// w23-routine/402: Add Budget took edits while Done's write was on its way and
// closed over them when the write it had already sent landed. Every field now
// holds still until the write settles, and a failed write frees them again.
describe("Add Budget while Done's write is on its way", () => {
  it("takes edits before Done", () => {
    const form = openForm();
    form.pickAccount("Expenses:Food");
    form.typeAmount("50");
    expect(form.held()).toEqual([false, false, false, false, false]);
    expect(form.doneLabel()).toEqual(["done"]);
  });

  it("holds every field still until the write settles", async () => {
    const form = openForm();
    form.pickAccount("Expenses:Food");
    form.typeAmount("50");
    const saving = form.pressDone();
    form.render();
    expect(form.guard.writing).toBe(true);
    expect(form.held()).toEqual([true, true, true, true, true]);
    // w23-routine/403: the header said "Done" in grey, as on a form that
    // cannot be sent, while Back waited; it says the budget is being saved.
    expect(form.doneLabel()).toEqual(["saving"]);

    form.write.settle({ ok: false, message: "Refused" });
    await saving;
    form.render();
    expect(form.held()).toEqual([false, false, false, false, false]);
    expect(form.doneLabel()).toEqual(["done"]);
    expect(form.errors()).toEqual(["Refused"]);
  });
});
