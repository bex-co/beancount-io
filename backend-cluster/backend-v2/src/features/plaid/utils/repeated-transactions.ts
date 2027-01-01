import { type DbExecutor } from "@/drizzle/drizzle";
import { type IModels } from "@/foundation/models";
import { type PlaidAccount } from "../data/plaid-account-model/types";
import { type PlaidTransaction } from "../data/plaid-transaction-model/types";
import { type PlaidApiTransaction } from "../types";

/** What a transaction under an account's new id repeats, or may repeat. */
export interface RepeatedTransaction {
  earlier: PlaidTransaction;
  /**
   * Plaid has removed the earlier one, which is in the ledger, and has added this
   * one with the same day, amount and name. So the account has no more of them than
   * the ledger, and this one is booked already.
   */
  isBooked: boolean;
}

/** Whether a transaction came under an `account_id` that its account had before. */
const cameUnderEarlierId = (row: PlaidTransaction, account?: PlaidAccount) =>
  !!account?.accountIdChangedAt && row.createdAt < account.accountIdChangedAt;

/**
 * Whether a transaction that Plaid removes stays stored: one in the ledger that came
 * under an earlier `account_id` may come again under another id.
 */
export const staysWhenRemoved = (
  row: PlaidTransaction,
  account?: PlaidAccount,
) => row.syncedToLedger && cameUnderEarlierId(row, account);

/**
 * The transactions of an update that may have come before, under an `account_id`
 * that their account had earlier, by their `transactionId` (w31-routine/777).
 *
 * Plaid does not say whether a transaction keeps its id then, nor how to know it
 * again: two that look the same "may be an accurate reflection of the end user's
 * transaction activity". So only one of the same day and amount is a candidate, one
 * for one, those of the same name first, and the import asks about each pair. The
 * exception is `isBooked`. An account whose id never changed has none.
 *
 * @see https://plaid.com/docs/transactions/troubleshooting/
 * @see https://plaid.com/docs/transactions/webhooks/
 */
export async function findRepeatedTransactions(
  { models, db }: { models: Pick<IModels, "plaidTransaction">; db: DbExecutor },
  accounts: PlaidAccount[],
  added: PlaidApiTransaction[],
  removed: ReadonlySet<string>,
): Promise<ReadonlyMap<string, RepeatedTransaction>> {
  const repeated = new Map<string, RepeatedTransaction>();
  for (const account of accounts) {
    if (!account.accountIdChangedAt) continue;
    const ofAccount = added.filter((tx) => tx.accountId === account.accountId);
    const rows = await models.plaidTransaction.getByAccountIdAndDates(
      db,
      account.id,
      [...new Set(ofAccount.map((tx) => tx.date))],
    );
    const stored = new Set(rows.map((row) => row.transactionId));
    const incoming = ofAccount.filter((tx) => !stored.has(tx.transactionId));
    const isRemoved = (row: PlaidTransaction) =>
      !!row.removedAt || removed.has(row.transactionId);
    /** By day and amount, those in the ledger first. */
    const earlier = Map.groupBy(
      rows
        .filter((row) => cameUnderEarlierId(row, account))
        // One that waits for review goes when Plaid removes it.
        .filter((row) => row.syncedToLedger || !isRemoved(row))
        .sort((a, b) => Number(b.syncedToLedger) - Number(a.syncedToLedger)),
      (row) => dayAndAmount(row.date.toISOString(), row.amount),
    );
    /** The name of the transaction that repeats each earlier one. */
    const repeatedBy = new Map(
      rows.map((row) => [row.mayRepeatTransactionId, row.name]),
    );

    const pair = (
      isBooked: boolean,
      fits: (row: PlaidTransaction, tx: PlaidApiTransaction) => boolean,
    ) => {
      for (const tx of incoming) {
        if (repeated.has(tx.transactionId)) continue;
        const row = earlier
          .get(dayAndAmount(tx.date, tx.amount))
          ?.find((candidate) => fits(candidate, tx));
        if (!row) continue;
        repeatedBy.set(row.transactionId, tx.name);
        repeated.set(tx.transactionId, { earlier: row, isBooked });
      }
    };
    // One of another name does not stand in the way of the right one.
    const hasSameName = (row: PlaidTransaction, tx: PlaidApiTransaction) =>
      row.name === tx.name && repeatedBy.get(row.transactionId) !== row.name;
    pair(
      true,
      (row, tx) =>
        hasSameName(row, tx) &&
        row.syncedToLedger &&
        isRemoved(row) &&
        row.isPending === tx.isPending,
    );
    pair(false, hasSameName);
    // The bank may word it differently now. Of two that both wait for review, the
    // user sees that they are not the same.
    pair(
      false,
      (row) => row.syncedToLedger && !repeatedBy.has(row.transactionId),
    );
  }
  return repeated;
}

const dayAndAmount = (date: string, amount: string | number) =>
  `${date.slice(0, 10)} ${Number(amount).toFixed(2)}`;
