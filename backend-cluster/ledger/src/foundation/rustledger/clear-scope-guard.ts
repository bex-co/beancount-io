import type { QueryResult } from "@rustledger/wasm";
import type { ClampAccountOptions } from "./time-clamp";

/**
 * `FROM … CLEAR` (w1/192, w31-routine/525).
 *
 * Stock beanquery's `CLEAR` books every Income and Expenses balance into
 * `Equity:Earnings:Current`, so a balance sheet as of a date reads with zeroed
 * income accounts and the period's earnings in equity. rustledger 0.24.0
 * parses the keyword and does nothing with it: the same query returned the
 * income and expense balances and no earnings row, wrong numbers with no
 * error. Refused before the query runs, naming the sum that stands in for the
 * transfer.
 *
 * `clear` is not a built-in column, function or table name, but queries can
 * still declare and reference `clear` as a column alias outside a `FROM`
 * scope clause (`SELECT account AS clear FROM postings ORDER BY clear`,
 * `GROUP BY clear`, `FROM (SELECT account AS clear FROM postings)`), inside a
 * block comment, or as an attribute/sigilled-table/call spelling. Each `FROM`
 * clause is therefore scanned linearly at its own parenthesis/bracket depth up
 * to its clause terminator (`WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`,
 * `PIVOT BY`, `LIMIT`, `;`, or closing `)`), while parenthesized `(SELECT …)`
 * subqueries open their own inner scope so inner `FROM … CLEAR` clauses are
 * still refused. Remove once the engine books the transfer; the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const HAS_CLEAR = /\bclear\b/i;

type Token = {
  kind: "word" | "string" | "number" | "other";
  text: string;
};

type ScopeState = "before_from" | "in_from" | "after_from";
type Scope = { parenDepth: number; bracketDepth: number; state: ScopeState };

const SINGLE_WORD_POST_FROM_CLAUSES: ReadonlySet<string> = new Set([
  "where",
  "having",
  "limit",
]);

const BY_POST_FROM_CLAUSES: ReadonlySet<string> = new Set([
  "group",
  "order",
  "pivot",
]);

/** Words that cannot immediately precede a `FROM … CLEAR` modifier. */
const BEFORE_CLEAR_WORDS: ReadonlySet<string> = new Set([
  "as",
  "at",
  "and",
  "or",
  "not",
  "is",
  "in",
  "like",
  "between",
  "on",
]);

/** Punctuation/operators that cannot immediately precede a `FROM … CLEAR` modifier. */
const BEFORE_CLEAR_OPS: ReadonlySet<string> = new Set([
  ".",
  "#",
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
  ",",
]);

/** Words that cannot immediately follow a `FROM … CLEAR` modifier. */
const AFTER_CLEAR_WORDS: ReadonlySet<string> = new Set([
  "and",
  "or",
  "is",
  "in",
  "like",
  "between",
]);

/** Punctuation/operators that cannot immediately follow a `FROM … CLEAR` modifier. */
const AFTER_CLEAR_OPS: ReadonlySet<string> = new Set([
  "(",
  ".",
  "[",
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
]);

/**
 * Single-pass linear tokenizer for BQL queries. Skips whitespace and
 * `/* … *\/` block comments, collapses string literals (no escape sequences,
 * matching BQL's lexical rule) to a `"string"` token, and stops on an
 * unclosed string or block comment so text inside one is never scanned
 * (w31-routine/379, w31-routine/525).
 */
function scanTokens(query: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < query.length) {
    const ch = query[i] as string;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && query[i + 1] === "*") {
      const close = query.indexOf("*/", i + 2);
      if (close === -1) break;
      i = close + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const close = query.indexOf(ch, i + 1);
      if (close === -1) break;
      tokens.push({ kind: "string", text: "" });
      i = close + 1;
      continue;
    }
    if ((ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_") {
      const start = i;
      i += 1;
      while (i < query.length) {
        const c = query[i] as string;
        if (
          (c >= "A" && c <= "Z") ||
          (c >= "a" && c <= "z") ||
          (c >= "0" && c <= "9") ||
          c === "_" ||
          c === "$"
        ) {
          i += 1;
        } else {
          break;
        }
      }
      tokens.push({ kind: "word", text: query.slice(start, i).toLowerCase() });
      continue;
    }
    if (ch >= "0" && ch <= "9") {
      i += 1;
      while (i < query.length) {
        const c = query[i] as string;
        if (
          (c >= "0" && c <= "9") ||
          (c >= "A" && c <= "Z") ||
          (c >= "a" && c <= "z") ||
          c === "_" ||
          c === "."
        ) {
          i += 1;
        } else {
          break;
        }
      }
      tokens.push({ kind: "number", text: "" });
      continue;
    }
    tokens.push({ kind: "other", text: ch });
    i += 1;
  }
  return tokens;
}

function isQualifiedOrAliased(prev: Token | undefined): boolean {
  return (
    prev !== undefined &&
    ((prev.kind === "other" && (prev.text === "." || prev.text === "#")) ||
      (prev.kind === "word" && prev.text === "as"))
  );
}

