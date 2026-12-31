const held = new Set<() => boolean>();

/**
 * Registers an open dialog that holds a draft and asks before the page
 * changes, for as long as `isHeld` says so.
 */
export function holdForDialog(isHeld: () => boolean) {
  held.add(isHeld);
  return () => void held.delete(isHeld);
}

/**
 * Whether a dialog in front asks "Discard what you typed?". Its answer counts
 * for the page behind it too, which would ask the same a second time.
 */
export function isDialogAsking() {
  return [...held].some((isHeld) => isHeld());
}
