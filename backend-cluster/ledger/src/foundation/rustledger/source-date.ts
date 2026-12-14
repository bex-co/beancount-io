/**
 * A date as written in ledger source, as Beancount's lexer reads one
 * (`[0-9]{4,}[\-/][0-9]+[\-/][0-9]+`, `beancount/parser/lexer.l`): four digits
 * or more, `-` or `/`, the month, `-` or `/`, the day, each part converted
 * with `int()`. So `2026/08/30` and `2026-8-30` are dates as much as
 * `2026-08-30` (w31-routine/106), and so are `2026-08-030` and `02026-08-30`
 * (w31-routine/258). Matching only the zero-padded dash form left such an entry with
 * no source slice, so it could not be read or edited by its hash.
 * `managed-price-overlay.ts` reads price dates this way too (w1/163).
 */
export const SOURCE_DATE = String.raw`\d{4,}[-/]\d+[-/]\d+`;

/**
 * The keyword or flag that opens a dated directive right after its date (with
 * optional horizontal whitespace, e.g. `2026-01-01*`, `2026-01-02balance`,
 * `2026-01-02priceQAPX`, `2026-01-02event"loc"`; w31-routine/564). Matches
 * Beancount's Flex lexer so `#tag`, `USD`, or `balances` is never mistaken for
 * a directive header, and works on both single-line and full-file (`y`) scans.
 */
export const DATED_HEADER_TOKEN =
  String.raw`(?:open|close|pad|balance|note|document)(?=[ \t\r\n]|$)` +
  String.raw`|(?:commodity|price)(?=[ \t\r\nA-Z/]|$)` +
  String.raw`|(?:event|query|custom)(?=[ \t\r\n"]|$)` +
  String.raw`|txn(?=[ \t\r\n"#;^]|$)` +
  String.raw`|[*!&?%]` +
  String.raw`|#(?![A-Za-z0-9_/.-])` +
  String.raw`|[A-Z](?=[ \t\r\n;]|$)`;

/**
 * A metadata key and its colon as stock's lexer reads them (`[a-z][A-Za-z0-9_-]+:`
 * after a line's start or horizontal whitespace: `  due:`, `pushmeta due:`,
 * w31-routine/609). The `:` closes the key's `KEY` + `COLON` tokens, so a
 * date (or a `-` before one) right after it starts a fresh date token,
 * whereas an account colon (`Assets:2026-01-005`, `Assets:2025ab:2026-01-005`)
 * or a single-character invalid key (`  a:2026-02-30`) never matches here.
 */
const METADATA_KEY_COLON = String.raw`(?:(?<![^\n])|[ \t\r])[a-z][A-Za-z0-9_-]+:`;

/**
 * Where stock's lexer starts a date token: either right after a metadata
 * key's colon (and any leading `-` signs: `  due:2026-02-30`,
 * `pushmeta due:02026-01-05`, `  due:-2026-02-30`), or where no account, tag,
 * link, currency, key or number runs into it (`Assets:2026-01-005`,
 * `#trip-2026-01-005`, `Assets:X-2026-01-005`, `1,2026-01-05`). A `-` after
 * a space or a bracket is a sign of its own (`due: -2026-02-30`). A
 * lookbehind, to go before {@link SOURCE_DATE} in a pattern with the `u` flag.
 */
export const DATE_TOKEN_START = String.raw`(?:(?<=${METADATA_KEY_COLON}-*)|(?<![\w:.'#^/]|\P{ASCII}|\d,|(?:[\w:.'#^/-]|\P{ASCII})-))`;

const SOURCE_DATE_PREFIX = /^(\d{4,})[-/](\d+)[-/](\d+)/u;

/** `digits` without leading zeros, padded with zeros to `width`. */
const padded = (digits: string, width: number) =>
  digits.replace(/^0+(?=\d)/u, "").padStart(width, "0");

/**
 * The `YYYY-MM-DD` date the engine reports for a line that starts with a
 * source date, or `undefined` when the line does not start with one. A date
 * stock refuses (`2026-13-05`, `20260-01-05`) comes back as written, its parts
 * padded the same way, and matches no date the engine reports.
 */
export function sourceDateOf(line: string): string | undefined {
  const match = SOURCE_DATE_PREFIX.exec(line);
  if (match === null) return undefined;
  const [, year, month, day] = match;
  return `${padded(year!, 4)}-${padded(month!, 2)}-${padded(day!, 2)}`;
}

const SOURCE_DATE_PARTS = /^(\d{4,})([-/])(\d+)([-/])(\d+)$/u;

/**
 * `written`, a {@link SOURCE_DATE}, spelled as the engine's lexer reads a
 * date: a four-digit year, a month and a day of one or two digits, its
 * separators kept (w31-routine/258). Each part loses its leading zeros down to that
 * width, so the spelling is never longer than `written`. `written` itself when
 * the engine reads it already, or when stock refuses its value (a year of 0 or
 * past 9999, a month or day past 99), which the engine is left to refuse.
 */
export function engineSpelling(written: string): string {
  const match = SOURCE_DATE_PARTS.exec(written);
  if (match === null) return written;
  const [, year, dash, month, slash, day] = match as unknown as string[];
  if (year!.length === 4 && month!.length <= 2 && day!.length <= 2) {
    return written;
  }
  const [y, m, d] = [year!, month!, day!].map((part) => padded(part, 1));
  if (y!.length > 4 || y === "0" || m!.length > 2 || d!.length > 2) {
    return written;
  }
  const width = (part: string) => Math.min(part.length, 2);
  return `${padded(y!, 4)}${dash}${padded(m!, width(month!))}${slash}${padded(d!, width(day!))}`;
}
