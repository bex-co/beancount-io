import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  buildEntrySourceDetailsMap,
  buildEntrySourceLocationMap,
  buildSourceDetailsProbe,
  declarationSyntax,
  deleteSliceFromFile,
  endPushScopePlan,
  entryBalances,
  findEntrySlice,
  findEntrySliceBySourceSha,
  includeTraversalOrder,
  indexDatedBlocks,
  isTransactionBlock,
  loadedFiles,
  normalizeSliceReplacement,
  replaceSliceInFile,
  replacementLineEnding,
  servedReplacementSlice,
  servedSliceText,
  sliceSha256,
  slicesWithPushScopes,
  sourceDetailsFromProbe,
  splitIntoBlocks,
  stockLoadOrder,
  VisualInventory,
  type EntrySlice,
} from "../source-slice";
import { entryIdFor, hashEntry } from "../entry-hash";
import { withDeclarationsAsRead } from "../parseable-files";
import { bookedBlockParserFromModule } from "../booked-block-parser";
import { strayQuoteTokens } from "../stray-quotes";
import { appendBlocks } from "@/features/ledger/utils/line-ending";
import golden from "./source-slice.golden.json";

/**
 * Golden-parity tests for the source-slice module.
 *
 * `source-slice.golden.json` carries, for one representative multi-file ledger:
 *   - `files` / `entryPoint`: the raw FileMap;
 *   - `entries[]`: for every entry, the `hash` ({@link entryBalances}'s
 *     `exclude_meta` `hashEntry` value), the exact `slice` text + `sha256`, and
 *     the `before`/`after` context balances — all captured from the REAL Python
 *     fava-slim `SourceSliceModule.context` (via `beancount-ledger/.venv`);
 *   - `delete_groceries` / `update_groceries`: the byte-exact new file content
 *     the real Python `delete_source_slice` / `update_source_slice` produced;
 *   - `fullDirectives`: the full booked ledger `DirectiveJson[]` from the real
 *     `@rustledger/wasm` engine (`Ledger.fromFiles(...).getDirectives()`), the
 *     input to `entryBalances`;
 *   - `blockParses`: a `blockText -> DirectiveJson` map captured by running the
 *     real WASM `parse()` on each split block — the injected `BlockParser` for
 *     `findEntrySlice`, so these unit tests stay off the live WASM path (kept for
 *     `scripts/verify-rustledger.ts`) while still asserting against real engine
 *     output.
 */

interface GoldenEntry {
  hash: string;
  type: string;
  slice: string;
  sha256: string;
  before: Record<string, string[]> | null;
  after: Record<string, string[]> | null;
}

interface Golden {
  files: FileMap;
  entryPoint: string;
  entries: GoldenEntry[];
  delete_groceries: { hash: string; sha256: string; new_main_content: string };
  update_groceries: {
    hash: string;
    sha256: string;
    new_content: string;
    new_sha256: string;
    new_main_content: string;
  };
  fullDirectives: DirectiveJson[];
  blockParses: Record<string, DirectiveJson>;
  costSpecCases: Array<{
    source: string;
    rawDirective: DirectiveJson;
    bookedDirective: DirectiveJson;
  }>;
}

const data = golden as unknown as Golden;

/** Injected block parser backed by the captured real-WASM per-block parses. */
const parseBlock = (blockText: string): DirectiveJson[] => {
  const directive = data.blockParses[blockText];
  return directive ? [directive] : [];
};

const groceries = data.entries.find(
  (e) => e.type === "Transaction" && e.slice.includes("Groceries"),
)!;
const salary = data.entries.find(
  (e) => e.type === "Transaction" && e.slice.includes('"Salary"'),
)!;
const buyStock = data.entries.find(
  (e) => e.type === "Transaction" && e.slice.includes("Buy stock"),
)!;
const balanceEntry = data.entries.find((e) => e.type === "Balance")!;
const noteEntry = data.entries.find((e) => e.type === "Note")!;

describe("splitIntoBlocks", () => {
  it("splits the entry file into dated + keyword blocks, skipping blanks", () => {
    const blocks = splitIntoBlocks(data.files["main.beancount"]);
    // option, include, 4 dated txns/directives + balance/note/event = 8 dated.
    const dated = blocks.filter((b) => b.isDated);
    expect(dated).toHaveLength(6);
    // The first two blocks are the option + include keyword lines.
    expect(blocks[0].isDated).toBe(false);
    expect(blocks[0].text).toBe('option "operating_currency" "USD"');
    expect(blocks[1].text).toBe('include "accounts.beancount"');
  });

  it("does not include trailing blank lines in a block (fava _find_entry_lines)", () => {
    const blocks = splitIntoBlocks(data.files["main.beancount"]);
    const salaryBlock = blocks.find((b) => b.text.includes("Salary"))!;
    expect(salaryBlock.text).toBe(salary.slice);
    // The line after the block must be the blank separator.
    const lines = data.files["main.beancount"].split("\n");
    expect(lines[salaryBlock.endLine]).toBe("");
  });

  // w31-routine/294: stock's lexer reads a statement's keyword whatever is written
  // against it, so the line starts a statement; a key does not.
  it("starts a block at a statement's keyword with a token written against it", () => {
    const blocks = splitIntoBlocks(
      [
        "pushtag1 #trip",
        "  ref: 1",
        "pushtag#trip",
        'includes "a.bean"',
        "pushtag: #trip",
        "option-x: 1",
        "",
      ].join("\n"),
    );
    expect(
      blocks.map(({ text, startLine, isDated }) => [startLine, text, isDated]),
    ).toEqual([
      [0, "pushtag1 #trip\n  ref: 1", false],
      [2, "pushtag#trip", false],
      [3, 'includes "a.bean"', false],
    ]);
  });

  it("treats a whitespace-only line as a blank block terminator", () => {
    const blocks = splitIntoBlocks(
      '2024-01-01 * "one"\n  Assets:Cash  1 USD\n   \n  Expenses:Food -1 USD\n',
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0].text).toBe('2024-01-01 * "one"\n  Assets:Cash  1 USD');
  });
});

/** Lines inside a quoted string are content, not block layout (w4/m34). */
describe("splitIntoBlocks — multiline strings", () => {
  const texts = (source: string) =>
    splitIntoBlocks(source).map((block) => block.text);

  it.each([
    ["an unindented line", '2024-03-01 note Assets:Cash "one\ntwo\nthree"'],
    ["a blank line", '2024-03-01 note Assets:Cash "one\n\ntwo"'],
    [
      "a date-like line",
      '2024-03-01 note Assets:Cash "one\n2024-03-02 open Assets:Phantom"',
    ],
    ["an indented line", '2024-03-01 note Assets:Cash "one\n  two"'],
  ])("keeps %s inside the literal in its block", (_case, note) => {
    const source = `${note}\n\n2024-03-05 note Assets:Cash "after"\n`;
    expect(texts(source)).toEqual([
      note,
      '2024-03-05 note Assets:Cash "after"',
    ]);
  });

  it("ends the header after a multiline narration and keeps its postings", () => {
    const txn = [
      '2024-03-09 * "Payee" "two-line',
      'narration"',
      "  Expenses:Food   1.25 USD",
      "  Assets:Cash",
    ].join("\n");
    const [block] = splitIntoBlocks(`${txn}\n`);
    expect(block.text).toBe(txn);
    expect(block.headerEndLine).toBe(1);
    expect(block.endLine).toBe(4);
  });

  it("honors escaped quotes and backslashes", () => {
    const note = '2024-03-01 note Assets:Cash "say \\"hi\\"\nC:\\\\dir\\\\"';
    expect(texts(`${note}\n2024-03-02 note Assets:Cash "next"`)).toEqual([
      note,
      '2024-03-02 note Assets:Cash "next"',
    ]);
  });

  it("ignores a quote inside a comment", () => {
    const source =
      '2024-03-01 open Assets:Cash ; an "unclosed comment\n2024-03-02 note Assets:Cash "x"';
    expect(texts(source)).toHaveLength(2);
  });

  it("keeps a date-like line inside a string a line between blocks opens out of any block (w31-routine/301)", () => {
    // Stock reads the `Cafe` past `old` (w31-routine/285), and the `open` as its
    // narration's text.
    const source = [
      'old 2026-08-30 * "Cafe" "Latte',
      "2026-08-31 open Assets:Phantom",
      'more"',
      "  Assets:Cash  -3.00 USD",
      "  Equity:O",
      "",
      "2026-09-01 open Assets:Real",
      "",
    ].join("\n");
    expect(texts(source)).toEqual(["2026-09-01 open Assets:Real"]);
  });

  it("keeps CRLF line endings inside the block text", () => {
    const note = '2024-03-01 note Assets:Cash "one\r\ntwo"\r';
    expect(texts(`${note}\n\r\n2024-03-02 note Assets:Cash "x"`)[0]).toBe(note);
  });

  it("reads a quote that never closes as no string's start", () => {
    const source = [
      '2024-03-01 note Assets:Cash "never closed',
      "",
      "2024-03-02 note Assets:Cash fine",
    ].join("\n");
    expect(texts(source)).toEqual([
      '2024-03-01 note Assets:Cash "never closed',
      "2024-03-02 note Assets:Cash fine",
    ]);
  });

  // w31-routine/266: stock's lexer opens a string only where a token starts and the
  // string closes, so a `"` it reads inside an invalid token opens none.
  it("reads the strings stock's lexer reads around a stray quote", () => {
    const monitor = [
      '2024-03-01 * "BESTBUY" "Dell 27" Monitor"',
      "  Liabilities:Card  -199.00 USD",
      "  Expenses:Home",
    ].join("\n");
    const coffee = [
      '2024-03-02 * "BLUE BOTTLE" "Coffee"',
      "  Assets:Cash  -4.50 USD",
      "  Expenses:Food",
    ].join("\n");
    expect(texts(`${monitor}\n\n${coffee}\n`)).toEqual([monitor, coffee]);
    // `"never closed` closes at `"fine`; then `fine"` is an invalid token,
    // and stock reads one directive over the three lines.
    const closed = [
      '2024-03-01 note Assets:Cash "never closed',
      "",
      '2024-03-02 note Assets:Cash "fine"',
    ].join("\n");
    expect(texts(closed)).toEqual([closed]);
  });

  it("deletes and replaces the whole multiline block, keeping neighbors", () => {
    const source = [
      '2024-03-01 note Assets:Cash "keep before"',
      "",
      '2024-03-02 note Assets:Cash "one',
      "",
      'two"',
      "",
      '2024-03-03 note Assets:Cash "keep after"',
      "",
    ].join("\n");
    const block = splitIntoBlocks(source)[1];
    // One separator goes with the entry (w23-routine/055).
    expect(deleteSliceFromFile(source, block.startLine, block.endLine)).toBe(
      [
        '2024-03-01 note Assets:Cash "keep before"',
        "",
        '2024-03-03 note Assets:Cash "keep after"',
        "",
      ].join("\n"),
    );
    expect(
      replaceSliceInFile(
        source,
        block.startLine,
        block.endLine,
        '2024-03-02 note Assets:Cash "edited"',
      ),
    ).toBe(
      [
        '2024-03-01 note Assets:Cash "keep before"',
        "",
        '2024-03-02 note Assets:Cash "edited"',
        "",
        '2024-03-03 note Assets:Cash "keep after"',
        "",
      ].join("\n"),
    );
  });
});

