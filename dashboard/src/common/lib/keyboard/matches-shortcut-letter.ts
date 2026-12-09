import { isCompositionKey } from "./is-composition-key";

export function matchesShortcutLetter(
  event: KeyboardEvent,
  letter: string,
): boolean {
  if (isCompositionKey(event)) return false;
  if (event.key.toLowerCase() === letter) return true;

  // Latin layouts use the letter they produce. Fall back to the physical
  // key for letters from other scripts, leaving dead keys and AltGr alone.
  return (
    !event.altKey &&
    event.code === `Key${letter.toUpperCase()}` &&
    /^\p{L}\p{M}*$/u.test(event.key) &&
    !/^\p{Script=Latin}/u.test(event.key)
  );
}
