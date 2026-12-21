import { localizeDigits } from "./date-format";

type NumberStyle = {
  /** Between groups of three digits. */
  group: string;
  decimal: string;
  /** Fewest digits before the first group mark: 2 writes 1234 whole, 12.345 grouped. */
  minGroupDigits: 1 | 2;
  /** Whether a currency symbol follows the number ("1.234,50 €"). */
  currencyAfter: boolean;
  /** Whether the language writes its own digits (Persian). */
  localDigits: boolean;
  /**
   * What follows the number in a percentage: Persian writes ٪ (U+066A),
   * German, French and Slovak a no-break space and % ("83 %"), the rest %.
   */
  percent: string;
  /** Between the parts of one line (`partSeparator`). */
  separator: string;
  /** Between the items of a list in a sentence (`listSeparator`). */
  list: string;
};

const EN: NumberStyle = {
  group: ",",
  decimal: ".",
  minGroupDigits: 1,
  currencyAfter: false,
  localDigits: false,
  percent: "%",
  separator: " · ",
  list: ", ",
};

const comma = (
  group: string,
  currencyAfter: boolean,
  minGroupDigits: 1 | 2 = 1,
): NumberStyle => ({
  group,
  decimal: ",",
  minGroupDigits,
  currencyAfter,
  localDigits: false,
  percent: "%",
  separator: " · ",
  list: ", ",
});

/**
 * The sign set off with a no-break space, as the German, French and Slovak
 * sentences write `{{percent}} %` (w21/991), so a drawn "83 %" matches the
 * spoken one beside it (w23-routine/389).
 */
const spacedPercent = (style: NumberStyle): NumberStyle => ({
  ...style,
  percent: "\u00a0%",
});

/**
 * How each app language writes a full amount, after CLDR. The currency
 * position matches `COMPACT_STYLES` in `number-utils.ts`, so a chart's ticks
 * and the amounts beside them agree (w21/882). Hand-kept rather than
 * `Intl.NumberFormat`, which Hermes on iOS cannot be relied on for.
 */
const NUMBER_STYLES: Record<string, NumberStyle> = {
  en: EN,
  zh: { ...EN, list: "、" },
  bg: comma(" ", true, 2),
  ca: comma(".", true),
  de: spacedPercent(comma(".", true)),
  es: comma(".", true, 2),
  fa: {
    group: "٬",
    decimal: "٫",
    minGroupDigits: 1,
    currencyAfter: false,
    localDigits: true,
    percent: "\u066a",
    separator: "\u060c ",
    list: "\u060c ",
  },
  fr: spacedPercent(comma(" ", true)),
  nl: comma(".", false),
  pt: comma(".", false),
  ru: comma(" ", true),
  sk: spacedPercent(comma(" ", true)),
  uk: comma(" ", true),
};

const base = (locale: string) => locale.split(/[-_]/)[0];

let activeLocale = "en";

/** Set by the translations module whenever the app language changes. */
export const setNumberLocale = (locale: string): void => {
  activeLocale = locale;
};

const activeStyle = (): NumberStyle => NUMBER_STYLES[base(activeLocale)] ?? EN;

/** Whether the app language writes the currency after the number. */
export const currencyAfterNumber = (): boolean => activeStyle().currencyAfter;

/**
 * Whether `locale` writes its decimals with a comma (de, fr, es, …), the
 * dashboard's `isCommaDecimalLanguage` read from this table instead of `Intl`.
 * Persian's decimal is `٫`, so it is not one. An amount field reads a lone
 * `1,250` or `1.250` by it (w23-routine/384).
 */
export const writesDecimalComma = (locale: string = activeLocale): boolean =>
  (NUMBER_STYLES[base(locale)] ?? EN).decimal === ",";

/**
 * The percent sign in the app language, with the space that sets it off where
 * there is one: what the translated sentences write after `{{percent}}`
 * (w21/991). The percentages the app draws itself took a literal `%` (w22/042),
 * so Persian read "%" beside its "٪", and German "83%" beside "83 %".
 */
export const percentSign = (): string => activeStyle().percent;

/**
 * What joins the parts of one line in `locale`: "At market value · 1 at cost
 * (no price)". Persian's zero `۰` is a dot at mid height, so a middle dot
 * beside a Persian digit read as one, and "۱ at cost" as ten; Persian joins
 * them with its list comma `، ` (U+060C), as CLDR and its own dates write it
 * (w23-routine/388).
 */
export const partSeparator = (locale: string = activeLocale): string =>
  (NUMBER_STYLES[base(locale)] ?? EN).separator;

/**
 * What separates the items of a list inside a sentence in `locale`, after
 * CLDR's list patterns: "Food $366.00, Transport $120.00". Chinese writes its
 * enumeration comma `、`, Persian its comma `، ` (U+060C).
 */
export const listSeparator = (locale: string = activeLocale): string =>
  (NUMBER_STYLES[base(locale)] ?? EN).list;

/**
 * A chart's spoken summary with its notes after it as one more sentence,
 * listed the way `locale` lists things and ended the way the summary ends.
 * Every summary already ends in its language's full stop, so joining with ". "
 * read "savings $3,914.00.. Food $366.00" in Cash flow (w23-routine/445) and
 * "this month $55.67.. Not in total: 3.10 EUR" in Spending (w23-routine/449),
 * Chinese "。. ", and the last note had no stop at all. A full-width "。"
 * carries its own space.
 */
export function spokenWithNotes(
  summary: string,
  notes: readonly string[],
  locale: string = activeLocale,
): string {
  if (notes.length === 0) return summary;
  const stop = summary.endsWith("。") ? "。" : ".";
  const gap = stop === "。" ? "" : " ";
  return `${summary}${gap}${notes.join(listSeparator(locale))}${stop}`;
}

export type SizeUnit = "MB" | "GB";

/**
 * The megabyte and gigabyte of each app language that writes them other than
 * "MB" and "GB", after CLDR's short units: a plan's size limit reads "100 Mo"
 * in French and "100 МБ" in Russian (w7/m10).
 */
const SIZE_UNITS: Record<string, Record<SizeUnit, string>> = {
  bg: { MB: "МБ", GB: "ГБ" },
  fa: { MB: "مگابایت", GB: "گیگابایت" },
  fr: { MB: "Mo", GB: "Go" },
  ru: { MB: "МБ", GB: "ГБ" },
  uk: { MB: "МБ", GB: "ГБ" },
};

/** A size unit as the app language writes it. */
export const sizeUnit = (unit: SizeUnit): string =>
  SIZE_UNITS[base(activeLocale)]?.[unit] ?? unit;

/**
 * An English-formatted unsigned amount ("1,234.50") written in the app
 * language ("1.234,50"). The one place a full amount takes its separators, so
 * every money string follows the language, as the chart ticks do.
 */
export const localizeAmount = (english: string): string => {
  const style = activeStyle();
  if (style === EN) return english;
  const written = english.replace(/\d[\d,]*(?:\.\d+)?/g, (run) => {
    const [whole, fraction] = run.split(".");
    const digits = whole.replace(/,/g, "");
    const grouped =
      style.minGroupDigits === 2 && digits.length === 4
        ? digits
        : digits.replace(/\B(?=(\d{3})+(?!\d))/g, style.group);
    return fraction === undefined
      ? grouped
      : grouped + style.decimal + fraction;
  });
  return style.localDigits ? localizeDigits(written, activeLocale) : written;
};