describe("single-parse source details probe", () => {
  // w31-routine/282: a quoted marker closed the string of a quote no later one
  // closes, so the blocks below it were the string's text and had no source.
  it("marks the blocks below a quote no later one closes without closing it", () => {
    const source = [
      "2026-08-29 open Assets:Cash USD",
      '2026-08-30 note Assets:Cash "called the bank',
      "",
      "2026-08-31 balance Assets:Cash  0.00 USD",
      "2026-09-01 price USD 1.00 CAD",
      "",
    ].join("\n");
    const strays = (text: string) =>
      strayQuoteTokens(text).map(({ start, end }) => text.slice(start, end));
    const probe = buildSourceDetailsProbe({ "main.bean": source });
    const annotated = probe.files["main.bean"];
    expect(strays(annotated)).toEqual(strays(source));
    expect(annotated).not.toMatch(new RegExp(`${probe.markerKey}: "`, "u"));
    expect(probe.detailsByMarker.get("2")).toEqual({
      filename: "main.bean",
      lineno: 4,
    });
  });

  it("places the marker after a multiline header, outside the literal", () => {
    const source = [
      '2024-03-01 note Assets:Cash "one',
      "",
      'two"',
      '2024-03-02 * "Payee" "multi',
      'line"',
      "  Assets:Cash  1 USD",
      "  Expenses:Food",
      "",
    ].join("\n");
    const probe = buildSourceDetailsProbe({ "main.bean": source });
    const marker = (n: number) => `  ${probe.markerKey}: ${n}`;
    expect(probe.files["main.bean"].split("\n")).toEqual([
      '2024-03-01 note Assets:Cash "one',
      "",
      'two"',
      marker(0),
      '2024-03-02 * "Payee" "multi',
      'line"',
      marker(1),
      "  Assets:Cash  1 USD",
      "  Expenses:Food",
      "",
    ]);
    expect(probe.detailsByMarker.get("1")).toEqual({
      filename: "main.bean",
      lineno: 4,
    });
  });

  it("preserves line provenance and duplicate occurrence ids", () => {
    const files = {
      "main.bean": [
        "2024-01-01 open Assets:Cash USD",
        "",
        "2024-01-01 open Assets:Cash USD",
        "",
      ].join("\n"),
    };
    const probe = buildSourceDetailsProbe(files);
    const markers = [
      ...probe.files["main.bean"].matchAll(
        new RegExp(`  ${probe.markerKey}: (\\d+)$`, "gmu"),
      ),
    ].map((match) => match[1]);
    const directives: DirectiveJson[] = markers.map((marker) => ({
      type: "open",
      date: "2024-01-01",
      account: "Assets:Cash",
      currencies: ["USD"],
      meta: { [probe.markerKey]: marker },
    }));

    const details = sourceDetailsFromProbe(directives, probe);
    const base = hashEntry(directives[0]);
    expect(details.get(base)).toEqual({ filename: "main.bean", lineno: 1 });
    expect(details.get(`${base}:1`)).toEqual({
      filename: "main.bean",
      lineno: 3,
    });
  });

  // w31-routine/389: the journal resolves a `document*` value from the file of the
  // entry it is on, so a syntax-only index keeps those entries' files too.
  it("keeps the source of an entry with a document* key in a syntax-only index", () => {
    const files = {
      "books/2024.bean": [
        '2024-01-05 document Expenses:Food "r.pdf"',
        '2024-01-06 * "on the entry"',
        '  document: "r.pdf"',
        "  Expenses:Food  1 USD",
        "  Assets:Cash",
        '2024-01-07 * "on a posting"',
        "  Expenses:Food  1 USD",
        '    document_scan: "r.pdf"',
        "  Assets:Cash",
        '2024-01-08 * "none"',
        '  receipt: "r.pdf"',
        "  Expenses:Food  1 USD",
        "  Assets:Cash",
        "",
      ].join("\n"),
    };
    const probe = buildSourceDetailsProbe(files);
    const marker = (n: number) => ({ [probe.markerKey]: String(n) });
    const posting = (account: string, meta?: Record<string, string>) => ({
      account,
      units: { number: "1", currency: "USD" },
      ...(meta ? { meta } : {}),
    });
    const txn = (
      date: string,
      narration: string,
      meta: Record<string, string>,
      postingMeta?: Record<string, string>,
    ): DirectiveJson => ({
      type: "transaction",
      date,
      flag: "*",
      narration,
      tags: [],
      links: [],
      meta,
      postings: [posting("Expenses:Food", postingMeta), posting("Assets:Cash")],
    });
    const directives: DirectiveJson[] = [
      {
        type: "document",
        date: "2024-01-05",
        account: "Expenses:Food",
        path: "r.pdf",
        meta: marker(0),
      },
      txn("2024-01-06", "on the entry", { document: "r.pdf", ...marker(1) }),
      txn("2024-01-07", "on a posting", marker(2), { document_scan: "r.pdf" }),
      txn("2024-01-08", "none", { receipt: "r.pdf", ...marker(3) }),
    ];

    const details = sourceDetailsFromProbe(directives, probe, {
      syntaxOnly: true,
    });
    const lines = directives.map(
      (directive) => details.get(hashEntry(directive))?.lineno,
    );
    expect(lines).toEqual([1, 2, 6, undefined]);
    expect(details.get(hashEntry(directives[1]))?.filename).toBe(
      "books/2024.bean",
    );
  });
});

// w21/655: Beancount gives a note its inline tags and links and gives a note or
// document the tags `pushtag` holds; rustledger's JSON carries none of them.
describe("source probe syntax for notes and pushed tags", () => {
  it("recovers a note's tags and links, and pushed tags until poptag", () => {
    const source = [
      "2024-01-01 open Assets:Cash",
      "pushtag #trip",
      '2024-02-01 note Assets:Cash "dispute filed" #dispute ^case-42 ; #not-a-tag',
      '2024-02-02 document Assets:Cash "r.pdf"',
      '2024-02-03 * "coffee"',
      "  Assets:Cash -1 USD",
      "  Expenses:Food",
      "poptag #trip",
      '2024-02-04 note Assets:Cash "after"',
      "",
    ].join("\n");
    const probe = buildSourceDetailsProbe({ "main.bean": source });
    const byLine = new Map(
      [...probe.detailsByMarker.values()].map((detail) => [
        detail.lineno,
        detail,
      ]),
    );

    expect(byLine.get(3)).toMatchObject({
      syntaxTags: ["dispute", "trip"],
      syntaxLinks: ["case-42"],
    });
    expect(byLine.get(4)).toMatchObject({ syntaxTags: ["trip"] });
    expect(byLine.get(4)?.syntaxLinks).toBeUndefined();
    // A transaction's pushed tags are the engine's; the probe adds none.
    expect(byLine.get(5)?.syntaxTags).toBeUndefined();
    expect(byLine.get(9)?.syntaxTags).toBeUndefined();
  });

  // w31-routine/294: stock's lexer reads a tag written against the keyword as its
  // field, and refuses a token written there, pushing nothing.
  it("pushes a tag written against the keyword, and nothing for a token there", () => {
    const source = [
      "2024-01-01 open Assets:Cash",
      "pushtag#trip;why",
      "pushtag1 #glued",
      "pushtags #plural",
      '2024-02-01 note Assets:Cash "called"',
      "poptag#trip",
      '2024-02-04 note Assets:Cash "after"',
      "",
    ].join("\n");
    const probe = buildSourceDetailsProbe({ "main.bean": source });
    const byLine = new Map(
      [...probe.detailsByMarker.values()].map((detail) => [
        detail.lineno,
        detail,
      ]),
    );
    expect(byLine.get(5)).toMatchObject({ syntaxTags: ["trip"] });
    expect(byLine.get(7)?.syntaxTags).toBeUndefined();
  });
});

// w31-routine/295: stock's parser reads a note or document from an indented line, or
// past an error on its line, with its own tags and links and the pushed ones,
// and applies a `pushtag` or `poptag` it reads so. The probe reads each file
// as the engine is handed it, so each is a block with its own marker.
describe("source probe for declarations stock reads past an error", () => {
  const probeOf = (lines: string[]) => {
    const probe = buildSourceDetailsProbe(
      { "main.bean": lines.join("\n") },
      undefined,
      withDeclarationsAsRead,
    );
    const byLine = new Map(
      [...probe.detailsByMarker.values()].map((detail) => [
        detail.lineno,
        detail,
      ]),
    );
    return { probe, byLine };
  };

  it("marks a note indented in a directive, and a document run onto a posting, with their tags and links", () => {
    const { probe, byLine } = probeOf([
      "2024-01-01 open Assets:Cash",
      "pushtag #p",
      '2024-02-01 event "employer" "Acme"',
      '  2024-02-02 note Assets:Cash "called" #t1 ^call-1',
      '2024-02-03 * "coffee"',
      "  Assets:Cash -1 USD",
      '  Expenses:Food  1 USD 2024-02-04 document Assets:Cash "r.pdf" #t2 ^d1',
      "poptag #p",
      "",
    ]);
    expect(byLine.get(4)).toEqual({
      filename: "main.bean",
      lineno: 4,
      syntaxTags: ["t1", "p"],
      syntaxLinks: ["call-1"],
    });
    expect(byLine.get(7)).toEqual({
      filename: "main.bean",
      lineno: 7,
      syntaxTags: ["t2", "p"],
      syntaxLinks: ["d1"],
    });
    // Stock drops the event and the coffee the declarations are read in.
    expect([...byLine.keys()]).toEqual([1, 4, 7]);
    // Each marker follows its declaration's line in the file as written.
    const marker = (line: number) =>
      `  ${probe.markerKey}: ${
        [...probe.detailsByMarker].find(
          ([, detail]) => detail.lineno === line,
        )![0]
      }`;
    expect(probe.files["main.bean"].split("\n")).toEqual([
      "2024-01-01 open Assets:Cash",
      marker(1),
      "pushtag #p",
      '2024-02-01 event "employer" "Acme"',
      '  2024-02-02 note Assets:Cash "called" #t1 ^call-1',
      marker(4),
      '2024-02-03 * "coffee"',
      "  Assets:Cash -1 USD",
      '  Expenses:Food  1 USD 2024-02-04 document Assets:Cash "r.pdf" #t2 ^d1',
      marker(7),
      "poptag #p",
      "",
    ]);
  });

  it("applies a pushtag and a poptag stock reads past an error", () => {
    const { byLine } = probeOf([
      "2024-01-01 open Assets:Cash",
      "#TODO pushtag #trip",
      '2024-02-01 note Assets:Cash "a"',
      '2024-02-02 event "e" "x"',
      "  poptag #trip",
      '2024-02-03 note Assets:Cash "b"',
      "",
    ]);
    expect(byLine.get(3)).toMatchObject({ syntaxTags: ["trip"] });
    expect(byLine.get(6)).toEqual({ filename: "main.bean", lineno: 6 });
  });

  it("reads a declaration on an indented line no dated directive holds", () => {
    const { byLine } = probeOf([
      "2024-01-01 open Assets:Cash",
      "",
      "  pushtag #p",
      "pushtag #q",
      '  2024-02-01 note Assets:Cash "a" #t1 ^l1',
      "poptag #q",
      '2024-02-02 document Assets:Cash "r.pdf"',
      "",
      "  poptag #p",
      '2024-02-03 note Assets:Cash "b"',
      "",
    ]);
    expect(byLine.get(5)).toEqual({
      filename: "main.bean",
      lineno: 5,
      syntaxTags: ["t1", "p", "q"],
      syntaxLinks: ["l1"],
    });
    expect(byLine.get(7)).toMatchObject({ syntaxTags: ["p"] });
    expect(byLine.get(10)?.syntaxTags).toBeUndefined();
  });

  it("reads the tags and links of a note read past a second date or a tag", () => {
    const { byLine } = probeOf([
      "2024-01-01 open Assets:Cash",
      '2024-02-01 2024-02-02 note Assets:Cash "a" #t1',
      '#review 2024-02-03 note Assets:Cash "b" ^l',
      "",
    ]);
    expect(byLine.get(2)).toMatchObject({ syntaxTags: ["t1"] });
    expect(byLine.get(3)).toEqual({
      filename: "main.bean",
      lineno: 3,
      syntaxLinks: ["l"],
    });
  });
});

