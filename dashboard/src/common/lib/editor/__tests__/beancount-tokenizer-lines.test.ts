import { describe, expect, it } from "vitest";
// Monaco's own Monarch compiler and lexer, the code that runs the grammar in
// the editor: the tokenizer state carries from one line to the next here as
// it does there. (Only the bare `monaco-editor` import is mocked in tests.)
import { compile } from "monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js";
import { MonarchTokenizer } from "monaco-editor/esm/vs/editor/standalone/common/monarch/monarchLexer.js";
import { beancountTokenProvider } from "../monaco-beancount-language-vscode";

type Token = [text: string, kind: string];

/**
 * Each line's tokens as `[text, kind]`, whitespace outside strings left out.
 * `kind` drops the `.beancount` postfix, so it names the theme rule that
 * colours the text: `string`, `string.escape`, `comment`, `constant`, …
 */
function tokenizeLines(text: string): Token[][] {
  const tokenizer = new MonarchTokenizer(
    {},
    {},
    "beancount",
    compile("beancount", beancountTokenProvider),
    {
      getValue: () => 20_000,
      onDidChangeConfiguration: () => ({ dispose() {} }),
    },
  );
  let state = tokenizer.getInitialState();
  return text.split("\n").map((line) => {
    const result = tokenizer.tokenize(line, true, state);
    state = result.endState;
    const tokens: Array<{ offset: number; type: string }> = result.tokens;
    return tokens
      .map(
        ({ offset, type }, i): Token => [
          line.slice(offset, tokens[i + 1]?.offset ?? line.length),
          type.replace(/(\.beancount)+$/, ""),
        ],
      )
      .filter(([, kind]) => kind !== "white");
  });
}

const OPEN_CASH: Token[] = [
  ["2026-01-01", "constant"],
  ["open", "keyword"],
  ["Assets:Cash", "variable"],
  ["EUR", "symbol"],
];

