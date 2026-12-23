import type { QueryResult } from "@rustledger/wasm";
import { applyEdits, type Edit } from "./bql-select-scopes";
import { isParenthesizedSelect, type Token, tokenize } from "./bql-tokens";

/**
 * BQL's unary minus of a NULL, read as stock reads it (w31-routine/651).
 *
 * Stock beanquery 0.2.0 types `-x` when it compiles the query and reads NULL
 * on a row where `x` is NULL, so `SELECT -cost_number` answers NULL for each
 * posting held without a cost. The pinned engine refuses the whole query at
 * the first such row (`type error: negation requires numeric value`, and in
 * `HAVING` `Cannot negate non-numeric value`). Without a cost or a price,
 * `cost_number`, `number(price)` and the numbers computed from them read
 * NULL, so a minus of one failed on every ledger that holds cash beside a
 * lot. The engine's `neg()` reads NULL for a NULL, and for each value its
 * minus takes it answers the same value: `neg(year)` stays an integer,
 * `neg(1.50)` a decimal, and `neg(0.00)` writes `-0.00` as `-0.00` does.
 *
 * So a text the engine refuses for that runs again, in `queryAsStock`, with
 * each unary minus of a name, a call or a parenthesized expression written
 * as `neg(…)`. Only a refused text is rewritten. A query the engine answers
 * keeps its text, because its minus also reads an alias in `HAVING`
 * (`HAVING -s > 0`), which a call there does not. A minus binds its operand
 * before `*`, `/` and `%` on both engines (`-7 % 3` is 2), so the call closes
 * right after the operand. A minus before a literal (a number, a string,
 * NULL, TRUE, FALSE) stays as written: none reads NULL on a row. So does one
 * this scan cannot place: a `+` sign or a keyword after it, an operand
 * followed by `.`, `[` or `(`, a subquery, a sign with more than
 * {@link MAX_NESTED} in a row from it, or a `-` after a word that is not a
 * clause keyword or `AND`, `OR`, `NOT`, `BETWEEN` (it subtracts).
 *
 * `neg()` also negates an amount, a position and an inventory, which stock's
 * minus refuses (`operator "neg(amount)" not supported`), so
 * `-units(position)` answers here. The refusal of a minus of TRUE or FALSE,
 * which stock reads as `-1` and `0`, stays the engine's.
 *
 * The BQL oracle pins the answers against stock (`scripts/bql-oracle/`,
 * `source: w31-routine/651`), and `verify:rustledger` fails once the raw
 * engine reads a minus of NULL as NULL itself: this can go then.
 */
export function withStockNegation(query: string): string {
  const tokens = tokenize(query);
  if (tokens === undefined) return query;
  const significant = tokens.filter((token) => token.kind !== "space");
  const closing = closingParens(significant);
  const edits: Edit[] = [];
  for (const [at, token] of significant.entries()) {
    if (!isMinus(token) || !isUnaryAt(significant, at)) continue;
    const last = operandEnd(significant, closing, at + 1, 0);
    if (last === undefined) continue;
    if (edits.length >= 2 * MAX_REWRITTEN) return query;
    const end = (significant[last] as Token).end;
    edits.push(
      { start: token.start, end: token.end, text: "neg(" },
      { start: end, end, text: ")" },
    );
  }
  return applyEdits(query, edits);
}

/** Whether the engine refused `result` for a minus of a value it does not negate. */
export function refusesNegation(result: QueryResult): boolean {
  return result.errors.some(
    (error) =>
      error.severity === "error" && NEGATION_REFUSAL.test(error.message),
  );
}

/** The engine's words, in its row and its HAVING evaluator. */
const NEGATION_REFUSAL =
  /\bnegation requires numeric value\b|\bcannot negate non-numeric value\b/i;

/** The most signs in a row the rewrite reads as one nest, `--x` two. */
export const MAX_NESTED = 8;

/** The most minus signs one text has rewritten: each adds four characters. */
const MAX_REWRITTEN = 4096;