// w31-routine/296: the probe reads a note's or document's header with stock's lexer
// rules: a `\r` before the line break is whitespace, a token may be written
// against the one before it, and the string may span lines. A CRLF file
// reads as its LF twin.
describe("source probe syntax read as stock's lexer reads a header", () => {
  const byLineOf = (lines: string[], ending = "\n") =>
    new Map(
      [
        ...buildSourceDetailsProbe(
          { "main.bean": lines.join(ending) },
          undefined,
          withDeclarationsAsRead,
        ).detailsByMarker.values(),
      ].map(({ lineno, syntaxTags, syntaxLinks }) => [
        lineno,
        { syntaxTags, syntaxLinks },
      ]),
    );

  it.each(["\n", "\r\n"])(
    "reads a note's tags and links, and pushed tags, with %j line endings",
    (ending) => {
      const byLine = byLineOf(
        [
          "2024-01-01 open Assets:Cash",
          "pushtag #trip",
          '2024-02-01 note Assets:Cash "counted"',
          '2024-02-02 document Assets:Cash "r.pdf"',
          "poptag #trip",
          '2024-02-03 note Assets:Cash "plain" #audit ^n-1 ; #no',
          '2024-02-04 event "e" "x"',
          '  2024-02-05 note Assets:Cash "called" #t1 ^call-1',
          "",
        ],
        ending,
      );
      expect(byLine.get(3)).toEqual({ syntaxTags: ["trip"] });
      expect(byLine.get(4)).toEqual({ syntaxTags: ["trip"] });
      expect(byLine.get(6)).toEqual({
        syntaxTags: ["audit"],
        syntaxLinks: ["n-1"],
      });
      expect(byLine.get(8)).toEqual({
        syntaxTags: ["t1"],
        syntaxLinks: ["call-1"],
      });
    },
  );

  it("reads an account, tag or link written against the token before it", () => {
    const byLine = byLineOf([
      "2024-01-01 open Assets:Cash",
      '2024-02-01 note Assets:Cash"counted" #a1 ^l1',
      '2024-02-02 note Assets:Cash "counted"#a2^l2#b2 ; #no',
      '2024-02-03 document Assets:Cash"r.pdf"#d3',
      '2024-02-04 note Assets:Cash "say \\"hi\\" #no;"#a4',
      "",
    ]);
    expect(byLine.get(2)).toEqual({ syntaxTags: ["a1"], syntaxLinks: ["l1"] });
    expect(byLine.get(3)).toEqual({
      syntaxTags: ["a2", "b2"],
      syntaxLinks: ["l2"],
    });
    expect(byLine.get(4)).toEqual({ syntaxTags: ["d3"] });
    expect(byLine.get(5)).toEqual({ syntaxTags: ["a4"] });
  });

  it.each(["\n", "\r\n"])(
    "reads the tags after a string that spans lines, with %j line endings",
    (ending) => {
      const byLine = byLineOf(
        [
          "2024-01-01 open Assets:Cash",
          '2024-02-01 note Assets:Cash "counted',
          "",
          '2024-02-09 the till" #audit ^n1',
          "pushtag #trip",
          '2024-02-02 note Assets:Cash "a',
          'b"#t2',
          '  k: "#no"',
          "poptag #trip",
          "",
        ],
        ending,
      );
      expect(byLine.get(2)).toEqual({
        syntaxTags: ["audit"],
        syntaxLinks: ["n1"],
      });
      expect(byLine.get(6)).toEqual({ syntaxTags: ["t2", "trip"] });
    },
  );

  it("gives a note its pushed tags where its own cannot be read", () => {
    const byLine = byLineOf([
      "2024-01-01 open Assets:Cash",
      "pushtag #trip",
      '2024-02-01 note assets:cash "x" #own',
      '2024-02-02 * "coffee" #t',
      "  Assets:Cash -1 USD",
      "  Expenses:Food",
      "poptag #trip",
      "",
    ]);
    expect(byLine.get(3)).toEqual({ syntaxTags: ["trip"] });
    // A transaction's pushed tags are the engine's; the probe adds none.
    expect(byLine.get(4)).toEqual({});
  });
});

describe("declarationSyntax", () => {
  it("reads a header from where it starts in the text", () => {
    const text = 'x 2024-02-01note Assets:Cash\t"a"\r#t ^l #t\r\n#no';
    expect(declarationSyntax(text, 2)).toEqual({ tags: ["t"], links: ["l"] });
    expect(declarationSyntax(text)).toBeUndefined();
    expect(declarationSyntax('2024-02-01 * "a" #t')).toBeUndefined();
    expect(declarationSyntax('2024-02-01 note Assets:Cash "a')).toEqual({
      tags: [],
      links: [],
    });
  });
});

describe("findEntrySlice — Fava parity", () => {
  it("locates each entry's slice + sha256 byte-for-byte", () => {
    for (const entry of data.entries) {
      const found = findEntrySlice(
        data.files,
        data.entryPoint,
        entry.hash,
        parseBlock,
      );
      expect(found).not.toBeNull();
      expect(found!.slice).toBe(entry.slice);
      expect(found!.sha256).toBe(entry.sha256);
    }
  });

  it("locates entries in the included accounts.beancount file", () => {
    const openEntry = data.entries.find((e) => e.type === "Open")!;
    const found = findEntrySlice(
      data.files,
      data.entryPoint,
      openEntry.hash,
      parseBlock,
    );
    expect(found).not.toBeNull();
    expect(found!.file).toBe("accounts.beancount");
    expect(found!.slice).toBe(openEntry.slice);
  });

  it("returns null for an unknown hash", () => {
    const found = findEntrySlice(
      data.files,
      data.entryPoint,
      "deadbeefdeadbeefdeadbeefdeadbeef",
      parseBlock,
    );
    expect(found).toBeNull();
  });
});

// w31-routine/194: stock books a total cost's per-unit figure to 28 digits, where the
// engine keeps 29, and keys a lot by its cost as a decimal, so `{10.00 USD}`
// and `{10 USD}` on one date are one lot. w31-routine/275: Fava 1.31's `context()`
// lists an account's positions in the order it took them, from a `dict` that
// keeps the cost it first stored. Each expected list is Fava 1.31's on the
// same text.
describe("entryBalances — lots as Fava 1.31's CounterInventory holds them", () => {
  const lot = (
    date: string,
    units: string,
    number:
      | { kind: "per_unit"; value: string }
      | {
          kind: "per_unit_from_total";
          per_unit: string;
          total: string;
        },
    lotDate = date,
  ): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration: `buy ${units}`,
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Broker",
        units: { number: units, currency: "QAV" },
        cost: { number, currency: "USD", date: lotDate },
      },
      { account: "Assets:Cash", units: { number: "-1", currency: "USD" } },
    ],
  });
  const at = (value: string) => ({ kind: "per_unit" as const, value });
  const assertion: DirectiveJson = {
    type: "balance",
    date: "2026-02-05",
    account: "Assets:Broker",
    amount: { number: "12", currency: "QAV" },
  };
  const cash = (date: string, number: string, currency: string) =>
    ({
      type: "transaction",
      date,
      flag: "*",
      narration: `wallet ${currency}`,
      tags: [],
      links: [],
      postings: [
        { account: "Assets:Wallet", units: { number, currency } },
        { account: "Assets:Cash", units: { number: `-${number}`, currency } },
      ],
    }) as DirectiveJson;

  it("prints a total cost to 28 digits and merges decimal-equal costs", () => {
    const balances = entryBalances(
      [
        lot("2026-02-01", "3", {
          kind: "per_unit_from_total",
          per_unit: "33.333333333333333333333333333",
          total: "100",
        }),
        lot("2026-02-02", "1.00", { kind: "per_unit", value: "10.00" }),
        lot("2026-02-02", "2", { kind: "per_unit", value: "10" }),
        // A sale from the total-cost lot carries the engine's 29 digits.
        lot(
          "2026-02-03",
          "-1",
          { kind: "per_unit", value: "33.333333333333333333333333333" },
          "2026-02-01",
        ),
        assertion,
      ],
      hashEntry(assertion),
    );
    expect(balances?.before["Assets:Broker"]).toEqual([
      "2 QAV {33.33333333333333333333333333 USD, 2026-02-01}",
      "3.00 QAV {10.00 USD, 2026-02-02}",
    ]);
  });

  it("lists lots in the order taken, the reduced one where it was", () => {
    const one = lot("2026-02-01", "10", at("30.00"));
    const two = lot("2026-03-01", "10", at("10.00"));
    const three = lot("2026-04-01", "10", at("20.00"));
    const sale = lot("2026-05-01", "-5", at("30.00"), "2026-02-01");
    const balances = entryBalances([one, two, three, sale], hashEntry(sale));
    expect(balances?.before["Assets:Broker"]).toEqual([
      "10 QAV {30.00 USD, 2026-02-01}",
      "10 QAV {10.00 USD, 2026-03-01}",
      "10 QAV {20.00 USD, 2026-04-01}",
    ]);
    expect(balances?.after?.["Assets:Broker"]).toEqual([
      "5 QAV {30.00 USD, 2026-02-01}",
      "10 QAV {10.00 USD, 2026-03-01}",
      "10 QAV {20.00 USD, 2026-04-01}",
    ]);
  });

  it("lists a currency taken first before USD", () => {
    const dollars = cash("2026-05-03", "20.00", "USD");
    const balances = entryBalances(
      [cash("2026-05-02", "50.00", "EUR"), dollars],
      hashEntry(dollars),
    );
    expect(balances?.after?.["Assets:Wallet"]).toEqual([
      "50.00 EUR",
      "20.00 USD",
    ]);
  });

  it("lists a lot sold to zero and bought again after the lots kept", () => {
    const rebuy = lot("2026-02-05", "4", at("10"), "2026-02-02");
    const balances = entryBalances(
      [
        lot("2026-02-02", "3", at("10")),
        lot("2026-02-03", "1", at("20")),
        lot("2026-02-04", "-3", at("10"), "2026-02-02"),
        rebuy,
      ],
      hashEntry(rebuy),
    );
    expect(balances?.before["Assets:Broker"]).toEqual([
      "1 QAV {20 USD, 2026-02-03}",
    ]);
    expect(balances?.after?.["Assets:Broker"]).toEqual([
      "1 QAV {20 USD, 2026-02-03}",
      "4 QAV {10 USD, 2026-02-02}",
    ]);
  });
});

describe("findEntrySlice — booked total/compound costs", () => {
  it.each(data.costSpecCases)(
    "locates $bookedDirective.narration after isolated-block booking",
    ({ source, rawDirective, bookedDirective }) => {
      const free = jest.fn();
      const parseBooked = bookedBlockParserFromModule({
        Ledger: {
          fromFiles: () => ({
            getDirectives: () => [bookedDirective],
            free,
          }),
        },
      } as never);
      const bookedHash = hashEntry(bookedDirective);

      // This is the regression: mod.parse() returns the raw CostSpec and its
      // hash does not match the full-ledger booked directive.
      expect(hashEntry(rawDirective)).not.toBe(bookedHash);
      expect(
        findEntrySlice(
          { "main.bean": source },
          "main.bean",
          bookedHash,
          parseBooked,
        )?.slice,
      ).toBe(source);
      expect(free).toHaveBeenCalledTimes(1);
    },
  );
});

describe("buildEntrySourceLocationMap", () => {
  it("restores beancount filename/lineno metadata in entry-id order", () => {
    const locations = buildEntrySourceLocationMap(
      data.files,
      data.entryPoint,
      parseBlock,
    );
    const expected = findEntrySlice(
      data.files,
      data.entryPoint,
      salary.hash,
      parseBlock,
    )!;

    expect(locations.get(salary.hash)).toEqual({
      filename: expected.file,
      lineno: expected.startLine + 1,
    });
  });

  it("recovers inline Document tags/links omitted by the WASM wire", () => {
    const document: DirectiveJson = {
      type: "document",
      date: "2024-02-01",
      account: "Assets:Cash",
      path: "receipt.pdf",
    };
    const block =
      '2024-02-01 document Assets:Cash "receipt.pdf" #receipt#tax ^paper^scan ; #comment';
    const details = buildEntrySourceDetailsMap(
      { "main.bean": `${block}\n` },
      "main.bean",
      (text) => (text === block ? [document] : []),
    );

    expect(details.get(hashEntry(document))).toEqual({
      filename: "main.bean",
      lineno: 1,
      syntaxTags: ["receipt", "tax"],
      syntaxLinks: ["paper", "scan"],
    });
  });

  it("can restrict source recovery to Document blocks", () => {
    const document: DirectiveJson = {
      type: "document",
      date: "2024-02-01",
      account: "Assets:Cash",
      path: "receipt.pdf",
    };
    const documentBlock =
      '2024-02-01 document Assets:Cash "receipt.pdf" #receipt';
    const parsedBlocks: string[] = [];
    const details = buildEntrySourceDetailsMap(
      {
        "main.bean": ["2000-01-01 open Assets:Cash", documentBlock].join("\n"),
      },
      "main.bean",
      (block) => {
        parsedBlocks.push(block);
        return block === documentBlock ? [document] : [];
      },
      { syntaxOnly: true },
    );

    expect(parsedBlocks).toEqual([documentBlock]);
    expect([...details.values()]).toEqual([
      {
        filename: "main.bean",
        lineno: 2,
        syntaxTags: ["receipt"],
      },
    ]);
  });
});

describe("occurrence disambiguation (two identical entries)", () => {
  const dupTxn: DirectiveJson = {
    type: "transaction",
    date: "2024-01-01",
    flag: "*",
    narration: "coffee",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Coffee", units: { number: "5", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "-5", currency: "USD" } },
    ],
  };
  const blockText =
    '2024-01-01 * "coffee"\n  Expenses:Coffee   5 USD\n  Assets:Cash      -5 USD';
  // Two byte-identical blocks in one file, separated by a blank line.
  const dupFiles: FileMap = { "main.bean": `${blockText}\n\n${blockText}\n` };
  const dupParse = (t: string): DirectiveJson[] =>
    t === blockText ? [dupTxn] : [];
  const base = hashEntry(dupTxn);

  it("findEntrySlice(base) returns the FIRST occurrence", () => {
    const found = findEntrySlice(dupFiles, "main.bean", base, dupParse);
    expect(found?.startLine).toBe(0);
  });

  it("findEntrySlice(base:1) returns the SECOND occurrence", () => {
    const found = findEntrySlice(dupFiles, "main.bean", `${base}:1`, dupParse);
    expect(found?.startLine).toBe(4);
    // Both byte-identical source blocks are in the same file.
    expect(found?.localOccurrence).toBe(1);
  });

  it("findEntrySlice(base:2) returns null when there is no third occurrence", () => {
    expect(
      findEntrySlice(dupFiles, "main.bean", `${base}:2`, dupParse),
    ).toBeNull();
  });

  it("entryBalances(base:1) walks the stream up to the SECOND duplicate", () => {
    // Two identical txns in stream order; base:1 targets the second, so its
    // `before` reflects the FIRST duplicate's postings (not an empty inventory).
    const balances = entryBalances([dupTxn, dupTxn], `${base}:1`);
    expect(balances?.before["Assets:Cash"]).toEqual(["-5 USD"]);
    expect(balances?.before["Expenses:Coffee"]).toEqual(["5 USD"]);
    // The first occurrence sees an empty inventory before it.
    const first = entryBalances([dupTxn, dupTxn], base);
    expect(first?.before["Assets:Cash"]).toEqual([]);
  });
});

