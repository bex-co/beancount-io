import { logger } from "@/shared/logger";
import type { JobFactory } from "../types";
import { PlaidWebhookEventPostgresModel } from "@/features/plaid/data/plaid-webhook-event-model";
import {
  ACCESS_NEWS_RETENTION_DAYS,
  GIVEN_UP_RETENTION_DAYS,
} from "@/features/plaid/data/plaid-webhook-event-model/types";

const jobLogger = logger.child({ module: "PlaidWebhookCleanupJob" });

// Completed webhook events are deleted after 3 days. Those given up, which
// somebody may want to look into, are deleted after GIVEN_UP_RETENTION_DAYS (14),
// and those that say when a bank's access ends after ACCESS_NEWS_RETENTION_DAYS (14).
// Those in TRIED_UNTIL_APPLIED are never given up, so they stay until they are done.
// The rules for each kind of event are in the event model's `types.ts`.
const RETENTION_DAYS = 3; // 3 days

export const createPlaidWebhookCleanupJob: JobFactory = (layers, _config) => {
  return {
    schedule: "0 2 * * *", // Daily at 2 AM
    task: async () => {
      const webhookEventModel = new PlaidWebhookEventPostgresModel();

      // Calculate cutoff date (3 days ago)
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - RETENTION_DAYS);

      jobLogger.debug("Starting webhook cleanup", {
        retentionDays: RETENTION_DAYS,
        givenUpRetentionDays: GIVEN_UP_RETENTION_DAYS,
        accessNewsRetentionDays: ACCESS_NEWS_RETENTION_DAYS,
        cutoffDate,
      });

      // Delete old webhook events, completed or given up
      const deletedCount = await webhookEventModel.deleteCompletedEvents(
        layers.database.db,
        cutoffDate,
      );

      jobLogger.debug("Webhook cleanup completed", {
        deletedCount,
        retentionDays: RETENTION_DAYS,
      });
    },
  };
};
