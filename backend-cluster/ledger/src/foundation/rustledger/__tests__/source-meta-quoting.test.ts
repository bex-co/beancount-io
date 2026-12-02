import type { DirectiveJson } from "@rustledger/wasm";
import { directiveToText } from "../journal-serialize";
import { quotedMetaInSource } from "../source-meta-quoting";

/**
 * w31/179: the engine's wire flattens Number and Date metadata to text, so a
 * re-rendered stream must read from the source which values were quoted.
 */
function lookup(files: Record<string, string>, entryPoint = "main.bean") {
  const found = quotedMetaInSource(files, entryPoint);
  if (found === undefined) throw new Error("expected a lookup");
  return found;
}

describe("quotedMetaInSource", () => {
  it("is undefined when no value is quoted like a number or a date", () => {
    expect(
      quotedMetaInSource(
        {
          "main.bean":
            '2026-08-30 * "Shop"\n  ref: 123\n  note: "abc"\n  Assets:Cash  -1 USD\n',
        },
        "main.bean",
      ),
    ).toBeUndefined();
  });

  it("tells a quoted value from a bare one on the entry's date", () => {
    const quoted = lookup({
      "main.bean":
        '2026-08-30 * "Shop"\n  ref: "00123"\n  due: "2025-03-01"\n  months: 3\n  Assets:Cash  -1 USD\n\n' +
        '2026-08-31 * "Shop"\n  ref: 00123 ; a number\n  Assets:Cash  -1 USD\n',
    });
    expect(quoted("2026-08-30", "ref", "00123")).toBe(true);
    expect(quoted("2026-08-30", "due", "2025-03-01")).toBe(true);
    expect(quoted("2026-08-30", "months", "3")).toBe(false);
    expect(quoted("2026-08-31", "ref", "00123")).toBe(false);
    // Nothing writes it: the caller guesses.
    expect(quoted("2026-08-30", "other", "7")).toBeUndefined();
  });

  it("reads a posting's metadata and any date spelling", () => {
    const quoted = lookup({
      "main.bean":
        '2026/8/30 * "Shop"\n  Assets:Cash  -1 USD\n    po: "0007"\n  Expenses:Food  1 USD\n',
    });
    expect(quoted("2026-08-30", "po", "0007")).toBe(true);
  });

  it("finds a pushed value, or one a plugin copied, by key and value", () => {
    const quoted = lookup({
      "main.bean":
        'pushmeta batch: "0099"\n2026-09-01 * "Shop"\n  Assets:Cash  -1 USD\npopmeta batch:\n\n' +
        '2026-01-01 * "Lease"\n  term: "12"\n  Assets:Cash  -1 USD\n',
    });
    expect(quoted("2026-09-01", "batch", "0099")).toBe(true);
    expect(quoted("2026-02-01", "term", "12")).toBe(true);
  });

  it("guesses where both spellings meet on one date", () => {
    const quoted = lookup({
      "main.bean":
        '2026-08-30 * "A"\n  seq: "3"\n  Assets:Cash  -1 USD\n\n' +
        '2026-08-30 * "B"\n  seq: 3\n  Assets:Cash  -1 USD\n\n' +
        '2026-08-31 * "C"\n  seq: 3\n  Assets:Cash  -1 USD\n',
    });
    expect(quoted("2026-08-30", "seq", "3")).toBeUndefined();
    // Another date settles its own.
    expect(quoted("2026-08-31", "seq", "3")).toBe(false);
  });

  it("reads no key inside a multi-line string", () => {
    const quoted = lookup({
      "main.bean":
        '2026-08-30 * "Shop" "first line\n  ref: "00123"\n"\n  Assets:Cash  -1 USD\n\n' +
        '2026-08-31 * "Shop"\n  other: "5"\n  Assets:Cash  -1 USD\n',
    });
    expect(quoted("2026-08-30", "ref", "00123")).toBeUndefined();
    expect(quoted("2026-08-31", "other", "5")).toBe(true);
  });

  it("reads the files the entry point loads, and only those", () => {
    const quoted = lookup({
      "main.bean": 'include "sub.bean"\n',
      "sub.bean":
        '2026-08-30 * "Shop"\n  ref: "00123"\n  Assets:Cash  -1 USD\n',
      "other.bean": '2026-08-30 * "Shop"\n  ref: "4"\n  Assets:Cash  -1 USD\n',
    });
    expect(quoted("2026-08-30", "ref", "00123")).toBe(true);
    expect(quoted("2026-08-30", "ref", "4")).toBeUndefined();
  });
});

describe("directiveToText options for a stream the engine reads back", () => {
  const transaction: DirectiveJson = {
    type: "transaction",
    date: "2026-08-30",
    flag: "*",
    payee: "",
    narration: "Rent",
    tags: [],
    links: [],
    meta: { ref: "00123", months: "3" },
    postings: [
      {
        account: "Assets:Cash",
        units: { number: "-1.00", currency: "USD" },
        meta: { po: "0007" },
      },
    ],
  };

  it("quotes what the source quoted and guesses the rest", () => {
    const text = directiveToText(transaction, {
      quotedInSource: (key) => (key === "months" ? false : true),
    });
    expect(text).toContain('  ref: "00123"\n');
    expect(text).toContain('    po: "0007"\n');
    expect(text).toContain("  months: 3\n");
  });

  it('keeps an empty payee as ""', () => {
    expect(directiveToText(transaction, { keepEmptyPayee: true })).toMatch(
      /^2026-08-30 \* "" "Rent"\n/u,
    );
  });

  it("prints as stock's printer does by default", () => {
    const text = directiveToText(transaction);
    expect(text).toMatch(/^2026-08-30 \* "Rent"\n/u);
    expect(text).toContain("  ref: 00123\n");
  });

  // w31/257: stock refuses a bare date that is no calendar day, so such a
  // value can only have been a string, whatever the lookup says.
  it("quotes a date-shaped value that is no calendar day", () => {
    const text = directiveToText(
      {
        ...transaction,
        meta: {
          zero: "0000-00-00",
          month: "2026-13-45",
          day: "2026-02-30",
          common: "2026-02-29",
          leap: "2024-02-29",
        },
      },
      { quotedInSource: () => false },
    );
    expect(text).toContain('  zero: "0000-00-00"\n');
    expect(text).toContain('  month: "2026-13-45"\n');
    expect(text).toContain('  day: "2026-02-30"\n');
    expect(text).toContain('  common: "2026-02-29"\n');
    expect(text).toContain("  leap: 2024-02-29\n");
  });
});
