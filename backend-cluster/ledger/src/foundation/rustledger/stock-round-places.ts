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
  type Span,
  spanOf,
  subqueryColumn,
  subqueryOf,
  unwrappedSpan,
} from "./bql-select-scopes";
import { tokenize } from "./bql-tokens";

/**
 * BQL `round(x, n)` of a decimal with the `n` places stock gives it
 * (w31-routine/653).
 *
 * Stock beanquery 0.2.0's `round(x, n)` is Python's `round(Decimal, n)`,
 * which quantizes, so the result always carries `n` places:
 * `round(12.5, 2)` reads `12.50` and `round(6.75, 3)` reads `6.750`. The
 * pinned engine rounds a value with more places than `n` to `n` and keeps
 * one with fewer as it is, so it read `12.5` and `6.75`, and the places
 * carried into what was computed from them: `sum(round(x, 3)) * 2` read
 * `38.50` where stock reads `38.500`.
 *
 * The engine adds two decimals at the larger of their places, and adds to a
 * zero the other operand as it is, at those places, sign and all. So each
 * `round(x, n)` whose `x` stock types as a decimal runs as
 * `round(0.0000000000000000000000000000 + x, n)`: the same value at the
 * engine's 28 places, which it then rounds to `n`. A value too large for 28
 * places keeps the most it can hold; stock refuses one past its 28 digits.
 * `n` is a literal from 1 to {@link MAX_PLACES} or computed (an integer
 * argument `stock-integer-arguments.ts` reads, a column), whatever value it
 * reads: the engine reads a negative count the same either way. A literal
 * `0` and the one-argument form already answer no places, and a literal past
 * 28, which stock refuses, and a decimal count, which both refuse, stay as
 * written.
 *
 * `x` is a decimal when it is a decimal literal, `number` or `cost_number` of
 * a posting, a call of `number()`, `decimal()`, `safediv()` or `getprice()`,
 * `abs()`, `neg()`, `round()`, `sum()`, `min()`, `max()`, `first()`,
 * `last()` or `coalesce()` of a decimal, or arithmetic over numbers with a
 * decimal or a `/` in it; a subquery's column reads as the expression the
 * subquery gives it. An integer (`round(year, 2)`, `round(sum(year), 2)`),
 * which stock rounds to itself, and anything this cannot type (a metadata
 * value, another table's column, `CASE`, a comparison) stay as written.
 * Every clause a row's value is computed in is read: `SELECT`, `WHERE`,
 * `GROUP BY`, `HAVING` and `ORDER BY`.
 *
 * The engine's round of a value that rounds to zero is `0`, where stock
 * keeps the sign: `round(-0.4)` reads `-0` in stock (the README's "BQL
 * `round()` places"). The query path runs this on the text it hands the
 * engine and on the text it runs again when that fails; the column names
 * come from the query as written. The BQL oracle pins the answers
 * (`scripts/bql-oracle/`, `source: w31-routine/653`), and `verify:rustledger`
 * fails once the raw engine pads the places itself: this can go then.
 */
export function withStockRoundPlaces(query: string): string {
  if (!ROUND_CALL.test(query)) return query;
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");
  const reader = new Reader({ scopes: selectScopes(significant), significant });
  const edits: Edit[] = [];
  for (const { own } of reader.query.scopes) {
    const scope = reader.scopeOf(own);
    for (const [at, head] of own.entries()) {
      if (!ROUNDED_CLAUSES.has(head.clause) || lower(head.token) !== "round") {
        continue;
      }
      const open = own[at + 1];
      if (open?.token.text !== "(" || open.rel !== head.rel) continue;
      if (own[at - 1]?.token.text === ".") continue;
      const close = scope.index.after[at + 1] as number;
      if (own[close]?.token.text !== ")") continue;
      const args = callArgSpans(scope.index, at + 1, close);
      if (args.length !== 2) continue;
      const [value, places] = args as [Span, Span];
      if (!padsPlaces(reader, scope, places)) continue;
      if (reader.read(scope, value[0], value[1], 0) !== "decimal") continue;
      if (edits.length >= MAX_REWRITTEN) return query;
      const { start } = (own[value[0]] as Own).token;
      edits.push({ start, end: start, text: `${ZERO_AT_MOST_PLACES} + ` });
    }
  }
  return applyEdits(query, edits);
}

