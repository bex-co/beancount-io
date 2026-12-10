import { graphQLErrorCodes } from "../../../common/graphql-error-codes";

/**
 * Whether the entry context answered that this entry no longer exists — it
 * was changed (a new content hash) or removed by an agent, the CLI or the web
 * since the list was loaded. The screen then stops presenting the cached copy
 * as current and offers no link to it (w21/013). A network or server failure
 * is not "gone": it stays a retryable error.
 */
export function isEntryGone(contextError: unknown): boolean {
  return graphQLErrorCodes(contextError).includes("NOT_FOUND");
}

/**
 * Whether the ledger was written since the last check, read from
 * `ledgerRevisionVar`, which every invalidation bumps. A detail screen lower in
 * the stack kept showing an entry deleted or rewritten above it, because its
 * entry context is never evicted (w21/094); it rechecks only when this says
 * so, so an unchanged ledger costs no request.
 */
export function createRevisionCheck(read: () => number): () => boolean {
  let seen = read();
  return () => {
    const now = read();
    if (now === seen) return false;
    seen = now;
    return true;
  };
}

/**
 * Whether the removed state ("changed or removed") replaces the entry now.
 * Swapping it in drops the header's Edit and ⋯, and dropping them while a pop
 * laid out the header of the screen it revealed closed the app
 * (w23-routine/340). So the first swap waits while a push or pop is still
 * bringing the screen on. Once shown it stays through later transitions, and a
 * screen with no entry body has no header actions to drop.
 */
export function showRemovedState(
  removed: boolean,
  screen: { shown: boolean; appearing: boolean; hasBody: boolean },
): boolean {
  return removed && (screen.shown || !screen.appearing || !screen.hasBody);
}
