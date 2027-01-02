/**
 * Rewrites `x BETWEEN low AND high` into the ordering pair the engine does
 * evaluate (w23-routine/191, w31-routine/298, w31-routine/532).
 *
 * rustledger 0.24.0 refuses the whole query (`type error: cannot compare
 * values`) as soon as a BETWEEN operand is NULL on one row: `payee` on a
 * transaction without one (w23-routine/191), `cost_number` or `cost_date` on a
 * posting held without a cost, `number(price)` on one without a price
 * (w31-routine/298), so on every real ledger. Its `>=` and `<=` read a NULL as not
 * matching, and stock beanquery 0.2.0 reads BETWEEN over a NULL as NULL,
 * which drops the row. BETWEEN is inclusive on both ends, so
 * `x BETWEEN low AND high` is exactly `(x >= low AND x <= high)`, wrapped in
 * parens so the surrounding AND/OR precedence is untouched, and in `WHERE`,
 * `HAVING` and `FROM` the rows are stock's. `NOT x BETWEEN …` reads true on
 * a NULL operand in both engines; the engine's own `x NOT BETWEEN …`, which
 * stock does not parse, becomes `NOT (…)`. Selected or sorted, the pair reads
 * false where stock reads NULL (README, "BQL `BETWEEN`").
 *
 * Only the shape that is provably the same predicate moves:
 *
 * - the operand is a bare or dotted column, a function call whose parentheses
 *   balance (`number(price)`, `getprice('EUR', 'USD', date)`), or one wrapped
 *   in balanced grouping parentheses (`(payee)`, `((payee))`, `(entry.payee)`,
 *   `(lower(payee))`);
 * - both bounds are literals — strings, numbers with an optional minus sign,
 *   or dates — optionally wrapped in balanced grouping parentheses (`('A')`,
 *   `(('A'))`, `(1)`, `(-5.5)`, `(2026-01-01)`);
 * - the BETWEEN stands alone: after the start, `(`, `,` or a clause or
 *   boolean keyword, and before the end, `)`, `,`, `;` or one. An operator on
 *   either side would take the operand or a bound into its own expression
 *   (`2 * x BETWEEN …` compares `2 * x`, `… AND 100 + 5` ends at `100 + 5`).
 *
 * Right after `FROM`, only string bounds move. That filter reads entries,
 * whose number and date columns are never NULL, and the later stages read a
 * `FROM (` as a subquery. Everything else keeps its text. String literals use
 * the family's no-escape rule and are masked so a `between` inside one is
 * never matched. The rewrite changes the text length, so offsets in later
 * engine errors shift like the other stages.
 */

/** Words an operand may follow: the start of a condition or select item. */
const BEFORE_WORDS: ReadonlySet<string> = new Set([
  "select",
  "distinct",
  "where",
  "having",
  "from",
  "and",
  "or",
  "not",
  "by",
]);

/** Words the upper bound may precede: the end of the condition or item. */
const AFTER_WORDS: ReadonlySet<string> = new Set([
  "and",
  "or",
  "as",
  "from",
  "where",
  "group",
  "order",
  "having",
  "limit",
  "pivot",
  "asc",
  "desc",
]);

/** Keywords, which are never a column or a function name. */
const KEYWORDS: ReadonlySet<string> = new Set([
  ...BEFORE_WORDS,
  ...AFTER_WORDS,
  "between",
  "in",
  "is",
  "like",
  "null",
  "true",
  "false",
  "case",
  "when",
  "then",
  "else",
  "end",
  "exists",
  "any",
  "all",
]);

const NAME = /^[A-Za-z_][\w$]*$/;
/** A bare or dotted column. */
const COLUMN = /^([\w$]+)(?:\.([\w$]+))?$/;
const NAME_CHAR = /[\w$]/;
const SPACE = /\s/;
const BETWEEN = /\bbetween\b/gi;
/** A string, a date, or a number with an optional minus sign. */
const LITERAL =
  /'[^']*'|"[^"]*"|\d{4}-\d{2}-\d{2}(?![\w.])|-?\d+(?:\.\d+)?(?![\w.])/y;
