import { parseDecimalNumber } from "@/common/lib/beancount/decimal-number";
import {
  quotientFractionDigits,
  roundDecimalString,
} from "@/common/lib/format/format-derived-decimal";
import {
  currencyMinorDigits,
  fractionDigitsOf,
} from "@/common/lib/format/format-number";

/** The API supplies no unit precision for named conversions. Use the same
 * decimal bound as derived unit prices and keep other balances exact.
 */
export function boundConvertedCommodityAmount(
  value: string,
  unit: string,
  conversion: string | undefined,
): string {
  if (conversion !== unit || currencyMinorDigits(unit) !== undefined) {
    return value;
  }

  const decimal = parseDecimalNumber(value);
  if (decimal === null) return value;

  const digits = quotientFractionDigits(decimal);
  return fractionDigitsOf(decimal) > digits
    ? roundDecimalString(decimal, digits)
    : value;
}
