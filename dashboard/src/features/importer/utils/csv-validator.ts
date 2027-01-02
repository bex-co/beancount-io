/**
 * CSV validation utilities
 */

import type {
  AmountColumnCurrency,
  DateOrder,
  MixedDateOrder,
  ParsedRow,
  PostingColumn,
} from "../types";
import { parseDecimalNumber } from "@/common/lib/beancount/decimal-number";
import { foldAccents } from "@/common/lib/beancount/account-search";
import currencyList from "@/common/lib/beancount/ledger-currencies.json";

/**
 * Validate date format (YYYY-MM-DD)
 */
export function isValidDateFormat(dateStr: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
}

const MONTH_ABBREVIATIONS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

const EITHER_ORDER: readonly DateOrder[] = ["mdy", "dmy"];
// The CLI reads dotted dates day first only (`%d.%m.%Y`, `%d.%m.%y`); no bank
// writes `08.25.2026`.
const DAY_FIRST_ONLY: readonly DateOrder[] = ["dmy"];

type DateCell =
  /** A spelling whose month is never in doubt; `iso` may be off the calendar. */
  | { kind: "fixed"; iso: string }
  /** Day and month as numbers, in an order the column decides. */
  | {
      kind: "numeric";
      first: number;
      second: number;
      year: number;
      orders: readonly DateOrder[];
    };

