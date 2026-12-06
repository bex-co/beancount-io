import type { QueryResult } from "@rustledger/wasm";
import {
  type Own,
  type Query,
  selectItems,
  selectScopes,
  subqueryOf,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * An `ORDER BY` whose keys rustledger would spend seconds finding (w31/382).
 *
 * rustledger 0.24.0 finds each `ORDER BY` key by reading the SELECT's columns
 * in order, twice: once for an item that already holds the key
 * (`find_hidden_order_by_targets`), and once for the column to sort on
 * (`sort_results`, `find_column`). When the key's spelling matches no name
 * exactly, as an uppercase or non-ASCII name or any call does, the second
 * read copies every column name into a new lowercase string. Each key that
 * is not an item adds a column of its own, which later keys read too. So
 * the work grows with the keys times the length of the column names, and no
 * error ends it: `SELECT x, x, … ORDER BY y, y, …` at the 262,144 bytes
 * backend-v2 lets a query hold kept a worker 13 s, and longer with uppercase
 * or non-ASCII names or a `*` over `#postings`, which stands for 31 columns.
 * Upstream main reads the columns the same way; the report for the owner to
 * file is in the ledger README ("BQL `ORDER BY` of many keys").
 *
 * Each SELECT, a subquery's included, is measured on its own: its `ORDER BY`
 * keys, times the characters of its SELECT, `GROUP BY` and `ORDER BY` lists
 * as written. A `*` item counts as the columns it stands for:
 * {@link WILDCARD_WIDTH} over a table, or the width of the SELECT list of
 * its `FROM (SELECT …)`. Past {@link MAX_ORDER_BY_LOOKUPS} the query is
 * refused before the engine reads it, on the request thread
 * (`bqlComplexityRefusal`) and again on the text the worker hands the engine
 * (`queryAsStock`), where the stock ORDER BY keys can have grown a `position`
 * key into twelve.
 */

/**
 * Most `ORDER BY` keys times the characters they are looked up in.
 *
 * The slowest shapes measured (single non-ASCII names that match no column
 * exactly, `SELECT Ä,Ä,… ORDER BY Ö0,Ö1,…`) cost the engine up to about
 * 20 ns per unit, so at the limit the lookups take about 40 ms in process,
 * and the worker runs a query on the engine at most three times.
 * Hand-written and generated BQL order by a handful of keys over a few
 * hundred characters, thousands of times below it: 200 keys over a
 * 4,000-character SELECT list, or 15 over a 100,000-character one, still
 * answer.
 */
export const MAX_ORDER_BY_LOOKUPS = 2_000_000;

/**
 * What a `*` over a table counts as. `FROM #postings` stands for 31 columns
 * (the default table for 6), and each costs the engine a lowercased name per
 * key: about 4 ns per unit at this width, under the slowest shapes'.
 */
export const WILDCARD_WIDTH = 128;

/** A SELECT's `ORDER BY` keys and the characters each is looked up in. */
interface OrderByLookups {
  keys: number;
  width: number;
}

const NONE: OrderByLookups = { keys: 0, width: 0 };

/** The SELECT in `query` whose `ORDER BY` reads the most, by keys × width. */
export function orderByLookups(query: string): OrderByLookups {
  if (!/\border\b/i.test(query)) return NONE;
  // An unterminated literal is a syntax error the engine reports before it
  // orders anything.
  const tokens = tokenize(query);
  if (tokens === undefined) return NONE;
  const significant = tokens.filter((token) => token.kind !== "space");
  const scopes = selectScopes(significant);
  const parsed: Query = { scopes, significant };
  // A FROM subquery starts after the SELECT that reads it, so from the last
  // SELECT to start back, its width is known when that SELECT needs it.
  const latestFirst = scopes
    .map(({ own }) => own)
    .sort((a, b) => startOf(b) - startOf(a));
  const columnsOf = new Map<Own[], number>();
  let worst = NONE;
  for (const own of latestFirst) {
    const { select, group, order, keys } = spansOf(own);
    const inner = subqueryOf(parsed, own);
    const star =
      inner === undefined
        ? WILDCARD_WIDTH
        : (columnsOf.get(inner) ?? WILDCARD_WIDTH);
    const stars = selectItems(own).filter(
      ({ expr, alias }) =>
        alias === undefined && expr.length === 1 && expr[0]?.token.text === "*",
    ).length;
    const columns = capped(select + stars * star);
    columnsOf.set(own, columns);
    const width = capped(columns + group + order);
    if (keys * width > worst.keys * worst.width) worst = { keys, width };
  }
  return worst;
}

/** The user-facing refusal of an `ORDER BY` past the limit, if `query` has one. */
export function orderByLookupRefusal(query: string): string | undefined {
  const { keys, width } = orderByLookups(query);
  if (keys * width <= MAX_ORDER_BY_LOOKUPS) return undefined;
  return `Query refused: ORDER BY looks up each of its ${count(keys)} keys across ${count(width)} characters of SELECT, GROUP BY and ORDER BY lists (a * counts as the columns it stands for), and ${count(keys)} × ${count(width)} is over the limit of ${count(MAX_ORDER_BY_LOOKUPS)}. Order by fewer keys, or select fewer columns.`;
}

/** {@link orderByLookupRefusal} as the query error the engine path returns. */
export function orderByLookupError(query: string): QueryResult | undefined {
  const message = orderByLookupRefusal(query);
  if (message === undefined) return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint: "Order by fewer keys, or select fewer columns.",
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  };
}

/**
 * The characters a SELECT's own SELECT, `GROUP BY` and `ORDER BY` lists span
 * (keywords and nested text included), and the keys of its `ORDER BY`: the
 * commas at its own level, and one. A clause written twice is a syntax error
 * the engine reports before it orders anything, so each list counts on its
 * own and the longest `ORDER BY` gives the keys.
 */
function spansOf(own: Own[]) {
  const spans = { select: 0, group: 0, order: 0, keys: 0 };
  let clause: string | undefined;
  let start = 0;
  let end = 0;
  let commas = 0;
  const close = () => {
    if (clause !== "select" && clause !== "group" && clause !== "order") return;
    spans[clause] += end - start;
    if (clause === "order") spans.keys = Math.max(spans.keys, commas + 1);
  };
  for (const { token, rel, clause: at } of own) {
    if (at !== clause || (rel === 0 && token.text.toLowerCase() === at)) {
      close();
      clause = at;
      start = token.start;
      commas = 0;
    }
    end = token.end;
    if (rel === 0 && token.text === ",") commas += 1;
  }
  close();
  return spans;
}

const startOf = (own: Own[]): number => own[0]?.token.start ?? 0;

/** Stars over stars multiply; the measure only needs to stay comparable. */
const capped = (n: number): number => Math.min(n, Number.MAX_SAFE_INTEGER);

const count = (n: number): string => n.toLocaleString("en-US");
