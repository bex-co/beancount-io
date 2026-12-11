import type { BeancountError } from "@rustledger/wasm";
import {
  directivesAboveRefusedLineErrors,
  dropUnparsedTransactions,
  locateParseErrors,
} from "../parse-errors";
import type { DirectiveJson } from "@rustledger/wasm";
import { grown, SCALE } from "./growth";

/**
 * w21/187: a syntax error in any file came back as one `LOAD` error per file,
 * "parse errors in main.bean", with no file and no line. The shapes below are
 * the real engine's, checked against rustledger 0.24.
 */
const error = (over: Partial<BeancountError>): BeancountError => ({
  message: "",
  code: null,
  phase: null,
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
  ...over,
});
const summary = (file: string) =>
  error({ message: `parse errors in ${file}`, code: "LOAD", phase: "load" });
const located = (file: string, line: number) =>
  error({
    message: `${file}: parse error: unexpected input`,
    code: "P0012",
    phase: "parse",
    file,
    line,
    column: 16,
  });
const warning = error({
  message: "one posting",
  code: "E3002",
  file: "main.bean",
  line: 4,
});

describe("locateParseErrors", () => {
  const engine = {
    parseMultiFile: () => [
      located("main.bean", 5),
      located("2026/jan.bean", 2),
    ],
  };

  it("replaces each summary with the located errors, file prefix dropped", () => {
    const result = locateParseErrors(
      [summary("main.bean"), summary("2026/jan.bean"), warning],
      {},
      "main.bean",
      engine,
    );
    expect(result.map((e) => [e.message, e.file, e.line, e.code])).toEqual([
      ["parse error: unexpected input", "main.bean", 5, "P0012"],
      ["parse error: unexpected input", "2026/jan.bean", 2, "P0012"],
      ["one posting", "main.bean", 4, "E3002"],
    ]);
  });

  it("reads a result shaped { errors }", () => {
    const result = locateParseErrors([summary("main.bean")], {}, "main.bean", {
      parseMultiFile: () => ({ errors: [located("main.bean", 5)] }),
    });
    expect(result.map((e) => e.line)).toEqual([5]);
  });

  it("leaves the errors alone without a summary, a locator or a result", () => {
    const plain = [warning];
    expect(locateParseErrors(plain, {}, "main.bean", engine)).toEqual(plain);
    const summaries = [summary("main.bean")];
    expect(locateParseErrors(summaries, {}, "main.bean", {})).toEqual(
      summaries,
    );
    expect(
      locateParseErrors(summaries, {}, "main.bean", {
        parseMultiFile: () => [],
      }),
    ).toEqual(summaries);
    expect(
      locateParseErrors(summaries, {}, "main.bean", {
        parseMultiFile: () => {
          throw new Error("boom");
        },
      }),
    ).toEqual(summaries);
  });

  // w31-routine/255: a load that handed the engine each refused directive blank
  // located the errors first; the load left may hold no summary at all.
  it("reports the errors a load already located, in place of any summary", () => {
    const known = [
      { ...located("main.bean", 9), message: "parse error: unexpected input" },
    ];
    const never = {
      parseMultiFile: () => {
        throw new Error("located again");
      },
    };
    expect(locateParseErrors([warning], {}, "main.bean", never, known)).toEqual(
      [...known, warning],
    );
    expect(
      locateParseErrors(
        [summary("main.bean"), warning],
        {},
        "main.bean",
        never,
        known,
      ),
    ).toEqual([...known, warning]);
  });
});

// w21/899: one bad line came back twice with the same message.
describe("locateParseErrors with a repeated error", () => {
  it("keeps one error per file, line and message", () => {
    const result = locateParseErrors([summary("main.bean")], {}, "main.bean", {
      parseMultiFile: () => [
        located("main.bean", 90),
        located("main.bean", 90),
        located("main.bean", 91),
      ],
    });
    expect(result.map((e) => [e.file, e.line])).toEqual([
      ["main.bean", 90],
      ["main.bean", 91],
    ]);
  });
});

