import type { QueryResult } from "@rustledger/wasm";
import { tokenize as bqlTokens } from "./bql-tokens";
import { FROM_FILTER_WORDS, TABLE_COLUMNS } from "./stock-table-columns";

/**
 * Unknown names masked by empty input (w23-routine/135, w31-routine/521).
 *
 * rustledger 0.24.0 resolves SELECT-list/WHERE/GROUP-BY/ORDER-BY names
 * lazily at row-evaluation time, so any query whose input is empty
 * succeeds even when it names a function or column that does not exist
 * — `SELECT nosuchfn(payee) … WHERE FALSE` or `FROM year = 1999` returns
 * clean `[]` with a fabricated `str`/`unknown` dtype — while stock
 * beanquery 0.2.0 refuses at compile time. HAVING and PIVOT resolve
 * eagerly, and LIMIT-0 still errors (resolution runs pre-LIMIT), so only
 * value-clause names over filtered-out input mask.
 *
 * The fix is a probe, not a resolver: when a query comes back clean
 * with zero rows — or one row carrying an aggregate, which collapses
 * emptiness into `[0]`/`[null]` — and it has a postings `FROM` entry
 * filter/window or a `WHERE` to defeat, the same query runs again with
 * every postings `FROM` scope window (`OPEN ON …`, `CLOSE [ON …]`)
 * dropped, every postings `FROM` entry filter and `WHERE` (all depths)
 * widened to `((…)) OR TRUE`, and `LIMIT 1` appended for `SELECT`
 * statements only (never `BALANCES`/`JOURNAL`, which reject `LIMIT`).
 * Explicit named tables (`FROM postings`, `FROM balances`, `FROM
 * #entries`, `FROM "balances"`) and derived-table subqueries (`FROM
 * (SELECT …)`) stay intact so table-specific columns resolve against the
 * right table, while inner `FROM` filters/windows and `WHERE`s inside
 * subqueries are still defeated. Fed rows, the engine's own resolver
 * reports the bad name; only a name-shaped failure (`no function
 * matches`, `not found`) is adopted, so a value-typed probe error can
 * never refuse a good query, and the probe's error carries no rows and
 * no fabricated dtype. A throwing probe abstains.
 *
 * Since 0.25 the engine also skips the right side of an `AND` or `OR` the
 * left side decides, as stock does (w6/037), so `WHERE account = 'none' AND
 * nosuchcol = 1` masks the name on every row. The probe joins the operands
 * with `AND FALSE OR` instead, which evaluates each of them. An answer of
 * several rows is not probed: a name skipped on every row decides none of
 * them (`WHERE TRUE OR nosuchcol = 1`).
 *
 * Deliberately uncovered: empty tables (nothing feeds the probe),
 * overload mismatches the engine reports as value errors (`UPPER
 * expects a string` — row-dependent, unlike resolution), and a probe
 * row-error that fires ahead of the name error. Remove once the engine
 * resolves names before evaluating rows; the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const NAME_ERROR = /no function matches|not found/i;
const AGGREGATE_CALL = /\b(?:count|sum|avg|min|max|first|last)\s*\(/i;
const TRAILING_TERMINATOR = /;\s*$/;
const CLAUSE_WORD = /^(?:group|order|limit|having|pivot)$/i;
const IDENT = /[A-Za-z_][\w$]*/y;
const DATE_LITERAL = /\d+-\d+-\d+(?![A-Za-z0-9_-])/y;
const EXPRESSION_START =
  /(?:[=!<>~+\-*/%[]|(?:AND|OR|IN|IS|NOT|BETWEEN)(?![A-Za-z0-9_$]))/iy;
const POSTINGS_COLUMNS = TABLE_COLUMNS.get("postings");

type StatementKind = "select" | "balances" | "journal";

export function unresolvedNameError(
  query: string,
  result: QueryResult,
  run: (query: string) => QueryResult,
): QueryResult | undefined {
  if (result.errors.some((error) => error.severity === "error")) {
    return undefined;
  }
  if (result.rows.length > 1) return undefined;
  if (result.rows.length === 1 && !hasAggregateCall(query)) return undefined;
  const probe = buildResolutionProbe(query);
  if (probe === undefined) return undefined;
  let probed: QueryResult;
  try {
    probed = run(probe);
  } catch {
    return undefined;
  }
  const failure = probed.errors.find((error) => error.severity === "error");
  if (failure === undefined || !NAME_ERROR.test(failure.message)) {
    return undefined;
  }
  return probed;
}

/**
 * The query with every postings `FROM` entry filter/window and `WHERE`
 * defeated to match all rows and every `AND`/`OR` operand evaluated, or
 * `undefined` when it has none of these (names over unfiltered input
 * already resolved, and empty tables stay masked).
 */
export function buildResolutionProbe(query: string): string | undefined {
  const written = query.replace(TRAILING_TERMINATOR, "");
  const stripped = withEveryOperandEvaluated(written);
  const statement = leadingStatement(stripped);
  const tokens = tokenize(stripped);
  const fromEnds = mapFromClauseEnds(tokens);
  let out = "";
  let cursor = 0;
  let changed = stripped !== written;
  const open: number[] = [];
  const flush = (to: number): void => {
    out += stripped.slice(cursor, to);
    cursor = to;
  };
  const closeTo = (depth: number): void => {
    while (open.length > 0 && (open[open.length - 1] as number) >= depth) {
      open.pop();
      out += ")) OR TRUE ";
    }
  };
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const token = tokens[idx] as ProbeToken;
    if (token.kind === "from") {
      const endToken =
        fromEnds.get(idx) ?? (tokens[tokens.length - 1] as ProbeToken);
      const owner: StatementKind | undefined =
        token.depth === 0 ? statement : "select";
      const action = classifyFrom(stripped, token.end, endToken.start, owner);
      if (action.kind === "drop") {
        const wsAfter = skipWhitespace(stripped, action.windowEnd);
        const dropAtBoundary =
          wsAfter === endToken.start &&
          (endToken.kind === "end" || endToken.kind === "close");
        const dropStart = dropAtBoundary
          ? Math.max(cursor, skipBackWhitespace(stripped, token.start))
          : token.start;
        const dropEnd = dropAtBoundary
          ? endToken.start
          : token.start > 0 && /\s/.test(stripped[token.start - 1] as string)
            ? wsAfter
            : action.windowEnd;
        flush(dropStart);
        cursor = dropEnd;
        changed = true;
      } else if (action.kind === "widen") {
        flush(token.end);
        out += " ((";
        cursor = action.exprStart;
        open.push(token.depth);
        changed = true;
      }
    } else if (token.kind === "where") {
      flush(token.start);
      closeTo(token.depth);
      flush(token.end);
      out += " ((";
      open.push(token.depth);
      changed = true;
    } else {
      flush(token.start);
      if (token.kind === "end") closeTo(0);
      else closeTo(token.depth);
    }
  }
  if (!changed) return undefined;
  flush(stripped.length);
  out = out.trimEnd();
  if (statement === "select" && !hasTopLevelLimit(tokens)) out += " LIMIT 1";
  return out;
}

