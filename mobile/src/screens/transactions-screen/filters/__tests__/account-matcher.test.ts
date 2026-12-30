import { MAX_PATTERN_LENGTH } from "../../../../common/pattern-complexity";
import { foldForAccountMatch, makeAccountMatcher } from "../account-matcher";

// w31-routine/481: a colon at either end of a plain filter is the component
// boundary on that side, as the ledger's `makeComponentRunMatcher` reads it
// (and `toFilterQuery` sends the value to the server unchanged). Wrapping
// the run anyway asked for an empty component next to the colon, so the
// client-side matcher selected none of the postings the server returned.
describe("makeAccountMatcher with a colon at either end", () => {
  it("selects a parent's sub-accounts for a trailing colon", () => {
    expect(makeAccountMatcher("Assets:Bank:")("Assets:Bank:Checking")).toBe(
      true,
    );
    expect(makeAccountMatcher("Assets:Bank:")("Assets:Bank")).toBe(false);
    expect(makeAccountMatcher("Bank:")("Assets:Bank:Checking")).toBe(true);
    expect(makeAccountMatcher("Bank:")("Assets:FooBank:Main")).toBe(false);
  });

  it("selects a non-root component for a leading colon", () => {
    expect(makeAccountMatcher(":Checking")("Assets:Bank:Checking")).toBe(true);
    expect(makeAccountMatcher(":Checking")("Assets:Cash")).toBe(false);
    expect(makeAccountMatcher(":Assets")("Assets:Bank")).toBe(false);
  });

  it("selects a component with children for a colon at both ends", () => {
    expect(makeAccountMatcher(":Bank:")("Assets:Bank:Checking")).toBe(true);
    expect(makeAccountMatcher(":Bank:")("Assets:FooBank:Main")).toBe(false);
  });

  // Python's `casefold`, which `bea`'s account filter folds with, spells ß
  // and the capital sharp S as "ss", so `strasse` names the same component
  // as `Straße` and `STRAẞE` there, as the ledger's plain run reads it.
  it("reads ß and ẞ as ss in a plain account filter, as bea's casefold does", () => {
    expect(makeAccountMatcher("strasse")("Assets:Straße:Cash")).toBe(true);
    expect(makeAccountMatcher("straße")("Assets:Straße:Cash")).toBe(true);
    expect(makeAccountMatcher("strasse")("Assets:STRAẞE:Cash")).toBe(true);
    expect(makeAccountMatcher("straße")("Assets:STRAẞE:Cash")).toBe(true);
    expect(makeAccountMatcher("straße")("Assets:Strasse:Cash")).toBe(true);
    expect(makeAccountMatcher("STRAẞE")("Assets:Strasse:Cash")).toBe(true);
    expect(makeAccountMatcher("strasse")("Assets:Strassen:Cash")).toBe(false);
  });

  // A pattern keeps Python `re`'s reading: ß matches ẞ, but never "ss"
  // (the ledger folds the pair to one letter with its `iu` flags; the `i`
  // flag here folds neither spelling to the other, so both sides fold
  // ẞ to ß).
  it("reads ß and ẞ as one letter in a pattern filter, never as ss", () => {
    expect(makeAccountMatcher("^Assets:Straße$")("Assets:STRAẞE")).toBe(true);
    expect(makeAccountMatcher("^Assets:STRAẞE$")("Assets:Straße")).toBe(true);
    expect(makeAccountMatcher("^Assets:Straße$")("Assets:Strasse")).toBe(false);
    expect(makeAccountMatcher("^Assets:Strasse$")("Assets:Straße")).toBe(false);
  });

  // Python's `\w` and `\b` know every script, as the ledger's translated
  // pattern reads them (`python-pattern.ts`): `\w+` covers the `é` in
  // `Café`, where JavaScript's ASCII `\w` stops at it and an anchored
  // pattern selected none of the postings the server returned.
  it("reads \\w and \\b as Python's unicode word class, not ASCII", () => {
    expect(makeAccountMatcher("^Expenses:\\w+$")("Expenses:Café")).toBe(true);
    expect(makeAccountMatcher("^Expenses:\\w+$")("Expenses:Food")).toBe(true);
    expect(makeAccountMatcher("^Expenses:\\w+$")("Expenses:Café:Bar")).toBe(
      false,
    );
    expect(makeAccountMatcher("\\bCafé\\b")("Expenses:Café")).toBe(true);
    expect(makeAccountMatcher("^[\\w]+$")("Café")).toBe(true);
    expect(makeAccountMatcher("^\\w+$")("Café")).toBe(true);
    expect(makeAccountMatcher("^Expenses:\\d+$")("Expenses:١٢٣")).toBe(true);
  });

  // A class of escapes alone still ends at its `]`: read as open, the `\w`
  // after it was written as class items and selected nothing.
  it("reads what follows a class of escapes outside the class", () => {
    for (const pattern of [
      "^[\\w]+:\\w+:\\w+$",
      "^Assets:[\\w\\-]+:\\w+$",
      "[\\w\\s]+:\\bChecking\\b",
    ]) {
      const matches = makeAccountMatcher(pattern);
      expect(matches("Assets:Bank:Checking")).toBe(true);
      expect(matches("Expenses:Food")).toBe(false);
    }
  });

  // Python reads an escaped punctuation mark as the mark itself, so the
  // pattern the server honors must keep selecting here: the `i`-only
  // reading is the fallback, never the reason a `u`-flag pattern is lost.
  it("reads a punctuation escape as its character, as Python does", () => {
    expect(makeAccountMatcher("Assets\\:Bank")("Assets:Bank:Checking")).toBe(
      true,
    );
    expect(makeAccountMatcher("Expenses\\-Food")("Expenses-Food:Bar")).toBe(
      true,
    );
  });

  it("leaves whole names as they were", () => {
    expect(makeAccountMatcher("Assets:Bank")("Assets:Bank:Checking")).toBe(
      true,
    );
    expect(makeAccountMatcher("Cash")("Assets:CashApp")).toBe(false);
  });
});

