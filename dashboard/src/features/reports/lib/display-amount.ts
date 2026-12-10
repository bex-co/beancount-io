import { boundAtRecordedPlaces } from "@/common/lib/format/format-derived-decimal";
import { currencyMinorDigits } from "@/common/lib/format/format-number";

/** The API supplies no unit precision for named conversions. Use the same
 * decimal bound as derived unit prices, never below the places the ledger
 * records the unit with (`recordedPlaces`, w5/1579), and keep other balances
 * exact.
 */
export function boundConvertedCommodityAmount(
  value: string,
  unit: string,
  conversion: string | undefined,
  recordedPlaces?: ReadonlyMap<string, number>,
): string {
  if (conversion !== unit || currencyMinorDigits(unit) !== undefined) {
    return value;
  }
  return boundAtRecordedPlaces(value, unit, recordedPlaces);
}
