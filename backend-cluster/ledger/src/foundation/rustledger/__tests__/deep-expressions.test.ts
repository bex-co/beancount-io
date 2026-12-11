import { deepExpressions, MAX_EXPRESSION_DEPTH } from "../deep-expressions";
import { parseableFiles, withoutDeepExpressions } from "../parseable-files";
import {
  numberExpressions,
  postingAmounts,
  postingStrayToken,
} from "../posting-syntax-errors";
import { stockSyntaxErrors } from "../stock-syntax-errors";
import { scaled } from "./growth";

/**
 * w31-routine/293: a number expression nested 100,000 deep (`((((…5 USD`,
 * `----…5 USD`) overflowed the stack of the scans that read a line as stock
 * does, which recursed once per `(` and sign, and of rustledger 0.24.0's
 * parser, so one such line failed every read of its ledger. The scans now
 * read it in a loop, and past MAX_EXPRESSION_DEPTH the expression is an
 * error at its first token, its directive handed to the engine blank.
 */
const DEEP = 100_000;
const opens = (n: number) => "(".repeat(n);
const closes = (n: number) => ")".repeat(n);
const signs = (n: number) => "-".repeat(n);

const OPENS = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Assets:Broker VTI",
  "2026-01-01 open Expenses:Food USD",
  "",
];
/** A ledger whose line 6 is `posting`, with another transaction after it. */
const ledger = (posting: string) =>
  [
    ...OPENS,
    '2026-03-01 * "Groceries"',
    `  ${posting}`,
    "  Expenses:Food",
    "",
    '2026-03-02 * "Lunch"',
    "  Assets:Cash  -1.00 USD",
    "  Expenses:Food",
    "",
  ].join("\n");

const scan = (source: string) =>
  stockSyntaxErrors({ "main.bean": source }, "main.bean").map(
    (error) => `${error.line}:${error.column} ${error.message}`,
  );
const TOO_DEEP = `Number expression nested more than ${MAX_EXPRESSION_DEPTH} levels deep`;

/**
 * `read` at DEEP, in time that grows with the depth: at most what `grown`
 * allows over the same read at a sixteenth of it. A reader that recursed
 * overflows the stack at DEEP; one that rescanned what it read grows with the
 * square of the depth.
 */
async function linear<T>(read: (deep: number) => T): Promise<Awaited<T>> {
  const { value, ms, limit } = await scaled(DEEP, read);
  expect(ms).toBeLessThan(limit);
  return value;
}

describe("a number expression nested 100,000 deep", () => {
  it("is read by the posting reader without a stack overflow", async () => {
    expect(
      await linear((deep) => [
        numberExpressions(`${opens(deep)}5${closes(deep)} USD`).map(
          ({ value }) => value.value.toString(),
        ),
        numberExpressions(`${signs(deep + 1)}5 USD`).map(({ value }) =>
          value.value.toString(),
        ),
        numberExpressions(`${signs(deep)}0 USD`).map(({ value }) =>
          value.value.toString(),
        ),
        numberExpressions(`${"-(".repeat(deep)}5${closes(deep)}`).map(
          ({ value }) => value.value.toString(),
        ),
      ]),
    ).toEqual([["5"], ["-5"], ["0"], ["5"]]);
  });

  it("reads a posting's units, cost and price in a loop", async () => {
    const [units, ...strays] = await linear((deep) => [
      postingAmounts(
        `  Assets:Cash  ${signs(deep + 1)}5 USD @ 1 EUR`,
      )?.units?.toString(),
      postingStrayToken(`  Assets:Cash  ${opens(deep)}5 USD`),
      postingStrayToken(`  Assets:Broker  3 {${opens(deep)}5 USD}`),
      postingStrayToken(`  Assets:Broker  3 VTI {${signs(deep)}5 USD} ,`),
      postingStrayToken(`  Assets:Cash  3 USD @ ${opens(deep)}5 EUR`),
    ]);
    expect(units).toBe("-5");
    expect(strays).toMatchObject([
      { unexpected: "CURRENCY", expecting: null },
      { unexpected: "CURRENCY", expecting: null },
      { unexpected: "COMMA" },
      { unexpected: "CURRENCY", expecting: null },
    ]);
  });

  it.each<[string, (deep: number) => string, number]>([
    ["units", (deep) => `Assets:Cash  ${opens(deep)}5 USD`, 16],
    [
      "closed units",
      (deep) => `Assets:Cash  ${opens(deep)}5${closes(deep)} USD`,
      16,
    ],
    ["signs", (deep) => `Assets:Cash  ${signs(deep)}5 USD`, 16],
    [
      "a cost after bare units",
      (deep) => `Assets:Broker  3 {${opens(deep)}5 USD}`,
      21,
    ],
    ["a cost", (deep) => `Assets:Broker  3 VTI {${signs(deep)}5 USD}`, 25],
    ["a price", (deep) => `Assets:Cash  3 USD @ ${opens(deep)}5 EUR`, 24],
    ["a metadata value", (deep) => `key: ${opens(deep)}5${closes(deep)}`, 8],
  ])(
    "in %s is one error at its first token, and its transaction is blank",
    async (_, posting, column) => {
      const errors = await linear((deep) => scan(ledger(posting(deep))));
      expect(errors).toContain(`6:${column} ${TOO_DEEP}`);
      const parseable = await linear(
        (deep) =>
          parseableFiles({ "main.bean": ledger(posting(deep)) }, "main.bean")[
            "main.bean"
          ],
      );
      expect(parseable).toBe(
        ledger(posting(DEEP))
          .split("\n")
          .map((line, at) => (at >= 4 && at < 7 ? "" : line))
          .join("\n"),
      );
    },
  );

  it("in a balance, a price, a custom value or a statement is an error at its line", async () => {
    const source = (deep: number) =>
      [
        ...OPENS,
        `2026-03-01 balance Assets:Cash ${signs(deep)}5 USD`,
        `2026-03-01 price VTI ${opens(deep)}5${closes(deep)} USD`,
        `2026-03-01 custom "budget" ${opens(deep)}5 USD`,
        `pushmeta key: ${signs(deep)}5`,
        `${opens(deep)}5`,
        "",
      ].join("\n");
    const errors = await linear((deep) => scan(source(deep)));
    expect(errors.filter((error) => error.endsWith(TOO_DEEP))).toEqual([
      `5:32 ${TOO_DEEP}`,
      `6:22 ${TOO_DEEP}`,
      `7:28 ${TOO_DEEP}`,
      `8:15 ${TOO_DEEP}`,
      `9:1 ${TOO_DEEP}`,
    ]);
    const blanked = await linear((deep) =>
      withoutDeepExpressions(source(deep)),
    );
    expect(blanked.split("\n")).toEqual([...OPENS, "", "", "", "", "", ""]);
  });
});

