import {
  ApolloLink,
  fromError,
  Observable,
  type FetchResult,
} from "@apollo/client";
import { isQueryOperation } from "@apollo/client/utilities";
import { everyTick, TICK_MS } from "../after-limit";

/**
 * How long a read waits for its answer to begin, and then for the rest of it.
 * React Native sets no limit, and Apollo joins an equal read to one that is
 * still open: on a connection that went dead, a page kept its spinner and every
 * later pull waited for the same dead request (w23-routine/559).
 *
 * At the hosted server no answer begins later: Cloudflare gives up on one after
 * 120 seconds. It is also above the gateway's 90 seconds for a call to the
 * ledger service, above `RELOAD_TIMEOUT_MS`, whose end says more to the user,
 * and far above the 5 seconds the slowest read of a 37,000-entry ledger takes.
 */
export const READ_LIMIT_MS = 120_000;

class ReadLimitError extends Error {}

/** The failure of a read that reached the limit; undefined for any other. */
export function readLimitError(error: unknown): Error | undefined {
  const cause = (error as { networkError?: unknown } | null)?.networkError;
  return cause instanceof ReadLimitError ? cause : undefined;
}

/**
 * Ends a read that got no answer in time, as a lost connection does: the page
 * shows what it shows offline, and the next read is a new request.
 *
 * `HttpLink` puts the response into the operation's context once its headers
 * are here, which starts the time afresh, so a large file on a slow connection
 * has all of it for its text. `fetch` does not say how far that text has come.
 *
 * A read with `failedAs` in its context fails as an equal one just did, and
 * sends nothing.
 */
export const readLimitLink = new ApolloLink((operation, forward) => {
  if (!isQueryOperation(operation.query)) return forward(operation);
  const { failedAs, response: before } = operation.getContext();
  if (failedAs) return fromError(failedAs);
  return new Observable<FetchResult>((observer) => {
    let begun = false;
    let since = Date.now();
    const request = forward(operation).subscribe(observer);
    const stop = everyTick(TICK_MS, (now, wasAway) => {
      // Compared with `before`: a read sent again with a new token still has
      // the refusal of the first one here.
      if (!begun && operation.getContext().response !== before) {
        begun = true;
        since = now;
      }
      // As in `afterLimit`: time away counts, but the first look after it ends
      // nothing, since the answer may be just coming in.
      if (wasAway || now - since < READ_LIMIT_MS) return;
      observer.error(new ReadLimitError("The server did not answer in time"));
    });
    // Runs however this ends, the limit included.
    return () => {
      stop();
      request.unsubscribe();
    };
  });
});
