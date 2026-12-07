import { type ArgSpan, callSpans } from "./bql-call-args";

/**
 * BQL `findfirst(pattern, values)` matched as stock matches it (w31-routine/253).
 *
 * Stock beanquery 0.2.0 returns the first of `sorted(values)` for which
 * `re.match(pattern, value)` holds: the match starts at the beginning of the
 * value and keeps case. rustledger 0.24.0 matches anywhere in the value and
 * ignores case, so `findfirst('Bank', other_accounts)` read
 * `Assets:Bank:Checking` where stock reads NULL, and on a payroll deposit
 * `findfirst('Income', other_accounts)` read `Expenses:Taxes:Income` where
 * stock reads `Income:Salary` (w6/034 tracks the engine fix).
 *
 * The engine's regex syntax turns case folding off with `(?-i)` and anchors
 * with `^`, and a non-capturing group keeps an alternation under the anchor.
 * So a string-literal pattern runs as `'(?-i)^(?:<pattern>)'`. A pattern's own
 * `(?i)` applies inside the group, as in stock, and its own `^` is redundant.
 *
 * Left as written:
 *
 * - a pattern that is not one string literal (`findfirst(account, …)`): the
 *   engine has no string concatenation to build the anchored pattern;
 * - a pattern with a `)` that closes a group it did not open (`a)|(b`): the
 *   wrapper would close it and turn a pattern both engines refuse into one
 *   that answers;
 * - a call without exactly two arguments, which the engine refuses.
 *
 * Every call is rewritten, in every clause, table and subquery, because the
 * reading does not depend on the rows. The engine's query path runs this after
 * the guards. When the rewritten query fails (an invalid pattern), the query
 * runs again as written, so the error quotes the user's pattern, and a result
 * keeps the column names of the query as written. The rewrite does not reach
 * the order: on the default table the engine hands `other_accounts` over in
 * posting order, not name order, so when two accounts match it can pick
 * another one than stock (README, "BQL `findfirst()`"). The BQL oracle pins
 * the answers against stock (`scripts/bql-oracle/`, `source: w31-routine/253`).
 * Remove this once the engine matches as stock does: `verify:rustledger`
 * checks the raw engine and fails when it does.
 */
export const STOCK_MATCH_PREFIX = "(?-i)^(?:";

const STOCK_MATCH_SUFFIX = ")";

/** One string literal, with the whitespace around it. */
const STRING_LITERAL = /^(\s*)('[^']*'|"[^"]*")\s*$/u;

type Edit = { at: number; text: string };

/** `query` with every literal-pattern `findfirst()` matched as stock does. */
export function withStockFindfirst(query: string): string {
  const edits: Edit[] = [];
  for (const { args } of callSpans(query, "findfirst")) {
    if (args.length !== 2) continue;
    const pattern = args[0] as ArgSpan;
    const literal = STRING_LITERAL.exec(
      query.slice(pattern.start, pattern.end),
    );
    if (literal === null) continue;
    const [, space = "", quoted = ""] = literal;
    if (!closesOnlyItsOwnGroups(quoted.slice(1, -1))) continue;
    const open = pattern.start + space.length + 1;
    const close = open + quoted.length - 2;
    edits.push(
      { at: open, text: STOCK_MATCH_PREFIX },
      { at: close, text: STOCK_MATCH_SUFFIX },
    );
  }
  if (edits.length === 0) return query;
  edits.sort((a, b) => a.at - b.at);
  let out = "";
  let cursor = 0;
  for (const edit of edits) {
    out += query.slice(cursor, edit.at) + edit.text;
    cursor = edit.at;
  }
  return out + query.slice(cursor);
}

/**
 * Whether no `)` in `pattern` closes a group the pattern did not open. An
 * escaped character and anything inside a character class (where a `]` right
 * after `[` or `[^` is literal) is no parenthesis.
 */
function closesOnlyItsOwnGroups(pattern: string): boolean {
  let depth = 0;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "\\") {
      i += 1;
    } else if (ch === "[") {
      i += pattern[i + 1] === "^" ? 2 : 1;
      if (pattern[i] === "]") i += 1;
      while (i < pattern.length && pattern[i] !== "]") {
        if (pattern[i] === "\\") i += 1;
        i += 1;
      }
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return true;
}
