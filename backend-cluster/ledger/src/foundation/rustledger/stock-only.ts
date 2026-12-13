import { type ArgSpan, type CallSpan, callSpans } from "./bql-call-args";

/**
 * BQL `only(currency, inventory)` read as stock reads it (w31-routine/254).
 *
 * Stock beanquery 0.2.0 runs `only()` as `inventory.get_currency_units(c)`:
 * the sum of the inventory's units in `c`, as an amount, which is `0 c` when
 * the inventory holds none of `c` (an account that never used it, or one
 * whose balance in it nets to zero). Only a NULL argument reads NULL.
 * rustledger 0.24.0 reads NULL whenever that sum is zero (w6/033 tracks the
 * engine fix). So a paid-off card read a blank `only('USD', …)`, not `0 USD`,
 * `number(only(…))` read NULL, not `0`, `HAVING number(only(…)) = 0` matched
 * no account, and `ORDER BY only(…)` put the settled accounts first.
 *
 * The engine has no `CASE` and no amount constructor, but `convert()` builds
 * an amount from an inventory, and of an empty one it reads `0 c`.
 * `filter_currency(x, c)` keeps the positions whose units are in `c`, so
 * `convert(filter_currency(x, c), c)` sums exactly the units stock sums, with
 * no price to look up, and keeps their places: two lots of `1.50` and `-1.50`
 * read `0.00`, as in stock. So:
 *
 * - `only('USD', x)` runs as
 *   `coalesce(only('USD', x), convert(filter_currency(x, 'USD'), 'USD'))`.
 * - `only(c, x)` with any other currency argument runs the fallback inside
 *   `only(c, …)`, which reads NULL when `c` does, as stock: `convert()`
 *   refuses a NULL currency, so it reads `coalesce(c, '')` there instead.
 *
 * The engine's own answer stands wherever it reads one; the fallback fills
 * the zero. An inventory argument that reads NULL reads a zero amount too,
 * not NULL, because the engine's `convert()` reads NULL as an empty
 * inventory. Stock reads NULL there, but its inventories are NULL only when
 * a query makes them so (`filter_currency(x, NULL)`). The engine's `sum()`
 * over no rows reads NULL too, where stock returns no row at all: on the
 * default postings scope that reads `0 <currency>`, while over an explicit
 * `FROM` table (`FROM postings`, `FROM #postings`, `FROM #balances`, or a
 * subquery) rustledger 0.24.0 fails `convert()`'s literal currency on an
 * empty ungrouped result (issue #902), so `queryAsStock` retries without
 * `withStockOnly` and that cell stays NULL (README, "BQL `only()`").
 *
 * Every call is rewritten, in every clause, table and subquery, because the
 * reading does not depend on the rows. The arguments are repeated, so a call
 * with another `only()` inside it stays as written and only the inner one is
 * rewritten: the query grows by a fixed multiple, however deep the nesting.
 * A call without exactly two arguments, which the engine refuses, stays too.
 * The engine's query path runs this last, after the guards and the other
 * stock rewrites. When the rewritten query fails (`only()` of one posting's
 * amount or position, which stock refuses and `filter_currency()` does not
 * take, or an empty explicit-table aggregate hitting issue #902), the query
 * retries without `withStockOnly` first — preserving every other stock
 * rewrite, `finish()`, and the column names of the query as written
 * (w31-routine/507). The BQL oracle pins the answers against stock
 * (`scripts/bql-oracle/`, `source: w31-routine/254`). Remove this once the
 * engine reads a zero sum as stock does: `verify:rustledger` checks the raw
 * engine and fails when it does.
 */

/** One string literal, with the whitespace around it. */
const STRING_LITERAL = /^\s*(?:'[^']*'|"[^"]*")\s*$/u;

type Edit = { at: number; text: string };

/** `query` with every `only()` call reading a zero sum as stock does. */
export function withStockOnly(query: string): string {
  const calls = callSpans(query, "only");
  const edits: Edit[] = [];
  for (const call of calls) {
    if (call.args.length !== 2) continue;
    const end = callEnd(call);
    if (calls.some((other) => other.start > call.start && other.start < end)) {
      continue;
    }
    const [currency, inventory] = call.args.map((arg) =>
      query.slice(arg.start, arg.end).trim(),
    ) as [string, string];
    edits.push(
      { at: call.start, text: "coalesce(" },
      { at: end, text: `, ${zeroOf(currency, inventory)})` },
    );
  }
  if (edits.length === 0) return query;
  edits.sort((a, b) => a.at - b.at);
  let out = "";
  let cursor = 0;
  for (const edit of edits) {
    out += query.slice(cursor, edit.at) + edit.text;
    cursor = edit.at;
  }
  return out + query.slice(cursor);
}

/** Stock's amount for `only(currency, inventory)` where the engine reads NULL. */
function zeroOf(currency: string, inventory: string): string {
  if (STRING_LITERAL.test(currency)) {
    return `convert(filter_currency(${inventory}, ${currency}), ${currency})`;
  }
  const known = `coalesce(${currency}, '')`;
  return `only(${currency}, convert(filter_currency(${inventory}, ${known}), ${known}))`;
}

/** The offset just past the call's closing parenthesis. */
function callEnd(call: CallSpan): number {
  return (call.args[call.args.length - 1] as ArgSpan).end + 1;
}
