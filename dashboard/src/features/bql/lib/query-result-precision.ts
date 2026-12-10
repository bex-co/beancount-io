import { roundDecimalToScale } from "@/common/lib/format/format-derived-decimal";
import { currencyMinorDigits } from "@/common/lib/format/format-number";
import { isInventoryLikeDtype } from "@/common/lib/format/inventory-cell";

const POSITION_COST = /(\{)([+-]?\d+\.\d+)( )([^\s,}]+)(?=[,}])/g;
const DECIMAL = /^[+-]?(\d+)\.(\d+)$/;
const PADDED_FRACTION = /0{10,}$/;

function unpadFraction(fraction: string): string {
  return fraction.length < 19
    ? fraction
    : fraction.replace(PADDED_FRACTION, "");
}

/** Full-precision results without a source tag can still be written decimals.
 * Look for a fraction with a small denominator within one last-place unit. */
function isDivisionResidue(whole: string, fraction: string): boolean {
  if (
    fraction.length < 28 &&
    (whole + fraction).replace(/^0+/, "").length < 28
  ) {
    return false;
  }

  // Ignore the integer part and leading fractional zeros. The same evidence
  // for division by 7 remains in 0.000000000142857… as in 0.142857….
  const digits = fraction.replace(/^0+/, "");
  if (digits.length < 6) return false;
  const scale = 10n ** BigInt(digits.length);
  // Bound the search well below the precision of the sample. Almost any
  // written decimal has a nearby fraction if the denominator can be large.
  const limit = 10n ** BigInt(Math.floor(digits.length / 3));
  let dividend = BigInt(digits);
  let divisor = scale;
  let previousDenominator = 1n;
  let denominator = 0n;

  // In the continued fraction, each Euclidean remainder measures the error
  // of the current convergent in last-place units times its denominator.
  while (divisor !== 0n) {
    const nextDenominator =
      (dividend / divisor) * denominator + previousDenominator;
    if (nextDenominator > limit) return false;
    const remainder = dividend % divisor;
    if (remainder <= nextDenominator) return remainder !== 0n;
    [previousDenominator, denominator] = [denominator, nextDenominator];
    [dividend, divisor] = [divisor, remainder];
  }
  return false;
}

/** Learn one precision per column and currency from its exact values. */
export function queryColumnPrecisions(
  rows: readonly (readonly unknown[])[],
  dtypes: readonly string[],
): ReadonlyMap<string, number>[] {
  return dtypes.map((dtype, index) => {
    const precisions = new Map<string, number>();
    function record(value: unknown, currency: string) {
      if (typeof value !== "string" && typeof value !== "number") return;
      const decimal = DECIMAL.exec(String(value));
      if (!decimal) return;
      const [, whole, fraction] = decimal;
      const unpadded = unpadFraction(fraction);
      if (unpadded === fraction && isDivisionResidue(whole, fraction)) return;
      const previous = precisions.get(currency) ?? 0;
      if (unpadded.length > previous) precisions.set(currency, unpadded.length);
    }

    const inventory = isInventoryLikeDtype(dtype);
    if (!inventory && dtype !== "Decimal" && dtype !== "Position") {
      return precisions;
    }
    for (const row of rows) {
      const cell = row[index];
      if (dtype === "Decimal") {
        record(cell, "");
      } else if (dtype === "Position" && typeof cell === "string") {
        for (const match of cell.matchAll(POSITION_COST)) {
          record(match[2], match[4]);
        }
      } else if (
        inventory &&
        cell &&
        typeof cell === "object" &&
        !Array.isArray(cell)
      ) {
        for (const [currency, value] of Object.entries(cell))
          record(value, currency);
      }
    }
    return precisions;
  });
}

export function formatQueryDisplayDecimal(
  value: string,
  currency: string,
  precisions: ReadonlyMap<string, number> | undefined,
): string {
  const decimal = DECIMAL.exec(value);
  if (!decimal) return value;
  const [, whole, fraction] = decimal;
  const unpadded = unpadFraction(fraction);
  if (unpadded === fraction && !isDivisionResidue(whole, fraction)) {
    return value;
  }
  const places = Math.max(
    currencyMinorDigits(currency) ?? 2,
    precisions?.get(currency) ?? 0,
  );
  if (unpadded !== fraction) {
    return roundDecimalToScale(value, Math.max(unpadded.length, places));
  }
  if (places >= fraction.length) return value;
  // Keep at least two significant digits of a small nonzero quotient.
  const leadingZeros = /^0+$/.test(whole)
    ? (/^0*/.exec(fraction)?.[0].length ?? 0)
    : 0;
  return roundDecimalToScale(value, Math.max(places, leadingZeros + 2));
}

export function formatQueryPosition(
  value: string,
  precisions: ReadonlyMap<string, number> | undefined,
): string {
  return value.replace(
    POSITION_COST,
    (_, open: string, cost: string, space: string, currency: string) =>
      open +
      formatQueryDisplayDecimal(cost, currency, precisions) +
      space +
      currency,
  );
}
