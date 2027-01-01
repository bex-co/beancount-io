import type { LedgerRef } from "@/features/ledger/operations/owned-ledgers";
import { CACHE_KEYS, TTL, type CacheHelper } from "@/shared/cache";

/** From the latest attempt: its user may come back to it days later. */
const KEPT_MS = 30 * TTL.HOUR_24;

export type AccountPurgeStore = Pick<
  CacheHelper,
  "getStrict" | "setStrict" | "delStrict"
>;

/**
 * Record the ledgers that an account's deletion is about to purge, until it is
 * finished. Once they are purged nothing else says which they were, and a
 * deletion that stops after that is repeated by its user.
 *
 * A record says that a purge was asked for, never that it happened: a refused
 * one leaves the ledgers there, and their owner may give one away since.
 *
 * @returns `ledgers` and those that earlier attempts recorded
 */
export async function recordAccountPurge(
  store: AccountPurgeStore,
  userId: string,
  ledgers: readonly LedgerRef[],
): Promise<LedgerRef[]> {
  const key = CACHE_KEYS.auth.accountPurgeByUser(userId);
  const earlier = (await store.getStrict<LedgerRef[]>(key)) ?? [];
  const byId = new Map(
    [...earlier, ...ledgers].map(({ ledgerRepoId, ledgerId }) => [
      ledgerRepoId,
      { ledgerRepoId, ledgerId },
    ]),
  );
  const recorded = [...byId.values()];
  if (recorded.length > 0) await store.setStrict(key, recorded, KEPT_MS);
  return recorded;
}

/** The deletion is finished. */
export async function forgetAccountPurge(
  store: AccountPurgeStore,
  userId: string,
): Promise<void> {
  await store.delStrict(CACHE_KEYS.auth.accountPurgeByUser(userId));
}
