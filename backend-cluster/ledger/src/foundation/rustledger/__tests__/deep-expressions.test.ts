import { deepExpressions, MAX_EXPRESSION_DEPTH } from "../deep-expressions";
import {
  numberExpressions,
  postingAmounts,
  postingStrayToken,
} from "../posting-syntax-errors";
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
