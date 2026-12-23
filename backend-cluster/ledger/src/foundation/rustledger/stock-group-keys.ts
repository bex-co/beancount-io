import type { QueryResult } from "@rustledger/wasm";
import {
  aliasName,
  applyEdits,
  type Edit,
  isKeywordToken,
  lower,
  type Own,
  postingRowsOf,
  type SelectScope,
  selectScopes,
} from "./bql-select-scopes";
import { type Token, tokenize } from "./bql-tokens";
import {
  BOOL_FUNCTIONS,
  DATE_FUNCTIONS,
  INT_FUNCTIONS,
  STR_FUNCTIONS,
} from "./mixed-comparison-guard";

/**
 * `GROUP BY` and `DISTINCT` keys read as stock compares them (w31-routine/235).
 *
 * Stock beanquery 0.2.0 groups on Python values: `Decimal('4.5')` and
 * `Decimal('4.50')` are equal and hash alike, an Amount compares its number
 * and currency, and a Position compares its units and its cost (number,
 * currency, date, label). rustledger 0.24.0 keys a group by text instead: a
 * number by the places it was written with, so a `4.5` and a `4.50` coffee
 * are two groups of one where stock has one group of two, an amount the same
 * way, and a position by its units alone, so two lots of `5 QAPX` at
 * different costs fold into one group. Its `DISTINCT` hashes a number with
 * its places too (positions keep their cost there). `PIVOT BY` then spreads
 * the split groups into one column and keeps the first group's cell.
 *
 * The engine has no function that drops trailing zeros, and a `grep` over
 * `str(number)` compiles its pattern on every row (13 µs, over a second on
 * 100,000 postings). Arithmetic does it instead: `round(E, 0)` holds the
 * whole part with no places, and `int()` turns the first 18 and the next 10
 * places of the fraction into integers. A Decimal has at most 28 places, so
 * the key {@link exactNumberKey} builds from those three parts is equal
 * exactly when the numbers are. Every part after `int()` is an integer, so
 * its text no longer carries the places E was written with.
 *
 * The rewrite runs after the guards, on the text the engine executes, and
 * only on one SELECT over postings with no subquery (anything else is left
 * as written):
 *
 * - Each `GROUP BY` key that reads a number (`number`, `cost_number`,
 *   `abs(number)`, `neg(number)`, `possign(number, account)`, `number * 2`, …)
 *   is grouped by its exact key, an amount (`weight`, `price`,
 *   `units(position)`, `cost(position)`, `value(position[, …])`,
 *   `convert(position|<amount>, …)`, `neg(<amount>)`, `possign(<amount>, …)`)
 *   by its number's exact key and its currency, and `position` by its units
 *   and every part of its cost. An ordinal or a SELECT alias resolves to the
 *   SELECT item it names first. The SELECT list is left alone: the engine
 *   reads a grouped column from the group's first row, as stock does.
 * - The key for a bare `number` is wrapped in `number()`, the identity on a
 *   number. The engine accepts a `PIVOT BY` column only when a `GROUP BY`
 *   key resolves to it, and a call resolves to the column its function is
 *   named after, so `PIVOT BY payee, number` still finds its key.
 * - `SELECT DISTINCT` with no `GROUP BY`, `HAVING`, `PIVOT BY` or aggregate,
 *   whose items are all scalar columns, numbers, amounts or positions, runs as a `GROUP BY` of every
 *   item's key. Both keep the first row of each set of equal rows, in the
 *   order the rows came. When that `ORDER BY` sorts by an amount or
 *   position, the stock order keys are projected as hidden trailing SELECT
 *   columns referenced by ordinal in `ORDER BY` and stripped by `finish`
 *   (w31-routine/497), so rewriting `DISTINCT` as `GROUP BY` does not revert
 *   ordering to rustledger's numeric-only sort. When the `ORDER BY` names a
 *   key it does not select, the rows are sorted in a subquery first
 *   ({@link rewriteSortedDistinct}, w6/055).
 * - A key whose type this cannot read (a date, a string, a set, a value it
 *   does not know) stays as written: it groups as it did before.
 *
 * A key the engine cannot compute (an integer part past 2^63) fails the
 * rewritten query, and the query then runs as written. Pinned against stock
 * by the BQL oracle (`scripts/bql-oracle/`, `source: w31-routine/235`). Remove once
 * the engine keys numbers, amounts and positions as stock does;
 * `verify:rustledger` checks the raw engine and fails when it does.
 *
 * `ORDER BY` keys are read here too ({@link withStockOrderKeys}, w31-routine/353).
 */

