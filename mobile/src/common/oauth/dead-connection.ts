import { everyTick } from "../after-limit";

/** How often the server is asked something else, and how long it has to answer. */
const CHECK_MS = 30_000;

/**
 * Data that was lost on the way is sent again after pauses that grow to two
 * minutes at most (TCP), on either side. So an answer that is still missing
 * after the server could be reached for longer than that does not come.
 */
const REACHABLE_FOR_MS = 150_000;

/**
 * Calls `end` once a request that is under way can no longer be answered, unless
 * the returned function is called first. Nothing says that a connection is dead,
 * and time alone does not: in a long tunnel the answer comes after it. So this
 * asks the server something harmless (`ask`) and waits until it has answered
 * that all along, with the app open, while the request got nothing.
 */
export function onceUnanswerable(
  ask: (signal: AbortSignal) => Promise<unknown>,
  end: () => void,
): () => void {
  let check = { controller: new AbortController(), answered: false };
  let reachableSince = 0;
  const stopTicks = everyTick(CHECK_MS, (now, wasAway) => {
    check.controller.abort();
    if (!check.answered || wasAway) reachableSince = now;
    if (now - reachableSince >= REACHABLE_FOR_MS) {
      stopTicks();
      end();
      return;
    }
    const current = { controller: new AbortController(), answered: false };
    check = current;
    ask(current.controller.signal).then(
      () => (current.answered = true),
      () => undefined,
    );
  });
  return () => {
    stopTicks();
    check.controller.abort();
  };
}
