import {
  applyEdits,
  callOf,
  columnName,
  type Edit,
  isWildcardItem,
  lower,
  type Own,
  type Query,
  selectItems,
  selectScopes,
  subqueryOf,
  tableStarHas,
  unwrapped,
} from "./bql-select-scopes";
import { type Token, tokenize } from "./bql-tokens";
import { classifyOperand } from "./mixed-comparison-guard";

/**
 * BQL metadata compared with a value of another type, converted as stock
 * converts it (w31-routine/372).
 *
 * Stock beanquery 0.2.0 types every metadata read as `object`: `meta(key)`,
 * `entry_meta(key)`, `any_meta(key)`, `open_meta(account, key)`,
 * `commodity_meta(currency, key)` and `currency_meta(…)`, `getitem(dict,
 * key)` and `dict['key']`. When a comparison (`=`, `!=`, `<`, `<=`, `>`,
 * `>=`, `~`, `!~`) meets an `object` operand and a typed one, its compiler
 * (`_binaryop`) converts the `object` side with the typed side's cast and
 * compares again: `str()` for a string, `decimal()` for a number (an integer
 * too), `date()` for a date. So with `check: 1234`, `entry_meta('check') =
 * '1234'` runs as `str(entry_meta('check')) = '1234'`, and with `num: "12"`,
 * `entry_meta('num') > 10` as `decimal(entry_meta('num')) > 10`. Each cast
 * reads a value it cannot convert as NULL, so that row drops out.
 * rustledger 0.24.0 keeps the value's own type and converts nothing: `=`
 * read false, `!=` true, and `<` and `~` were refused with a type error.
 *
 * The comparison runs with the conversion written out, in every clause and
 * in `JOURNAL` and `BALANCES`, when one operand is a metadata read (or a
 * subquery column that is one) and the other resolves through w23-routine/132's
 * classifier (`classifyOperand`) to:
 *
 * - **a string** (any of the eight operators): `str(m)`. The engine's
 *   `str()` prints a number as written (`12.50`), a date as `2026-09-15`, a
 *   boolean as `TRUE`, an amount as `12.50 USD`, and NULL as NULL, as
 *   stock's does.
 * - **a number** (all but `~` and `!~`): `decimal(grep(NUMBER, str(m)))`.
 *   The engine's `decimal()` refuses text it cannot read (`'abc'`) where
 *   stock's reads NULL, so only a plain decimal numeral of up to 28 integer
 *   digits reaches it; anything else reads NULL, as in stock.
 * - **a date** (all but `~` and `!~`): `grep(DATE, str(m))` against the date
 *   as text, a literal quoted (`'2026-09-15'`) and anything else in `str()`.
 *   The engine's `date()` refuses NULL and unreadable text where stock's
 *   reads NULL, and the engine has no `CASE` to keep them from it. A calendar
 *   `YYYY-MM-DD` date (`0001-01-01`–`9999-12-31`, respecting month lengths and
 *   Gregorian leap years) sorts as its text does, so the comparison is the
 *   same; any other value (including impossible dates like `'2026-02-31'`)
 *   reads NULL.
 *
 * Left as written: a comparison whose other side is a boolean or NULL
 * (stock refuses `equal(bool, bool)` and `equal(object, NULL)`) or another
 * metadata read (`equal(object, object)`), whose other side does not
 * resolve, whose metadata read is inside a larger expression, and `IN`,
 * `BETWEEN` and `ANY`/`ALL` forms (stock converts nothing there either).
 *
 * The engine's `grep()` compiles its pattern for every row that holds the
 * key (about 15 µs each); a string comparison costs nothing extra. The
 * engine's query path runs this before its other rewrites, and their retry
 * as written keeps it. An unaliased comparison keeps its column name. The
 * BQL oracle pins the answers against stock (`scripts/bql-oracle/`, `source:
 * w31-routine/372`). Remove this once the engine converts as stock does:
 * `verify:rustledger` checks the raw engine and fails when it does.
 */

/** Metadata reads of one argument: the key. */
const KEY_READS: ReadonlySet<string> = new Set([
  "meta",
  "entry_meta",
  "any_meta",
]);

/** Metadata reads of two arguments: what holds the metadata, then the key. */
const PAIR_READS: ReadonlySet<string> = new Set([
  "open_meta",
  "commodity_meta",
  "currency_meta",
  "getitem",
]);

