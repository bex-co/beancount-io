/** How often a limit looks at the clock, and what it leaves a late answer. */
export const TICK_MS = 5_000;

/** A tick this late means that the app was suspended. */
const LATE_MS = 2_000;

/**
 * Calls `look` every `ms` until the returned function is called. iOS stops the
 * timers of a suspended app and runs them all the moment it is back, so each
 * call says whether the app was away since the last one.
 */
export function everyTick(
  ms: number,
  look: (now: number, wasAway: boolean) => void,
): () => void {
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    const wasAway = now - last > ms + LATE_MS;
    last = now;
    look(now, wasAway);
  }, ms);
  return () => clearInterval(timer);
}

/**
 * Calls `end` once `ms` have passed since `start`, unless the returned function
 * is called first. Time away counts, since the server does not wait for the
 * phone. But an answer may be just coming in as the app is back, so that look
 * at the clock ends nothing, and the next one does.
 */
export function afterLimit(
  ms: number,
  end: () => void,
  start = Date.now(),
): () => void {
  const stop = everyTick(TICK_MS, (now, wasAway) => {
    if (wasAway || now - start < ms) return;
    stop();
    end();
  });
  return stop;
}
