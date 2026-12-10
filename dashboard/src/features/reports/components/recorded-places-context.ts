import { createContext, useContext } from "react";

/** What `RecordedPlacesProvider` gives a statement page's contents. */
export const RecordedPlacesContext = createContext<
  ReadonlyMap<string, number> | undefined
>(undefined);

/** The page's recorded places, or none outside a statement page. */
export function useRecordedPlaces(): ReadonlyMap<string, number> | undefined {
  return useContext(RecordedPlacesContext);
}
