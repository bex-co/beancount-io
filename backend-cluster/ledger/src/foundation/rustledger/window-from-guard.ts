import type { QueryResult } from "@rustledger/wasm";

/**
 * Windows over named FROM (w23-routine/139, w31-routine/508, w31-routine/514,
 * w31-routine/537).
 *
 * rustledger 0.24.0 evaluates windows only in its default postings scope:
 * a top-level window over bare FROM (or table-less postings scope/filter forms
 * such as `FROM OPEN ON`, `FROM CLOSE ON`, `FROM year = 2026`, parenthesized
 * entry filters `FROM (year = 2026)`, or a quoted FROM, which never leave the
 * default scope) numbers rows, while the identical window over a named table
 * (bare or `#`-sigilled, e.g. `FROM postings`, `FROM #postings`, `FROM #accounts`)
 * or a derived-table subquery (`FROM (SELECT …)`) fails with `Window functions
 * not supported in subquery expressions` — though no subquery is there — and
 * any window with GROUP BY fails, bare with `cannot be evaluated in posting
 * context`. `FROM CLEAR` is also left for `clearScopeError` rather than read
 * as a named table. Stock beanquery has no windows at all, so bare-vs-named
 * agreement is the contract, verified live: bare and `FROM postings` /
 * `FROM #postings` return identical rows in identical order under WHERE,
 * ORDER BY, DISTINCT, and GROUP BY (only error-message shapes differ for bad
 * columns).
 *
 * Two layers share this module's detectors. The `bql-from-windows`
 * pipeline stage drops a top-level `FROM postings` or `FROM #postings`
 * under a top-level implemented window without GROUP BY (including window
 * calls inside grouping parens or outer calls, and queries with `AS from` /
 * `.from` tokens before the real `FROM`), rescuing the working bare form
 * (unimplemented names are not rewritten: bare answers them with the engine's
 * accurate `not yet implemented`). This guard refuses what the stage cannot
 * rescue, replacing the bogus subquery error with the actual cause:
 * unimplemented names say so, GROUP BY says so, an unpipelined `FROM postings`
 * / `FROM #postings` advises omitting it, and anything else names the
 * unsupported FROM (omitting would number postings rows, not the named table's,
 * so no bare advice there). Bare working queries, OVER-less calls, and window
 * calls solely inside `(SELECT …)` subqueries never fire. Remove once the
 * engine numbers windows over named tables; the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const IMPLEMENTED_WINDOW_FUNCTIONS: ReadonlySet<string> = new Set([
  "row_number",
  "rank",
  "dense_rank",
]);

const IDENT = /[A-Za-z_][\w$]*/y;
const GAP = /\s*/y;
/** Clause words that can end a FROM without an alias between. */
const FROM_END_WORDS = new Set([
  "where",
  "group",
  "order",
  "limit",
  "having",
  "pivot",
]);

/** Words that can never be a table name after FROM. */
const NON_TABLE_WORDS = new Set([
  "select",
  "from",
  "where",
  "group",
  "order",
  "limit",
  "having",
  "pivot",
  "distinct",
  "all",
  "as",
  "and",
  "or",
  "not",
  "null",
  "true",
  "false",
  "open",
  "close",
  "clear",
]);

/** Keywords that can precede `(` without opening a window function call. */
const NON_WINDOW_WORDS = new Set([
  ...NON_TABLE_WORDS,
  "by",
  "in",
  "is",
  "on",
  "over",
  "between",
]);

export function windowFromError(query: string): QueryResult | undefined {
  const found = topLevelWindowCall(query);
  if (found === undefined) return undefined;
  const span = topLevelFromSpan(query);
  const grouped = hasTopLevelGroupBy(query);
  if (span === undefined && !grouped) return undefined;
  if (!found.implemented) {
    return windowError(
      `Window function '${found.name}' is not implemented in this query engine ` +
        `(only row_number, rank, and dense_rank evaluate windows).`,
    );
  }
  if (grouped) {
    return windowError(
      "Window functions are not supported with GROUP BY in this query engine.",
    );
  }
  if (span?.postings) {
    return windowError(
      `Window functions cannot evaluate over ${span.text} in this query ` +
        "engine (named tables route through its subquery path, which rejects " +
        "windows); omit FROM to number postings rows.",
    );
  }
  const table = span?.text ?? "a derived table";
  return windowError(
    `Window functions cannot evaluate over ${table} in this query engine ` +
      `(only the bare postings scope evaluates windows); omitting FROM ` +
      `numbers postings rows instead.`,
  );
}

function windowError(message: string): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint: "Use a bare FROM (or FROM OPEN ON) for postings-scoped windows.",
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
 * The first `<call> OVER (` in the top-level query (at any paren depth,
 * skipping nested `(SELECT …)` subqueries), or undefined. The call is any
 * non-keyword identifier (not preceded by `.` or `$`) plus a balanced
 * argument list followed by `OVER (` — OVER-less calls never count, since
 * bare and named forms fail them identically.
 */