/** 10^18 and 10^10: the two halves of a Decimal's 28 places. */
const HIGH_PLACES = "1000000000000000000";
const LOW_PLACES = "10000000000";

/** A number with no trace of the places `expr` was written with. */
export function exactNumberKey(expr: string): string {
  const value = `(${expr})`;
  const whole = `round(${value}, 0)`;
  const shifted = `(${value} - ${whole}) * ${HIGH_PLACES}`;
  const high = `int(${shifted})`;
  const low = `int((${shifted} - ${high}) * ${LOW_PLACES})`;
  return `${whole} + (${high} + ${low} / ${LOW_PLACES}) / ${HIGH_PLACES}`;
}

type Kind =
  "number" | "int" | "amount" | "position" | "scalar" | "aggregate" | "unknown";

const NUMBER_COLUMNS = new Set(["number", "cost_number", "price_number"]);
const AMOUNT_COLUMNS = new Set(["weight", "price"]);
const SCALAR_COLUMNS = new Set([
  "account",
  "cost_currency",
  "cost_date",
  "cost_label",
  "currency",
  "date",
  "day",
  "description",
  "filename",
  "flag",
  "lineno",
  "month",
  "narration",
  "payee",
  "posting_flag",
  "type",
  "year",
]);
const AGGREGATES = new Set([
  "avg",
  "count",
  "first",
  "last",
  "max",
  "min",
  "sum",
]);
const NUMBER_CALLS = new Set(["decimal", "getprice", "number", "safediv"]);
/** Calls that read a number when their first argument does. */
const NUMBER_PRESERVING = new Set(["abs", "round"]);
/** Calls that read a single-argument amount from `position`. */
const AMOUNT_OF_POSITION = new Set(["cost", "units"]);

/** Whether `significant` contains any aggregate function call. */
function hasAggregates(significant: Token[]): boolean {
  return significant.some(
    (token, i) =>
      token.kind === "word" &&
      AGGREGATES.has(token.text.toLowerCase()) &&
      significant[i + 1]?.text === "(",
  );
}

/** The keys that group `expr` as stock does, or `undefined` when it already does. */
function stockKeys(expr: string, kind: Kind): string[] | undefined {
  if (kind === "number") {
    const key = exactNumberKey(expr);
    return [expr.trim().toLowerCase() === "number" ? `number(${key})` : key];
  }
  if (kind === "amount") {
    return [exactNumberKey(`number(${expr})`), `currency(${expr})`];
  }
  if (kind === "position") {
    return [
      exactNumberKey("number"),
      "currency",
      exactNumberKey("cost_number"),
      "cost_currency",
      "cost_date",
      "cost_label",
    ];
  }
  return undefined;
}

const identity = (result: QueryResult) => result;

/**
 * `query` with its `GROUP BY` and `DISTINCT` keys compared as stock compares
 * them, and `finish`, which strips any hidden sort-key columns appended when a
 * rewritten `SELECT DISTINCT` also orders by an amount or position
 * (w31-routine/497).
 */
export function withStockGroupKeys(query: string): {
  query: string;
  finish: (result: QueryResult) => QueryResult;
} {
  if (!/\b(?:group|distinct)\b/i.test(query)) {
    return { query, finish: identity };
  }
  const tokens = tokenize(query);
  if (tokens === undefined) return { query, finish: identity };
  const significant = tokens.filter((t) => t.kind !== "space");
  const statement = parseSelect(query, significant);
  if (statement === undefined) return { query, finish: identity };
  if (statement.clauses.has("group")) {
    return {
      query: applyEdits(query, groupByEdits(query, statement)),
      finish: identity,
    };
  }
  if (hasAggregates(significant)) return { query, finish: identity };
  return rewriteDistinct(query, statement);
}