function isoDateOf(year: number, month: number, day: number): string {
  const pad = (value: number, width: number) =>
    String(value).padStart(width, "0");
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** Python's `%y` pivot, as the CLI reads `08/25/26`: 69–99 are 1900s. */
function fullYear(twoDigits: number): number {
  return twoDigits < 69 ? 2000 + twoDigits : 1900 + twoDigits;
}

const YEAR_FIRST =
  /^(?<year>\d{4})(?<sep>[-/])(?<month>\d{1,2})\k<sep>(?<day>\d{1,2})$/;
const YEAR_FIRST_COMPACT = /^(?<year>\d{4})(?<month>\d{2})(?<day>\d{2})$/;
const DAY_MONTH_YEAR = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/;
const DAY_MONTH_SHORT_YEAR = /^(\d{1,2})([/.])(\d{1,2})\2(\d{2})$/;
const DAY_NAMED_MONTH =
  /^(?<day>\d{1,2})\s+(?<month>[a-z]{3})\s+(?<year>\d{4}|\d{2})$/i;
const NAMED_MONTH_DAY =
  /^(?<month>[a-z]{3})\s+(?<day>\d{1,2}),\s*(?<year>\d{4})$/i;

/**
 * A time of day after a cell's date, the pattern `bea` reads timed cells
 * with (`_TIME_OF_DAY` in both `cli` and `bea_engine` csv_mapper, pinned
 * alike): `T` or a space, `HH:MM`, optional seconds and fraction, an
 * optional AM/PM and a `Z`, `±HH`, `±HHMM` or `±HH:MM` offset, or a zone
 * name after a space.
 */
const TIME_OF_DAY =
  /(?<sep>T|\s+)(?<hour>\d{1,2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.(?<fraction>\d{1,6}))?)?(?<meridiem>\s*[AaPp][Mm])?(?<zone>\s*(?:Z|[+-]\d{2}(?::?\d{2})?)|\s+[A-Z]{2,5})?$/;

/** The zone names `bea` reads after a time of day, as its fixed offsets'
 * table (`ZONE_NAMES` in both csv_mapper copies, pinned alike). */
const ZONE_NAMES = new Set([
  "UTC",
  "GMT",
  "EST",
  "EDT",
  "CST",
  "CDT",
  "MST",
  "MDT",
  "PST",
  "PDT",
  "AKST",
  "AKDT",
  "HST",
]);

/**
 * Whether a `_TIME_OF_DAY` match states a time `bea` can read, judged as
 * its `_clock` judges: a meridiem hour is 1–12, the clock fields are in
 * range, a zone name is one `ZONE_NAMES` knows, and an offset's minutes
 * and total are in range (`25:00`, `13:00 PM`, `XYZ` and `+24:00` state
 * none). The time itself is never converted and never booked.
 */
function readsTimeOfDay(match: RegExpExecArray): boolean {
  const groups = match.groups ?? {};
  let hour = Number(groups.hour);
  const minute = Number(groups.minute);
  const second = Number(groups.second ?? 0);
  const meridiem = (groups.meridiem ?? "").trim().toUpperCase();
  if (meridiem) {
    if (hour < 1 || hour > 12) return false;
    hour = (hour % 12) + (meridiem === "PM" ? 12 : 0);
  }
  if (hour > 23 || minute > 59 || second > 59) return false;
  const zone = (groups.zone ?? "").trim();
  if (zone === "" || zone === "Z") return true;
  if (/^[A-Za-z]/.test(zone)) return ZONE_NAMES.has(zone);
  const minutes = zone.length > 3 ? Number(zone.slice(-2)) : 0;
  if (minutes > 59) return false;
  return Number(zone.slice(1, 3)) * 60 + minutes < 24 * 60;
}

/**
 * Read one date cell in the spellings `bea import --csv auto` reads
 * (`cli/src/cli/csv_mapper.py` `_DATE_FORMATS`), plus one-digit month and
 * day in year-first dates as `strptime` allows (`2026-8-3`, `2026/08/02`).
 * A time of day after the date is read apart and left behind, as `bea`
 * reads it (w1/415): the row books on the date written. Null when no
 * accepted spelling reads it.
 */
function readDateCell(value: string): DateCell | null {
  let cell = value.trim();
  const clock = TIME_OF_DAY.exec(cell);
  if (clock && readsTimeOfDay(clock)) cell = cell.slice(0, clock.index);
  const yearFirst = (YEAR_FIRST.exec(cell) ?? YEAR_FIRST_COMPACT.exec(cell))
    ?.groups;
  if (yearFirst) {
    const { year, month, day } = yearFirst;
    return { kind: "fixed", iso: isoDateOf(+year, +month, +day) };
  }
  let match = DAY_MONTH_YEAR.exec(cell);
  if (match) {
    return {
      kind: "numeric",
      first: +match[1],
      second: +match[3],
      year: +match[4],
      orders: match[2] === "." ? DAY_FIRST_ONLY : EITHER_ORDER,
    };
  }
  // `08/25/26`, and DKB's `15.01.26`.
  match = DAY_MONTH_SHORT_YEAR.exec(cell);
  if (match) {
    return {
      kind: "numeric",
      first: +match[1],
      second: +match[3],
      year: fullYear(+match[4]),
      orders: match[2] === "." ? DAY_FIRST_ONLY : EITHER_ORDER,
    };
  }
  // `25 Aug 2026`, NAB's `25 Aug 26` (w1/617), and `Aug 25, 2026`.
  const named = (DAY_NAMED_MONTH.exec(cell) ?? NAMED_MONTH_DAY.exec(cell))
    ?.groups;
  const month = named
    ? MONTH_ABBREVIATIONS.indexOf(named.month.toLowerCase()) + 1
    : 0;
  if (!named || month === 0) return null;
  // A two-digit year pivots as `%y` does, like DKB's.
  const year = named.year.length === 2 ? fullYear(+named.year) : +named.year;
  return { kind: "fixed", iso: isoDateOf(year, month, +named.day) };
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * The orders a numeric date can be read in: the month from 1 to 12 and the
 * day on the calendar in it, as `bea import --csv auto`'s strptime reads a
 * cell under an order or not at all. An off-calendar day (`31/04/2026`,
 * `29/02/2026`) proves no order, though its row is still named a calendar
 * mistake; counting it would let one mistyped date decide the whole column.
 */
function possibleOrders(
  cell: Extract<DateCell, { kind: "numeric" }>,
): DateOrder[] {
  return cell.orders.filter((order) => {
    const month = order === "mdy" ? cell.first : cell.second;
    const day = order === "mdy" ? cell.second : cell.first;
    if (month < 1 || month > 12) return false;
    const maxDay =
      month === 2 && isLeapYear(cell.year) ? 29 : DAYS_IN_MONTH[month - 1];
    return day >= 1 && day <= maxDay;
  });
}

/**
 * How a date column's day/month order was decided.
 * - `decided`: a cell proves the order (a day over 12), or no cell needs one.
 * - `assumed`: no cell decides; `order` is the app language's, and `example`
 *   is a cell that reads differently the other way, for the reader to check.
 * - `mixed`: cells prove both orders, so no numeric date can be trusted.
 */
type DateOrderReading =
  | { kind: "decided"; order: DateOrder }
  | { kind: "assumed"; order: DateOrder; example: string }
  | ({ kind: "mixed" } & MixedDateOrder);

/**
 * Decide one date column's day/month order from every cell, as the CLI does
 * (`date_order`): a cell that only one order reads (`25/08/2026`) decides
 * it, a column proving both is refused, and with no proof `fallback` (the
 * app language's order) is used and reported.
 */
function resolveDateOrder(
  values: string[],
  cells: (DateCell | null)[],
  fallback: DateOrder,
): DateOrderReading {
  let dayFirst: string | undefined;
  let monthFirst: string | undefined;
  let example: string | undefined;
  cells.forEach((cell, index) => {
    if (cell?.kind !== "numeric") return;
    const orders = possibleOrders(cell);
    const value = values[index].trim();
    if (orders.length === 1) {
      if (orders[0] === "dmy") dayFirst ??= value;
      else monthFirst ??= value;
    } else if (orders.length === 2 && cell.first !== cell.second) {
      example ??= value;
    }
  });
  if (dayFirst !== undefined && monthFirst !== undefined) {
    return { kind: "mixed", dayFirst, monthFirst };
  }
  if (dayFirst !== undefined) return { kind: "decided", order: "dmy" };
  if (monthFirst !== undefined) return { kind: "decided", order: "mdy" };
  return example === undefined
    ? { kind: "decided", order: fallback }
    : { kind: "assumed", order: fallback, example };
}

function isoOfCell(cell: DateCell, order: DateOrder): string {
  if (cell.kind === "fixed") return cell.iso;
  const used = cell.orders.includes(order) ? order : cell.orders[0];
  return used === "mdy"
    ? isoDateOf(cell.year, cell.first, cell.second)
    : isoDateOf(cell.year, cell.second, cell.first);
}

/**
 * A bank date cell as `YYYY-MM-DD` under `order`, or the cell as written when
 * no accepted spelling reads it. A day or month off the calendar
 * (`31/02/2026`) still comes back in ISO form (`2026-02-31`), so `parseDate`
 * names it as a calendar mistake rather than a spelling one.
 */
export function readBankDate(value: string, order: DateOrder): string {
  const cell = readDateCell(value);
  return cell ? isoOfCell(cell, order) : value;
}

/** One date cell as its row carries it (see `ParsedRow`). */
type ColumnDate = Pick<ParsedRow, "date" | "dateInput" | "dateMixedOrder">;

/**
 * Read a whole date column: decide its day/month order (`resolveDateOrder`)
 * and give each cell the date its row carries. In a mixed column a numeric
 * date stays as written, flagged, until the reader enters it as YYYY-MM-DD;
 * under an assumed order it keeps its cell for the reader to switch.
 */
export function readDateColumn(
  values: string[],
  fallback: DateOrder,
): { reading: DateOrderReading; dates: ColumnDate[] } {
  const cells = values.map(readDateCell);
  const reading = resolveDateOrder(values, cells, fallback);
  const order = reading.kind === "mixed" ? fallback : reading.order;
  const dates = cells.map((cell, index): ColumnDate => {
    const value = values[index];
    if (!cell) return { date: value };
    if (cell.kind === "numeric" && reading.kind === "mixed") {
      const { dayFirst, monthFirst } = reading;
      return { date: value, dateMixedOrder: { dayFirst, monthFirst } };
    }
    const date = isoOfCell(cell, order);
    return cell.kind === "numeric" && reading.kind === "assumed"
      ? { date, dateInput: value }
      : { date };
  });
  return { reading, dates };
}

/**
 * The day/month order of a date-fns pattern (`MM/dd/yyyy` is `mdy`,
 * `dd.MM.yyyy` is `dmy`), ignoring quoted literals.
 */
export function dateOrderOfPattern(pattern: string): DateOrder {
  const fields = pattern.replace(/'[^']*'/g, "");
  const day = fields.indexOf("d");
  const month = fields.indexOf("M");
  return day !== -1 && month !== -1 && day < month ? "dmy" : "mdy";
}

/**
 * Why `parseDate` rejected a date: not written `YYYY-MM-DD`, or written so
 * but not on the calendar (`2026-02-30`, `2026-13-01`).
 */
export type DateParseFailureReason = "format" | "value";

/**
 * Parse and validate a ledger calendar date (`YYYY-MM-DD`).
 *
 * Validation is pure Gregorian arithmetic (month length plus the leap rule) —
 * never a `Date` round-trip. Constructing `new Date(y, m - 1, d)` and comparing
 * the local getters rejects calendar days that simply do not exist as a local
 * instant in the browser's zone: Pacific/Apia skipped 1900-01-01 and the whole
 * of 2011-12-30 in the dateline jump, so a perfectly valid ledger date was
 * reported "Invalid date value" there. Impossible calendar days (Apr 31,
 * Feb 29 outside a leap year) are still rejected.
 *
 * The canonical `YYYY-MM-DD` string is what travels onward through preview →
 * configure → submit; no `Date` instant is produced, so no zone can shift it.
 */
export function parseDate(dateStr: string): {
  valid: boolean;
  isoDate?: string;
  error?: string;
  reason?: DateParseFailureReason;
} {
  if (!isValidDateFormat(dateStr)) {
    return {
      valid: false,
      error: "Invalid date format. Expected YYYY-MM-DD",
      reason: "format",
    };
  }

  const [year, month, day] = dateStr.split("-").map(Number);

  if (year < 1 || month < 1 || month > 12) {
    return { valid: false, error: "Invalid date value", reason: "value" };
  }

  const maxDay =
    month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
  if (day < 1 || day > maxDay) {
    return { valid: false, error: "Invalid date value", reason: "value" };
  }

  return { valid: true, isoDate: dateStr };
}

/** Why `parseAmount` rejected a token — structured, not an English substring. */
export type AmountParseFailureReason =
  | "empty"
  | "invalid"
  | "unsupported-precision";

export type AmountParseResult = {
  valid: boolean;
  amount?: number;
  /**
   * The exact plain decimal the token denotes, digits as written: `-1,234.56`
   * is `-1234.56`, `(12.50)` is `-12.50`, comma-decimal `-1.000` is `-1000`.
   * This, never the raw token, is what an import writes.
   */
  decimal?: string;
  error?: string;
  reason?: AmountParseFailureReason;
};

/**
 * Canonical exact-decimal key for value equality: significand×10^power with
 * no leading/trailing zeros (signed zero → `"0"`). Equivalent spellings such
 * as `1.2500`, `+2.5e1`, and `-0.0` collapse to the same key.
 */
function exactDecimalValueKey(text: string): string | null {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(
    text.trim(),
  );
  if (!match) return null;
  const [, signChar, whole = "", fraction = "", expText] = match;
  if (whole === "" && fraction === "") return null;

  const exp = expText === undefined ? 0 : Number(expText);
  if (!Number.isFinite(exp)) return null;

  let digits = whole + fraction;
  let power = exp - fraction.length;
  digits = digits.replace(/^0+/, "");
  if (digits === "") return "0";

  while (digits.endsWith("0")) {
    digits = digits.slice(0, -1);
    power += 1;
  }

  const sign = signChar === "-" ? "-" : "";
  return `${sign}${digits}e${power}`;
}

function decimalsHaveSameValue(a: string, b: string): boolean {
  const left = exactDecimalValueKey(a);
  const right = exactDecimalValueKey(b);
  return left !== null && right !== null && left === right;
}

// Bank amount spellings, ported from the CLI's `csv_mapper.py` so one export
// imports the same way through `bea import --csv` and Smart Import (w0/007).
const ZERO_WIDTH = /[\u200b\u2060\ufeff]/g;
const THOUSAND_FILLER = /[\s'\u2019]/g;
const CURRENCY_SYMBOL = /^\p{Sc}$/u;
const EU_GROUPING = /^\d{1,3}(?:\.\d{3})+$/;
// One comma and any digit count but three: never a thousands group.
const COMMA_DECIMAL_TAIL = /^[^,]*,(?:\d{1,2}|\d{4,})$/;
// Point-decimal comma groupings: 1,234,567 and Indian 12,34,567.
const COMMA_GROUPING =
  /^(?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})*,\d{3})$/;
const SINGLE_COMMA_THREE = /^\d+,\d{3}$/;
// Two or more dot groups (`1.650.000`): no convention writes two decimal
// points, so the cell proves dot grouping (the CLI's w5/753).
const DOT_GROUPING_TWO = /^[1-9]\d{0,2}(?:\.\d{3}){2,}$/;

// Symbols that name the currency a row must post, ported from the CLI's
// `_SYMBOL_CURRENCIES` (w3-routine/421, w4/m44). `£` is also GIP, FKP, SHP and EGP,
// and `₩` is also KPW, so those accept any currency they name. `$` (dollars
// of a dozen countries) and `¥` (JPY and CNY) are deliberately absent: they
// say nothing a row can be refused over, and every `$` column keeps importing.
const SYMBOL_CURRENCIES: Record<string, readonly string[]> = {
  "€": ["EUR"],
  "£": ["GBP", "GIP", "FKP", "SHP", "EGP"],
  // The fullwidth forms name the same currencies (the CLI's w5/1064).
  "￡": ["GBP", "GIP", "FKP", "SHP", "EGP"],
  "￦": ["KRW", "KPW"],
  "₹": ["INR"],
  "₽": ["RUB"],
  "₩": ["KRW", "KPW"],
  "₪": ["ILS"],
  "₺": ["TRY"],
  "₫": ["VND"],
  "₴": ["UAH"],
  "฿": ["THB"],
  "₱": ["PHP"],
  "₦": ["NGN"],
  "₾": ["GEL"],
  "₸": ["KZT"],
  "₮": ["MNT"],
  "₼": ["AZN"],
  "₲": ["PYG"],
  // ₿ (U+20BF), ₭ (LAK) and ៛ (KHR) are unambiguous source units the sign
  // splitter already strips; without entries here a USD import silently
  // replaced them (w4/1059).
  "₿": ["BTC"],
  "₭": ["LAK"],
  "៛": ["KHR"],
  // ֏ (AMD), ؋ (AFN) and ₵ (GHS/GHC) joined the CLI table in w5/924; same
  // hazard, same fix.
  "֏": ["AMD"],
  "؋": ["AFN"],
  "₵": ["GHS", "GHC"],
};

// The active ISO 4217 codes, the list `bea import` reads a cell's code from
// (`cli/src/bea_engine/setup_currencies.json`).
const ISO_CURRENCIES: ReadonlySet<string> = new Set(
  currencyList.supportedCurrencies,
);

// A whole run of letters at either end of an amount cell. mBank writes
// `-1 234,56 PLN`: an ISO 4217 code there is read like a symbol, stripped to
// parse and checked against the import's currency; any other word (`zł`,
// `abc`) stays and the cell is refused, as `bea import` reads it (w1/582,
// w1/583).
const LEADING_WORD = /^\p{L}+/u;
const TRAILING_WORD = /\p{L}+$/u;
// What an amount cell may say its currency with: a code, or one character.
const CELL_MARK = /\p{L}+|\S/gu;

type AmountCurrencySymbol = {
  symbol: string;
  currencies: readonly string[];
};

/**
 * Every distinct symbol or ISO 4217 code an amount cell carries, in order,
 * with the currencies it names. All of them are read: `-£4.50€` agrees with
 * GBP only if the euro is ignored (w4/1002, the CLI's w5/927). A code
 * (`-1 234,56 PLN`) names itself (w1/583).
 */
export function amountCurrencySymbols(value: string): AmountCurrencySymbol[] {
  const found = new Map<string, readonly string[]>();
  for (const [mark] of value.matchAll(CELL_MARK)) {
    const currencies = ISO_CURRENCIES.has(mark)
      ? [mark]
      : SYMBOL_CURRENCIES[mark];
    if (currencies && !found.has(mark)) found.set(mark, currencies);
  }
  return [...found].map(([symbol, currencies]) => ({ symbol, currencies }));
}

type SplitAmount = { sign: string; core: string; negations: number };

/**
 * Split the sign, currency symbols or ISO 4217 codes, accounting parentheses
 * and a trailing minus off an amount cell, leaving an unsigned core for the
 * grouping checks.
 */
function splitAmountSign(value: string): SplitAmount {
  let text = value
    .replace(ZERO_WIDTH, "")
    .replace(/\u2212/g, "-")
    .trim();
  let negations = 0;
  if (text.length >= 2 && text.startsWith("(") && text.endsWith(")")) {
    negations += 1;
    text = text.slice(1, -1).trim();
  }
  let sign = "";
  if (text[0] === "+" || text[0] === "-") {
    sign = text[0];
    text = text.slice(1);
  }
  let trailingMinusSeen = false;
  // At most two currency symbols or codes plus a trailing minus, then a
  // quiet pass.
  for (let i = 0; i < 4; i += 1) {
    text = text.trim();
    if (!text) break;
    const leading = LEADING_WORD.exec(text)?.[0];
    const trailing = TRAILING_WORD.exec(text)?.[0];
    if (CURRENCY_SYMBOL.test(text[0])) {
      text = text.slice(1);
    } else if (CURRENCY_SYMBOL.test(text[text.length - 1])) {
      text = text.slice(0, -1);
    } else if (leading !== undefined && ISO_CURRENCIES.has(leading)) {
      text = text.slice(leading.length);
    } else if (trailing !== undefined && ISO_CURRENCIES.has(trailing)) {
      text = text.slice(0, -trailing.length);
    } else if (text.endsWith("-") && !trailingMinusSeen) {
      trailingMinusSeen = true;
      negations += 1;
      text = text.slice(0, -1);
    } else {
      break;
    }
  }
  text = text.trim();
  if (text.length >= 2 && text.startsWith("(") && text.endsWith(")")) {
    negations += 1;
    text = text.slice(1, -1).trim();
  }
  if (!sign && (text[0] === "+" || text[0] === "-")) {
    sign = text[0];
    text = text.slice(1);
  }
  return { sign, core: text.trim(), negations };
}

/**
 * Whether an amount cell moves money into the account: above zero as the
 * bank signs it, whether a minus, accounting parentheses or a trailing minus
 * marks the other direction.
 */
export function isIncomingAmount(value: string): boolean {
  const { sign, core, negations } = splitAmountSign(value);
  return (sign === "-") === (negations % 2 === 1) && /[1-9]/.test(core);
}

type SeparatorVote = "us" | "eu" | "eu-weak" | null;

/**
 * One cell's evidence for the column's decimal mark. The grouping fillers the
 * parser removes (spaces, apostrophes) go first, so `1 234,567` votes as
 * `1234,567` does: the vote saw one shape and the parse another, and the
 * column fell back to point decimals and refused the row (w4/1054, the CLI's
 * w5/906).
 */
/**
 * A complete supported monetary spelling under either convention, ignoring
 * numeric precision: `oops.1,00` has EU-shaped separators but is not a
 * number under any convention, so it must not vote (w4/1068). Judged on the
 * split core as written, as the CLI's `_is_amount_spelling` judges it:
 * re-splitting here would strip a currency symbol or code the parentheses
 * exposed inside the core (`(1.234,56 €)-` leaves `1.234,56 €`), and a cell
 * parseAmount refuses would vote by a spelling it never had.
 */
function isCompleteMonetarySpelling(core: string): boolean {
  // One leading sign is a second sign the split left on the core (`-$-5`),
  // never convention evidence, as the CLI strips it before judging.
  const text = core.replace(/^[+-]/, "");
  // A cell of only a sign, symbol or code (`-`, `$`) leaves nothing to read:
  // it is a placeholder, so a Notes column of dashes is text, not amounts.
  if (text === "") return false;
  // Comma-decimal, as `_comma_decimal_to_point` reads the core: one comma at
  // most, a dot-grouped or plain-digit whole, a digit fraction.
  const [whole, ...rest] = text.split(",");
  if (rest.length === 1 && /^\d+$/.test(rest[0])) {
    if (whole.includes(".")) {
      if (EU_GROUPING.test(whole)) return true;
    } else if (whole === "" || /^\d+$/.test(whole)) {
      return true;
    }
  } else if (
    rest.length === 0 &&
    (whole === "" ||
      /^\d+$/.test(whole) ||
      (whole.includes(".") && EU_GROUPING.test(whole)))
  ) {
    return true;
  }
  // Point-decimal: a comma only as proven grouping before the dot, none
  // after it, and the comma-free text a plain decimal — the grammar excludes
  // the exponents and Python-only spellings the CLI refuses here too.
  const dot = text.indexOf(".");
  const beforeDot = dot === -1 ? text : text.slice(0, dot);
  if (beforeDot.includes(",") && !COMMA_GROUPING.test(beforeDot)) return false;
  if (dot !== -1 && text.slice(dot + 1).includes(",")) return false;
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text.replace(/,/g, ""));
}

