import type { DirectiveJson } from "@rustledger/wasm";
import { buildEntryIdMap } from "../entry-hash";
import { directiveToText } from "../journal-serialize";
import { seedDirectiveSourceIds } from "../plugins/provenance";
import {
  quotedMetaInSource,
  writtenMetaInSource,
} from "../source-meta-quoting";

/**
 * w31-routine/179: the engine's wire flattens Number and Date metadata to text, so a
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

  // w31-routine/414: stock reads `po: #0007` as the str "0007", and the engine hands
  // over that text without the `#`.
  it("reads a value written as a tag as text", () => {
    const quoted = lookup({
      "main.bean":
        '2026-12-03 * "Shop"\n  ref: #20261206\n  day: #2026-12-03 ; a tag\n  neg: #-5\n  word: #trip\n' +
        "  months: 3\n  Expenses:Food:Coffee  1.00 USD\n    po: #0007\n  Assets:Cash\n\n" +
        "pushmeta batch: #0099\n" +
        '2026-12-04 * "Shop"\n  ref: 20261206\n  Assets:Cash  -1 USD\npopmeta batch:\n',
    });
    expect(quoted("2026-12-03", "ref", "20261206")).toBe(true);
    expect(quoted("2026-12-03", "day", "2026-12-03")).toBe(true);
    expect(quoted("2026-12-03", "neg", "-5")).toBe(true);
    expect(quoted("2026-12-03", "po", "0007")).toBe(true);
    expect(quoted("2026-12-04", "batch", "0099")).toBe(true);
    // A bare value is still read as written, and a tag shaped like no number
    // or date is not indexed (the renderer quotes it anyway).
    expect(quoted("2026-12-03", "months", "3")).toBe(false);
    expect(quoted("2026-12-04", "ref", "20261206")).toBe(false);
    expect(quoted("2026-12-03", "word", "trip")).toBeUndefined();
  });

  it("builds the lookup for a ledger whose only such text is a tag", () => {
    const files = {
      "main.bean":
        '2026-12-03 * "Shop"\n  word: #trip\n  Assets:Cash  -1 USD\n    po: #0007\n',
    };
    expect(
      quotedMetaInSource(files, "main.bean")?.("2026-12-03", "po", "0007"),
    ).toBe(true);
    // A tag that does not start like a number leaves every value a guess.
    expect(
      quotedMetaInSource(
        { "main.bean": '2026-12-03 * "Shop"\n  word: #trip\n  ref: 7\n' },
        "main.bean",
      ),
    ).toBeUndefined();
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

  // w31-routine/565: Beancount string escapes decode non-control `\x` to `x`.
  it("decodes Beancount-escaped quoted numeric and date metadata on entries and postings", () => {
    const quoted = lookup({
      "main.bean": [
        '2026-01-03 * "Shop"',
        '  esc_ref: "001\\23"',
        '  lead_ref: "\\00123"',
        '  neg_lead: "\\-1"',
        '  neg_esc: "-\\01"',
        '  esc_date: "2026-03-\\01"',
        '  esc_dec: "1\\.50"',
        '  bs_ref: "001\\\\23"',
        '  nl_ref: "\\n123"',
        "  Expenses:Food  5.00 USD",
        '    po: "000\\7"',
        "  Assets:Cash  -5.00 USD",
        "",
      ].join("\n"),
    });
    expect(quoted("2026-01-03", "esc_ref", "00123")).toBe(true);
    expect(quoted("2026-01-03", "lead_ref", "00123")).toBe(true);
    expect(quoted("2026-01-03", "neg_lead", "-1")).toBe(true);
    expect(quoted("2026-01-03", "neg_esc", "-01")).toBe(true);
    expect(quoted("2026-01-03", "esc_date", "2026-03-01")).toBe(true);
    expect(quoted("2026-01-03", "esc_dec", "1.50")).toBe(true);
    expect(quoted("2026-01-03", "po", "0007")).toBe(true);
    // Decoded values containing `\` or `\n` are not bare literals and stay unindexed.
    expect(quoted("2026-01-03", "bs_ref", "001\\23")).toBeUndefined();
    expect(quoted("2026-01-03", "nl_ref", "\n123")).toBeUndefined();
  });

  it.each([
    ["leading escaped digit", '  ref: "\\00123"', "00123"],
    ["leading escaped sign", '  ref: "\\-1"', "-1"],
    ["escaped digit after sign", '  ref: "-\\01"', "-01"],
    ["leading escaped date", '  ref: "\\2026-03-01"', "2026-03-01"],
  ])(
    "does not short-circuit when the only quoted literal uses %s (w31-routine/565)",
    (_, metaLine, decoded) => {
      const files = {
        "main.bean": `2026-01-03 * "Shop"\n${metaLine}\n  Assets:Cash  -1 USD\n`,
      };
      expect(
        quotedMetaInSource(files, "main.bean")?.("2026-01-03", "ref", decoded),
      ).toBe(true);
    },
  );

  it("returns undefined when the only leading-escape string does not decode to a literal", () => {
    expect(
      quotedMetaInSource(
        {
          "main.bean":
            '2026-01-03 * "Shop"\n  note: "\\n123"\n  ref: 123\n  Assets:Cash  -1 USD\n',
        },
        "main.bean",
      ),
    ).toBeUndefined();
  });

  it.each([
    ["indented pushmeta", '  pushmeta ref: "00123"'],
    ["indented escaped pushmeta", '  pushmeta ref: "\\00123"'],
    ["recovered // pushmeta", '// pushmeta ref: "00123"'],
    ["recovered #tag pushmeta", '#review pushmeta ref: "00123"'],
    ["recovered option trailer", 'option "title" "T" pushmeta ref: "00123"'],
    ["BOM-prefixed pushmeta", '\uFEFFpushmeta ref: "00123"'],
  ])("reads quoted values from %s (w31-routine/565)", (_, pushLine) => {
    const source = [
      pushLine,
      '2026-01-03 * "Shop"',
      "  Assets:Cash  -1 USD",
      "",
    ].join("\n");
    const quoted = lookup({ "main.bean": source });
    expect(quoted("2026-01-03", "ref", "00123")).toBe(true);
  });

  it("ignores refused pushmeta statements (w31-routine/565)", () => {
    expect(
      quotedMetaInSource(
        {
          "main.bean":
            'pushmeta ref: "00123" "extra"\n2026-01-03 * "Shop"\n  Assets:Cash  -1 USD\n',
        },
        "main.bean",
      ),
    ).toBeUndefined();
  });

  it("reads indented, recovered, BOM-prefixed, date-glued, and CRLF directives (w31-routine/565)", () => {
    const quoted = lookup({
      "main.bean": [
        '\uFEFF2026-01-01 * "BOM"',
        '  r1: "001"',
        "  Assets:Cash  -1 USD",
        "",
        '  2026-01-02 * "Indented"',
        '    r2: "002"',
        "    Assets:Cash  -1 USD",
        "",
        '// 2026-01-03 * "Recovered"',
        '  r3: "003"',
        "  Assets:Cash  -1 USD",
        "",
        '2026-01-04* "Date-glued"',
        '  r4: "004\\5"',
        "  Assets:Cash  -1 USD",
        "",
        "2026-01-05commodity USD",
        '  r5: "005"',
        "",
      ].join("\n"),
    });
    expect(quoted("2026-01-01", "r1", "001")).toBe(true);
    expect(quoted("2026-01-02", "r2", "002")).toBe(true);
    expect(quoted("2026-01-03", "r3", "003")).toBe(true);
    expect(quoted("2026-01-04", "r4", "0045")).toBe(true);
    expect(quoted("2026-01-05", "r5", "005")).toBe(true);

    const crlf = lookup({
      "main.bean":
        'pushmeta batch: "0099"\r\n2026-01-06 * "CRLF"\r\n  ref: "001\\23"\r\n  Assets:Cash  -1 USD\r\n',
    });
    expect(crlf("2026-01-06", "batch", "0099")).toBe(true);
    expect(crlf("2026-01-06", "ref", "00123")).toBe(true);
  });
});

/**
 * w31-routine/345: `link_documents` reads a `document*` value only when Python holds
 * it as a `str`, which the wire's text does not say.
 */
