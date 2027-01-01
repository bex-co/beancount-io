import { type DbExecutor } from "@/drizzle/drizzle";
import type { PlaidItemStatus } from "../../types";

/**
 * Plaid's two notices that a bank's access will end in seven days: the first for
 * the US and Canada, the second for Europe. Plaid answers until then, so the Item
 * keeps its status and carries the notice as its `errorCode`. That is the only
 * error of an Item that is `active`.
 *
 * @see https://plaid.com/docs/api/items/#pending_disconnect
 */
export const PLAID_WARNINGS = [
  "PENDING_DISCONNECT",
  "PENDING_EXPIRATION",
] as const;

export type PlaidWarning = (typeof PLAID_WARNINGS)[number];

export interface PlaidItem {
  id: string;
  userId: string;
  ledgerRepoId: number;
  itemId: string;
  accessToken: string; // Encrypted
  institutionId: string;
  institutionName: string;
  status: PlaidItemStatus;
  errorCode?: string;
  errorMessage?: string;
  transactionsCursor?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatePlaidItemInput {
  userId: string;
  ledgerRepoId: number;
  itemId: string;
  accessToken: string; // Already encrypted
  institutionId: string;
  institutionName: string;
}

export interface UpdatePlaidItemInput {
  status?: PlaidItemStatus;
  errorCode?: string | null;
  errorMessage?: string | null;
  transactionsCursor?: string | null;
  accessToken?: string; // Already encrypted
  /** Leaves the error fields of an Item that carries one of Plaid's warnings. */
  keepWarning?: boolean;
}

export interface PlaidItemBinding {
  userId: string;
  ledgerRepoId: number;
}

export interface PlaidItemUpdateBinding extends PlaidItemBinding {
  /** Leaves an Item alone that has another status. */
  status?: PlaidItemStatus;
  /** Leaves an Item alone that has this status already. */
  statusNot?: PlaidItemStatus;
  /** Leaves an Item alone that has another error, or none. */
  errorCode?: string;
}

export interface IPlaidItemModel {
  getById(db: DbExecutor, id: string): Promise<PlaidItem | null>;
  getByItemId(db: DbExecutor, itemId: string): Promise<PlaidItem | null>;
  getByUserId(db: DbExecutor, userId: string): Promise<PlaidItem[]>;
  /**
   * With `lockUser`, in a transaction: null when the user has no account (any
   * more). Until the transaction ends the account is not deleted, so that a bank
   * created in it is seen by that deletion (w31-routine/768).
   */
  getByUserId(
    db: DbExecutor,
    userId: string,
    options: { lockUser: true },
  ): Promise<PlaidItem[] | null>;
  getByLedgerRepoId(db: DbExecutor, ledgerRepoId: number): Promise<PlaidItem[]>;
  /** Every ledger that has a bank, whoever linked it. */
  getLedgerRepoIds(db: DbExecutor): Promise<number[]>;
  /** The list every surface shows, in the order the banks were connected. */
  getByLedgerRepoIdAndUserId(
    db: DbExecutor,
    ledgerRepoId: number,
    userId: string,
  ): Promise<PlaidItem[]>;
  /**
   * The active Items by id, from the one after `afterId`. Never by offset: a
   * sync rewrites its Item's row and can take it out of `active`, so an offset
   * would skip some Items and repeat others (w31-routine/751).
   */
  getActiveItems(
    db: DbExecutor,
    page: { afterId: string | null; limit: number },
  ): Promise<PlaidItem[]>;
  create(db: DbExecutor, input: CreatePlaidItemInput): Promise<PlaidItem>;
  /** Whether the Item was updated: false when `binding` does not hold. */
  updateForBinding(
    db: DbExecutor,
    id: string,
    binding: PlaidItemUpdateBinding,
    input: UpdatePlaidItemInput,
  ): Promise<boolean>;
  deleteForBinding(
    db: DbExecutor,
    id: string,
    binding: PlaidItemBinding,
  ): Promise<boolean>;
  /**
   * Deletes all Plaid items owned by a user (account-deletion cleanup, #1619
   * follow-up). Callers are responsible for best-effort removing each item
   * from Plaid first — this only removes the local rows. Child rows in
   * plaid_accounts/plaid_transactions/plaid_sync_logs cascade-delete via FK.
   */
  deleteByUserId(db: DbExecutor, userId: string): Promise<void>;
  /**
   * Deletes all Plaid items scoped to a ledger (ledger-deletion cleanup).
   * Callers are responsible for best-effort removing each item from Plaid
   * first — this only removes the local rows. Child rows in
   * plaid_accounts/plaid_transactions/plaid_sync_logs cascade-delete via FK.
   */
  deleteByLedgerRepoId(db: DbExecutor, ledgerRepoId: number): Promise<void>;
}