/** A `round(` anywhere in the text, so a query without one is read no further. */
const ROUND_CALL = /\bround\s*\(/i;

/** The clauses a row's value is computed in: not a `FROM` filter's entries. */
const ROUNDED_CLAUSES: ReadonlySet<string> = new Set([
  "select",
  "where",
  "group",
  "having",
  "order",
]);

/** The most places the engine's decimal holds, and stock's precision. */
const MAX_PLACES = 28;

/** A zero at {@link MAX_PLACES} places, as the engine reads the literal. */
const ZERO_AT_MOST_PLACES = `0.${"0".repeat(MAX_PLACES)}`;

/** The most calls one text has rewritten: each adds 33 characters. */
const MAX_REWRITTEN = 4096;

/** How deep the reading follows parentheses, calls and subqueries. */
const MAX_DEPTH = 64;

/**
 * Whether a count of places can give a value fewer places than stock's: a
 * literal from 1 to {@link MAX_PLACES}, or one computed that is no decimal,
 * which both refuse.
 */
function padsPlaces(reader: Reader, scope: Scope, [lo, hi]: Span): boolean {
  [lo, hi] = unwrappedSpan(scope.own, scope.index.after, lo, hi);
  if (lo >= hi) return false;
  const { text } = (scope.own[lo] as Own).token;
  if (hi - lo !== 1 || !/^\d+$/.test(text)) {
    return reader.read(scope, lo, hi, 0) !== "decimal";
  }
  const places = Number(text);
  return places >= 1 && places <= MAX_PLACES;
}

/** Stock's numbers: a `Decimal`, or an `int`, which it rounds to itself. */
type Kind = "decimal" | "int";

/** The postings columns that read a number, as stock types them. */
const POSTING_COLUMNS: ReadonlyMap<string, Kind> = new Map([
  ["number", "decimal"],
  ["cost_number", "decimal"],
  ["year", "int"],
  ["month", "int"],
  ["day", "int"],
  ["lineno", "int"],
]);

/** Calls stock types `Decimal` whatever they are given. */
const DECIMAL_CALLS: ReadonlySet<string> = new Set([
  "number",
  "decimal",
  "safediv",
  "getprice",
]);

/** Calls stock types `int` whatever they are given. */
const INTEGER_CALLS: ReadonlySet<string> = new Set([
  "int",
  "year",
  "month",
  "day",
  "length",
  "date_diff",
  "date_part",
  "count",
]);

/** Calls, aggregates among them, that read the kind of their first argument. */
const KIND_PRESERVING: ReadonlySet<string> = new Set([
  "abs",
  "neg",
  "round",
  "sum",
  "min",
  "max",
  "first",
  "last",
]);

/** Arithmetic operators: a `+` or `-` with no operand before it is a sign. */
const ARITHMETIC: ReadonlySet<string> = new Set(["+", "-", "*", "/", "%"]);

/** Words that are never a name or a call: literals and keywords. */
export const NOT_OPERANDS: ReadonlySet<string> = new Set([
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

/** One SELECT, the table its rows come from, and its parenthesis index. */
export type Scope = {
  own: Own[];
  rows: ReturnType<typeof postingRowsOf>;
  index: ScopeIndex;
};

/**
 * Reads the kind of number expressions of one query, each subquery column
 * once; `stock-zero-products.ts` types the factors of a product with it.
 */
export class Reader {
  private readonly scopes = new Map<Own[], Scope>();
  private readonly columns = new Map<Own[], Map<string, Kind | undefined>>();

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

  /** The kind of number `own[lo, hi)` reads in `scope`, if this can tell. */
  read(scope: Scope, lo: number, hi: number, depth: number): Kind | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const { own, index } = scope;
    [lo, hi] = unwrappedSpan(own, index.after, lo, hi);
    if (lo >= hi) return undefined;
    // The terms of the top-level arithmetic, each after its signs.
    const terms: Span[] = [];
    let divides = false;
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
          divides ||= token.text === "/";
        } else if (at === start && (token.text === "-" || token.text === "+")) {
          start = at + 1;
        } else {
          return undefined;
        }
        operand = false;
      } else if (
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
      return this.read(scope, start, hi, depth + 1);
    }
    terms.push([start, hi]);
    // Stock divides into a decimal, and adds an integer to one as a decimal.
    let kind: Kind = divides ? "decimal" : "int";
    for (const [from, to] of terms) {
      const term = this.read(scope, from, to, depth + 1);
      if (term === undefined) return undefined;
      if (term === "decimal") kind = "decimal";
    }
    return kind;
  }

  /** A literal, a column or a call. */
  private primary(
    scope: Scope,
    lo: number,
    hi: number,
    depth: number,
  ): Kind | undefined {
    const { own, index } = scope;
    const head = (own[lo] as Own).token;
    if (hi - lo === 1) {
      if (head.kind === "word") return this.column(scope, lower(head), depth);
      if (/^\d+$/.test(head.text)) return "int";
      return /^\d+\.\d*$/.test(head.text) ? "decimal" : undefined;
    }
    if (
      head.kind !== "word" ||
      own[lo + 1]?.token.text !== "(" ||
      index.after[lo + 1] !== hi - 1
    ) {
      return undefined;
    }
    const name = lower(head);
    if (DECIMAL_CALLS.has(name)) return "decimal";
    if (INTEGER_CALLS.has(name)) return "int";
    const spans = callArgSpans(index, lo + 1, hi - 1);
    const argument = ([from, to]: Span) =>
      this.read(scope, from, to, depth + 1);
    if (KIND_PRESERVING.has(name)) return argument(spans[0] as Span);
    if (name !== "coalesce") return undefined;
    const kinds = new Set(spans.map(argument));
    return kinds.size === 1 ? [...kinds][0] : undefined;
  }

  /** The kind of number the column `name` reads on the rows of `scope`. */
  private column(scope: Scope, name: string, depth: number): Kind | undefined {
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
    let found: Kind | undefined;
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