describe("cross-file duplicate: local occurrence for single-file re-location (#2)", () => {
  const dupTxn: DirectiveJson = {
    type: "transaction",
    date: "2024-01-01",
    flag: "*",
    narration: "coffee",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Coffee", units: { number: "5", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "-5", currency: "USD" } },
    ],
  };
  const blockText =
    '2024-01-01 * "coffee"\n  Expenses:Coffee   5 USD\n  Assets:Cash      -5 USD';
  // a.bean and b.bean EACH hold one identical entry (whole-ledger occ 0 and 1).
  const files: FileMap = {
    "main.bean": 'include "a.bean"\ninclude "b.bean"\n',
    "a.bean": `${blockText}\n`,
    "b.bean": `${blockText}\n`,
  };
  const dupParse = (t: string): DirectiveJson[] =>
    t === blockText ? [dupTxn] : [];
  const base = hashEntry(dupTxn);

  it("resolves base:1 to b.bean but with localOccurrence 0", () => {
    const found = findEntrySlice(files, "main.bean", `${base}:1`, dupParse);
    expect(found?.file).toBe("b.bean");
    // Within b.bean it's the 0th occurrence — NOT the whole-ledger index 1.
    expect(found?.localOccurrence).toBe(0);
  });

  it("re-locates in b.bean by localOccurrence 0 (was NotFound with the global id)", () => {
    // The CAS transform passes ONLY the target file. Searching it with the
    // whole-ledger id `base:1` finds nothing (b.bean has only occ 0) — the bug.
    expect(
      findEntrySlice(
        { "b.bean": files["b.bean"] },
        "b.bean",
        `${base}:1`,
        dupParse,
      ),
    ).toBeNull();
    // Searching with the LOCAL id `base` (occ 0) correctly finds it — the fix.
    const found = findEntrySlice(
      { "b.bean": files["b.bean"] },
      "b.bean",
      entryIdFor(base, 0),
      dupParse,
    );
    expect(found?.file).toBe("b.bean");
    expect(found?.startLine).toBe(0);
  });
});

describe("source scan follows include order, not alphabetical (#2)", () => {
  const dupTxn: DirectiveJson = {
    type: "transaction",
    date: "2024-01-01",
    flag: "*",
    narration: "coffee",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Coffee", units: { number: "5", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "-5", currency: "USD" } },
    ],
  };
  const blockText =
    '2024-01-01 * "coffee"\n  Expenses:Coffee   5 USD\n  Assets:Cash      -5 USD';
  // The reviewer's repro: z is INCLUDED first but sorts AFTER a. The WASM stream
  // numbers z→occ0, a→occ1 (include order). An alphabetical scan would invert it.
  const files: FileMap = {
    "main.bean": 'include "z.bean"\ninclude "a.bean"\n',
    "z.bean": `${blockText}\n`,
    "a.bean": `${blockText}\n`,
  };
  const dupParse = (t: string): DirectiveJson[] =>
    t === blockText ? [dupTxn] : [];
  const base = hashEntry(dupTxn);

  it("occ 0 resolves to the FIRST-INCLUDED file (z.bean), not alphabetically-first a.bean", () => {
    expect(findEntrySlice(files, "main.bean", base, dupParse)?.file).toBe(
      "z.bean",
    );
  });

  it("occ 1 resolves to the SECOND-INCLUDED file (a.bean)", () => {
    expect(
      findEntrySlice(files, "main.bean", `${base}:1`, dupParse)?.file,
    ).toBe("a.bean");
  });
});

describe("a managed price include is loaded where the overlay wrote it (w5/1477)", () => {
  // The managed-price overlay writes a validated feed under the include's
  // resolved key, and the engine loads it there, between main.bean's other
  // includes. A feed the overlay could not validate has no key.
  const files: FileMap = {
    "main.bean": [
      'include "https://beancount.io/prices/BTC-USD"',
      'include "prices/live.bean"',
      'include "b.bean"',
      "",
    ].join("\n"),
    "prices/live.bean": [
      'include "https://beancount.io/prices/ETH-USD"',
      'include "https://beancount.io/prices/ADA-USD"',
      "",
    ].join("\n"),
    "b.bean": "",
    "https:/beancount.io/prices/BTC-USD": "2026-12-06 price BTC 46610.17 USD\n",
    "prices/https:/beancount.io/prices/ETH-USD":
      "2026-12-06 price ETH 1435.40 USD\n",
  };

  it("follows a URL include whose key the file map holds, in declaration order", () => {
    expect(loadedFiles(files, "main.bean")).toEqual([
      "main.bean",
      "https:/beancount.io/prices/BTC-USD",
      "prices/live.bean",
      "prices/https:/beancount.io/prices/ETH-USD",
      "b.bean",
    ]);
    expect(stockLoadOrder(files, "main.bean")).toEqual([
      "main.bean",
      "https:/beancount.io/prices/BTC-USD",
      "prices/live.bean",
      "b.bean",
      "prices/https:/beancount.io/prices/ETH-USD",
    ]);
  });

  it("reads a feed as prices only, not for includes", () => {
    const feedWithInclude: FileMap = {
      "main.bean": 'include "https://beancount.io/prices/BTC-USD"\n',
      "https:/beancount.io/prices/BTC-USD": 'include "/b.bean"\n',
      "b.bean": "",
    };
    expect(loadedFiles(feedWithInclude, "main.bean")).toEqual([
      "main.bean",
      "https:/beancount.io/prices/BTC-USD",
    ]);
    expect(stockLoadOrder(feedWithInclude, "main.bean")).toEqual([
      "main.bean",
      "https:/beancount.io/prices/BTC-USD",
    ]);
  });

  it("leaves out a URL include with no key, and never reads it as a path", () => {
    expect(loadedFiles(files, "main.bean")).not.toContain(
      "prices/https:/beancount.io/prices/ADA-USD",
    );
    // A repository file at the collapsed path is not the feed.
    const shadowed: FileMap = {
      "main.bean": 'include "https://beancount.io/prices/BTC-USD"\n',
      "beancount.io/prices/BTC-USD": "2026-12-06 price BTC 1 USD\n",
    };
    expect(loadedFiles(shadowed, "main.bean")).toEqual(["main.bean"]);
    expect(includeTraversalOrder(shadowed, "main.bean")).toEqual([
      "main.bean",
      "beancount.io/prices/BTC-USD",
    ]);
  });
});

describe("pushtag/poptag: block hash tracks file-level tag state (#1)", () => {
  // The reviewer's repro: two SEMANTICALLY-identical txns — the first gets #trip
  // from an enclosing `pushtag`, the second writes #trip explicitly. The WASM
  // full-parse gives both `tags: ["trip"]`, same hash H, ids H and H:1. An
  // isolated block parse of the FIRST loses the pushtag, so it hashes WITHOUT the
  // tag: pre-fix, only the explicit-tag block matched H (as occ 0), so H resolved
  // to the WRONG (second) entry and H:1 to null — silent data corruption on
  // edit/delete.
  const untaggedTxn: DirectiveJson = {
    type: "transaction",
    date: "2024-01-01",
    flag: "*",
    narration: "coffee",
    tags: [], // isolated block parse: pushtag not seen
    links: [],
    postings: [
      { account: "Expenses:Coffee", units: { number: "5", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "-5", currency: "USD" } },
    ],
  };
  const taggedTxn: DirectiveJson = { ...untaggedTxn, tags: ["trip"] };

  const blockAText =
    '2024-01-01 * "coffee"\n  Expenses:Coffee   5 USD\n  Assets:Cash      -5 USD';
  const blockBText =
    '2024-01-01 * "coffee" #trip\n  Expenses:Coffee   5 USD\n  Assets:Cash      -5 USD';
  const files: FileMap = {
    "main.bean": `pushtag #trip\n${blockAText}\npoptag #trip\n${blockBText}\n`,
  };
  const parse = (t: string): DirectiveJson[] => {
    if (t === blockAText) return [untaggedTxn];
    if (t === blockBText) return [taggedTxn];
    return [];
  };
  // The id both entries share is the tag-INCLUSIVE hash (what the WASM emits).
  const base = hashEntry(taggedTxn);

  it("occ 0 resolves to the pushtag-tagged FIRST entry (was the second, pre-fix)", () => {
    const found = findEntrySlice(files, "main.bean", base, parse);
    expect(found?.startLine).toBe(1); // block A (under `pushtag #trip`)
    expect(found?.localOccurrence).toBe(0);
  });

  it("occ 1 resolves to the explicitly-tagged SECOND entry (was null, pre-fix)", () => {
    const found = findEntrySlice(files, "main.bean", `${base}:1`, parse);
    expect(found?.startLine).toBe(5); // block B (explicit #trip, after poptag)
    // The source text differs from block A (`#trip` is explicit here), so this
    // is the first occurrence of this exact source SHA in the file.
    expect(found?.localOccurrence).toBe(0);
  });

  it("poptag clears the tag so a later untagged entry is NOT spuriously matched", () => {
    // After `poptag #trip`, an untagged txn must hash WITHOUT #trip — so it does
    // not collide with the tagged base id.
    const filesWithTrailing: FileMap = {
      "main.bean": `pushtag #trip\n${blockAText}\npoptag #trip\n${blockAText}\n`,
    };
    // Only the pushtag-enclosed first copy matches the tagged base; the post-pop
    // untagged copy does not — so there is exactly one occurrence, not two.
    expect(
      findEntrySlice(filesWithTrailing, "main.bean", `${base}:1`, parse),
    ).toBeNull();
    expect(
      findEntrySlice(filesWithTrailing, "main.bean", base, parse)?.startLine,
    ).toBe(1);
  });
});

describe("sliceSha256 — Fava parity", () => {
  it("matches Python hashlib.sha256(entry_source) for every entry", () => {
    for (const entry of data.entries) {
      expect(sliceSha256(entry.slice)).toBe(entry.sha256);
    }
  });
});

describe("findEntrySliceBySourceSha — inventory-independent CAS relocation", () => {
  const sell =
    '2024-02-01 * "Sell"\n' +
    "  Assets:Broker  -5 HOOL {}\n" +
    "  Assets:Cash    600 USD\n" +
    "  Income:Gains";
  const sha = sliceSha256(sell);

  it("finds a lot-reducing source block after unrelated lines shift it", () => {
    const shifted = `; concurrent comment\n\n${sell}\n`;
    expect(
      findEntrySliceBySourceSha("sell.bean", shifted, sha, 0),
    ).toMatchObject({
      file: "sell.bean",
      slice: sell,
      startLine: 2,
      localOccurrence: 0,
    });
  });

  it("disambiguates byte-identical source blocks by local occurrence", () => {
    const duplicates = `${sell}\n\n${sell}\n`;
    expect(
      findEntrySliceBySourceSha("sell.bean", duplicates, sha, 1)?.startLine,
    ).toBe(5);
  });
});

describe("deleteSliceFromFile — Fava parity, minus one separator", () => {
  // Fava kept the blank lines on both sides of the deleted block; one of
  // them now goes with it, so its two adjacent blanks become one (w23-routine/055).
  it("removes the block and the separator it leaves doubled", () => {
    const found = findEntrySlice(
      data.files,
      data.entryPoint,
      groceries.hash,
      parseBlock,
    )!;
    const newContent = deleteSliceFromFile(
      data.files["main.beancount"],
      found.startLine,
      found.endLine,
    );
    expect(newContent).toBe(
      data.delete_groceries.new_main_content.replace(
        "USD\n\n\n2024-02-01 balance",
        "USD\n\n2024-02-01 balance",
      ),
    );
  });
});

describe("replaceSliceInFile — Fava parity", () => {
  it("replaces the block with newContent + single trailing newline", () => {
    const found = findEntrySlice(
      data.files,
      data.entryPoint,
      groceries.hash,
      parseBlock,
    )!;
    const newContent = replaceSliceInFile(
      data.files["main.beancount"],
      found.startLine,
      found.endLine,
      data.update_groceries.new_content,
    );
    expect(newContent).toBe(data.update_groceries.new_main_content);
  });

  it("the updated entry's new sha256 matches Python (of the new content)", () => {
    expect(sliceSha256(data.update_groceries.new_content)).toBe(
      data.update_groceries.new_sha256,
    );
  });
});

