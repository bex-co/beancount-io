import type Router from "@koa/router";
import {
  type DatabaseLayer,
  type ClientFactoryLayer,
  type ServiceLayer,
} from "@/foundation/composition";
import { validatePlaidWebhook } from "@/features/plaid/utils/plaid-webhook-verification";
import { safeParseWebhookEvent } from "@/features/plaid/utils/plaid-webhook-parser";
import { PlaidWebhookService } from "@/features/plaid/service/plaid-webhook-service";
import { clientAddress } from "@/server/client-address";
import { ServiceUnavailableError } from "@/shared/errors";
import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";

const webhookLogger = logger.child({ module: "plaid-webhook-handler" });

/**
 * Fast webhook receiver following Plaid best practices:
 *
 * 1. Verify signature (Plaid-Verification header); refuse unsigned requests,
 *    and answer 503 when the signature cannot be checked yet
 * 2. Store raw event in database (idempotent)
 * 3. Return 200 quickly (< 10 seconds)
 * 4. Let scheduled job process asynchronously
 *
 * This ensures we never lose webhooks and can handle them reliably
 * even during high load or service interruptions.
 */
export function setPlaidWebhookHandler(
  router: Router,
  layers: {
    database: DatabaseLayer;
    clients: ClientFactoryLayer;
    services: Pick<ServiceLayer, "plaidSync" | "authorization">;
  },
): void {
  const webhookService = new PlaidWebhookService(
    layers.database.models,
    layers.database.db,
    layers.services.plaidSync,
    layers.clients.favaClientFactory,
    layers.services.authorization,
  );

  router.post("/api/plaid/webhook", async (ctx) => {
    // Step 1: Verify the Plaid-Verification signature. A request without a
    // valid one is not a Plaid event: refuse it with 401 and store nothing.
    // Storing it queued anyone's unsigned posts ahead of real events (w0/052).
    //
    // Plaid retries a non-2xx answer for up to 24 hours, except a 4xx other
    // than 408, 425 or 429, which it treats as permanent
    // (https://plaid.com/docs/api/webhooks/). So 401 is kept for a refusal
    // about the request itself; when Plaid's key endpoint could not be asked
    // for the key, answer 503 so Plaid delivers the event again.
    //
    // Plaid's body hash covers the bytes it sent, so hash the raw body the
    // body parser kept. Without one, re-serialize the parsed body in Plaid's
    // two-space format, which matches what Plaid sends in the usual case.
    const signedBody =
      typeof ctx.request.rawBody === "string"
        ? ctx.request.rawBody
        : JSON.stringify(ctx.request.body, null, 2);
    try {
      await validatePlaidWebhook(
        layers.clients.plaidClient,
        ctx.headers["plaid-verification"] as string | undefined,
        signedBody,
      );
    } catch (err) {
      const keyUnavailable = err instanceof ServiceUnavailableError;
      webhookLogger.warn(
        keyUnavailable
          ? "Plaid webhook deferred: verification key unavailable"
          : "Plaid webhook refused: verification failed",
        {
          address: clientAddress(ctx),
          error: err instanceof Error ? err.message : String(err),
        },
      );
      ctx.status = keyUnavailable ? 503 : 401;
      ctx.body = { received: false };
      return;
    }

    // Step 2: Safely parse event structure (fallback to "unknown"). A verified
    // body that cannot be parsed is still stored, for debugging.
    const rawBody = JSON.stringify(ctx.request.body);
    let webhookType = "unknown";
    let webhookCode = "unknown";
    let itemId = "unknown";
    try {
      ({ webhookType, webhookCode, itemId } = safeParseWebhookEvent(
        ctx.request.body,
      ));
    } catch (err) {
      webhookLogger.error("Webhook parse failed", {
        error: summarizeHttpError(err),
      });
    }

    // Step 3: Store the verified event (ID auto-generated), retrying once.
    await webhookService.recordEvent({
      webhookType,
      webhookCode,
      itemId,
      rawBody,
    });

    // Step 4: Return 200 (< 10 seconds)
    ctx.status = 200;
    ctx.body = { received: true };
  });

  router.get("/api/plaid/test_webhook", async (ctx) => {
    ctx.status = 200;
    ctx.body = { received: true };
  });
}