export function topLevelWindowCall(
  query: string,
): { name: string; implemented: boolean } | undefined {
  const parenStack: (string | undefined)[] = [];
  let pendingCall: string | undefined;
  let afterMember = false;
  let i = 0;
  while (i < query.length) {
    const ch = query[i] as string;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && query[i + 1] === "*") {
      i = skipBlockComment(query, i);
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipString(query, i);
      pendingCall = undefined;
      afterMember = false;
      continue;
    }
    if (ch === "(") {
      if (isWordAt(query, skipSpaceAndComments(query, i + 1), "select")) {
        const close = matchCloseParen(query, i);
        i = close === -1 ? query.length : close;
        pendingCall = undefined;
        afterMember = false;
        continue;
      }
      parenStack.push(pendingCall);
      pendingCall = undefined;
      afterMember = false;
      i += 1;
      continue;
    }
    if (ch === ")") {
      const callName = parenStack.pop();
      pendingCall = undefined;
      afterMember = false;
      if (callName !== undefined) {
        const after = skipSpaceAndComments(query, i + 1);
        if (
          isWordAt(query, after, "over") &&
          query[skipSpaceAndComments(query, after + 4)] === "("
        ) {
          return {
            name: callName,
            implemented: IMPLEMENTED_WINDOW_FUNCTIONS.has(callName),
          };
        }
      }
      i += 1;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      while (i < query.length && /[\w$]/.test(query[i] as string)) i += 1;
      pendingCall = undefined;
      afterMember = false;
      continue;
    }
    IDENT.lastIndex = i;
    const ident = IDENT.exec(query);
    if (ident !== null && ident.index === i) {
      const lower = ident[0].toLowerCase();
      pendingCall =
        afterMember || NON_WINDOW_WORDS.has(lower) ? undefined : lower;
      afterMember = false;
      i += ident[0].length;
      continue;
    }
    pendingCall = undefined;
    afterMember = ch === "." || ch === "$";
    i += 1;
  }
  return undefined;
}

/** Index just past the close paren matching the open at `i`, or -1. */
function matchCloseParen(query: string, i: number): number {
  let depth = 0;
  let j = i;
  while (j < query.length) {
    const ch = query[j] as string;
    if (ch === "'" || ch === '"') {
      j = skipString(query, j);
      continue;
    }
    if (ch === "/" && query[j + 1] === "*") {
      j = skipBlockComment(query, j);
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return j + 1;
    }
    j += 1;
  }
  return -1;
}

export function hasTopLevelGroupBy(query: string): boolean {
  let depth = 0;
  let i = 0;
  while (i < query.length) {
    const ch = query[i] as string;
    if (ch === "'" || ch === '"') {
      i = skipString(query, i);
      continue;
    }
    if (ch === "/" && query[i + 1] === "*") {
      i = skipBlockComment(query, i);
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && isWordAt(query, i, "group")) {
      const next = skipSpaceAndComments(query, i + 5);
      if (isWordAt(query, next, "by")) return true;
    }
    i += 1;
  }
  return false;
}

/**
 * The depth-0 `FROM …` span plus whether it names postings: `FROM`
 * (any case) with a depth-0 SELECT before it, followed by `(SELECT …)`
 * (including nested leading `(` / whitespace / block comments, derived table)
 * or one table word (optionally `#`-sigilled, with no whitespace after `#`)
 * that is not `postings`, or exactly `postings` / `#postings` followed by
 * a clause word, `;`, `)`, or the end (never an alias). Parenthesized
 * postings entry filters (`FROM (year = 2026)`), quoted names, bare
 * scope/reserved keywords (`OPEN`, `CLOSE`, `CLEAR`, …), and dangling FROMs
 * stay with the engine or their dedicated guards; `#`-sigilled names are
 * always tables (w31-routine/508, w31-routine/514).
 */
export function topLevelFromSpan(
  query: string,
): { start: number; end: number; postings: boolean; text: string } | undefined {
  const from = findTopLevelFrom(query);
  if (from === -1) return undefined;
  const j = skipSpaceAndComments(query, from + 4);
  const next = query[j] as string | undefined;
  if (next === "(") {
    if (!isParenthesizedSelectAt(query, j)) return undefined;
    return {
      start: from,
      end: j + 1,
      postings: false,
      text: "a derived table",
    };
  }
  if (next === "'" || next === '"') return undefined;
  const sigilled = next === "#";
  const nameStart = sigilled ? j + 1 : j;
  IDENT.lastIndex = nameStart;
  const ident = IDENT.exec(query);
  if (ident === null || ident.index !== nameStart) return undefined;
  const word = ident[0];
  const end = nameStart + word.length;
  if (word.toLowerCase() === "postings") {
    if (!isCleanFromEnd(query, end)) return undefined;
    return {
      start: from,
      end,
      postings: true,
      text: sigilled ? "FROM #postings" : "FROM postings",
    };
  }
  if (!sigilled && NON_TABLE_WORDS.has(word.toLowerCase())) return undefined;
  if (!isCleanFromEnd(query, end)) return undefined;
  return {
    start: from,
    end,
    postings: false,
    text: sigilled ? `FROM #${word}` : `FROM ${word}`,
  };
}