describe("entryBalances — Fava parity", () => {
  it("computes before/after for a plain transaction", () => {
    const balances = entryBalances(data.fullDirectives, salary.hash);
    expect(balances).not.toBeNull();
    expect(balances!.before).toEqual(salary.before);
    expect(balances!.after).toEqual(salary.after);
  });

  it("computes before/after for the groceries transaction (running balance)", () => {
    const balances = entryBalances(data.fullDirectives, groceries.hash);
    expect(balances!.before).toEqual(groceries.before);
    expect(balances!.after).toEqual(groceries.after);
  });

  it("visualises at-cost lots as '{units} {cost, date}' for after", () => {
    const balances = entryBalances(data.fullDirectives, buyStock.hash);
    expect(balances!.before).toEqual(buyStock.before);
    expect(balances!.after).toEqual(buyStock.after);
    // Sanity: the HOOL lot renders with its booked cost + date.
    expect(balances!.after!["Assets:Brokerage"]).toEqual([
      "10 HOOL {100.00 USD, 2024-02-05}",
    ]);
  });

  it("returns after=null for a Balance directive", () => {
    const balances = entryBalances(data.fullDirectives, balanceEntry.hash);
    expect(balances).not.toBeNull();
    expect(balances!.before).toEqual(balanceEntry.before);
    expect(balances!.after).toBeNull();
  });

  it("returns null for a non-balance/non-transaction entry (e.g. Note)", () => {
    const balances = entryBalances(data.fullDirectives, noteEntry.hash);
    expect(balances).toBeNull();
  });

  it("returns null for an unknown hash", () => {
    const balances = entryBalances(
      data.fullDirectives,
      "deadbeefdeadbeefdeadbeefdeadbeef",
    );
    expect(balances).toBeNull();
  });
});

// w21/252: an edit in a CRLF file rewrote the entry with LF and left a blank
// line, and the checksum returned for it matched nothing a re-read served.
describe("replacing a slice keeps the file's line endings", () => {
  const crlf = [
    '2026-08-30 * "Veg" "Produce"',
    "  Expenses:Food  12.00 USD",
    "  Assets:Cash",
    "",
    '2026-08-31 * "Next"',
    "  Expenses:Food  1.00 USD",
    "  Assets:Cash",
    "",
  ].join("\r\n");

  const edited = [
    '2026-08-30 * "Veg" "Fresh produce"',
    "  Expenses:Food  12.00 USD",
    "  Assets:Cash",
  ];

  it("writes CRLF with no extra blank line when the editor sent LF and a trailing newline", () => {
    const [block] = splitIntoBlocks(crlf);
    const next = replaceSliceInFile(
      crlf,
      block.startLine,
      block.endLine,
      `${edited.join("\n")}\n`,
    );
    expect(next).toBe(
      [
        ...edited,
        "",
        '2026-08-31 * "Next"',
        "  Expenses:Food  1.00 USD",
        "  Assets:Cash",
        "",
      ].join("\r\n"),
    );
    // Every line ending is CRLF.
    expect(/(^|[^\r])\n/u.test(next)).toBe(false);
  });

  it("serves a checksum the next edit can present", () => {
    const [block] = splitIntoBlocks(crlf);
    const incoming = edited.join("\n");
    const next = replaceSliceInFile(
      crlf,
      block.startLine,
      block.endLine,
      incoming,
    );
    const [reread] = splitIntoBlocks(next);
    const stored = normalizeSliceReplacement(
      incoming,
      replacementLineEnding(crlf, block.startLine, block.endLine),
    );
    expect(sliceSha256(servedSliceText(stored))).toBe(sliceSha256(reread.text));
  });

  it("does the same for an LF file: a trailing newline adds no blank line", () => {
    const lf = [
      '2026-08-30 * "A"',
      "  Assets:Cash",
      "",
      '2026-08-31 * "B"',
      "  Assets:Cash",
      "",
    ].join("\n");
    const [block] = splitIntoBlocks(lf);
    const next = replaceSliceInFile(
      lf,
      block.startLine,
      block.endLine,
      '2026-08-30 * "A2"\n  Assets:Cash\n\n',
    );
    expect(next).toBe(
      [
        '2026-08-30 * "A2"',
        "  Assets:Cash",
        "",
        '2026-08-31 * "B"',
        "  Assets:Cash",
        "",
      ].join("\n"),
    );
    const [reread] = splitIntoBlocks(next);
    expect(
      sliceSha256(
        servedSliceText(
          normalizeSliceReplacement(
            '2026-08-30 * "A2"\n  Assets:Cash\n\n',
            "\n",
          ),
        ),
      ),
    ).toBe(sliceSha256(reread.text));
  });

  it("uses the replaced block's own ending in a mixed file", () => {
    const mixed = [
      '2026-08-30 * "A"\r',
      "  Assets:Cash\r",
      "",
      '2026-08-31 * "B"',
      "  Assets:Cash",
      "",
    ].join("\n");
    const blocks = splitIntoBlocks(mixed);
    expect(
      replacementLineEnding(mixed, blocks[0].startLine, blocks[0].endLine),
    ).toBe("\r\n");
    expect(
      replacementLineEnding(mixed, blocks[1].startLine, blocks[1].endLine),
    ).toBe("\n");
  });
});

// w23-routine/055: deleting what an append wrote left its blank separators, so every
// add → delete cycle grew the file. These rebuild what the append writes.
describe("deleteSliceFromFile — add then delete restores the file", () => {
  const ORIGINAL =
    "2026-01-01 open Assets:Cash\n\n2026-01-02 open Expenses:Food\n";
  const TX1 = '2026-03-01 * "One"\n  Assets:Cash  -1 USD\n  Expenses:Food\n';
  const TX2 = '2026-03-02 * "Two"\n  Assets:Cash  -2 USD\n  Expenses:Food\n';
  const deleteBlocks = (text: string, blocks: string[]) => {
    // Bottom-to-top, as the delete transform applies them.
    const ranges = blocks
      .map((block) => {
        const before =
          text.slice(0, text.indexOf(block)).split("\n").length - 1;
        return [before, before + block.split("\n").length - 1] as const;
      })
      .sort((a, b) => b[0] - a[0]);
    return ranges.reduce(
      (content, [start, end]) => deleteSliceFromFile(content, start, end),
      text,
    );
  };

  it.each([
    ["one entry at the end", `${ORIGINAL}\n${TX1}\n`, [TX1]],
    ["two entries at the end", `${ORIGINAL}\n${TX1}\n${TX2}\n`, [TX1, TX2]],
    // What the add writes since w5/1260: no blank line after the last entry.
    ["one entry appended", appendBlocks(ORIGINAL, [`${TX1}\n`]).text, [TX1]],
    [
      "two entries appended one add at a time",
      appendBlocks(appendBlocks(ORIGINAL, [`${TX1}\n`]).text, [`${TX2}\n`])
        .text,
      [TX1, TX2],
    ],
    [
      "two entries appended in one batch",
      appendBlocks(ORIGINAL, [`${TX1}\n`, `${TX2}\n`]).text,
      [TX1, TX2],
    ],
    [
      "one entry between two",
      `2026-01-01 open Assets:Cash\n\n${TX1}\n2026-01-02 open Expenses:Food\n`,
      [TX1],
    ],
  ])("for %s", (_case, added, blocks) => {
    expect(deleteBlocks(added, blocks)).toBe(ORIGINAL);
  });

  it("keeps a comment directly above the entry", () => {
    const text = `2026-01-01 open Assets:Cash\n\n; why\n${TX1}\n2026-01-02 open Expenses:Food\n`;
    expect(deleteBlocks(text, [TX1])).toBe(
      "2026-01-01 open Assets:Cash\n\n; why\n\n2026-01-02 open Expenses:Food\n",
    );
  });

  it("drops a leading separator when the first entry goes", () => {
    expect(deleteBlocks(`${TX1}\n${ORIGINAL}`, [TX1])).toBe(ORIGINAL);
  });
});

// w21/813: Return after the last posting left an indent-only line, stored as
// a stray "  " line, and the checksum returned for the edit matched no read,
// so the entry looked removed. A column-0 comment beside the entry, and a
// one-line entry in a CRLF file, did the same.
describe("an edit with whitespace or a comment around the entry", () => {
  const lf = [
    '2026-10-20 * "Qa20261020 Cafe" "Lunch"',
    "  Expenses:Qa20261020:Food  12.00 USD",
    "  Assets:Qa20261020:Cash",
    "",
    '2026-10-21 * "Next"',
    "  Assets:Cash",
    "",
  ].join("\n");
  const entry = [
    '2026-10-20 * "Qa20261020 Cafe" "Lunch"',
    "  Expenses:Qa20261020:Food  13.00 USD",
    "  Assets:Qa20261020:Cash",
  ];
  /** The new file, and whether the returned checksum is a fresh read's. */
  const save = (fileText: string, incoming: string) => {
    const [block] = splitIntoBlocks(fileText);
    const next = replaceSliceInFile(
      fileText,
      block!.startLine,
      block!.endLine,
      incoming,
    );
    const stored = normalizeSliceReplacement(
      incoming,
      replacementLineEnding(fileText, block!.startLine, block!.endLine),
    );
    const served =
      servedReplacementSlice(
        next,
        block!.startLine,
        stored.split("\n").length,
      ) ?? servedSliceText(stored);
    const reread = splitIntoBlocks(next).find((candidate) =>
      candidate.text.startsWith("2026-10-20"),
    );
    return {
      next,
      matches: sliceSha256(served) === sliceSha256(reread!.text),
    };
  };

  it("stores no indent-only or blank line at either end", () => {
    for (const incoming of [
      `${entry.join("\n")}\n  `,
      `${entry.join("\n")}\n  \n  \n`,
      `\n  \n${entry.join("\n")}`,
    ]) {
      const { next, matches } = save(lf, incoming);
      expect([incoming, /\n[ \t]+\n/u.test(next)]).toEqual([incoming, false]);
      expect(next.startsWith(entry[0]!)).toBe(true);
      expect(matches).toBe(true);
    }
    // Spaces closing the last posting are its own and stay.
    expect(normalizeSliceReplacement("a\n  b  \n", "\n")).toBe("a\n  b  ");
  });

  it("returns the checksum a read serves beside a column-0 comment", () => {
    for (const incoming of [
      `; paid in cash\n${entry.join("\n")}`,
      `${entry.join("\n")}\n; paid in cash`,
    ]) {
      expect([incoming, save(lf, incoming).matches]).toEqual([incoming, true]);
    }
  });

  it("returns the checksum a read serves for a one-line CRLF entry", () => {
    const crlf = [
      "2026-10-20 open Assets:Cash",
      "",
      "2026-10-21 open Assets:Bank",
      "",
    ].join("\r\n");
    const [block] = splitIntoBlocks(crlf);
    const next = replaceSliceInFile(
      crlf,
      block!.startLine,
      block!.endLine,
      "2026-10-20 open Assets:Cash USD",
    );
    const stored = normalizeSliceReplacement(
      "2026-10-20 open Assets:Cash USD",
      "\r\n",
    );
    const [reread] = splitIntoBlocks(next);
    expect(
      sliceSha256(
        servedReplacementSlice(
          next,
          block!.startLine,
          stored.split("\n").length,
        ) ?? servedSliceText(stored),
      ),
    ).toBe(sliceSha256(reread!.text));
  });
});

