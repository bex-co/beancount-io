import { grown, SCALE } from "@/foundation/rustledger/__tests__/growth";
import { bqlComplexityRefusal } from "../bql-complexity";
import { normalizeBqlQueryForEngine } from "../ledger-shell-service";

/**
 * w31-routine/381: `normalizeBqlQueryForEngine` runs on the ledger service's request
 * thread, before the worker pool, so no other request moves while it reads a
 * query. Each stage reads a query in time that grows with its length alone.
 * Before, at the 262,144 bytes backend-v2 lets a query hold
 * (`MAX_BQL_QUERY_BYTES`), the integer-literal routing read `GROUP BY 1,1,…`
 * in about 13 s and a run of `group by` or `order by` in about 7 s, and the
 * alias unquoting read a list of `AS "a"` aliases in about 3 s. Every query
 * here passes `bqlComplexityRefusal`, which runs first.
 */
const CAP = 262_144;

/** A case's query, `size` characters long at most. */
type Sized = (size: number) => string;

/** `head`, then `unit` repeated, then `tail`. */
const filled =
  (head: string, unit: string, tail = ""): Sized =>
  (size) =>
    head +
    unit.repeat(Math.floor((size - head.length - tail.length) / unit.length)) +
    tail;

/**
 * `normalizeBqlQueryForEngine` of the case at the cap, timed against the case
 * at a sixteenth of it through `grown`. A wall-clock second did not hold:
 * `GROUP BY 1,1,…` took 1,017 ms at the cap on a shared CI runner, about three
 * times its reading on a laptop.
 */
async function atTheCap(sized: Sized) {
  const [smaller, query] = [sized(CAP / SCALE), sized(CAP)];
  return {
    query,
    ...(await grown(
      () => normalizeBqlQueryForEngine(smaller),
      () => normalizeBqlQueryForEngine(query),
    )),
  };
}

describe("normalizeBqlQueryForEngine at the size cap", () => {
  it.each([
    ["GROUP BY 1,1,…", filled("SELECT date GROUP BY ", "1,")],
    ["a run of group by", filled("SELECT x ", "group by ")],
    ["a run of order by", filled("SELECT x ", "order by ")],
    ["a run of pivot by", filled("SELECT x ", "pivot by ")],
    [
      "GROUP BY lists inside ORDER BY lists",
      filled("SELECT x ", "group by 1, order by 1, "),
    ],
    ["ordinal keys in quotes", filled("SELECT x ", "group by '1', ")],
    [
      "function keys before a dead-zone ordinal in GROUP BY",
      filled("SELECT x GROUP BY ", "lower(a), ", "9007199254740993"),
    ],
    [
      "limit and having keys before a dead-zone ordinal in GROUP BY",
      filled("SELECT x GROUP BY ", "limit, having, ", "9007199254740993"),
    ],
    [
      "non-clause limit and having lookaheads before a dead-zone ordinal in GROUP BY",
      filled(
        "SELECT x GROUP BY ",
        "a limit a, a having , ",
        "9007199254740993",
      ),
    ],
  ])("%s reads in linear time, unchanged", async (_, sized) => {
    const { query, value, ms, limit } = await atTheCap(sized);
    expect(query.length).toBeGreaterThan(CAP - 32);
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    expect(ms).toBeLessThan(limit);
    expect(value).toBe(query);
  });

  it('AS "a" aliases read in linear time, each unquoted', async () => {
    const { query, value, ms, limit } = await atTheCap(
      filled("SELECT ", 'x AS "a", ', "x"),
    );
    expect(query.length).toBeGreaterThan(CAP - 32);
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    expect(ms).toBeLessThan(limit);
    expect(value).toBe(query.replaceAll('"a"', "a"));
  });

  it.each([
    ["a list of columns", filled("SELECT ", '"date", ', "x")],
    [
      "keys beside a long alias of their name",
      (size: number) =>
        filled(
          `SELECT ${"x + ".repeat(size / 8)}x AS date ORDER BY `,
          '"date", ',
          "x",
        )(size),
    ],
    [
      "subqueries",
      (size: number) => {
        const depth = Math.floor(size / 32);
        return `${'SELECT "date" FROM ('.repeat(depth)}SELECT *${")".repeat(depth)}`;
      },
    ],
  ])("quoted columns in %s read in linear time", async (_, sized) => {
    const { ms, limit } = await atTheCap(sized);
    expect(ms).toBeLessThan(limit);
  });
});
