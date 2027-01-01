import { CombinedGraphQLErrors } from "@apollo/client/errors";

/**
 * What becomes of a write: it lands and is answered, or its answer is lost; it
 * never arrives; it is still being written, until `finish`; the ledger service
 * gives no answer, and has nothing; or it is refused, before or after the
 * server looked for its `requestId`.
 */
type Outcome =
  | "answered"
  | "answer lost"
  | "never arrives"
  | "still writing"
  | "ledger silent"
  | "refused before the look"
  | "refused";

type Write = { requestId: string; request: unknown };

const refusal = (code: string, extensions: object = {}) =>
  new CombinedGraphQLErrors({
    errors: [{ message: code, extensions: { code, ...extensions } }],
  });
const lost = () => new TypeError("Failed to fetch");

/**
 * A ledger behind a server that takes one request under each `requestId`, as
 * `runIdempotentEntryWrite` in backend-v2 does: the same id with another
 * request is refused, whether the first one was written, is being written, or
 * got no answer from the ledger service.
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
  /** Every write that was sent, in order. */
  const sent: Write[] = [];
  let finish: ((lands: boolean) => void) | undefined;

  const write = async ({ requestId, request }: Write): Promise<void> => {
    sent.push({ requestId, request });
    const outcome = outcomes.shift() ?? "answered";
    const content = JSON.stringify(request);
    if (outcome === "never arrives") throw lost();
    if (outcome === "refused before the look") throw refusal("BAD_USER_INPUT");
    const before = known.get(requestId);
    if (before && before.request !== content)
      throw refusal("VALIDATION_FAILED", { field: "requestId" });
    if (before?.status === "writing")
      throw refusal("CONFLICT", { requestInProgress: true });
    if (before?.status === "done") return;
    const land = () => {
      known.set(requestId, { request: content, status: "done" });
      entries.push(request);
    };
    if (outcome === "refused") throw refusal("UNBALANCED");
    if (outcome === "ledger silent") {
      known.set(requestId, { request: content, status: "unanswered" });
      throw refusal("SERVICE_UNAVAILABLE");
    }
    if (outcome === "still writing") {
      known.set(requestId, { request: content, status: "writing" });
      finish = (lands) => (lands ? land() : known.delete(requestId));
      throw lost();
    }
    land();
    if (outcome === "answer lost") throw lost();
  };
  return {
    write,
    outcomes,
    entries,
    sent,
    finish: (lands: boolean) => finish?.(lands),
    /** As it does 24 hours after a write. */
    forgetIds: () => known.clear(),
  };
}