/** Whether a FROM target ends cleanly: clause word, `;`, `)`, or end. */
function isCleanFromEnd(query: string, end: number): boolean {
  const j = skipSpaceAndComments(query, end);
  if (j >= query.length) return true;
  const ch = query[j] as string;
  if (ch === ";" || ch === ")") return true;
  IDENT.lastIndex = j;
  const ident = IDENT.exec(query);
  if (ident === null || ident.index !== j) return false;
  return FROM_END_WORDS.has(ident[0].toLowerCase());
}

/**
 * Index of the top-level `FROM` clause keyword of a `SELECT` statement, or -1.
 * Skips `from` tokens that are not clauses — `AS from` aliases (across
 * whitespace/block comments, including `AS as FROM …` / `AS from FROM …`),
 * dotted attributes (`.from`), and `#`-sigilled names (`#from`) — and stops
 * once a top-level post-FROM clause (`WHERE`, `GROUP`, `HAVING`, `ORDER`,
 * `PIVOT`, `LIMIT`) begins so an alias reference like `ORDER BY from DESC`
 * is never mistaken for a `FROM` clause.
 */
function findTopLevelFrom(query: string): number {
  let depth = 0;
  let seenSelect = false;
  let prev: "" | "as" | "." | "#" = "";
  let i = 0;
  while (i < query.length) {
    const ch = query[i] as string;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && query[i + 1] === "*") {
      i = skipBlockComment(query, i);
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipString(query, i);
      if (depth === 0) prev = "";
      continue;
    }
    if (ch === "(") {
      depth += 1;
      prev = "";
      i += 1;
      continue;
    }
    if (ch === ")") {
      depth = Math.max(0, depth - 1);
      prev = "";
      i += 1;
      continue;
    }
    if (depth > 0) {
      i += 1;
      continue;
    }
    if (ch === "." || ch === "#") {
      prev = ch;
      i += 1;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      while (i < query.length && /[\w$]/.test(query[i] as string)) i += 1;
      prev = "";
      continue;
    }
    IDENT.lastIndex = i;
    const ident = IDENT.exec(query);
    if (ident !== null && ident.index === i) {
      const wordStart = i;
      const lower = ident[0].toLowerCase();
      i += ident[0].length;
      if (prev === "as" || prev === "." || prev === "#") {
        prev = "";
        continue;
      }
      if (!seenSelect) {
        if (lower === "select") seenSelect = true;
        prev = "";
        continue;
      }
      if (lower === "from") return wordStart;
      if (FROM_END_WORDS.has(lower)) return -1;
      prev = lower === "as" ? "as" : "";
      continue;
    }
    if (ch === ";") return -1;
    prev = "";
    i += 1;
  }
  return -1;
}

function isWordAt(query: string, i: number, word: string): boolean {
  const prev = i > 0 ? (query[i - 1] as string) : "";
  if (prev !== "" && /[A-Za-z0-9_]/.test(prev)) return false;
  const slice = query.slice(i, i + word.length);
  if (slice.toLowerCase() !== word) return false;
  const next =
    i + word.length < query.length ? (query[i + word.length] as string) : "";
  return next === "" || !/[A-Za-z0-9_]/.test(next);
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

/** Advance past any run of whitespace and slash-star block comments. */
function skipSpaceAndComments(query: string, i: number): number {
  let k = i;
  while (k < query.length) {
    GAP.lastIndex = k;
    const gap = (GAP.exec(query) as RegExpExecArray)[0].length;
    if (gap > 0) {
      k += gap;
      continue;
    }
    if (query[k] === "/" && query[k + 1] === "*") {
      k = skipBlockComment(query, k);
      continue;
    }
    break;
  }
  return k;
}

/**
 * Whether the `(` at `i` opens a derived-table subquery: one or more leading
 * `(` (separated by whitespace or block comments) followed by `SELECT`.
 */
function isParenthesizedSelectAt(query: string, i: number): boolean {
  let k = i;
  while (k < query.length) {
    k = skipSpaceAndComments(query, k);
    if (query[k] !== "(") break;
    k += 1;
  }
  return isWordAt(query, k, "select");
}
