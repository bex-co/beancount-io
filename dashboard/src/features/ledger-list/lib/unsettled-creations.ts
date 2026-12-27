import { makeVar } from "@apollo/client";
import {
  newRequestId,
  sendEntryWrite,
  settlesEarlierTry,
} from "@/common/lib/entry-write/entry-write";
import { EntryWriteMaybeSavedError } from "@/common/lib/entry-write/entry-write-maybe-saved-error";
import { mayHaveBeenWritten } from "@/common/lib/errors/error-message";
import { LedgerCreateUnconfirmedError } from "@/common/lib/errors/ledger-create-unconfirmed-error";

/**
 * The `requestId` of each creation whose end is not known, by what it sent
 * (w23-routine/568). When the answer to a create was lost, a second Create was
 * refused because of the ledger that the first one had made: its name was
 * taken, or it was the last one the plan allows. Sent again under its id, the
 * same creation is answered with that ledger; with any field changed it asks
 * for another.
 *
 * Kept for the document and not for one form: a dialog that was closed and
 * opened again, or another of the four places that create a ledger, sends the
 * same attempt. Signing out loads a new document, and the server keeps the ids
 * of each account apart.
 */
export const unsettledCreations = makeVar<ReadonlyMap<string, string>>(
  new Map(),
);

export const creationKey = (creation: object) => JSON.stringify(creation);

function keep(key: string, requestId?: string) {
  const next = new Map(unsettledCreations());
  if (requestId === undefined) next.delete(key);
  else next.set(key, requestId);
  unsettledCreations(next);
}

/**
 * When the lists are read again after a creation without an answer. It can
 * still land: the gateway itself waits 90 seconds for the ledger service.
 */
const READ_AGAIN_AFTER_MS = [0, 2_000, 5_000, 10_000, 30_000, 95_000];
let reads: ReturnType<typeof setTimeout>[] = [];

function readUntilSettled(readLists: () => void) {
  reads.forEach(clearTimeout);
  reads = READ_AGAIN_AFTER_MS.map((ms) =>
    setTimeout(() => {
      if (unsettledCreations().size > 0) readLists();
    }, ms),
  );
}

/**
 * Send one creation under an id kept until it is settled, waiting for an
 * earlier attempt that is still in progress. One that ends without an answer
 * throws `LedgerCreateUnconfirmedError`, and `readLists` then looks for its
 * ledger. A failure that can come before the server looks for the earlier
 * attempt, a rate limit for one, settles nothing.
 */
export async function createUnderId<T>(
  creation: object,
  send: (requestId: string) => Promise<T>,
  readLists: () => void,
): Promise<T> {
  const key = creationKey(creation);
  const requestId = unsettledCreations().get(key) ?? newRequestId();
  keep(key, requestId);
  try {
    const result = await sendEntryWrite(() => send(requestId));
    keep(key);
    return result;
  } catch (error) {
    if (settlesEarlierTry(error)) keep(key);
    if (
      !(error instanceof EntryWriteMaybeSavedError || mayHaveBeenWritten(error))
    ) {
      throw error;
    }
    readUntilSettled(readLists);
    throw new LedgerCreateUnconfirmedError(error);
  }
}
