/**
 * Format a number respecting the beancount render_commas option.
 *
 * @param value       - The value to format. A decimal string is formatted
 *                      exactly, digit for digit, where a double would round
 *                      a large ledger amount (9007199254740993) first.
 * @param renderCommas - When true, adds thousands separators (e.g. 1,234,567.89).
 *                       When false, omits them (e.g. 1234567.89).
 * @param locale      - Explicit formatting locale. Required for separators:
 *                      without it `toLocaleString` uses the runtime default, so
 *                      the server renders "80,149.807" and a French browser
 *                      hydrates "80 149,807", which React resolves by throwing
 *                      away and regenerating the server-rendered report tree.
 * @param fractionDigits - Digits a non-ISO commodity's source decimal carried
 *                      (`fractionDigitsOf`); they set the minimum and can
 *                      extend the fallback's three grouped / two ungrouped digits.
 * @param minimumFractionDigits - Override the minimum when the requested
 *                      digits are a rounding limit for a calculated value.
 * @returns Formatted number string
 */
export const formatNumber = (
  value: number | string,
  renderCommas: boolean,
  locale: string,
  currency?: string,
  fractionDigits = 0,
  minimumFractionDigits = fractionDigits,
): string => {
  // An ISO 4217 currency is written at its minor-unit precision in both
  // render_commas modes — `4,559.80` and `109,529.34 USD`, never `4,559.8` or
  // `109,529.339` — so the option controls grouping only (w0/010).
  const digits = currency ? currencyMinorDigits(currency) : undefined;
  if (digits !== undefined) {
    // A residue that rounds to zero is zero, not "-0.00".
    const shown = Math.abs(Number(value)) < 0.5 * 10 ** -digits ? 0 : value;
    return numberFormat(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      useGrouping: renderCommas,
    }).format(shown);
  }
  return formatQuantity(
    value,
    Math.max(fractionDigits, renderCommas ? 3 : 2),
    renderCommas,
    locale,
    minimumFractionDigits,
  );
};

/**
 * A share, or progress toward a target, written the language's way —
 * `۳۴٫۲۲٪` in Persian, `34,22 %` in German, `34.22%` in English — from the
 * ratio (0.3422), not the percentage. A literal `%` after formatted digits
 * gave Persian digits a Latin sign, and a chart's own `toFixed` gave Latin
 * digits (w2/133).
 *
 * Rounded to the nearest, except at the two ends, as mobile writes them
 * (w23-routine/370, 372). The whole (a ratio of exactly 1) alone reads
 * "100%": one that would round to it reads one step under (`99%`, `99.9%`)
 * below it and one step over (`101%`) above it, so $10.00 of a $9.96 budget
 * is not "100%" beside Above target. Nothing alone reads "0%": a ratio above
 * 0 that would round to it reads "<1%" (or "<0.1%" at one digit).
 */
export function formatPercent(
  ratio: number,
  locale: string,
  maximumFractionDigits: number,
  minimumFractionDigits = maximumFractionDigits,
): string {
  const format = numberFormat(locale, {
    style: "percent",
    minimumFractionDigits,
    maximumFractionDigits,
  });
  // The smallest step the digits show, as a ratio: 0.01 for whole percents.
  const step = 10 ** -(maximumFractionDigits + 2);
  const shown = format.format(ratio);
  if (ratio > 0 && shown === format.format(0)) {
    return `<${format.format(step)}`;
  }
  if (ratio !== 1 && shown === format.format(1)) {
    return format.format(ratio < 1 ? 1 - step : 1 + step);
  }
  return shown;
}

/**
 * A line number or a size in the language's digits and decimal mark, never
 * grouped: `۱۲۳۴` in Persian, `310,7` in German, and in English the same
 * `1234` an editor's gutter shows (w5/1272).
 */
export function formatUngrouped(
  value: number,
  locale: string,
  maximumFractionDigits = 0,
): string {
  return numberFormat(locale, {
    maximumFractionDigits,
    useGrouping: false,
  }).format(value);
}

/** The most fraction digits Intl formats (ECMA-402 2023); a double gets 20. */
const MAX_STRING_FRACTION_DIGITS = 100;

let isoCurrencies: Set<string> | null = null;
const minorDigitsCache = new Map<string, number | undefined>();
const numberFormats = new Map<string, Intl.NumberFormat>();

/**
 * A shared `Intl.NumberFormat`: `toLocaleString` with options builds a new
 * formatter per call, which a long daily Budget table pays thousands of times.
 */
/**
 * `format` takes a decimal string exactly (ECMA-402 2023); the ES2022 typings
 * admit only numbers. An older engine converts the string to a number, which
 * is how every value was formatted before.
 */
type ExactNumberFormat = { format(value: number | string): string };

function numberFormat(
  locale: string,
  options: Intl.NumberFormatOptions,
): ExactNumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    numberFormats.set(key, format);
  }
  return format;
}

/**
 * The fraction digits an ISO 4217 currency is written with (USD 2, JPY 0,
 * KWD 3), or `undefined` for a commodity that is not one — tickers (`VHT`,
 * `GLD`), crypto (`BTC`) and ledger-defined units (`MUSD`, `VACHR`) keep the
 * source-driven formatting, so their recorded precision is never cut.
 */
