import {
  currencyMinorUnits,
  getCurrencySymbol,
  isFiatCurrency,
} from "./currency-util";
import { localizeDigits } from "./date-format";
import {
  currencyAfterNumber,
  localizeAmount,
  percentSign,
} from "./number-locale";
import { absDecimal, parseDecimal, roundDecimal } from "./decimal-number";

type CompactTier = { value: number; suffix: string };

type CompactStyle = {
  decimal: string;
  /** Ascending magnitudes with their suffixes, spacing included. */
  tiers: readonly CompactTier[];
  /** Whether the currency follows the number ("1,5 Tsd. $"). */
  currencyAfter: boolean;
};

/** A short scale stepping by 10³: 1, thousand, million, and on. */
const thousands = (suffixes: readonly string[]): CompactTier[] =>
  suffixes.map((suffix, i) => ({ value: 10 ** (3 * i), suffix }));

/**
 * Each app language's short scale, after CLDR's short compact forms. The
 * English "K/M/B" read wrong elsewhere: German "B" is no abbreviation and
 * German *Billion* is 10¹² (w21/177). Hand-kept rather than
 * `Intl.NumberFormat`'s compact notation, which Hermes on iOS cannot be
 * relied on for. Full amounts follow the language too (`number-locale.ts`,
 * w21/882, reversing w3-routine/189), so a tick and the amount beside it agree.
 */
const COMPACT_STYLES: Record<string, CompactStyle> = {
  en: {
    decimal: ".",
    tiers: thousands(["", "K", "M", "B", "T", "Q"]),
    currencyAfter: false,
  },
  zh: {
    decimal: ".",
    // Chinese counts in 万 (10⁴) and 亿 (10⁸) and writes a value under 10,000
    // whole, as CLDR and the dashboard do: "$1.5万", "3050亿", "$5000". Its
    // tiers once stepped by 10³ and read "$15千" and "305十亿"
    // (w23-routine/317).
    tiers: [
      { value: 1, suffix: "" },
      { value: 1e4, suffix: "万" },
      { value: 1e8, suffix: "亿" },
      { value: 1e12, suffix: "万亿" },
    ],
    currencyAfter: false,
  },
  bg: {
    decimal: ",",
    tiers: thousands(["", " хил.", " млн.", " млрд.", " трлн.", " квадрлн."]),
    currencyAfter: true,
  },
  ca: {
    decimal: ",",
    tiers: thousands(["", " k", " M", " kM", " B", " kB"]),
    currencyAfter: true,
  },
  de: {
    decimal: ",",
    tiers: thousands(["", " Tsd.", " Mio.", " Mrd.", " Bio.", " Brd."]),
    currencyAfter: true,
  },
  es: {
    decimal: ",",
    tiers: thousands(["", " mil", " M", " mil M", " B", " mil B"]),
    currencyAfter: true,
  },
  fa: {
    // The Arabic decimal separator, as Intl writes it in Persian (w21/933).
    decimal: "\u066b",
    tiers: thousands([
      "",
      " هزار",
      " میلیون",
      " میلیارد",
      " تریلیون",
      " کوادریلیون",
    ]),
    currencyAfter: false,
  },
  fr: {
    decimal: ",",
    tiers: thousands(["", " k", " M", " Md", " Bn", " Bd"]),
    currencyAfter: true,
  },
  nl: {
    decimal: ",",
    tiers: thousands(["", "K", " mln.", " mld.", " bln.", " bld."]),
    currencyAfter: false,
  },
  pt: {
    decimal: ",",
    tiers: thousands(["", " mil", " mi", " bi", " tri", " quatri"]),
    currencyAfter: false,
  },
  ru: {
    decimal: ",",
    tiers: thousands(["", " тыс.", " млн", " млрд", " трлн", " квадрлн"]),
    currencyAfter: true,
  },
  sk: {
    decimal: ",",
    tiers: thousands(["", " tis.", " mil.", " mld.", " bil.", " bld."]),
    currencyAfter: true,
  },
  uk: {
    decimal: ",",
    tiers: thousands(["", " тис.", " млн", " млрд", " трлн", " квадрлн"]),
    currencyAfter: true,
  },
};