/** Words that end an operand: clauses, logic and the other predicates. */
const KEYWORDS: ReadonlySet<string> = new Set([
  "select",
  "distinct",
  "all",
  "any",
  "from",
  "where",
  "group",
  "by",
  "having",
  "order",
  "pivot",
  "limit",
  "and",
  "or",
  "not",
  "as",
  "asc",
  "desc",
  "on",
  "in",
  "is",
  "between",
  "like",
]);

/** The characters comparison operators are written with. */
const OPERATOR_CHARS: ReadonlySet<string> = new Set(["=", "<", ">", "!", "~"]);

/**
 * A decimal numeral stock's `decimal()` and the engine's read alike: at most
 * 28 integer digits, the most the engine's decimal always holds.
 */
const NUMBER = "^[+-]?([0-9]{1,28}([.][0-9]*)?|[.][0-9]+)$";

/** A valid four-digit Gregorian year (`0001`–`9999`, matching Python's `datetime.date`). */
const YEAR = "(?:000[1-9]|00[1-9][0-9]|0[1-9][0-9]{2}|[1-9][0-9]{3})";

/** Two digits forming a nonzero multiple of 4 (`04`–`96`). */
const MULT4 = "(?:0[48]|[2468][048]|[13579][26])";

/**
 * A calendar `YYYY-MM-DD` date (`0001-01-01`–`9999-12-31`, respecting month
 * lengths and Gregorian leap years), the text stock's `date()` and `str()`
 * share (w31-routine/615).
 */
const DATE = `^(?:${YEAR}-(?:(?:0[1-9]|1[0-2])-(?:0[1-9]|1[0-9]|2[0-8])|(?:0[13-9]|1[0-2])-(?:29|30)|(?:0[13578]|1[02])-31)|(?:[0-9]{2}${MULT4}|${MULT4}00)-02-29)$`;

/** A date literal as stock's lexer reads one. */
const DATE_LITERAL = /^\d{4}-\d{2}-\d{2}$/;

/** The rows this statement reads without a SELECT (`JOURNAL`, `BALANCES`). */
const STATEMENT: Token = { kind: "word", text: "select", start: 0, end: 0 };

/**
 * `query` with each comparison of a metadata read and a typed value written
 * with stock's conversion (see the module comment).
 */
