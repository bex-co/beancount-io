import {
  addBudget,
  newTransaction,
  openAccount,
} from "../common/__tests__/fixtures/entry-forms";
import type { Outcome } from "../common/__tests__/fixtures/request-id-ledger";
import { en } from "../translations/en";

/**
 * w31-routine/785: the answer to a save was lost, the user corrected the entry
 * and pressed Done again, and the ledger held both. Runs the real forms with
 * their real saves on a stand-in server that takes one request under each id.
 */
const HOUR = 60 * 60 * 1000;
const account = (name: string) => ({
  pathname: "/account-detail",
  params: { account: name, ledger: "alice/books" },
});

const FORMS = [
  {
    name: "New Transaction",
    open: () => newTransaction("125"),
    corrected: "12.5",
    holds: ["-125.00 USD", "-12.50 USD"],
    page: account("Expenses:Food"),
  },
  {
    name: "Open Account",
    open: () => openAccount("Bnak"),
    corrected: "Bank",
    holds: ["Assets:Bnak", "Assets:Bank"],
    page: account("Assets:Bnak"),
  },
  {
    name: "Add Budget",
    open: () => addBudget("500"),
    corrected: "50",
    holds: ['"500"', '"50"'],
    page: {
      pathname: "/budget",
      params: { account: "Expenses:Food", currency: "USD" },
    },
  },
];

for (const { name, open, corrected, holds, page } of FORMS) {
  describe(`${name}, corrected after a save without an answer`, () => {
    const [first, second] = holds;
    /** What the ledger holds, as the value that was corrected. */
    const held = (form: ReturnType<typeof open>) =>
      form.server.entries.map((entry) =>
        holds.find((value) => JSON.stringify(entry).includes(value)),
      );
    const lost = async (...outcomes: Outcome[]) => {
      const form = open();
      form.server.outcomes.push(...outcomes);
      await form.pressDone();
      form.type(corrected);
      return form;
    };

    it("leads to the first entry, and keeps what was typed", async () => {
      const form = await lost("answer lost");
      await form.pressDone();
      expect(held(form)).toEqual([first]);
      expect(form.questions.map(({ title }) => title)).toEqual([
        en.ledgerWriteEarlierSave,
      ]);
      expect(form.questions[0]!.message).toBe(en.earlierSaveHint);
      expect(form.errors()).toEqual([en.ledgerWriteEarlierSave]);

      await form.answer(en.earlierSaveCheck);
      expect(JSON.stringify(form.opened)).toBe(JSON.stringify([page]));
      expect(held(form)).toEqual([first]);
      expect([form.left.closed, form.typed()]).toEqual([false, corrected]);
    });

    it("saves it beside the first one when the user asks for it", async () => {
      const form = await lost("answer lost");
      await form.pressDone();
      await form.answer(en.earlierSaveAnother);
      expect(held(form)).toEqual([first, second]);
      expect([form.left.closed, form.questions.length]).toEqual([true, 1]);
    });

    it("saves it once, without a question, when the first never arrived", async () => {
      const form = await lost("never arrives");
      await form.pressDone();
      expect(held(form)).toEqual([second]);
      expect([form.left.closed, form.questions.length]).toEqual([true, 0]);
    });

    it("saves it at the next Done when the first came to nothing", async () => {
      const form = await lost("still writing");
      await form.pressDone();
      expect([held(form).length, form.questions.length]).toEqual([0, 1]);
      form.server.finish(false);
      await form.pressDone();
      expect(held(form)).toEqual([second]);
      expect([form.left.closed, form.questions.length]).toEqual([true, 1]);
    });

    it("asks when the ledger service gave no answer", async () => {
      const form = await lost("ledger silent");
      await form.pressDone();
      expect([held(form).length, form.questions.length]).toEqual([0, 1]);
    });

    it("asks when the first is still being written after every retry", async () => {
      const form = open();
      form.server.outcomes.push("still writing");
      await form.pressDone();
      await form.pressDone();
      expect(form.errors()).toEqual([en.ledgerWriteUnconfirmed]);
      form.type(corrected);
      await form.pressDone();
      form.server.finish(true);
      expect(held(form)).toEqual([first]);
      expect(form.questions.length).toBe(1);
    });

    it("sends the same content again as the same save", async () => {
      const form = open();
      form.server.outcomes.push("answer lost");
      await form.pressDone();
      await form.pressDone();
      expect(held(form)).toEqual([first]);
      expect(new Set(form.server.ids).size).toBe(1);
      expect([form.left.closed, form.questions.length]).toEqual([true, 0]);
    });

    it("asks nothing after a refusal, and saves it under an id of its own", async () => {
      const form = await lost("refused");
      await form.pressDone();
      expect(held(form)).toEqual([second]);
      expect(new Set(form.server.ids).size).toBe(2);
      expect([form.left.closed, form.questions.length]).toEqual([true, 0]);
    });

    it("still asks when the server refused one in between without a look", async () => {
      const form = await lost("answer lost", "refused before the look");
      await form.pressDone();
      expect(form.questions.length).toBe(0);
      await form.pressDone();
      expect(held(form)).toEqual([first]);
      expect(form.questions.length).toBe(1);
    });

    it("sends nothing unasked once the server may have forgotten the first", async () => {
      const form = open();
      form.server.outcomes.push("answer lost");
      await form.pressDone();
      form.clock.now += 24 * HOUR;
      form.server.forgetIds();
      await form.pressDone();
      form.type(corrected);
      await form.pressDone();
      expect(form.server.ids.length).toBe(1);
      expect(form.questions.length).toBe(2);

      await form.answer(en.earlierSaveAnother);
      expect(held(form)).toEqual([first, second]);
      expect([form.left.closed, form.questions.length]).toEqual([true, 2]);
    });

    it("counts that time from the first of several saves", async () => {
      const form = await lost("answer lost", "never arrives");
      form.clock.now += 20 * HOUR;
      await form.pressDone();
      form.clock.now += 4 * HOUR;
      form.server.forgetIds();
      await form.pressDone();
      expect(held(form)).toEqual([first]);
      expect(form.questions.length).toBe(1);
    });

    it("asks nothing, however late, when the first never left the phone", async () => {
      const form = open();
      form.server.outcomes.push("never leaves");
      await form.pressDone();
      expect(form.errors()).toEqual([en.ledgerWriteOffline]);
      form.clock.now += 30 * HOUR;
      form.type(corrected);
      await form.pressDone();
      expect(held(form)).toEqual([second]);
      expect([form.left.closed, form.questions.length]).toEqual([true, 0]);
    });
  });
}

