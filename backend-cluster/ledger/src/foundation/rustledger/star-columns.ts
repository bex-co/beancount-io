import type { QueryResult } from "@rustledger/wasm";
import {
  latestFirst,
  lower,
  type Own,
  type Query,
  selectItems,
  selectScopes,
  subqueryOf,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * A SELECT whose `*` items stand for more columns than a query can name
 * (w31/383).
 *
 * Stock beanquery reads `*` only as a SELECT's whole list. rustledger 0.24.0
 * also takes it beside other items (`SELECT *, *, account`), and builds a
 * column for each column every `*` stands for: those of the table the SELECT
 * reads, or of its `FROM (SELECT …)`. So the stars multiply the subquery's
 * columns, and nested subqueries multiply again. Nothing bounds the product:
 * `SELECT *, …(1,000) FROM (SELECT x, …(8,000))`, 18 KB, asks for 8,000,000
 * columns, which the engine builds in about a second and 330 MB before it
 * reads a row, answering no error. At the 262,144 bytes backend-v2 lets a
 * query hold, 2,000 stars over a subquery of 85,000 columns trapped the
 * instance after 23 s and 3.9 GB, and each row of the ledger costs as much
 * again. Upstream main builds them the same way; the report for the owner to
 * file is in the ledger README ("BQL `*` beside other items").
 *
 * Each SELECT, a subquery's included, counts its columns: one for each item,
 * and for a `*` the columns it stands for, {@link TABLE_STAR_COLUMNS} over a
 * table or the columns of its `FROM (SELECT …)`. Past
 * {@link MAX_SELECT_COLUMNS} the query is refused before the engine reads it,
 * on the request thread (`bqlComplexityRefusal`) and again on each text the
 * worker hands the engine (`queryAsStock`).
 *
 * The columns are half of the engine's cost: it computes them on every row
 * the SELECT reads (w31/384), so the worker also bounds the values a query
 * computes per row times the ledger's rows ({@link rowValueRefusal}).
 */

/**
 * Most columns one SELECT may ask for: as many as a query of the 262,144
 * bytes backend-v2 lets it hold can name. Each column named takes at least
 * two of them (`a,`), and stock reads a `*` only alone, so no query stock
 * answers asks for more; nor does one with a single `*` beside other items,
 * or stars over tables within the request thread's 2,000 operators (62,000
 * columns). Only stars over a subquery's columns pass it. At the limit the
 * engine builds the columns of a one-transaction ledger in about 0.1 s, as
 * long as the most columns a query can name take.
 */
export const MAX_SELECT_COLUMNS = 131_072;

/**
 * What a `*` over a table counts as: the widest table's columns, `#postings`
 * with 31 (the default table has 6, `#entries` 16).
 */
export const TABLE_STAR_COLUMNS = 31;

/**
 * The most columns a SELECT of `query` asks for, counting each `*` as the
 * columns it stands for. 0 for a query with no `*`: its columns are the items
 * it names, which the size cap bounds.
 */
export function selectColumns(query: string): number {
  if (!query.includes("*")) return 0;
  let widest = 0;
  for (const { columns } of selectWidths(query)) {
    widest = Math.max(widest, columns);
  }
  return widest;
}

/**
 * Each SELECT of `query`, a subquery's included: its columns, each `*`
 * counted as the columns it stands for, and the `GROUP BY` and `ORDER BY`
 * keys it computes beside them on each row. None for a text with an
 * unterminated literal, a syntax error the engine reports before it builds a
 * column.
 */
function selectWidths(query: string): { columns: number; keys: number }[] {
  const tokens = tokenize(query);
  if (tokens === undefined) return [];
  const significant = tokens.filter((token) => token.kind !== "space");
  const scopes = selectScopes(significant);
  const parsed: Query = { scopes, significant };
  const columnsOf = new Map<Own[], number>();
  const widths: { columns: number; keys: number }[] = [];
  for (const own of latestFirst(scopes)) {
    const inner = subqueryOf(parsed, own);
    const star =
      inner === undefined
        ? TABLE_STAR_COLUMNS
        : (columnsOf.get(inner) ?? TABLE_STAR_COLUMNS);
    let columns = 0;
    for (const { expr } of selectItems(own)) {
      columns += expr.length === 1 && expr[0]?.token.text === "*" ? star : 1;
    }
    columns = capped(columns);
    columnsOf.set(own, columns);
    widths.push({ columns, keys: keysOf(own) });
  }
  return widths;
}

/**
 * A SELECT's `GROUP BY` and `ORDER BY` keys: one for each clause, and one for
 * each comma at its own level.
 */
function keysOf(own: Own[]): number {
  let keys = 0;
  for (const { token, rel, clause } of own) {
    if (rel !== 0 || (clause !== "group" && clause !== "order")) continue;
    if (token.text === "," || lower(token) === clause) keys += 1;
  }
  return keys;
}

/** The user-facing refusal of a SELECT past the limit, if `query` has one. */
export function selectColumnRefusal(query: string): string | undefined {
  // With one `*` at most, a SELECT's columns are items the query names, no
  // more than its commas and one, and a table's: counting them would parse
  // the whole query to learn nothing.
  if (
    query.indexOf("*") === query.lastIndexOf("*") &&
    commas(query) + TABLE_STAR_COLUMNS <= MAX_SELECT_COLUMNS
  ) {
    return undefined;
  }
  const columns = selectColumns(query);
  if (columns <= MAX_SELECT_COLUMNS) return undefined;
  return `Query refused: a SELECT asks for ${count(columns)} columns, each * counting as every column of the table or FROM (SELECT …) it reads, over the limit of ${count(MAX_SELECT_COLUMNS)}. ${HINT}`;
}

/** {@link selectColumnRefusal} as the query error the engine path returns. */
export function selectColumnError(query: string): QueryResult | undefined {
  const message = selectColumnRefusal(query);
  if (message === undefined) return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint: HINT,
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

const HINT = "Name the columns you need, or write one * per SELECT.";

/**
 * A query whose values per row, times the rows the ledger holds, pass what a
 * worker builds in about a second (w31/384).
 *
 * The engine computes each SELECT's columns, and its `GROUP BY` and
 * `ORDER BY` keys, on every row the SELECT reads, and keeps the columns of
 * each row it answers, so its work is those values times the rows. The size
 * cap bounds the columns a query names and {@link MAX_SELECT_COLUMNS} those
 * its stars stand for, but neither bounds the product. On rustledger 0.24.0,
 * in process, `SELECT date, …(43,000)`, 258 KB, took 2.2 s and 1.2 GB over
 * 100 postings and over 1,000 trapped the instance (`unreachable`) after
 * 45 s; 52,000 `GROUP BY` keys over 1,000 postings took 4.8 s and 2.1 GB. A
 * `LIMIT` spares nothing: the engine builds every row before it keeps the
 * first.
 *
 * A query of at most {@link ANY_LEDGER_ROW_VALUES} values per row is answered
 * over any ledger: its cost grows with the ledger alone, as `SELECT *`'s
 * does. Past that, the values times the rows of the ledger's largest table
 * may not pass {@link MAX_QUERY_CELLS}. Only the worker knows the rows, so it
 * checks each text it hands the engine (`queryAsStock`).
 */

/**
 * Values per row a query may compute over a ledger of any size: about four
 * times the 31 columns `SELECT *` builds over `#postings`, so such a query
 * costs at most about four times what `SELECT *` costs over the same ledger.
 * A query a person or an agent writes computes a handful; the widest in the
 * BQL oracle corpus, `SELECT count(*) FROM (SELECT * FROM (SELECT * FROM
 * #postings))`, 63, and three `SELECT *` nested, 93.
 */
export const ANY_LEDGER_ROW_VALUES = 128;

/**
 * Most values a wider query may compute: its values per row times the rows
 * of the ledger's largest table. At the limit the worker answers 1,048 dates
 * on each of 2,000 postings in about 1 s in process, and as many positions in
 * about 2 s, each under 1 GB; past it the cost grows with the rows until the
 * instance traps near 4 GB.
 */
export const MAX_QUERY_CELLS = 2_097_152;

/**
 * The values `query` computes on each row it reads: each SELECT's columns, a
 * subquery's included and each `*` counted as the columns it stands for, and
 * its `GROUP BY` and `ORDER BY` keys. A subquery's rows are at most those of
 * the table under it, so the sum over SELECTs times that table's rows bounds
 * the query's work.
 */
export function rowValues(query: string): number {
  let values = 0;
  for (const { columns, keys } of selectWidths(query)) {
    values = capped(values + columns + keys);
  }
  return values;
}

/**
 * The user-facing refusal of a query that computes too many values over the
 * `rows` of the ledger's largest table, read only for a query past
 * {@link ANY_LEDGER_ROW_VALUES}.
 */
export function rowValueRefusal(
  query: string,
  rows: () => number,
): string | undefined {
  // Without a `*`, each SELECT computes its commas and one for each of its
  // three lists at most (a list written twice is a syntax error the engine
  // reports before it reads a row): a query that narrow is not parsed.
  if (
    !query.includes("*") &&
    commas(query) + 3 * selects(query) <= ANY_LEDGER_ROW_VALUES
  ) {
    return undefined;
  }
  const values = rowValues(query);
  if (values <= ANY_LEDGER_ROW_VALUES) return undefined;
  const n = rows();
  const cells = capped(values * n);
  if (cells <= MAX_QUERY_CELLS) return undefined;
  return `Query refused: it computes ${count(values)} values for each row it reads (each SELECT's columns, a * counting as the columns of the table or FROM (SELECT …) it reads, and its GROUP BY and ORDER BY keys), and this ledger's tables hold up to ${count(n)} rows: ${count(cells)} values, more than the limit of ${count(MAX_QUERY_CELLS)}. ${ROW_VALUES_HINT}`;
}

/** {@link rowValueRefusal} as the query error the engine path returns. */
export function rowValueError(
  query: string,
  rows: () => number,
): QueryResult | undefined {
  const message = rowValueRefusal(query, rows);
  if (message === undefined) return undefined;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint: ROW_VALUES_HINT,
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

const ROW_VALUES_HINT = `Select fewer columns and keys (${ANY_LEDGER_ROW_VALUES} or fewer run over any ledger), or split them across queries.`;

/** How many SELECTs `query` can hold at most: each spells the word. */
function selects(query: string): number {
  return query.match(/select/gi)?.length ?? 0;
}

/** Stars over stars multiply; a count only needs to stay comparable. */
const capped = (n: number): number => Math.min(n, Number.MAX_SAFE_INTEGER);

function commas(text: string): number {
  let n = 0;
  for (let at = text.indexOf(","); at !== -1; at = text.indexOf(",", at + 1)) {
    n += 1;
  }
  return n;
}

const count = (n: number): string => n.toLocaleString("en-US");
