import { isSkippedLine } from "./skipped-line";

/**
 * A date as Beancount's lexer reads one, its year, month and day captured:
 * at least four digits, then the month and the day, each part after `-` or `/`.
 */
const STOCK_DATE = /^(\d{4,})[-/](\d+)[-/](\d+)/;

/**
 * Whether `value` is a date Beancount's lexer refuses: it builds each date
 * with Python's `datetime.date`, each part read as a C `int` (its low 32
 * bits), so `2026-02-30`, `0000-00-00`, `2026-13-01` and `10000-01-01` are
 * its `ValueError`, and it drops the statement that holds one (w31-routine/259).
 */
export function isRefusedDate(value: string): boolean {
  const parts = STOCK_DATE.exec(value);
  if (!parts || parts[0].length !== value.length) return false;
  const [year, month, day] = parts
    .slice(1)
    .map((digits) => Number(BigInt.asIntN(32, BigInt(digits))));
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) {
    return true;
  }
  // Day 0 of the next month is the last of this one.
  const last = new Date(0);
  last.setUTCFullYear(year, month, 0);
  return day > last.getUTCDate();
}

const NON_ASCII = String.raw`[^\x00-\x7f]`;
/** An account as stock's lexer reads one: `{ACCOUNTTYPE}(:{ACCOUNTNAME})+`. */
const ACCOUNT = new RegExp(
  String.raw`^(?:[A-Z]|${NON_ASCII})(?:[A-Za-z0-9-]|${NON_ASCII})*` +
    String.raw`(?::(?:[A-Z0-9]|${NON_ASCII})(?:[A-Za-z0-9-]|${NON_ASCII})*)+`,
);
/** A currency or a bool, or a capital alone before whitespace or the line's end. */
const CAPITALS =
  /^(?:[A-Z][A-Z0-9'._-]*[A-Z0-9]|TRUE|FALSE|NULL|[A-Z](?=[ \t]|$))/;
/** A metadata key, or one of stock's keywords read as far as it goes (`notes` is `note`, then an invalid `s`). */
const LOWERCASE =
  /^(?:[a-z][A-Za-z0-9_-]+:|txn|balance|open|close|commodity|pad|event|query|custom|price|note|document|pushtag|poptag|pushmeta|popmeta|option|plugin|include)/;
/** A number as stock's lexer takes one; it refuses it unless it reads its commas ({@link readsCommas}). */
const NUMBER = /^(?:\d[\d,]+\d|\d+)(?:\.\d*)?/;

/**
 * Whether stock reads the commas in `number`, a number its lexer took, or
 * refuses it (w31-routine/321). Its `pydecimal_from_cstring` (beancount 3.2.3) checks
 * no comma among the first three characters, wants three digits before each
 * later one since the comma before it, and three after the last before the
 * `.` or the end: `1,234` and `1,,234` read, `1,00` and `12,,345` do not. The
 * ledger service's `stockReadsCommas` is the same rule.
 */
function readsCommas(number: string): boolean {
  let digits = 0;
  let comma = false;
  for (let at = 0; at < number.length; at += 1) {
    const char = number[at];
    if (char === ".") break;
    if (char !== ",") {
      digits += 1;
    } else if (at > 2 && digits !== 3) {
      return false;
    } else {
      comma = true;
      digits = 0;
    }
  }
  return !comma || digits === 3;
}
/** A link, or punctuation stock's lexer reads as a token (`-`, `(`, `@`, `{`, `,`, `|`, `~`, a tag's `#`, `/`). */
const PUNCTUATION = /^(?:\^[A-Za-z0-9_/.-]|[@{},~+\-/()*:|#!&?%])/;

/**
 * Whether stock's lexer refuses the token a column-0 line starts with
 * (w31-routine/270), read outside a string with its stray quotes masked
 * (`withStrayQuotesMasked`), and with the `\r` of a CRLF line break: an
 * invalid token (`remember`, `Amex`, `Paid`, `café`, `$4.50`, `=`, `.50`,
 * `^`, a `'` a never-closing `"` was masked to, a capital alone before a
 * `\r`), a number whose commas stock refuses (`1,00`, `12,,345`) or a date
 * that is no calendar day (`2026-13-45`). A blank line, an indented one, a `;` comment,
 * a line Beancount skips and a string start with none; nor does a token stock
 * reads (`TODO`, `12`, `- x`, `Assets:Cash`, `notes`, `https:`, `#tag`, a
 * capital alone before a space or an LF line break).
 *
 * Stock's parser, which still needs that token to tell whether the dated
 * directive straight above goes on, drops that directive with it: a coffee
 * with `remember to ask for a receipt` typed under it is in no balance of
 * `bean-check`, `bea check` or Fava, and since w31-routine/270 in none of the ledger
 * service's. The ledger service reads the same rule (`refusesLineStart` in
 * `backend-cluster/ledger/src/foundation/rustledger/parse-refused-directives.ts`);
 * packages share no code, so it is restated here. Each package's tests keep
 * an identical table of lines and stock's verdicts
 * (`__tests__/refused-line-starts.ts`) and run it through their own copy, so
 * a rule added to one copy belongs in the other. A capital alone on the
 * file's last line, with no line break after it, is refused there too; every
 * file this package writes ends in a line break, so that case does not arise
 * here.
 */
export function refusesLineStart(line: string): boolean {
  const first = line[0];
  if (
    first === undefined ||
    first === " " ||
    first === "\t" ||
    first === "\r" ||
    first === ";" ||
    first === '"' ||
    isSkippedLine(line)
  ) {
    return false;
  }
  if (/\d/.test(first)) {
    const date = STOCK_DATE.exec(line)?.[0];
    if (date !== undefined) return isRefusedDate(date);
    return !readsCommas(NUMBER.exec(line)![0]);
  }
  if (/[A-Z]/.test(first) || first.charCodeAt(0) > 0x7f) {
    return !ACCOUNT.test(line) && !CAPITALS.test(line);
  }
  if (/[a-z]/.test(first)) return !LOWERCASE.test(line);
  return !PUNCTUATION.test(line);
}
