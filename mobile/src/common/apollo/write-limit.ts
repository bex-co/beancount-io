import {
  ApolloLink,
  Observable,
  type FetchResult,
  type GraphQLRequest,
} from "@apollo/client";
import { OAuthRefreshError } from "../oauth/token-manager";
import { isLedgerWrite, MAY_LAND_FOR_MS } from "./unconfirmed-writes";

/**
 * How long a write waits for its answer. React Native sets no limit, so on a
 * connection that went dead after the request left, the form was held for good
 * (w23-routine/552). A little above the gateway's own limit: its answer, which
 * says more, comes first.
 */
const WRITE_LIMIT_MS = MAY_LAND_FOR_MS + 10_000;

/** How long a write waits for a token refresh, before it is sent (again). */
const TOKEN_LIMIT_MS = 30_000;

/** How often a limit looks at the clock, and what it leaves a late answer. */
const TICK_MS = 5_000;

/** A tick this late means that the app was suspended. */
const LATE_MS = 2_000;

/**
 * The longest a write takes, however it ends: a token, another when the server
 * refuses that one (which it does at once), then the answer.
 */
export const LONGEST_WRITE_MS =
  2 * TOKEN_LIMIT_MS + WRITE_LIMIT_MS + 3 * TICK_MS;

/**
 * The other mutations whose form holds Back until they settle: Create Ledger
 * and Profile. The rest hold nothing and keep what they have. An account
 * deletion or a store purchase must not be called failed while it still runs,
 * and an upload or a receipt may take long.
 */
const HOLDS_ITS_FORM = /^(CreateLedger|UpdateProfile|UpdateUsername)/;

const isLimited = (request: GraphQLRequest): boolean =>
  isLedgerWrite(request) || HOLDS_ITS_FORM.test(request.operationName ?? "");

/**
 * Calls `end` once `ms` have passed, unless the returned function is called
 * first. Time away counts, since the server does not wait for the phone. But
 * iOS stops the timers of a suspended app and runs them all the moment it is
 * back, when the answer may be just coming in. So a tick that is late ends
 * nothing, and the next one does.
 */
function afterLimit(ms: number, end: () => void): () => void {
  const start = Date.now();
  let last = start;
  const timer = setInterval(() => {
    const now = Date.now();
    const wasAway = now - last > TICK_MS + LATE_MS;
    last = now;
    if (wasAway || now - start < ms) return;
    clearInterval(timer);
    end();
  }, TICK_MS);
  return () => clearInterval(timer);
}

/**
 * Ends a write that got no answer in time, as a lost connection does: the app
 * says that it was not confirmed, and the form is free. The request is dropped
 * with it, so an answer that still comes changes nothing.
 */
export const writeLimitLink = new ApolloLink((operation, forward) => {
  if (!isLimited(operation)) return forward(operation);
  return new Observable<FetchResult>((observer) => {
    const request = forward(operation).subscribe(observer);
    const stop = afterLimit(WRITE_LIMIT_MS, () =>
      observer.error(new Error("The server did not answer in time")),
    );
    // Runs however this ends, the limit included.
    return () => {
      stop();
      request.unsubscribe();
    };
  });
});

/**
 * The token for a request. A write stops waiting for a refresh that gets no
 * answer, and ends as a failed refresh does: it is not sent, then or later, so
 * nothing was saved. The refresh goes on for the other requests that wait on it.
 */
export function tokenInTime<T>(
  request: GraphQLRequest,
  token: Promise<T>,
): Promise<T> {
  if (!isLimited(request)) return token;
  return new Promise<T>((resolve, reject) => {
    const stop = afterLimit(TOKEN_LIMIT_MS, () =>
      reject(new OAuthRefreshError(false)),
    );
    token.then(resolve, reject).finally(stop);
  });
}