/**
 * `a AND b` and `a OR b` as `a AND FALSE OR b`: never true on the left, so the
 * engine always evaluates the right. `AND` binds tighter than `OR`, so a chain
 * needs no parentheses. The `AND` of a `BETWEEN` stays.
 */
function withEveryOperandEvaluated(query: string): string {
  const tokens = bqlTokens(query);
  if (tokens === undefined) return query;
  // For each open parenthesis, whether a BETWEEN waits for its AND.
  const between = [false];
  let previous = "";
  let inComment = false;
  let out = "";
  for (const [at, token] of tokens.entries()) {
    let text = token.text;
    if (inComment) {
      inComment = !(text === "/" && tokens[at - 1]?.text === "*");
    } else if (text === "/" && tokens[at + 1]?.text === "*") {
      inComment = true;
    } else if (token.kind !== "space") {
      const word = text.toLowerCase();
      if (word === "(") between.push(false);
      else if (word === ")" && between.length > 1) between.pop();
      else if (word === "between") between[between.length - 1] = true;
      else if (word === "and" && between.at(-1) === true) {
        between[between.length - 1] = false;
      } else if ((word === "and" || word === "or") && previous !== "as") {
        text = "AND FALSE OR";
      }
      previous = word;
    }
    out += text;
  }
  return out;
}

