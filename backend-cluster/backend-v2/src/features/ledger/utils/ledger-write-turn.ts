import { AsyncResource } from "node:async_hooks";
import { LedgerMovedError } from "@/foundation/fava";
import { lock, LOCK_KEYS } from "@/shared/lock";

/** Times a write is made before a commit that keeps losing is its caller's. */
const WRITE_ATTEMPTS = 3;

/**
 * Make one write to a ledger after the other, in the order they arrive
 * (w31-routine/787). REST, GraphQL and MCP share the turn.
 *
 * A write reads the ledger, checks itself against it, and commits. Two at once
 * each passed a check that knew nothing of the other, and of several on one
 * file all but one had to start over, so that a busy ledger refused some of
 * them. In turn, `write` checks itself on the ledger it commits to.
 *
 * It has to read the ledger inside: what it read before may be gone. Authorize
 * before, so that nobody holds up a ledger they may not write to, and take no
 * turn for a preview.
 *
 * A `git push` takes no turn. When one reaches the branch first and leaves the
 * files of this write alone, `write` runs again, its check included.
 *
 * A turn that does not come within the lock's 30 seconds is not waited for: the
 * write goes ahead, and the ledger still refuses a commit on old files.
 */
export async function inLedgerWriteTurn<T>(
  ledgerId: string,
  write: () => Promise<T>,
): Promise<T> {
  let started = false;
  const run = async () => {
    started = true;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await write();
      } catch (error) {
        if (!(error instanceof LedgerMovedError) || attempt >= WRITE_ATTEMPTS)
          throw error;
      }
    }
  };
  try {
    // The lock calls a waiting function from the request that had the turn
    // before. Bound, it keeps the context, and the credential, of its own.
    return await lock.acquire(
      LOCK_KEYS.LEDGER.write(ledgerId),
      AsyncResource.bind(run),
    );
  } catch (error) {
    if (started) throw error;
    return run();
  }
}

/** Whether a write to the ledger would have to wait for its turn. */
export function ledgerWriteTurnTaken(ledgerId: string): boolean {
  return lock.isBusy(LOCK_KEYS.LEDGER.write(ledgerId));
}