// w31-routine/239: the engine's recovery error for a bad dated line spans from the
// first line after the previous directive, so after a blank or comment line it
// started there and survived w21/899's dedupe as a second row, on a line with
// nothing to fix. Stock names the bad line once. Spans are rustledger 0.24's.
describe("locateParseErrors after a line Beancount skips", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Equity:Opening",
  ];
  const spanned = (line: number, endLine: number, column = 1, endColumn = 1) =>
    error({
      message: "main.bean: parse error: unexpected input",
      code: "P0012",
      phase: "parse",
      file: "main.bean",
      line,
      column,
      end_line: endLine,
      end_column: endColumn,
    });
  // The recovery error from `from`, the token's own error on `bad`.
  const rows = (between: string[], from = 3) => {
    const bad = OPENS.length + between.length + 1;
    const files = {
      "main.bean": [
        ...OPENS,
        ...between,
        "2026-01-02 balance Assets:cash  0 USD",
        "",
      ].join("\n"),
    };
    return locateParseErrors([summary("main.bean")], files, "main.bean", {
      parseMultiFile: () => [spanned(from, bad + 1), spanned(bad, bad, 27, 31)],
    }).map((e) => [e.line, e.column]);
  };

  it.each([
    ["a blank line", [""]],
    ["a comment line", ["; moved here"]],
    ["a whitespace-only line", ["   "]],
    ["blank, org-mode and comment lines", ["", "* Heading", "", "; note"]],
  ])("names the bad line once after %s", (_label, between) => {
    expect(rows(between)).toEqual([[OPENS.length + between.length + 1, 1]]);
  });

  it("still names the bad line once with no line before it", () => {
    expect(rows([])).toEqual([[3, 1]]);
  });

  it("keeps an error that starts on a line with text where it is", () => {
    const files = {
      "main.bean": ["", "2026-01-02 balance Assets:cash"].join("\n"),
    };
    const result = locateParseErrors(
      [summary("main.bean")],
      files,
      "main.bean",
      { parseMultiFile: () => [spanned(2, 3, 20, 1)] },
    );
    expect(result.map((e) => [e.line, e.column])).toEqual([[2, 20]]);
  });

  it("keeps an error whose span holds nothing Beancount reads where it is", () => {
    const files = {
      "main.bean": ["x", "", "", "2026-01-02 open A"].join("\n"),
    };
    const result = locateParseErrors(
      [summary("main.bean")],
      files,
      "main.bean",
      // Ends at line 4, column 1: before that line's text.
      {
        parseMultiFile: () => [
          spanned(2, 4),
          { ...spanned(3, 3), end_line: null },
        ],
      },
    );
    expect(result.map((e) => e.line)).toEqual([2, 3]);
  });
});

