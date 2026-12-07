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
const BUDGET_MS = 1000;

/** `head`, then `unit` repeated, then `tail`, `CAP` characters at most. */
const filled = (head: string, unit: string, tail = "") =>
  head +
  unit.repeat(Math.floor((CAP - head.length - tail.length) / unit.length)) +
  tail;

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
  ])("%s reads within a second, unchanged", (_, query) => {
    expect(query.length).toBeGreaterThan(CAP - 32);
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    const started = performance.now();
    const normalized = normalizeBqlQueryForEngine(query);
    expect(performance.now() - started).toBeLessThan(BUDGET_MS);
    expect(normalized).toBe(query);
  });

  it('AS "a" aliases read within a second, each unquoted', () => {
    const query = filled("SELECT ", 'x AS "a", ', "x");
    expect(query.length).toBeGreaterThan(CAP - 32);
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    const started = performance.now();
    const normalized = normalizeBqlQueryForEngine(query);
    expect(performance.now() - started).toBeLessThan(BUDGET_MS);
    expect(normalized).toBe(query.replaceAll('"a"', "a"));
  });
});
