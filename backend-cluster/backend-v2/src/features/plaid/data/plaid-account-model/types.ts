import { type DbExecutor } from "@/drizzle/drizzle";

export interface PlaidAccount {
  id: string;
  plaidItemId: string;
  accountId: string;
  /** Plaid's id that outlives `accountId`, at the few banks that have one. */
  persistentAccountId?: string;
  /** When Plaid last gave the account another `accountId`. */
  accountIdChangedAt?: Date;
  accountName: string;
  accountType: string;
  accountSubtype?: string;
  mask?: string;
  ledgerAccount?: string;
  currency: string;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatePlaidAccountInput {
  plaidItemId: string;
  accountId: string;
  persistentAccountId?: string;
  accountName: string;
  accountType: string;
  accountSubtype?: string;
  mask?: string;
  /** Omitted, the column's default applies: `USD`. */
  currency?: string;
}

export interface UpdatePlaidAccountInput {
  ledgerAccount?: string | null;
  currency?: string;
  enabled?: boolean;
  persistentAccountId?: string;
  /** What changes with Plaid's id for the account (w31-routine/777). */
  accountId?: string;
  accountIdChangedAt?: Date;
  accountName?: string;
  accountType?: string;
  accountSubtype?: string | null;
  mask?: string | null;
}

export interface IPlaidAccountModel {
  getById(db: DbExecutor, id: string): Promise<PlaidAccount | null>;
  getByAccountId(
    db: DbExecutor,
    accountId: string,
  ): Promise<PlaidAccount | null>;
  /**
   * With `lockItem` it first waits for every transaction that has read the Item's
   * accounts in this way, and in a transaction the next one waits for it in turn
   * (w31-routine/756).
   */
  getByItemId(
    db: DbExecutor,
    plaidItemId: string,
    options?: { lockItem?: boolean },
  ): Promise<PlaidAccount[]>;
  getEnabledByItemId(
    db: DbExecutor,
    plaidItemId: string,
  ): Promise<PlaidAccount[]>;
  getEnabledByLedgerRepoIdAndUserId(
    db: DbExecutor,
    ledgerRepoId: number,
    userId: string,
  ): Promise<Array<PlaidAccount & { institutionName: string }>>;
  create(db: DbExecutor, input: CreatePlaidAccountInput): Promise<PlaidAccount>;
  updateForItem(
    db: DbExecutor,
    id: string,
    plaidItemId: string,
    input: UpdatePlaidAccountInput,
  ): Promise<boolean>;
  /**
   * Deletes the account with its staged transactions, and says how many of those
   * still waited for review. False when the Item has no such account.
   */
  deleteForItem(
    db: DbExecutor,
    id: string,
    plaidItemId: string,
  ): Promise<{ waitingTransactions: number } | false>;
}