// w31-routine/241: the tag and metadata stack errors span the same way as the recovery
// error, from the first line after the previous directive, so after a blank or
// comment line they named a line with nothing on it. Stock names the `poptag`
// or `popmeta` line; it has no line for an unclosed push, and its own line is
// the useful one (w1/345). Spans are rustledger 0.24's.
describe("locateParseErrors on a tag or metadata stack error", () => {
  const HEAD = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Equity:Opening",
    "",
    '2026-01-02 * "x"',
    "  Assets:Cash  1 USD",
    "  Equity:Opening",
  ];
  const STACK: [string, string, string][] = [
    [
      "P0020",
      "poptag attempted on tag 'nope' which was never pushed",
      "poptag #nope",
    ],
    ["P0021", "pushtag 'a' was never popped", "pushtag #a"],
    [
      "P0022",
      "popmeta attempted on key 'foo' which was never pushed",
      "popmeta foo:",
    ],
    ["P0023", "pushmeta 'foo' was never popped", 'pushmeta foo: "v"'],
  ];
  // The engine's error for `directive` after `between`, and where it lands.
  const row = (
    code: string,
    message: string,
    directive: string,
    between: string[],
  ) => {
    const at = HEAD.length + between.length + 1;
    const files = {
      "main.bean": [...HEAD, ...between, directive, ""].join("\n"),
    };
    const result = locateParseErrors(
      [summary("main.bean")],
      files,
      "main.bean",
      {
        parseMultiFile: () => [
          error({
            message: `main.bean: ${message}`,
            code,
            phase: "parse",
            file: "main.bean",
            line: HEAD.length + 1,
            column: 1,
            end_line: at + 1,
            end_column: 1,
          }),
        ],
      },
    );
    return {
      at,
      found: result.map((e) => [e.code, e.line, e.column, e.message]),
    };
  };

  const BETWEEN: [string, string[]][] = [
    ["a blank line", [""]],
    ["a blank and a comment line", ["", "; a comment"]],
    ["a comment line", ["; a comment"]],
    ["whitespace-only and org-mode lines", ["  ", "* Heading"]],
  ];

  it.each(
    STACK.flatMap(([code, message, directive]) =>
      BETWEEN.map(
        ([label, between]) =>
          [code, label, message, directive, between] as const,
      ),
    ),
  )(
    "names %s's own line after %s",
    (code, _label, message, directive, between) => {
      const { at, found } = row(code, message, directive, between);
      expect(found).toEqual([[code, at, 1, message]]);
    },
  );

  it.each(STACK)(
    "keeps %s on its line straight after the previous directive",
    (code, message, directive) => {
      expect(row(code, message, directive, []).found).toEqual([
        [code, HEAD.length + 1, 1, message],
      ]);
    },
  );
});

// w31-routine/246: the engine's refusal of an `open`'s booking method spans the same
// way, so after a blank or comment line it named the line above the `open`.
// The parse hands the engine the method stock applies where it can; this is
// the refusal it still raises, for a method written over two lines (span and
// message are rustledger 0.24's).
describe("locateParseErrors on a refused booking method", () => {
  const message =
    "invalid booking method 'fi\nfo': must be one of FIFO, STRICT, STRICT_WITH_SIZE, LIFO, HIFO, NONE, AVERAGE";
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "",
      "; a comment",
      '2026-01-01 open Assets:Broker "fi',
      'fo"',
      "",
    ].join("\n"),
  };

  it("names the open's own line", () => {
    const result = locateParseErrors(
      [summary("main.bean")],
      files,
      "main.bean",
      {
        parseMultiFile: () => [
          error({
            message: `main.bean: ${message}`,
            code: "P0025",
            phase: "parse",
            file: "main.bean",
            line: 2,
            column: 1,
            end_line: 6,
            end_column: 1,
          }),
        ],
      },
    );
    expect(result.map((e) => [e.code, e.line, e.column, e.message])).toEqual([
      ["P0025", 4, 1, message],
    ]);
  });
});

// w21/900: the engine kept the header it could read of a transaction that failed
// to parse, and listed it with no postings.
describe("dropUnparsedTransactions", () => {
  const txn = (date: string, payee: string, postings: unknown[] = []) =>
    ({
      type: "transaction",
      date,
      payee,
      narration: "",
      postings,
    }) as unknown as DirectiveJson;
  const files = {
    "main.bean": [
      '2026-10-21 * "Quiet"',
      '2026-10-22 * "Qa Joe"s"',
      "  Expenses:Food  5 USD",
    ].join("\n"),
  };
  const bad = located("main.bean", 2);

  it("drops the posting-less half of the header that failed to parse", () => {
    const half = txn("2026-10-22", "Qa Joe");
    const quiet = txn("2026-10-21", "Quiet");
    expect(dropUnparsedTransactions([quiet, half], [bad], files)).toEqual([
      quiet,
    ]);
  });

  it("keeps a transaction that has postings, or sits on no bad line", () => {
    const withPostings = txn("2026-10-22", "Qa Joe", [{ account: "A" }]);
    const elsewhere = txn("2026-10-21", "Quiet");
    expect(
      dropUnparsedTransactions([withPostings, elsewhere], [bad], files),
    ).toEqual([withPostings, elsewhere]);
    expect(dropUnparsedTransactions([elsewhere], [], files)).toEqual([
      elsewhere,
    ]);
  });

  // w31-routine/107: stock's lexer reads `2026/01/05` and `2026-1-5` as dates, and
  // the engine dates both `2026-01-05`.
  it.each(["2026-01-05", "2026/01/05", "2026-1-5"])(
    "drops the half of a header dated %s",
    (date) => {
      const half = txn("2026-01-05", "Qa Joe");
      expect(
        dropUnparsedTransactions([half], [bad], {
          "main.bean": `2026-01-04 * "Quiet"\n${date} * "Qa Joe"s"\n`,
        }),
      ).toEqual([]);
    },
  );
});