describe("deepExpressions", () => {
  const at = (text: string) =>
    deepExpressions(text).map(({ line, column }) => [line, column]);
  const LIMIT = MAX_EXPRESSION_DEPTH;

  it("counts each open ( and each sign before an operand", () => {
    expect(at(`x ${opens(LIMIT)}5${closes(LIMIT)}`)).toEqual([]);
    expect(at(`x ${opens(LIMIT + 1)}5${closes(LIMIT + 1)}`)).toEqual([[0, 2]]);
    expect(at(`x ${signs(LIMIT)}5`)).toEqual([]);
    expect(at(`x ${signs(LIMIT + 1)}5`)).toEqual([[0, 2]]);
    expect(at(`x ${"-(".repeat(LIMIT / 2)}5`)).toEqual([]);
    expect(at(`x ${"-(".repeat(LIMIT / 2)}-5`)).toEqual([[0, 2]]);
    expect(at(`x ${"(1 + ".repeat(LIMIT + 1)}5`)).toEqual([[0, 2]]);
    expect(at(`x 1 + ${"- ".repeat(LIMIT + 1)}5`)).toEqual([[0, 2]]);
  });

  it("closes a level at its operand, so a long flat expression is shallow", () => {
    expect(at(`x ${"((5)) + ".repeat(2 * LIMIT)}5`)).toEqual([]);
    expect(at(`x ${"-5 - ".repeat(2 * LIMIT)}5`)).toEqual([]);
    expect(at(`x ${"(".repeat(LIMIT)}5${")".repeat(LIMIT)} * (5)`)).toEqual([]);
  });

  it("starts the next expression at an operand, a comma or another token", () => {
    // A cost's two components, each its own expression.
    expect(at(`{${opens(LIMIT)}5, ${opens(LIMIT + 1)}5 USD}`)).toEqual([
      [0, LIMIT + 4],
    ]);
    // A custom directive's values, one after another.
    expect(at(`c ${opens(LIMIT)}5 ${opens(LIMIT)}5`)).toEqual([]);
    expect(at(`c ${opens(LIMIT + 1)}5 ${opens(LIMIT + 1)}5`)).toEqual([
      [0, 2],
      [0, LIMIT + 5],
    ]);
  });

  it("leaves strings, comments and lines Beancount skips alone", () => {
    const deep = opens(LIMIT + 1);
    expect(at(`2026-03-01 * "${deep}"`)).toEqual([]);
    expect(at(`2026-03-01 * "first\n${deep}"`)).toEqual([]);
    expect(at(`; ${deep}`)).toEqual([]);
    expect(at(`  Assets:Cash  5 USD ; ${deep}`)).toEqual([]);
    expect(at(`* ${deep}`)).toEqual([]);
    expect(at(`2026-03-01 * "x"\n  Assets:Cash  ${deep}5 USD`)).toEqual([
      [1, 15],
    ]);
  });
});

describe("withoutDeepExpressions", () => {
  it("blanks the directive with its indented lines, and keeps every line", () => {
    const source = ledger(`Assets:Cash  ${opens(DEEP)}5 USD`);
    expect(withoutDeepExpressions(source).split("\n")).toEqual([
      ...OPENS,
      "",
      "",
      "",
      "",
      '2026-03-02 * "Lunch"',
      "  Assets:Cash  -1.00 USD",
      "  Expenses:Food",
      "",
    ]);
  });

  it("hands over a ledger with none past the limit as it is", () => {
    const LIMIT = MAX_EXPRESSION_DEPTH;
    for (const units of [
      `${opens(LIMIT)}5${closes(LIMIT)}`,
      `${opens(LIMIT - 1)}-5${closes(LIMIT - 1)}`,
      `${signs(LIMIT)}5`,
    ]) {
      const source = ledger(`Assets:Cash  ${units} USD`);
      expect(withoutDeepExpressions(source)).toBe(source);
      expect(scan(source)).toEqual([]);
    }
    // The sign inside the 500th ( opens a 501st level.
    expect(
      scan(ledger(`Assets:Cash  ${opens(LIMIT)}-5${closes(LIMIT)} USD`)),
    ).toEqual([`6:16 ${TOO_DEEP}`]);
  });
});
