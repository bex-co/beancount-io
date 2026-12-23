import type { BeancountError } from "@rustledger/wasm";
import { parseableFiles } from "../parseable-files";
import {
  directivesAboveRefusedLines,
  refusesLineStart,
  withoutDirectivesAboveRefusedLines,
  withoutDirectivesStockDrops,
  withoutParseRefusedDirectives,
} from "../parse-refused-directives";
import {
  directivesStockDrops,
  isEngineSyntaxError,
} from "../stock-syntax-errors";
import { REFUSED_LINE_STARTS } from "./refused-line-starts";

/**
 * w31-routine/255: a dated directive the engine raised a parse error on a line of is
 * handed to it blank, as stock's parser drops it. The engine's errors are
 * stubbed here; `verify:rustledger` runs the live engine.
 */
const refused = (
  line: number,
  file = "main.bean",
  code = "P0012",
): BeancountError => ({
  message: "parse error: unexpected input",
  code,
  phase: "parse",
  hint: null,
  file,
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

const LEDGER = [
  "2026-01-01 open Assets:Cash USD", // 1
  "2026-01-01 open Expenses:Food", // 2
  "", // 3
  '2026-02-01 * "probe"', // 4
  "  source: bank", // 5
  "  Expenses:Food  10.00 USD", // 6
  "  Assets:Cash  -10.00 USD", // 7
  "", // 8
  "2026-02-02 balance Assets:Cash  90.00 USD", // 9
  "",
].join("\n");

const blank = (text: string, from: number, to: number) =>
  text
    .split("\n")
    .map((line, at) => (at + 1 >= from && at + 1 <= to ? "" : line))
    .join("\n");

describe("withoutParseRefusedDirectives", () => {
  it("blanks a transaction the engine refused a body line of, its line breaks kept", () => {
    const files = { "main.bean": LEDGER };
    const out = withoutParseRefusedDirectives(files, [refused(5)]);
    expect(out["main.bean"]).toBe(blank(LEDGER, 4, 7));
    expect(out["main.bean"]!.split("\n")).toHaveLength(
      LEDGER.split("\n").length,
    );
    expect(files["main.bean"]).toBe(LEDGER);
  });

  it.each([4, 6, 7])(
    "blanks it for a refused line %i, the header included",
    (line) => {
      expect(
        withoutParseRefusedDirectives({ "main.bean": LEDGER }, [refused(line)])[
          "main.bean"
        ],
      ).toBe(blank(LEDGER, 4, 7));
    },
  );

  it("blanks any dated directive, an open with a refused metadata line too", () => {
    const text = [
      "2026-01-01 open Assets:Cash USD",
      "  source: bank",
      "2026-01-01 open Expenses:Food",
      "",
    ].join("\n");
    expect(
      withoutParseRefusedDirectives({ "main.bean": text }, [refused(2)])[
        "main.bean"
      ],
    ).toBe(blank(text, 1, 2));
  });

  it("leaves the files as they are when no refused line is a dated directive's", () => {
    const text = [
      'option "title" "x"',
      "stray text at column one",
      "",
      "  an indented line no directive holds",
      "2026-01-01 open Assets:Cash USD",
      "",
    ].join("\n");
    const files = { "main.bean": text };
    expect(
      withoutParseRefusedDirectives(files, [
        refused(1),
        refused(2),
        refused(4),
      ]),
    ).toBe(files);
    expect(withoutParseRefusedDirectives(files, [])).toBe(files);
  });

  // Stock reports the key and keeps the transaction (w6/m14).
  it.each(["filename", "lineno"])(
    "keeps a transaction whose posting writes its own %s",
    (key) => {
      const files = { "main.bean": LEDGER };
      const own = {
        ...refused(4),
        message: `parse error: duplicate posting metadata field \`${key}\`: beancount sets \`filename\` and \`lineno\` on every posting itself`,
      };
      expect(withoutParseRefusedDirectives(files, [own])).toBe(files);
      expect(isEngineSyntaxError(own)).toBe(false);
      // Another line the engine refused still drops it.
      expect(
        withoutParseRefusedDirectives(files, [own, refused(5)])["main.bean"],
      ).toBe(blank(LEDGER, 4, 7));
    },
  );

  it("reads only located parse errors of a file it holds", () => {
    const files = { "main.bean": LEDGER };
    expect(
      withoutParseRefusedDirectives(files, [
        refused(5, "main.bean", "E1001"),
        refused(5, "other.bean"),
        { ...refused(5), file: null },
        { ...refused(5), line: null },
      ]),
    ).toBe(files);
  });

  it("blanks the directive in the included file the error names, and no other", () => {
    const files = { "main.bean": LEDGER, "txns.bean": LEDGER };
    const out = withoutParseRefusedDirectives(files, [refused(5, "txns.bean")]);
    expect(out["main.bean"]).toBe(LEDGER);
    expect(out["txns.bean"]).toBe(blank(LEDGER, 4, 7));
  });

  it("blanks every directive that holds a refused line, and only those", () => {
    const text = [
      '2026-02-01 * "a"',
      "  hello world",
      "  Assets:Cash  -1 USD",
      "  Expenses:Food",
      '2026-02-01 * "b"',
      "  Assets:Cash  -1 USD",
      "  Expenses:Food",
      '2026-02-01 * "c"',
      "  Assets:Cash  -1 USD",
      "  Expenses:Food  1 usd",
      "",
    ].join("\n");
    expect(
      withoutParseRefusedDirectives({ "main.bean": text }, [
        refused(2),
        refused(10),
      ])["main.bean"],
    ).toBe(blank(blank(text, 1, 4), 8, 10));
  });
});

/**
 * w31-routine/270: a column-0 line whose first token stock's lexer refuses drops the
 * dated directive straight above it in stock 3.2.3 (`bean-check`, `bea
 * check`, Fava), so the engine is handed that directive blank. Each case
 * below is stock's reading of the same text.
 */
/**
 * w31-routine/274: a dated directive stock's parser drops at an error only the scan
 * finds, which the engine reads clean, is handed to it blank all the same.
 */
describe("withoutDirectivesStockDrops", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD", // 1
    "2026-01-01 open Expenses:Food USD", // 2
    "", // 3
  ];
  const ledger = (header: string, ...body: string[]) =>
    [
      ...OPENS,
      header, // 4
      ...body,
      "",
      '2026-02-02 * "kept"',
      "  Expenses:Food  1.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n");
  /** `source` with what the scan finds stock drops handed over blank. */
  const handed = (source: string) =>
    withoutDirectivesStockDrops(
      { "main.bean": source },
      directivesStockDrops({ "main.bean": source }, "main.bean"),
    )["main.bean"];

  it.each<[string, string, string[]]>([
    [
      "**",
      '2026-02-01 ** "Cafe" "Latte"',
      ["  Expenses:Food  5.00 USD", "  Assets:Cash"],
    ],
    [
      "* txn",
      '2026-02-01 * txn "Cafe" "Latte"',
      ["  Expenses:Food  5.00 USD", "  Assets:Cash"],
    ],
    [
      "#t |",
      '2026-02-01 * "Cafe" "Latte" #t |',
      ["  Expenses:Food  5.00 USD", "  Assets:Cash"],
    ],
    [
      "Expenses:Food:",
      '2026-02-01 * "Cafe" "Latte"',
      ["  Expenses:Food:  5.00 USD", "  Assets:Cash"],
    ],
    [
      "5.00 USD,",
      '2026-02-01 * "Cafe" "Latte"',
      ["  Expenses:Food  5.00 USD,", "  Assets:Cash"],
    ],
    [
      "{1 USD}}",
      '2026-02-01 * "Cafe" "Latte"',
      ["  Expenses:Food  5.00 USD", "  Assets:Cash  -1 QAB {1 USD}}"],
    ],
    [
      "ref: (1",
      '2026-02-01 * "Cafe" "Latte"',
      ["  ref: (1", "  Expenses:Food  5.00 USD", "  Assets:Cash"],
    ],
    [
      "P*",
      '2026-02-01 P* "Cafe" "Latte"',
      ["  Expenses:Food  5.00 USD", "  Assets:Cash"],
    ],
  ])(
    "blanks the directive, its lines kept, and no other: %s",
    (_, header, body) => {
      const source = ledger(header, ...body);
      const lines = source.split("\n");
      expect(handed(source)).toEqual(
        lines
          .map((line, at) => (at >= 3 && at < 4 + body.length ? "" : line))
          .join("\n"),
      );
    },
  );

  it.each([
    '2026-02-01 M "Cafe" "Latte"',
    '2026-02-01 *"Cafe" "Latte"',
    '2026-02-01 * "Cafe" "Latte"#t',
  ])("leaves a directive stock reads as it is: %s", (header) => {
    const files = {
      "main.bean": ledger(header, "  Expenses:Food  5.00 USD", "  Assets:Cash"),
    };
    expect(
      withoutDirectivesStockDrops(
        files,
        directivesStockDrops(files, "main.bean"),
      ),
    ).toBe(files);
  });

  it("is the files themselves when each line dropped is blank already, and leaves other files alone", () => {
    const files = { "main.bean": "a\n\n\nb", "other.bean": "x\ny" };
    expect(
      withoutDirectivesStockDrops(files, new Map([["main.bean", [[1, 3]]]])),
    ).toBe(files);
    expect(
      withoutDirectivesStockDrops(files, new Map([["gone.bean", [[0, 1]]]])),
    ).toBe(files);
    const blanked = withoutDirectivesStockDrops(
      files,
      new Map([
        [
          "main.bean",
          [
            [0, 1],
            [3, 9],
          ],
        ],
      ]),
    );
    expect(blanked).toEqual({ "main.bean": "\n\n\n", "other.bean": "x\ny" });
    expect(files["main.bean"]).toBe("a\n\n\nb");
  });
});

