import { openForm } from "./fixtures/open-form";

// w23-routine/505: the form joined words on every change, so the first letter
// after a typed space came back to the field as another text. That ends the word
// an input method is composing: `Vis ` and then `xin` on the Pinyin keyboard
// left `VisXin`, and 信用卡 was never offered. The field now keeps what was
// typed, and only the account's name is joined.
const PREVIEW = "Will be created as ";
// The name without what only its drawing holds (`breakableAccount`).
const plain = (texts: string[]) =>
  texts.map((text) => text.replace(/[\u200b\u2060]/g, ""));

describe("a word typed after a space in Open Account", () => {
  // What the field reports for each key, and for the word chosen at the end.
  const pinyin = [
    "Vis ",
    "Vis x",
    "Vis xi",
    "Vis xin",
    "Vis xin\u2006y",
    "Vis xin\u2006yong",
    "Vis xin\u2006yong\u2006k",
    "Vis xin\u2006yong\u2006ka",
    "Vis 信用卡",
  ];

  for (const root of ["", "Assets:"]) {
    it(`keeps the field as the keyboard left it, after ${root || "no root"}`, () => {
      const form = openForm("");
      if (root) form.typeName(root);
      for (const text of pinyin) {
        form.typeName(text);
        expect(form.input().props.value).toBe(text);
        expect(form.notices()).toEqual([]);
      }
      expect(plain(form.preview())).toEqual([
        `${PREVIEW}${root || "Expenses:"}Vis信用卡`,
      ]);
    });
  }

  it("sends one word when Done comes before a Chinese one is chosen", async () => {
    const form = openForm("");
    form.typeName("Vis xin\u2006yong\u2006ka");
    await form.pressDone();
    expect(form.sent.map((input) => input.account)).toEqual([
      "Expenses:VisXinyongka",
    ]);
  });
});

describe("words with a space between them in Open Account", () => {
  it("make one name in the preview and the request", async () => {
    for (const space of [" ", "  ", "\u00a0", "\u3000"]) {
      const form = openForm("");
      form.typeName(`Bank:credit${space}Card `);
      expect(form.notices()).toEqual([]);
      expect(plain(form.preview())).toEqual([
        `${PREVIEW}Expenses:Bank:CreditCard`,
      ]);
      await form.pressDone();
      expect(form.sent.map((input) => input.account)).toEqual([
        "Expenses:Bank:CreditCard",
      ]);
    }
  });

  it("make the same name after a pasted root, which is still set", () => {
    const form = openForm("");
    form.typeName("Assets:Credit Card");
    expect(form.root()).toBe("Assets:");
    expect(plain(form.preview())).toEqual([`${PREVIEW}Assets:CreditCard`]);
  });

  it("are found when the ledger already has the account", async () => {
    const form = openForm("", ["Expenses:CreditCard"]);
    form.typeName("Credit Card");
    expect(plain(form.notices())).toEqual([
      "Expenses:CreditCard is already open in this ledger.",
    ]);
    expect(form.canSubmit()).toBe(false);
    await form.pressDone();
    expect(form.sent).toEqual([]);
  });

  it("still name a character that is not allowed", () => {
    const form = openForm("");
    form.typeName("Credit Card!");
    expect(form.notices().length).toBe(1);
    expect(form.canSubmit()).toBe(false);
  });
});

describe("a space and Back in Open Account", () => {
  it("is not a change by itself", () => {
    const empty = openForm("");
    empty.typeName(" ");
    expect(empty.asksBeforeBack()).toBe(false);

    // The picker's Create hands over the joined name.
    const form = openForm("Assets:Credit Card");
    expect(form.input().props.value).toBe("CreditCard");
    for (const same of ["Credit Card", "CreditCard ", " CreditCard"]) {
      form.typeName(same);
      expect([same, form.asksBeforeBack()]).toEqual([same, false]);
    }
  });

  it("asks once the name or its root is another", () => {
    for (const other of ["Credit Cards", "Credit", "Expenses:CreditCard"]) {
      const form = openForm("Assets:Credit Card");
      expect(form.asksBeforeBack()).toBe(false);
      form.typeName(other);
      expect([other, form.asksBeforeBack()]).toEqual([other, true]);
    }
  });
});
