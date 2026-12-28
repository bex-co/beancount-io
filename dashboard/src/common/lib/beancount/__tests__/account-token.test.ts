import { describe, expect, it } from "vitest";
import {
  accountTokenProblem,
  isCompleteAccountToken,
  isLedgerAccountName,
} from "../account-token";
import { buildOpenAccountSchema } from "../open-account-schema";

describe("isCompleteAccountToken", () => {
  it.each([
    "Assets:QaSyntaxDraft",
    "Assets:Emergency-Fund",
    "Assets:401K",
    "Assets:Épargne",
    // w4/279: combining marks (Devanagari, decomposed É) and a titlecase
    // initial, all accepted by the ledger.
    "Assets:Qa-20261020:\u0939\u093F\u0902\u0926\u0940",
    "Assets:Qa-20261020:E\u0301pargne",
    "Assets:Qa-20261020:\u01C5ep",
    // w31-routine/252: a caseless letter may start a part below the first one, or
    // follow the first one's capital or digit.
    "Assets:Cash:现金",
    "Expenses:1食物",
    "Expenses:Еда",
    // w4/1048: the zero-width joiners inside a word, and Unicode numbers
    // after a component's first character, all parsed by the ledger.
    "Assets:Bank:فارسی\u200Cحساب",
    "Assets:Qa\u0915\u094D\u200D\u0937",
    "Assets:Qa\u00B2",
    "Assets:Qa\u2163",
    "Assets:Qa\u0661",
    "Assets:401k",
  ])("accepts %s", (account) => {
    expect(isCompleteAccountToken(account)).toBe(true);
  });

  it.each([
    "Assets:",
    "Assets::Cash",
    "Assets:Emergency Fund",
    "Assets:Emergency USD",
    "Assets:checking",
    "Assets:\u0301Epargne",
    "Assets:Bank_1",
    "Checking",
    "",
    // w4/1048: an initial Roman numeral or circled letter.
    "Assets:\u2163Fund",
    "Assets:\u24B6Fund",
    // w31-routine/252: stock Beancount refuses these, so no form opens one.
    "Assets:现金",
    "Expenses:\u01C5ep",
    "资产:Cash",
    "1Assets:Cash",
  ])("rejects %s", (account) => {
    expect(isCompleteAccountToken(account)).toBe(false);
  });

  // w4/1048: the ledger opens no component that starts with another script's
  // digits, though it accepts them after the first character.
  it.each([
    "\u0661\u0662\u0663",
    "\u06F1\u06F4\u06F0\u06F2",
    "\uFF11\uFF12\uFF13",
  ])("says %s must start with a capital or a digit 0-9", (component) => {
    expect(accountTokenProblem(`Assets:${component}`)).toEqual({
      kind: "component-start",
      component,
    });
  });
});

