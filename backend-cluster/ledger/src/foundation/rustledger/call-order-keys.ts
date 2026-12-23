import type { QueryResult } from "@rustledger/wasm";
import {
  applyEdits,
  type Edit,
  isWildcardItem,
  lower,
  type Own,
  type Query,
  selectItems,
  selectScopes,
  subqueryOutputs,
  textOf,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * An `ORDER BY` call beside a selected column of the same name sorts by the
 * call, as in stock.
 *
 * The engine reads a bare call key as the output column its function is named
 * after. So `SELECT currency, number ORDER BY currency(weight)` sorts by the
 * selected `currency`, `SELECT account AS length … ORDER BY length(account)`
 * by the account, and with a `LIMIT` the answer holds other rows than stock's.
 *
 * In each SELECT, such a key becomes
 *
 * - the ordinal of the item that spells the same call, when there is one;
 * - a hidden trailing SELECT column, named by its ordinal and stripped by
 *   `finish`, when it is a `GROUP BY` key the outermost SELECT does not
 *   select (the engine refuses that key in parentheses);
 * - the call in parentheses, which the engine evaluates, when the SELECT has
 *   no `GROUP BY` or the key reads an aggregate.
 *
 * Any other key of a grouped SELECT is one stock refuses, and stays as
 * written. The sort keys the service writes itself are parenthesized in
 * `stock-group-keys.ts` (w6/056). Remove this once the engine evaluates a bare
 * call key; `verify:rustledger` checks the raw engine and fails when it does.
 */
export function withCallOrderKeys(query: string): {
  query: string;
  finish: (result: QueryResult) => QueryResult;
} {
  const unchanged = { query, finish: (result: QueryResult) => result };
  if (!/\border\b/i.test(query)) return unchanged;
  const significant = tokenize(query)?.filter((t) => t.kind !== "space");
  if (significant === undefined) return unchanged;
  const parsed: Query = { scopes: selectScopes(significant), significant };
  const edits: Edit[] = [];
  let hidden = 0;
  for (const { own, top } of parsed.scopes) {
    const keys = clauseKeys(own, "order").map(callKey);
    const shadowed = keys.filter(
      (key) => key !== undefined && subqueryOutputs(parsed, own, key.name),
    ) as CallKey[];
    if (shadowed.length === 0) continue;
    const items = selectItems(own);
    const star = items.some(isWildcardItem);
    const ordinals = new Map<string, number>();
    if (!star) {
      items.forEach(({ expr }, at) => ordinals.set(spelling(expr), at + 1));
    }
    const has = (clause: string) => own.some((e) => e.clause === clause);
    const grouped = has("group");
    const groups = new Set(clauseKeys(own, "group").map(spelling));
    const canHide = top && !star && !has("pivot") && !isDistinct(own);
    const added: string[] = [];
    for (const { call } of shadowed) {
      const text = textOf(query, call);
      let ordinal = ordinals.get(spelling(call));
      if (ordinal === undefined && canHide && groups.has(spelling(call))) {
        added.push(text);
        ordinal = items.length + added.length;
        ordinals.set(spelling(call), ordinal);
      }
      if (ordinal === undefined && grouped && !readsAggregate(call)) continue;
      edits.push({
        start: (call[0] as Own).token.start,
        end: (call[call.length - 1] as Own).token.end,
        text: ordinal === undefined ? `(${text})` : `${ordinal}`,
      });
    }
    if (added.length > 0) {
      const list = own.filter((entry) => entry.clause === "select");
      const end = (list[list.length - 1] as Own).token.end;
      edits.push({ start: end, end, text: `, ${added.join(", ")}` });
      hidden = added.length;
    }
  }
  return {
    query: applyEdits(query, edits),
    finish:
      hidden === 0
        ? unchanged.finish
        : (result) => ({
            ...result,
            columns: result.columns.slice(0, -hidden),
            rows: result.rows.map((row) => row.slice(0, -hidden)),
          }),
  };
}

type CallKey = { name: string; call: Own[] };

const AGGREGATES = new Set([
  "avg",
  "count",
  "first",
  "last",
  "max",
  "min",
  "sum",
]);

function readsAggregate(call: Own[]): boolean {
  return call.some(
    ({ token }, i) =>
      token.kind === "word" &&
      AGGREGATES.has(lower(token)) &&
      call[i + 1]?.token.text === "(",
  );
}

function isDistinct(own: Own[]): boolean {
  return lower(own[1]?.token) === "distinct" && own[2]?.token.text !== ",";
}

/** The keys of a SELECT's `GROUP BY` or `ORDER BY`, without the keyword. */
function clauseKeys(own: Own[], clause: "group" | "order"): Own[][] {
  const body = own
    .filter((entry) => entry.clause === clause && entry.token.text !== ";")
    .slice(2);
  if (body.length === 0) return [];
  const keys: Own[][] = [[]];
  for (const entry of body) {
    if (entry.rel === 0 && entry.token.text === ",") keys.push([]);
    else keys[keys.length - 1]?.push(entry);
  }
  return keys;
}

/** A key that is one call and nothing else, without its direction. */
function callKey(key: Own[]): CallKey | undefined {
  const direction = lower(key[key.length - 1]?.token);
  const call =
    direction === "asc" || direction === "desc" ? key.slice(0, -1) : key;
  if (call.length < 3 || call[0]?.token.kind !== "word") return undefined;
  if (call[1]?.token.text !== "(") return undefined;
  const close = call.findIndex(
    ({ token, rel }, i) =>
      i > 1 && token.text === ")" && rel <= (call[1] as Own).rel,
  );
  if (close !== call.length - 1) return undefined;
  return { name: lower(call[0].token), call };
}

/** An expression's tokens, so case and spaces do not tell two apart. */
function spelling(expr: Own[]): string {
  return expr
    .map(({ token }) => (token.kind === "word" ? lower(token) : token.text))
    .join(" ");
}