const GAP = /\s+/y;
const AND = /\s+and\s+/iy;
const AFTER = /\s*(?:$|[),;]|([A-Za-z_][\w$]*))/y;

type Edit = { start: number; end: number; text: string };

export function rewriteBqlBetween(query: string): string {
  // Same-length mask: literal interiors can never satisfy the scan, and
  // offsets index straight back into the original text.
  const masked = query.replace(
    /'[^']*'|"[^"]*"/g,
    (m) => m[0] + "x".repeat(m.length - 2) + m[0],
  );
  const betweens = [...masked.matchAll(BETWEEN)];
  if (betweens.length === 0) return query;
  const groups = groupsOf(masked);
  let out = "";
  let cursor = 0;
  for (const match of betweens) {
    const edit = betweenEdit(query, masked, groups, match.index);
    // An operand that holds an earlier rewrite keeps its text.
    if (edit === undefined || edit.start < cursor) continue;
    out += query.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return out + query.slice(cursor);
}

/** The ordering pair for the BETWEEN at `at`, if its shape is the same predicate. */
function betweenEdit(
  query: string,
  masked: string,
  groups: Groups,
  at: number,
): Edit | undefined {
  // Forward: two literal bounds (optionally parenthesized), then the end of the condition.
  const lowStart = stickyEnd(GAP, masked, at + "between".length);
  if (lowStart === undefined) return undefined;
  const low = matchBound(masked, lowStart);
  if (low === undefined) return undefined;
  const highStart = stickyEnd(AND, masked, low.end);
  if (highStart === undefined) return undefined;
  const high = matchBound(masked, highStart);
  if (high === undefined) return undefined;
  AFTER.lastIndex = high.end;
  const after = AFTER.exec(masked);
  if (after === null) return undefined;
  if (after[1] !== undefined && !AFTER_WORDS.has(after[1].toLowerCase())) {
    return undefined;
  }

  // Backward: the engine's `NOT BETWEEN`, then the operand.
  let operandEnd = spaceBefore(masked, at);
  const word = wordBefore(masked, operandEnd);
  const negate = masked.slice(word, operandEnd).toLowerCase() === "not";
  if (negate) operandEnd = spaceBefore(masked, word);
  const start = operandStart(masked, groups, operandEnd);
  if (start === undefined) return undefined;
  const before = wordOrMarkBefore(masked, start);
  if (before === undefined) return undefined;
  if (
    before === "from" &&
    !(isQuote(masked[low.literalStart]) && isQuote(masked[high.literalStart]))
  ) {
    return undefined;
  }

  const operand = query.slice(start, operandEnd);
  const lowText = query.slice(lowStart, low.end);
  const highText = query.slice(highStart, high.end);
  const pair = `${operand} >= ${lowText} AND ${operand} <= ${highText}`;
  return {
    start,
    end: high.end,
    text: negate ? `NOT (${pair})` : `(${pair})`,
  };
}

/** A literal bound starting at `at`, optionally wrapped in balanced grouping parentheses. */
function matchBound(
  masked: string,
  at: number,
): { end: number; literalStart: number } | undefined {
  let i = at;
  let depth = 0;
  while (i < masked.length && masked[i] === "(") {
    depth += 1;
    i = spaceAfter(masked, i + 1);
  }
  const literalStart = i;
  const literalEnd = stickyEnd(LITERAL, masked, literalStart);
  if (literalEnd === undefined) return undefined;
  i = literalEnd;
  while (depth > 0) {
    i = spaceAfter(masked, i);
    if (i >= masked.length || masked[i] !== ")") return undefined;
    depth -= 1;
    i += 1;
  }
  return { end: i, literalStart };
}

/** A `)`'s pair: its `(`, and whether the two wrap just one operand. */
type Group = { open: number; isOperand: boolean };
type Groups = ReadonlyMap<number, Group>;

/**
 * The pair of each `)` that closes a `(`, by its offset. Read once, each pair
 * after those inside it: reading back to a `(` for each BETWEEN costs time
 * that grows with the square of the query's length.
 */
