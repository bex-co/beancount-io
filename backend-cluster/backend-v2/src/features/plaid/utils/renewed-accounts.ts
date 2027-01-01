import { type PlaidAccount } from "../data/plaid-account-model/types";
import { type PlaidAccountInfo } from "../types";

/** A stored account, and what Plaid says of it under another `account_id`. */
export interface RenewedAccount {
  stored: PlaidAccount;
  remote: PlaidAccountInfo;
}

/**
 * The stored accounts of a bank that Plaid now gives another `account_id`, as it
 * does after long errors and when it cannot reconcile an account (w31-routine/777).
 * Plaid does not name the earlier id, so an account is matched by what Plaid
 * documents as telling accounts apart, and only when one stored account and one
 * shared account fit each other and no third one fits either.
 *
 * In doubt the two stay apart: an account that has to be mapped again is better than
 * one whose transactions end up in the books of another.
 *
 * @see https://plaid.com/docs/errors/invalid-input/#invalid_account_id
 */
export function findRenewedAccounts(
  remoteAccounts: PlaidAccountInfo[],
  localAccounts: PlaidAccount[],
): RenewedAccount[] {
  const remoteIds = new Set(remoteAccounts.map((a) => a.accountId));
  const localIds = new Set(localAccounts.map((a) => a.accountId));
  return remoteAccounts.flatMap((remote) => {
    if (localIds.has(remote.accountId)) return [];
    const [stored, ...others] = localAccounts.filter((a) => fits(a, remote));
    return stored &&
      others.length === 0 &&
      !remoteIds.has(stored.accountId) &&
      remoteAccounts.filter((a) => fits(stored, a)).length === 1
      ? [{ stored, remote }]
      : [];
  });
}

/**
 * Plaid's `persistent_account_id` decides where both have one; only accounts at
 * Chase, PNC and US Bank do. Otherwise it is the name with the mask, by which Plaid
 * compares the accounts of one institution. The mask "may be non-unique between an
 * Item's accounts", so the type and the subtype have to agree as well.
 *
 * @see https://plaid.com/docs/api/accounts/
 * @see https://plaid.com/docs/link/duplicate-items/
 */
function fits(stored: PlaidAccount, remote: PlaidAccountInfo): boolean {
  if (stored.persistentAccountId && remote.persistentAccountId)
    return stored.persistentAccountId === remote.persistentAccountId;
  return (
    // Plaid: it "may be null", and then tells nothing apart.
    !!remote.mask &&
    (stored.mask ?? null) === remote.mask &&
    stored.accountName === remote.name &&
    stored.accountType === remote.type &&
    (stored.accountSubtype ?? null) === remote.subtype
  );
}
