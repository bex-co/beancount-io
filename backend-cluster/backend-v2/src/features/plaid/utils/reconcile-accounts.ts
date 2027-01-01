import { type DbExecutor } from "@/drizzle/drizzle";
import { type IModels } from "@/foundation/models";
import { BadUserInputError } from "@/shared/errors";
import { logger } from "@/shared/logger";
import { type IPlaidClient } from "../service/plaid-client";
import { type PlaidAccount } from "../data/plaid-account-model/types";
import { type PlaidAccountInfo } from "../types";
import { findRenewedAccounts, type RenewedAccount } from "./renewed-accounts";

const reconcileLogger = logger.child({ module: "plaid-reconcile-accounts" });

export interface ReconcileAccountsDeps {
  plaidClient: Pick<IPlaidClient, "getAccounts">;
  models: Pick<IModels, "plaidAccount">;
  db: DbExecutor;
}

export interface ReconcileAccountsParams {
  itemId: string;
  accessToken: string;
  /**
   * Whether accounts Plaid no longer shares may be deleted.
   *
   * Deleting cascades to the account's `plaid_transactions` rows and is
   * irreversible, so only pass `true` from a path that runs immediately after
   * the user confirmed their selection in Plaid's own Account Select pane. There
   * the user has ended our access to an account, and Plaid recommends to remove
   * its data: https://plaid.com/docs/link/update-mode/ (w31-routine/776).
   * Unattended callers (transaction sync, webhooks, cron) must pass `false`:
   * adding is always safe to retry, removing is not.
   */
  allowDeletes: boolean;
  /**
   * Compute the diff and return it without writing anything.
   *
   * A separate flag rather than a caller-side "read then decide": the diff is
   * derived from a live Plaid response and our stored rows, so anything
   * recomputed outside this function could disagree with what the write would
   * actually do.
   */
  dryRun?: boolean;
}

/** An account that was deleted, and what went with it. */
export interface RemovedPlaidAccount {
  accountId: string;
  accountName: string;
  mask?: string;
  ledgerAccount?: string;
  /** Its staged transactions that were not in the ledger yet. */
  waitingTransactions: number;
}

export interface ReconcileAccountsResult {
  addedAccounts: PlaidAccount[];
  removedCount: number;
  /** Set when accounts were deleted: the user has to be told which. */
  removedAccounts?: RemovedPlaidAccount[];
  /** Accounts Plaid no longer shares that were left in place because `allowDeletes` was false. */
  staleCount: number;
  /** Set only by a preview: the diff that a real reconcile would act on. */
  dryRun?: true;
  wouldAdd?: Array<{ accountId: string; accountName: string; mask?: string }>;
  wouldDelete?: Array<{
    accountId: string;
    accountName: string;
    ledgerAccount?: string;
  }>;
  /** Stored accounts as they would be under Plaid's new id for them. */
  wouldRenew?: PlaidAccount[];
}

/**
 * Diff the accounts Plaid currently shares for an Item against what we store,
 * and apply the difference.
 *
 * Shared by `PlaidItemService.reconcileItemAccounts` (the user-confirmed path,
 * which deletes) and `PlaidSyncService.syncItemTransactions` (which only adds,
 * so a dropped client-side reconcile self-heals on the next sync).
 *
 * Two of them for one Item can meet, and the accounts must end as the user chose
 * them last. So what is written comes from an answer that Plaid gave while this
 * one held the lock on the Item: whichever held it before is done, and had an
 * older answer (w31-routine/756).
 *
 * An account that Plaid gives a new id is neither added nor removed: its row takes
 * the id, and keeps its mapping, currency and staged transactions (w31-routine/777).
 */