function separatorVote(rawCore: string): SeparatorVote {
  const core = rawCore.replace(THOUSAND_FILLER, "");
  if (!isCompleteMonetarySpelling(core)) return null;
  if (core.includes(".") && core.includes(",")) {
    return core.lastIndexOf(",") > core.lastIndexOf(".") ? "eu" : "us";
  }
  if (COMMA_DECIMAL_TAIL.test(core)) return "eu-weak";
  if (SINGLE_COMMA_THREE.test(core) && !COMMA_GROUPING.test(core)) return "eu";
  // `1.234.567` proves dot grouping, so its column reads `1.250` as 1250,
  // not 1.25 (w4/1054).
  if (DOT_GROUPING_TWO.test(core)) return "eu";
  return null;
}

export type DecimalConvention =
  | { decimalComma: boolean; mixed: false }
  | { decimalComma: false; mixed: true };

/**
 * Decide one amount column's decimal mark from every cell, as the CLI does:
 * any cell that proves comma decimals (`1.000,00`, `0,125`) makes the column
 * comma-decimal, weak evidence (`-4,50`) counts only when no cell proves
 * point decimals, and a column with both proofs is refused as mixed.
 */
export function resolveDecimalConvention(values: string[]): DecimalConvention {
  let us = false;
  let eu = false;
  let weakEu = false;
  for (const value of values) {
    if (!value.trim()) continue;
    const vote = separatorVote(splitAmountSign(value).core);
    if (vote === "us") us = true;
    else if (vote === "eu") eu = true;
    else if (vote === "eu-weak") weakEu = true;
  }
  if (us && eu) return { decimalComma: false, mixed: true };
  return { decimalComma: eu || (!us && weakEu), mixed: false };
}