/**
 * `ORDER BY` keys read as stock orders them (w31-routine/353).
 *
 * Stock beanquery 0.2.0 sorts rows on Python values. An Amount sorts by
 * `(currency, number)` (`amount.sortkey`), and a Position by
 * `Position.sortkey()`: its units currency ranked `USD`, `EUR`, `JPY`, `CAD`,
 * `GBP`, `AUD`, `NZD`, `CHF` first and every other currency by the length of
 * its name, then its cost number (`0` without a cost), its cost currency
 * (`''` without one), and its units number. rustledger 0.24.0 sorts both by
 * the number alone, so with a `300.00 EUR` hotel and a `45.00 USD` coffee
 * `ORDER BY units(position) DESC LIMIT 1` reads the hotel where stock reads
 * the coffee.
 *
 * On one SELECT over postings with no subquery, no `GROUP BY`, `HAVING`,
 * `PIVOT BY` or aggregate, each `ORDER BY` key that reads an amount
 * (`weight`, `price`, `units(position)`, `cost(position)`,
 * `value(position[, …])`, `convert(position|<amount>, …)`, `neg(<amount>)`,
 * `possign(<amount>, …)`) is ordered by `currency(E), number(E)`, and a
 * `position` key by the parts of stock's key, each with the key's direction.
 * An ordinal or a SELECT alias resolves to the item it names. The engine ranks `false` before `true`, so eight
 * `currency != '…'` tests and `length(currency)` rank a currency as stock
 * does. The units number is read through `number(units(position))`, because
 * the engine reads a bare `number` key as a SELECT alias of that name. Each
 * key is parenthesized, because the engine reads a bare call as the selected
 * column its function is named after: beside `currency`, or an item
 * `AS currency`, `ORDER BY currency(weight)` sorts by that column (w6/056). A
 * NULL sorts first, as in stock (where an amount beside a NULL fails
 * instead). Rows equal on every key keep their order on both sides.
 *
 * An explicit grouped query is left as written: the engine refuses
 * `currency(E), number(E)` of a group key E, as stock does (`ORDER BY
 * expression not found in SELECT`). A `SELECT
 * DISTINCT` that {@link withStockGroupKeys} rewrites as a `GROUP BY` already
 * carries its stock sort keys as hidden SELECT columns (w31-routine/497), so
 * skipping `GROUP BY` here leaves those untouched. So is an
 * inventory (`sum(position)`, `balance`): stock compares its sorted position
 * lists, which no key list over one row can spell. Since 0.25 (upstream #2446) the engine orders an
 * amount as stock does, and a position's unranked currencies by name, so the
 * position keys stay; `verify:rustledger` fails its raw check when an engine
 * bump orders positions otherwise (w6/m14).
 *
 * `other_accounts` is a sorted list in stock, compared account by account. The
 * engine leaves its rows as they came, so it is ordered by the joined list,
 * which sorts the same: `,` ranks below every character of an account name
 * (w6/m14).
 */
export function withStockOrderKeys(query: string): string {
  if (!/\border\b/i.test(query)) return query;
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((t) => t.kind !== "space");
  const statement = parseSelect(query, significant);
  const order = statement?.clauses.get("order");
  if (statement === undefined || order === undefined) return query;
  if (GROUPING_CLAUSES.some((name) => statement.clauses.has(name))) {
    return query;
  }
  if (hasAggregates(significant)) return query;
  const edits: Edit[] = [];
  for (const key of splitList(order.body)) {
    const split = key === undefined ? undefined : orderKey(key);
    if (split === undefined) return query;
    const { named, direction } = split;
    const expr = resolveKey(query, named, statement);
    if (expr === undefined) continue;
    const keys = stockOrderKeys(expr, classify(expr));
    if (keys === undefined) continue;
    const suffix = direction === undefined ? "" : ` ${direction.text}`;
    edits.push({
      start: (named[0] as Token).start,
      end: (direction ?? (named[named.length - 1] as Token)).end,
      text: keys.map((part) => `(${part})${suffix}`).join(", "),
    });
  }
  return applyEdits(query, edits);
}

const GROUPING_CLAUSES = ["group", "having", "pivot"] as const;

/** Stock's `CURRENCY_ORDER`: these first, in this order. */
const RANKED_CURRENCIES = [
  "USD",
  "EUR",
  "JPY",
  "CAD",
  "GBP",
  "AUD",
  "NZD",
  "CHF",
] as const;

