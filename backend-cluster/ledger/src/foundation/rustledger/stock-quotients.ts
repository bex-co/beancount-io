import {
  numberExpressions,
  type Decimal,
  type NumberExpression,
} from "./posting-syntax-errors";
import { withStockLines } from "./stock-lines";
import { SKIPPED_LINE } from "./tag-lines";

/**
 * A division in ledger text, written as the number stock gives it (w31-routine/228).
 *
 * Beancount evaluates a number expression with Python's `Decimal`. An exact
 * quotient keeps the ideal exponent, the dividend's minus the divisor's, or
 * the fewest places that hold it where that is too few (`5 / 2` is `2.5`,
 * `0.5 / 0.25` is `2`, `7.50 / 2.5` is `3.0`); an inexact one is rounded
 * half-even to 28 significant digits (`10 / 3` is `3.333333333333333333333333333`).
 * Tolerance is inferred from the places a number carries, so the places are
 * part of the value. rustledger 0.24.0 often adds one (`2.50`, `0.750`,
 * `2.0`) and keeps 29 digits of an inexact quotient, so `5 / 2 USD` against
 * `-2.54 USD` was refused unbalanced where stock reads it clean, `0.5 / 0.25
 * USD` against `-2.04 USD` read clean where stock refuses it, and a balance of
 * `-5 / 2 USD` failed against `-2.54 USD`. The engine's `+`, `-` and `*` give
 * `Decimal`'s results, so only an expression that divides is rewritten, whole.
 * A `custom` line's values are left alone: since 0.25 the engine evaluates
 * them as stock does, and a quotient written as a negative number after
 * another value (`3.7 54.59 / 6 - 50.31`) would read as one subtraction
 * (w31-routine/267, w6/m14).
 *
 * The value replaces the expression, padded with spaces where it is shorter,
 * so no line moves; a longer one (`100 / 3` is `33.33333333333333333333333333`)
 * moves what follows it on its line, as an interpolated figure does. Strings,
 * `;` comments, dates (`2026/02/01`), words (accounts, currencies, tags,
 * links, keys) and a futures currency after a number (`5/2USD` is `5` of
 * `/2USD`) are left alone, as are a
 * malformed expression, a division by zero, which stock's parser cannot
 * evaluate, a value with more than 28 digits before the point, which the
 * engine cannot hold, and a run that opens more than 100 parentheses. Editing
 * and source slices read the text as written. The live check is
 * `scripts/stock-quotients.ts`.
 */

/**
 * A `/` stock's lexer reads as one: not the start of a futures currency
 * (`/ESZ24`, `/2USD`), the longer match flex prefers.
 */
const SLASH = String.raw`\/(?![A-Z0-9'._-]*[A-Z])`;
const DATE = String.raw`\d{4,}[-/]\d+[-/]\d+`;
/**
 * A string literal as stock's lexer reads one (`"([^\\"]|\\.)*"` in flex):
 * runs across line breaks, and `\` escapes any character except `\n` (including
 * `\"`, `\\`, and `\r` in a CRLF `\\\r\n` sequence).
 */
const STRING = String.raw`"(?:[^"\\]|\\[^\n])*"`;
/** A division, the cheap test that gates the scans. */
const DIVISION_RE = new RegExp(String.raw`[\d)][ \t\r]*${SLASH}`, "u");
/** A string, a comment, a date, a tag or a link matched whole, or a division. */
const DIVISION_OR_QUOTED_RE = new RegExp(
  String.raw`${STRING}|;[^\n]*|${DATE}|[#^][\p{L}\p{N}_/.-]*|([\d)][ \t\r]*${SLASH})`,
  "gu",
);
/** A string, a comment, a date or a word, each matched whole and left alone. */
const SKIPPED = [
  STRING,
  String.raw`;[^\n]*`,
  DATE,
  String.raw`[\p{L}_#^][\p{L}\p{M}\p{N}_#^'./:-]*`,
];
/**
 * A `custom` directive's dated line, from its keyword (spaced or date-glued,
 * w31-routine/605) to the end of its values: strings, which may run on over
 * lines, `;` comments and anything else up to the line's end.
 */
const CUSTOM_LINE = String.raw`^\uFEFF?${DATE}[ \t\r]*custom(?=[ \t\r"])(?:${STRING}|;[^\n]*|[^\n";])*`;
/**
 * A `custom` line, a column-0 line stock skips (a `"` on it opens nothing), a
 * string, a comment, a date or a word matched whole; or a run of numbers,
 * signs, operators, parentheses and blanks that starts with a number, a sign
 * or a `(`, captured. One character class, so a long run costs one pass.
 */
const QUOTIENT_OR_TOKEN_RE = withStockLines(
  new RegExp(
    [
      CUSTOM_LINE,
      `^${SKIPPED_LINE}`,
      ...SKIPPED,
      String.raw`([-+(\d](?:[\d,.()+\-* \t\r]|${SLASH})*)`,
    ].join("|"),
    "gmu",
  ),
);
/** The most digits before the point the engine's decimal holds in full. */
const WHOLE_DIGITS = 28;
/**
 * The most parentheses a run may open: the reader recurses into each, so a
 * run of thousands would overflow the stack and fail the whole parse.
 */
const MAX_PARENTHESES = 100;

/** Whether `source` divides outside its strings, comments, dates, tags and links. */
function mayDivide(source: string): boolean {
  if (!DIVISION_RE.test(source)) return false;
  for (const match of source.matchAll(DIVISION_OR_QUOTED_RE)) {
    if (match[1] !== undefined) return true;
  }
  return false;
}

/** A value in fixed point at its exponent, or `undefined` past the engine's range. */
function fixedPoint({ value, exponent }: Decimal): string | undefined {
  const text = value.toFixed(Math.max(0, -exponent));
  const whole = text.replace(/^-/u, "").split(".")[0]!;
  return whole.length > WHOLE_DIGITS ? undefined : text;
}

/** `run` with each expression in it that `rewrites` picks written as its value. */
function withValuesIn(
  run: string,
  rewrites: (expression: NumberExpression) => boolean,
): string {
  if (run.split("(").length - 1 > MAX_PARENTHESES) return run;
  let written = "";
  let at = 0;
  for (const expression of numberExpressions(run)) {
    if (!rewrites(expression)) continue;
    const { start, end, value } = expression;
    const number = fixedPoint(value);
    if (number === undefined) continue;
    written += run.slice(at, start) + number.padEnd(end - start);
    at = end;
  }
  return at === 0 ? run : written + run.slice(at);
}

/**
 * `source` with each number expression that divides written as the number
 * stock's `Decimal` gives it: `5 / 2` is `2.5  `, `0.5 / 0.25` is `2` and
 * padding, `10 / 3` is `3.333333333333333333333333333`. See above.
 */
export function withStockQuotients(source: string): string {
  if (!mayDivide(source)) return source;
  return source.replace(QUOTIENT_OR_TOKEN_RE, (token, run?: string) =>
    run === undefined || !run.includes("/")
      ? token
      : withValuesIn(run, ({ divides }) => divides),
  );
}