function groupsOf(masked: string): Groups {
  const groups = new Map<number, Group>();
  const opens: number[] = [];
  for (const { 0: mark, index } of masked.matchAll(/[()]/g)) {
    if (mark === "(") {
      opens.push(index);
      continue;
    }
    const open = opens.pop();
    if (open === undefined) continue;
    const isOperand = isOperandSpan(masked, groups, open + 1, index);
    groups.set(index, { open, isOperand });
  }
  return groups;
}

/**
 * Where a bare or dotted column, a balanced call, or a parenthesized grouping
 * of one, ending at `end` starts.
 */
function operandStart(
  masked: string,
  groups: Groups,
  end: number,
): number | undefined {
  if (masked[end - 1] === ")") {
    const group = groups.get(end - 1);
    if (group === undefined) return undefined;
    const nameEnd = spaceBefore(masked, group.open);
    const nameStart = wordBefore(masked, nameEnd);
    const name = masked.slice(nameStart, nameEnd);
    if (isName(name)) {
      return masked[nameStart - 1] === "." ? undefined : nameStart;
    }
    return group.isOperand ? group.open : undefined;
  }
  const last = wordBefore(masked, end);
  if (!isName(masked.slice(last, end))) return undefined;
  if (masked[last - 1] !== ".") return last;
  const first = wordBefore(masked, last - 1);
  if (!isName(masked.slice(first, last - 1))) return undefined;
  return masked[first - 1] === "." ? undefined : first;
}

/**
 * Whether what a pair of parentheses holds, from `start` to `end`, is a bare
 * or dotted column, a balanced call, or one wrapped in balanced grouping
 * parentheses. `groups` has every pair inside it.
 */
function isOperandSpan(
  masked: string,
  groups: Groups,
  start: number,
  end: number,
): boolean {
  const lo = spaceAfter(masked, start);
  const hi = spaceBefore(masked, end);
  const inner = groups.get(hi - 1);
  if (inner === undefined) {
    const names = COLUMN.exec(masked.slice(lo, hi));
    return (
      names !== null && names.slice(1).every((name) => !name || isName(name))
    );
  }
  return inner.open === lo
    ? inner.isOperand
    : isName(masked.slice(lo, spaceBefore(masked, inner.open)));
}

/**
 * What stands before the operand at `start`: `start` for the query's start,
 * the mark (`(`, `,`), or the lowercased keyword, when it is one the operand
 * may follow.
 */
function wordOrMarkBefore(masked: string, start: number): string | undefined {
  const end = spaceBefore(masked, start);
  if (end === 0) return "start";
  const mark = masked[end - 1] as string;
  if (mark === "(" || mark === ",") return mark;
  const word = masked.slice(wordBefore(masked, end), end).toLowerCase();
  return BEFORE_WORDS.has(word) ? word : undefined;
}

function isName(word: string): boolean {
  return NAME.test(word) && !KEYWORDS.has(word.toLowerCase());
}

function isQuote(ch: string | undefined): boolean {
  return ch === "'" || ch === '"';
}

/** The start of the run of name characters that ends at `end`. */
function wordBefore(text: string, end: number): number {
  let i = end;
  while (i > 0 && NAME_CHAR.test(text[i - 1] as string)) i -= 1;
  return i;
}

/** `end`, moved back over any whitespace before it. */
function spaceBefore(text: string, end: number): number {
  let i = end;
  while (i > 0 && SPACE.test(text[i - 1] as string)) i -= 1;
  return i;
}

/** `start`, moved forward over any whitespace after it. */
function spaceAfter(text: string, start: number): number {
  let i = start;
  while (i < text.length && SPACE.test(text[i] as string)) i += 1;
  return i;
}

/** Where `pattern` (sticky) ends when it matches at `at`. */
function stickyEnd(
  pattern: RegExp,
  text: string,
  at: number,
): number | undefined {
  pattern.lastIndex = at;
  return pattern.exec(text) === null ? undefined : pattern.lastIndex;
}