/** The keys that order `expr` as stock does, or `undefined` when it already does. */
function stockOrderKeys(expr: string, kind: Kind): string[] | undefined {
  if (expr.trim().toLowerCase() === "other_accounts") {
    return ["joinstr(other_accounts)"];
  }
  if (kind === "amount") return [`currency(${expr})`, `number(${expr})`];
  if (kind === "position") {
    return [
      ...RANKED_CURRENCIES.map((currency) => `currency != '${currency}'`),
      "length(currency)",
      "coalesce(cost_number, 0)",
      "coalesce(cost_currency, '')",
      "number(units(position))",
    ];
  }
  return undefined;
}

type Item = { expr: string; alias: string | undefined };
type Clause = { keyword: Token; body: Token[] };
type Statement = {
  distinct: Token | undefined;
  items: Item[];
  /** Character offset immediately after the last token of the SELECT list. */
  listEnd: number;
  /**
   * The index of the last item each `AS` name is given (duplicate explicit
   * `AS` aliases resolve last-wins in `GROUP BY` on both stock beanquery 0.2.0
   * and rustledger 0.24.0, and in `ORDER BY` on stock; w31-routine/610). A key
   * reads its alias from here, as finding the item for each key cost time that
   * grew with the square of the query's length (w31-routine/381).
   */
  aliases: Map<string, number>;
  clauses: Map<string, Clause>;
  last: Token;
};

const BY_CLAUSE_WORDS = new Set(["group", "order", "pivot"]);

/**
 * One SELECT with no subquery, split into its items and clauses via
 * `selectScopes` so clause-keyword aliases (`AS from`, `AS "from"`, `AS select`,
 * `AS where`, `AS having`, `AS limit`, …) and alias references in `GROUP BY` /
 * `HAVING` / `ORDER BY` stay in their clause (w31-routine/546), or `undefined`
 * for any other shape and for a SELECT whose rows are not postings.
 */
function parseSelect(
  query: string,
  significant: Token[],
): Statement | undefined {
  const first = significant[0];
  if (first === undefined || lower(first) !== "select") {
    return undefined;
  }
  const scopes = selectScopes(significant);
  if (scopes.length !== 1) return undefined;
  const own = (scopes[0] as SelectScope).own;
  if (own.length !== significant.length) return undefined;
  const rows = postingRowsOf(own, significant);
  if (rows !== "default" && rows !== "postings") return undefined;

  const rawList: Token[] = [];
  const clauses = new Map<string, Clause>();
  let depth = 0;
  for (let i = 1; i < own.length; i += 1) {
    const entry = own[i] as Own;
    const { token, rel, clause } = entry;
    if (token.text === "(") depth += 1;
    else if (token.text === ")") depth -= 1;
    if (depth < 0) return undefined;
    if (rel === 0 && token.text === ";") return undefined;
    if (clause === "select") {
      rawList.push(token);
      continue;
    }
    const existing = clauses.get(clause);
    if (existing === undefined) {
      const body: Token[] = [];
      clauses.set(clause, { keyword: token, body });
      if (BY_CLAUSE_WORDS.has(clause)) i += 1;
    } else {
      existing.body.push(token);
    }
  }
  if (depth !== 0) return undefined;

  const firstMod = lower(rawList[0]);
  const hasModifier =
    (firstMod === "distinct" || firstMod === "all") &&
    rawList.length > 1 &&
    rawList[1]?.text !== "," &&
    !(
      lower(rawList[1]) === "as" &&
      isKeywordToken(significant, rawList[1] as Token)
    );
  const distinct =
    hasModifier && firstMod === "distinct" ? (rawList[0] as Token) : undefined;
  const list = hasModifier ? rawList.slice(1) : rawList;
  const items = splitList(list).map((tokens) =>
    item(query, tokens, significant),
  );
  if (items.some((entry) => entry === undefined)) return undefined;
  const aliases = new Map<string, number>();
  (items as Item[]).forEach(({ alias }, index) => {
    if (alias !== undefined) aliases.set(alias, index);
  });
  return {
    distinct,
    items: items as Item[],
    listEnd: (list[list.length - 1] as Token).end,
    aliases,
    clauses,
    last: significant[significant.length - 1] as Token,
  };
}

/** Tokens split at commas outside any parentheses; an empty part is `undefined`. */
function splitList(tokens: Token[]): (Token[] | undefined)[] {
  const parts: (Token[] | undefined)[] = [];
  let current: Token[] = [];
  let depth = 0;
  for (const token of tokens) {
    if (token.text === "(") depth += 1;
    if (token.text === ")") depth -= 1;
    if (depth === 0 && token.text === ",") {
      parts.push(current.length > 0 ? current : undefined);
      current = [];
      continue;
    }
    current.push(token);
  }
  parts.push(current.length > 0 ? current : undefined);
  return parts;
}