/** The plain decimal a bank spelling denotes, or null when it is not one. */
function normalizeBankAmount(
  value: string,
  decimalComma: boolean,
): string | null {
  const { sign, core, negations } = splitAmountSign(value);
  if (negations > 1 || (negations && (sign === "-" || core.startsWith("-")))) {
    return null;
  }
  let text = core.replace(THOUSAND_FILLER, "");
  if (decimalComma) {
    const [whole, ...rest] = text.split(",");
    if (rest.length > 1) return null;
    const fraction = rest[0];
    let wholeDigits = whole;
    if (whole.includes(".")) {
      if (!EU_GROUPING.test(whole)) return null;
      wholeDigits = whole.replace(/\./g, "");
    }
    if (fraction !== undefined && !/^\d+$/.test(fraction)) return null;
    text =
      fraction === undefined
        ? wholeDigits
        : `${wholeDigits || "0"}.${fraction}`;
  } else {
    const [whole, fraction = ""] = text.split(".", 2);
    if (whole.includes(",") && !COMMA_GROUPING.test(whole)) return null;
    if (fraction.includes(",")) return null;
    text = text.replace(/,/g, "");
  }
  const signed = sign + text;
  if (!negations) return signed;
  return signed.startsWith("-")
    ? signed.slice(1)
    : `-${signed.replace(/^\+/, "")}`;
}

/**
 * Validate and parse amount.
 *
 * Accepts a complete signed decimal token, plus the spellings bank exports
 * use: currency symbols, well-formed thousands groups (`-1,234.56`),
 * accounting parentheses and a trailing minus. With `decimalComma` the
 * column's comma is the decimal mark (`1.000,00`). Trailing junk that
 * `parseFloat` would silently strip (`"12oops"` → 12) is rejected. Exponent
 * spellings (`1e3`) are rejected too: Beancount's grammar never spells
 * exponents, and `bea import --csv` refuses them, so one export must not
 * book through Smart Import what the CLI refuses (w0/007).
 *
 * Also rejects tokens whose `Number` conversion changes the exact decimal
 * value (unsafe integers, excess fraction digits, nonzero underflow to 0).
 * Equivalent spellings (`1.2500`, signed zero) remain valid.
 */
