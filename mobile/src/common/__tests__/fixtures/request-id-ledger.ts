import { ApolloError } from "@apollo/client";
import { GraphQLError } from "graphql";

/**
 * What becomes of a write: it lands and is answered, or its answer is lost; it
 * never arrives, or never leaves, as its token cannot be renewed offline; it is
 * still being written, until `finish`; the ledger service gives no answer, and
 * has nothing; or it is refused, before or after the server looked for its
 * `requestId`.
 */
export type Outcome =
  | "answered"
  | "answer lost"
  | "never arrives"
  | "never leaves"
  | "still writing"
  | "ledger silent"
  | "refused before the look"
  | "refused";

const refusal = (code: string, extensions: object = {}) =>
  new ApolloError({
    graphQLErrors: [
      new GraphQLError(code, { extensions: { code, ...extensions } }),
    ],
  });
const broken = (message: string) =>
  new ApolloError({ networkError: new Error(message) });

/**
 * A ledger behind a server that takes one request under each `requestId`, as
 * `runIdempotentEntryWrite` in backend-v2 does: the same id with another
 * request is refused, whether the first one was written, is being written, or
 * got no answer from the ledger service.
 * The dashboard's tests have the same stand-in.
 */
export function requestIdLedger() {
  const known = new Map<
    string,
    { request: string; status: "done" | "writing" | "unanswered" }
  >();
  /** What the coming writes meet; every later one is answered. */
  const outcomes: Outcome[] = [];
  /** What the ledger holds. */
  const entries: unknown[] = [];
  /** The id of every write that left, in order. */
  const ids: string[] = [];
  let finish: ((lands: boolean) => void) | undefined;

  const write = async ({
    requestId,
    ...request
  }: {
    requestId: string;
  }): Promise<void> => {
    const outcome = outcomes.shift() ?? "answered";
    if (outcome === "never leaves") throw broken("OAuth refresh failed");
    ids.push(requestId);
    const content = JSON.stringify(request);
    if (outcome === "never arrives") throw broken("Network request failed");
    if (outcome === "refused before the look") throw refusal("RATE_LIMITED");
    const before = known.get(requestId);
    if (before && before.request !== content)
      throw refusal("VALIDATION_FAILED", { field: "requestId" });
    if (before?.status === "done") return;
    if (before?.status === "writing")
      throw refusal("CONFLICT", { requestInProgress: true });
    if (outcome === "refused") throw refusal("UNBALANCED");
    if (outcome === "ledger silent") {
      known.set(requestId, { request: content, status: "unanswered" });
      throw refusal("SERVICE_UNAVAILABLE");
    }
    const land = () => {
      known.set(requestId, { request: content, status: "done" });
      entries.push(JSON.parse(content));
    };
    if (outcome === "still writing") {
      known.set(requestId, { request: content, status: "writing" });
      finish = (lands) => (lands ? land() : known.delete(requestId));
      throw broken("Network request failed");
    }
    land();
    if (outcome === "answer lost") throw broken("Network request failed");
  };
  return {
    write,
    outcomes,
    entries,
    ids,
    finish: (lands: boolean) => finish?.(lands),
    /** As it does 24 hours after a write. */
    forgetIds: () => known.clear(),
  };
}
