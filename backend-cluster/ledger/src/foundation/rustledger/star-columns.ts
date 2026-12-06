import type { QueryResult } from "@rustledger/wasm";
import {
  latestFirst,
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
  // An unterminated literal is a syntax error the engine reports before it
  // builds a column.
  const tokens = tokenize(query);
  if (tokens === undefined) return 0;
  const significant = tokens.filter((token) => token.kind !== "space");
  const scopes = selectScopes(significant);
  const parsed: Query = { scopes, significant };
  const columnsOf = new Map<Own[], number>();
  let widest = 0;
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
    // Stars over stars multiply; the count only needs to stay comparable.
    columns = Math.min(columns, Number.MAX_SAFE_INTEGER);
    columnsOf.set(own, columns);
    widest = Math.max(widest, columns);
  }
  return widest;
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

function commas(text: string): number {
  let n = 0;
  for (let at = text.indexOf(","); at !== -1; at = text.indexOf(",", at + 1)) {
    n += 1;
  }
  return n;
}

const count = (n: number): string => n.toLocaleString("en-US");