export async function reconcileAccounts(
  deps: ReconcileAccountsDeps,
  params: ReconcileAccountsParams,
): Promise<ReconcileAccountsResult> {
  const { plaidClient, models, db } = deps;
  const { itemId, accessToken, dryRun = false } = params;

  // Most calls find nothing to do and end here, without a transaction. They wait
  // for one that is writing, whose answer may be older than this one.
  const remoteAccounts = await plaidClient.getAccounts(accessToken);
  const localAccounts = await models.plaidAccount.getByItemId(db, itemId, {
    lockItem: !dryRun,
  });
  const seen = diffAccounts(params, remoteAccounts, localAccounts);
  logCurrencyMismatches(itemId, remoteAccounts, localAccounts);
  if (!dryRun)
    await storePersistentIds(deps, itemId, remoteAccounts, localAccounts);

  if (
    seen.toCreate.length === 0 &&
    seen.toDelete.length === 0 &&
    seen.toRenew.length === 0
  ) {
    logStaleAccounts(itemId, seen);
    return {
      addedAccounts: [],
      removedCount: 0,
      staleCount: seen.stale.length,
    };
  }

  // A preview is this same diff, of what Plaid shares at the moment
  // (w3-routine/m8).
  if (dryRun) {
    return {
      addedAccounts: [],
      removedCount: 0,
      staleCount: seen.stale.length,
      dryRun: true,
      wouldAdd: seen.toCreate.map((a) => ({
        accountId: a.accountId,
        accountName: a.name,
        mask: a.mask ?? undefined,
      })),
      wouldDelete: seen.toDelete.map((a) => ({
        accountId: a.accountId,
        accountName: a.accountName,
        ledgerAccount: a.ledgerAccount ?? undefined,
      })),
      wouldRenew: seen.toRenew.map(({ stored, remote }) => ({
        ...stored,
        accountId: remote.accountId,
        accountIdChangedAt: new Date(),
      })),
    };
  }

  // The answer above may be old by now. Plaid's client gives up after 5 seconds,
  // and the lock ends with it: an answer that fails or names no account throws,
  // and nothing is changed.
  return db.transaction(async (tx) => {
    // Before Plaid is asked, so that an account does not come back which Plaid's
    // own notification removes meanwhile.
    const current = await models.plaidAccount.getByItemId(tx, itemId, {
      lockItem: true,
    });
    const diff = diffAccounts(
      params,
      await plaidClient.getAccounts(accessToken),
      current,
    );
    logStaleAccounts(itemId, diff);

    for (const renewed of diff.toRenew)
      await renewAccount(tx, models, itemId, renewed);
    const addedAccounts: PlaidAccount[] = [];
    for (const account of diff.toCreate) {
      const added = await createAccount(tx, models, itemId, account);
      if (added) addedAccounts.push(added);
    }
    const removedAccounts: RemovedPlaidAccount[] = [];
    for (const account of diff.toDelete) {
      const deleted = await models.plaidAccount.deleteForItem(
        tx,
        account.id,
        itemId,
      );
      removedAccounts.push({
        accountId: account.accountId,
        accountName: account.accountName,
        mask: account.mask,
        ledgerAccount: account.ledgerAccount,
        waitingTransactions: (deleted && deleted.waitingTransactions) || 0,
      });
    }

    return {
      addedAccounts,
      removedCount: removedAccounts.length,
      ...(removedAccounts.length > 0 ? { removedAccounts } : {}),
      staleCount: diff.stale.length,
    };
  });
}

interface AccountsDiff {
  toCreate: PlaidAccountInfo[];
  /** Accounts that Plaid shares under another id than the stored one. */
  toRenew: RenewedAccount[];
  /** Accounts we store and Plaid no longer shares. */
  stale: PlaidAccount[];
  /** Those of them that `allowDeletes` permits to delete. */
  toDelete: PlaidAccount[];
}

function diffAccounts(
  { itemId, allowDeletes }: ReconcileAccountsParams,
  remoteAccounts: PlaidAccountInfo[],
  localAccounts: PlaidAccount[],
): AccountsDiff {
  // Guard the blast radius: deleting is irreversible, so never let a single
  // anomalous empty response wipe out every account and its transactions. Nor may
  // a sync take it for "not shared", and leave transactions out for good.
  if (
    remoteAccounts.length === 0 &&
    (localAccounts.length > 0 || !allowDeletes)
  ) {
    reconcileLogger.error(
      "Plaid returned zero accounts; refusing to reconcile",
      { itemId, localAccountsCount: localAccounts.length },
    );
    throw new BadUserInputError(
      "Your bank returned no accounts. Nothing was changed; please try again later.",
    );
  }

  // Keyed on Plaid's account_id, not our own pacc_ primary key.
  const remoteIds = new Set(remoteAccounts.map((a) => a.accountId));
  const localIds = new Set(localAccounts.map((a) => a.accountId));
  const toRenew = findRenewedAccounts(remoteAccounts, localAccounts);
  for (const { stored, remote } of toRenew) {
    remoteIds.add(stored.accountId);
    localIds.add(remote.accountId);
  }
  const stale = localAccounts.filter((a) => !remoteIds.has(a.accountId));
  return {
    toCreate: remoteAccounts.filter((a) => !localIds.has(a.accountId)),
    toRenew,
    stale,
    toDelete: allowDeletes ? stale : [],
  };
}

function logStaleAccounts(
  itemId: string,
  { stale, toDelete }: AccountsDiff,
): void {
  if (toDelete.length > 0) {
    // Hard deletes cascade to plaid_transactions, so leave a trail.
    reconcileLogger.info("Deleting Plaid accounts no longer shared", {
      itemId,
      accounts: toDelete.map((a) => ({
        id: a.id,
        accountId: a.accountId,
        accountName: a.accountName,
        mask: a.mask,
        ledgerAccount: a.ledgerAccount,
      })),
    });
  } else if (stale.length > 0) {
    reconcileLogger.info(
      "Plaid no longer shares some stored accounts; leaving them in place",
      { itemId, staleCount: stale.length },
    );
  }
}

