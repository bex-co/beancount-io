import { en } from "../../../../translations/en";
import { selectSourceSlice, sourceKind } from "../select-source-slice";

// w21/660: the amortize source has a slice but no parsed entry.
describe("selectSourceSlice", () => {
  it("returns the written text when the entry did not parse", () => {
    expect(
      selectSourceSlice(
        { slice: '2026-06-01 * "QA Insurer"\n  A  1 USD\n' },
        false,
      ),
    ).toBe('2026-06-01 * "QA Insurer"\n  A  1 USD');
  });

  it("leaves a parsed entry to the normal detail", () => {
    expect(selectSourceSlice({ slice: "2026-06-01 *" }, true)).toBe(null);
  });

  it("has nothing to show without text", () => {
    expect(selectSourceSlice({ slice: "  " }, false)).toBe(null);
    expect(selectSourceSlice(null, false)).toBe(null);
  });
});

// w21/841: a padding entry's source is a pad line, not a transaction.
describe("sourceKind", () => {
  it("places a transaction by its flag or txn", () => {
    for (const head of [
      '2026-06-01 * "x"',
      '2026-06-01 ! "x"',
      "2026-06-01 txn",
      '2026-06-01 P "x"',
    ]) {
      expect(sourceKind(head)).toBe("transaction");
    }
  });

  it("names any other directive by its label key", () => {
    expect(sourceKind("2026-10-21 pad Assets:Cash Equity:Opening")).toBe("pad");
    expect(sourceKind("2026-10-21 open Assets:Cash")).toBe("open");
    expect(sourceKind('2026-10-21 custom "budget" X')).toBe("custom");
  });

  // w23-routine/458: event, query and commodity were missing, so their pages
  // were titled "Transaction". This is every dated directive Beancount has.
  it("gives every dated directive its own title", () => {
    const titles = Object.fromEntries(
      [
        "open Assets:Cash USD",
        "close Assets:Cash",
        "commodity VTI",
        "pad Assets:Cash Equity:Opening",
        "balance Assets:Cash 1 USD",
        'note Assets:Cash "called the bank"',
        'document Assets:Cash "statement.pdf"',
        "price VTI 1.10 USD",
        'event "location" "Paris"',
        'query "cash" "SELECT account"',
        'custom "budget" Expenses:Food "monthly" 300 USD',
        'txn "Shop"',
      ].map((text) => {
        const kind = sourceKind(`2026-12-03 ${text}`);
        const title = kind && (en as Record<string, unknown>)[kind];
        return [text.split(" ")[0], title];
      }),
    );
    expect(titles).toEqual({
      open: "Open",
      close: "Close",
      commodity: "Commodity",
      pad: "Pad",
      balance: "Balance",
      note: "Note",
      document: "Document",
      price: "Price",
      event: "Event",
      query: "Query",
      custom: "Custom",
      txn: "Transaction",
    });
  });

  it("reads the date in every form Beancount does", () => {
    expect(sourceKind('2026/12/04 event "location" "Paris"')).toBe("event");
    expect(sourceKind("2026-1-5 pad Assets:Cash Equity:Opening")).toBe("pad");
    expect(sourceKind('2026/12/04 * "Shop"')).toBe("transaction");
  });

  it("returns null for text it cannot place", () => {
    expect(sourceKind("; a comment")).toBe(null);
    expect(sourceKind("2026-10-21 unknown thing")).toBe(null);
  });
});
