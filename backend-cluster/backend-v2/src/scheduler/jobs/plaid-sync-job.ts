import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { withTimeout } from "@/shared/with-timeout";
import { plaidBackgroundPrincipal } from "@/server/api/authorization";
import type { JobFactory } from "../types";
import { PlaidItemPostgresModel } from "@/features/plaid/data/plaid-item-model";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";

const jobLogger = logger.child({ module: "PlaidSyncJob" });

// How many Items one query reads; a run syncs every active Item
const BATCH_SIZE = 50;

/**
 * How long a run waits for one Item. A sync has no limit of its own, and no run
 * starts while another is going, so one that hangs would end every later sync.
 * A sync that is only slow goes on by itself, under its own lock.
 */
const ITEM_WAIT_MS = 5 * 60 * 1000;

export const createPlaidSyncJob: JobFactory = (layers) => {
  return {
    schedule: "0 */6 * * *", // Every 6 hours
    task: async () => {
      const { db: postgresDb } = layers.database;
      const { plaidClient, favaClientFactory } = layers.clients;
      const plaidItemModel = new PlaidItemPostgresModel();

      const plaidSyncService = new PlaidSyncService(
        plaidClient,
        favaClientFactory,
        layers.database.models,
        postgresDb,
        layers.services.authorization,
      );

      let afterId: string | null = null;
      let totalSuccessCount = 0;
      let totalFailureCount = 0;
      let processedBatches = 0;

      // Process items in batches to prevent overwhelming the system
      while (true) {
        const activeItems = await plaidItemModel.getActiveItems(postgresDb, {
          afterId,
          limit: BATCH_SIZE,
        });

        if (activeItems.length === 0) {
          if (processedBatches === 0) {
            jobLogger.debug("No active Plaid Items to sync");
          }
          break;
        }

        jobLogger.debug("Processing Plaid sync batch", {
          batchNumber: processedBatches + 1,
          itemCount: activeItems.length,
          afterId,
        });

        let successCount = 0;
        let failureCount = 0;

        // Sync each Item independently - catch errors per item to continue processing
        for (const item of activeItems) {
          try {
            await withTimeout(
              () =>
                plaidSyncService.syncItemTransactionsInBackground(
                  plaidBackgroundPrincipal(item.userId, "plaid_scheduler"),
                  item.id,
                ),
              ITEM_WAIT_MS,
            );
            successCount += 1;
          } catch (error) {
            failureCount += 1;
            jobLogger.error("Failed to sync Item in scheduled job", {
              itemId: item.id,
              userId: item.userId,
              error: summarizeHttpError(error),
            });
            // Continue with next Item
          }
        }

        totalSuccessCount += successCount;
        totalFailureCount += failureCount;
        processedBatches += 1;

        jobLogger.debug("Batch sync completed", {
          batchNumber: processedBatches,
          batchSuccess: successCount,
          batchFailure: failureCount,
        });

        // If we got fewer items than the batch size, we've reached the end
        if (activeItems.length < BATCH_SIZE) {
          break;
        }

        afterId = activeItems[activeItems.length - 1].id;
      }

      if (processedBatches > 0) {
        jobLogger.debug("Scheduled Plaid sync completed", {
          totalBatches: processedBatches,
          totalSuccessCount,
          totalFailureCount,
        });
      }
    },
  };
};