// w31-routine/336: each located error split its whole file into lines again, and
// each one on a header scanned every directive, so a load took errors × file
// size: 20,000 refused lines took 30 s to preview on production. The engine
// can refuse every line of a pasted export or a bad import. Each case is timed
// against the same file at a sixteenth of the lines, through `grown`.
describe("parse errors on every line of a large file", () => {
  const N = 10_000;
  const day = (i: number) =>
    new Date(Date.UTC(2026, 0, 1) + Math.floor(i / 8) * 86_400_000)
      .toISOString()
      .slice(0, 10);
  /** A file of `n` refused headers, the errors, and the engine's directives. */
  const refusedLines = (n: number) => ({
    files: {
      "main.bean": Array.from(
        { length: n },
        (_, i) => `${day(i)} * "Import ${i}" "row ${i}" usd`,
      ).join("\n"),
    },
    refused: Array.from({ length: n }, (_, i) =>
      error({
        message: "main.bean: parse error: unexpected input",
        code: "P0012",
        phase: "parse",
        file: "main.bean",
        line: i + 1,
        column: 1,
        end_line: i + 2,
        end_column: 1,
      }),
    ),
    // The engine's half of every tenth header; the rest booked with postings.
    directives: Array.from(
      { length: n },
      (_, i) =>
        ({
          type: "transaction",
          date: day(i),
          payee: `Import ${i}`,
          narration: `row ${i}`,
          postings: i % 10 === 0 ? [] : [{ account: "Expenses:Food" }],
        }) as unknown as DirectiveJson,
    ),
  });
  const [small, full] = [refusedLines(N / SCALE), refusedLines(N)];

  it("locates them in one pass over each file", async () => {
    const locate = ({ files, refused }: typeof full) =>
      locateParseErrors([summary("main.bean")], files, "main.bean", {
        parseMultiFile: () => refused,
      });
    const { value, ms, limit } = await grown(
      () => locate(small),
      () => locate(full),
    );
    expect(ms).toBeLessThan(limit);
    expect(value).toHaveLength(N);
    expect(value[N - 1]).toMatchObject({ line: N, column: 1 });
  });

  it("drops each half-parsed header without a scan of every directive", async () => {
    const drop = ({ directives, refused, files }: typeof full) =>
      dropUnparsedTransactions(directives, refused, files);
    const { value, ms, limit } = await grown(
      () => drop(small),
      () => drop(full),
    );
    expect(ms).toBeLessThan(limit);
    expect(value).toEqual(full.directives.filter((_, i) => i % 10 !== 0));
  });
});