/**
 * ISO 4217 minor units where `Intl` follows CLDR's cash digits instead: the
 * dashboard rounded HUF, COP, IDR, PKR and the rest to whole units, a loss of
 * precision mobile does not make (w21/993). Every other code takes the digits
 * `Intl` reports, which agree with ISO.
 */
const ISO_MINOR_DIGITS: Readonly<Record<string, number>> = {
  AFN: 2,
  ALL: 2,
  COP: 2,
  HUF: 2,
  IDR: 2,
  IQD: 3,
  IRR: 2,
  KPW: 2,
  LAK: 2,
  LBP: 2,
  MGA: 2,
  MMK: 2,
  PKR: 2,
  SLL: 2,
  SOS: 2,
  SYP: 2,
  YER: 2,
};

export function currencyMinorDigits(currency: string): number | undefined {
  if (minorDigitsCache.has(currency)) return minorDigitsCache.get(currency);
  let digits: number | undefined;
  try {
    isoCurrencies ??= new Set(Intl.supportedValuesOf("currency"));
    if (isoCurrencies.has(currency)) {
      digits =
        ISO_MINOR_DIGITS[currency] ??
        new Intl.NumberFormat("en", {
          style: "currency",
          currency,
        }).resolvedOptions().maximumFractionDigits;
    }
  } catch {
    digits = undefined;
  }
  minorDigitsCache.set(currency, digits);
  return digits;
}

/**
 * How many fraction digits a source decimal carries — `"4.00995"` → 5.
 *
 * Read from the string the ledger sent, never from the parsed double: asking a
 * double for "all" its digits prints binary artifacts (0.1 + 0.2 becomes
 * 0.30000000000000004), while the source string says exactly how much
 * precision is real.
 */
export const fractionDigitsOf = (
  source: string | number | null | undefined,
): number => {
  if (source === null || source === undefined) return 0;
  const text = typeof source === "number" ? String(source) : source.trim();
  // Exponent notation ("5e-7", the way a dust balance arrives) moves the
  // point: count it the way mobile's `amountScale` does, so the holding stays
  // nonzero instead of reading "0" (w21/125).
  const exponent = /^([^eE]*)[eE]([+-]?\d+)$/.exec(text);
  if (exponent) {
    return Math.min(
      MAX_STRING_FRACTION_DIGITS,
      Math.max(0, fractionDigitsOf(exponent[1]) - Number(exponent[2])),
    );
  }
  const separator = text.indexOf(".");
  if (separator === -1) return 0;
  const fraction = text.slice(separator + 1).replace(/[^0-9].*$/, "");
  return Math.min(fraction.length, MAX_STRING_FRACTION_DIGITS);
};

/**
 * A source decimal in the reader's locale, with exactly the fraction digits
 * it was written with: `10500.00` reads `10.500,00` in German and `0.0040`
 * stays `0.0040`, never rounded to a currency's minor units or padded. For
 * surfaces that show what the ledger holds (Accounts, Statistics, postings,
 * period data), where Overview's rounding would hide digits (w4/120) but a
 * raw `10500.00` reads as another number in German (w2/119). With
 * `render_commas` off the decimal is the ledger's own, as `formatNumber`
 * writes it regardless of locale. Takes a plain decimal string
 * (`parseDecimalNumber`).
 */
export const formatSourceDecimal = (
  value: string,
  renderCommas: boolean,
  locale: string,
): string => {
  if (!renderCommas) return value;
  const digits = fractionDigitsOf(value);
  return numberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: renderCommas,
  }).format(value);
};

/**
 * Format a quantity, keeping the digits the ledger sent.
 *
 * The digit budget comes from the source decimal, so nothing is invented and
 * nothing is dropped: 4.00995 ETH never reads as 4.01 beside a journal showing
 * the full quantity. A minimum keeps recorded trailing zeros.
 */
export const formatQuantity = (
  value: number | string,
  fractionDigits: number,
  renderCommas: boolean,
  locale: string,
  minimumFractionDigits = 0,
): string => {
  // A double holds about 17 significant digits, so more places would print
  // binary noise; a decimal string is exact to its last place, which a tiny
  // quantity (0.000…001, 24 places) needs to stay nonzero (w4/1001).
  const limit = typeof value === "string" ? MAX_STRING_FRACTION_DIGITS : 20;
  const digits = Math.min(Math.max(Math.trunc(fractionDigits) || 0, 0), limit);
  const minimum = Math.trunc(minimumFractionDigits) || 0;
  // A double cannot preserve source precision beyond its formatter's limit.
  const floor = minimum > limit ? 0 : Math.max(0, Math.min(minimum, digits));
  if (typeof value === "string" || renderCommas || floor > 0) {
    try {
      return numberFormat(renderCommas ? locale : "en", {
        minimumFractionDigits: floor,
        maximumFractionDigits: digits,
        useGrouping: renderCommas ? undefined : false,
      }).format(value);
    } catch (error) {
      // An engine before ECMA-402 2023 refuses more than 20 places; the
      // decimal itself is still the exact quantity.
      if (typeof value === "string") return value;
      throw error;
    }
  }
  if (Number.isInteger(value)) {
    return String(value);
  }
  return value.toFixed(digits).replace(/\.?0+$/, "");
};