describe("beancount tokenizer across lines", () => {
  it("colours a note and a query that span lines as strings from quote to quote", () => {
    const lines = tokenizeLines(
      [
        '2026-02-01 note Assets:Cash "Statement checked.',
        "Asked the bank about 12.50 EUR on Assets:Cash",
        '* not a heading here: a \\"quoted\\" word',
        "",
        'and closed the case."',
        '2026-02-02 query "cash" "SELECT account, sum(position)',
        "WHERE account ~ 'Cash'",
        'GROUP BY account"',
        '2026-02-03 note Assets:Cash "one line control"',
      ].join("\n"),
    );

    expect(lines).toEqual([
      [
        ["2026-02-01", "constant"],
        ["note", "keyword"],
        ["Assets:Cash", "variable"],
        ['"Statement checked.', "string"],
      ],
      [["Asked the bank about 12.50 EUR on Assets:Cash", "string"]],
      [
        ["* not a heading here: a ", "string"],
        ['\\"', "string.escape"],
        ["quoted", "string"],
        ['\\"', "string.escape"],
        [" word", "string"],
      ],
      [],
      [['and closed the case."', "string"]],
      [
        ["2026-02-02", "constant"],
        ["query", "keyword"],
        ['"cash"', "string"],
        ['"SELECT account, sum(position)', "string"],
      ],
      [["WHERE account ~ 'Cash'", "string"]],
      [['GROUP BY account"', "string"]],
      [
        ["2026-02-03", "constant"],
        ["note", "keyword"],
        ["Assets:Cash", "variable"],
        ['"one line control"', "string"],
      ],
    ]);
  });

  it.each(["*", ":", "#", "!", "&", "?", "%"])(
    "reads a line starting with %s as a comment, so an odd quote on it opens no string",
    (start) => {
      const heading = `${start} Heading with an odd " quote`;
      expect(
        tokenizeLines(`${heading}\n2026-01-01 open Assets:Cash EUR`),
      ).toEqual([[[heading, "comment"]], OPEN_CASH]);
    },
  );

  it("opens no string at an odd quote in a ; comment", () => {
    expect(
      tokenizeLines('; an odd " quote\n2026-01-01 open Assets:Cash EUR'),
    ).toEqual([[['; an odd " quote', "comment"]], OPEN_CASH]);
  });

  it("colours dates in metadata and cost while preserving strings and accounts", () => {
    const [metadata, cost, note, account] = tokenizeLines(
      [
        "  date-paid: 2026-01-03",
        "  Assets:Stock  2 ABC {10.00 USD, 2026-01-01}",
        '2026-01-03 note Assets:Cash "reported on 2026-01-04"',
        "2026-01-01 open Assets:CD-2026-01-02 USD",
      ].join("\n"),
    );
    expect(metadata).toContainEqual(["2026-01-03", "constant"]);
    expect(cost).toContainEqual(["2026-01-01", "constant"]);
    expect(note).toContainEqual(['"reported on 2026-01-04"', "string"]);
    expect(account).toContainEqual(["Assets:CD-2026-01-02", "variable"]);
  });

  it("colours both tag directives as keywords", () => {
    expect(tokenizeLines("pushtag #trip\npoptag #trip")).toEqual([
      [
        ["pushtag", "keyword"],
        ["#trip", "symbol"],
      ],
      [
        ["poptag", "keyword"],
        ["#trip", "symbol"],
      ],
    ]);
  });

  it.each([
    "Assets:Café:Bank-2",
    "Assets:Épargne:2Café",
    "Assets:Υπόλοιπο:١2",
    // The ledger reads each of these too (w23-routine/578).
    "Expenses:Travel:हिंदी-यात्रा",
    "Expenses:Travel:เที่ยวไทย",
    "Expenses:Travel:خانه\u200cها",
    "Expenses:Food:Ca\u0300-phe\u0302",
    "Expenses:Food:Col·legi",
    "Expenses:Food:커피전문점",
    "Expenses:Travel:נסיעות",
    "Assets:Cash:银行-2016-01-02",
    "Assets:银行",
  ])("colours %s as a whole account token", (account) => {
    const [line] = tokenizeLines(`2026-01-01 open ${account} EUR`);
    expect(line).toEqual([
      ["2026-01-01", "constant"],
      ["open", "keyword"],
      [account, "variable"],
      ["EUR", "symbol"],
    ]);
  });

  it.each(["{", "@", ";", '"'])("ends an account token before %s", (after) => {
    const [line] = tokenizeLines(`  Assets:Café${after}`);
    expect(line[0]).toEqual(["Assets:Café", "variable"]);
  });

  it("does not end an account token inside an invalid component", () => {
    const lines = tokenizeLines(
      [
        "2026-01-01 open Assets:épargne EUR",
        "2026-01-01 open Assets:🍕 EUR",
        "2026-01-01 open Assets:Cash:cash EUR",
        "2026-01-01 open Assets:Cash:हिंदी_2 EUR",
        "2026-01-01 open Assets:Épargne_2 EUR",
        "2026-01-01 open Assets:R&D EUR",
      ].join("\n"),
    );
    expect(lines.flat().some(([, kind]) => kind === "variable")).toBe(false);
  });

  it("colours tags and links with slashes and periods as whole tokens", () => {
    const [line] = tokenizeLines(
      '2026-01-02 * "Payee" "Narration" #trip/2026 #v1.2 ^inv-2026/01 #EUR/2026-01-03 ^price/ECB.1',
    );
    expect(line.filter(([, kind]) => kind === "symbol")).toEqual([
      ["#trip/2026", "symbol"],
      ["#v1.2", "symbol"],
      ["^inv-2026/01", "symbol"],
      ["#EUR/2026-01-03", "symbol"],
      ["^price/ECB.1", "symbol"],
    ]);
  });

  it("reads a line starting with a tag, as Beancount does, so a quote on it opens a string", () => {
    const [tagLine, next] = tokenizeLines(
      '#NOTE bought a 27" monitor\n2026-01-01 open Assets:Cash EUR',
    );

    expect(tagLine[0]).toEqual(["#NOTE", "symbol"]);
    expect(tagLine.at(-1)).toEqual(['" monitor', "string"]);
    expect(next).toEqual([["2026-01-01 open Assets:Cash EUR", "string"]]);
  });
});
