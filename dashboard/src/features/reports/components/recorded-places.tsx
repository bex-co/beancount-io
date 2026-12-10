import { useMemo, type ReactNode } from "react";
import { useQuery } from "@apollo/client/react";
import { QueryShellDocument } from "@/graphql/definitions";
import {
  recordedPlacesOf,
  recordedUnitPlacesStatement,
} from "@/common/lib/beancount/recorded-places";
import { currencyMinorDigits } from "@/common/lib/format/format-number";
import { PRESENTATION_CONVERSIONS } from "../lib/report-conversion";
import { RecordedPlacesContext } from "./recorded-places-context";

/**
 * The places the ledger records each unit with, read once per ledger while
 * a statement is converted to a unit that is not an ISO currency: only that
 * conversion is bounded, and never below the unit's own recorded digits
 * (w5/1579). Empty while the read is pending or after it fails, so the
 * statement keeps the quotient bound and never waits on this read.
 */
function useRecordedUnitPlaces(
  ledgerId: string,
  conversion: string | undefined,
): ReadonlyMap<string, number> {
  const named =
    !!conversion &&
    !PRESENTATION_CONVERSIONS.has(conversion) &&
    currencyMinorDigits(conversion) === undefined;
  const { data } = useQuery(QueryShellDocument, {
    variables: { ledgerId, query: recordedUnitPlacesStatement },
    fetchPolicy: "cache-first",
    skip: !named || !ledgerId,
  });
  const rows = named ? data?.queryShell?.table?.rows : undefined;
  return useMemo(() => recordedPlacesOf(rows), [rows]);
}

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
  return (
    <RecordedPlacesContext.Provider
      value={useRecordedUnitPlaces(ledgerId, conversion)}
    >
      {children}
    </RecordedPlacesContext.Provider>
  );
}
