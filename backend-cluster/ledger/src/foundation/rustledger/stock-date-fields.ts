import { type ArgSpan, callSpans } from "./bql-call-args";

/**
 * The `date_part` fields and `date_trunc` units stock reads and the engine
 * refuses, answered as stock answers them (w31-routine/328).
 *
 * Stock beanquery 0.2.0's `date_part(field, x)` also reads `isodow` (and its
 * other name `isoweekday`), `isoyear`, `epoch`, `decade`, `century` and
 * `millennium`, and its `date_trunc(field, x)` also truncates to `decade`,
 * `century` and `millennium`. rustledger 0.24.0 refuses each of them
 * (`DATE_PART: unknown field 'ISODOW', expected YEAR, …`), on MCP, REST and
 * GraphQL. The engine has the parts, so each call whose field is one of those
 * string literals, spelt in lower case as stock matches it, runs as the same
 * value built from them:
 *
 * | stock                     | runs as                                                |
 * | ------------------------- | ------------------------------------------------------ |
 * | `date_part('isodow', x)`  | `int(date_part('dow', x) + 1)` (Monday 1 … Sunday 7)    |
 * | `date_part('isoyear', x)` | `year(date_add(x, 3 - date_part('dow', x)))`: the year of the ISO week's Thursday |
 * | `date_part('epoch', x)`   | `int(date_diff(x, 1970-01-01) * 86400)`                 |
 * | `date_part('decade', x)`  | `int(year(x) / 10)`                                     |
 * | `date_part('century', x)` | `int((year(x) - 1) / 100 + 1)`                          |
 * | `date_part('millennium', x)` | `int((year(x) - 1) / 1000 + 1)`                      |
 * | `date_trunc('decade', x)` | `date(year(x) - year(x) % 10, 1, 1)`                    |
 * | `date_trunc('century', x)` | `date(year(x) - (year(x) - 1) % 100, 1, 1)`            |
 * | `date_trunc('millennium', x)` | `date(year(x) - (year(x) - 1) % 1000, 1, 1)`       |
 *
 * `int()` truncates, which is stock's `//` for the positive years a ledger
 * holds, and gives the `int` type stock gives. A NULL date reads NULL for the
 * three `year()` parts, as in stock; the others meet the engine's own refusal
 * of a NULL date, as `date_part('year', x)` and `date_trunc('year', x)` do.
 * Any other field, including an upper-case one (stock answers NULL, the engine
 * reads it as its own field or refuses it), is left as written.
 *
 * A call inside another call's date is rewritten first, so no rewrite reads
 * another's text. The rewrite covers every clause, table and subquery, and the
 * engine's query path keeps the column names of the query as written. The BQL
 * oracle pins the answers against stock (`scripts/bql-oracle/`,
 * `source: w31-routine/328`). Remove a row once the engine reads that field itself:
 * `verify:rustledger` checks the raw engine and fails when it does.
 */
const PARTS: ReadonlyMap<string, (x: string) => string> = new Map([
  ["isodow", isoDayOfWeek],
  ["isoweekday", isoDayOfWeek],
  ["isoyear", (x) => `year(date_add(${x}, 3 - date_part('dow', ${x})))`],
  ["epoch", (x) => `int(date_diff(${x}, 1970-01-01) * 86400)`],
  ["decade", (x) => `int(year(${x}) / 10)`],
  ["century", (x) => `int((year(${x}) - 1) / 100 + 1)`],
  ["millennium", (x) => `int((year(${x}) - 1) / 1000 + 1)`],
]);

const TRUNCATIONS: ReadonlyMap<string, (x: string) => string> = new Map([
  ["decade", (x) => `date(year(${x}) - year(${x}) % 10, 1, 1)`],
  ["century", (x) => `date(year(${x}) - (year(${x}) - 1) % 100, 1, 1)`],
  ["millennium", (x) => `date(year(${x}) - (year(${x}) - 1) % 1000, 1, 1)`],
]);

function isoDayOfWeek(x: string): string {
  return `int(date_part('dow', ${x}) + 1)`;
}

const FUNCTIONS: readonly [
  string,
  ReadonlyMap<string, (x: string) => string>,
][] = [
  ["date_part", PARTS],
  ["date_trunc", TRUNCATIONS],
];

/** One string literal, with the whitespace around it. */
const STRING_LITERAL = /^\s*(?:'([^']*)'|"([^"]*)")\s*$/u;

type Rewrite = { start: number; end: number; text: string };

/** `query` with every stock-only `date_part` and `date_trunc` field answered. */
export function withStockDateFields(query: string): string {
  let out = query;
  // The last call to start is the innermost of any nest, so its date holds
  // no call this still rewrites.
  for (let next = lastRewrite(out); next; next = lastRewrite(out)) {
    out = out.slice(0, next.start) + next.text + out.slice(next.end);
  }
  return out;
}

function lastRewrite(query: string): Rewrite | undefined {
  let last: Rewrite | undefined;
  for (const [name, fields] of FUNCTIONS) {
    for (const { start, args } of callSpans(query, name)) {
      if (args.length !== 2 || (last !== undefined && start < last.start)) {
        continue;
      }
      const [field, date] = args as [ArgSpan, ArgSpan];
      const literal = STRING_LITERAL.exec(query.slice(field.start, field.end));
      const build = fields.get(literal?.[1] ?? literal?.[2] ?? "");
      if (build === undefined) continue;
      last = {
        start,
        end: date.end + 1,
        text: build(query.slice(date.start, date.end).trim()),
      };
    }
  }
  return last;
}
