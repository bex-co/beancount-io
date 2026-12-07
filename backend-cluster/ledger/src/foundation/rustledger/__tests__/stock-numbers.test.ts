import { parseableFiles } from "../parseable-files";
import { stockReadsCommas } from "../posting-syntax-errors";
import { misgroupedNumbers, withDoubleCommasRead } from "../stock-numbers";
import {
  directivesStockDrops,
  linesRestated,
  stockSyntaxErrors,
} from "../stock-syntax-errors";

/**
 * w31-routine/321: a number whose commas stock beancount 3.2.3 refuses. Its lexer
 * reads `[0-9][0-9,]+[0-9]` as one number, `pydecimal_from_cstring` refuses
 * it with `ValueError: Invalid number format: '…'`, and its parser drops the
 * directive. rustledger 0.24.0 reads `note: 1,2` as `1`, and `{1,2 USD}` or
 * `custom "x" 1,2` clean, so the hosted ledger dropped such a transaction
 * with no error, or kept it. Each expectation below is what `bean-check`
 * 3.2.3 reports for the same text, read on 2026-12-04.
 */

/** Each error as `file:line code message`. */
const check = (main: string) =>
  stockSyntaxErrors({ "main.bean": main }, "main.bean").map(
    (e) => `${e.file}:${e.line} ${e.code} ${e.message}`,
  );

/** The engine's own parse error on `line` of main.bean, as a load locates it. */
const engineRefusal = (line: number) => ({
  message: "parse error: unexpected input",
  code: "P0012",
  phase: "parse" as const,
  hint: null,
  file: "main.bean",
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error" as const,
});

const invalid = (line: number, number: string) =>
  `main.bean:${line} P0012 ValueError: Invalid number format: '${number}'`;

const drops = (main: string, ...refused: number[]) => [
  ...directivesStockDrops(
    { "main.bean": main },
    "main.bean",
    refused.map(engineRefusal),
  ),
];

const OPENS = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Expenses:Food",
  "",
].join("\n");

describe("stockReadsCommas", () => {
  it.each<[string, boolean]>([
    ["12", true],
    ["1.5", true],
    ["1,234", true],
    ["123,456", true],
    ["1,234,567.89", true],
    // No comma among the first three characters is checked.
    ["1,,234", true],
    ["0,,001", true],
    ["1,,234,567", true],
    ["1,2", false],
    ["1,23", false],
    ["1,00", false],
    ["12,34.5", false],
    ["1,2345", false],
    ["1234,567", false],
    ["1,234,5", false],
    ["1,2.", false],
    ["12,,345", false],
    ["123,,456", false],
    ["1,,,234", false],
    ["1,,23", false],
    ["1,234,,567", false],
  ])("reads %j as stock does: %s", (number, reads) => {
    expect(stockReadsCommas(number)).toBe(reads);
  });

  it("reads every run of up to 11 digits and commas as stock does", () => {
    // Of the 1,013 runs of `1` and `,` from 3 to 11 characters that hold a
    // comma, stock 3.2.3 reads exactly these: grouped in threes, or two commas
    // after the first digit and then groups of three.
    const STOCK_READS = /^(?:\d{1,3}(?:,\d{3})+|\d,,\d{3}(?:,\d{3})*)$/u;
    let runs = 0;
    for (let length = 3; length <= 11; length += 1) {
      for (let bits = 0; bits < 2 ** (length - 2); bits += 1) {
        let run = "1";
        for (let at = 0; at < length - 2; at += 1) {
          run += (bits >> at) & 1 ? "," : "1";
        }
        run += "1";
        if (!run.includes(",")) continue;
        runs += 1;
        expect([run, stockReadsCommas(run)]).toEqual([
          run,
          STOCK_READS.test(run),
        ]);
      }
    }
    expect(runs).toBe(1013);
  });
});

