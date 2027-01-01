import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { withTimeout } from "@/shared/with-timeout";
import type { JobFactory } from "../types";
import {
  PlaidWebhookEventPostgresModel,
  type PlaidWebhookEvent,
} from "@/features/plaid/data/plaid-webhook-event-model";
import { PlaidWebhookService } from "@/features/plaid/service/plaid-webhook-service";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";

const jobLogger = logger.child({ module: "PlaidWebhookProcessorJob" });

/** How many events a run works on at once, so that a slow bank holds up no other. */
const LANES = 5;

/**
 * How long a run waits for one event: less than the interval, so that one slow
 * bank does not cost the others a run. A sync that takes longer goes on by
 * itself under its bank's lock, and the event's next attempt follows it.
 */
const EVENT_WAIT_MS = 60 * 1000;

/**
 * Scheduled job to process queued Plaid webhook events
 *
 * Runs every 2 minutes to process pending webhook events that were
 * stored by the fast webhook receiver endpoint.
 *
 * Features:
 * - Processes up to 50 events per run, one for each bank
 * - Waits for the sync that an event asks for, so a failed sync fails the event
 * - Automatic retry with exponential backoff (2min, 4min, 8min, 16min)
 * - Handles failures gracefully without blocking other events
 * - Takes up again what a processor that stopped left in `processing`
 */
export const createPlaidWebhookProcessorJob: JobFactory = (layers) => {
  return {
    schedule: "*/2 * * * *", // Every 2 minutes
    task: async () => {
      const { db: postgresDb, models } = layers.database;
      const { plaidClient, favaClientFactory } = layers.clients;
      const webhookEventModel = new PlaidWebhookEventPostgresModel();
      const plaidSyncService = new PlaidSyncService(
        plaidClient,
        favaClientFactory,
        models,
        postgresDb,
        layers.services.authorization,
      );
      const webhookService = new PlaidWebhookService(
        models,
        postgresDb,
        plaidSyncService,
        favaClientFactory,
        layers.services.authorization,
      );

      // Fetch pending events ready for processing
      const events = await webhookEventModel.getPendingEvents(
        postgresDb,
        50, // Process up to 50 events per run
      );

      if (events.length === 0) {
        jobLogger.debug("No pending webhook events to process");
        return;
      }

      jobLogger.debug("Processing webhook events", { count: events.length });

      let successCount = 0;
      let failureCount = 0;

      const processEvent = async (event: PlaidWebhookEvent) => {
        const taken = await webhookEventModel.markAsProcessing(
          postgresDb,
          event.id,
        );
        // Another processor was faster
        if (taken === false) return;

        try {
          // Process via existing webhook service (handles business logic)
          await withTimeout(
            () =>
              webhookService.handleEvent({
                webhook_type: event.webhookType,
                webhook_code: event.webhookCode,
                item_id: event.itemId,
                rawBody: event.rawBody,
              }),
            EVENT_WAIT_MS,
            `Not done within ${EVENT_WAIT_MS / 1000} s`,
          );

          // Mark as completed
          await webhookEventModel.markAsCompleted(postgresDb, event.id);
          successCount += 1;

          jobLogger.debug("Webhook event processed successfully", {
            eventId: event.id,
            webhookType: event.webhookType,
            webhookCode: event.webhookCode,
          });
        } catch (err) {
          failureCount += 1;
          jobLogger.error("Webhook event processing failed", {
            eventId: event.id,
            webhookType: event.webhookType,
            webhookCode: event.webhookCode,
            error: summarizeHttpError(err),
          });

          // Mark as failed with exponential backoff retry
          await webhookEventModel.markAsFailed(
            postgresDb,
            event.id,
            err as Error,
          );
        }
      };

      // Not `processBatch`, where a slow bank holds up every batch after its own
      const queue = [...events];
      const lane = async () => {
        for (let event = queue.shift(); event; event = queue.shift()) {
          try {
            await processEvent(event);
          } catch (err) {
            // Its state was not saved. It is taken up again later.
            jobLogger.error("Webhook event could not be marked", {
              eventId: event.id,
              error: summarizeHttpError(err),
            });
          }
        }
      };
      await Promise.all(Array.from({ length: LANES }, lane));

      // Use info level only if there were failures (important for monitoring)
      if (failureCount > 0) {
        jobLogger.info("Webhook processing batch completed with failures", {
          total: events.length,
          successCount,
          failureCount,
        });
      } else {
        jobLogger.debug("Webhook processing batch completed", {
          total: events.length,
          successCount,
        });
      }
    },
  };
};