// w31-routine/346: a read serves a CRLF entry split on `\n`, so its last line keeps its
// `\r`. Sent back as served, that text was stored `\r\r\n`: not a no-op, and
// a parse error on the engine that refused every edit an agent made of it.
describe("an entry's served text sent back", () => {
  const COFFEE = [
    '2026-08-30 * "qa" "coffee"',
    "  Expenses:Food:Coffee  4.50 USD",
    "  Assets:Cash",
  ];
  const OPEN_BANK = "2026-08-31 open Assets:Bank";
  const ledger = (
    eol: string,
    end: string,
    body = [...COFFEE, "", OPEN_BANK],
  ) => `${["2026-01-01 open Assets:Cash USD", "", ...body].join(eol)}${end}`;
  const coffeeBlock = (fileText: string) =>
    splitIntoBlocks(fileText).find((block) =>
      block.text.startsWith("2026-08-30"),
    )!;

  it.each([
    ["a CRLF file", ledger("\r\n", "\r\n")],
    ["a CRLF file with no final newline", ledger("\r\n", "")],
    [
      "a CRLF file that ends on a transaction and no newline",
      ledger("\r\n", "", [OPEN_BANK, "", ...COFFEE]),
    ],
    ["a CRLF file whose last line ends in a lone CR", ledger("\r\n", "\r")],
    ["an LF file", ledger("\n", "\n")],
    ["an LF file with no final newline", ledger("\n", "")],
  ])("writes nothing for any entry of %s", (_name, fileText) => {
    const blocks = splitIntoBlocks(fileText);
    expect(blocks).toHaveLength(3);
    for (const { text, startLine, endLine } of blocks) {
      expect([
        text,
        replaceSliceInFile(fileText, startLine, endLine, text) === fileText,
      ]).toEqual([text, true]);
    }
  });

  it("stores an edit of it in CRLF, under the checksum a fresh read serves", () => {
    const fileText = ledger("\r\n", "\r\n");
    const block = coffeeBlock(fileText);
    expect(block.text.endsWith("Assets:Cash\r")).toBe(true);
    const incoming = block.text.replace("4.50", "4.75");
    const next = replaceSliceInFile(
      fileText,
      block.startLine,
      block.endLine,
      incoming,
    );
    expect(next).toBe(fileText.replace("4.50", "4.75"));
    expect(next).not.toContain("\r\r");
    const stored = normalizeSliceReplacement(
      incoming,
      replacementLineEnding(fileText, block.startLine, block.endLine),
    );
    expect(
      sliceSha256(
        servedReplacementSlice(
          next,
          block.startLine,
          stored.split("\n").length,
        ) ?? servedSliceText(stored),
      ),
    ).toBe(sliceSha256(coffeeBlock(next).text));
  });

  it("stores CRLF text in an LF file's own line endings", () => {
    const fileText = ledger("\n", "\n");
    const block = coffeeBlock(fileText);
    const crlf = `${COFFEE.join("\r\n")}\r`;
    expect(
      replaceSliceInFile(fileText, block.startLine, block.endLine, crlf),
    ).toBe(fileText);
  });

  it("gives a one-line entry with no line ending of its own the line ending above it", () => {
    const fileText = ledger("\r\n", "");
    const block = splitIntoBlocks(fileText).at(-1)!;
    expect(block.text).toBe(OPEN_BANK);
    expect(
      replaceSliceInFile(
        fileText,
        block.startLine,
        block.endLine,
        `${OPEN_BANK}\n  note: "x"`,
      ),
    ).toBe(fileText.replace(OPEN_BANK, `${OPEN_BANK}\r\n  note: "x"`));
  });

  it("keeps a carriage return inside a line or a string", () => {
    expect(
      normalizeSliceReplacement('2026-08-30 note Assets:Cash "a\rb"\r', "\r\n"),
    ).toBe('2026-08-30 note Assets:Cash "a\rb"');
    expect(
      normalizeSliceReplacement("2026-08-30 open Assets:Cash\r USD\r", "\r\n"),
    ).toBe("2026-08-30 open Assets:Cash\r USD");
    // Spaces closing the last line are its own and stay.
    expect(normalizeSliceReplacement("a\r\n  b  \r", "\r\n")).toBe(
      "a\r\n  b  ",
    );
  });
});

// w21/845: a balance assertion checks the account and every subaccount.
describe("entryBalances for an assertion on a parent account", () => {
  const deposit: DirectiveJson = {
    type: "transaction",
    date: "2024-01-05",
    flag: "*",
    narration: "deposit",
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Bank:Checking",
        units: { number: "100", currency: "USD" },
      },
      {
        account: "Equity:Opening",
        units: { number: "-100", currency: "USD" },
      },
    ],
  };
  const assertion: DirectiveJson = {
    type: "balance",
    date: "2024-01-10",
    account: "Assets:Bank",
    amount: { number: "100", currency: "USD" },
  };

  it("sums the subaccounts into the balance before", () => {
    const balances = entryBalances([deposit, assertion], hashEntry(assertion));
    expect(balances?.before["Assets:Bank"]).toEqual(["100 USD"]);
    expect(balances?.after).toBeNull();
  });

  it("does not take a sibling account that only shares a name prefix", () => {
    const sibling: DirectiveJson = {
      ...deposit,
      postings: [
        {
          account: "Assets:Banking",
          units: { number: "7", currency: "USD" },
        },
        deposit.type === "transaction" ? deposit.postings[1] : ({} as never),
      ],
    };
    const balances = entryBalances([sibling, assertion], hashEntry(assertion));
    expect(balances?.before["Assets:Bank"]).toEqual([]);
  });
});

// w31-routine/016: an entry moved out of its file keeps the pushtag/pushmeta scope its
// place there gave it, since the push statements stay behind.
describe("slicesWithPushScopes", () => {
  /** The dated block whose first line starts with `head`, as the locator serves it. */
  const sliceOf = (files: FileMap, file: string, head: string): EntrySlice => {
    const block = splitIntoBlocks(files[file]).find((candidate) =>
      candidate.text.startsWith(head),
    );
    if (!block) throw new Error(`no block starts with ${head}`);
    return {
      file,
      slice: block.text,
      sha256: sliceSha256(block.text),
      startLine: block.startLine,
      endLine: block.endLine,
      localOccurrence: 0,
    };
  };
  const moved = (files: FileMap, file: string, ...heads: string[]) =>
    slicesWithPushScopes(
      files,
      heads.map((head) => sliceOf(files, file, head)),
    );

  it("writes no scope a statement stock refuses opened or closed (w31-routine/243)", () => {
    const files: FileMap = {
      "main.bean": [
        "pushtag #qa-a #qa-b",
        'pushmeta qa-r6: "a" "b"',
        'pushmeta qa-r7: "kept"',
        '2026-09-02 * "PAYEE-A"',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
        'popmeta qa-r7: "x"',
        '2026-09-03 * "PAYEE-B"',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
        "",
      ].join("\n"),
    };
    const kept = (payee: string) =>
      [
        `2026-09-0${payee === "PAYEE-A" ? 2 : 3} * "${payee}"`,
        '  qa-r7: "kept"',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
      ].join("\n");
    expect(moved(files, "main.bean", "2026-09-02", "2026-09-03")).toEqual([
      kept("PAYEE-A"),
      kept("PAYEE-B"),
    ]);
  });

  it("writes no scope a statement with a token stock's lexer refuses opened (w31-routine/286)", () => {
    const files: FileMap = {
      "main.bean": [
        "pushtag #qa-a extra",
        "pushtag #qa-b # note",
        'pushmeta qa-r6: "a" 1,00',
        'pushmeta qa-r7: "kept" ; note',
        '2026-09-02 * "PAYEE-A"',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
        "",
      ].join("\n"),
    };
    expect(moved(files, "main.bean", "2026-09-02")).toEqual([
      [
        '2026-09-02 * "PAYEE-A"',
        '  qa-r7: "kept"',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
      ].join("\n"),
    ]);
  });

  it("writes no scope a pushmeta with a lowercase bool opened (w31-routine/248)", () => {
    const files: FileMap = {
      "main.bean": [
        "pushmeta qa-r10: true",
        "pushmeta qa-r11: TRUE",
        '2026-09-02 * "PAYEE-A"',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
        "",
      ].join("\n"),
    };
    expect(moved(files, "main.bean", "2026-09-02")).toEqual([
      [
        '2026-09-02 * "PAYEE-A"',
        "  qa-r11: TRUE",
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
      ].join("\n"),
    ]);
  });

  it("writes no scope a pushmeta with a date stock refuses opened (w31-routine/259)", () => {
    const files: FileMap = {
      "main.bean": [
        "pushmeta due: 2026-02-30",
        "pushmeta leap: 2024-02-29",
        '2026-09-02 * "PAYEE-A"',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
        "",
      ].join("\n"),
    };
    expect(moved(files, "main.bean", "2026-09-02")).toEqual([
      [
        '2026-09-02 * "PAYEE-A"',
        "  leap: 2024-02-29",
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
      ].join("\n"),
    ]);
  });

  it("writes no scope a statement with a token written against its keyword opened (w31-routine/294)", () => {
    const files: FileMap = {
      "main.bean": [
        "pushtag1 #qa-a",
        "pushtags #qa-b",
        "pushtagpushtag #qa-c",
        'pushmeta1 qa-r6: "a"',
        "pushtag#qa-d",
        "pushtag #qa-e",
        "poptag1 #qa-e",
        'pushmeta qa-r7: "kept"',
        "popmeta- qa-r7:",
        '2026-09-02 * "PAYEE-A"',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
        "",
      ].join("\n"),
    };
    expect(moved(files, "main.bean", "2026-09-02")).toEqual([
      [
        '2026-09-02 * "PAYEE-A" #qa-d #qa-e',
        '  qa-r7: "kept"',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
      ].join("\n"),
    ]);
  });

  it("writes a pushtag scope's tag and a pushmeta scope's metadata onto the entries inside them", () => {
    const files: FileMap = {
      "main.bean": [
        "pushtag #qa-r7-trip",
        '2026-09-02 * "PAYEE-A" "tagged by the scope"',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
        "poptag #qa-r7-trip",
        "",
        '2026-09-03 * "PAYEE-B" "inline tag" #qa-r7-inline',
        "  Expenses:Food:Coffee   4.00 USD",
        "  Assets:Cash",
        "",
        'pushmeta qa-r7-meta: "pm"',
        '2026-09-04 * "PAYEE-C" "meta from the scope"',
        "  Expenses:Food:Coffee   5.00 USD",
        "  Assets:Cash",
        "popmeta qa-r7-meta:",
        "",
      ].join("\n"),
    };
    const [a, b, c] = moved(
      files,
      "main.bean",
      "2026-09-02",
      "2026-09-03",
      "2026-09-04",
    );
    expect(a).toBe(
      [
        '2026-09-02 * "PAYEE-A" "tagged by the scope" #qa-r7-trip',
        "  Expenses:Food:Coffee   3.00 USD",
        "  Assets:Cash",
      ].join("\n"),
    );
    // Outside every scope: byte for byte.
    expect(b).toBe(sliceOf(files, "main.bean", "2026-09-03").slice);
    expect(c).toBe(
      [
        '2026-09-04 * "PAYEE-C" "meta from the scope"',
        '  qa-r7-meta: "pm"',
        "  Expenses:Food:Coffee   5.00 USD",
        "  Assets:Cash",
      ].join("\n"),
    );
  });

  it("follows nested pushes, a re-pushed key's latest value, and each pop", () => {
    const entry = (day: string) =>
      `2026-09-${day} * "N${day}"\n    Expenses:Food   1.00 USD\n    Assets:Cash`;
    const files: FileMap = {
      "main.bean": [
        "pushtag #outer",
        "pushtag #inner",
        'pushmeta trip: "Lyon" ; why it was pushed',
        "pushmeta trip: 2026-09-01",
        "pushmeta seen: TRUE",
        entry("01"),
        "popmeta trip:",
        entry("02"),
        "poptag #outer",
        "popmeta seen:",
        entry("03"),
        "popmeta trip:",
        "poptag #inner",
        entry("04"),
        "",
      ].join("\n"),
    };
    const [first, second, third, fourth] = moved(
      files,
      "main.bean",
      "2026-09-01",
      "2026-09-02",
      "2026-09-03",
      "2026-09-04",
    );
    expect(first.split("\n").slice(0, 3)).toEqual([
      '2026-09-01 * "N01" #outer #inner',
      "    trip: 2026-09-01",
      "    seen: TRUE",
    ]);
    expect(second.split("\n").slice(0, 3)).toEqual([
      '2026-09-02 * "N02" #outer #inner',
      '    trip: "Lyon"',
      "    seen: TRUE",
    ]);
    expect(third.split("\n").slice(0, 2)).toEqual([
      '2026-09-03 * "N03" #inner',
      '    trip: "Lyon"',
    ]);
    expect(fourth).toBe(entry("04"));
  });

  it("keeps the entry's own tags and keys, and reads a posting's metadata as the posting's", () => {
    const files: FileMap = {
      "main.bean": [
        "pushtag #trip",
        "pushtag #work",
        'pushmeta trip: "pushed"',
        'pushmeta place: "pushed"',
        '2026-09-02 * "Shop" "says #work in its narration" #trip',
        '  trip: "own"',
        "  Expenses:Food   1.00 USD",
        '    place: "the posting\'s"',
        "  Assets:Cash",
        "popmeta place:",
        "popmeta trip:",
        "poptag #work",
        "poptag #trip",
        "",
      ].join("\n"),
    };
    expect(moved(files, "main.bean", "2026-09-02")[0]).toBe(
      [
        '2026-09-02 * "Shop" "says #work in its narration" #trip #work',
        '  place: "pushed"',
        '  trip: "own"',
        "  Expenses:Food   1.00 USD",
        '    place: "the posting\'s"',
        "  Assets:Cash",
      ].join("\n"),
    );
  });

  it("reads a posting flagged `#` as a posting, not a tag line (w31-routine/302)", () => {
    const files: FileMap = {
      "main.bean": [
        'pushmeta place: "pushed"',
        '2026-09-02 * "Shop"',
        "  # Expenses:Food   1.00 USD",
        '    place: "the posting\'s"',
        "  Assets:Cash",
        "popmeta place:",
        "",
      ].join("\n"),
    };
    expect(moved(files, "main.bean", "2026-09-02")[0]).toBe(
      [
        '2026-09-02 * "Shop"',
        '  place: "pushed"',
        "  # Expenses:Food   1.00 USD",
        '    place: "the posting\'s"',
        "  Assets:Cash",
      ].join("\n"),
    );
  });

  // w31-routine/370: Beancount's grammar gives the pushed metadata to transactions
  // alone, so no other directive takes it with it.
  it("tags a note and a document, and gives the metadata to the transaction alone", () => {
    const others = [
      '2026-09-02 note Assets:Cash "counted the float"',
      '2026-09-02 document Assets:Cash "receipts/lyon.pdf" ^lyon',
      "2026-09-02 balance Assets:Cash  0.00 USD",
      "2026-09-02 open Assets:Bank USD",
      "2026-09-02 close Assets:Old",
      "2026-09-02 commodity EUR",
      "2026-09-02 price EUR 1.10 USD",
      "2026-09-02 pad Assets:Cash Equity:Opening",
      '2026-09-02 event "location" "Lyon"',
      '2026-09-02 custom "budget" Expenses:Food "monthly" 1.00 USD',
      '2026-09-02 query "q" "SELECT 1"',
    ];
    const files: FileMap = {
      "main.bean": [
        "pushtag #trip",
        'pushmeta trip: "Lyon"',
        '2026-09-02 txn "Shop"',
        "  Expenses:Food   1.00 USD",
        "  Assets:Cash",
        ...others,
        "popmeta trip:",
        "poptag #trip",
        "",
      ].join("\n"),
    };
    const [transaction, note, document, ...rest] = moved(
      files,
      "main.bean",
      "2026-09-02 txn",
      ...others.map((text) => text.split(" ").slice(0, 2).join(" ")),
    );
    expect(transaction).toBe(
      [
        '2026-09-02 txn "Shop" #trip',
        '  trip: "Lyon"',
        "  Expenses:Food   1.00 USD",
        "  Assets:Cash",
      ].join("\n"),
    );
    expect([note, document]).toEqual([
      '2026-09-02 note Assets:Cash "counted the float" #trip',
      '2026-09-02 document Assets:Cash "receipts/lyon.pdf" ^lyon #trip',
    ]);
    expect(rest).toEqual(others.slice(2));
  });

  it("puts the tag before the header's comment, after a narration that spans lines, in a CRLF entry's own line ending", () => {
    const files: FileMap = {
      "main.bean": [
        "pushtag #trip",
        'pushmeta trip: "Lyon"',
        '2026-09-02 * "Shop" "two lines',
        'of narration"   ; bought on the way',
        "  Expenses:Food   1.00 USD",
        "  Assets:Cash",
        "popmeta trip:",
        "poptag #trip",
        "",
      ].join("\r\n"),
    };
    expect(moved(files, "main.bean", "2026-09-02")[0]).toBe(
      [
        '2026-09-02 * "Shop" "two lines\r',
        'of narration" #trip   ; bought on the way\r',
        '  trip: "Lyon"\r',
        "  Expenses:Food   1.00 USD\r",
        "  Assets:Cash\r",
      ].join("\n"),
    );
  });

  it("reads each file's scopes on their own, as Beancount does", () => {
    const files: FileMap = {
      "main.bean": 'pushtag #trip\ninclude "other.bean"\npoptag #trip\n',
      "other.bean":
        '2026-09-02 * "Shop"\n  Expenses:Food   1.00 USD\n  Assets:Cash\n',
    };
    expect(moved(files, "other.bean", "2026-09-02")).toEqual([
      sliceOf(files, "other.bean", "2026-09-02").slice,
    ]);
  });
});

