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

/**
 * Each case is timed at a sixteenth of the cap and at the cap, and the cap may
 * take at most `MAX_GROWTH` times as long, plus `SLACK_MS`. Time that grows
 * with the length alone grows about 16 times; time that grows with its
 * square, 256 times. A ratio to the same shape's own smaller run reads the
 * same on any machine, where a wall-clock second did not: `GROUP BY 1,1,…`
 * took 1,017 ms at the cap on a shared CI runner, about three times its
 * reading on a laptop. `SLACK_MS` lets a reading of a few
 * milliseconds pass whatever a timer tick or a collection does to its ratio;
 * a quadratic one that takes longer fails.
 */
const SCALE = 16;
const MAX_GROWTH = 64;
const SLACK_MS = 50;

/** A case's query, `size` characters long at most. */
type Sized = (size: number) => string;

/** `head`, then `unit` repeated, then `tail`. */
const filled =
  (head: string, unit: string, tail = ""): Sized =>
  (size) =>
    head +
    unit.repeat(Math.floor((size - head.length - tail.length) / unit.length)) +
    tail;

function timed<T>(run: () => T): { value: T; ms: number } {
  const started = performance.now();
  const value = run();
  return { value, ms: performance.now() - started };
}

/**
 * `normalizeBqlQueryForEngine` of the case at the cap, timed, with the most it
 * may take: `MAX_GROWTH` times what the case took at a sixteenth of the cap
 * just before, plus `SLACK_MS`. A first run at a sixteenth warms the code up.
 * A cap run over its limit is measured once more, both sizes again, so a busy
 * moment on a shared machine fails no linear reading, and a quadratic one
 * fails twice.
 */
function atTheCap(sized: Sized) {
  const [smaller, query] = [sized(CAP / SCALE), sized(CAP)];
  timed(() => normalizeBqlQueryForEngine(smaller));
  for (let attempt = 1; ; attempt += 1) {
    const limit =
      MAX_GROWTH * timed(() => normalizeBqlQueryForEngine(smaller)).ms +
      SLACK_MS;
    const { value, ms } = timed(() => normalizeBqlQueryForEngine(query));
    if (ms < limit || attempt === 2) return { query, value, ms, limit };
  }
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
  ])("%s reads in linear time, unchanged", (_, sized) => {
    const { query, value, ms, limit } = atTheCap(sized);
    expect(query.length).toBeGreaterThan(CAP - 32);
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    expect(ms).toBeLessThan(limit);
    expect(value).toBe(query);
  });

  it('AS "a" aliases read in linear time, each unquoted', () => {
    const { query, value, ms, limit } = atTheCap(
      filled("SELECT ", 'x AS "a", ', "x"),
    );
    expect(query.length).toBeGreaterThan(CAP - 32);
    expect(bqlComplexityRefusal(query)).toBeUndefined();
    expect(ms).toBeLessThan(limit);
    expect(value).toBe(query.replaceAll('"a"', "a"));
  });
});
