import {
  formatUnits,
  parseDecimalNumber,
} from "@/common/lib/beancount/decimal-number";
import { currencyMinorDigits, fractionDigitsOf } from "./format-number";

// A quotient filled by the ledger's decimal context can have 26–28 places.
export const DERIVED_FRACTION_DIGITS = 12;

function hasDerivedFractionDigits(value: string): boolean {
  const fraction = /^[+-]?\d+\.(\d+)$/.exec(value.trim())?.[1];
  return fraction !== undefined && fraction.length > DERIVED_FRACTION_DIGITS;
}

/** Long decimals in ISO units are likely arithmetic results. */
export function hasExcessIsoFractionDigits(
  value: string | number,
  currency: string,
): boolean {
  return (
    typeof value === "string" &&
    hasDerivedFractionDigits(value) &&
    currencyMinorDigits(currency) !== undefined
  );
}

/** The bound Holdings uses for a quotient, with room for tiny unit prices. */
export function quotientFractionDigits(value: string): number {
  const leadingZeros = /^[+-]?0*\.(0*)[1-9]/.exec(value.trim())?.[1].length;
  return leadingZeros === undefined ? 8 : Math.max(8, leadingZeros + 4);
}

/**
 * Bound a quotient in `unit` at {@link quotientFractionDigits}, or at the
 * places the ledger records `unit` with when that is more, so an amount in a
 * finely divided unit (an 18-decimal token) keeps every recorded digit while
 * a division residue in it stays bounded (w5/1579). `recordedPlaces` maps a
 * unit to the most fraction digits its postings were written with.
 */
export function boundAtRecordedPlaces(
  value: string,
  unit: string,
  recordedPlaces?: ReadonlyMap<string, number>,
): string {
  const decimal = parseDecimalNumber(value);
  if (decimal === null) return value;
  const digits = Math.max(
    quotientFractionDigits(decimal),
    recordedPlaces?.get(unit) ?? 0,
  );
  return fractionDigitsOf(decimal) > digits
    ? roundDecimalString(decimal, digits)
    : value;
}

/** Round a decimal string half-up to exactly `digits` fractional places. */
export function roundDecimalToScale(value: string, digits: number): string {
  const decimal = parseDecimalNumber(value);
  if (decimal === null) return value;
  const negative = decimal.startsWith("-");
  const [whole, fraction = ""] = (negative ? decimal.slice(1) : decimal).split(
    ".",
  );
  const truncated = fraction.slice(0, digits).padEnd(digits, "0");
  const magnitude = BigInt(whole + truncated);
  const rounded =
    fraction.charCodeAt(digits) >= "5".charCodeAt(0)
      ? magnitude + 1n
      : magnitude;
  return formatUnits(negative ? -rounded : rounded, digits);
}

/** Round a plain decimal to at most `digits` fractional places. */
export function roundDecimalString(value: string, digits: number): string {
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(value.trim())) return value;
  return roundDecimalToScale(value, digits)
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");
}

/**
 * Bound likely division residues in calculated fields. The API does not tag
 * total-derived prices, so only long plain decimals qualify. Exponent quotes
 * and ordinary recorded amounts retain their source digits, and a unit the
 * ledger records past the quotient bound keeps its `recordedPlaces`.
 */
export function formatDerivedDecimal(
  value: string,
  currency: string,
  recordedPlaces?: ReadonlyMap<string, number>,
): string {
  if (!hasDerivedFractionDigits(value)) return value;
  const minorDigits = currencyMinorDigits(currency);
  if (minorDigits !== undefined) {
    const rounded = roundDecimalToScale(value, minorDigits);
    if (Number(rounded) !== 0 || Number(value) === 0) return rounded;
  }
  // Preserve a nonzero quote below the smallest denomination (w4/1067).
  return boundAtRecordedPlaces(value, currency, recordedPlaces);
}

/** Apply the ISO quotient rule where all other recorded digits must be kept. */
export function formatDerivedIsoDecimal(
  value: string,
  currency: string,
): string {
  return hasExcessIsoFractionDigits(value, currency)
    ? formatDerivedDecimal(value, currency)
    : value;
}