export function parseAmount(
  amountStr: string,
  { decimalComma = false }: { decimalComma?: boolean } = {},
): AmountParseResult {
  const raw = amountStr.trim();
  // A spelling the column's convention does not denote is refused, not
  // re-read as the other convention: in a comma column `1.25` has no
  // grouping reading, and the CLI twin refuses it rather than guessing
  // (w0/007). Falling back to the raw token here resurrected exactly those
  // foreign spellings whenever they were already plain numbers.
  const normalized = raw === "" ? "" : normalizeBankAmount(raw, decimalComma);
  if (normalized === null) {
    return {
      valid: false,
      error: "Amount must be a valid number",
      reason: "invalid",
    };
  }
  const trimmed = normalized;

  if (trimmed === "") {
    return {
      valid: false,
      error: "Amount cannot be empty",
      reason: "empty",
    };
  }

  // Whole-token grammar: optional sign, digits with optional fraction, or
  // leading-dot fraction — no scientific exponent, as above — after bank
  // spellings have been normalized.
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
    return {
      valid: false,
      error: "Amount must be a valid number",
      reason: "invalid",
    };
  }

  const amount = Number(trimmed);

  if (Number.isNaN(amount) || !Number.isFinite(amount)) {
    return {
      valid: false,
      error: "Amount must be a valid number",
      reason: "invalid",
    };
  }

  // Compare the original decimal value with Number's serialized decimal text.
  // Do not compare two Numbers (both already rounded) or use binary epsilon.
  const serialized = String(amount);
  if (!decimalsHaveSameValue(trimmed, serialized)) {
    return {
      valid: false,
      error: "Amount has unsupported precision",
      reason: "unsupported-precision",
    };
  }

  // Unreachable for a token the grammar above passed; the helper's refusal.
  const decimal = parseDecimalNumber(trimmed);
  if (decimal === null) {
    return {
      valid: false,
      error: "Amount has unsupported precision",
      reason: "unsupported-precision",
    };
  }

  return { valid: true, amount, decimal };
}

/**
 * Re-read every date its column's assumed order decided (`dateInput`) in
 * `order`. A changed row gets a new id, so its editor starts from the new
 * date; other edits the reader made to it are kept.
 */
export function withDateOrder(
  rows: ParsedRow[],
  order: DateOrder,
): ParsedRow[] {
  return rows.map((row) => {
    if (row.dateInput === undefined) return row;
    const date = readBankDate(row.dateInput, order);
    return date === row.date
      ? row
      : buildParsedRow(
          {
            date,
            dateInput: row.dateInput,
            payee: row.payee,
            description: row.description,
            amountInput: row.amountInput,
          },
          {
            decimalComma: row.decimalComma,
            decimalMixed: row.decimalMixed,
            payeeOptional: row.payeeOptional,
            paymentKind: row.paymentKind,
          },
        );
  });
}

export function createParsedRowId(): string {
  return crypto.randomUUID();
}

const MIXED_DECIMAL_ERROR =
  "Amount column mixes point decimals (1,234.56) and comma decimals (1.234,56). Use one convention per column.";

const mixedDateOrderError = ({ dayFirst, monthFirst }: MixedDateOrder) =>
  `Date column mixes day-first (${dayFirst}) and month-first (${monthFirst}) dates. Use one order per column.`;

/**
 * Build a ParsedRow from editable field strings, applying the same validators
 * used by the CSV parser so upload and inline edit share one contract. A
 * `decimalMixed` column refuses every amount: no row may resolve
 * `1,234.56` against `1.234,56` alone, as in the CLI importer. A
 * `dateMixedOrder` column refuses every date not yet written `YYYY-MM-DD`
 * the same way. With `payeeOptional` (the file has no payee column) a row
 * needs no payee.
 */
export function buildParsedRow(
  fields: {
    date: string;
    payee: string;
    description: string;
    amountInput: string;
    id?: string;
    /** The date cell as written, when its column's order was assumed. */
    dateInput?: string;
  },
  {
    decimalComma = false,
    decimalMixed = false,
    dateMixedOrder,
    payeeOptional = false,
    paymentKind = false,
  }: {
    decimalComma?: boolean;
    decimalMixed?: boolean;
    dateMixedOrder?: MixedDateOrder;
    payeeOptional?: boolean;
    paymentKind?: boolean;
  } = {},
): ParsedRow {
  const errors: string[] = [];

  const dateResult = parseDate(fields.date);
  const dateMixed = !dateResult.valid && dateMixedOrder !== undefined;
  if (!dateResult.valid) {
    errors.push(
      dateMixed ? mixedDateOrderError(dateMixedOrder) : dateResult.error!,
    );
  }

  const payeeResult = validatePayee(fields.payee);
  if (!payeeResult.valid && !payeeOptional) {
    errors.push(payeeResult.error!);
  }

  const descResult = validateDescription(fields.description);
  if (!descResult.valid) {
    errors.push(descResult.error!);
  }

  const amountResult = parseAmount(fields.amountInput, { decimalComma });
  if (!amountResult.valid) {
    errors.push(amountResult.error!);
  }
  if (decimalMixed) errors.push(MIXED_DECIMAL_ERROR);
  const amountValid = amountResult.valid && !decimalMixed;

  return {
    id: fields.id ?? createParsedRowId(),
    date: fields.date,
    ...(fields.dateInput !== undefined ? { dateInput: fields.dateInput } : {}),
    ...(dateMixed ? { dateMixedOrder } : {}),
    payee: fields.payee,
    ...(payeeOptional ? { payeeOptional } : {}),
    description: fields.description,
    ...(paymentKind ? { paymentKind } : {}),
    amountInput: fields.amountInput,
    amount: amountValid ? amountResult.amount! : 0,
    amountFailureReason: amountValid
      ? undefined
      : decimalMixed
        ? "invalid"
        : amountResult.reason,
    ...(decimalComma ? { decimalComma } : {}),
    ...(decimalMixed ? { decimalMixed } : {}),
    errors: errors.length > 0 ? errors : undefined,
  };
}

/**
 * How many fields a record may have: as many as the header names, or fewer
 * by the unnamed columns a trailing delimiter adds to its end (`Amount;`).
 * A file without a header has the four import columns.
 */
type RecordWidth = { min: number; max: number };

export const HEADERLESS_WIDTH: RecordWidth = { min: 4, max: 4 };

/** How many cells remain once trailing empty ones, down to `floor`, go. */
function lengthWithoutTrailingBlanks(cells: string[], floor = 0): number {
  let end = cells.length;
  while (end > floor && cells[end - 1].trim() === "") end -= 1;
  return end;
}

export function recordWidthOf(header: string[]): RecordWidth {
  return { min: lengthWithoutTrailingBlanks(header), max: header.length };
}

/**
 * Whether a record has the file's width. Empty cells a trailing delimiter
 * leaves at its end (`…,-12.50,`) do not count.
 */
export function isValidRowFormat(
  columns: string[],
  width: RecordWidth = HEADERLESS_WIDTH,
): boolean {
  const end = lengthWithoutTrailingBlanks(columns, width.min);
  return end >= width.min && end <= width.max;
}

/** The four fields an import row is built from. */
export type ImportColumnField = "date" | "payee" | "description" | "amount";

type HeaderAlias = { field: ImportColumnField; rank: number };

/**
 * A gender star after a letter, with its feminine ending (`*in`, `*innen`),
 * or before an ending that completes the plain name (`*r`).
 */
const GENDER_STAR = /(\p{L})\*(?:(?:innen|in)(?!\p{L})|(?=\p{L}))/gu;

/**
 * A header cell as the alias tables compare it: case, Latin accents,
 * full-width letters, Persian's zero-width non-joiner and Arabic letter
 * forms folded, as the account search folds them, trimmed, with runs of
 * whitespace as one space, so `Descripcion`, `ＤＡＴＥ` and `تاريخ` read as
 * the names banks mean. A German gender star reads as the plain name banks
 * headed the column with before it: DKB's `Zahlungsempfänger*in` as
 * `Zahlungsempfänger`, its `Zahlungspflichtige*r` as `Zahlungspflichtiger`
 * (w1/568).
 */
const headerName = (column: string) =>
  foldAccents(column).trim().replace(/\s+/g, " ").replace(GENDER_STAR, "$1");

const aliases = (field: ImportColumnField, rank: number, names: string[]) =>
  names.map((name): [string, HeaderAlias] => [
    headerName(name),
    { field, rank },
  ]);

