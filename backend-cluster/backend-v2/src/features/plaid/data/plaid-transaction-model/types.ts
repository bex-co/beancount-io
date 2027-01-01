import { type DbExecutor } from "@/drizzle/drizzle";

export interface PlaidTransaction {
  id: string;
  plaidAccountId: string;
  transactionId: string;
  pendingTransactionId?: string;
  /** One that came under the account's other Plaid id, and may be the same. */
  mayRepeatTransactionId?: string;
  date: Date;
  amount: string; // Decimal as string
  merchantName?: string;
  name: string;
  category?: string; // JSON array as string
  isPending: boolean;
  /** In the ledger, or discarded (`discardedAt`). */
  syncedToLedger: boolean;
  ledgerEntryHash?: string;
  /** When Plaid removed it, for one that is kept all the same. */
  removedAt?: Date;
  /** When the user discarded it. It is kept only so that a sync knows it again. */
  discardedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatePlaidTransactionInput {
  plaidAccountId: string;
  transactionId: string;
  pendingTransactionId?: string;
  date: Date;
  amount: string;
  merchantName?: string;
  name: string;
  category?: string;
  isPending: boolean;
  mayRepeatTransactionId?: string;
  /** Set for one that is in the ledger already, or was discarded, under an earlier id. */
  syncedToLedger?: boolean;
  ledgerEntryHash?: string;
  discardedAt?: Date;
}

export interface UpdatePlaidTransactionInput {
  pendingTransactionId?: string;
  date?: Date;
  amount?: string;
  merchantName?: string | null;
  name?: string;
  category?: string | null;
  isPending?: boolean;
  syncedToLedger?: boolean;
  ledgerEntryHash?: string | null;
  mayRepeatTransactionId?: string;
  removedAt?: Date;
}

export interface IPlaidTransactionModel {
  getById(db: DbExecutor, id: string): Promise<PlaidTransaction | null>;
  /** Also one that the user has discarded. */
  getByTransactionId(
    db: DbExecutor,
    transactionId: string,
  ): Promise<PlaidTransaction | null>;
  getByAccountId(
    db: DbExecutor,
    plaidAccountId: string,
    limit?: number,
  ): Promise<PlaidTransaction[]>;
  /** All of an account's transactions of these days (`YYYY-MM-DD`), the discarded too. */
  getByAccountIdAndDates(
    db: DbExecutor,
    plaidAccountId: string,
    dates: string[],
  ): Promise<PlaidTransaction[]>;
  getUnsyncedByAccountId(
    db: DbExecutor,
    plaidAccountId: string,
  ): Promise<PlaidTransaction[]>;
  getUnsyncedByAccountIds(
    db: DbExecutor,
    plaidAccountIds: string[],
  ): Promise<PlaidTransaction[]>;
  /** How many of a bank's transactions wait for review. */
  countUnsyncedByItemId(db: DbExecutor, plaidItemId: string): Promise<number>;
  getByIds(db: DbExecutor, ids: string[]): Promise<PlaidTransaction[]>;
  /** Without those that the user has discarded. */
  getByTransactionIds(
    db: DbExecutor,
    transactionIds: string[],
  ): Promise<PlaidTransaction[]>;
  create(
    db: DbExecutor,
    input: CreatePlaidTransactionInput,
  ): Promise<PlaidTransaction>;
  updateForAccount(
    db: DbExecutor,
    id: string,
    plaidAccountId: string,
    input: UpdatePlaidTransactionInput,
  ): Promise<boolean>;
  deleteForAccount(
    db: DbExecutor,
    id: string,
    plaidAccountId: string,
  ): Promise<boolean>;
  markAsSyncedForAccounts(
    db: DbExecutor,
    ids: string[],
    plaidAccountIds: string[],
    ledgerEntryHash: string,
  ): Promise<number>;
  /**
   * What the user discards. Each row leaves the review for good, and keeps only what a
   * sync needs to know the transaction again. Plaid withdrawing one is
   * `deleteForAccount`, after which it may come back.
   */
  deleteManyForAccounts(
    db: DbExecutor,
    ids: string[],
    plaidAccountIds: string[],
  ): Promise<number>;
}
