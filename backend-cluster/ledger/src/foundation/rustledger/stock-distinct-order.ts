import {
  applyEdits,
  type Edit,
  lower,
  type Own,
  selectItems,
  selectScopes,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * `SELECT DISTINCT` ordered by a key it does not select, read as stock reads
 * it (w6/055).
 *
 * Stock beanquery 0.2.0 sorts the rows, keeps the first of each set of equal
 * ones and then applies `LIMIT`, so `SELECT DISTINCT payee ORDER BY date DESC`
 * lists each payee once, at its latest date. rustledger 0.25.0 compares the
 * hidden sort key too over the default postings, and repeats a payee once per
 * date; over a table or a subquery it keeps each payee's first row and sorts
 * those, so a payee ranks by its oldest date.
 *
 * Each such SELECT, a subquery included, runs as
 * `SELECT DISTINCT * FROM (SELECT <items> … ORDER BY <keys>) LIMIT n`: the
 * engine sorts the subquery's rows, drops its hidden keys, and keeps the
 * first of each set of equal rows in the order they come. `*` passes the
 * columns and their names through. A SELECT whose every key is an ordinal,
 * an alias or the text of an item answers as stock already, since equal rows
 * hold equal keys, and stays as written. So does one with a `PIVOT BY`.
 *
 * The rewrite runs last, on the text the engine executes: the others read one
 * SELECT over postings, and a `DISTINCT` of numbers, amounts or positions is
 * a `GROUP BY` by then (`stock-group-keys.ts`). Remove once the engine sorts
 * before it keeps distinct rows; `verify:rustledger` checks the raw engine
 * and fails when it does.
 */
export function withStockDistinctOrder(query: string): string {
  if (!/\bdistinct\b/i.test(query) || !/\border\b/i.test(query)) return query;
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");
  return applyEdits(
    query,
    selectScopes(significant).flatMap(({ own }) => editsFor(own)),
  );
}

/** The edits that sort one SELECT's rows before it keeps the distinct ones. */
function editsFor(own: Own[]): Edit[] {
  const [select, modifier, first] = own;
  if (
    select === undefined ||
    modifier === undefined ||
    first === undefined ||
    lower(modifier.token) !== "distinct" ||
    first.clause !== "select" ||
    first.token.text === "," ||
    lower(first.token) === "as"
  ) {
    return [];
  }
  if (own.some(({ clause }) => clause === "pivot")) return [];
  const order = own.filter(
    ({ token, rel, clause }) =>
      clause === "order" && !(rel === 0 && token.text === ";"),
  );
  const last = order[order.length - 1];
  // `ORDER`, `BY` and at least one key.
  if (last === undefined || order.length < 3) return [];
  if (!readsUnselectedKey(own, order.slice(2))) return [];
  return [
    {
      start: select.token.start,
      end: modifier.token.end,
      text: "SELECT DISTINCT * FROM (SELECT",
    },
    { start: last.token.end, end: last.token.end, text: ")" },
  ];
}

/** Whether a key of `body` is no ordinal, alias or text of an item. */
function readsUnselectedKey(own: Own[], body: Own[]): boolean {
  const selected = new Set<string>();
  for (const { expr, alias } of selectItems(own)) {
    selected.add(textOf(expr));
    if (alias !== undefined) selected.add(alias);
  }
  let key: Own[] = [];
  const unselected = () => {
    const direction = lower(key[key.length - 1]?.token);
    const named =
      direction === "asc" || direction === "desc" ? key.slice(0, -1) : key;
    const text = textOf(named);
    return !/^\d*$/.test(text) && !selected.has(text);
  };
  for (const entry of body) {
    if (entry.rel === 0 && entry.token.text === ",") {
      if (unselected()) return true;
      key = [];
    } else {
      key.push(entry);
    }
  }
  return unselected();
}

/** An expression's tokens as one text, whatever its spacing and letter case. */
function textOf(expr: Own[]): string {
  return expr
    .map(({ token }) => (token.kind === "word" ? lower(token) : token.text))
    .join(" ");
}