export function withStockMetaComparisons(query: string): string {
  if (!/meta|getitem|\[/i.test(query)) return query;
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");
  const statement = significant.some((token) => lower(token) === "select")
    ? significant
    : [STATEMENT, ...significant];
  const scopes = selectScopes(statement);
  const parsed: Query = { scopes, significant: statement };
  const shadowed = new Set(
    significant.flatMap((token, at) =>
      lower(token) === "as" && significant[at + 1]?.kind === "word"
        ? [lower(significant[at + 1])]
        : [],
    ),
  );
  const edits: Edit[] = [];
  for (const chain of bottomUpSubqueryChains(parsed)) {
    let liveMeta = new Set<string>();
    let exportedCols = new Set<string>();
    let baseStarScope: Own[] | undefined;
    for (let i = 0; i < chain.length; i += 1) {
      const own = chain[i] as Own[];
      const reads = (expr: Own[]): boolean => {
        const body = unwrapped(expr);
        if (isDirectMetadataRead(body)) return true;
        const name = bareWord(body);
        return name !== undefined && liveMeta.has(name);
      };
      for (let at = 0; at < own.length; at += 1) {
        const operator = operatorAt(own, at);
        if (operator === undefined) continue;
        const rel = (own[at] as Own).rel;
        const left = operandBefore(own, at, rel);
        const right = operandAfter(own, operator.last + 1, rel);
        if (left.length === 0 || right.length === 0) continue;
        const [onLeft, onRight] = [reads(left), reads(right)];
        if (onLeft === onRight) continue;
        const [read, other] = onLeft ? [left, right] : [right, left];
        const kind = classifyOperand(
          operandText(query, unwrapped(other)),
          shadowed,
        );
        edits.push(...conversion(read, other, kind, operator.text));
        at = operator.last;
      }
      if (i + 1 < chain.length) {
        ({ liveMeta, exportedCols, baseStarScope } = nextScopeColumns(
          own,
          statement,
          i > 0,
          liveMeta,
          exportedCols,
          baseStarScope,
          reads,
        ));
      }
    }
  }
  return applyEdits(query, edits);
}

/** The edits that convert `read` as stock does for a `kind` other side. */
function conversion(
  read: Own[],
  other: Own[],
  kind: ReturnType<typeof classifyOperand>,
  operator: string,
): Edit[] {
  const matches = operator === "~" || operator === "!~";
  if (kind === "str") return wrap(read, "str(", ")");
  if (matches) return [];
  if (kind === "number") {
    return wrap(read, `decimal(grep('${NUMBER}', str(`, ")))");
  }
  if (kind !== "date") return [];
  const literal = unwrapped(other);
  const text = literal.map(({ token }) => token.text).join("");
  const adjacent = literal.every(
    ({ token }, at) => at === 0 || literal[at - 1]?.token.end === token.start,
  );
  return [
    ...wrap(read, `grep('${DATE}', str(`, "))"),
    ...(adjacent && DATE_LITERAL.test(text)
      ? wrap(literal, "'", "'")
      : wrap(other, "str(", ")")),
  ];
}

/** Text inserted before and after an expression. */
function wrap(expr: Own[], before: string, after: string): Edit[] {
  const first = expr[0]?.token as Token;
  const last = expr[expr.length - 1]?.token as Token;
  return [
    { start: first.start, end: first.start, text: before },
    { start: last.end, end: last.end, text: after },
  ];
}

/**
 * Partitions `parsed.scopes` into disjoint `FROM (SELECT …)` chains ordered
 * bottom-up (innermost subquery first, outermost enclosing SELECT last), so
 * each scope's incoming metadata columns are known in O(1) per lookup without
 * recursion or quadratic re-walks (w31-routine/615).
 */
function bottomUpSubqueryChains(parsed: Query): Own[][][] {
  const childOf = new Map<Own[], Own[]>();
  const hasParent = new Set<Own[]>();
  for (const { own } of parsed.scopes) {
    const inner = subqueryOf(parsed, own);
    if (inner !== undefined && inner !== own && !hasParent.has(inner)) {
      childOf.set(own, inner);
      hasParent.add(inner);
    }
  }
  const chains: Own[][][] = [];
  const placed = new Set<Own[]>();
  for (const { own } of parsed.scopes) {
    if (hasParent.has(own)) continue;
    const chain: Own[][] = [];
    let current: Own[] | undefined = own;
    while (current !== undefined && !placed.has(current)) {
      placed.add(current);
      chain.push(current);
      current = childOf.get(current);
    }
    chain.reverse();
    chains.push(chain);
  }
  return chains;
}

/**
 * Propagates `liveMeta` (metadata-bearing output columns), `exportedCols`
 * (explicitly exported column names), and `baseStarScope` (underlying base
 * table when `*` reaches a table) across one SELECT scope in O(|selectItems|),
 * preserving BQL's last-wins rule for duplicate aliases, bare columns, and `*`.
 */
function nextScopeColumns(
  own: Own[],
  significant: Token[],
  hasSubquery: boolean,
  liveMeta: Set<string>,
  exportedCols: Set<string>,
  baseStarScope: Own[] | undefined,
  reads: (expr: Own[]) => boolean,
): {
  liveMeta: Set<string>;
  exportedCols: Set<string>;
  baseStarScope: Own[] | undefined;
} {
  const items = selectItems(own);
  let lastStar = -1;
  for (let at = 0; at < items.length; at += 1) {
    if (isWildcardItem(items[at]!)) lastStar = at;
  }

  if (lastStar === -1) {
    const nextMeta = new Set<string>();
    const nextExported = new Set<string>();
    for (const { expr, alias } of items) {
      if (alias !== undefined) {
        nextExported.add(alias);
        if (reads(expr)) nextMeta.add(alias);
        else nextMeta.delete(alias);
        continue;
      }
      const col = columnName(expr);
      if (col !== undefined) {
        nextExported.add(col);
        const bare = bareWord(unwrapped(expr));
        if (bare !== undefined && liveMeta.has(bare)) nextMeta.add(col);
        else nextMeta.delete(col);
      }
    }
    return {
      liveMeta: nextMeta,
      exportedCols: nextExported,
      baseStarScope: undefined,
    };
  }

  const beforeStar = new Map<string, boolean>();
  const afterStar = new Map<string, boolean>();
  for (let at = 0; at < items.length; at += 1) {
    if (at === lastStar) continue;
    const item = items[at]!;
    if (isWildcardItem(item)) continue;
    const target = at < lastStar ? beforeStar : afterStar;
    if (item.alias !== undefined) {
      target.set(item.alias, reads(item.expr));
      continue;
    }
    const col = columnName(item.expr);
    if (col !== undefined) {
      const bare = bareWord(unwrapped(item.expr));
      target.set(col, bare !== undefined && liveMeta.has(bare));
    }
  }

  const starExports = (name: string): boolean =>
    hasSubquery
      ? exportedCols.has(name) ||
        (baseStarScope !== undefined &&
          tableStarHas(baseStarScope, significant, name))
      : tableStarHas(own, significant, name);

  for (const [name, isMeta] of beforeStar) {
    if (isMeta && !liveMeta.has(name) && !starExports(name)) {
      liveMeta.add(name);
    }
  }
  for (const [name, isMeta] of afterStar) {
    if (isMeta) liveMeta.add(name);
    else liveMeta.delete(name);
  }

  if (!hasSubquery) {
    exportedCols = new Set<string>();
    baseStarScope = own;
  }
  for (const name of beforeStar.keys()) exportedCols.add(name);
  for (const name of afterStar.keys()) exportedCols.add(name);

  return { liveMeta, exportedCols, baseStarScope };
}

/** Whether an unwrapped expression directly reads one metadata value. */
function isDirectMetadataRead(body: Own[]): boolean {
  const call = callOf(body);
  if (call !== undefined) {
    const given = call.args.filter((arg) => arg.length > 0).length;
    if (KEY_READS.has(call.name)) return call.args.length === 1 && given === 1;
    return PAIR_READS.has(call.name) && call.args.length === 2 && given === 2;
  }
  const n = body.length;
  if (
    n >= 4 &&
    body[n - 1]?.token.text === "]" &&
    body[n - 2]?.token.kind === "string" &&
    body[n - 3]?.token.text === "["
  ) {
    const head = body.slice(0, n - 3);
    return (
      head.length % 2 === 1 &&
      head.every(({ token }, at) =>
        at % 2 === 0 ? token.kind === "word" : token.text === ".",
      )
    );
  }
  return false;
}

/** The bare lowercased identifier when `body` is a single word token. */
function bareWord(body: Own[]): string | undefined {
  return body.length === 1 && body[0]?.token.kind === "word"
    ? lower(body[0].token)
    : undefined;
}

/** The comparison operator that starts at `own[at]`, and its last token. */
function operatorAt(
  own: Own[],
  at: number,
): { text: string; last: number } | undefined {
  const token = own[at]?.token as Token;
  if (token.kind !== "other" || !OPERATOR_CHARS.has(token.text)) {
    return undefined;
  }
  const previous = own[at - 1]?.token;
  if (previous !== undefined && previous.end === token.start) {
    // The second character of a two-character operator, or a run stock
    // does not read (`==`, `<>`, `?~`).
    if (OPERATOR_CHARS.has(previous.text) || previous.text === "?") {
      return undefined;
    }
  }
  const next = own[at + 1]?.token;
  const joined =
    next !== undefined && next.start === token.end ? next.text : "";
  const pair = token.text + joined;
  if (pair === "!=" || pair === "<=" || pair === ">=" || pair === "!~") {
    return { text: pair, last: at + 1 };
  }
  if (OPERATOR_CHARS.has(joined) || token.text === "!") return undefined;
  return { text: token.text, last: at };
}

/** The operand that ends just before `own[at]`, `rel` parentheses deep. */
function operandBefore(own: Own[], at: number, rel: number): Own[] {
  let start = at;
  while (start > 0 && !endsOperand(own[start - 1] as Own, rel)) start -= 1;
  return own.slice(start, at);
}

/** The operand that starts at `own[at]`, `rel` parentheses deep. */
function operandAfter(own: Own[], at: number, rel: number): Own[] {
  let end = at;
  while (end < own.length && !endsOperand(own[end] as Own, rel)) end += 1;
  return own.slice(at, end);
}

/** Whether `entry` lies outside an operand `rel` parentheses deep. */
function endsOperand(entry: Own, rel: number): boolean {
  if (entry.rel < rel) return true;
  if (entry.rel > rel) return false;
  const { token } = entry;
  if (token.kind === "word") return KEYWORDS.has(lower(token));
  return (
    token.text === "," || token.text === ";" || OPERATOR_CHARS.has(token.text)
  );
}

/**
 * An operand's text as the classifier reads it: string literals as `''`, the
 * spacing as written, and a subquery's own text left out.
 */
function operandText(query: string, expr: Own[]): string {
  let text = "";
  expr.forEach(({ token }, at) => {
    const previous = expr[at - 1]?.token;
    if (previous !== undefined) {
      const gap = query.slice(previous.end, token.start);
      text += /^\s*$/.test(gap) ? gap : " ";
    }
    text += token.kind === "string" ? "''" : token.text;
  });
  return text;
}
