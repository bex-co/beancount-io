import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import type { OwnedLedger } from "./owned-ledgers";

const cleanupLogger = logger.child({ module: "queue-receipt-cleanup" });

/**
 * Record that a ledger is about to be deleted, for the scheduled clean-up to
 * delete its stored receipts a week after Gitea reports it gone. Storage is
 * not touched here, and the row stays when the deletion fails: a deletion
 * that timed out may have worked, and the clean-up looks for itself.
 *
 * Never stops a deletion: a failure is logged, and the receipts are kept.
 * Call it before the deletion and outside its transaction, where a failed
 * insert (the table is missing until its migration runs) makes Postgres
 * refuse every statement after it.
 */
export async function queueReceiptCleanup(
  models: Pick<IModels, "receiptCleanup">,
  db: DbExecutor,
  { ledgerRepoId, createdAt }: Omit<OwnedLedger, "ledgerId">,
): Promise<void> {
  try {
    const ledgerCreatedAt = new Date(createdAt);
    // Unreadable, or the zero time that stands for none.
    if (!(ledgerCreatedAt.getTime() > 0)) {
      throw new Error("Gitea gave no creation time for the ledger");
    }
    await models.receiptCleanup.record(db, {
      ledgerRepoId,
      ledgerCreatedAt,
      recordedAt: new Date(),
    });
  } catch (error) {
    cleanupLogger.error(
      "A deleted ledger's receipts were not queued for deletion; they stay in storage",
      { ledgerRepoId, error: summarizeHttpError(error) },
    );
  }
}
