import { useEffect, useRef } from "react";

/**
 * A page's reads, which change on screen together: while `reading`, what they
 * held when they had last all answered; then each one's new answer, or its
 * last one where the new one failed. A first load has nothing to hold, so it
 * shows what it has.
 *
 * A merchant's header and rows are asked for by its spellings, which are a
 * read of their own. Shown as each answer landed, a pull after an entry was
 * recased elsewhere first counted that entry as gone, then went back to the
 * skeleton while the new spellings were read (w23-routine/518).
 */
export function useHeldReads<T extends object>(live: T, reading: boolean): T {
  const heldRef = useRef<T | null>(null);
  const held = heldRef.current;
  const shown =
    reading && held
      ? held
      : ({
          ...held,
          ...Object.fromEntries(
            Object.entries(live).filter(([, answer]) => answer !== undefined),
          ),
        } as T);

  useEffect(() => {
    if (!reading) heldRef.current = shown;
  });

  return shown;
}