type ProbeToken = {
  kind: "from" | "where" | "clause" | "close" | "end";
  start: number;
  end: number;
  depth: number;
  word: string;
};

type FromAction =
  | { kind: "keep" }
  | { kind: "drop"; windowEnd: number }
  | { kind: "widen"; exprStart: number };

/**
 * FROM/WHERE/clause/close tokens outside strings and comments, each with
 * its paren depth, plus one end token. Words immediately following `AS`
 * are aliases, not clauses. Words that are none of these collapse into
 * the gaps between tokens.
 */
function tokenize(query: string): ProbeToken[] {
  const tokens: ProbeToken[] = [];
  let depth = 0;
  let afterAs = false;
  let i = 0;
  while (i < query.length) {
    const ch = query[i] as string;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      afterAs = false;
      i = skipString(query, i);
      continue;
    }
    if (ch === "/" && query[i + 1] === "*") {
      i = skipBlockComment(query, i);
      continue;
    }
    if (ch === "(") {
      afterAs = false;
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ")") {
      afterAs = false;
      tokens.push({ kind: "close", start: i, end: i + 1, depth, word: ")" });
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }
    IDENT.lastIndex = i;
    const ident = IDENT.exec(query);
    if (ident !== null && ident.index === i) {
      const word = ident[0].toLowerCase();
      const kind =
        word === "where"
          ? "where"
          : word === "from"
            ? "from"
            : CLAUSE_WORD.test(word)
              ? "clause"
              : null;
      if (kind !== null && !afterAs) {
        tokens.push({
          kind,
          start: i,
          end: i + ident[0].length,
          depth,
          word,
        });
      }
      afterAs = !afterAs && word === "as";
      i += ident[0].length;
      continue;
    }
    afterAs = false;
    i += 1;
  }
  tokens.push({
    kind: "end",
    start: query.length,
    end: query.length,
    depth: 0,
    word: "",
  });
  return tokens;
}

/**
 * Leading BQL statement keyword after whitespace and block comments, or
 * `undefined` for other statements (`PRINT`, unknown syntax, unclosed comment).
 */
function leadingStatement(query: string): StatementKind | undefined {
  const start = skipSpaceAndComments(query, 0, query.length);
  const word = matchIdentAt(query, start, query.length)?.toLowerCase();
  if (word === "select" || word === "balances" || word === "journal") {
    return word;
  }
  return undefined;
}

/**
 * Maps each `from` token index to the first following token that ends its
 * clause (`end` or any token at `depth <= from.depth`), in one linear pass.
 */
function mapFromClauseEnds(tokens: ProbeToken[]): Map<number, ProbeToken> {
  const ends = new Map<number, ProbeToken>();
  const pending: number[] = [];
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const token = tokens[idx] as ProbeToken;
    while (pending.length > 0) {
      const fromIdx = pending[pending.length - 1] as number;
      const from = tokens[fromIdx] as ProbeToken;
      if (token.kind !== "end" && token.depth > from.depth) break;
      pending.pop();
      ends.set(fromIdx, token);
    }
    if (token.kind === "from") pending.push(idx);
  }
  return ends;
}

/**
 * Classifies a `FROM` clause body in `[fromEnd, clauseEnd)` for its owning
 * statement:
 * - `BALANCES` / `JOURNAL` always take a postings window and/or entry filter
 *   (never a table name);
 * - `SELECT` keeps explicit named tables (bare, `#`-sigilled, quoted) and
 *   derived-table subqueries (`(SELECT …)`) intact, while dropping leading
 *   scope windows (`OPEN ON <date>`, `CLOSE [ON <date>]`) and widening
 *   postings entry-filter expressions (`year = 1999`, `(year = 1999)`,
 *   `NOT …`, function calls, literal-first expressions, and bare postings
 *   fold-columns such as `FROM tags)`).
 */
