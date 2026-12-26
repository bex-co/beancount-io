import {
  ApolloLink,
  Observable,
  type FetchResult,
  type GraphQLRequest,
} from "@apollo/client";
import { afterLimit, TICK_MS } from "../after-limit";
import { TOKEN_LIMIT_MS } from "../oauth/token-manager";
import { isLedgerWrite, MAY_LAND_FOR_MS } from "./unconfirmed-writes";

/**
 * How long a write waits for its answer. React Native sets no limit, so on a
 * connection that went dead after the request left, the form was held for good
 * (w23-routine/552). A little above the gateway's own limit: its answer, which
 * says more, comes first.
 */
const WRITE_LIMIT_MS = MAY_LAND_FOR_MS + 10_000;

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
