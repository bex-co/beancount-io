import type { DbExecutor } from "@/drizzle/drizzle";
import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { withTimeout } from "@/shared/with-timeout";
import type {
  IPlaidWebhookEventModel,
  PlaidWebhookEvent,
} from "../data/plaid-webhook-event-model";
import type { IPlaidWebhookService } from "./plaid-webhook-service";

const eventLogger = logger.child({ module: "plaid-webhook-event" });

/**
 * How long to wait for one event: less than the processor's interval, so that
 * one slow bank does not cost the others a run. A sync that takes longer goes on
 * by itself under its bank's lock, and the event's next attempt follows it.
 */
const EVENT_WAIT_MS = 60 * 1000;

/**
 * Work on an event that was taken, and save how it ended: `completed`, or
 * `failed` with its next attempt. Answers whether it was completed, and throws
 * only when that could not be saved.
 */
export async function processWebhookEvent(
  deps: {
    db: DbExecutor;
    events: Pick<IPlaidWebhookEventModel, "markAsCompleted" | "markAsFailed">;
    webhooks: Pick<IPlaidWebhookService, "handleEvent">;
  },
  event: PlaidWebhookEvent,
): Promise<boolean> {
  const { db, events, webhooks } = deps;
  const named = {
    eventId: event.id,
    webhookType: event.webhookType,
    webhookCode: event.webhookCode,
  };
  try {
    await withTimeout(
      () =>
        webhooks.handleEvent({
          webhook_type: event.webhookType,
          webhook_code: event.webhookCode,
          item_id: event.itemId,
          rawBody: event.rawBody,
          isLate: event.attempts >= event.maxAttempts,
        }),
      EVENT_WAIT_MS,
      `Not done within ${EVENT_WAIT_MS / 1000} s`,
    );
    await events.markAsCompleted(db, event.id);
    eventLogger.debug("Webhook event processed successfully", named);
    return true;
  } catch (err) {
    eventLogger.error("Webhook event processing failed", {
      ...named,
      error: summarizeHttpError(err),
    });
    await events.markAsFailed(db, event.id, err as Error);
    return false;
  }
}
