import type { ReactNode } from "react";
import { currencyMinorDigits } from "@/common/lib/format/format-number";
import { PRESENTATION_CONVERSIONS } from "../lib/report-conversion";
import {
  RecordedPlacesContext,
  useRecordedUnitPlaces,
} from "./recorded-places-context";

/**
 * Gives a statement page's lists, Period data and exports the places the
 * ledger records each unit with, so a conversion that names a unit is shown
 * at no fewer digits than the ledger records it with (w5/1579).
 */
export function RecordedPlacesProvider({
  ledgerId,
  conversion,
  children,
}: {
  ledgerId: string;
  conversion: string | undefined;
  children: ReactNode;
}) {
  const named =
    !!conversion &&
    !PRESENTATION_CONVERSIONS.has(conversion) &&
    currencyMinorDigits(conversion) === undefined;
  return (
    <RecordedPlacesContext.Provider
      value={useRecordedUnitPlaces(ledgerId, named)}
    >
      {children}
    </RecordedPlacesContext.Provider>
  );
}
