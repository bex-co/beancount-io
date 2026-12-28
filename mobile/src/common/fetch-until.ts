import { afterLimit } from "./after-limit";

/** How long a request goes on, counted from its start. */
const LEFT_RUNNING_MS = 60_000;

/** For each server, what ends the request that goes on without its caller. */
const leftRunning = new Map<string, () => void>();

/**
 * `fetch` for a caller that waits only until `limit` is aborted. The request
 * then fails for it, but goes on by itself, and its answer is dropped.
 *
 * Over HTTP/2 all requests to a server share one connection. When that goes
 * dead without a word, iOS drops it once a request has waited for up to 39
 * seconds. With every request aborted before that, it can take minutes, and
 * each new try fails on the same connection (w23-routine/561).
 *
 * One request for each server is enough. It ends when the next one starts,
 * because iOS may let the two share a connection that is still being opened:
 * if that has stalled, the new try has to open its own.
 *
 * The `signal` of a request itself aborts it at once, as with `fetch`.
 */
export function fetchUntil(
  limit: AbortSignal,
  fetcher: typeof fetch = fetch,
): typeof fetch {
  return (input, init) => {
    const { origin } = new URL(String(input));
    leftRunning.get(origin)?.();

    const controller = new AbortController();
    const abort = () => controller.abort();
    if (limit.aborted || init?.signal?.aborted) abort();
    init?.signal?.addEventListener("abort", abort);

    const startedAt = Date.now();
    let unanswered = true;
    const request = fetcher(input, {
      ...init,
      signal: controller.signal,
    }).finally(() => (unanswered = false));

    return new Promise((resolve, reject) => {
      request.then(resolve, reject);
      limit.addEventListener("abort", () => {
        reject(new Error("The server did not answer in time"));
        if (!unanswered || leftRunning.has(origin)) {
          abort();
          return;
        }
        const stop = afterLimit(LEFT_RUNNING_MS, abort, startedAt);
        const end = () => {
          stop();
          abort();
          if (leftRunning.get(origin) === end) leftRunning.delete(origin);
        };
        leftRunning.set(origin, end);
        request.then(end, end);
      });
    });
  };
}