/**
 * Accepted header spellings, with the field each fills. The English names
 * are the ones banks give these columns, as `bea import --csv auto` reads
 * them (`cli/src/cli/csv_mapper.py` `_HEADER_SYNONYMS`). The others are the
 * names each catalog's upload hint and Preview columns tell the reader to
 * use, in all 15 languages, and the names common banks in those languages
 * export (w5/1561). `bea import` reads every name here too, with the
 * currency and payer names below, and its tests read this table so the two
 * lists stay alike (`cli/tests/test_import_localized_header_names.py`,
 * w1/605). When two columns could
 * fill one field the lower rank wins, so a card export's `Transaction Date`
 * or `Trans. Date` beats its `Post Date`, `Description` beats `Memo`,
 * `Verwendungszweck` beats `Buchungstext`, `Amount` beats `Value` or `Total`
 * and `Date` beats `Time`; two of the same rank stay ambiguous. Balance columns (`Saldo`, `残高`) are named
 * nowhere here, so they are ignored like `Balance`.
 */
const HEADER_ALIASES = new Map<string, HeaderAlias>([
  ...aliases("date", 0, [
    "date",
    "transaction date",
    // Card exports abbreviate the purchase date (Discover's `Trans. Date`).
    "trans. date",
    "trans date",
    "txn date",
    // The upload hint's and Preview's names.
    "datum",
    "fecha",
    "data",
    "дата",
    "日付",
    "日期",
    "날짜",
    "تاریخ",
    // Banks' names for the day of the transaction.
    "fecha operación",
    "fecha de operación",
    "date opération",
    "date d'opération",
    "date de l'opération",
    "取引日",
    "利用日",
    "交易日期",
    "거래일",
    "거래일자",
    "дата операции",
    "дата операції",
    // Revolut's transaction date, beside its `Completed Date` (w1/617).
    "started date",
  ]),
  ...aliases("date", 1, [
    "posting date",
    "post date",
    "posted date",
    "date posted",
    "booking date",
    "buchungstag",
    "buchungsdatum",
    "boekdatum",
    "记账日期",
    "completed date",
  ]),
  // Up's only date column. It fills the date only when no other column
  // does, so Monzo's `Date` beside its `Time` is still the date, as
  // `bea import` reads it (`_FALLBACK_SYNONYMS`, w1/617).
  ...aliases("date", 2, ["time"]),
  ...aliases("payee", 0, [
    "payee",
    "merchant",
    "merchant name",
    "name",
    "counterparty",
    // Starling's payee, as `bea import` reads it (w1/572).
    "counter party",
    // N26's payee (`Payee` before 2023).
    "partner name",
    "empfänger",
    "zahlungsempfänger",
    "auftraggeber/empfänger",
    "begünstigter/zahlungspflichtiger",
    "beguenstigter/zahlungspflichtiger",
    "beneficiario",
    "bénéficiaire",
    "支払先",
    "利用店名",
    "收款人",
    "对方户名",
    "수취인",
    "begunstigde",
    "tegenpartij",
    "naam",
    // ING's (Netherlands) shop or counterparty, beside its free text
    // `Mededelingen`, as `bea import` reads it (w1/610).
    "naam / omschrijving",
    "beneficiari",
    "príjemca",
    "получатель",
    "отримувач",
    "одержувач",
    "получател",
    "دریافت‌کننده",
  ]),
  ...aliases("description", 0, [
    "description",
    "narration",
    "beschreibung",
    "verwendungszweck",
    // The cooperative banks' free text (w1/624).
    "vorgang/verwendungszweck",
    "descripción",
    "concepto",
    "libellé",
    "説明",
    "摘要",
    "描述",
    "설명",
    "적요",
    "omschrijving",
    "beschrijving",
    "descrição",
    "histórico",
    "descripció",
    "concepte",
    "popis",
    "описание",
    "опис",
    "призначення платежу",
    "شرح",
    "توضیحات",
    // NAB's description, beside a `Merchant Name` it fills for card
    // purchases only, as `bea import` reads it (w1/616).
    "transaction details",
    // Westpac's description (w1/617).
    "narrative",
  ]),
  ...aliases("description", 1, [
    "memo",
    "details",
    "buchungstext",
    "内容",
    "mededelingen",
    "lançamento",
  ]),
  // N26's free text, as its export has no Description column (w1/562). A
  // Wise statement heads its free text `Description` and carries a
  // `Payment Reference` beside it, so this name fills the description only
  // when no other column does, as `bea import` reads it
  // (`_FALLBACK_SYNONYMS`, w1/575).
  ...aliases("description", 2, ["payment reference"]),
  ...aliases("amount", 0, [
    "amount",
    "betrag",
    // The cooperative banks' (Volksbank, Raiffeisenbank) unsigned money,
    // beside its `Soll/Haben` direction (w1/624).
    "umsatz",
    "importe",
    "monto",
    "montant",
    "金額",
    "利用金額",
    "金额",
    "交易金额",
    "금액",
    "거래금액",
    "bedrag",
    "valor",
    "import",
    "suma",
    "сумма",
    "сума",
    "сумма операции",
    "сума операції",
    "مبلغ",
  ]),
  // NatWest, RBS and Ulster Bank head their money `Value`, and Up its
  // `Total (AUD)`. Each fills the amount only when no other column does, so
  // `Amount` beside `Value` is still the amount, as `bea import` reads it
  // (`_FALLBACK_SYNONYMS`, w1/577, w1/579, w1/617).
  ...aliases("amount", 1, ["value", "total"]),
]);

/**
 * A header that names its column's currency in parentheses: N26's
 * `Amount (EUR)`, Apple Card's `Amount (USD)`, `Betrag (EUR)`, and DKB's
 * `Betrag (€)` with a symbol that names a currency, as a cell's does. The
 * name in front reads as it would alone, and the code or symbol says what
 * every cell is written in, as `bea import` reads it
 * (`cli/src/cli/csv_mapper.py` `_CODED_HEADER`, w1/559, w1/566).
 * `Amount (net)` and `Amount ($)` name none.
 */
const CODED_HEADER = new RegExp(
  String.raw`^(.+?)\s*\(([A-Z]{3}|[${Object.keys(SYMBOL_CURRENCIES).join("")}])\)$`,
  "u",
);

function splitHeaderCurrency(column: string): {
  name: string;
  currencies: readonly string[] | null;
} {
  const coded = CODED_HEADER.exec(column.trim());
  if (!coded) return { name: column, currencies: null };
  const [, name, named] = coded;
  return { name, currencies: SYMBOL_CURRENCIES[named] ?? [named] };
}

/**
 * The import field a header cell names, if any. An amount alias may carry
 * its currency (`Amount (EUR)`) and keeps its rank, so a file with both
 * `Amount` and `Amount (EUR)` stays ambiguous (w1/561).
 */
function headerAlias(column: string): HeaderAlias | null {
  const alias = HEADER_ALIASES.get(headerName(column));
  if (alias) return alias;
  const { name, currencies } = splitHeaderCurrency(column);
  const coded = currencies ? HEADER_ALIASES.get(headerName(name)) : undefined;
  return coded?.field === "amount" ? coded : null;
}

/**
 * Running balances: never a row's amount or text, so a four-column header
 * never has its description inferred from one (`Date,Payee,Amount,Balance`).
 */
const BALANCE_HEADERS = new Set(
  [
    "balance",
    "running balance",
    "saldo",
    "kontostand",
    "solde",
    "残高",
    "余额",
    "잔액",
    "zostatok",
    "остаток",
    "залишок",
    "салдо",
    "مانده",
  ].map(headerName),
);

