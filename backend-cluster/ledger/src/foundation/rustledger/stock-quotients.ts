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
 * `Decimal`'s results, so only an expression that divides is rewritten, whole;
 * a `custom` value, where the engine evaluates no expression at all, is
 * {@link withStockCustomValues}'.
 *
 * The value replaces the expression, padded with spaces where it is shorter,
 * so no line moves; a longer one (`100 / 3` is `33.33333333333333333333333333`)
 * moves what follows it on its line, as an interpolated figure does. Strings,
 * `;` comments, dates (`2026/02/01`), words (accounts, currencies, tags,
 * links, keys) and a futures currency after a number (`5/2USD` is `5` of
 * `/2USD`, which `unreadable-currencies.ts` reports) are left alone, as are a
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
 * A string, a comment, a date or a word matched whole; or a run of numbers,
 * signs, operators, parentheses and blanks that starts with a number, a sign
 * or a `(`, captured. One character class, so a long run costs one pass.
 */
const QUOTIENT_OR_TOKEN_RE = new RegExp(
  [...SKIPPED, String.raw`([-+(\d](?:[\d,.()+\-* \t\r]|${SLASH})*)`].join("|"),
  "gu",
);
/**
 * {@link QUOTIENT_OR_TOKEN_RE} for a `custom` line's values, where a date is
 * a value of its own: a run stops at the blank before one, so the expressions
 * after it are read too.
 */
const CUSTOM_VALUE_OR_TOKEN_RE = new RegExp(
  [
    ...SKIPPED,
    String.raw`([-+(\d](?:[\d,.()+\-*]|[ \t\r](?!${DATE})|${SLASH})*)`,
  ].join("|"),
  "gu",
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

/**
 * A string literal (possibly multiline), a `;` comment, a skipped column-0
 * line (`*`, `#`, …), or a `custom` directive's dated line from its keyword
 * (spaced or date-glued, w31-routine/605) to the end of its values: strings
 * (which may run on over lines), `;` comments and anything else up to the
 * line's end. Strings, comments and skipped lines are matched whole first so a
 * line inside a multiline string (e.g. a `note` comment, transaction narration
 * or metadata string) is never mistaken for a `custom` directive, and a `"` in
 * a comment or skipped line opens nothing. The keyword is captured, then the
 * values.
 */
const CUSTOM_LINE_OR_TOKEN_RE = withStockLines(
  new RegExp(
    String.raw`${STRING}|;[^\n]*|^${SKIPPED_LINE}|^(${DATE}[ \t\r]*custom)(?=[ \t\r"])((?:${STRING}|;[^\n]*|[^\n";])*)`,
    "gmu",
  ),
);

/**
 * `source` with each number expression in a `custom` directive's values that
 * holds an operator or a parenthesis written as the number stock's `Decimal`
 * gives it (w31-routine/267, w31-routine/605).
 *
 * Stock's grammar takes a number expression wherever a `custom` value holds a
 * number, as it does in an amount: `custom "budget" Expenses:Food:Coffee
 * "monthly" 40 + 10 USD` is the one amount `50 USD`, `(300) USD` is `300
 * USD`, `7 -5 USD` is `2 USD` and `(2 + 3)` is `5`. rustledger 0.24.0's
 * `custom` values take only a number, with at most a sign: it read `40 + 10
 * USD` as `40` and `10 USD`, with no error, so the Budget page dropped that
 * budget, `-(1) USD` as `1`, and refused `(50) USD` with `bare currency
 * literal is not a valid custom directive value`, losing the directive.
 *
 * Only a `custom` line's own values are read: the engine evaluates these
 * expressions in an amount, a cost, a price, a `balance`, a `price` directive
 * and metadata, so every other line is left alone, as are a `custom` entry's
 * metadata lines and any line inside a multiline string literal. The limits
 * and padding are {@link withStockQuotients}': a division by zero, a value
 * past 28 whole digits and a run of more than 100 parentheses stay as written,
 * strings, comments, dates, accounts and other words are not read, and no line
 * moves. It runs before {@link withStockQuotients}, which would leave `3.7
 * 54.59 / 6 - 50.31` as `3.7 -41.21…` for this to read as one subtraction.
 * Editing and source slices read the text as written. The live check is
 * `scripts/custom-expressions.ts`.
 */
export function withStockCustomValues(source: string): string {
  if (!source.includes("custom")) return source;
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = bom === "" ? source : source.slice(1);
  const rewritten = body.replace(
    CUSTOM_LINE_OR_TOKEN_RE,
    (line, keyword?: string, values?: string) => {
      if (keyword === undefined || values === undefined) return line;
      const written = values.replace(
        CUSTOM_VALUE_OR_TOKEN_RE,
        (token, run?: string) =>
          run === undefined
            ? token
            : withValuesIn(run, ({ literal }) => !literal),
      );
      return written === values ? line : keyword + written;
    },
  );
  return rewritten === body ? source : bom + rewritten;
}