function isFromKeyword(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  if (tok?.kind !== "word" || tok.text !== "from") return false;
  const prev = tokens[i - 1];
  if (isQualifiedOrAliased(prev)) return false;
  if (prev?.kind === "other" && prev.text === ",") return false;
  const next = tokens[i + 1];
  if (next?.kind === "other" && next.text === ".") return false;
  return true;
}

function isPostFromClause(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  if (tok?.kind !== "word") return false;
  if (isQualifiedOrAliased(tokens[i - 1])) return false;
  if (SINGLE_WORD_POST_FROM_CLAUSES.has(tok.text)) return true;
  if (BY_POST_FROM_CLAUSES.has(tok.text)) {
    const next = tokens[i + 1];
    return next?.kind === "word" && next.text === "by";
  }
  return false;
}

function isClearKeyword(tokens: readonly Token[], i: number): boolean {
  const tok = tokens[i];
  if (tok?.kind !== "word" || tok.text !== "clear") return false;
  const prev = tokens[i - 1];
  if (prev !== undefined) {
    if (prev.kind === "other" && BEFORE_CLEAR_OPS.has(prev.text)) return false;
    if (prev.kind === "word" && BEFORE_CLEAR_WORDS.has(prev.text)) return false;
  }
  const next = tokens[i + 1];
  if (next !== undefined) {
    if (next.kind === "other" && AFTER_CLEAR_OPS.has(next.text)) return false;
    if (next.kind === "word" && AFTER_CLEAR_WORDS.has(next.text)) return false;
  }
  return true;
}

/**
 * Whether any statement or parenthesized `SELECT` subquery in `query` has a
 * `CLEAR` modifier inside its own `FROM` clause (w31-routine/525).
 */
function hasClearScope(query: string): boolean {
  if (!HAS_CLEAR.test(query)) return false;
  const tokens = scanTokens(query);
  const scopes: Scope[] = [
    { parenDepth: 0, bracketDepth: 0, state: "before_from" },
  ];
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i] as Token;
    if (tok.kind === "other") {
      if (tok.text === "(") {
        parenDepth += 1;
      } else if (tok.text === ")") {
        if (parenDepth > 0) parenDepth -= 1;
        while (
          scopes.length > 1 &&
          (scopes[scopes.length - 1] as Scope).parenDepth > parenDepth
        ) {
          scopes.pop();
        }
      } else if (tok.text === "[") {
        bracketDepth += 1;
      } else if (tok.text === "]") {
        if (bracketDepth > 0) bracketDepth -= 1;
        while (
          scopes.length > 1 &&
          (scopes[scopes.length - 1] as Scope).bracketDepth > bracketDepth
        ) {
          scopes.pop();
        }
      } else if (tok.text === ";" && parenDepth === 0 && bracketDepth === 0) {
        scopes.length = 1;
        (scopes[0] as Scope).state = "before_from";
      }
      continue;
    }

    if (tok.kind !== "word") continue;

    const top = scopes[scopes.length - 1] as Scope;
    if (
      tok.text === "select" &&
      tokens[i - 1]?.kind === "other" &&
      tokens[i - 1]?.text === "(" &&
      (parenDepth > top.parenDepth || bracketDepth > top.bracketDepth)
    ) {
      scopes.push({ parenDepth, bracketDepth, state: "before_from" });
      continue;
    }

    if (parenDepth !== top.parenDepth || bracketDepth !== top.bracketDepth) {
      continue;
    }

    if (top.state === "before_from") {
      if (isFromKeyword(tokens, i)) {
        top.state = "in_from";
      } else if (isPostFromClause(tokens, i)) {
        top.state = "after_from";
      }
    } else if (top.state === "in_from") {
      if (isPostFromClause(tokens, i)) {
        top.state = "after_from";
      } else if (isClearKeyword(tokens, i)) {
        return true;
      }
    }
  }
  return false;
}

/** The accounts stock's `CLEAR` reads from the options map. */
type ClearAccounts = Pick<
  ClampAccountOptions,
  "nameIncome" | "nameExpenses" | "accountCurrentEarnings"
>;

/**
 * The query error for a `CLEAR` scope, or `undefined`. It names the ledger's
 * own income and expenses roots and current-earnings account, which stock's
 * `clear_opt` reads from the options map: on a ledger that renames its roots,
 * a stand-in over `Income|Expenses` sums nothing (w31-routine/441). Read only
 * when the clause is there.
 */
export function clearScopeError(
  query: string,
  accounts: () => ClearAccounts,
): QueryResult | undefined {
  if (!hasClearScope(query)) return undefined;
  // Valid root names are letters, digits and dashes: nothing a regex reads.
  const { nameIncome, nameExpenses, accountCurrentEarnings } = accounts();
  const supported = `SELECT sum(position) FROM <the same scope> WHERE account ~ '^(${nameIncome}|${nameExpenses}):'`;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `FROM … CLEAR is not supported by this query engine: it ignores the clause, so ${nameIncome} and ${nameExpenses} keep their balances and no ${accountCurrentEarnings} row appears. Drop CLEAR and read the period's earnings, which CLEAR would book to ${accountCurrentEarnings}, with ${supported}.`,
        code: null,
        phase: "query",
        hint: `Remove CLEAR; the earnings it would transfer are ${supported}.`,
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
