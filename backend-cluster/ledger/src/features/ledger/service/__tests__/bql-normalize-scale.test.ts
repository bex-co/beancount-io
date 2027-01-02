import {
  atTheCap,
  CAP,
  filled,
  LONG_QUERIES,
  namesOverNestedStars,
  numbered,
  type Sized,
} from "@/foundation/rustledger/__tests__/long-queries";
import { planDiscrepancy } from "../bql-balances-discrepancy";
import { bqlComplexityRefusal } from "../bql-complexity";
import { unquoteBqlColumns } from "../bql-column-quotes";
import { normalizeBqlQueryForEngine } from "../ledger-shell-service";

/**
 * w31-routine/381: `normalizeBqlQueryForEngine` runs on the ledger service's request
 * thread, before the worker pool, so no other request moves while it reads a
 * query. Each stage reads a query in time that grows with its length alone.
 * Before, at the 262,144 bytes backend-v2 lets a query hold
 * (`MAX_BQL_QUERY_BYTES`), the integer-literal routing read `GROUP BY 1,1,…`
 * in about 13 s and a run of `group by` or `order by` in about 7 s, and the
 * alias unquoting read a list of `AS "a"` aliases in about 3 s.
 */
const normalized = (sized: Sized) =>
  atTheCap(sized, normalizeBqlQueryForEngine);

describe("normalizeBqlQueryForEngine at the size cap", () => {
  it.each(LONG_QUERIES)("%s are read in linear time", async (_, sized) => {
    const { query, ms, limit } = await normalized(sized);
    expect(query.length).toBeGreaterThan(CAP - 512);
    expect(ms).toBeLessThan(limit);
  });

  // Among the other stages' time, this one's over 64 levels hardly shows.
  it("looks quoted names up once, not once for each nested SELECT *", async () => {
    const { query, ms, limit } = await atTheCap(
      namesOverNestedStars,
      unquoteBqlColumns,
    );
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    expect(ms).toBeLessThan(limit);
  });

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
    const { query, value, ms, limit } = await normalized(sized);
    expect(query.length).toBeGreaterThan(CAP - 32);
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    expect(ms).toBeLessThan(limit);
    expect(value).toBe(query);
  });

  it('AS "a" aliases read in linear time, each unquoted', async () => {
    const { query, value, ms, limit } = await normalized(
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
    const { ms, limit } = await normalized(sized);
    expect(ms).toBeLessThan(limit);
  });
});

describe("planDiscrepancy at the size cap", () => {
  it("reads many * beside many aliases of discrepancy in linear time", async () => {
    const { query, value, ms, limit } = await atTheCap(
      (size) =>
        `SELECT x FROM (SELECT ${numbered((index) => `d AS a${index}, `, (size * 15) / 16)}${"*, ".repeat(size / 140)}x FROM (SELECT discrepancy AS d FROM balances))`,
      planDiscrepancy,
    );
    expect(query.length).toBeGreaterThan(CAP * 0.9);
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    expect(ms).toBeLessThan(limit);
    expect(value).toEqual({ kind: "none" });
  });
});