/**
 * Who paid, in an export that heads who paid and who was paid apart: DKB's
 * `Zahlungspflichtige*r` beside its `Zahlungsempfänger*in`. The account
 * holder fills one of the two on every row, so a row that moves money in
 * reads its payee from who paid, as `bea import` reads a `payer=` column
 * (`cli/src/bea_engine/csv_mapper.py`, w1/568).
 */
const PAYER_HEADERS = new Set(["zahlungspflichtiger"].map(headerName));

const IMPORT_FIELDS: ImportColumnField[] = [
  "date",
  "payee",
  "description",
  "amount",
];

/** Named once each by every supported header; payee is optional. */
const REQUIRED_FIELDS = IMPORT_FIELDS.filter((field) => field !== "payee");

export type HeaderDetection = {
  /** The first record names columns rather than carrying transaction data. */
  isHeader: boolean;
  /**
   * Recognized field per column position, `null` where the name is unknown
   * or lost to a better-ranked column. Data rows must be read through this
   * order — a `Date,Payee,Amount,Description` file is legal and must not be
   * destructured positionally.
   */
  fields: (ImportColumnField | null)[];
  /**
   * True when the header names date, description (or narration) and amount
   * once each and payee at most once, so `fields` maps every import field
   * the file has; other columns (`Balance`) are `null`, and
   * `findPostingColumn` decides whether ignoring them is safe. A header that
   * is recognized but not supported must be reported, never guessed at.
   */
  supported: boolean;
  /**
   * The amount column when its header names the currency every amount in
   * it is written in (`Amount (EUR)`); null when it names none.
   */
  amountCurrency: AmountColumnCurrency | null;
  /**
   * The column naming who paid (`PAYER_HEADERS`), when the payee column
   * names who was paid; null otherwise. A row that moves money in reads its
   * payee from it.
   */
  payer: number | null;
};

// The CLI's header synonyms for columns that change what a row posts
// (`cli/src/cli/csv_mapper.py` `_HEADER_SYNONYMS`, and the engine's `_DIRECTION_*`):
// ignoring one would post every row in the wrong currency or direction, or
// at the wrong amount.
// Their names in the catalogs' languages are refused the same way, so a
// file the translated aliases above make readable never loses its currency
// or a second amount to the one Currency and Amount the reader gets
// (w5/1561). German `Valuta` is a value date, so the Dutch word for
// currency is left out.
const CURRENCY_HEADERS = new Set(
  [
    "currency",
    "currency code",
    "ccy",
    "währung",
    "waehrung",
    "moneda",
    "divisa",
    "devise",
    "monnaie",
    "munt",
    "moeda",
    "mena",
    "валюта",
    "通貨",
    "货币",
    "币种",
    "통화",
    "ارز",
  ].map(headerName),
);
const AMOUNT_HEADERS = new Set(
  [
    "transaction amount",
    "debit",
    "withdrawal",
    "withdrawals",
    "money out",
    "paid out",
    // Lloyds's money out and in (w1/572).
    "debit amount",
    "credit",
    "deposit",
    "deposits",
    "money in",
    "paid in",
    "credit amount",
    "soll",
    "haben",
    "cargo",
    "abono",
    "débito",
    "crédito",
    "càrrec",
    "abonament",
    "entrada",
    "saída",
    "入金",
    "出金",
    "入金額",
    "出金額",
    "收入",
    "支出",
    "收入金额",
    "支出金额",
    "입금",
    "출금",
    "입금액",
    "출금액",
    "приход",
    "расход",
    "надходження",
    "списання",
    "дебет",
    "кредит",
    "дебит",
    "برداشت",
    "واریز",
  ].map(headerName),
);
// The CLI's direction sets (`cli/src/bea_engine/csv_mapper.py`); a CLI test
// pins that the two agree.
const DIRECTION_HEADERS = new Set([
  "type",
  "transactiontype",
  "direction",
  "debitcredit",
  "drcr",
  "dc",
  "afbij",
  "收支",
  "sollhaben",
  "sh",
  "sollhabenkennzeichen",
  "balanceimpact",
]);
// DEBIT/CREDIT and abbreviations, ING's Af/Bij, Wise's OUT/IN, Alipay's and
// WeChat Pay's 支出/收入 (w1/623), and the Soll/Haben the cooperative banks'
// (Volksbank, Raiffeisenbank) export marks S/H (w1/624).
const DIRECTION_WORDS = new Set([
  "debit",
  "d",
  "dr",
  "af",
  "out",
  "支出",
  "soll",
  "s",
  "credit",
  "c",
  "cr",
  "bij",
  "in",
  "收入",
  "haben",
  "h",
]);
const FULL_DIRECTION_WORDS = new Set([
  "debit",
  "credit",
  "支出",
  "收入",
  "soll",
  "haben",
]);
// A row with no direction (Wise's NEUTRAL, Alipay's 不计收支, WeChat Pay's
// `/`, PayPal's Memo): beside direction words it still leaves the column a
// direction column.
const NEUTRAL_DIRECTION_WORDS = new Set(["neutral", "不计收支", "/", "memo"]);

function postingRoleByName(column: string): "currency" | "amount" | null {
  // `Debit (EUR)` is a second amount as surely as `Debit` (w1/561).
  const name = headerName(splitHeaderCurrency(column).name);
  if (CURRENCY_HEADERS.has(name)) return "currency";
  if (AMOUNT_HEADERS.has(name)) return "amount";
  return null;
}

/** A record's cell in one column, as the direction rules compare it. */
const cellAt = (record: readonly string[], index: number) =>
  (record[index] ?? "").trim().toLowerCase();

/**
 * Whether a column has a value and every value is a direction word: a
 * direction, never a row's text, whatever its header says (Chase's
 * `Details`). With `neutral`, rows with no direction
 * (`NEUTRAL_DIRECTION_WORDS`) may sit among them.
 */
function holdsOnlyDirectionWords(
  records: readonly string[][],
  index: number,
  neutral = false,
): boolean {
  let found = false;
  for (const record of records) {
    const cell = cellAt(record, index);
    if (cell === "") continue;
    if (DIRECTION_WORDS.has(cell)) found = true;
    else if (!neutral || !NEUTRAL_DIRECTION_WORDS.has(cell)) return false;
  }
  return found;
}

function holdsOnlyAmounts(records: readonly string[][], index: number) {
  let found = false;
  for (const record of records) {
    const cell = record[index]?.trim();
    if (!cell) continue;
    // The split core, filler gone: the same spelling the vote judges, so a
    // wrapped bank amount (`$1,234.56`, `(12.50)`) holds an amount here too.
    const core = splitAmountSign(cell).core.replace(THOUSAND_FILLER, "");
    if (!isCompleteMonetarySpelling(core)) return false;
    found = true;
  }
  return found;
}

/**
 * The first extra column the free reading must not ignore: a currency, a
 * second amount (Debit, Credit, Withdrawals…), or a column of direction
 * words (DEBIT/CREDIT, OUT/IN, 支出/收入…) beside amounts that carry no sign,
 * which the CLI refuses too. An extra column with no value in any record
 * changes nothing and is skipped. A blank-headed one is named by position.
 */
