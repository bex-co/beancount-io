/**
 * The places a ledger records each unit with: the most fraction digits any
 * posting's number in that unit was written with. BQL reports a number as
 * recorded (`10.5000` keeps four places), so this is what the person wrote,
 * never what a division or a price produced.
 */

/** BQL: how many fraction digits the posting's number was written with. */
export const postingNumberPlaces =
  "length(splitcomp(coalesce(str(number), '0'), '.', 1))";

/** One row per unit: the unit, and the most places its postings carry. */
export const recordedUnitPlacesStatement = `SELECT currency, max(${postingNumberPlaces}) AS places GROUP BY currency`;

/** The statement's `[currency, places]` rows as a map; a row it cannot read is left out. */
export function recordedPlacesOf(
  rows: readonly unknown[][] | null | undefined,
): ReadonlyMap<string, number> {
  const places = new Map<string, number>();
  for (const [currency, cell] of rows ?? []) {
    const count = Number(cell);
    if (
      typeof currency === "string" &&
      currency !== "" &&
      Number.isInteger(count) &&
      count > 0
    ) {
      places.set(currency, Math.max(places.get(currency) ?? 0, count));
    }
  }
  return places;
}
