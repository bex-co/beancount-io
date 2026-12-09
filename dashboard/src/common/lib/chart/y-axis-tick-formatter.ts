import numbro from "numbro";
import { compactTickFormatter, localizeNumberText } from "./chart";

/** Significant digits kept for a tick smaller than one. */
const FRACTIONAL_SIGNIFICANT_DIGITS = 2;

/** Below this magnitude, even two significant digits are unreadable inline. */
const EXPONENTIAL_BELOW = 1e-4;

/**
 * Significant digits of a report axis tick outside English. A report axis
 * starts at zero, or (a balance line) runs from 80% of its lowest point to
 * 110% of its highest, so adjacent ticks differ within three digits; a fourth
 * keeps 999.900 apart from 1 Mio. (w5/1175). More would print every digit of
 * such a padded end: the example ledger's Balance Sheet top read
 * 117.508,654384 in German, where English reads 117.5k.
 */
const REPORT_TICK_SIGNIFICANT_DIGITS = 4;

const isEnglish = (language: string) => /^en(?:-|$)/i.test(language);

/**
 * The value-axis tick of a report chart, in the reader's language (w5/1257).
 *
 * English abbreviates at full unit thresholds with one decimal place, so 999.9k
 * never reads 1.0m (w5/1175) and zero reads "0.0". Every other language writes
 * Overview's compact notation (`compactTickFormatter`) to four significant
 * digits: numbro wrote `-3.0k` over a German `-3.125,74` tooltip. Ticks below
 * one keep two significant digits so 0.003 and 0.006 stay distinct, with an
 * exponent below 1e-4.
 *
 * @example
 * yAxisTickFormatter("en")(1500000) // => "1.5m"
 * yAxisTickFormatter("de")(20000) // => "20.000"
 * yAxisTickFormatter("de")(0.04) // => "0,04"
 */
export function yAxisTickFormatter(
  language: string,
): (value: number | string) => string {
  const compact = isEnglish(language)
    ? null
    : compactTickFormatter(language, REPORT_TICK_SIGNIFICANT_DIGITS);
  return (tick) => {
    const value = typeof tick === "number" ? tick : Number(tick);

    if (Number.isFinite(value) && value !== 0 && Math.abs(value) < 1) {
      return localizeNumberText(
        Math.abs(value) < EXPONENTIAL_BELOW
          ? value.toExponential(1)
          : // `toPrecision` may return exponential form; `Number` normalises
            // it back and drops the trailing zeros it pads with.
            String(Number(value.toPrecision(FRACTIONAL_SIGNIFICANT_DIGITS))),
        language,
      );
    }

    if (compact) return compact(value);
    return numbro(tick).format({
      average: true,
      mantissa: 1,
      lowPrecision: false,
    });
  };
}
