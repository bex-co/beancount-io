/** Waits one macrotask, so the callbacks of every settled promise have run. */
export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * How a route loader has settled by now: `"resolved"`, the name of the error
 * it rejected with, or `"pending"`. A loader that should already have stopped
 * then fails its test at once instead of timing out.
 */
export function outcomeNow(loading: Promise<unknown>): Promise<string> {
  return Promise.race([
    loading.then(
      () => "resolved",
      (error: Error) => error.name,
    ),
    flush().then(() => "pending"),
  ]);
}
