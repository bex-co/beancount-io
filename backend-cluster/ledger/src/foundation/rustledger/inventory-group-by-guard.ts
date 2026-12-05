import type { QueryResult } from "@rustledger/wasm";
import {
  callOf,
  columnName,
  lower,
  type Own,
  type Query,
  selectItems,
  selectScopes,
  splitAtCommas,
  subqueryColumn,
  subqueryOf,
  textOf,
  unwrapped,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * `GROUP BY` over a value stock beanquery cannot hash (w23/129, w31/351,
 * w31/359).
 *
 * Stock beanquery 0.2.0 refuses to group by an inventory or a set (`GROUP-BY
 * a non-hashable type is not supported`). rustledger 0.24.0 answers both,
 * wrongly:
 *
 * - An inventory column, postings' `balance` or the MCP-only
 *   `account_balance` sibling (w23/179), collapses every row into one group,
 *   while `SELECT DISTINCT balance` finds each value.
 * - An inventory a call computes, `units`, `cost`, `value`, `convert` or
 *   `filter_currency` of one of those columns or of another such call, keys
 *   its groups no better: `units(balance)`, `value(balance)` and
 *   `filter_currency(balance, 'USD')` collapse every row into one group, and
 *   `cost(balance)` or `convert(balance, 'USD')` split rows into groups that
 *   print alike.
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
 * `GROUP BY` keys refuses when it names such a column or inventory call:
 *
 * - by name, in any case, optionally `table.`-prefixed or parenthesized;
 * - by an alias the SELECT gives the column (`tags AS t … GROUP BY t`). A
 *   key that names an alias reads the aliased item, on both engines, so
 *   `payee AS tags … GROUP BY tags` groups by payee and answers;
 * - by the ordinal of a SELECT item that is the column (`GROUP BY 1`);
 * - over a `FROM (SELECT …)`, by the name the subquery gives the column.
 *
 * A call or expression with a scalar result (`joinstr(tags)`,
 * `empty(units(balance))`, `only('USD', units(balance))`) groups by that
 * result and is left alone, as stock groups it, and so are the words of a
 * string literal. So are the inventory calls over a position or an amount
 * (`units(position)`, `cost(position)`), which return an amount on both
 * engines. `neg()`, `abs()` and `possign()` of an inventory are left to the
 * engine, which refuses them in any clause. `PIVOT BY` needs an explicit
 * `GROUP BY` on the engine, so the refusal covers it too. Remove once the
 * engine hashes inventories and sets as stock does; the live checks in
 * `scripts/verify-rustledger.ts` show when.
 */
const INVENTORY_COLUMNS: ReadonlySet<string> = new Set([
  "balance",
  "account_balance",
]);

/** Calls that return an inventory when their first argument is one. */
const INVENTORY_CALLS: ReadonlySet<string> = new Set([
  "units",
  "cost",
  "value",
  "convert",
  "filter_currency",
]);

/** The set columns, each with two members a membership test could name. */
const SET_COLUMNS: ReadonlyMap<string, readonly [string, string]> = new Map([
  ["tags", ["'trip'", "'work'"]],
  ["links", ["'invoice-42'", "'refund-42'"]],
  ["other_accounts", ["'Assets:Cash'", "'Liabilities:Card'"]],
  ["accounts", ["'Assets:Cash'", "'Liabilities:Card'"]],
] as const);

/** A query read one SELECT at a time, with its text to quote a call from. */
type Parsed = Query & { text: string };

/** The query error for a `GROUP BY` on an inventory or a set, or `undefined`. */
export function inventoryGroupByError(query: string): QueryResult | undefined {
  if (!/\bgroup\b/i.test(query)) return undefined;
  const tokens = tokenize(query);
  if (tokens === undefined) return undefined;
  const significant = tokens.filter((token) => token.kind !== "space");
  const parsed: Parsed = {
    scopes: selectScopes(significant),
    significant,
    text: query,
  };
  for (const { own } of parsed.scopes) {
    for (const key of groupKeys(own)) {
      const grouped = keyColumn(parsed, own, key);
      if (grouped !== undefined) return refusal(grouped);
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

/**
 * The inventory or set column a `GROUP BY` key reads, or the text of the
 * inventory call it reads, or `undefined`.
 */
function keyColumn(query: Parsed, own: Own[], key: Own[]): string | undefined {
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

/**
 * The inventory or set column an expression is, the text of the inventory
 * call it is, or `undefined`.
 */
function itemColumn(
  query: Parsed,
  own: Own[],
  expr: Own[],
): string | undefined {
  const name = columnName(expr);
  if (name !== undefined) return rowColumn(query, own, name);
  const inner = unwrapped(expr);
  const call = callOf(inner);
  const [first] = call?.args ?? [];
  if (call === undefined || first === undefined) return undefined;
  if (!INVENTORY_CALLS.has(call.name)) return undefined;
  const of = itemColumn(query, own, first);
  return of === undefined || SET_COLUMNS.has(of)
    ? undefined
    : textOf(query.text, inner);
}

/**
 * The inventory or set column `name` reads in the SELECT's rows: the column
 * itself, or over a `FROM (SELECT …)`, what the subquery names `name`.
 */
function rowColumn(
  query: Parsed,
  own: Own[],
  name: string,
): string | undefined {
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

/** The refusal for a key that reads `grouped`: a column, or a call's text. */
function refusal(grouped: string): QueryResult {
  const [message, hint] = refusalText(grouped);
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

/** The message and hint that name what `grouped` is and the forms that answer. */
function refusalText(grouped: string): [string, string] {
  const members = SET_COLUMNS.get(grouped);
  if (members !== undefined) {
    return [
      `GROUP-BY a non-hashable type is not supported: ${grouped} is a set, and stock beanquery refuses to group by one. This engine would key each set by the order its members were written in, so one set written in two orders would read as two groups that print alike. List each set once with SELECT DISTINCT ${grouped}, or total the rows whose ${grouped} hold given members with one IN test per member (WHERE ${members[0]} IN ${grouped} AND ${members[1]} IN ${grouped}).`,
      `Replace GROUP BY ${grouped} with SELECT DISTINCT ${grouped}, or filter with WHERE ${members[0]} IN ${grouped}.`,
    ];
  }
  if (INVENTORY_COLUMNS.has(grouped)) {
    return [
      `Grouping by the inventory column ${grouped} is not supported by this query engine: it would collapse every row into one group. List distinct inventories with SELECT DISTINCT ${grouped}, or group by a scalar column such as account, instead.`,
      `Replace GROUP BY ${grouped} with SELECT DISTINCT ${grouped} or a scalar group key.`,
    ];
  }
  return [
    `GROUP-BY a non-hashable type is not supported: ${grouped} is an inventory, and stock beanquery refuses to group by one. This query engine would key its groups wrongly, putting every row in one group or splitting rows into groups that print alike. List each inventory once with SELECT DISTINCT ${grouped}, or group by a scalar key such as account instead.`,
    `Replace GROUP BY ${grouped} with SELECT DISTINCT ${grouped} or a scalar group key.`,
  ];
}