// w31-routine/106: Beancount's lexer reads `2026/08/30` and `2026-8-30` as dates, and
// the engine loads them, but only a `YYYY-MM-DD` line opened a dated block. Such
// an entry had no slice: `source: null` on the journal, and every read or edit
// by its hash was NOT_FOUND.
describe("every date spelling the lexer reads", () => {
  const BALANCE = "2026-08-29 balance Assets:Cash  49.75 USD";
  const entry = (date: string, narration = "probe") =>
    [
      `${date} * "qa" "${narration}"`,
      "  Assets:Cash                 -1.00 USD",
      "  Expenses:Food:Coffee         1.00 USD",
    ].join("\n");

  // Stock reads any number of digits in each part, so `2026-08-030` and
  // `02026-08-30` are 2026-08-30 as well (w31-routine/258).
  it.each([
    "2026/08/30",
    "2026-8-30",
    "2026/8/30",
    "2026-08/30",
    "2026-08-30",
    "2026-08-030",
    "2026-008-30",
    "02026-08-30",
    "2026/08/030",
  ])("splits and indexes an entry dated %s like a dash-dated one", (date) => {
    const text = entry(date);
    const source = `${BALANCE}\n\n${text}\n`;
    const blocks = splitIntoBlocks(source);
    expect(blocks.map((block) => [block.text, block.isDated])).toEqual([
      [BALANCE, true],
      [text, true],
    ]);
    const slice = indexDatedBlocks("main.bean", source).byStartLine.get(2);
    expect(slice).toEqual({
      file: "main.bean",
      slice: text,
      sha256: sliceSha256(text),
      startLine: 2,
      endLine: 5,
      localOccurrence: 0,
    });
    expect(
      findEntrySliceBySourceSha("main.bean", source, sliceSha256(text), 0),
    ).toEqual(slice);
  });

  it("gives a slash-dated entry between two dash-dated ones its own slice", () => {
    const before = entry("2026-08-29", "before");
    const slashed = entry("2026/08/30", "slashed");
    const after = entry("2026-08-31", "after");
    // No blank lines: each header still ends the block above it.
    const source = `${[before, slashed, after].join("\n")}\n`;
    const index = indexDatedBlocks("main.bean", source);
    expect([...index.byStartLine.values()].map((slice) => slice.slice)).toEqual(
      [before, slashed, after],
    );
    expect(index.byStartLine.get(3)).toMatchObject({
      slice: slashed,
      startLine: 3,
      endLine: 6,
    });
    expect(deleteSliceFromFile(source, 3, 6)).toBe(`${before}\n${after}\n`);
  });

  it("opens no block at a column-0 line that is not a date", () => {
    const notDates = [
      '20260830 * "qa" "no separators"',
      '2026.08.30 * "qa" "dots"',
      '26/08/30 * "qa" "two-digit year"',
      '202608-30 * "qa" "one separator"',
      "* An org heading",
      "Assets:Cash  1.00 USD",
    ];
    const source = notDates
      .flatMap((line) => [line, "  Expenses:Food  1.00 USD"])
      .join("\n");
    expect(splitIntoBlocks(`${source}\n${BALANCE}\n`)).toEqual([
      expect.objectContaining({ text: BALANCE, isDated: true }),
    ]);
  });

  it("marks slash-dated and unpadded entries in the source-details probe", () => {
    const source = [
      "2026/01/01 open Assets:Cash USD",
      "2026-1-1 open Expenses:Food USD",
      "",
      entry("2026/08/30"),
      "",
      '2026-8-31 note Assets:Cash "counted" #float ^till-1',
      "",
    ].join("\n");
    const probe = buildSourceDetailsProbe({ "main.bean": source });
    expect([...probe.detailsByMarker.values()]).toEqual([
      { filename: "main.bean", lineno: 1 },
      { filename: "main.bean", lineno: 2 },
      { filename: "main.bean", lineno: 4 },
      {
        filename: "main.bean",
        lineno: 8,
        syntaxTags: ["float"],
        syntaxLinks: ["till-1"],
      },
    ]);
  });

  it("writes a push scope onto a slash-dated entry it moves", () => {
    const text = entry("2026/09/02");
    const files: FileMap = {
      "main.bean": `pushtag #trip\n${text}\npoptag #trip\n`,
    };
    const [block] = splitIntoBlocks(files["main.bean"]).filter(
      (candidate) => candidate.isDated,
    );
    const [moved] = slicesWithPushScopes(files, [
      {
        file: "main.bean",
        slice: block.text,
        sha256: sliceSha256(block.text),
        startLine: block.startLine,
        endLine: block.endLine,
        localOccurrence: 0,
      },
    ]);
    expect(moved.split("\n")[0]).toBe('2026/09/02 * "qa" "probe" #trip');
  });

  // w31-routine/491: VisualInventory.addPosting must not throw BigNumber errors
  // when handed a posting whose units number the engine left empty.
  it("skips postings whose units number is empty in VisualInventory.addPosting", () => {
    const inventory = new VisualInventory("fava");
    inventory.addPosting({
      account: "Assets:Broker",
      units: { number: "", currency: "QACT" },
      cost: {
        number: { kind: "compound", per_unit: "0", total: "55" },
        currency: "USD",
      },
    });
    inventory.addPosting({
      account: "Assets:Broker",
      units: { number: "5", currency: "QACU" },
    });
    expect(inventory.visualise()).toEqual(["5 QACU"]);
  });
});

// w31-routine/493: appending a moved entry to a file that ends inside open
// pushtag/pushmeta scopes must isolate the appended block from those scopes
// without masking the file's own unpopped-push errors.
describe("endPushScopePlan (w31-routine/493)", () => {
  const CRLF = `${String.fromCharCode(13)}\n`;
  const BOM = String.fromCharCode(0xfeff);

  it("appends at EOF with no open scopes when a file has no pushes or closes them all", () => {
    const plain = [
      '2026-01-03 * "qa-dinner"',
      "  Expenses:Food:Coffee 3.00 USD",
      "  Assets:Cash -3.00 USD",
    ].join("\n");
    expect(endPushScopePlan(plain, withDeclarationsAsRead)).toEqual({
      insertBeforeLine: 3,
      open: [],
    });

    const balanced = [
      "pushtag #work",
      'pushmeta project: "alpha"',
      plain,
      "popmeta project:",
      "poptag #work",
    ].join("\n");
    expect(endPushScopePlan(balanced, withDeclarationsAsRead)).toEqual({
      insertBeforeLine: 7,
      open: [],
    });
  });

  it("reports open pushtag and pushmeta scopes in push order after an entry (Repro A)", () => {
    const target = [
      "pushtag #work",
      'pushmeta project: "alpha"',
      "",
      '2026-01-03 * "qa-workdinner"',
      "  Expenses:Food:Coffee 3.00 USD",
      "  Assets:Cash -3.00 USD",
    ].join("\n");
    expect(endPushScopePlan(target, withDeclarationsAsRead)).toEqual({
      insertBeforeLine: 6,
      open: [
        { pop: "poptag #work", push: "pushtag #work" },
        { pop: "popmeta project:", push: 'pushmeta project: "alpha"' },
      ],
    });
  });

  it("tracks repeated tags, stacked metadata values, empty values, and multiline pushmeta", () => {
    const target = [
      "pushtag #work",
      "pushtag #work ; second copy",
      'pushmeta project: "alpha"',
      'pushmeta project: "beta" ; shadows alpha',
      "pushmeta flag: ; empty value",
      'pushmeta memo: "line 1',
      'line 2" ; trailing comment',
      "poptag #work",
      '2026-01-03 * "qa-workdinner"',
      "  Expenses:Food:Coffee 3.00 USD",
      "  Assets:Cash -3.00 USD",
    ].join("\n");
    expect(endPushScopePlan(target, withDeclarationsAsRead)).toEqual({
      insertBeforeLine: 11,
      open: [
        { pop: "poptag #work", push: "pushtag #work" },
        { pop: "popmeta project:", push: 'pushmeta project: "alpha"' },
        { pop: "popmeta project:", push: 'pushmeta project: "beta"' },
        { pop: "popmeta flag:", push: "pushmeta flag:" },
        { pop: "popmeta memo:", push: 'pushmeta memo: "line 1\nline 2"' },
      ],
    });
  });

  it("steps above trailing plain column-0 pushes so push-only files and repeated moves share one gap", () => {
    expect(endPushScopePlan("pushtag #work", withDeclarationsAsRead)).toEqual({
      insertBeforeLine: 0,
      open: [],
    });

    const afterPriorMove = [
      "pushtag #work",
      '2026-01-03 * "qa-workdinner"',
      "  Expenses:Food:Coffee 3.00 USD",
      "  Assets:Cash -3.00 USD",
      "",
      "poptag #work",
      '2026-01-02 * "qa-lunch"',
      "  Expenses:Food:Coffee 1.00 USD",
      "  Assets:Cash -1.00 USD",
      "pushtag #work",
    ].join("\n");
    expect(endPushScopePlan(afterPriorMove, withDeclarationsAsRead)).toEqual({
      insertBeforeLine: 9,
      open: [],
    });

    const outerAndTrailing = [
      "pushtag #outer",
      '2026-01-03 * "qa-workdinner"',
      "  Expenses:Food:Coffee 3.00 USD",
      "  Assets:Cash -3.00 USD",
      "",
      'pushmeta memo: "line 1',
      'line 2"',
    ].join("\n");
    expect(endPushScopePlan(outerAndTrailing, withDeclarationsAsRead)).toEqual({
      insertBeforeLine: 5,
      open: [{ pop: "poptag #outer", push: "pushtag #outer" }],
    });
  });

  it("ignores pushes/pops inside multiline strings, comments, headings, and refused statements", () => {
    const target = [
      "pushtag #real",
      "pushtag #bad #extra",
      'pushmeta nope: "a" "b"',
      "pushmeta badbool: true",
      'pushmeta unclosed: "never closes',
      "; pushtag #commented",
      "* pushtag #heading",
      '2026-01-03 * "Memo" "line 1',
      "poptag #real",
      "pushtag #inside-string",
      'line 4"',
      "  Expenses:Food:Coffee 3.00 USD",
      "  Assets:Cash -3.00 USD",
    ].join("\n");
    expect(endPushScopePlan(target, withDeclarationsAsRead)).toEqual({
      insertBeforeLine: 13,
      open: [{ pop: "poptag #real", push: "pushtag #real" }],
    });
  });

  it("handles leading UTF-8 BOM, CRLF, and recovered/indented pushes without stepping over malformed lines", () => {
    const bomCrlf = [
      `${BOM}pushtag #work`,
      '2026-01-03 * "qa-workdinner"',
      "  Expenses:Food:Coffee 3.00 USD",
      "  Assets:Cash -3.00 USD",
    ].join(CRLF);
    expect(endPushScopePlan(bomCrlf, withDeclarationsAsRead)).toEqual({
      insertBeforeLine: 4,
      open: [{ pop: "poptag #work", push: "pushtag #work" }],
    });

    // Indented or recovered pushes are still active in the engine, so they
    // must be popped/re-pushed at EOF rather than stepped over.
    expect(
      endPushScopePlan("  pushtag #indented", withDeclarationsAsRead),
    ).toEqual({
      insertBeforeLine: 1,
      open: [{ pop: "poptag #indented", push: "pushtag #indented" }],
    });
    expect(
      endPushScopePlan("#TODO pushtag #recovered", withDeclarationsAsRead),
    ).toEqual({
      insertBeforeLine: 1,
      open: [{ pop: "poptag #recovered", push: "pushtag #recovered" }],
    });
  });
});