/** Characters after which a `-` is a sign: an operator, `(`, `,` or `[`. */
const BEFORE_SIGN: ReadonlySet<string> = new Set([
  "(",
  ",",
  "[",
  "+",
  "-",
  "*",
  "/",
  "%",
  "=",
  "<",
  ">",
  "~",
]);

/** Words after which a `-` is a sign: the clause keywords and logical operators. */
const SIGN_AFTER_WORDS: ReadonlySet<string> = new Set([
  "select",
  "distinct",
  "from",
  "where",
  "by",
  "having",
  "and",
  "or",
  "not",
  "between",
]);

/** Words that are never a name or a call: literals and keywords. */
const NOT_OPERANDS: ReadonlySet<string> = new Set([
  "null",
  "true",
  "false",
  "select",
  "distinct",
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
]);

const isMinus = (token: Token | undefined): boolean =>
  token?.kind === "other" && token.text === "-";

/** The word a keyword in {@link SIGN_AFTER_WORDS} follows to be one. */
const KEYWORD_AFTER: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["by", new Set(["group", "order", "pivot"])],
  ["distinct", new Set(["select"])],
]);

/**
 * Whether the `-` at `significant[at]` is a sign rather than a subtraction:
 * nothing, an operator or a clause keyword comes before it. A keyword
 * written as an alias (`AS by`), a field (`.from`) or a table (`#from`) is a
 * name, which a `-` after it subtracts from, and so is a `by` that no
 * `GROUP`, `ORDER` or `PIVOT` comes before.
 */
function isUnaryAt(significant: readonly Token[], at: number): boolean {
  const before = significant[at - 1];
  if (before === undefined) return true;
  if (before.kind === "other") return BEFORE_SIGN.has(before.text);
  const word = before.text.toLowerCase();
  if (before.kind !== "word" || !SIGN_AFTER_WORDS.has(word)) return false;
  const prior = significant[at - 2];
  const priorWord = prior?.kind === "word" ? prior.text.toLowerCase() : "";
  const after = KEYWORD_AFTER.get(word);
  if (after !== undefined) return after.has(priorWord);
  return prior?.text !== "." && prior?.text !== "#" && priorWord !== "as";
}

/** For each `(`, the index of its `)`, in one pass. */
function closingParens(significant: readonly Token[]): Map<number, number> {
  const closing = new Map<number, number>();
  const open: number[] = [];
  for (const [at, token] of significant.entries()) {
    if (token.kind !== "other") continue;
    if (token.text === "(") open.push(at);
    else if (token.text === ")") {
      const start = open.pop();
      if (start !== undefined) closing.set(start, at);
    }
  }
  return closing;
}

/**
 * The index of the last token of the operand a sign before
 * `significant[at]` negates, or `undefined` where it stays as written: a
 * name (dotted or not), a call, a parenthesized expression, or a sign
 * before one, `depth` signs deep.
 */
function operandEnd(
  significant: readonly Token[],
  closing: ReadonlyMap<number, number>,
  at: number,
  depth: number,
): number | undefined {
  const token = significant[at];
  if (token === undefined) return undefined;
  if (isMinus(token)) {
    return depth + 1 >= MAX_NESTED
      ? undefined
      : operandEnd(significant, closing, at + 1, depth + 1);
  }
  let last: number | undefined;
  if (token.kind === "word") {
    if (NOT_OPERANDS.has(token.text.toLowerCase())) return undefined;
    last = at;
    while (
      significant[last + 1]?.text === "." &&
      significant[last + 2]?.kind === "word"
    ) {
      last += 2;
    }
    if (significant[last + 1]?.text === "(") {
      last = closing.get(last + 1);
    }
  } else if (token.text === "(" && !isParenthesizedSelect(significant, at)) {
    last = closing.get(at);
  }
  if (last === undefined) return undefined;
  const next = significant[last + 1]?.text;
  return next === "." || next === "[" || next === "(" ? undefined : last;
}