describe("makeAccountMatcher with a pattern", () => {
  const LONG_ACCOUNT = "Expenses:Health:Insurance:GroupTermLife";

  // `probe` is a short text the pattern matches if it runs, so a pattern that
  // is no longer refused fails there, before it meets the long account.
  for (const [filter, probe] of [
    ["(.|.)*Z", "Z"],
    ["[^](.|.)*Z]", "aZ]"],
    ["[]|(.|.)*Zs]", "Zs]"],
    ["a(?#\\)(.|.)*Z|$", "aZ"],
    // These compile only once their Python syntax is rewritten.
    ["(?i)(.|.)*Z", "Z"],
    ["(?P<name>.|.)*Z", "Z"],
    // Full-width syntax folds to ASCII before it compiles.
    ["(．｜．)＊Z", "Z"],
  ]) {
    it(`compares ${filter} as plain text`, () => {
      const matches = makeAccountMatcher(filter);
      expect(matches(probe)).toBe(false);
      expect(matches(foldForAccountMatch(filter))).toBe(true);
      const start = performance.now();
      expect(matches(LONG_ACCOUNT)).toBe(false);
      expect(performance.now() - start < 100).toBe(true);
    });
  }

  it("limits a pattern's length as the ledger does", () => {
    const pattern = (length: number) => `^${"A".repeat(length - 1)}`;
    const account = "A".repeat(MAX_PATTERN_LENGTH);
    expect(makeAccountMatcher(pattern(MAX_PATTERN_LENGTH))(account)).toBe(true);
    expect(makeAccountMatcher(pattern(MAX_PATTERN_LENGTH + 1))(account)).toBe(
      false,
    );
  });

  it("runs ordinary patterns, Python spellings included", () => {
    for (const filter of [
      "^Expenses:(Food|Rent|Health)",
      ".*health.*",
      "Expenses:.*:.*Life$",
      "\\AExpenses:.*Life\\Z",
      "(?i)insurance:",
      "(?P<leaf>GroupTermLife)$",
      "Health(?#a comment):",
      "[^:]+:Health:",
    ]) {
      expect(makeAccountMatcher(filter)(LONG_ACCOUNT)).toBe(true);
      expect(makeAccountMatcher(filter)("Assets:Cash")).toBe(false);
    }
  });
});