/** One SELECT item's expression text and alias. */
function item(
  query: string,
  tokens: Token[] | undefined,
  significant: Token[],
): Item | undefined {
  if (tokens === undefined) return undefined;
  const n = tokens.length;
  const asToken = tokens[n - 2];
  const alias =
    n >= 3 &&
    asToken !== undefined &&
    lower(asToken) === "as" &&
    isKeywordToken(significant, asToken)
      ? aliasName(tokens[n - 1])
      : undefined;
  const expr = alias !== undefined ? tokens.slice(0, n - 2) : tokens;
  return {
    expr: spanText(query, expr),
    alias,
  };
}

function spanText(query: string, tokens: Token[]): string {
  const first = tokens[0];
  const last = tokens[tokens.length - 1];
  return first === undefined || last === undefined
    ? ""
    : query.slice(first.start, last.end);
}

/** The SELECT item a key names by ordinal or alias, or the key itself. */
function resolveKey(
  query: string,
  key: Token[],
  { items, aliases }: Statement,
): string | undefined {
  const only = key.length === 1 ? (key[0] as Token) : undefined;
  if (only !== undefined && /^\d+$/.test(only.text)) {
    return items[Number.parseInt(only.text, 10) - 1]?.expr;
  }
  if (only?.kind === "word") {
    const index = aliases.get(only.text.toLowerCase());
    if (index !== undefined) return items[index]?.expr;
  }
  return spanText(query, key);
}

function groupByEdits(query: string, statement: Statement): Edit[] {
  const group = statement.clauses.get("group") as Clause;
  const edits: Edit[] = [];
  for (const key of splitList(group.body)) {
    if (key === undefined) return [];
    const expr = resolveKey(query, key, statement);
    if (expr === undefined) continue;
    const keys = stockKeys(expr, classify(expr));
    if (keys === undefined) continue;
    edits.push({
      start: (key[0] as Token).start,
      end: (key[key.length - 1] as Token).end,
      text: keys.join(", "),
    });
  }
  return edits;
}

function rewriteDistinct(
  query: string,
  statement: Statement,
): { query: string; finish: (result: QueryResult) => QueryResult } {
  const unchanged = { query, finish: identity };
  const { distinct, items, listEnd, clauses } = statement;
  if (distinct === undefined) return unchanged;
  if (clauses.has("having") || clauses.has("pivot")) return unchanged;
  const kinds = items.map((entry) => classify(entry.expr));
  if (kinds.some((kind) => kind === "aggregate" || kind === "unknown")) {
    return unchanged;
  }
  const keys = items.map((entry, index) =>
    stockKeys(entry.expr, kinds[index] as Kind),
  );
  // Nothing compares differently when every key stays as written.
  if (keys.every((key) => key === undefined)) return unchanged;
  const order = clauses.get("order");
  const hidden: string[] = [];
  const orderEdits: Edit[] = [];
  if (order !== undefined) {
    // Resolve every ORDER BY key against the SELECT items in one linear pass
    // (w31-routine/381) so repeated aliases never re-classify or re-normalize
    // a long item expression.
    const itemNorms = items.map((entry) => normalized(entry.expr));
    const itemIndexByNorm = new Map<string, number>();
    itemNorms.forEach((text, index) => {
      if (!itemIndexByNorm.has(text)) itemIndexByNorm.set(text, index);
    });
    const ordinalsByNorm = new Map<string, number[]>();
    for (const key of splitList(order.body)) {
      const split = key === undefined ? undefined : orderKey(key);
      if (split === undefined) return unchanged;
      const { named, direction } = split;
      const itemIndex = resolveOrderItemIndex(
        query,
        named,
        statement,
        itemIndexByNorm,
      );
      if (itemIndex === undefined) {
        return rewriteSortedDistinct(query, statement, kinds, itemIndexByNorm);
      }
      const expr = (items[itemIndex] as Item).expr;
      const kind = kinds[itemIndex] as Kind;
      const norm = itemNorms[itemIndex] as string;
      let ordinals = ordinalsByNorm.get(norm);
      if (ordinals === undefined) {
        const sortKeys = stockOrderKeys(expr, kind);
        if (sortKeys === undefined) {
          // By ordinal: a key spelled as the item's own expression would
          // group the rows by the places they were written with (w6/056).
          ordinals = [itemIndex + 1];
        } else {
          const first = items.length + hidden.length + 1;
          hidden.push(...sortKeys);
          ordinals = sortKeys.map((_, offset) => first + offset);
        }
        ordinalsByNorm.set(norm, ordinals);
      }
      const suffix = direction === undefined ? "" : ` ${direction.text}`;
      orderEdits.push({
        start: (named[0] as Token).start,
        end: (direction ?? (named[named.length - 1] as Token)).end,
        text: ordinals.map((ordinal) => `${ordinal}${suffix}`).join(", "),
      });
    }
  }
  const group = `GROUP BY ${keys
    .flatMap((key, index) => key ?? [(items[index] as Item).expr])
    .join(", ")}`;
  const tail = order ?? clauses.get("limit");
  const at = tail?.keyword.start ?? statement.last.end;
  const leading = /\s/.test(query[at - 1] ?? "") ? "" : " ";
  const trailing = tail === undefined ? "" : " ";
  const edits: Edit[] = [
    { start: distinct.start, end: tokenAfter(query, distinct), text: "" },
  ];
  if (hidden.length > 0) {
    edits.push({
      start: listEnd,
      end: listEnd,
      text: `, ${hidden.join(", ")}`,
    });
  }
  edits.push({ start: at, end: at, text: `${leading}${group}${trailing}` });
  edits.push(...orderEdits);
  const hiddenCount = hidden.length;
  const minColumns = items.length + hiddenCount;
  return {
    query: applyEdits(query, edits),
    finish:
      hiddenCount === 0
        ? identity
        : (result) => dropHiddenColumns(result, hiddenCount, minColumns),
  };
}