describe("New Transaction, corrected more than once", () => {
  it("opens an account that every save without an answer is on", async () => {
    const form = newTransaction("125");
    form.server.outcomes.push("answer lost", "never arrives");
    await form.pressDone();
    form.pickAccount(1, "Expenses:Fun");
    await form.pressDone();
    form.type("12.5");
    await form.pressDone();
    await form.answer(en.earlierSaveCheck);
    expect(JSON.stringify(form.opened)).toBe(
      JSON.stringify([account("Assets:Cash")]),
    );
  });

  it("asks about the other entry by itself once that one gets no answer", async () => {
    const form = newTransaction("125");
    form.server.outcomes.push("answer lost");
    await form.pressDone();
    form.pickAccount(1, "Expenses:Fun");
    await form.pressDone();
    form.server.outcomes.push("answer lost");
    await form.answer(en.earlierSaveAnother);
    expect(form.server.entries.length).toBe(2);

    form.type("12.5");
    await form.pressDone();
    expect(form.server.entries.length).toBe(2);
    await form.answer(en.earlierSaveCheck);
    expect(JSON.stringify(form.opened)).toBe(
      JSON.stringify([account("Expenses:Fun")]),
    );
  });

  it("asks nothing once the form is gone", async () => {
    const form = newTransaction("125");
    form.server.outcomes.push("answer lost");
    await form.pressDone();
    form.type("12.5");
    form.left.closed = true;
    await form.pressDone();
    expect(form.server.entries.length).toBe(1);
    expect(form.questions.length).toBe(0);
  });

  it("says it in the question, not in a toast as well", async () => {
    const form = newTransaction("125");
    form.server.outcomes.push("answer lost");
    await form.pressDone();
    form.type("12.5");
    await form.pressDone();
    expect(form.toasts.includes(en.ledgerWriteUnconfirmed)).toBe(true);
    expect(form.toasts.includes(en.ledgerWriteEarlierSave)).toBe(false);
  });
});