export function findPostingColumn(
  header: string[],
  fields: (ImportColumnField | null)[],
  records: string[][],
): PostingColumn | null {
  const amountIndex = fields.indexOf("amount");
  // Signed amounts carry their own direction, so a direction column is
  // redundant (the CLI's rule). Read only once a column needs it.
  let signed: boolean | undefined;
  const amountsSigned = () =>
    (signed ??= records.some((record) => {
      const { sign, negations } = splitAmountSign(record[amountIndex] ?? "");
      return sign === "-" || negations > 0;
    }));
  for (let index = 0; index < header.length; index += 1) {
    if (fields[index] !== null) continue;
    if (!records.some((record) => cellAt(record, index) !== "")) continue;
    const column = header[index].trim();
    const role = postingRoleByName(column);
    if (role) return { column, role };
    if (!holdsOnlyDirectionWords(records, index, true) || amountsSigned())
      continue;
    // A blank header names a direction too: nothing says the column is
    // anything else, as in the CLI (w1/625).
    const named =
      column === "" ||
      DIRECTION_HEADERS.has(
        column.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""),
      );
    const fullWord = records.some((record) =>
      FULL_DIRECTION_WORDS.has(cellAt(record, index)),
    );
    if (named || fullWord)
      return column
        ? { column, role: "direction" }
        : { column, role: "direction", position: index + 1 };
  }
  return null;
}

/**
 * Inspect the first CSV record for a supported header row.
 *
 * Matches whole fields against the import schema (a date column plus a
 * payee, description or amount one, under any name in `HEADER_ALIASES`),
 * not substrings inside transaction text. A first field that is already a
 * calendar date is data. Detection stays position-blind on purpose —
 * reordered exports are common — but the recognized order is reported so
 * values are mapped by name. `records`, the data rows when known, rule out
 * a text column whose values are only direction words.
 */
export function detectHeaderRow(
  columns: string[],
  records: readonly string[][] = [],
): HeaderDetection {
  const notHeader: HeaderDetection = {
    isHeader: false,
    fields: [],
    supported: false,
    amountCurrency: null,
    payer: null,
  };

  if (columns.length === 0) return notHeader;

  if (readDateCell(columns[0].trim())) {
    return notHeader;
  }

  const named = columns.map(headerAlias);
  const hasDateHeader = named.some((alias) => alias?.field === "date");
  const hasCompanionHeader = named.some(
    (alias) => alias !== null && alias.field !== "date",
  );

  if (!hasDateHeader || !hasCompanionHeader) {
    return notHeader;
  }

  const isText = (field: ImportColumnField) =>
    field === "payee" || field === "description";
  // Each field goes to its best-ranked candidates; a tie keeps both, and
  // the header is then unsupported rather than guessed at.
  const fields: (ImportColumnField | null)[] = columns.map(() => null);
  for (const field of IMPORT_FIELDS) {
    const candidates = named.flatMap((alias, index) =>
      alias?.field === field &&
      !(isText(field) && holdsOnlyDirectionWords(records, index))
        ? [{ index, rank: alias.rank }]
        : [],
    );
    const best = Math.min(...candidates.map(({ rank }) => rank));
    for (const { index, rank } of candidates) {
      if (rank === best) fields[index] = field;
    }
  }

  const countOf = (field: ImportColumnField) =>
    fields.filter((candidate) => candidate === field).length;

  // In a header of the four columns, one unknown column where the
  // description is missing is unambiguous: a `Date,Payee,Notes,Amount`
  // export keeps working without a bespoke alias. Date and amount are never
  // inferred — guessing those invents a wrong calendar day or a wrong
  // monetary value, which is the failure this name-based mapping exists to
  // prevent — and neither is a currency, amount, direction or running
  // balance column read as text. The unnamed column must also contain some
  // text if it has any values. Payee is optional, so an unknown column is
  // never guessed to be one.
  const unclaimed = IMPORT_FIELDS.filter((field) => countOf(field) === 0);
  const unknownIndexes = named.flatMap((alias, index) =>
    alias === null ? [index] : [],
  );
  const inferable =
    columns.length === IMPORT_FIELDS.length &&
    unknownIndexes.length === 1 &&
    unclaimed.length === 1 &&
    unclaimed[0] === "description" &&
    postingRoleByName(columns[unknownIndexes[0]]) === null &&
    !BALANCE_HEADERS.has(
      headerName(splitHeaderCurrency(columns[unknownIndexes[0]]).name),
    ) &&
    !holdsOnlyDirectionWords(records, unknownIndexes[0]) &&
    !holdsOnlyAmounts(records, unknownIndexes[0]);
  if (inferable) {
    fields[unknownIndexes[0]] = "description";
  }

  const supported =
    REQUIRED_FIELDS.every((required) => countOf(required) === 1) &&
    countOf("payee") <= 1;

  const amountColumn = supported ? columns[fields.indexOf("amount")] : "";
  const { currencies } = splitHeaderCurrency(amountColumn);
  const amountCurrency = currencies
    ? { column: amountColumn.trim(), currencies }
    : null;

  const payers = columns.flatMap((column, index) =>
    fields[index] === null && PAYER_HEADERS.has(headerName(column))
      ? [index]
      : [],
  );
  const payer =
    countOf("payee") === 1 && payers.length === 1 ? payers[0] : null;

  return { isHeader: true, fields, supported, amountCurrency, payer };
}

/**
 * How many records the header is looked for among, as `bea import` checks
 * (`cli/src/bea_engine/csv_mapper.py` `_header_line_for`): an account name,
 * number or statement period above the table is skipped (w5/1530).
 */
export const HEADER_SEARCH_RECORDS = 10;

/** A cell a header could hold: words, no digits (`Saldo`, `残高`). */
const isColumnName = (cell: string) =>
  /\p{L}/u.test(cell) && !/\p{Nd}/u.test(cell);

/**
 * The record above the transactions that names columns no alias knows, by
 * its index: the last record before a same-width record holding a date
 * that has two or more cells and only words in them. Reading it by
 * position would take a `Saldo` column for the amount (w5/1561), so the
 * file is refused, naming its cells. Null when the transactions come first
 * or nothing above them looks like a header. The search anchors on the
 * header's own width, not on the first date anywhere: a date-like cell in
 * a preamble above the header (an account number read as a compact date)
 * does not pass for the first transaction and hide the header under it.
 */
export function findUnknownHeader(records: readonly string[][]): number | null {
  const head = records.slice(0, HEADER_SEARCH_RECORDS + 1);
  const isColumnRow = (record: string[]): boolean => {
    const named = record.filter((cell) => cell.trim() !== "");
    return named.length >= 2 && named.every(isColumnName);
  };
  for (let index = 0; index < head.length; index += 1) {
    const record = head[index];
    if (!isColumnRow(record)) continue;
    const width = lengthWithoutTrailingBlanks(record);
    const data = head.findIndex(
      (candidate, at) =>
        at > index &&
        lengthWithoutTrailingBlanks(candidate) === width &&
        candidate.some((cell) => readDateCell(cell) !== null),
    );
    if (data === -1) continue;
    // A nearer row of column names heads those transactions instead.
    const shadowed = head
      .slice(index + 1, data)
      .some(
        (between) =>
          lengthWithoutTrailingBlanks(between) === width &&
          isColumnRow(between),
      );
    if (!shadowed) return index;
  }
  return null;
}

/**
 * Validate description
 */
export function validateDescription(description: string): {
  valid: boolean;
  error?: string;
} {
  const trimmed = description.trim();

  if (trimmed === "") {
    return { valid: false, error: "Description cannot be empty" };
  }

  return { valid: true };
}

/**
 * Validate payee
 */
export function validatePayee(payee: string): {
  valid: boolean;
  error?: string;
} {
  const trimmed = payee.trim();

  if (trimmed === "") {
    return { valid: false, error: "Payee cannot be empty" };
  }

  return { valid: true };
}
