import { createContext, useContext, useMemo } from "react";
import { useQuery } from "@apollo/client/react";
import { useOptionalRead } from "@/common/hooks/use-read-failure";
import { QueryShellDocument } from "@/graphql/definitions";
import {
  recordedPlacesOf,
  recordedUnitPlacesStatement,
} from "@/common/lib/beancount/recorded-places";

/** What `RecordedPlacesProvider` gives a statement page's contents. */
export const RecordedPlacesContext = createContext<
  ReadonlyMap<string, number> | undefined
>(undefined);

/** The page's recorded places, or none outside a statement page. */
export function useRecordedPlaces(): ReadonlyMap<string, number> | undefined {
  return useContext(RecordedPlacesContext);
}

/**
 * The places the ledger records each unit with, read once per ledger for
 * reports showing converted non-ISO amounts. Empty during the initial read
 * or after it fails, so reports can show their own figures while it settles.
 */
export function useRecordedUnitPlaces(
  ledgerId: string,
  enabled: boolean,
): ReadonlyMap<string, number> {
  const { data } = useOptionalRead(
    useQuery(QueryShellDocument, {
      variables: { ledgerId, query: recordedUnitPlacesStatement },
      fetchPolicy: "cache-first",
      skip: !enabled || !ledgerId,
    }),
  );
  const rows = enabled ? data?.queryShell?.table?.rows : undefined;
  return useMemo(() => recordedPlacesOf(rows), [rows]);
}
