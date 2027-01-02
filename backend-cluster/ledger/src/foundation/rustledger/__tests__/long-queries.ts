import { grown, SCALE } from "./growth";

/** A case's query, `size` characters long at most. */
export type Sized = (size: number) => string;

/** The bytes backend-v2 lets a query hold (`MAX_BQL_QUERY_BYTES`). */
export const CAP = 262_144;

/**
 * `run` of the case at the cap, timed against the case at a sixteenth of it
 * through `grown`. Time that grows with the length alone grows 9 to 23 times
 * here; the readings w31-routine/379 and w31-routine/381 replaced grew 116 to
 * 570 times. The cases took 40 to 350 ms at the cap on a laptop and three
 * times that on a shared CI runner, where the slowest missed the 1 s budget
 * it met on the laptop.
 */
export async function atTheCap<T>(sized: Sized, run: (query: string) => T) {
  const [smaller, query] = [sized(CAP / SCALE), sized(CAP)];
  return {
    query,
    ...(await grown(
      () => run(smaller),
      () => run(query),
    )),
  };
}

/** `head`, then `unit` repeated, then `tail`. */
export const filled =
  (head: string, unit: string, tail = ""): Sized =>
  (size) =>
    head +
    unit.repeat(Math.floor((size - head.length - tail.length) / unit.length)) +
    tail;

/** `open` nested as deep as fits around `core`, each closed by `close`. */
export const nested =
  (head: string, open: string, core: string, close: string): Sized =>
  (size) => {
    const depth = Math.floor(
      (size - head.length - core.length) / (open.length + close.length),
    );
    return head + open.repeat(depth) + core + close.repeat(depth);
  };

/** `item(0)`, `item(1)`, … up to `size` characters. */
export const numbered = (item: (index: number) => string, size: number) => {
  let text = "";
  for (let index = 0; text.length < size; index += 1) text += item(index);
  return text;
};

/**
 * BETWEENs at the cap: as many as the limit on operators admits. Each shape
 * has more of them as it grows, so that reading back through the query for
 * each one grows with the square of its length.
 */
const betweens = (size: number) => Math.floor(size / 132);

/** `"ca", "cb", …`: quoted names, no two the same. */
const quotedNames = (size: number) =>
  numbered((index) => {
    const letters = index
      .toString(26)
      .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 26)));
    return `"c${letters}", `;
  }, size);

/** `count` SELECTs inside one another, each but the innermost a `select`. */
export const nestedSelects = (count: number, select = "SELECT *") =>
  `${`${select} FROM (`.repeat(count - 1)}SELECT date${")".repeat(count - 1)}`;

/** Quoted names read from `depth` SELECTs inside one another. */
const namesOver = (size: number, depth: number, select?: string) => {
  const inner = nestedSelects(depth - 1, select);
  return `SELECT ${quotedNames(size - inner.length - 32)}date FROM (${inner})`;
};

/** As many SELECTs inside one another as a query at the cap may nest. */
export const namesOverNestedStars: Sized = (size) =>
  namesOver(size, size / 4096);

/**
 * Shapes a stage once read in time that grew with the square of their length.
 * The scale tests give each to every step of `normalizeBqlQueryForEngine` and
 * to every guard of the worker's query path, so a step added to either is
 * measured over all of them.
 */
export const LONG_QUERIES: [string, Sized][] = [
  [
    "BETWEENs that each close a parenthesis before a long operand",
    (size) => {
      const count = betweens(size);
      return `SELECT ${"(".repeat(count)}${"a".repeat(size - count * 18 - 8)}${")between 1 and 1,".repeat(count)}a`;
    },
  ],
  [
    "BETWEENs that each close a parenthesis no one opened",
    (size) => {
      const count = betweens(size);
      return `SELECT ${"a".repeat(size - count * 17 - 8)}${")between 1 and 1,".repeat(count)}a`;
    },
  ],
  [
    "BETWEENs that each close many parentheses",
    (size) => {
      const count = betweens(size);
      const each = Math.floor((size - count * 16 - 9) / count / 2);
      return `SELECT ${"(".repeat(each * count)}a${`${")".repeat(each)}between 1 and 1,`.repeat(count)}a`;
    },
  ],
  ["quoted names over 64 nested SELECT *", namesOverNestedStars],
  [
    "quoted names over nested SELECT * that each name a column",
    (size) => namesOver(size, size / 4096, "SELECT *, 1 AS a"),
  ],
  [
    "quoted names over 1,900 nested SELECT *",
    (size) => namesOver(size, Math.floor(size / 137)),
  ],
  [
    "quoted names over a * after many items",
    (size) =>
      `SELECT ${quotedNames(size / 2)}date FROM (SELECT ${"x, ".repeat(size / 6 - 24)}* FROM #entries)`,
  ],
  ["many meta items", filled("SELECT ", "meta,", "date")],
  ["many quoted filename items", filled("SELECT ", '"filename",', "date")],
  ["nested SELECT meta", nested("", "SELECT meta FROM (", "SELECT meta", ")")],
  [
    "many meta items far into a subquery",
    (size) =>
      `SELECT date FROM (${" ".repeat(size / 2)}SELECT ${"meta,".repeat(size / 10 - 8)}date)`,
  ],
];
