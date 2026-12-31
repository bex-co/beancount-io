/**
 * Runs `work` once the page has nothing more urgent to do, which is after it
 * has hydrated. Returns what cancels that.
 */
export function whenIdle(work: () => void) {
  if (typeof requestIdleCallback !== "function") {
    const timer = window.setTimeout(work, 1000);
    return () => window.clearTimeout(timer);
  }
  const handle = requestIdleCallback(work, { timeout: 5000 });
  return () => cancelIdleCallback(handle);
}
