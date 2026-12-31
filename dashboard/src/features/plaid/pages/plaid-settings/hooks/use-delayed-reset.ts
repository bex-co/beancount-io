import { useEffect } from "react";

/**
 * Calls `reset` once, `delayMs` after `ended` becomes truthy: a bank flow that
 * succeeded or failed goes back to idle, so its button works again. Leaving
 * the page first cancels the call.
 *
 * `reset` must keep its identity between renders; a new one starts the wait
 * over.
 */
export function useDelayedReset(
  ended: unknown,
  delayMs: number,
  reset: () => void,
) {
  useEffect(() => {
    if (!ended) return;
    const timer = setTimeout(reset, delayMs);
    return () => clearTimeout(timer);
  }, [ended, delayMs, reset]);
}
