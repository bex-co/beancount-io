import { useCallback, useContext } from "react";
import { useFormatLedgerNumber } from "@/common/hooks/use-format-ledger-number";
import { isPositiveDecimalNumber } from "@/common/lib/beancount/decimal-number";
import { roundDecimalToScale } from "@/common/lib/format/format-derived-decimal";
import { currencyMinorDigits } from "@/common/lib/format/format-number";
import { PeriodDataDisclosureContext } from "./period-data-disclosures";
import { useRecordedPlaces } from "./recorded-places-context";
import { boundConvertedCommodityAmount } from "../lib/display-amount";

/** Apply the report's Period data display precision to a source quantity. */
export function usePeriodAmount() {
  const conversion = useContext(PeriodDataDisclosureContext)?.conversion;
  const recordedPlaces = useRecordedPlaces();
  return useCallback(
    (value: string | number, unit: string) => {
      const digits =
        conversion && conversion !== "units"
          ? currencyMinorDigits(unit)
          : undefined;
      if (digits !== undefined)
        return roundDecimalToScale(String(value), digits);
      return conversion === unit
        ? boundConvertedCommodityAmount(
            String(value),
            unit,
            conversion,
            recordedPlaces,
          )
        : value;
    },
    [conversion, recordedPlaces],
  );
}

/** Format the period's displayed quantity for a signed chart tooltip. */
export function useSignedPeriodAmountText() {
  const periodAmount = usePeriodAmount();
  const formatNumber = useFormatLedgerNumber();
  return useCallback(
    (value: string | number, unit: string) => {
      const amount = String(periodAmount(value, unit));
      const sign = isPositiveDecimalNumber(amount) ? "+" : "";
      return `${sign}${formatNumber(amount)}`;
    },
    [periodAmount, formatNumber],
  );
}
