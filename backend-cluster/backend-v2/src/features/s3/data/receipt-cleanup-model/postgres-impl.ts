import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { DbExecutor } from "@/drizzle/drizzle";
import { prefixedNanoidBase58 } from "@/shared/nanoid-base58";
import { receiptCleanups } from "./schema";
import type {
  DeletedLedger,
  IReceiptCleanupModel,
  ReceiptCleanup,
} from "./types";

/** The row as it was read: a deletion recorded since then is another one. */
const asRead = ({ id, recordedAt }: ReceiptCleanup) =>
  and(eq(receiptCleanups.id, id), eq(receiptCleanups.recordedAt, recordedAt));

export class ReceiptCleanupPostgresModel implements IReceiptCleanupModel {
  async record(db: DbExecutor, ledger: DeletedLedger): Promise<void> {
    await db
      .insert(receiptCleanups)
      .values({ id: prefixedNanoidBase58("rcln_"), ...ledger })
      .onConflictDoUpdate({
        target: [receiptCleanups.ledgerRepoId, receiptCleanups.ledgerCreatedAt],
        set: { recordedAt: ledger.recordedAt, missingSince: null },
      });
  }

  list(db: DbExecutor): Promise<ReceiptCleanup[]> {
    return db
      .select()
      .from(receiptCleanups)
      .orderBy(asc(receiptCleanups.recordedAt));
  }

  async markMissing(
    db: DbExecutor,
    cleanup: ReceiptCleanup,
    missingSince: Date,
  ): Promise<void> {
    await db
      .update(receiptCleanups)
      .set({ missingSince })
      .where(asRead(cleanup));
  }

  async clearMissing(db: DbExecutor): Promise<void> {
    await db
      .update(receiptCleanups)
      .set({ missingSince: null })
      .where(isNotNull(receiptCleanups.missingSince));
  }

  async remove(db: DbExecutor, cleanup: ReceiptCleanup): Promise<void> {
    await db.delete(receiptCleanups).where(asRead(cleanup));
  }
}