const compactStyle = (locale: string): CompactStyle =>
  COMPACT_STYLES[locale.split(/[-_]/)[0]] ?? COMPACT_STYLES.en;

/**
 * A value below 1 with two significant digits: one decimal read 0.01, 0.02 and
 * 0.03 as "0.0" on a BTC chart's axis (w21/236). Trailing zeros are dropped.
 */
const fractionDigits = (value: number): string => {
  const places = Math.min(20, Math.max(1, 1 - Math.floor(Math.log10(value))));
  return value.toFixed(places).replace(/\.?0+$/, "");
};

export const shortNumber = (number: number | string, locale = "en"): string => {
  // Convert string to number if needed
  const num = typeof number === "string" ? parseFloat(number) : number;

  // Handle invalid numbers
  if (isNaN(num)) {
    return number.toString();
  }

  const sign = num < 0 ? "-" : "";
  const absNum = Math.abs(num);
  const style = compactStyle(locale);
  const { tiers } = style;

  // The largest tier the magnitude reaches, promoted when one-decimal
  // rounding would show a whole next tier of it (999,999 is "1.0M", not
  // "1000.0K"; in Chinese 99,999,999 is "1.0亿", not "10000.0万"). The largest
  // tier has nothing to promote to.
  const last = tiers.length - 1;
  let tier = last;
  while (tier > 0 && absNum < tiers[tier].value) tier--;
  if (
    tier < last &&
    Number((absNum / tiers[tier].value).toFixed(1)) >=
      tiers[tier + 1].value / tiers[tier].value
  ) {
    tier++;
  }

  const { value, suffix } = tiers[tier];
  const shortNum = absNum / value;
  // Whole values drop the decimal at every magnitude: "0", "50", "1K".
  const digits = Number.isInteger(shortNum)
    ? shortNum.toString()
    : (shortNum < 1 && tier === 0
        ? fractionDigits(shortNum)
        : shortNum.toFixed(1)
      ).replace(".", style.decimal);
  // Persian ticks use Persian digits, as the dates beside them do (w21/884),
  // and so do full amounts (w21/882).
  const written =
    locale.split(/[-_]/)[0] === "fa" ? localizeDigits(digits, locale) : digits;
  return sign + written + suffix;
};

/**
 * Display clamp on fraction digits: a recorded scale past this only arrives
 * for dust (w21/125) or a test's 99, and printing every place would bury the
 * figure. `Number.prototype.toFixed` itself takes up to `TO_FIXED_MAX_DIGITS`.
 */
const MAX_FRACTION_DIGITS = 20;

/** The most fraction digits `Number.prototype.toFixed` takes (a RangeError past it). */
const TO_FIXED_MAX_DIGITS = 100;

/**
 * Fraction digits recorded in an amount string, e.g. `"0.004"` → 3.
 *
 * The API returns amounts as decimal strings, which is the only place a
 * commodity's real scale survives: `parseFloat` keeps the value but loses the
 * intent, and formatting at a flat two digits then rounded 0.004 ETH to 0.00.
 */
export const amountScale = (number: string): number => {
  // Exponent notation ("5e-7", "1.5e-7") moves the point: read as a plain
  // "0" it showed a dust holding as "0 BTC" (w21/125).
  const exponent = /^([^eE]*)[eE]([+-]?\d+)$/.exec(number.trim());
  if (exponent) {
    return Math.max(0, amountScale(exponent[1]) - Number(exponent[2]));
  }
  const dot = number.indexOf(".");
  if (dot < 0) return 0;
  return number.length - dot - 1;
};