// w31-routine/344: a directive stock's parser drops for the column-0 line of text
// straight below it (w31-routine/270) is handed to the engine blank, so the engine
// raised nothing on its lines, and a posting's `4.50 USD 2.00`, whose error
// only the engine reports, lost its error, which stock reports. The engine is
// stubbed: it refuses each line it is handed that `refuses` names, with the
// message given.
describe("directivesAboveRefusedLineErrors", () => {
  const TRAILING =
    "parse error: unexpected trailing tokens after posting amount";
  const handed: Array<[string, string]> = [];
  const engine = (refuses: Record<string, [string, string?]>) => ({
    parseMultiFile: (files: Record<string, string>, entryPoint: string) => {
      const text = files[entryPoint]!;
      handed.push([entryPoint, text]);
      return text.split("\n").flatMap((line, at) =>
        Object.entries(refuses)
          .filter(([written]) => line.includes(written))
          .map(([, [message, code]]) =>
            error({
              message: `${entryPoint}: ${message}`,
              code: code ?? "P0012",
              phase: "parse",
              file: entryPoint,
              line: at + 1,
              column: 3,
            }),
          ),
      );
    },
  });
  const COFFEE = [
    '2026-08-31 * "qa" "coffee"', // 3
    "  Expenses:Food:Coffee  4.50 USD 2.00", // 4
    "  Assets:Cash", // 5
  ];
  const ledger = (...lines: string[]) =>
    [
      "2026-01-01 open Assets:Cash USD", // 1
      "", // 2
      ...lines,
      "",
      '2026-09-01 * "clean"',
      "  Expenses:Food:Coffee  1.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n");
  const found = (errors: readonly BeancountError[]) =>
    errors.map((e) => [e.file, e.line, e.message]);

  beforeEach(() => {
    handed.length = 0;
  });

  it("hands the engine the directive alone, its lines where they are, and keeps its error (the note's repro)", () => {
    const source = ledger(...COFFEE, "remember to ask for a receipt");
    const errors = directivesAboveRefusedLineErrors(
      { "main.bean": source },
      "main.bean",
      engine({ "4.50 USD 2.00": [TRAILING] }),
    );
    expect(found(errors)).toEqual([["main.bean", 4, TRAILING]]);
    expect(handed).toEqual([
      [
        "main.bean",
        source
          .split("\n")
          .map((line, at) => (at >= 2 && at <= 4 ? line : ""))
          .join("\n"),
      ],
    ]);
  });

  it("asks the engine nothing where no directive is dropped for the line below", () => {
    for (const source of [
      ledger(...COFFEE),
      ledger(...COFFEE, "", "remember to ask for a receipt"),
      ledger(...COFFEE, "TODO ask for a receipt"),
    ]) {
      expect(
        directivesAboveRefusedLineErrors(
          { "main.bean": source },
          "main.bean",
          engine({ "4.50 USD 2.00": [TRAILING] }),
        ),
      ).toEqual([]);
    }
    expect(handed).toEqual([]);
  });

  it("keeps only the first line it refuses, and no check stock makes once it has read the directive", () => {
    const errors = directivesAboveRefusedLineErrors(
      {
        "main.bean": ledger(
          '2026-08-31 * "a" "b" "c"',
          "  Expenses:Food:Coffee  4.50 USD 2.00",
          "  Expenses:Food  1.00 USD {",
          "  Assets:Cash",
          "Amex card",
          '2026-09-02 open Assets:Wallet USD "x"',
          "remember",
        ),
      },
      "main.bean",
      engine({
        '"c"': [
          "parse error: too many strings on transaction description: found 3, expected at most 2 (payee and narration)",
        ],
        "4.50 USD 2.00": [TRAILING],
        "1.00 USD {": ["parse error: unclosed cost specification: missing '}'"],
        '"x"': ["invalid booking method 'x'", "P0025"],
      }),
    );
    expect(found(errors)).toEqual([["main.bean", 4, TRAILING]]);
  });

  it("reads each file the entry point loads alone, under its own name", () => {
    const errors = directivesAboveRefusedLineErrors(
      {
        "main.bean": 'include "coffee.bean"\n',
        "coffee.bean": [...COFFEE, "remember", ""].join("\n"),
        "unloaded.bean": [...COFFEE, "remember", ""].join("\n"),
      },
      "main.bean",
      engine({ "4.50 USD 2.00": [TRAILING] }),
    );
    expect(found(errors)).toEqual([["coffee.bean", 2, TRAILING]]);
    expect(handed.map(([file]) => file)).toEqual(["coffee.bean"]);
  });
});