describe("withoutDirectivesAboveRefusedLines", () => {
  const COFFEE = [
    '2026-08-30 * "Coffee qa"', // 1
    "  Assets:Cash                 -4.50 USD", // 2
    "  Expenses:Food:Coffee         4.50 USD", // 3
  ];
  const BALANCE = ["", "2026-09-01 balance Assets:Cash  45.25 USD", ""];
  /** `lines`, then the scan of them as written. */
  const scanned = (lines: string[]) => {
    const text = lines.join("\n");
    return { text, out: withoutDirectivesAboveRefusedLines(text, text) };
  };

  it("blanks the transaction straight above a line of text, its line breaks kept (repro A)", () => {
    const { text, out } = scanned([
      ...COFFEE,
      "remember to ask for a receipt",
      ...BALANCE,
    ]);
    expect(out).toBe(blank(text, 1, 3));
    expect(out.split("\n")).toHaveLength(text.split("\n").length);
  });

  it.each([
    "remember to ask for a receipt",
    "Amex card",
    "Paid",
    "$4.50 paid",
    "café receipt",
    "= x",
    "remember ; this",
    "^ x",
    "\\ x",
    "1,00 coffee",
    "true story",
    ".50 paid",
    " x",
    'remember 27" monitor',
    'remember "open',
    // A quote no later one closes: stock's invalid token `"multi`.
    '"multi',
    '2026-13-45 * "x"',
    "a",
  ])("drops it for a line stock's lexer refuses the start of: %j", (line) => {
    const { text, out } = scanned([...COFFEE, line, ...BALANCE]);
    expect(out).toBe(blank(text, 1, 3));
  });

  it.each([
    ["an open", ["2026-08-30 open Assets:Wallet USD"]],
    ["a balance", ["2026-08-30 balance Assets:Cash  40.00 USD"]],
    ["a pad", ["2026-08-30 pad Assets:Cash Equity:Opening-Balances"]],
    ["a price", ["2026-08-30 price EUR 1.10 USD"]],
    ["a note", ['2026-08-30 note Assets:Cash "hi"']],
    ["a close", ["2026-08-30 close Assets:Bank"]],
    ["a commodity", ["2026-08-30 commodity USD"]],
    ["an event", ['2026-08-30 event "location" "x"']],
    ["a custom", ['2026-08-30 custom "budget" Expenses:Food "monthly"']],
    [
      "a transaction ending in posting metadata",
      [...COFFEE, '    receipt: "none"'],
    ],
    [
      "a transaction ending in an indented comment",
      [...COFFEE, "  ; a comment"],
    ],
    [
      "a transaction with a multi-line narration",
      [
        '2026-08-30 * "Coffee" "line one',
        "remember this",
        '"',
        ...COFFEE.slice(1),
      ],
    ],
  ])("drops %s, whatever its indented lines", (_what, directive) => {
    const { text, out } = scanned([
      'option "title" "x"',
      ...directive,
      "remember to recount",
      "",
    ]);
    expect(out).toBe(blank(text, 2, directive.length + 1));
  });

  it("names the lines of each directive it blanks, which the engine reads alone for their errors (w31-routine/344)", () => {
    const text = [
      ...COFFEE,
      "remember to ask",
      "2026-08-31 open Assets:Wallet USD",
      "",
      "remember again",
      ...COFFEE,
      "Amex card",
    ].join("\n");
    expect(directivesAboveRefusedLines(text, text)).toEqual([
      [0, 3],
      [7, 10],
    ]);
    expect(
      directivesAboveRefusedLines(COFFEE.join("\n"), COFFEE.join("\n")),
    ).toEqual([]);
  });

  it("drops the directive only straight above the first of two lines of text", () => {
    const { text, out } = scanned([
      ...COFFEE,
      "remember to ask",
      "remember again",
      ...COFFEE,
      "",
    ]);
    expect(out).toBe(blank(text, 1, 3));
  });

  it("drops it before a line of text that ends the file, newline or not", () => {
    for (const end of ["remember", "remember\n", "X"]) {
      const text = [...COFFEE, end].join("\n");
      expect(withoutDirectivesAboveRefusedLines(text, text)).toBe(
        blank(text, 1, 3),
      );
    }
  });

  it("reads a CRLF file as stock does", () => {
    const text = [...COFFEE, "remember to ask", ...BALANCE].join("\r\n");
    expect(withoutDirectivesAboveRefusedLines(text, text)).toBe(
      text
        .split("\n")
        .map((line, at) => (at < 3 ? "" : line))
        .join("\n"),
    );
  });

  it.each([
    ["a blank line", ["", "remember to ask"]],
    ["a whitespace-only line", ["   ", "remember to ask"]],
    ["a column-0 comment", ["; c", "remember to ask"]],
    ["a line Beancount skips", ["* Section", "remember to ask"]],
    ["a line that starts a string", ['"multi', 'line" more']],
    ...[
      "TODO check this",
      "PAID with amex",
      "12 coffees",
      "- reimbursable",
      "(reimbursable)",
      "https://example.com/receipt",
      "Assets:Cash",
      "TRUE",
      "NULL x",
      "X",
      "open Assets:Cash",
      "optional text",
      '"quoted" text',
      "@ home",
      "{ x }",
      ", x",
      "| x",
      "~ x",
      "^link more",
      "#tag",
      "#",
      "*",
      "2026-08-31 junk",
      "2026-08-30x y",
    ].map((line): [string, string[]] => [`a line that starts ${line}`, [line]]),
  ])("keeps the directive above %s", (_what, lines) => {
    const text = [...COFFEE, ...lines, ...BALANCE].join("\n");
    expect(withoutDirectivesAboveRefusedLines(text, text)).toBe(text);
  });

  it("keeps a statement above a line of text: stock drops only a dated directive", () => {
    const text = [
      'option "title" "x"',
      "remember to ask",
      "pushtag #trip",
      "remember to ask",
      'plugin "beancount.plugins.auto_accounts"',
      "remember to ask",
      "",
    ].join("\n");
    expect(withoutDirectivesAboveRefusedLines(text, text)).toBe(text);
  });

  it("reads the line as written and the blocks as the engine is handed them", () => {
    // The tag line's directive is the engine's from the line's start
    // (`withDeclarationsRecovered`, w31-routine/269), and stock drops it too.
    const written = [
      '#review 2026-08-30 * "Coffee qa"',
      ...COFFEE.slice(1),
      "remember to ask",
      "",
    ].join("\n");
    const read = written.replace(
      '#review 2026-08-30 * "Coffee qa"',
      '2026-08-30#review  * "Coffee qa"',
    );
    expect(withoutDirectivesAboveRefusedLines(read, written)).toBe(
      blank(read, 1, 3),
    );
  });

  it("hands the engine none of the directive in parseableFiles", () => {
    const text = [...COFFEE, "remember to ask", ...BALANCE].join("\n");
    const parseable = parseableFiles({ "main.bean": text }, "main.bean");
    expect(parseable["main.bean"]!.split("\n").slice(0, 4)).toEqual([
      "",
      "",
      "",
      "remember to ask",
    ]);
  });

  it("refuses the start of a line only where stock's lexer does", () => {
    expect(refusesLineStart("remember", false)).toBe(true);
    expect(refusesLineStart("X", true)).toBe(true);
    expect(refusesLineStart("X", false)).toBe(false);
    expect(refusesLineStart("X\r", false)).toBe(true);
    expect(refusesLineStart('2026-02-30 * "x"', false)).toBe(true);
    expect(refusesLineStart('2026-02-28 * "x"', false)).toBe(false);
    expect(refusesLineStart("", false)).toBe(false);
    expect(refusesLineStart("  remember", false)).toBe(false);
    expect(refusesLineStart("; remember", false)).toBe(false);
    expect(refusesLineStart("* remember", false)).toBe(false);
    expect(refusesLineStart("#remember", false)).toBe(false);
    expect(refusesLineStart('"remember', false)).toBe(false);
  });

  // backend-v2 runs an identical copy of the table through its own copy of
  // the rule (w31-routine/271).
  it.each(REFUSED_LINE_STARTS)(
    "reads %j as stock's lexer does (refused: %s)",
    (line, refused) => {
      expect(refusesLineStart(line, false)).toBe(refused);
    },
  );
});