/**
 * More fractional digits than anyone writes: a quotient the ledger's decimal
 * context computed, such as a total divided per unit (`@@`, `{{…}}`) or an
 * amount written as `10/3 USD`. Twelve: at eight, a precise FX rate
 * (`@ 1.123456789 USD`) or a tiny crypto price read as derived and showed "≈"
 * and rounded, an exact written value marked approximate (w21/322). A
 * division the decimal context carries out runs to twenty-odd digits, so it
 * is still caught.
 */
export const DERIVED_SCALE = 12;

/** Significant decimal digits a double can be trusted for. */
const TRUSTED_DIGITS = 15;

/**
 * `value` rounded half away from zero to `digits` decimal places, except that
 * digits a double does not hold are shown as zeros instead of its binary noise:
 * 1.234567890123456789 ETH printed "1.234567890123456690" at 18 places, and 0.1
 * "0.100000000000000006" (w21/594). Routes through `parseDecimal(String(value))`
 * and `roundDecimal` instead of `Number.prototype.toFixed`, which rounds binary
 * midpoints like 1.015 and 357.015 down (w23-routine/251). A figure that needs
 * more than 15 significant digits only reaches here as a float; an amount read
 * from the ledger's exact string goes through `formatExactUnits` or
 * `signedExactAmount`.
 */
const fixedDigits = (value: number, digits: number): string => {
  const exact = parseDecimal(String(value));
  const fixed =
    exact !== null ? roundDecimal(exact, digits) : value.toFixed(digits);
  if (fixed.replace(/\D/g, "").replace(/^0+/, "").length <= TRUSTED_DIGITS) {
    return fixed;
  }
  const trusted = value.toPrecision(TRUSTED_DIGITS);
  if (/e/i.test(trusted)) return fixed;
  const decimals = trusted.includes(".") ? trusted.split(".")[1].length : 0;
  if (digits <= decimals) return fixed;
  return `${trusted.includes(".") ? trusted : `${trusted}.`}${"0".repeat(digits - decimals)}`;
};

/**
 * An exact decimal string in the app language, grouped like `formatUnits`, with
 * every digit it was written with: no float in the way, so 18 decimals of ETH
 * read as the ledger wrote them. Zeros pad the fraction out to `minFraction`
 * places. Null for text that is not a plain decimal.
 */
const formatExactDecimal = (
  text: string,
  includePlus = false,
  minFraction = 0,
): string | null => {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) return null;
  const [, sign, whole, written = ""] = match;
  const grouped = whole
    .replace(/^0+(?=\d)/, "")
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = written.padEnd(minFraction, "0");
  const amount = fraction === "" ? grouped : `${grouped}.${fraction}`;
  const shownZero = !/[1-9]/.test(amount);
  const prefix = sign === "-" && !shownZero ? "-" : includePlus ? "+" : "";
  return `${prefix}${localizeAmount(amount)}`;
};

/**
 * The fraction digits an amount in units is shown with: the scale the ledger
 * recorded, and at least the minor unit for money in another currency, a
 * national currency not held at cost. Transactions (`formatAmount`) and the
 * dashboard write it so; the units figures did not, and a EUR account's Open
 * row read "0 EUR" beside "+250.00 EUR" (w23-routine/396). A share count, a
 * points balance and units held at a cost keep the digits they were recorded
 * with, whatever their ticker spells (w21/445, w21/601).
 */
const unitsScale = (
  currency: string,
  scale: number,
  heldAtCost: boolean,
): number =>
  heldAtCost || !isFiatCurrency(currency)
    ? scale
    : Math.max(scale, currencyMinorUnits(currency));

/**
 * An amount from its exact decimal string (`formatExactDecimal`), labelled by
 * its code and padded as `formatUnits` pads it. Null for text that is not a
 * plain decimal, where the caller formats the number instead.
 */
export const formatExactUnits = (
  text: string,
  currency: string,
  includePlus = false,
  heldAtCost = false,
): string | null => {
  const written = formatExactDecimal(
    text,
    includePlus,
    unitsScale(currency, 0, heldAtCost),
  );
  return written === null ? null : `${written} ${currency}`;
};