function classifyFrom(
  query: string,
  fromEnd: number,
  clauseEnd: number,
  statement: StatementKind | undefined,
): FromAction {
  if (statement === undefined) return { kind: "keep" };
  const at = skipSpaceAndComments(query, fromEnd, clauseEnd);
  if (at >= clauseEnd) return { kind: "keep" };

  const windowEnd = matchLeadingWindows(query, fromEnd, clauseEnd);
  if (windowEnd !== undefined) {
    const restStart = skipSpaceAndComments(query, windowEnd, clauseEnd);
    return restStart >= clauseEnd
      ? { kind: "drop", windowEnd }
      : { kind: "widen", exprStart: restStart };
  }

  if (statement === "balances" || statement === "journal") {
    return { kind: "widen", exprStart: fromEnd };
  }

  const ch = query[at] as string;
  if (ch === "(") {
    return isDerivedTableOrEmptyParen(query, at, clauseEnd)
      ? { kind: "keep" }
      : { kind: "widen", exprStart: fromEnd };
  }
  if (ch === "#") return { kind: "keep" };
  if (ch === "'") {
    const close = query.indexOf("'", at + 1);
    return close !== -1 && close < clauseEnd
      ? { kind: "widen", exprStart: fromEnd }
      : { kind: "keep" };
  }
  if (ch === '"') {
    const close = query.indexOf('"', at + 1);
    if (close === -1 || close >= clauseEnd) return { kind: "keep" };
    const afterQuote = skipSpaceAndComments(query, close + 1, clauseEnd);
    return afterQuote < clauseEnd && startsExpression(query, afterQuote)
      ? { kind: "widen", exprStart: fromEnd }
      : { kind: "keep" };
  }
  if (
    isDigit(ch) ||
    (ch === "." && isDigit(query[at + 1])) ||
    ch === "-" ||
    ch === "+"
  ) {
    return { kind: "widen", exprStart: fromEnd };
  }

  const word = matchIdentAt(query, at, clauseEnd);
  if (word === undefined) return { kind: "keep" };
  const lower = word.toLowerCase();
  const afterWord = skipSpaceAndComments(query, at + word.length, clauseEnd);

  if (FROM_FILTER_WORDS.has(lower)) {
    return { kind: "widen", exprStart: fromEnd };
  }
  if (afterWord < clauseEnd && query[afterWord] === "(") {
    return { kind: "widen", exprStart: fromEnd };
  }
  if (afterWord < clauseEnd && startsExpression(query, afterWord)) {
    return { kind: "widen", exprStart: fromEnd };
  }
  if (!TABLE_COLUMNS.has(lower) && POSTINGS_COLUMNS?.has(lower) === true) {
    return { kind: "widen", exprStart: fromEnd };
  }
  return { kind: "keep" };
}

/**
 * Advances past leading postings scope-window clauses (`OPEN ON <date>`,
 * `CLOSE ON <date>`, and a post-window bare `CLOSE`) in `[fromEnd, clauseEnd)`.
 * Returns the end offset of the last matched window clause, or `undefined`
 * when no window clause leads.
 */