/**
 * Null when this account_id is stored already. A bank that is being linked stores
 * its accounts without the lock, and its first sync can come in between. For
 * another Item it should be impossible, because Plaid derives account_id per Item,
 * but one bad row must not abort the whole reconcile. PostgreSQL ends a
 * transaction in which a statement fails, hence one of its own, or a savepoint.
 */
export async function createAccount(
  db: DbExecutor,
  models: ReconcileAccountsDeps["models"],
  itemId: string,
  account: PlaidAccountInfo,
): Promise<PlaidAccount | null> {
  try {
    return await db.transaction((tx) =>
      models.plaidAccount.create(tx, {
        plaidItemId: itemId,
        accountId: account.accountId,
        persistentAccountId: account.persistentAccountId ?? undefined,
        accountName: account.name,
        accountType: account.type,
        accountSubtype: account.subtype ?? undefined,
        mask: account.mask ?? undefined,
        currency: account.currency ?? undefined,
      }),
    );
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    reconcileLogger.error("Plaid account_id is stored already", {
      itemId,
      accountId: account.accountId,
    });
    return null;
  }
}

/**
 * Put an account under the id that Plaid gives it now. What the bank says of it is
 * taken over, and what its user chose stays. When the id is stored already, which
 * should be as impossible as in `createAccount`, the row is left as it is.
 */
async function renewAccount(
  db: DbExecutor,
  models: ReconcileAccountsDeps["models"],
  itemId: string,
  { stored, remote }: RenewedAccount,
): Promise<void> {
  const context = {
    itemId,
    plaidAccountId: stored.id,
    accountId: stored.accountId,
    newAccountId: remote.accountId,
  };
  try {
    await db.transaction((tx) =>
      models.plaidAccount.updateForItem(tx, stored.id, itemId, {
        accountId: remote.accountId,
        accountIdChangedAt: new Date(),
        accountName: remote.name,
        accountType: remote.type,
        accountSubtype: remote.subtype,
        mask: remote.mask,
        ...(remote.persistentAccountId && {
          persistentAccountId: remote.persistentAccountId,
        }),
      }),
    );
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    reconcileLogger.error("Plaid's new account_id is stored already", context);
    return;
  }
  reconcileLogger.info("Plaid gives a stored account a new id", context);
}

/**
 * Keep the persistent ids that Plaid names for accounts whose `account_id` is the
 * stored one: once that id changes, it is too late to ask for them.
 */
async function storePersistentIds(
  { models, db }: ReconcileAccountsDeps,
  itemId: string,
  remoteAccounts: PlaidAccountInfo[],
  localAccounts: PlaidAccount[],
): Promise<void> {
  const ids = new Map(
    remoteAccounts.map((a) => [a.accountId, a.persistentAccountId]),
  );
  for (const account of localAccounts) {
    const persistentAccountId = ids.get(account.accountId);
    if (
      persistentAccountId &&
      persistentAccountId !== account.persistentAccountId
    )
      await models.plaidAccount.updateForItem(db, account.id, itemId, {
        persistentAccountId,
      });
  }
}

/**
 * Log each stored account whose currency is not the one the bank reports.
 *
 * Nothing is corrected. Before w31-routine/676 every account was stored as
 * `USD` whatever the bank said, and that `USD` looks the same as one the user
 * chose, so only the user can change it.
 */
function logCurrencyMismatches(
  itemId: string,
  remoteAccounts: PlaidAccountInfo[],
  localAccounts: PlaidAccount[],
): void {
  const bankCurrencies = new Map(
    remoteAccounts.map((a) => [a.accountId, a.currency]),
  );
  for (const { id, accountId, currency } of localAccounts) {
    const bankCurrency = bankCurrencies.get(accountId);
    if (!bankCurrency || bankCurrency === currency) continue;
    reconcileLogger.info("Stored account currency differs from the bank's", {
      itemId,
      plaidAccountId: id,
      storedCurrency: currency,
      bankCurrency,
    });
  }
}

/**
 * Postgres unique-violation SQLSTATE. `pg` surfaces it as `error.code`, and
 * Drizzle throws an error of its own with that one as its `cause`.
 */
function isUniqueViolation(err: unknown): boolean {
  const codeOf = (error: unknown) =>
    (error as { code?: unknown } | null | undefined)?.code;
  return [err, (err as Error | undefined)?.cause].some(
    (error) => codeOf(error) === "23505",
  );
}
