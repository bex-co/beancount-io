import {
  bigint,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Ledgers whose deletion was asked for and whose stored receipts wait to be
 * deleted (`scheduler/jobs/receipt-cleanup-job.ts`). A row says a deletion was
 * attempted, never that the ledger is gone. It names no user, so it may
 * outlive the account.
 *
 * Every time is compared with the store's or Gitea's clock, so each column
 * carries its time zone: one without reads hours off on a database that is
 * not on UTC.
 */
export const receiptCleanups = pgTable(
  "receipt_cleanups",
  {
    id: text("id").primaryKey(), // rcln_ + Base58 nanoid
    ledgerRepoId: bigint("ledger_repo_id", { mode: "number" }).notNull(),
    /** When Gitea created the ledger: a restored Gitea can use an ID again. */
    ledgerCreatedAt: timestamp("ledger_created_at", {
      withTimezone: true,
    }).notNull(),
    /** When the latest deletion was asked for. */
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    /** When a clean-up run first found the ledger gone. */
    missingSince: timestamp("missing_since", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("receipt_cleanups_ledger_idx").on(
      table.ledgerRepoId,
      table.ledgerCreatedAt,
    ),
  ],
);
