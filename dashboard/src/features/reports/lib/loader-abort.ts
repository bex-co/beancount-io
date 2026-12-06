/**
 * Report loaders stop reading once the reader has left the page (w3-routine/680).
 *
 * The router aborts a loader's `abortController` when navigation moves on.
 * From then on a report loader starts no further read and settles at once
 * with an `AbortError`, which the router takes as a cancelled load, never as
 * a route error. Nothing then waits on the reads the loader left behind.
 *
 * A read already in flight is left to finish rather than cancelled. Apollo
 * runs one request for every caller asking the same query with the same
 * variables, so cancelling the loader's copy would fail any caller that
 * joined it: the next loader run reading the same cash membership after a
 * quick filter change, say. The API also finishes a read the browser stopped
 * waiting for, so cancelling would only throw away a result that is cached
 * for the reader's return. (Overview's public README read is the exception:
 * it must not write the cache late, so it cancels its own uncached request.)
 */

function leftPage(): DOMException {
  return new DOMException("The reader left the page", "AbortError");
}

/** Throws the cancelled-load error if the reader has already left. */
export function assertStillOnPage(signal: AbortSignal): void {
  if (signal.aborted) throw leftPage();
}

/**
 * Starts `read` only while the reader is still on the page, and stops waiting
 * for it the moment they leave.
 */
export async function whileOnPage<T>(
  signal: AbortSignal,
  read: () => Promise<T>,
): Promise<T> {
  assertStillOnPage(signal);
  let onAbort!: () => void;
  const left = new Promise<never>((_, reject) => {
    onAbort = () => reject(leftPage());
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([read(), left]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
