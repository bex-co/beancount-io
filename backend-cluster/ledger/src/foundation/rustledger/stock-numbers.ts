/**
 * Numbers with commas, as stock Beancount reads them (w31-routine/321).
 *
 * Stock's lexer (beancount 3.2.3) reads `[0-9][0-9,]+[0-9]`, then any `.` and
 * digits, as one number wherever a token starts. Its `pydecimal_from_cstring`
 * then refuses the number unless it reads its commas (`stockReadsCommas`):
 * `ValueError: Invalid number format: '1,2'`, and its parser drops the
 * directive. rustledger 0.24.0 reads `note: 1,2` as `1`, and `{1,2 USD}`,
 * `balance … 0 ~ 1,2 USD` and `custom "x" 1,2` without a word, so such a
 * transaction was dropped with no error, or kept where stock drops it.
 * `stockSyntaxErrors` reports each number {@link misgroupedNumbers} finds and
 * drops its directive.
 *
 * Stock also reads two commas after a number's first digit (`1,,234`) as the
 * digits alone, 1234, since it checks no comma among the first three
 * characters. The engine refuses that in an amount and reads `1` in a
 * metadata value, so `parseableFiles` hands it `01,234` instead
 * ({@link withDoubleCommasRead}): the same number, at the same columns.
 *
 * Both read the file as stock's lexer does (`readTokens`), so a run of digits
 * and commas in a string, a comment, an account (`Assets:1,2`) or a currency
 * (`USD1,2`) is no number. Tokens are read only on the lines that hold a run
 * the scan is after, so a file without one costs a look at each comma.
 */
import { stockReadsCommas } from "./posting-syntax-errors";
import { readTokens, type TokenSpan } from "./stray-quotes";

/** Whether `char` is a digit or a comma, which a number stock's lexer reads runs over. */
const inNumber = (char: string | undefined) =>
  char === "," || (char !== undefined && char >= "0" && char <= "9");

/** A number's digits and commas, without its `.` and the digits after it. */
const integerPart = (number: string) => {
  const dot = number.indexOf(".");
  return dot === -1 ? number : number.slice(0, dot);
};

/**
 * Each number token stock's lexer reads in `source` with a comma in it whose
 * digits and commas `picks`, in order. Tokens are read only on the lines with
 * a run of digits and commas `picks`: a token is such a run, or the end of
 * one after an account, a currency or a date, which `picks` too wherever it
 * picks the run.
 */
function numbersPicked(
  source: string,
  picks: (digits: string) => boolean,
): TokenSpan[] {
  const lines: Array<readonly [number, number]> = [];
  for (
    let comma = source.indexOf(",");
    comma !== -1;
    comma = source.indexOf(",", comma + 1)
  ) {
    if (!inNumber(source[comma - 1]) || source[comma - 1] === ",") continue;
    // The run the comma is in, from its first digit to its last: `1,234,` is
    // `1,234` and a comma.
    let start = comma;
    while (inNumber(source[start - 1])) start -= 1;
    while (source[start] === ",") start += 1;
    let end = comma;
    while (inNumber(source[end])) end += 1;
    const runEnd = end;
    while (source[end - 1] === ",") end -= 1;
    if (
      picks(source.slice(start, end)) &&
      comma >= (lines[lines.length - 1]?.[1] ?? 0)
    ) {
      const lineEnd = source.indexOf("\n", comma);
      lines.push([
        source.lastIndexOf("\n", comma) + 1,
        lineEnd === -1 ? source.length : lineEnd,
      ]);
    }
    comma = runEnd - 1;
  }
  if (lines.length === 0) return [];
  const numbers: TokenSpan[] = [];
  let next = 0;
  readTokens(
    source,
    0,
    lines[lines.length - 1]![1],
    (at) => {
      while (lines[next]![1] < at) next += 1;
      return lines[next]![0] <= at;
    },
    (token, kind) => {
      if (
        kind === "number" &&
        picks(integerPart(source.slice(token.start, token.end)))
      ) {
        numbers.push(token);
      }
    },
  );
  return numbers;
}

/** Whether stock refuses a number of these digits and commas. */
const refused = (digits: string) => !stockReadsCommas(digits);

/**
 * Each number stock's lexer reads in `source` whose commas it refuses (`1,2`,
 * `1,23`, `12,34.5`, `1234,567`, `12,,345`), in order.
 */
export function misgroupedNumbers(source: string): TokenSpan[] {
  return numbersPicked(source, refused);
}

/** Two commas after a number's first digit, which stock reads (`1,,234`). */
const doubled = (digits: string) =>
  digits[1] === "," && digits[2] === "," && stockReadsCommas(digits);

/**
 * `source` with each number stock reads with two commas after its first digit
 * (`1,,234`, `0,,001.5`) written with a zero before that digit and one comma
 * (`01,234`), which the engine reads as stock reads the number written; each
 * is as long as it was. `source` itself when there is none.
 */
export function withDoubleCommasRead(source: string): string {
  if (!source.includes(",,")) return source;
  const numbers = numbersPicked(source, doubled);
  if (numbers.length === 0) return source;
  let read = "";
  let last = 0;
  for (const { start } of numbers) {
    read += `${source.slice(last, start)}0${source[start]},`;
    last = start + 3;
  }
  return read + source.slice(last);
}