describe("isLedgerAccountName (w23-routine/584)", () => {
  it.each([
    "Assets:银行",
    "Expenses:食物",
    "Expenses:\u01C5ep",
    "Assets:Bank:épargne",
    "Expenses:食物:épicerie",
    "Assets:Cash:🍕",
    "Assets:Bank:۱۲۳۴",
    "Assets:١٢",
    "Assets:Bank:\u2163",
    "Assets:Bank:\u0301Foo",
    "Assets:Bank:\u200CFoo",
    "Gastos:食物",
  ])("takes %s, which a file can open and no form may", (account) => {
    expect(isLedgerAccountName(account)).toBe(true);
    expect(isCompleteAccountToken(account)).toBe(false);
  });

  it.each([
    "Assets:Cash",
    "Assets:401k",
    "Expenses:Food:食物",
    "Assets:Bank:فارسی\u200Cحساب",
    "Assets:Qa\u0915\u094D\u200D\u0937",
    "Assets:Qa-20261020:E\u0301pargne",
  ])("takes %s, which a form may open too", (account) => {
    expect(isLedgerAccountName(account)).toBe(true);
    expect(isCompleteAccountToken(account)).toBe(true);
  });

  // The ledger loads no account so spelled.
  it.each([
    "",
    "Assets",
    "Assets:",
    "Assets::Cash",
    "Assets:Bank:",
    "Assets:checking",
    "Assets:épargne",
    "Assets:🍕",
    "Assets:Bank:checking",
    "Assets:Bank:-x",
    "Assets:Bank_1",
    "Assets:Bank:é.x",
    "资产:Cash",
    "assets:Cash",
  ])("refuses %j", (account) => {
    expect(isLedgerAccountName(account)).toBe(false);
  });

  // Each would end the name, or the line, in the text of an entry, or is a
  // character the ledger writes in no name.
  it.each([
    " ",
    "\t",
    "\n",
    "\r",
    "\u0000",
    "\u0085",
    "\u00A0",
    "\u00AD",
    "\u200B",
    "\u200E",
    "\u2028",
    "\u2029",
    "\u202E",
    "\u3000",
    "\uFEFF",
    "\uD800",
    '"',
    ";",
    "{",
    "@",
    "#",
  ])("refuses %j at any place in a name", (character) => {
    for (const account of [
      `${character}Assets:银行`,
      `Assets${character}:银行`,
      `Assets:${character}银行`,
      `Assets:银${character}行`,
      `Assets:银行${character}`,
      `Assets:银行:${character}`,
      `Assets:银行${character}2026-01-01 open Assets:Other`,
    ]) {
      expect(isLedgerAccountName(account), JSON.stringify(account)).toBe(false);
    }
  });
});

/** An open with neither currencies nor a booking method, as both forms start. */
const NO_OPTIONS = { currencies: "", booking: "" } as const;

describe("buildOpenAccountSchema", () => {
  const prefixes = ["Assets", "Liabilities", "Equity", "Income", "Expenses"];
  const schema = buildOpenAccountSchema(prefixes, {
    required: "required",
    mustStartWith: "prefix",
    invalidCurrency: (code) => `currency:${code}`,
    needsChild: (root) => `child:${root}`,
    invalid: (problem) =>
      "component" in problem
        ? `${problem.kind}:${problem.component}`
        : problem.kind,
    exists: () => "exists",
  });

  it("blocks malformed tokens before a mutation can be prepared", () => {
    expect(
      schema.safeParse({
        ...NO_OPTIONS,
        date: "2026-10-20",
        account: "Assets:",
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...NO_OPTIONS,
        date: "2026-10-20",
        account: "Assets:Emergency Fund",
      }).error?.issues[0]?.message,
    ).toBe("whitespace");
  });

  it("keeps the configured-prefix rule and accepts valid names", () => {
    expect(
      schema.safeParse({
        ...NO_OPTIONS,
        date: "2026-10-20",
        account: "Foo:Bar",
      }).error?.issues[0]?.message,
    ).toBe("prefix");
    expect(
      schema.safeParse({
        ...NO_OPTIONS,
        date: "2026-10-20",
        account: "Assets:QaSyntaxDraft",
      }).success,
    ).toBe(true);
  });

  it.each(["Assets", "Expenses"])(
    "asks for a child of the configured root %s",
    (account) => {
      const parsed = schema.safeParse({
        ...NO_OPTIONS,
        date: "2026-10-20",
        account,
      });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues.map(({ message }) => message)).toEqual([
        `child:${account}`,
      ]);
    },
  );

  it("keeps a joined or numbered name exactly as written", () => {
    for (const account of ["Assets:Bank:فارسی\u200Cحساب", "Assets:Qa\u2163"]) {
      expect(
        schema.safeParse({ ...NO_OPTIONS, date: "2026-10-23", account }).data
          ?.account,
      ).toBe(account);
    }
  });

  it("allows correcting a rejected value into a valid account", () => {
    expect(
      schema.safeParse({
        ...NO_OPTIONS,
        date: "2026-10-20",
        account: "Assets::Cash",
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...NO_OPTIONS,
        date: "2026-10-20",
        account: "Assets:Emergency-Fund",
      }).success,
    ).toBe(true);
  });
});

