import type { AppConfig } from "@/config/config";
import type {
  Api as GiteaApi,
  Repository,
} from "@/features/gitea/client/gitea-api";
import type { AppLayers } from "@/foundation/composition";
import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import type { JobFactory } from "../types";

const jobLogger = logger.child({ module: "ReceiptCleanupJob" });

const HOUR_MS = 60 * 60 * 1000;
/**
 * How long a ledger stays reported gone before its receipts go: the time an
 * operator has to restore Gitea from a backup and find them still there.
 */
const GRACE_MS = 7 * 24 * HOUR_MS;
/** A deletion recorded this recently may still be under way. */
const IN_FLIGHT_MS = HOUR_MS;
const GITEA_TIMEOUT_MS = 30_000;

/**
 * Whether Gitea takes this client for an administrator. Without that a 404
 * means nothing: Gitea answers it for every private ledger the caller may not
 * see, and while it waits to be installed, for everything.
 */
async function confirmAdministrator(
  gitea: GiteaApi<unknown>,
): Promise<boolean> {
  try {
    const { data } = await gitea.user.userGetCurrent({
      format: "json",
      signal: AbortSignal.timeout(GITEA_TIMEOUT_MS),
    });
    if (data?.is_admin === true) return true;
    jobLogger.error(
      "Gitea did not confirm that FAVA_API_ADMIN_USER is an administrator; no receipts are deleted",
    );
  } catch (error) {
    jobLogger.error(
      "Gitea did not answer whether FAVA_API_ADMIN_USER is an administrator; no receipts are deleted",
      { error: summarizeHttpError(error) },
    );
  }
  return false;
}

/**
 * What Gitea answers for the ledger with this ID, or `null` when it has none.
 * Throws on any answer but found and not found.
 */
async function findLedger(
  gitea: GiteaApi<unknown>,
  ledgerRepoId: number,
): Promise<Repository | null> {
  try {
    const { data } = await gitea.repositories.repoGetById(ledgerRepoId, {
      format: "json",
      signal: AbortSignal.timeout(GITEA_TIMEOUT_MS),
    });
    return data || {};
  } catch (error) {
    if ((error as { status?: unknown } | null)?.status === 404) return null;
    throw error;
  }
}

/**
 * With the switch off, forgets how long each ledger has been gone, so that
 * turning it on starts a new week. Called when a server starts, because the
 * daily run misses a switch turned off and on again between two runs. With
 * the switch on it does nothing: every deploy would start the week again.
 * Never throws, and nothing waits for it: a server starts without it.
 */
export async function forgetMissingWhileOff(
  layers: Pick<AppLayers, "database">,
  config: Pick<AppConfig, "receiptDeletion">,
): Promise<void> {
  if (config.receiptDeletion) return;
  try {
    const { db, models } = layers.database;
    await models.receiptCleanup.clearMissing(db);
  } catch (error) {
    jobLogger.error(
      "The 7 days before deleted ledgers' receipts go were not restarted; keep RECEIPT_DELETION off until its next daily run, which restarts them",
      { error: summarizeHttpError(error) },
    );
  }
}

/**
 * The only code that deletes receipts, permanently: those of ledgers whose
 * deletion was recorded and which Gitea, asked as an administrator, has
 * reported gone for a week and reports gone now. A recorded ledger that is
 * there (its deletion was refused, or a backup brought it back) keeps them
 * and is forgotten. Never widen this to "every prefix without a ledger": an
 * empty or half-restored Gitea would lose every receipt.
 */
export const createReceiptCleanupJob: JobFactory = (layers, config) => ({
  schedule: "25 4 * * *", // daily at 04:25, after the store sweep
  task: async () => {
    const { db, models } = layers.database;
    const storage = layers.services.assetStorage;
    const cleanups = await models.receiptCleanup.list(db);
    if (cleanups.length === 0) return;

    if (!config.receiptDeletion) {
      // Forgotten, so that turning deletion on always starts a new week.
      await models.receiptCleanup.clearMissing(db);
      if (storage.isConfigured()) {
        jobLogger.info(
          "RECEIPT_DELETION is off: the receipts of deleted ledgers are kept",
          { ledgers: cleanups.length },
        );
      }
      return;
    }
    if (!storage.isConfigured()) return;

    const gitea = layers.clients.giteaClientFactory.getAdminApiClient();
    if (!(await confirmAdministrator(gitea))) return;

    const now = Date.now();
    const summary = {
      ledgers: cleanups.length,
      /** Emptied, and forgotten. */
      cleaned: 0,
      /** Still there or back: receipts kept, and forgotten. */
      exist: 0,
      /** Gone for less than a week, or recorded within the hour. */
      waiting: 0,
      /** Storage did not allow the deletion. */
      refused: 0,
      failed: 0,
      receiptsDeleted: 0,
      receiptsSkipped: 0,
    };
    for (const cleanup of cleanups) {
      const { ledgerRepoId, missingSince, recordedAt } = cleanup;
      try {
        if (await findLedger(gitea, ledgerRepoId)) {
          if (now - recordedAt.getTime() > IN_FLIGHT_MS) {
            await models.receiptCleanup.remove(db, cleanup);
            summary.exist += 1;
          } else summary.waiting += 1;
          continue;
        }
        if (missingSince === null) {
          await models.receiptCleanup.markMissing(db, cleanup, new Date(now));
        }
        if (missingSince === null || now - missingSince.getTime() < GRACE_MS) {
          summary.waiting += 1;
          continue;
        }
        // Asked again after the 404: a run can last hours, and Gitea may have
        // been taken down for a restore since it began.
        if (!(await confirmAdministrator(gitea))) break;
        // And the ledger, last of all: it may be back since that 404, or the
        // 404 was wrong. One created since the run began is another ledger
        // that got the ID, and its receipts are too new to be deleted.
        const found = await findLedger(gitea, ledgerRepoId);
        if (
          found &&
          (found.id !== ledgerRepoId ||
            Date.parse(found.created_at ?? "") < now)
        ) {
          await models.receiptCleanup.remove(db, cleanup);
          summary.exist += 1;
          continue;
        }
        const { deleted, skipped, refused } =
          await storage.deleteLedgerAssets(cleanup);
        summary.receiptsDeleted += deleted;
        summary.receiptsSkipped += skipped;
        if (refused) {
          summary.refused += 1;
          continue;
        }
        await models.receiptCleanup.remove(db, cleanup);
        summary.cleaned += 1;
      } catch (error) {
        // The row stays, and the next run tries again.
        summary.failed += 1;
        jobLogger.warn("Failed to clean up a deleted ledger's receipts", {
          ledgerRepoId,
          error: summarizeHttpError(error),
        });
      }
    }
    jobLogger.info(
      summary.refused > 0
        ? "Receipt clean-up finished; storage refused some deletions, which need s3:ListBucket, and s3:DeleteObject on assets/*"
        : "Receipt clean-up finished",
      summary,
    );
  },
});