/** An amount as the ledger wrote it: a balance assertion's carries its `~` tolerance. */
export type LedgerAmount = {
  number: string;
  currency: string;
  tolerance?: string;
};

/**
 * A ledger amount in the app language, every source digit kept and its code as
 * written: a `1.250 KWD` assertion reads "1,250 KWD" in German, as the running
 * balance beside it does, not a "1.250" German takes for 1250. The dashboard's
 * `LedgerAmount` writes it the same way (w2/119). A number that is not a plain
 * decimal stays as written (w23-routine/387).
 */
export const formatLedgerAmount = ({
  number,
  currency,
  tolerance,
}: LedgerAmount): string => {
  const written = (text: string) => formatExactDecimal(text) ?? text;
  const within = tolerance === undefined ? "" : ` ~ ${written(tolerance)}`;
  return `${written(number)}${within} ${currency}`;
};

/**
 * Group the integer part of a number with thousands separators and keep
 * `digits` decimals — two by default, for money (e.g. 1234.5 → "1,234.50"); a
 * commodity passes its recorded scale. Always non-negative — the sign is the
 * caller's concern. Hermes-safe (no `toLocaleString` reliance).
 */
const groupEnglish = (value: number, digits = 2): string => {
  const safe = Number.isFinite(value) ? Math.abs(value) : 0;
  const wanted = Number.isFinite(digits) ? Math.max(0, Math.trunc(digits)) : 0;
  const capped = Math.min(MAX_FRACTION_DIGITS, wanted);
  const fixed = fixedDigits(safe, capped);
  // A clamp that would print a nonzero value as all zeros backs off to the
  // asked scale (what `toFixed` takes): dust past 20 places stays nonzero
  // instead of reading as zero (w21/125).
  const shown =
    safe !== 0 && capped < wanted && !/[1-9]/.test(fixed)
      ? fixedDigits(safe, Math.min(TO_FIXED_MAX_DIGITS, wanted))
      : fixed;
  const [intPart, decimals] = shown.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decimals === undefined ? grouped : `${grouped}.${decimals}`;
};

/** `groupEnglish` written in the app language (w21/882). */
export const groupThousands = (value: number, digits = 2): string =>
  localizeAmount(groupEnglish(value, digits));

/**
 * A whole percent as printed and spoken, or "<1" for one above zero that
 * would otherwise read "0%" (w23-routine/370).
 */
export type WholePercent = number | "<1";

/**
 * A whole percentage as the app language writes it: "100%" in English,
 * "۱۰۰٪" in Persian, digits and sign alike (w22/042). "<1" writes "<1%"
 * ("<۱٪").
 */
export const formatPercentWhole = (value: WholePercent): string =>
  value === "<1"
    ? `<${groupThousands(1, 0)}${percentSign()}`
    : `${groupThousands(value, 0)}${percentSign()}`;

/**
 * Progress against a target as the whole percent shown and spoken beside it:
 * the nearest, as the dashboard rounds it, except at the two ends. Nearest put
 * "100%" beside "Above target" for $502 of $500 and beside $497.60 under it,
 * and "0%" beside $10 spent of $2,500 (w21/597, w23-routine/370). So 100 is
 * only the target itself (float noise aside), and a percent that rounds to it
 * reads 99 under the target and 101 over it; 0 is only nothing spent, and a
 * percent above 0 that rounds to 0 is "<1", said "less than 1 percent".
 */
export function wholeProgressPercent(percent: number): WholePercent {
  if (Math.abs(percent - 100) < 1e-9) return 100;
  const whole = Math.round(percent);
  if (whole === 100) return percent < 100 ? 99 : 101;
  return whole === 0 && percent > 0 ? "<1" : whole;
}

