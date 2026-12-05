import type { QueryResult } from "@rustledger/wasm";
import {
  columnName,
  lower,
  type Own,
  type Query,
  selectItems,
  selectScopes,
  splitAtCommas,
  subqueryColumn,
  subqueryOf,
  unwrapped,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * `GROUP BY` over a column stock beanquery cannot hash (w23/129, w31/351).
 *
 * Stock beanquery 0.2.0 refuses to group by an inventory or a set (`GROUP-BY
 * a non-hashable type is not supported`). rustledger 0.24.0 answers both,
 * wrongly:
 *
 * - An inventory column, postings' `balance` or the MCP-only
 *   `account_balance` sibling (w23/179), collapses every row into one group,
 *   while `SELECT DISTINCT balance` finds each value.
 * - A set column, `tags`, `links`, `other_accounts` or `accounts`, is keyed
 *   by its text, which keeps the order its members were written in, while
 *   the set renderer sorts them. A set written `#work #trip` on one
 *   transaction and `#trip #work` on another reads as two groups that print
 *   the same key, so `HAVING count(*) > 1` drops it. `SELECT DISTINCT tags`
 *   keys the set by its sorted text and finds it once.
 *
 * Both are refused before the query runs, naming the forms that answer. The
 * engine keys `GROUP BY position` by its units alone and a number by its
 * written places, so the query path groups those by keys that compare as
 * stock does (`stock-group-keys.ts`, w31/235) instead of refusing them.
 *
 * Each SELECT, a subquery's included, is read on its own. One of its
 * `GROUP BY` keys refuses when it names such a column:
 *
 * - by name, in any case, optionally `table.`-prefixed or parenthesized;
 * - by an alias the SELECT gives the column (`tags AS t … GROUP BY t`). A
 *   key that names an alias reads the aliased item, on both engines, so
 *   `payee AS tags … GROUP BY tags` groups by payee and answers;
 * - by the ordinal of a SELECT item that is the column (`GROUP BY 1`);
 * - over a `FROM (SELECT …)`, by the name the subquery gives the column.
 *
 * A call or expression over the column (`str(balance)`, `joinstr(tags)`)
 * groups by its scalar result and is left alone, and so are the words of a
 * string literal. `PIVOT BY` needs an explicit `GROUP BY` on the engine, so
 * the refusal covers it too. Remove once the engine hashes inventories and
 * sets as stock does; the live checks in `scripts/verify-rustledger.ts` show
 * when.
 */
const INVENTORY_COLUMNS: ReadonlySet<string> = new Set([
  "balance",
  "account_balance",
]);

/** The set columns, each with two members a membership test could name. */
const SET_COLUMNS: ReadonlyMap<string, readonly [string, string]> = new Map([
  ["tags", ["'trip'", "'work'"]],
  ["links", ["'invoice-42'", "'refund-42'"]],
  ["other_accounts", ["'Assets:Cash'", "'Liabilities:Card'"]],
  ["accounts", ["'Assets:Cash'", "'Liabilities:Card'"]],
] as const);

/** The query error for a `GROUP BY` on an inventory or a set, or `undefined`. */
export function inventoryGroupByError(query: string): QueryResult | undefined {
  if (!/\bgroup\b/i.test(query)) return undefined;
  const tokens = tokenize(query);
  if (tokens === undefined) return undefined;
  const significant = tokens.filter((token) => token.kind !== "space");
  const parsed: Query = { scopes: selectScopes(significant), significant };
  for (const { own } of parsed.scopes) {
    for (const key of groupKeys(own)) {
      const column = keyColumn(parsed, own, key);
      if (column !== undefined) return refusal(column);
    }
  }
  return undefined;
}

/** The SELECT's `GROUP BY` keys. */
function groupKeys(own: Own[]): Own[][] {
  const clause = own.filter((entry) => entry.clause === "group");
  if (lower(clause[1]?.token) !== "by") return [];
  return splitAtCommas(clause.slice(2));
}

/** The inventory or set column a `GROUP BY` key reads, or `undefined`. */
function keyColumn(query: Query, own: Own[], key: Own[]): string | undefined {
  const inner = unwrapped(key);
  const only = inner.length === 1 ? inner[0]?.token : undefined;
  if (only !== undefined && /^\d+$/.test(only.text)) {
    const item = selectItems(own)[Number(only.text) - 1];
    return item === undefined ? undefined : itemColumn(query, own, item.expr);
  }
  if (only?.kind === "word") {
    const named = selectItems(own).find((item) => item.alias === lower(only));
    if (named !== undefined) return itemColumn(query, own, named.expr);
  }
  return itemColumn(query, own, inner);
}

/** The inventory or set column an expression is, or `undefined`. */
function itemColumn(query: Query, own: Own[], expr: Own[]): string | undefined {
  const name = columnName(expr);
  return name === undefined ? undefined : rowColumn(query, own, name);
}

/**
 * The inventory or set column `name` reads in the SELECT's rows: the column
 * itself, or over a `FROM (SELECT …)`, what the subquery names `name`.
 */
function rowColumn(query: Query, own: Own[], name: string): string | undefined {
  const inner = subqueryOf(query, own);
  if (inner === undefined) {
    return INVENTORY_COLUMNS.has(name) || SET_COLUMNS.has(name)
      ? name
      : undefined;
  }
  const read = subqueryColumn(inner, name);
  if (read === "passed") return rowColumn(query, inner, name);
  return read === undefined ? undefined : itemColumn(query, inner, read);
}

function refusal(column: string): QueryResult {
  const members = SET_COLUMNS.get(column);
  const [message, hint] =
    members === undefined
      ? [
          `Grouping by the inventory column ${column} is not supported by this query engine: it would collapse every row into one group. List distinct inventories with SELECT DISTINCT ${column}, or group by a scalar column such as account, instead.`,
          `Replace GROUP BY ${column} with SELECT DISTINCT ${column} or a scalar group key.`,
        ]
      : [
          `GROUP-BY a non-hashable type is not supported: ${column} is a set, and stock beanquery refuses to group by one. This engine would key each set by the order its members were written in, so one set written in two orders would read as two groups that print alike. List each set once with SELECT DISTINCT ${column}, or total the rows whose ${column} hold given members with one IN test per member (WHERE ${members[0]} IN ${column} AND ${members[1]} IN ${column}).`,
          `Replace GROUP BY ${column} with SELECT DISTINCT ${column}, or filter with WHERE ${members[0]} IN ${column}.`,
        ];
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint,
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