/**
 * {@link rewriteDistinct} of a SELECT whose `ORDER BY` reads a key it does not
 * select (w6/055). A `GROUP BY` would sort each group by its first row, where
 * stock sorts the rows and then keeps the first of each, so the rows are
 * sorted in a subquery that holds each item's value and group key:
 * `SELECT v1, … FROM (SELECT <item> AS v1, …, <key> AS k1, … ORDER BY …)
 * GROUP BY k1, … LIMIT n`. The new names leave a column read in the sort keys
 * its own name, as stock reads it there.
 */
function rewriteSortedDistinct(
  query: string,
  statement: Statement,
  kinds: Kind[],
  itemIndexByNorm: ReadonlyMap<string, number>,
): { query: string; finish: (result: QueryResult) => QueryResult } {
  const { distinct, items, listEnd, clauses } = statement;
  const order = clauses.get("order") as Clause;
  const sorts: string[] = [];
  const sorted = new Set<number>();
  for (const key of splitList(order.body)) {
    const { named, direction } = orderKey(key ?? []) ?? {};
    if (named === undefined) return { query, finish: identity };
    const index = resolveOrderItemIndex(
      query,
      named,
      statement,
      itemIndexByNorm,
    );
    // An item that already sorted the rows sorts them no further.
    if (index !== undefined && sorted.has(index)) continue;
    if (index !== undefined) sorted.add(index);
    const expr = index === undefined ? undefined : (items[index] as Item).expr;
    const text = expr ?? spanText(query, named);
    // An ordinal out of range fails in the query as written.
    if (index === undefined && /^\d+$/.test(text)) {
      return { query, finish: identity };
    }
    const suffix = direction === undefined ? "" : ` ${direction.text}`;
    const parts = stockOrderKeys(text, classify(text)) ?? [
      index === undefined ? text : `${index + 1}`,
    ];
    sorts.push(...parts.map((part) => `${part}${suffix}`));
  }
  const values = items.map((_, index) => `distinct_value_${index + 1}`);
  const columns = items.map(({ expr }, index) => `${expr} AS ${values[index]}`);
  const groups: string[] = [];
  items.forEach(({ expr }, index) => {
    const keys = stockKeys(expr, kinds[index] as Kind);
    if (keys === undefined) {
      groups.push(values[index] as string);
      return;
    }
    for (const key of keys) {
      const name = `distinct_key_${groups.length + 1}`;
      columns.push(`${key} AS ${name}`);
      groups.push(name);
    }
  });
  const orderEnd = (order.body[order.body.length - 1] as Token).end;
  return {
    query: applyEdits(query, [
      {
        start: (distinct as Token).start,
        end: listEnd,
        text: `${values.join(", ")} FROM (SELECT ${columns.join(", ")}`,
      },
      {
        start: order.keyword.start,
        end: orderEnd,
        text: ` ORDER BY ${sorts.join(", ")}) GROUP BY ${groups.join(", ")}`,
      },
    ]),
    finish: identity,
  };
}

