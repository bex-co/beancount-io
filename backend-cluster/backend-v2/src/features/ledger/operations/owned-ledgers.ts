import { type FavaApiClient, unwrapFavaResponse } from "@/foundation/fava";
import { readGiteaPages } from "@/shared/gitea-pages";

type OwnedLedgersRead = {
  stopAt?: number;
  makeError?: (cause?: unknown) => Error;
};

/**
 * The ledgers `username` owns, from the owner's own list, every page, so
 * collaborated and organization ledgers are never included and a difference
 * in letter case cannot hide one. With `stopAt`, it stops reading once it has
 * that many.
 */
function readOwnedLedgers(
  favaApiClient: FavaApiClient,
  username: string,
  { stopAt = Infinity, makeError }: OwnedLedgersRead = {},
) {
  return readGiteaPages(
    (query) =>
      unwrapFavaResponse(
        favaApiClient.ledgers.listUserLedgers(username, query),
        "list ledgers",
        makeError,
      ),
    { enough: (read) => read.length >= stopAt },
  );
}

/** How many ledgers `username` owns (see `readOwnedLedgers`). */
export async function countOwnedLedgers(
  favaApiClient: FavaApiClient,
  username: string,
  options: OwnedLedgersRead = {},
): Promise<number> {
  const owned = await readOwnedLedgers(favaApiClient, username, options);
  return owned.length;
}

/** One ledger, by its repository ID and its `owner/name`. */
export interface LedgerRef {
  ledgerRepoId: number;
  ledgerId: string;
}

/** Every ledger `username` owns, by repository ID and by `owner/name` (see `readOwnedLedgers`). */
export async function ownedLedgerRefs(
  favaApiClient: FavaApiClient,
  username: string,
): Promise<LedgerRef[]> {
  const owned = await readOwnedLedgers(favaApiClient, username);
  return owned.map((ledger) => ({
    ledgerRepoId: ledger.id,
    ledgerId: ledger.full_name,
  }));
}
