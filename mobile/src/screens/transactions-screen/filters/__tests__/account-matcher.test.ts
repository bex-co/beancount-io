import { makeAccountMatcher } from "../account-matcher";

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

  // The rest of `casefold`'s one-letter spellings `bea`'s plain account
  // filter folds with: the Latin ligatures U+FB00–U+FB06 spell out
  // ff/fi/fl/ffi/ffl/st/st, the long s U+017F is s, and the Kelvin sign
  // U+212A is k. The `i` flag folds none of them to their letters (a
  // ligature matches neither its letters nor is matched by them), so no
  // spelling of one found the other here.
  it("reads ligatures, long s and Kelvin sign as casefold spells them in a plain account filter", () => {
    expect(makeAccountMatcher("coffee")("Expenses:Coﬀee:Beans")).toBe(true);
    expect(makeAccountMatcher("coﬀee")("Expenses:Coffee:Beans")).toBe(true);
    expect(makeAccountMatcher("profit")("Expenses:Proﬁt:Cash")).toBe(true);
    expect(makeAccountMatcher("sufficient")("Expenses:Suﬃcient:Cash")).toBe(
      true,
    );
    expect(makeAccountMatcher("postal")("Expenses:Poﬆal:Cash")).toBe(true);
    expect(makeAccountMatcher("ſavings")("Assets:Savings")).toBe(true);
    expect(makeAccountMatcher("savings")("Assets:ſavings")).toBe(true);
    expect(makeAccountMatcher("kash")("Assets:Kash:Cash")).toBe(true);
    expect(makeAccountMatcher("Kash")("Assets:Kash:Cash")).toBe(true);
    expect(makeAccountMatcher("coff")("Expenses:Coﬀee:Beans")).toBe(false);
  });

  // A pattern keeps Python `re`'s reading, and the ledger compiles it
  // with the `u` flag (`PATTERN_FLAGS`): under `(?i)` the long s is s
  // and the Kelvin sign is k there. Without `u`, JavaScript folds ſ
  // from neither side and K neither way, so this copy selected none of
  // the postings the server returned for the same typed value.
  it("reads long s and Kelvin sign as Python re does in a pattern filter", () => {
    expect(makeAccountMatcher("ſavings$")("Assets:Savings")).toBe(true);
    expect(makeAccountMatcher("kash$")("Assets:Kash")).toBe(true);
    expect(makeAccountMatcher("Kash$")("Assets:Kash")).toBe(true);
  });

  it("leaves whole names as they were", () => {
    expect(makeAccountMatcher("Assets:Bank")("Assets:Bank:Checking")).toBe(
      true,
    );
    expect(makeAccountMatcher("Cash")("Assets:CashApp")).toBe(false);
  });
});