/** Drop the trailing hidden sort-key columns appended for a rewritten `DISTINCT`. */
function dropHiddenColumns(
  result: QueryResult,
  hiddenCount: number,
  minColumns: number,
): QueryResult {
  if (result.columns.length < minColumns) return result;
  const keep = result.columns.length - hiddenCount;
  return {
    ...result,
    columns: result.columns.slice(0, keep),
    rows: result.rows.map((row) => row.slice(0, keep)),
  };
}

/** Where the text after `token` and its trailing whitespace begins. */
function tokenAfter(query: string, token: Token): number {
  let at = token.end;
  while (at < query.length && /\s/.test(query[at] as string)) at += 1;
  return at;
}

/** The SELECT item index an ORDER BY key names by ordinal, alias or text. */
function resolveOrderItemIndex(
  query: string,
  named: Token[],
  { items, aliases }: Statement,
  itemIndexByNorm: ReadonlyMap<string, number>,
): number | undefined {
  const only = named.length === 1 ? (named[0] as Token) : undefined;
  if (only !== undefined && /^\d+$/.test(only.text)) {
    const ordinal = Number.parseInt(only.text, 10);
    return ordinal >= 1 && ordinal <= items.length ? ordinal - 1 : undefined;
  }
  if (only?.kind === "word") {
    const aliased = aliases.get(only.text.toLowerCase());
    if (aliased !== undefined) return aliased;
  }
  return itemIndexByNorm.get(normalized(spanText(query, named)));
}

/** An ORDER BY key's expression and its `ASC` or `DESC`; `undefined` for a bare direction. */
function orderKey(
  key: Token[],
): { named: Token[]; direction: Token | undefined } | undefined {
  const last = key[key.length - 1] as Token;
  const direction = /^(?:asc|desc)$/i.test(last.text) ? last : undefined;
  const named = direction === undefined ? key : key.slice(0, -1);
  return named.length === 0 ? undefined : { named, direction };
}

function normalized(text: string): string {
  return text
    .replace(/'[^']*'|"[^"]*"|[^'"]+/g, (part) =>
      /^['"]/.test(part) ? part : part.toLowerCase().replace(/\s+/g, " "),
    )
    .trim();
}

/**
 * Whether `text` reads an amount or a position, as far as {@link classify}
 * can type it: the engine's `convert()` of one reads an amount
 * (`stock-null-price-dates.ts`, w31-routine/643).
 */
export function readsAmountOrPosition(text: string): boolean {
  const kind = classify(text);
  return kind === "amount" || kind === "position";
}

/** What a key expression reads, as far as its grouping is concerned. */
function classify(text: string, depth = 0): Kind {
  const expr = text.trim().toLowerCase();
  if (expr === "" || depth > 20) return "unknown";
  if (/^'[^']*'$|^"[^"]*"$/.test(expr)) return "scalar";
  if (/^\d+$/.test(expr)) return "int";
  if (/^(?:\d+\.\d*|\.\d+)$/.test(expr)) return "number";
  const inner = unwrapped(expr);
  if (inner !== undefined) return classify(inner, depth + 1);
  const terms = arithmeticTerms(expr);
  if (terms !== undefined) {
    const kinds = terms.terms.map((term) => classify(term, depth + 1));
    if (kinds.some((kind) => kind !== "number" && kind !== "int")) {
      return "unknown";
    }
    return kinds.includes("number") || terms.divides ? "number" : "int";
  }
  if (expr.startsWith("-") || expr.startsWith("+")) {
    const operand = classify(expr.slice(1), depth + 1);
    return operand === "number" || operand === "int" ? operand : "unknown";
  }
  const call = parseCall(expr);
  if (call !== undefined) return classifyCall(call.head, call.args, depth);
  if (NUMBER_COLUMNS.has(expr)) return "number";
  if (AMOUNT_COLUMNS.has(expr)) return "amount";
  if (expr === "position") return "position";
  if (SCALAR_COLUMNS.has(expr)) return "scalar";
  return "unknown";
}