// Sign prefix + grouped absolute amount, shared by the money and units
// formatters. The sign is always a prefix; only what labels the amount differs.
const signedAmount = (
  value: number,
  includePlus: boolean,
  digits = 2,
): { sign: string; amount: string } => {
  const normalized = Number.isFinite(value) ? value : 0;
  const amount = groupEnglish(normalized, digits);
  // The sign of what is shown, not of the raw float: a residue such as
  // -3.55e-15 rounds to 0.00 and must not read "-$0.00" (w21/055).
  const shownZero = !/[1-9]/.test(amount);
  return {
    sign: normalized < 0 && !shownZero ? "-" : includePlus ? "+" : "",
    amount,
  };
};

/**
 * A commodity amount at its recorded scale, labelled by its code:
 * "597.748 RGAGX", "+5 VACHR". Unlike money, a commodity is never given a
 * symbol, and its scale is never rounded to cents. Money in another currency
 * reads at least its minor unit, "0.00 EUR" and "1,500 JPY", unless it is
 * `heldAtCost` (`unitsScale`).
 */
export const formatUnits = (
  value: number,
  currency: string,
  scale: number,
  includePlus = false,
  heldAtCost = false,
): string => {
  const { sign, amount } = signedAmount(
    value,
    includePlus,
    unitsScale(currency, scale, heldAtCost),
  );
  return `${sign}${localizeAmount(amount)} ${currency}`;
};

/**
 * A signed money string with a currency symbol, e.g. "-$1,234.50" or "$0.00".
 * Pass `includePlus` to prefix a "+" on non-negative amounts (e.g. "+$1,234.50")
 * for gain/loss deltas.
 */
export const formatSignedMoney = (
  value: number,
  symbol: string,
  includePlus = false,
): string => {
  const { sign, amount } = signedAmount(value, includePlus);
  return currencyAfterNumber()
    ? `${sign}${localizeAmount(amount)} ${symbol}`
    : `${sign}${symbol}${localizeAmount(amount)}`;
};

// Wrap a sign + absolute amount in its currency: a known symbol prefixes (right
// after the sign, e.g. "-$1,234.50"); an unknown/symbol-less currency's code is
// appended after the amount (e.g. "1,234.50 MUSD"), so a custom commodity is
// never shown as a bare, unlabeled number.
const annotateCurrency = (
  sign: string,
  absAmount: string,
  currency: string,
  after = currencyAfterNumber(),
  written = localizeAmount(absAmount),
): string => {
  const symbol = getCurrencySymbol(currency);
  if (!symbol) return `${sign}${written} ${currency}`;
  return after ? `${sign}${written} ${symbol}` : `${sign}${symbol}${written}`;
};

/** U+2060: no line break on either side of it. */
const WORD_JOINER = "\u2060";

/** U+00A0: a space that is never a line break. */
const NO_BREAK_SPACE = "\u00a0";

/** A sign, then a symbol: not a digit (Latin, Arabic or Persian) or a space. */
const SIGN_BEFORE_SYMBOL =
  /^([-+\u2212])(?=[^\d\u0660-\u0669\u06f0-\u06f9\s])/u;

/** The last digit, then a space and a code or symbol that ends the amount. */
const SPACE_BEFORE_CODE = /([\d\u0660-\u0669\u06f0-\u06f9]) (?=\S+$)/u;

/**
 * One formatted amount kept on one line inside a sentence that wraps.
 *
 * - A sign and a currency symbol are both prefix characters of a number, so a
 *   line may break between them: Home's caption ended a line on "Unrealized +"
 *   and began the next with "$10,823.44" (w22/014). A word joiner holds the
 *   sign to the symbol.
 * - The space before a code or a symbol written after the number is a break
 *   too: Accounts' "Not in total: -5,570.00 EUR, -2.00" left "BTC" to start
 *   the next line, and German "-5.570,00" left "EUR" (w23-routine/404). A
 *   no-break space takes its place.
 *
 * The digits never split: a sign before a digit is no break, and the languages
 * that space their thousands do so with a no-break space (`number-locale.ts`).
 * Persian digits count as digits. Apply it before `isolateLtr`, so both stay
 * inside the isolate.
 *
 * Only for an amount set inside a sentence that can wrap, not a number on its
 * own line, so the strings the formatters return and every comparison against
 * them stay exactly as they were.
 */
