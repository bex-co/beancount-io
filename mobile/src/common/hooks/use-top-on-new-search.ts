import { useLayoutEffect, useRef } from "react";

const sameRows = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((row, i) => row === b[i]);

/**
 * Starts a list at its first row when a new search, chip or tab changes what it
 * shows. The list stays mounted, and iOS keeps its offset or cuts it to the new
 * list's end, so the best matches opened above the screen (w23-routine/496).
 *
 * `search` is everything the user narrows the list by, as it is on screen and
 * not once it settles: only a change of it calls `toTop`, so a refresh, another
 * page or a late answer leaves the reader where they are. `rows` names what the
 * list shows, in order, or is null while the answer is on its way: a letter
 * that finds the same rows moves nothing either.
 *
 * Clearing counts as a new search. The whole list is another list, in which an
 * offset among the results means nothing.
 */
export function useTopOnNewSearch(
  search: string,
  rows: readonly string[] | null,
  toTop: () => void,
): void {
  const shown = useRef({ search, rows });
  // A layout effect, so the new rows are never drawn at the old offset.
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { search, rows };
    if (search === before.search) return;
    if (rows && before.rows && sameRows(rows, before.rows)) return;
    toTop();
  });
}