// w31-routine/574: date-glued headers (valid zero-error Beancount syntax with
// no whitespace after the date) must be recognized by isTransactionBlock,
// markPostingLines, and withPushScope identically to spaced headers.
describe("date-glued headers (w31-routine/574)", () => {
  const blockOf = (text: string) => {
    const [block] = splitIntoBlocks(`${text}\n`);
    if (!block) throw new Error(`no block for ${JSON.stringify(text)}`);
    return block;
  };

  it.each([
    '2026-01-15*"Glued"',
    '2026-01-15* "Glued space"',
    '2026-01-15!"Bang"',
    '2026-01-15&"Amp"',
    '2026-01-15?"Question"',
    '2026-01-15%"Pct"',
    '2026-01-15#"Hash"',
    '2026-01-15# "Hash space"',
    "2026-01-15##t1",
    "2026-01-15*#t1",
    "2026-01-15*^l1",
    "2026-01-15*;comment",
    "2026-01-15*",
    '2026-01-15txn "Glued txn"',
    '2026-01-15txn"Glued quote"',
    "2026-01-15txn",
    "2026-01-15txn#t1",
    '2026-01-15P "Cap flag"',
    "2026-01-15P",
    '2026/01/15*"Slash"',
    '2026-1-5*"Unpadded"',
    '2026-01-15\r*"Stray CR"',
    '2026-01-15 * "Spaced control"',
    '2026-01-15 txn "Spaced txn control"',
    '2026-01-15 *|"Pipe glued"',
    '2026-01-15*|"Date+pipe glued"',
  ])("isTransactionBlock matches %j", (header) => {
    const text = `${header}\n  Expenses:Food  5.00 USD\n  Assets:Cash  -5.00 USD`;
    expect(isTransactionBlock(blockOf(text))).toBe(true);
  });

  it.each([
    "2026-01-15open Assets:Cash",
    "2026-01-15close Assets:Cash",
    "2026-01-15balance Assets:Cash 0 USD",
    "2026-01-15pad Assets:Cash Equity:Opening",
    '2026-01-15note Assets:Cash "hi"',
    '2026-01-15document Assets:Cash "local.txt"',
    '2026-01-15custom"budget" Expenses:Food "monthly" 1 USD',
    "2026-01-15commodity EUR",
    "2026-01-15commodityEUR",
    '2026-01-15event"location" "NYC"',
    "2026-01-15price EUR 1.10 USD",
    "2026-01-15priceEUR 1.10 USD",
    '2026-01-15query"q" "SELECT 1"',
    "2026-01-15 open Assets:Cash",
    '2026-01-15#tag "Not a flag"',
    '2026-01-15txnx "Invalid"',
    '2026-01-15PP "Invalid"',
    '2026-01-15P"Invalid"',
    '2026-01-15** "Double flag"',
  ])("isTransactionBlock rejects non-transaction %j", (header) => {
    const [block] = splitIntoBlocks(`${header}\n`);
    const candidate = block ?? {
      startLine: 0,
      endLine: 1,
      text: header,
      isDated: true,
      headerEndLine: 0,
    };
    expect(isTransactionBlock(candidate)).toBe(false);
  });

  it("marks posting lines in buildSourceDetailsProbe for date-glued transactions", () => {
    const source = [
      "2026-01-01open Assets:Cash",
      "2026-01-01open Expenses:Food",
      "",
      '2026-01-15*"Glued"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash   -5.00 USD",
      "",
      '2026/01/16txn "Slash glued"',
      "  Expenses:Food  6.00 USD",
      "  Assets:Cash   -6.00 USD",
      "",
      '2026-1-17!"Unpadded"',
      "  Expenses:Food  7.00 USD",
      "  Assets:Cash   -7.00 USD",
      "",
    ].join("\n");
    const probe = buildSourceDetailsProbe(
      { "main.bean": source },
      { "main.bean": source },
      (text) => text,
      true,
    );
    const lines = probe.files["main.bean"]!.split("\n");
    expect(lines).toContain(`    ${probe.markerKey}: 5`);
    expect(lines).toContain(`    ${probe.markerKey}: 6`);
    expect(lines).toContain(`    ${probe.markerKey}: 9`);
    expect(lines).toContain(`    ${probe.markerKey}: 10`);
    expect(lines).toContain(`    ${probe.markerKey}: 13`);
    expect(lines).toContain(`    ${probe.markerKey}: 14`);
  });

  it("preserves pushtag and pushmeta scopes on date-glued transactions, notes, and documents while leaving other directives untouched", () => {
    const gluedTxn = [
      '2026-01-15*"Glued Coffee"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash   -5.00 USD",
    ].join("\n");
    const gluedTxnKw = [
      '2026-01-15txn "Glued Txn"',
      "  Expenses:Food  4.00 USD",
      "  Assets:Cash   -4.00 USD",
    ].join("\n");
    const gluedTxnQuote = [
      '2026-01-15txn"Glued Quote"',
      "  Expenses:Food  3.00 USD",
      "  Assets:Cash   -3.00 USD",
    ].join("\n");
    const gluedHash = [
      '2026-01-15#"Glued Hash"',
      "  Expenses:Food  2.00 USD",
      "  Assets:Cash   -2.00 USD",
    ].join("\n");
    const gluedCap = [
      '2026-01-15P "Glued Cap"',
      "  Expenses:Food  1.00 USD",
      "  Assets:Cash   -1.00 USD",
    ].join("\n");
    const slashGlued = [
      '2026/01/15*"Slash Coffee" ; receipt',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash   -5.00 USD",
    ].join("\n");
    const unpaddedGlued = [
      '2026-1-5*"Unpadded"#trip',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash   -5.00 USD",
    ].join("\n");
    const gluedNote = '2026-01-16note Assets:Cash "hi"';
    const gluedNoteQuote = '2026-01-16note Assets:Cash"hi"';
    const gluedDoc = '2026-01-16document Assets:Cash "local.txt"';
    const untouched = [
      "2026-01-16open Assets:Bank USD",
      "2026-01-16close Assets:Old",
      "2026-01-16balance Assets:Cash 0.00 USD",
      "2026-01-16pad Assets:Cash Equity:Opening",
      "2026-01-16commodity EUR",
      "2026-01-16commodityEUR",
      "2026-01-16price EUR 1.10 USD",
      "2026-01-16priceEUR 1.10 USD",
      '2026-01-16event"location" "Lyon"',
      '2026-01-16 event"location" "Paris"',
      '2026-01-16custom"budget" Expenses:Food "monthly" 1.00 USD',
      '2026-01-16query"q" "SELECT 1"',
    ];
    const entries = [
      gluedTxn,
      gluedTxnKw,
      gluedTxnQuote,
      gluedHash,
      gluedCap,
      slashGlued,
      unpaddedGlued,
      gluedNote,
      gluedNoteQuote,
      gluedDoc,
      ...untouched,
    ];
    const files: FileMap = {
      "main.bean": [
        "pushtag #trip",
        "pushtag #work",
        'pushmeta proj: "alpha"',
        ...entries,
        "popmeta proj:",
        "poptag #work",
        "poptag #trip",
        "",
      ].join("\n"),
    };
    const blocks = splitIntoBlocks(files["main.bean"]!).filter(
      (block) => block.isDated,
    );
    expect(blocks).toHaveLength(entries.length);
    const slices: EntrySlice[] = blocks.map((block) => ({
      file: "main.bean",
      slice: block.text,
      sha256: sliceSha256(block.text),
      startLine: block.startLine,
      endLine: block.endLine,
      localOccurrence: 0,
    }));
    const result = slicesWithPushScopes(files, slices);

    expect(result[0]).toBe(
      [
        '2026-01-15*"Glued Coffee" #trip #work',
        '  proj: "alpha"',
        "  Expenses:Food  5.00 USD",
        "  Assets:Cash   -5.00 USD",
      ].join("\n"),
    );
    expect(result[1]).toBe(
      [
        '2026-01-15txn "Glued Txn" #trip #work',
        '  proj: "alpha"',
        "  Expenses:Food  4.00 USD",
        "  Assets:Cash   -4.00 USD",
      ].join("\n"),
    );
    expect(result[2]).toBe(
      [
        '2026-01-15txn"Glued Quote" #trip #work',
        '  proj: "alpha"',
        "  Expenses:Food  3.00 USD",
        "  Assets:Cash   -3.00 USD",
      ].join("\n"),
    );
    expect(result[3]).toBe(
      [
        '2026-01-15#"Glued Hash" #trip #work',
        '  proj: "alpha"',
        "  Expenses:Food  2.00 USD",
        "  Assets:Cash   -2.00 USD",
      ].join("\n"),
    );
    expect(result[4]).toBe(
      [
        '2026-01-15P "Glued Cap" #trip #work',
        '  proj: "alpha"',
        "  Expenses:Food  1.00 USD",
        "  Assets:Cash   -1.00 USD",
      ].join("\n"),
    );
    expect(result[5]).toBe(
      [
        '2026/01/15*"Slash Coffee" #trip #work ; receipt',
        '  proj: "alpha"',
        "  Expenses:Food  5.00 USD",
        "  Assets:Cash   -5.00 USD",
      ].join("\n"),
    );
    // Inline `#trip` glued to the narration is deduplicated; `#work` and `proj` are added.
    expect(result[6]).toBe(
      [
        '2026-1-5*"Unpadded"#trip #work',
        '  proj: "alpha"',
        "  Expenses:Food  5.00 USD",
        "  Assets:Cash   -5.00 USD",
      ].join("\n"),
    );
    // Note and document take pushed tags alone, not pushmeta (w31-routine/370).
    expect(result.slice(7, 10)).toEqual([
      '2026-01-16note Assets:Cash "hi" #trip #work',
      '2026-01-16note Assets:Cash"hi" #trip #work',
      '2026-01-16document Assets:Cash "local.txt" #trip #work',
    ]);
    // Every other dated directive stays byte for byte unchanged.
    expect(result.slice(10)).toEqual(untouched);
  });
});
