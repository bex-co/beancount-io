import { type RefObject, useEffect, useRef } from "react";

/**
 * Gives focus back to a button that was locked while its request or its Plaid
 * window ran, unless the reader has moved it (w31-routine/736).
 *
 * `usePendingAction` also holds the focus meanwhile, which does not suit these:
 * Plaid's window gives focus to what had it before, once when it closes and
 * again when it is taken down later. Nor does this one scroll, since the reader
 * may have read on during a long request.
 */
export function useReturnedFocus(
  button: RefObject<HTMLButtonElement | null>,
  running: boolean,
  /** When the button stays locked for longer than that. */
  locked = running,
) {
  const ran = useRef(false);
  // Not a layout effect: Plaid's window is taken down before this one runs.
  useEffect(() => {
    if (running) ran.current = true;
    if (locked || !ran.current) return;
    ran.current = false;
    if (document.activeElement?.contains(button.current))
      button.current?.focus({ preventScroll: true });
  }, [button, running, locked]);
}
