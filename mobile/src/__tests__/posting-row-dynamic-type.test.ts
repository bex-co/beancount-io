import fs from "fs";
import path from "path";

/**
 * Static guardrail: Money flow postings stay identifiable at accessibility
 * text sizes. The unit runner cannot lay out text, so this checks the wiring
 * that restacks PostingRow above the shared `prefersStackedLayout` threshold
 * and keeps its short direction label from breaking mid-word.
 */
const SOURCE = fs.readFileSync(
  path.join(
    __dirname,
    "..",
    "screens/transaction-detail-screen/components/posting-row.tsx",
  ),
  "utf8",
);

describe("PostingRow at enlarged text sizes", () => {
  it("stacks the row above the shared Dynamic Type threshold", () => {
    expect(SOURCE.includes("prefersStackedLayout(fontScale)")).toBe(true);
    expect(SOURCE.includes("stacked && styles.rowStacked")).toBe(true);
    expect(SOURCE.includes("stacked && styles.accountColumnStacked")).toBe(
      true,
    );
  });

  it("never breaks the direction label inside a word", () => {
    expect(
      /<Text[^>]*style=\{styles\.direction\}[^>]*numberOfLines=\{1\}[^>]*>/.test(
        SOURCE.replace(/\s+/g, " "),
      ),
    ).toBe(true);
  });

  // w23-routine/380: one middle-ellipsized line cut
  // `Expenses:Entertainment:Streaming` to "Expenses:Ente…ment:Streaming" at the
  // default size, and two legs that differ in a middle segment read the same.
  // As on New Transaction (w23-routine/379), the account wraps at its colons
  // onto up to three lines at every size and loses its head, never its middle.
  it("keeps the account's leaf on up to three lines at every size", () => {
    const keyIdx = SOURCE.indexOf("key={`account-${fontScale}`}");
    expect(keyIdx >= 0).toBe(true);
    const account = SOURCE.slice(
      SOURCE.lastIndexOf("<AccountText", keyIdx),
      SOURCE.indexOf("/>", keyIdx),
    );
    expect(account.includes("numberOfLines={3}")).toBe(true);
    expect(account.includes('ellipsizeMode="head"')).toBe(true);
    expect(account.includes("stacked")).toBe(false);
    expect(account.includes('"middle"')).toBe(false);
    // Drawn with its breaks, labelled without them (w23-routine/414).
    expect(account.includes("account={posting.account}")).toBe(true);
    expect(account.includes("format={isolateAccountPath}")).toBe(true);
  });

  it("never truncates or splits the amount: one line that shrinks, never an ellipsis", () => {
    const start = SOURCE.indexOf("const amount = (");
    const amount = SOURCE.slice(start, SOURCE.indexOf(");", start));
    expect(start === -1).toBe(false);
    // `HERO_AMOUNT_FIT` is one line that shrinks to fit (w23-routine/327);
    // a bare `numberOfLines` would cut the figure to "…".
    expect(amount.includes("{...HERO_AMOUNT_FIT}")).toBe(true);
    expect(amount.includes("numberOfLines")).toBe(false);
    expect(amount.includes("ellipsizeMode")).toBe(false);
  });

  it("still names the posting in full for screen readers, with or without a direction", () => {
    expect(SOURCE.includes("${posting.account}, ${posting.amount}")).toBe(true);
    expect(SOURCE.includes("{directionLabel ? (")).toBe(true);
  });
});