function matchLeadingWindows(
  query: string,
  fromEnd: number,
  clauseEnd: number,
): number | undefined {
  let pos = fromEnd;
  let matchedEnd: number | undefined;
  while (pos < clauseEnd) {
    const at = skipSpaceAndComments(query, pos, clauseEnd);
    if (at >= clauseEnd) break;
    const word = matchIdentAt(query, at, clauseEnd);
    if (word === undefined) break;
    const lower = word.toLowerCase();
    if (lower === "open" || lower === "close") {
      const afterWord = skipSpaceAndComments(
        query,
        at + word.length,
        clauseEnd,
      );
      const onWord = matchIdentAt(query, afterWord, clauseEnd);
      if (onWord !== undefined && onWord.toLowerCase() === "on") {
        const dateStart = skipSpaceAndComments(
          query,
          afterWord + onWord.length,
          clauseEnd,
        );
        DATE_LITERAL.lastIndex = dateStart;
        const dateMatch = DATE_LITERAL.exec(query);
        if (
          dateMatch !== null &&
          dateMatch.index === dateStart &&
          dateStart + dateMatch[0].length <= clauseEnd
        ) {
          matchedEnd = dateStart + dateMatch[0].length;
          pos = matchedEnd;
          continue;
        }
      }
      if (
        lower === "close" &&
        matchedEnd !== undefined &&
        (afterWord >= clauseEnd ||
          (query[afterWord] !== "(" && !startsExpression(query, afterWord)))
      ) {
        matchedEnd = at + word.length;
        pos = matchedEnd;
        continue;
      }
    }
    break;
  }
  return matchedEnd;
}

function isDerivedTableOrEmptyParen(
  query: string,
  start: number,
  limit: number,
): boolean {
  let k = start;
  while (k < limit) {
    k = skipSpaceAndComments(query, k, limit);
    if (k >= limit || query[k] !== "(") break;
    k += 1;
  }
  k = skipSpaceAndComments(query, k, limit);
  if (k >= limit || query[k] === ")") return true;
  const word = matchIdentAt(query, k, limit);
  return word !== undefined && word.toLowerCase() === "select";
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

function matchIdentAt(
  query: string,
  i: number,
  limit: number,
): string | undefined {
  if (i >= limit) return undefined;
  IDENT.lastIndex = i;
  const match = IDENT.exec(query);
  if (match === null || match.index !== i) return undefined;
  return i + match[0].length <= limit ? match[0] : undefined;
}

function startsExpression(query: string, i: number): boolean {
  EXPRESSION_START.lastIndex = i;
  return EXPRESSION_START.test(query);
}

function skipWhitespace(query: string, i: number): number {
  let k = i;
  while (k < query.length && /\s/.test(query[k] as string)) k += 1;
  return k;
}

function skipBackWhitespace(query: string, i: number): number {
  let k = i;
  while (k > 0 && /\s/.test(query[k - 1] as string)) k -= 1;
  return k;
}

function skipSpaceAndComments(query: string, i: number, limit: number): number {
  let k = i;
  while (k < limit) {
    if (/\s/.test(query[k] as string)) {
      k += 1;
      continue;
    }
    if (k + 1 < limit && query[k] === "/" && query[k + 1] === "*") {
      const close = query.indexOf("*/", k + 2);
      k = close === -1 || close + 2 > limit ? limit : close + 2;
      continue;
    }
    break;
  }
  return k;
}

/** No-escape rule, like the rest of the family. */
function skipString(query: string, i: number): number {
  const quote = query[i] as string;
  let j = i + 1;
  while (j < query.length && query[j] !== quote) j += 1;
  return Math.min(j + 1, query.length);
}

function skipBlockComment(query: string, i: number): number {
  const end = query.indexOf("*/", i + 2);
  return end === -1 ? query.length : end + 2;
}

function hasTopLevelLimit(tokens: ProbeToken[]): boolean {
  return tokens.some(
    (token) =>
      token.kind === "clause" && token.depth === 0 && token.word === "limit",
  );
}

function hasAggregateCall(query: string): boolean {
  let stripped = "";
  let i = 0;
  while (i < query.length) {
    const ch = query[i] as string;
    if (ch === "'" || ch === '"') {
      i = skipString(query, i);
      stripped += " ";
      continue;
    }
    if (ch === "/" && query[i + 1] === "*") {
      i = skipBlockComment(query, i);
      stripped += " ";
      continue;
    }
    stripped += ch;
    i += 1;
  }
  return AGGREGATE_CALL.test(stripped);
}
