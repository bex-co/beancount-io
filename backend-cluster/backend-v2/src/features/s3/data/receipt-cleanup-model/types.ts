import type { DbExecutor } from "@/drizzle/drizzle";

/** A ledger whose deletion was asked for. */
export interface DeletedLedger {
  ledgerRepoId: number;
  ledgerCreatedAt: Date;
  /** When its latest deletion was asked for. */
  recordedAt: Date;
}

/** Its receipts, waiting to be deleted. */
export interface ReceiptCleanup extends DeletedLedger {
  id: string;
  /** When a clean-up run first found the ledger gone. */
  missingSince: Date | null;
}

export interface IReceiptCleanupModel {
  /**
   * Records a deletion asked for now. A ledger recorded before (its deletion
   * was refused, then repeated) starts over: `recordedAt` moves to now, and
   * it no longer counts as missing.
   */
  record(db: DbExecutor, ledger: DeletedLedger): Promise<void>;
  /** Every row, the oldest deletion first. */
  list(db: DbExecutor): Promise<ReceiptCleanup[]>;
  /** Sets when the ledger was found gone, unless it was recorded again. */
  markMissing(
    db: DbExecutor,
    cleanup: ReceiptCleanup,
    missingSince: Date,
  ): Promise<void>;
  /** Forgets, for every row, that its ledger was found gone. */
  clearMissing(db: DbExecutor): Promise<void>;
  /** Removes the row, unless its ledger was recorded again. */
  remove(db: DbExecutor, cleanup: ReceiptCleanup): Promise<void>;
}
