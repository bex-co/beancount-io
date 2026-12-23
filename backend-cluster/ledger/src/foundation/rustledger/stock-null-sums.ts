import {
  applyEdits,
  callArgSpans,
  type Edit,
  lower,
  type Own,
  postingRowsOf,
  type Query,
  type ScopeIndex,
  scopeIndex,
  selectScopes,
  spanOf,
  subqueryColumn,
  subqueryOf,
  unwrappedSpan,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * BQL `sum()` of a group whose values are all NULL, read as stock reads it
 * (w31-routine/652).
 *
 * Stock beanquery 0.2.0 starts a sum from its type's zero and skips NULL, so
 * a group whose values are all NULL sums to `0` (a number) or to an empty
 * inventory (an amount, a position or an inventory). The pinned engine reads
 * NULL there, and the NULL spreads into arithmetic, `HAVING`, `ORDER BY` and
 * `coalesce()`: `HAVING sum(cost_number) = 0` matched none of the accounts
 * held without a cost, which stock lists.
 *
 * So each `sum(x)` whose argument this reads as a number or an amount,
 * position or inventory that can be NULL on a row runs as
 * `coalesce(sum(x), Z)`, where `Z` is the zero over the same rows:
 * `sum(0)`, or `sum(convert(0.0, 'USD'))` for an inventory (the engine keeps no
 * position of a zero amount, so it reads an empty inventory). The engine's
 * `sum()` over no rows is NULL, and so is `Z`'s, so a query with no rows
 * answers as before (the README's "over no rows" entry). Where `sum(x)`
 * reads a value, `coalesce()` keeps it as it is.
 *
 * A sum stays as written when its argument cannot read NULL (`number`,
 * `position`, `units(position)`, a literal) or when this cannot tell what it
 * reads: a metadata value, `CASE`, a comparison, a dotted name, another
 * table's column, an aggregate in a subquery, a window `OVER (…)`, a `DISTINCT`
 * argument. Columns read as on postings, with `cost_number`, `cost_date` and
 * `price` the ones a posting may leave NULL; a subquery's column reads as the
 * expression the subquery gives it.
 *
 * The query path runs this on the text it hands the engine and on the text
 * it runs again when that fails; the column names come from the query as
 * written. The BQL oracle pins the answers (`scripts/bql-oracle/`, `source:
 * w31-routine/652`), and `verify:rustledger` fails once the raw engine reads
 * the zero itself: this can go then.
 */
export function withStockNullSums(query: string): string {
  if (!SUM_CALL.test(query)) return query;
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");
  const reader = new Reader({ scopes: selectScopes(significant), significant });
  const edits: Edit[] = [];
  for (const { own } of reader.query.scopes) {
    const scope = reader.scopeOf(own);
    if (scope.rows === "other") continue;
    for (const [at, head] of own.entries()) {
      if (!AGGREGATE_CLAUSES.has(head.clause) || lower(head.token) !== "sum") {
        continue;
      }
      const open = own[at + 1];
      if (open?.token.text !== "(" || open.rel !== head.rel) continue;
      if (own[at - 1]?.token.text === ".") continue;
      const close = scope.index.after[at + 1] as number;
      const end = own[close]?.token;
      if (end?.text !== ")" || lower(own[close + 1]?.token) === "over") {
        continue;
      }
      const args = callArgSpans(scope.index, at + 1, close);
      if (args.length !== 1) continue;
      const [lo, hi] = args[0] as [number, number];
      const arg = reader.read(scope, lo, hi, 0);
      if (arg === undefined || !arg.nullable || arg.kind === "scalar") continue;
      if (edits.length >= 2 * MAX_REWRITTEN) return query;
      edits.push(
        { start: head.token.start, end: head.token.start, text: "coalesce(" },
        { start: end.end, end: end.end, text: `, ${ZERO[arg.kind]})` },
      );
    }
  }
  return applyEdits(query, edits);
}

/** A `sum(` anywhere in the text, so a query without one is read no further. */
const SUM_CALL = /\bsum\s*\(/i;

/** The clauses an aggregate is computed in. */
const AGGREGATE_CLAUSES: ReadonlySet<string> = new Set([
  "select",
  "having",
  "order",
]);

/** The most sums one text has rewritten: each adds about twenty characters. */
const MAX_REWRITTEN = 4096;

/** How deep the reading follows parentheses, calls and subqueries. */
const MAX_DEPTH = 64;

/**
 * What an expression reads, as far as its sum is concerned: a number, an
 * amount, position or inventory (each sums to an inventory), or another
 * scalar (a string or a date, read only for the calls that take one), and
 * whether it can read NULL on a row.
 */
type Kind = "number" | "inventory" | "scalar";
type Read = { kind: Kind; nullable: boolean };

/** The zero of a sum of each kind, over the same rows: NULL over none. */
const ZERO: Record<"number" | "inventory", string> = {
  number: "sum(0)",
  inventory: "sum(convert(0.0, 'USD'))",
};

const read = (kind: Kind, nullable: boolean): Read => ({ kind, nullable });

/** The postings columns this reads, as stock types them. */
const POSTING_COLUMNS: ReadonlyMap<string, Read> = new Map([
  ["number", read("number", false)],
  ["cost_number", read("number", true)],
  ["year", read("number", false)],
  ["month", read("number", false)],
  ["day", read("number", false)],
  ["lineno", read("number", false)],
  ["position", read("inventory", false)],
  ["weight", read("inventory", false)],
  ["balance", read("inventory", false)],
  ["price", read("inventory", true)],
  ["date", read("scalar", false)],
  ["cost_date", read("scalar", true)],
  ["account", read("scalar", false)],
  ["currency", read("scalar", false)],
  ["cost_currency", read("scalar", true)],
]);

/** Calls that read a number whatever they are given, NULL for a NULL. */
const NUMBER_CALLS: ReadonlySet<string> = new Set([
  "number",
  "decimal",
  "int",
  "safediv",
  "year",
  "month",
  "day",
  "length",
  "date_diff",
]);

/** Calls that read the kind of their first argument. */
const KIND_PRESERVING: ReadonlySet<string> = new Set(["abs", "neg", "round"]);

/** Calls that read an amount or an inventory, NULL for a NULL first argument. */
const INVENTORY_CALLS: ReadonlySet<string> = new Set([
  "units",
  "cost",
  "value",
  "convert",
]);

/** Arithmetic operators: a `+` or `-` with no operand before it is a sign. */
const ARITHMETIC: ReadonlySet<string> = new Set(["+", "-", "*", "/", "%"]);

/** One SELECT, the table its rows come from, and its parenthesis index. */
type Scope = {
  own: Own[];
  rows: ReturnType<typeof postingRowsOf>;
  index: ScopeIndex;
};

/** Reads expressions of one query, each subquery column once. */
class Reader {
  private readonly scopes = new Map<Own[], Scope>();
  private readonly columns = new Map<Own[], Map<string, Read | undefined>>();

  constructor(readonly query: Query) {}

  scopeOf(own: Own[]): Scope {
    let scope = this.scopes.get(own);
    if (scope === undefined) {
      scope = {
        own,
        rows: postingRowsOf(own, this.query.significant),
        index: scopeIndex(own),
      };
      this.scopes.set(own, scope);
    }
    return scope;
  }

  /** What `own[lo, hi)` reads in `scope`, if this can tell. */
  read(scope: Scope, lo: number, hi: number, depth: number): Read | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const { own, index } = scope;
    [lo, hi] = unwrappedSpan(own, index.after, lo, hi);
    if (lo >= hi) return undefined;
    // The terms of the top-level arithmetic, each after its signs.
    const terms: [number, number][] = [];
    let start = lo;
    let operand = false;
    for (let at = lo; at < hi; at += 1) {
      const { token } = own[at] as Own;
      if (token.text === "(") {
        at = index.after[at] as number;
        operand = true;
      } else if (token.kind === "other" && ARITHMETIC.has(token.text)) {
        if (operand) {
          terms.push([start, at]);
          start = at + 1;
        } else if (at === start && (token.text === "-" || token.text === "+")) {
          start = at + 1;
        } else {
          return undefined;
        }
        operand = false;
      } else if (
        token.kind === "string" ||
        (token.kind === "word" && !NOT_OPERANDS.has(lower(token))) ||
        (token.kind === "other" && /^\d/.test(token.text))
      ) {
        operand = true;
      } else {
        return undefined;
      }
    }
    if (terms.length === 0) {
      if (start === lo) return this.primary(scope, lo, hi, depth);
      const signed = this.read(scope, start, hi, depth + 1);
      return signed?.kind === "scalar" ? undefined : signed;
    }
    terms.push([start, hi]);
    let nullable = false;
    for (const [from, to] of terms) {
      const term = this.read(scope, from, to, depth + 1);
      if (term?.kind !== "number") return undefined;
      nullable ||= term.nullable;
    }
    return read("number", nullable);
  }

  /** A literal, a column or a call. */
  private primary(
    scope: Scope,
    lo: number,
    hi: number,
    depth: number,
  ): Read | undefined {
    const { own, index } = scope;
    const head = (own[lo] as Own).token;
    if (hi - lo === 1) {
      if (head.kind === "string") return read("scalar", false);
      if (head.kind === "other") return read("number", false);
      return this.column(scope, lower(head), depth);
    }
    if (
      head.kind !== "word" ||
      own[lo + 1]?.token.text !== "(" ||
      index.after[lo + 1] !== hi - 1
    ) {
      return undefined;
    }
    const spans = callArgSpans(index, lo + 1, hi - 1);
    if (spans.some(([from, to]) => from >= to)) return undefined;
    // Each argument is read once, however many times the call asks.
    const args = spans.map(([from, to]) => {
      let value: Read | undefined | null = null;
      return () => {
        if (value === null) value = this.read(scope, from, to, depth + 1);
        return value;
      };
    });
    return callRead(lower(head), args);
  }

  /** What the column `name` reads on the rows of `scope`. */
  private column(scope: Scope, name: string, depth: number): Read | undefined {
    if (scope.rows === "default" || scope.rows === "postings") {
      return POSTING_COLUMNS.get(name);
    }
    if (scope.rows !== "subquery" || depth > MAX_DEPTH) return undefined;
    let known = this.columns.get(scope.own);
    if (known === undefined) {
      known = new Map();
      this.columns.set(scope.own, known);
    }
    if (known.has(name)) return known.get(name);
    known.set(name, undefined);
    let found: Read | undefined;
    const inner = subqueryOf(this.query, scope.own);
    if (inner !== undefined) {
      const innerScope = this.scopeOf(inner);
      const value = subqueryColumn(inner, name, this.query);
      if (value === "passed") {
        found = this.column(innerScope, name, depth + 1);
      } else if (value !== undefined) {
        const span = spanOf(inner, value);
        if (span !== undefined) {
          found = this.read(innerScope, span[0], span[1], depth + 1);
        }
      }
    }
    known.set(name, found);
    return found;
  }
}

/** What a call reads, from the readings of its arguments. */
function callRead(
  name: string,
  args: (() => Read | undefined)[],
): Read | undefined {
  const [first] = args;
  if (first === undefined) return undefined;
  if (name === "getprice") return read("number", true);
  // Of a position in another currency it reads NULL.
  if (name === "filter_currency") return read("inventory", true);
  if (NUMBER_CALLS.has(name)) {
    const nullable = args.some((arg) => arg()?.nullable ?? true);
    return read("number", nullable);
  }
  if (KIND_PRESERVING.has(name)) {
    const value = first();
    if (value === undefined || value.kind === "scalar") return undefined;
    const nullable = args.some((arg) => arg()?.nullable ?? true);
    return read(value.kind, nullable);
  }
  if (INVENTORY_CALLS.has(name)) {
    return read("inventory", first()?.nullable ?? true);
  }
  if (name === "coalesce") {
    const values = args.map((arg) => arg());
    const kind = values[0]?.kind;
    if (values.some((value) => value === undefined || value.kind !== kind)) {
      return undefined;
    }
    return read(
      kind as Kind,
      values.every((value) => value?.nullable),
    );
  }
  return undefined;
}

/** Words that are never a name or a call: literals and keywords. */
const NOT_OPERANDS: ReadonlySet<string> = new Set([
  "null",
  "true",
  "false",
  "select",
  "distinct",
  "all",
  "from",
  "where",
  "group",
  "order",
  "by",
  "having",
  "pivot",
  "limit",
  "and",
  "or",
  "not",
  "in",
  "is",
  "like",
  "between",
  "as",
  "asc",
  "desc",
  "case",
  "when",
  "then",
  "else",
  "end",
  "over",
]);