describe("misgroupedNumbers", () => {
  const found = (source: string) =>
    misgroupedNumbers(source).map(({ start, end }) => source.slice(start, end));

  it("finds each number stock refuses, as its lexer reads it", () => {
    expect(
      found(
        [
          '2026-01-02 * "x"',
          "  note: 1,2",
          "  ok: 1,234.56",
          "  also: 1,,234",
          "  amt: 12,34.5 USD",
          "  Expenses:Food  1234,567 USD {12,,345 USD}",
          "",
        ].join("\n"),
      ),
    ).toEqual(["1,2", "12,34.5", "1234,567", "12,,345"]);
  });

  it.each([
    '  memo: "paid 1,2 EUR"',
    "  ; 1,2",
    "* 1,2 heading",
    "  Assets:Cash:1,2  1 USD",
    "  Expenses:Food  1 USD1,2",
    "  ref: #t1,2",
    '2026-01-02 * "a\n1,2"',
    "  note: 1.2,3",
  ])("finds none where stock reads no such number: %j", (line) => {
    expect(found(`${line}\n`)).toEqual([]);
  });

  it("reads the number that starts after a currency's comma", () => {
    expect(found("  x: A5,1,2\n")).toEqual(["1,2"]);
  });
});

describe("withDoubleCommasRead", () => {
  it.each([
    ["  Expenses:Food  1,,234.50 USD", "  Expenses:Food  01,234.50 USD"],
    ["  note: 1,,234,567", "  note: 01,234,567"],
    ["  x: 0,,001 + 1,,000", "  x: 00,001 + 01,000"],
  ])("writes %j as the number stock reads: %j", (written, read) => {
    expect(withDoubleCommasRead(written)).toBe(read);
    expect(read).toHaveLength(written.length);
  });

  it.each([
    '  memo: "1,,234"',
    "  ; 1,,234",
    "  note: 12,,345",
    "  note: 1,234",
  ])("leaves %j as it is", (line) => {
    expect(withDoubleCommasRead(line)).toBe(line);
  });

  it("is what the engine is handed", () => {
    const main = `${OPENS}2026-01-02 * "a"\n  Expenses:Food  1,,234 USD\n  Assets:Cash\n`;
    expect(
      parseableFiles({ "main.bean": main }, "main.bean")["main.bean"],
    ).toContain("  Expenses:Food  01,234 USD");
    expect(check(main)).toEqual([]);
    expect(drops(main)).toEqual([]);
  });
});

