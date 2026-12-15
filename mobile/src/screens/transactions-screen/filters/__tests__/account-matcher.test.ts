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

  it("leaves whole names as they were", () => {
    expect(makeAccountMatcher("Assets:Bank")("Assets:Bank:Checking")).toBe(
      true,
    );
    expect(makeAccountMatcher("Cash")("Assets:CashApp")).toBe(false);
  });
});