function classifyCall(head: string, args: string[], depth: number): Kind {
  if (AGGREGATES.has(head)) return "aggregate";
  if (NUMBER_CALLS.has(head)) return "number";
  if (NUMBER_PRESERVING.has(head)) {
    const operand = classify(args[0] ?? "", depth + 1);
    return operand === "number" || operand === "int" ? operand : "unknown";
  }
  if (head === "neg" || head === "possign") {
    const expectedArity = head === "neg" ? 1 : 2;
    if (
      args.length !== expectedArity ||
      args.some((arg) => arg.trim() === "")
    ) {
      return "unknown";
    }
    const operand = classify(args[0] ?? "", depth + 1);
    return operand === "number" || operand === "int" || operand === "amount"
      ? operand
      : "unknown";
  }
  if (AMOUNT_OF_POSITION.has(head)) {
    return args.length === 1 &&
      classify(args[0] ?? "", depth + 1) === "position"
      ? "amount"
      : "unknown";
  }
  if (head === "value") {
    return (args.length === 1 || args.length === 2) &&
      args.every((arg) => arg.trim() !== "") &&
      classify(args[0] ?? "", depth + 1) === "position"
      ? "amount"
      : "unknown";
  }
  if (head === "convert") {
    if (
      (args.length !== 2 && args.length !== 3) ||
      args.some((arg) => arg.trim() === "")
    ) {
      return "unknown";
    }
    const operand = classify(args[0] ?? "", depth + 1);
    return operand === "position" || operand === "amount"
      ? "amount"
      : "unknown";
  }
  if (INT_FUNCTIONS.has(head)) return "int";
  if (
    STR_FUNCTIONS.has(head) ||
    DATE_FUNCTIONS.has(head) ||
    BOOL_FUNCTIONS.has(head)
  ) {
    return "scalar";
  }
  return "unknown";
}

/** The inside of one pair of parentheses around the whole text. */
function unwrapped(expr: string): string | undefined {
  if (!expr.startsWith("(")) return undefined;
  return closingParen(expr, 0) === expr.length - 1
    ? expr.slice(1, -1)
    : undefined;
}

/** The index of the `)` closing the `(` at `open`, outside quotes, or -1. */
function closingParen(expr: string, open: number): number {
  let depth = 0;
  let quote: string | undefined;
  for (let i = open; i < expr.length; i += 1) {
    const ch = expr[i] as string;
    if (quote !== undefined) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** A call spanning the whole text: its lowercased name and arguments. */
function parseCall(expr: string): { head: string; args: string[] } | undefined {
  const head = /^([a-z_]\w*)\s*\(/.exec(expr);
  if (head === null) return undefined;
  const open = head[0].length - 1;
  if (closingParen(expr, open) !== expr.length - 1) return undefined;
  return {
    head: head[1] as string,
    args: splitOutside(expr.slice(open + 1, -1), new Set([","])).parts,
  };
}

/**
 * The terms of a top-level `+ - * / %` chain, or `undefined` when there is no
 * binary operator. A sign at the start or after another operator is unary.
 */
function arithmeticTerms(
  expr: string,
): { terms: string[]; divides: boolean } | undefined {
  const split = splitOutside(expr, new Set(["+", "-", "*", "/", "%"]));
  if (split.operators.length === 0) return undefined;
  return { terms: split.parts, divides: split.operators.includes("/") };
}

/**
 * `expr` split at the given one-character operators outside quotes and
 * parentheses. A `+` or `-` with no operand before it is a sign, not an
 * operator.
 */
function splitOutside(
  expr: string,
  operators: ReadonlySet<string>,
): { parts: string[]; operators: string[] } {
  const parts: string[] = [];
  const found: string[] = [];
  let current = "";
  let depth = 0;
  let quote: string | undefined;
  for (const ch of expr) {
    if (quote !== undefined) {
      current += ch;
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    const sign =
      (ch === "+" || ch === "-") &&
      /(?:^|[-+*/%(,]|\b(?:and|or|not))\s*$/.test(current);
    if (depth === 0 && operators.has(ch) && !sign) {
      parts.push(current);
      found.push(ch);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return { parts, operators: found };
}
