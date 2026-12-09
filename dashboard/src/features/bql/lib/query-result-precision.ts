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

/** The result carries no provenance for decimal strings. Round a quotient
 * only when it has the engine's full precision and a long repeating tail. */
function isDivisionResidue(whole: string, fraction: string): boolean {
  if (
    fraction.length < 19 ||
    (whole + fraction).replace(/^0+/, "").length < 28
  ) {
    return false;
  }
  // Rounding the last digit can break the pattern of an otherwise repeating
  // quotient, so compare the preceding digits.
  const tail = fraction.slice(-19, -1);
  if (/^0+$/.test(tail)) return false;
  for (let period = 1; period <= 8; period += 1) {
    if (tail.slice(period) === tail.slice(0, -period)) return true;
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