describe("account name reasons (w0/017)", () => {
  const schema = buildOpenAccountSchema(["Assets", "Expenses"], {
    required: "required",
    mustStartWith: "prefix",
    invalidCurrency: (code) => `currency:${code}`,
    needsChild: (root) => `child:${root}`,
    invalid: (problem) =>
      "component" in problem
        ? `${problem.kind}:${problem.component}`
        : problem.kind,
    exists: () => "exists",
  });
  const message = (account: string) =>
    schema.safeParse({ ...NO_OPTIONS, date: "2026-10-20", account }).error
      ?.issues[0]?.message;

  it("names the actual reason instead of one catch-all", () => {
    expect(message("Assets:bank")).toBe("component-start:bank");
    expect(message("Assets:Bank Account")).toBe("whitespace");
    expect(message("Assets::Bank")).toBe("empty-component");
    expect(message("Assets:Bank:")).toBe("empty-component");
    expect(message("Assets:Bank_1")).toBe("invalid-character:Bank_1");
  });

  // w31-routine/252: stock Beancount refuses a first part that starts with a caseless
  // or titlecase letter, and the ledger opens none, so the form says so first.
  it.each([
    ["Expenses:食物", "食物"],
    ["Expenses:식비", "식비"],
    ["Expenses:אוכל", "אוכל"],
    ["Expenses:\u01C5ep", "\u01C5ep"],
  ])("refuses %s, naming the part right after the root", (account, part) => {
    expect(accountTokenProblem(account)).toEqual({
      kind: "first-component-start",
      root: "Expenses",
      component: part,
    });
    expect(message(account)).toBe(`first-component-start:${part}`);
  });

  it("takes a non-Latin name one part down", () => {
    expect(message("Expenses:Food:食物")).toBeUndefined();
  });

  it("names a root stock Beancount cannot read", () => {
    expect(accountTokenProblem("资产:Cash")).toEqual({
      kind: "root",
      component: "资产",
    });
  });

  it("still accepts Unicode, digit-led and hyphenated components", () => {
    for (const account of [
      "Assets:Café",
      "Assets:1Bank",
      "Expenses:Food:Coffee-Shop",
    ]) {
      expect(message(account), account).toBeUndefined();
    }
  });
});

describe("accounts the ledger already opens (w3-routine/557)", () => {
  const existing = new Map([
    ["Assets:Cash", { openedAt: "2026-01-01", closedAt: null }],
    ["Assets:Old", { openedAt: "2025-01-01", closedAt: "2025-12-31" }],
  ]);
  const schema = buildOpenAccountSchema(
    ["Assets", "Equity"],
    {
      required: "required",
      mustStartWith: "prefix",
      invalidCurrency: (code) => `currency:${code}`,
      needsChild: (root) => `child:${root}`,
      invalid: (problem) => problem.kind,
      exists: (account, { openedAt, closedAt }) =>
        closedAt
          ? `closed:${account}:${closedAt}`
          : `open:${account}:${openedAt}`,
    },
    existing,
  );
  const message = (account: string) =>
    schema.safeParse({ ...NO_OPTIONS, date: "2026-10-20", account }).error
      ?.issues[0]?.message;

  it("refuses an open account and names its open date", () => {
    expect(message("Assets:Cash")).toBe("open:Assets:Cash:2026-01-01");
  });

  it("refuses a closed account, which cannot be reopened", () => {
    expect(message("Assets:Old")).toBe("closed:Assets:Old:2025-12-31");
  });

  it("accepts a new child of an existing account", () => {
    expect(
      schema.safeParse({
        ...NO_OPTIONS,
        date: "2026-10-20",
        account: "Assets:Cash:Wallet",
      }).success,
    ).toBe(true);
  });

  it("compares names exactly, leaving a case-different root to the prefix rule", () => {
    expect(message("assets:cash")).toBe("prefix");
    expect(
      schema.safeParse({
        ...NO_OPTIONS,
        date: "2026-10-20",
        account: "Assets:CASH",
      }).success,
    ).toBe(true);
  });
});