describe("writtenMetaInSource", () => {
  /** A directive placed at `line` of `file`. */
  function at(date: string, file: string, line: number): DirectiveJson {
    const directive = {
      type: "transaction",
      date,
      flag: "*",
      narration: `${file}:${line}`,
      tags: [],
      links: [],
      postings: [],
    } as DirectiveJson;
    const ids = buildEntryIdMap([directive]);
    seedDirectiveSourceIds(
      [directive],
      new Map([[ids.get(directive)!, { filename: file, lineno: line }]]),
    );
    return directive;
  }

  it("reads the key's own line, on the entry or under a posting of the account", () => {
    const written = writtenMetaInSource({
      "main.bean": [
        "2026-01-01 open Assets:Cash USD",
        '2026-01-05 * "Shop"',
        "  #trip ^link",
        "  ; a comment",
        "  document_number: 1001 ; bare",
        "  ! Expenses:Food  5.00 USD",
        '    document_number: "77"',
        "  Assets:Cash",
        "    document_date: 2026-01-03",
        "    document_number: #77",
      ].join("\n"),
    });
    const entry = at("2026-01-05", "main.bean", 2);

    expect(written(entry, "document_number")).toBe("1001 ; bare");
    expect(written(entry, "document_number", "Expenses:Food")).toBe('"77"');
    expect(written(entry, "document_number", "Assets:Cash")).toBe("#77");
    expect(written(entry, "document_date", "Assets:Cash")).toBe("2026-01-03");
    // Neither the entry nor another posting holds a posting's key.
    expect(written(entry, "document_date")).toBeUndefined();
    expect(written(entry, "document_date", "Expenses:Food")).toBeUndefined();
  });

  it("reads a CRLF line", () => {
    const written = writtenMetaInSource({
      "main.bean":
        '2026-01-05 * "Shop"\r\n  document_number: 1001\r\n  Assets:Cash  -1 USD\r\n    document_q: "2"\r\n',
    });
    const entry = at("2026-01-05", "main.bean", 1);

    expect(written(entry, "document_number")).toBe("1001");
    expect(written(entry, "document_q", "Assets:Cash")).toBe('"2"');
  });

  it("reads no key inside a multi-line string", () => {
    const written = writtenMetaInSource({
      "main.bean": [
        '2026-01-05 * "Shop"',
        '  memo: "first',
        '  document_q: 5"',
        "  Assets:Cash  -1 USD",
      ].join("\n"),
    });

    expect(
      written(at("2026-01-05", "main.bean", 1), "document_q"),
    ).toBeUndefined();
  });

  it("reads an entry's key the block leaves out from the pushmeta open in its file", () => {
    const written = writtenMetaInSource({
      "main.bean": [
        'include "sub.bean"',
        'pushmeta document_number: "1004"',
        "pushmeta document_number: 1004 ; inner",
        '2026-01-05 * "A"',
        "  Assets:Cash  -1 USD",
        "popmeta document_number:",
        '2026-01-06 * "B"',
        "  Assets:Cash  -1 USD",
        "    document_number: 9",
        "popmeta document_number:",
        '2026-01-07 * "C"',
        "  Assets:Cash  -1 USD",
      ].join("\n"),
      "sub.bean": '2026-01-08 * "D"\n  Assets:Cash  -1 USD\n',
    });

    expect(written(at("2026-01-05", "main.bean", 4), "document_number")).toBe(
      "1004",
    );
    expect(written(at("2026-01-06", "main.bean", 7), "document_number")).toBe(
      '"1004"',
    );
    // A pushed key is the entry's, never a posting's.
    expect(
      written(at("2026-01-06", "main.bean", 7), "document_x", "Assets:Cash"),
    ).toBeUndefined();
    expect(
      written(at("2026-01-07", "main.bean", 11), "document_number"),
    ).toBeUndefined();
    // Each file starts with empty stacks.
    expect(
      written(at("2026-01-08", "sub.bean", 1), "document_number"),
    ).toBeUndefined();
  });

  it("says nothing for a directive with no source or no block at its line", () => {
    const written = writtenMetaInSource({
      "main.bean":
        '2026-01-05 * "Shop"\n  document: 1\n  Assets:Cash  -1 USD\n',
    });
    const placeless = { ...at("2026-01-05", "main.bean", 1) } as DirectiveJson;

    expect(written(placeless, "document")).toBeUndefined();
    expect(
      written(at("2026-01-05", "main.bean", 2), "document"),
    ).toBeUndefined();
    expect(
      written(at("2026-01-05", "other.bean", 1), "document"),
    ).toBeUndefined();
  });

  // w31-routine/565: indented, recovered, and BOM-prefixed pushmeta/popmeta and directives.
  it.each([
    [
      "indented pushmeta/popmeta",
      '  pushmeta document: "receipt.pdf"',
      "  popmeta document:",
    ],
    [
      "recovered // pushmeta/popmeta",
      '// pushmeta document: "receipt.pdf"',
      "// popmeta document:",
    ],
    [
      "recovered #tag pushmeta/popmeta",
      '#review pushmeta document: "receipt.pdf"',
      "#review popmeta document:",
    ],
    [
      "recovered option trailer pushmeta",
      'option "title" "T" pushmeta document: "receipt.pdf"',
      "popmeta document:",
    ],
    [
      "BOM-prefixed pushmeta",
      '\uFEFFpushmeta document: "receipt.pdf"',
      "popmeta document:",
    ],
  ])("resolves pushed metadata from %s (w31-routine/565)", (_, push, pop) => {
    const written = writtenMetaInSource({
      "main.bean": [
        push,
        '2026-01-05 * "A"',
        "  Assets:Cash  -1 USD",
        "",
        pop,
        '2026-01-06 * "B"',
        "  Assets:Cash  -1 USD",
      ].join("\n"),
    });
    expect(written(at("2026-01-05", "main.bean", 2), "document")).toBe(
      '"receipt.pdf"',
    );
    expect(
      written(at("2026-01-06", "main.bean", 6), "document"),
    ).toBeUndefined();
  });

  it("reads indented, recovered, BOM-prefixed, and date-glued directive blocks (w31-routine/565)", () => {
    const written = writtenMetaInSource({
      "main.bean": [
        '\uFEFF2026-01-01 * "BOM"',
        "  document_number: 1001",
        "  Assets:Cash  -1 USD",
        "",
        '  2026-01-02 * "Indented"',
        "    document_number: 1002",
        "    Assets:Cash  -1 USD",
        '      document_q: "77"',
        "",
        '// 2026-01-03 * "Recovered"',
        "  document_number: 1003",
        "  Assets:Cash  -1 USD",
        "",
        '2026-01-04* "Date-glued"',
        '  document_number: "\\1004"',
        "  Assets:Cash  -1 USD",
      ].join("\n"),
    });
    expect(written(at("2026-01-01", "main.bean", 1), "document_number")).toBe(
      "1001",
    );
    expect(written(at("2026-01-02", "main.bean", 5), "document_number")).toBe(
      "1002",
    );
    expect(
      written(at("2026-01-02", "main.bean", 5), "document_q", "Assets:Cash"),
    ).toBe('"77"');
    expect(written(at("2026-01-03", "main.bean", 10), "document_number")).toBe(
      "1003",
    );
    expect(written(at("2026-01-04", "main.bean", 14), "document_number")).toBe(
      '"\\1004"',
    );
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

  // w31-routine/257: stock refuses a bare date that is no calendar day, so such a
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
