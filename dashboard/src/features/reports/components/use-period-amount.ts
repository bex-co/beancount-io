import { useCallback, useContext } from "react";
import { roundDecimalToScale } from "@/common/lib/format/format-derived-decimal";
import { currencyMinorDigits } from "@/common/lib/format/format-number";
import { PeriodDataDisclosureContext } from "./period-data-disclosures";

/** Apply the report's Period data display precision to a source quantity. */
export function usePeriodAmount() {
  const conversion = useContext(PeriodDataDisclosureContext)?.conversion;
  return useCallback(
    (value: string | number, unit: string) => {
      const digits =
        conversion && conversion !== "units"
          ? currencyMinorDigits(unit)
          : undefined;
      return digits === undefined
        ? value
        : roundDecimalToScale(String(value), digits);
    },
    [conversion],
  );
}
