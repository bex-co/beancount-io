import { FROM_FILTER_WORDS, TABLE_COLUMNS } from "./stock-table-columns";

/**
 * A BQL query split into words, string literals, whitespace runs and single
 * other characters, with their offsets in the query, for the rewrites that
 * edit a query in place (`cost-label-column.ts`, `stock-group-keys.ts`).
 */
export type Token = {
  kind: "word" | "string" | "space" | "other";
  text: string;
  start: number;
  end: number;
};

/** FROM keywords that keep the rows postings: `FROM OPEN ON …`, `CLOSE`, `CLEAR`. */
const FROM_KEYWORDS: ReadonlySet<string> = new Set(["open", "close", "clear"]);

/** Punctuation that can never immediately follow a subquery's `SELECT` keyword. */
const NON_SELECT_NEXT_PUNCT: ReadonlySet<string> = new Set([
  ")",
  ",",
  ";",
  ".",
  "[",
  "]",
  "=",
  "!",
  "<",
  ">",
  "~",
  "/",
  "%",
]);

/** Binary/postfix words that can never immediately follow a subquery's `SELECT` keyword. */
const NON_SELECT_NEXT_WORDS: ReadonlySet<string> = new Set([
  "as",
  "and",
  "or",
  "in",
  "is",
  "like",
  "between",
  "asc",
  "desc",
  "by",
  "on",
]);

/**
 * Punctuation that starts an expression after a `FROM` operand (`=`, `!=`,
 * `<`, `>`, `~`, `+`, `-`, `*`, `/`, `%`, `[`), matching `quoted-column-guard.ts`
 * and `bql-scan.ts`.
 */
const EXPRESSION_START_PUNCT: ReadonlySet<string> = new Set([
  "=",
  "!",
  "<",
  ">",
  "~",
  "+",
  "-",
  "*",
  "/",
  "%",
  "[",
]);

/**
 * Words that start an expression after a `FROM` operand (`AND`, `OR`, `IN`,
 * `IS`, `NOT`, `BETWEEN`), matching `quoted-column-guard.ts` and `bql-scan.ts`.
 */
const EXPRESSION_START_WORDS: ReadonlySet<string> = new Set([
  "and",
  "or",
  "in",
  "is",
  "not",
  "between",
]);

/**
 * Whether `significant[at]` continues a `FROM` filter expression after an
 * operand rather than ending a table reference (e.g. `FROM accounts AND …` vs
 * `FROM accounts WHERE …`, w31-routine/590).
 */
function startsExpressionAfterFrom(
  significant: readonly Token[],
  at: number,
): boolean {
  const next = significant[at];
  if (next === undefined) return false;
  if (next.kind === "word") {
    return EXPRESSION_START_WORDS.has(next.text.toLowerCase());
  }
  if (next.kind !== "other" || !EXPRESSION_START_PUNCT.has(next.text)) {
    return false;
  }
  // Do not mistake an unstripped `/*` block comment for the division operator.
  if (
    next.text === "/" &&
    significant[at + 1]?.text === "*" &&
    next.end === significant[at + 1]?.start
  ) {
    return false;
  }
  return true;
}

/**
 * Whether `tokens[at]` opens a parenthesized subquery: `(` followed, after any
 * nested `(`, by the word `SELECT` (case-insensitive) starting a target list
 * rather than a column expression such as `(select)` or `(select = 'x')`.
 */
export function isParenthesizedSelect(
  tokens: readonly Token[],
  at: number,
): boolean {
  if (tokens[at]?.text !== "(") return false;
  let i = at + 1;
  while (tokens[i]?.text === "(") i += 1;
  const next = tokens[i];
  if (next?.kind !== "word" || next.text.toLowerCase() !== "select") {
    return false;
  }
  const after = tokens[i + 1];
  if (after === undefined) return false;
  if (NON_SELECT_NEXT_PUNCT.has(after.text)) return false;
  if (
    after.kind === "word" &&
    NON_SELECT_NEXT_WORDS.has(after.text.toLowerCase())
  ) {
    return false;
  }
  return true;
}

/**
 * Whether the FROM whose target starts at `significant[at]` keeps postings
 * as the rows. A subquery, another table, or a shape this cannot place reads
 * `other`, so the SELECT is left as written.
 */
export function rowsAfterFrom(
  significant: Token[],
  at: number,
): "postings" | "other" {
  const first = significant[at];
  if (first === undefined) return "other";
  if (first.text === "#") {
    const table = significant[at + 1];
    return table?.kind === "word" && table.text.toLowerCase() === "postings"
      ? "postings"
      : "other";
  }
  if (first.text === "(") {
    if (isParenthesizedSelect(significant, at)) return "other";
    let i = at + 1;
    while (significant[i]?.text === "(") i += 1;
    const next = significant[i];
    return next === undefined || next.text === ")" ? "other" : "postings";
  }
  if (first.kind === "string" || /^[0-9]/.test(first.text)) return "postings";
  if (first.text === "-") {
    const next = significant[at + 1];
    return next !== undefined &&
      (/^[0-9]/.test(next.text) || next.kind === "word" || next.text === "(")
      ? "postings"
      : "other";
  }
  if (first.kind !== "word") return "other";
  const name = first.text.toLowerCase();
  if (
    name === "postings" ||
    FROM_KEYWORDS.has(name) ||
    FROM_FILTER_WORDS.has(name)
  ) {
    return "postings";
  }
  if (significant[at + 1]?.text === "(") return "postings";
  if (
    TABLE_COLUMNS.has(name) &&
    !startsExpressionAfterFrom(significant, at + 1)
  ) {
    return "other";
  }
  return TABLE_COLUMNS.get("postings")?.has(name) === true
    ? "postings"
    : "other";
}

/**
 * Words, string literals (no escapes: the next matching quote ends one),
 * whitespace runs, and single other characters. A number's digits never
 * start a word. Undefined for an unterminated literal, which the engine
 * reports as it would have.
 */
export function tokenize(query: string): Token[] | undefined {
  const tokens: Token[] = [];
  let i = 0;
  while (i < query.length) {
    const start = i;
    const ch = query[i] as string;
    let kind: Token["kind"];
    if (ch === "'" || ch === '"') {
      const end = query.indexOf(ch, i + 1);
      if (end === -1) return undefined;
      i = end + 1;
      kind = "string";
    } else if (/\s/.test(ch)) {
      while (i < query.length && /\s/.test(query[i] as string)) i += 1;
      kind = "space";
    } else if (/[A-Za-z_]/.test(ch)) {
      while (i < query.length && /[\w$]/.test(query[i] as string)) i += 1;
      kind = "word";
    } else if (/[0-9]/.test(ch)) {
      while (i < query.length && /[\w.]/.test(query[i] as string)) i += 1;
      kind = "other";
    } else {
      i += 1;
      kind = "other";
    }
    tokens.push({ kind, text: query.slice(start, i), start, end: i });
  }
  return tokens;
}

/** How many times `needle` occurs in `text`. */
export function countOf(text: string, needle: string): number {
  let n = 0;
  for (
    let at = text.indexOf(needle);
    at !== -1;
    at = text.indexOf(needle, at + needle.length)
  ) {
    n += 1;
  }
  return n;
}
