import { lastLedgerReadBackAt } from "../../common/apollo/invalidate-ledger";

/**
 * When returning to an open tab refreshes what is on screen. Tabs stay mounted
 * and fetch once per mount, so after a change made elsewhere Home and
 * Transactions kept the old data while a tab visited for the first time showed
 * the new (w21/837). A return to a visited tab refreshes at most once per
 * `minIntervalMs` across all tabs, so tapping around sends one refetch.
 *
 * `lastRefreshElsewhere` reports a refresh that happened without a return, on
 * the same clock; it counts too. The app's own writes read the whole ledger
 * back, and the form that wrote pops back onto the tab at that moment: the
 * tab-focus refresh then sent every read a second time (w23-routine/400).
 *
 * Free of React Native and `@/` imports so the unit runner can drive it.
 */
export function createTabFocusGate(
  now: () => number = Date.now,
  minIntervalMs = 30_000,
  lastRefreshElsewhere: () => number = () => Number.NEGATIVE_INFINITY,
): () => boolean {
  let last = Number.NEGATIVE_INFINITY;
  return () => {
    const at = now();
    if (at - Math.max(last, lastRefreshElsewhere()) < minIntervalMs) {
      return false;
    }
    last = at;
    return true;
  };
}

/** The gate every tab shares; a write's read-back of the ledger counts. */
export const tabFocusRefreshDue = createTabFocusGate(
  Date.now,
  30_000,
  lastLedgerReadBackAt,
);