export const keepAmountWhole = (text: string): string =>
  text
    .replace(SIGN_BEFORE_SYMBOL, `$1${WORD_JOINER}`)
    .replace(SPACE_BEFORE_CODE, `$1${NO_BREAK_SPACE}`);

/**
 * `value` settled at money precision: a sum of monthly nets such as +10.10,
 * +20.20 and -30.30 lands on -3.6e-15, which a screen reader read out as
 * "$0.0000000000000036" (w21/597). A national currency rounds to its minor unit,
 * a commodity to eight places.
 */
export const roundMoney = (value: number, currency: string): number => {
  if (!Number.isFinite(value)) return value;
  const digits = isFiatCurrency(currency)
    ? currencyMinorUnits(currency)
    : COMMODITY_MONEY_DIGITS;
  const exact = parseDecimal(String(value));
  if (exact === null) return Math.abs(value) >= 1 ? value : 0;
  const rounded = Number(roundDecimal(exact, digits));
  // Never a negative zero: it prints "-$0.00".
  return rounded === 0 ? 0 : rounded;
};

/** Most fraction digits a commodity shown as money keeps (a satoshi). */
export const COMMODITY_MONEY_DIGITS = 8;

/**
 * The fraction digits a money figure in `currency` is shown with. A national
 * currency keeps its minor unit (or `minScale`, when more). A commodity, BTC as
 * a ledger's operating currency, keeps the digits the value has, from two up to
 * eight: "Wallet (own) 0.00 BTC" for 0.004 and "Assets 1.51 BTC" for 1.507 hid
 * the very amounts the account journal showed (w21/595).
 */
const moneyDigits = (
  value: number,
  currency: string,
  minScale: number,
): number => {
  const base = Math.max(currencyMinorUnits(currency), minScale);
  if (isFiatCurrency(currency) || !Number.isFinite(value)) return base;
  const trimmed = fixedDigits(Math.abs(value), COMMODITY_MONEY_DIGITS).replace(
    /0+$/,
    "",
  );
  const dot = trimmed.indexOf(".");
  const natural = dot < 0 ? 0 : trimmed.length - dot - 1;
  return Math.max(base, natural);
};

/** `moneyDigits` for an exact decimal from `parseDecimal`. */
const exactMoneyDigits = (
  value: string,
  currency: string,
  minScale: number,
): number => {
  const base = Math.max(currencyMinorUnits(currency), minScale);
  if (isFiatCurrency(currency)) return base;
  const trimmed = roundDecimal(
    absDecimal(value),
    COMMODITY_MONEY_DIGITS,
  ).replace(/0+$/, "");
  return Math.max(base, trimmed.length - trimmed.indexOf(".") - 1);
};

/**
 * `signedAmount` for an exact decimal, rounded half away from zero at
 * `digits`: the ledger's 9007199254740993 reads …993, where a double holds
 * …992 (w4/1039).
 */
const signedExactAmount = (
  value: string,
  includePlus: boolean,
  digits: number,
): { sign: string; amount: string } => {
  const rounded = roundDecimal(value, digits);
  const [whole, fraction] = absDecimal(rounded).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const amount = fraction === undefined ? grouped : `${grouped}.${fraction}`;
  const shownZero = !/[1-9]/.test(amount);
  return {
    sign: rounded.startsWith("-") && !shownZero ? "-" : includePlus ? "+" : "",
    amount,
  };
};

/**
 * An unsigned money string annotated with its currency (e.g. "$1,234.50",
 * "¥1,500" or "1,234.50 MUSD"), at the currency's minor unit or `minScale`
 * decimals when that is more. Use for absolute figures where the sign is not shown — a
 * running balance, a category total, an account row. Resolves the symbol from
 * the currency code and falls back to appending the code. Pass the ledger's
 * decimal string where the figure must stay exact.
 */
