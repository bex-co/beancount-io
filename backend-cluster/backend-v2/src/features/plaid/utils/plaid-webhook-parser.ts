import { PlaidWebhookRequestSchema } from "../api/rest/plaid-webhook-schemas";
import { logger } from "@/shared/logger";

const parserLogger = logger.child({ module: "plaid-webhook-parser" });

export interface ParsedWebhookEvent {
  webhookType: string;
  webhookCode: string;
  itemId: string;
}

/** A body field's value when it is a string. */
function stringField(
  fields: Record<string, unknown>,
  name: string,
): string | undefined {
  const value = fields[name];
  return typeof value === "string" ? value : undefined;
}

/**
 * Safely parse Plaid webhook event with fallback to "unknown" values
 *
 * This function ensures we never lose webhook data, even if the payload
 * doesn't match our schema. It attempts:
 * 1. Schema validation with Zod
 * 2. Manual field extraction if validation fails
 * 3. Fallback to "unknown" if fields are missing or invalid
 *
 * @param body - Raw webhook request body
 * @returns Parsed event with guaranteed non-null fields
 */
export function safeParseWebhookEvent(body: unknown): ParsedWebhookEvent {
  // Step 1: Try schema validation
  const parseResult = PlaidWebhookRequestSchema.safeParse(body);

  if (parseResult.success) {
    // Schema validation succeeded
    return {
      webhookType: parseResult.data.webhook_type,
      webhookCode: parseResult.data.webhook_code,
      itemId: parseResult.data.item_id,
    };
  }

  // Step 2: Schema validation failed - take each field that is a string
  const fields =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : {};
  const event = {
    webhookType: stringField(fields, "webhook_type"),
    webhookCode: stringField(fields, "webhook_code"),
    itemId: stringField(fields, "item_id"),
  };

  // The line names the webhook and which fields failed, never a value from
  // the rest of the body: a Link webhook carries the session's public token,
  // others a user's account details. A field that is absent is left out.
  parserLogger.warn("Webhook schema validation failed, using fallback", {
    ...event,
    issues: parseResult.error.issues.map(({ path, code }) => ({
      path: path.map(String),
      code,
    })),
  });

  // Step 3: Fall back to "unknown" for each field that is missing
  return {
    webhookType: event.webhookType ?? "unknown",
    webhookCode: event.webhookCode ?? "unknown",
    itemId: event.itemId ?? "unknown",
  };
}
