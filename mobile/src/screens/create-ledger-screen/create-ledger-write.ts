import { useRef } from "react";
import { EntryWriteMaybeSavedError } from "../../common/entry-write";
import { createRetrySafeWrite } from "../../common/retry-safe-write";
import { isCreateLedgerUnsettled } from "./ledger-name";

/**
 * Creates ledgers, each as a `createRetrySafeWrite` (w23-routine/566). When the
 * answer to a create was lost, a second Create said that the name already
 * exists, about the ledger that the first one had made. Sent again as it was,
 * it now answers with that ledger; with any field changed it asks for another.
 *
 * A create can go out more than once for one tap: again while the first attempt
 * is still running, and without its id for an older server. Neither happens once
 * the user has left the form. A sign-out takes the form away, and the next
 * request would carry the next account's session, or go to another server.
 */
export function createLedgerWrite(
  isHere: () => boolean,
  wait?: Parameters<typeof createRetrySafeWrite>[1],
) {
  const write = createRetrySafeWrite(isCreateLedgerUnsettled, wait);
  return <T>(
    ledger: object,
    send: (requestId?: string) => Promise<T>,
  ): Promise<T> => {
    let sent = false;
    return write(ledger, async (requestId) => {
      if (sent && !isHere()) throw new EntryWriteMaybeSavedError();
      sent = true;
      return send(requestId);
    });
  };
}

/** {@link createLedgerWrite} for as long as the screen is mounted. */
export function useCreateLedgerWrite(isHere: () => boolean) {
  return useRef(createLedgerWrite(isHere)).current;
}