export const formatMoneyWithCurrency = (
  value: number | string,
  currency: string,
  minScale = 0,
): string => {
  const exact = typeof value === "string" ? parseDecimal(value) : null;
  if (exact !== null) {
    const digits = exactMoneyDigits(exact, currency, minScale);
    return annotateCurrency(
      "",
      signedExactAmount(absDecimal(exact), false, digits).amount,
      currency,
    );
  }
  const number = Number(value);
  return annotateCurrency(
    "",
    groupEnglish(number, moneyDigits(number, currency, minScale)),
    currency,
  );
};

/**
 * A signed money string annotated with its currency, resolving the symbol from
 * the currency code. When the currency has a known symbol it is prefixed
 * (e.g. "-$1,234.50"); otherwise the currency code is appended after the amount
 * (e.g. "551,620.00 MUSD") so a custom or unrecognized commodity is never shown
 * as a bare, unlabeled number. Prefer this over `formatSignedMoney` wherever the
 * currency code is available. `minScale` keeps at least that many decimals, for
 * an exact figure finer than the currency's minor unit. Pass the ledger's
 * decimal string where the figure must stay exact.
 */
export const formatSignedMoneyWithCurrency = (
  value: number | string,
  currency: string,
  includePlus = false,
  minScale = 0,
): string => {
  const exact = typeof value === "string" ? parseDecimal(value) : null;
  const number = Number(value);
  const { sign, amount } =
    exact !== null
      ? signedExactAmount(
          exact,
          includePlus,
          exactMoneyDigits(exact, currency, minScale),
        )
      : signedAmount(
          number,
          includePlus,
          moneyDigits(number, currency, minScale),
        );
  return annotateCurrency(sign, amount, currency);
};

/**
 * A signed money string that names its currency by code ("-42.50 CAD"), for a
 * currency whose symbol another currency shown beside it shares (w21/535).
 */
export const formatSignedMoneyWithCode = (
  value: number,
  currency: string,
  includePlus = false,
  minScale = 0,
): string => {
  const { sign, amount } = signedAmount(
    value,
    includePlus,
    Math.max(currencyMinorUnits(currency), minScale),
  );
  return `${sign}${localizeAmount(amount)} ${currency}`;
};

/**
 * `shortNumber` with its currency, for chart axes and chart summaries. Same
 * rules as the long form: the sign always leads, and a currency with no symbol
 * is labelled by its code, so a tick reads "-$50" or "400 MUSD", never "$-50"
 * or a bare "400".
 */
export const formatShortMoneyWithCurrency = (
  value: number,
  currency: string,
  locale = "en",
): string => {
  const sign = value < 0 ? "-" : "";
  const amount = shortNumber(Math.abs(value), locale);
  const symbol = getCurrencySymbol(currency);
  // Where the language writes the currency after the number (w21/177).
  const text =
    symbol && compactStyle(locale).currencyAfter
      ? `${sign}${amount} ${symbol}`
      : annotateCurrency(sign, amount, currency, false, amount);
  return isolateLeadingNumber(text);
};

/**
 * A short amount whose suffix word is right-to-left ("-$2 هزار") starts its
 * signed number as the left-to-right run it is: nothing isolated it, so the
 * suffix made the label right-to-left and the minus drew on the far side, a
 * deficit tick reading as a positive amount (w21/883). Text with no such
 * letter is returned as it was.
 */
const isolateLeadingNumber = (text: string): string => {
  // A symbol of Arabic script is already in its own isolate.
  if (text.includes("\u2067")) return text;
  // Letters only: Persian digits and their decimal mark are numbers, not the
  // suffix word (w21/933).
  const rtl = text.search(/[\u0590-\u065f\u066d-\u06ef\u06fa-\u08ff]/u);
  if (rtl <= 0) return text;
  const lead = text.slice(0, rtl).trimEnd();
  if (lead === "") return text;
  return `\u2066${lead}\u2069 ${text.slice(rtl)}`;
};