describe("a number whose commas stock refuses", () => {
  /**
   * `line` in each kind of directive, after two opens, with the block of
   * lines it drops (0-based, `[start, end)`).
   */
  const holders: Array<[string, (line: string) => string, [number, number]]> = [
    [
      "a transaction",
      (line) =>
        `${OPENS}2026-01-02 * "qa"\n  ${line}\n  Expenses:Food  10 USD\n  Assets:Cash\n`,
      [2, 6],
    ],
    [
      "a posting",
      (line) =>
        `${OPENS}2026-01-02 * "qa"\n  Expenses:Food  10 USD\n    ${line}\n  Assets:Cash\n`,
      [2, 6],
    ],
    [
      "a balance",
      (line) => `${OPENS}2026-01-02 balance Assets:Cash 0 USD\n  ${line}\n`,
      [2, 4],
    ],
    [
      "an open",
      (line) => `${OPENS}2026-01-02 open Assets:Other\n  ${line}\n`,
      [2, 4],
    ],
    [
      "a close",
      (line) => `${OPENS}2026-01-02 close Assets:Cash\n  ${line}\n`,
      [2, 4],
    ],
    [
      "a pad",
      (line) => `${OPENS}2026-01-02 pad Assets:Cash Expenses:Food\n  ${line}\n`,
      [2, 4],
    ],
    [
      "a price",
      (line) => `${OPENS}2026-01-02 price QAB 1.00 USD\n  ${line}\n`,
      [2, 4],
    ],
    [
      "a custom",
      (line) => `${OPENS}2026-01-02 custom "a" "b"\n  ${line}\n`,
      [2, 4],
    ],
    [
      "a commodity",
      (line) => `${OPENS}2026-01-02 commodity QAZ\n  ${line}\n`,
      [2, 4],
    ],
  ];
  const numbers = [
    "1,2",
    "1,23",
    "12,34.5",
    "1,2345",
    "1234,567",
    "1,234,5",
    "0,1",
    "12,,345",
  ];
  const values = (number: string) => [
    number,
    `${number} USD`,
    `${number} + 1`,
    `1 + ${number}`,
    `(${number})`,
    `-${number}`,
    `${number} ; a comment`,
  ];
  const cases = holders.flatMap(([holder, text, range]) =>
    numbers.flatMap((number) =>
      values(number).map(
        (value) =>
          [
            holder,
            `note: ${value}`,
            number,
            text(`note: ${value}`),
            range,
          ] as const,
      ),
    ),
  );

  it.each(cases)(
    "is stock's lexer error at the number, and drops the directive: %s, %j",
    (_holder, line, number, text, range) => {
      const found = stockSyntaxErrors({ "main.bean": text }, "main.bean");
      const at = text.split("\n").findIndex((l) => l.includes(line));
      expect(
        found.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
      ).toEqual([invalid(at + 1, number)]);
      expect(found[0]?.column).toBe(text.split("\n")[at]!.indexOf(number) + 1);
      expect(found[0]?.hint).toMatch(
        /^Beancount reads a comma in a number only between groups of three digits/u,
      );
      expect(drops(text)).toEqual([["main.bean", [range]]]);
    },
  );

  it("reports the note's repro at stock's line and keeps the other entries", () => {
    const main = [
      OPENS,
      '2026-01-02 * "Lunch"',
      "  note: 1,2",
      "  Expenses:Food   10 USD",
      "  Assets:Cash",
      "",
      '2026-01-03 * "Dinner"',
      "  Expenses:Food   20 USD",
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(check(main)).toEqual([invalid(5, "1,2")]);
    expect(drops(main)).toEqual([["main.bean", [[3, 7]]]]);
  });

  it.each<[string, string, string]>([
    ["a cost", "  Expenses:Food  1 QAB {1,2 USD}", "1,2"],
    ["a total cost", "  Expenses:Food  1 QAB {{1,23 USD}}", "1,23"],
    ["a cost's date place", "  Expenses:Food  1 QAB {1 USD, 1,2}", "1,2"],
    [
      "a cost's per-unit",
      "  Expenses:Food  1 QAB {1234,567 # 1 USD}",
      "1234,567",
    ],
    ["a cost's total", "  Expenses:Food  1 QAB {1 # 12,34.5 USD}", "12,34.5"],
    ["a price", "  Expenses:Food  1 QAB @ 1,2 USD", "1,2"],
    ["a total price", "  Expenses:Food  1 QAB @@ 1,2 USD", "1,2"],
    ["an expression", "  Expenses:Food  1,2 * 2 USD", "1,2"],
  ])(
    "is reported in %s, which the engine reads clean",
    (_place, line, number) => {
      const main = `${OPENS}2026-01-02 * "qa"\n${line}\n  Assets:Cash\n`;
      expect(check(main)).toEqual([invalid(4, number)]);
      expect(drops(main)).toEqual([["main.bean", [[2, 5]]]]);
    },
  );

  it.each<[string, string, string]>([
    ["a tolerance", "2026-01-02 balance Assets:Cash 0 ~ 1,2 USD", "1,2"],
    ["a custom value", '2026-01-02 custom "budget" 1,2', "1,2"],
    [
      "a custom amount",
      '2026-01-02 custom "budget" Assets:Cash 1,23 USD',
      "1,23",
    ],
    ["an event's trailer", '2026-01-02 event "a" "b" 1,2', "1,2"],
    ["a note's trailer", '2026-01-02 note Assets:Cash "x" 1,2', "1,2"],
    [
      "a document's trailer",
      '2026-01-02 document Assets:Cash "x.pdf" 1,2',
      "1,2",
    ],
    ["a query's trailer", '2026-01-02 query "q" "SELECT 1" 1,2', "1,2"],
    ["an open's currencies", "2026-01-02 open Assets:Other USD,1,2", "1,2"],
  ])("is reported in %s, and the directive dropped", (_place, line, number) => {
    const main = `${OPENS}${line}\n`;
    expect(check(main)).toEqual([invalid(3, number)]);
    expect(drops(main)).toEqual([["main.bean", [[2, 3]]]]);
  });

  it("stands in for the engine's error on a posting it refuses itself", () => {
    const main = `${OPENS}2026-01-02 * "qa"\n  Expenses:Food  1,23 USD\n  Assets:Cash\n`;
    const errors = stockSyntaxErrors({ "main.bean": main }, "main.bean", [
      engineRefusal(4),
    ]);
    expect(
      errors.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
    ).toEqual([invalid(4, "1,23")]);
    expect([...linesRestated(errors)]).toEqual(["main.bean\u00004"]);
  });

  it.each([
    "note: 1,234.56",
    "note: 1,,234",
    'note: "1,2"',
    "note: 1.2",
    "note: 12 ; 1,2",
    "note: Assets:Cash:1",
  ])("leaves what stock reads alone: %j", (line) => {
    const main = holders[0]![1](line);
    expect(check(main)).toEqual([]);
    expect(drops(main)).toEqual([]);
  });

  it("leaves a column-0 line's number to that line's own words", () => {
    // The line drops the transaction above it (w31-routine/270), which its hint says.
    const [found] = stockSyntaxErrors(
      {
        "main.bean": `${OPENS}2026-01-02 * "qa"\n  Expenses:Food  1 USD\n  Assets:Cash\n1,00 coffee\n`,
      },
      "main.bean",
    );
    expect(found?.message).toBe("ValueError: Invalid number format: '1,00'");
    expect(found?.hint).not.toMatch(/^Beancount reads a comma/u);
  });

  it("is reported on an indented line under a statement", () => {
    expect(check('option "title" "x"\n  note: 1,2\n')).toEqual([
      invalid(2, "1,2"),
    ]);
  });

  // Stock's parser reports a syntax error before the lexer's error on the
  // line too; the engine's error there gave way to the lexer's and took it
  // along.
  it.each<[string, string, number, string]>([
    [
      "a posting",
      `${OPENS}2026-01-02 * "a"\n  Expenses:Food  1 USD\n  Assets:Cash  -728,737, USD {1,2 USD}\n`,
      5,
      "main.bean:5 P0012 syntax error, unexpected COMMA, expecting end of file or EOL or ATAT or AT: nothing may follow a posting's amount, cost and price",
    ],
    [
      "a balance",
      `${OPENS}2026-01-02 balance Assets:Cash 900, ~ 70,62 USD\n`,
      3,
      "main.bean:3 P0012 syntax error, unexpected COMMA: a balance is a number, an optional ~ and tolerance, then its currency (49.75 ~ 0.01 USD), nothing between them",
    ],
  ])(
    "reports the syntax error before it in %s",
    (_holder, main, line, syntax) => {
      const errors = stockSyntaxErrors({ "main.bean": main }, "main.bean", [
        engineRefusal(line),
      ]);
      expect(
        errors.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
      ).toEqual([syntax, invalid(line, line === 5 ? "1,2" : "70,62")]);
    },
  );

  it("stands in for the engine's error after a string over two lines", () => {
    const main = `${OPENS}2026-01-02 * "a" "x\ny" 1,2\n  Expenses:Food  1 USD\n  Assets:Cash\n`;
    const errors = stockSyntaxErrors({ "main.bean": main }, "main.bean", [
      engineRefusal(4),
    ]);
    expect(
      errors.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
    ).toEqual([invalid(4, "1,2")]);
    expect([...linesRestated(errors)]).toEqual(["main.bean\u00004"]);
  });

  it("stands in for the engine's error on a stray indented line stock's quiet parser reports no INDENT on", () => {
    const below = (blank: string) =>
      `${OPENS}2026-01-02 * "a"\n  note: 1,2\n  Expenses:Food  1 USD\n  Assets:Cash\n${blank}\n  3,4\n`;
    // One blank line after the dropped transaction: still quiet.
    const quiet = stockSyntaxErrors({ "main.bean": below("") }, "main.bean", [
      engineRefusal(8),
    ]);
    expect(
      quiet.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
    ).toEqual([invalid(4, "1,2"), invalid(8, "3,4")]);
    expect([...linesRestated(quiet)]).toEqual(["main.bean\u00008"]);
    // Two: stock reports the INDENT, which the engine's error stands for.
    const heard = stockSyntaxErrors({ "main.bean": below("\n") }, "main.bean", [
      engineRefusal(9),
    ]);
    expect(
      heard.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
    ).toEqual([invalid(4, "1,2"), invalid(9, "3,4")]);
    expect([...linesRestated(heard)]).toEqual([]);
  });
});
