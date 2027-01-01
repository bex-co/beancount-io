import {
  and,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { plaidWebhookEvents } from "./schema";
import {
  BANK_REPAIRED,
  type PlaidWebhookEvent,
  type CreatePlaidWebhookEventInput,
  type PlaidWebhookEventStatus,
  type IPlaidWebhookEventModel,
} from "./types";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { prefixedNanoidBase58 } from "@/shared/nanoid-base58";

/**
 * How long an event may be in `processing` (ADR 028, D3). The processor gives
 * one a minute, so whoever took this one has stopped.
 */
const INTERRUPTED_AFTER_MS = 15 * 60 * 1000;

/** How old an interrupted ITEM event may be and still be applied. */
const ITEM_NEWS_MS = 24 * 60 * 60 * 1000;

/** An event that the processor may take now. */
const isDue = (now: Date): SQL | undefined =>
  and(
    inArray(plaidWebhookEvents.status, ["pending", "failed"]),
    lt(plaidWebhookEvents.attempts, plaidWebhookEvents.maxAttempts),
    or(
      isNull(plaidWebhookEvents.nextRetryAt),
      lte(plaidWebhookEvents.nextRetryAt, now),
    ),
  );

export class PlaidWebhookEventPostgresModel implements IPlaidWebhookEventModel {
  /**
   * Create a new webhook event (idempotent - ignores duplicates)
   *
   * ID is auto-generated using prefixed nanoid (pwe_*)
   *
   * @param db - Database instance
   * @param input - Webhook event data
   * @returns Created webhook event
   */
  async create(
    db: PostgresJsDatabase,
    input: CreatePlaidWebhookEventInput,
  ): Promise<PlaidWebhookEvent> {
    // Auto-generate ID with prefix
    const id = prefixedNanoidBase58("pwe_");

    const [event] = await db
      .insert(plaidWebhookEvents)
      .values({
        ...input,
        id,
        status: "pending",
        attempts: 0,
        maxAttempts: 5,
        receivedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoNothing() // Idempotent - ignore duplicates
      .returning();

    if (!event) {
      // Event already exists, fetch it
      return this.getById(db, id);
    }

    return event;
  }

  /**
   * Get event by ID
   */
  async getById(
    db: PostgresJsDatabase,
    id: string,
  ): Promise<PlaidWebhookEvent> {
    const [event] = await db
      .select()
      .from(plaidWebhookEvents)
      .where(eq(plaidWebhookEvents.id, id))
      .limit(1);

    if (!event) {
      throw new Error(`Webhook event not found: ${id}`);
    }

    return event;
  }

  /**
   * The events to process now, oldest first: those `pending`, those `failed`
   * whose next attempt is due, and those a stopped processor left behind. Each
   * bank has one turn, its oldest event, so one with a long queue does not keep
   * the others out, and a run syncs no bank twice at once.
   */
  async getPendingEvents(
    db: PostgresJsDatabase,
    limit = 50,
  ): Promise<PlaidWebhookEvent[]> {
    const now = new Date();
    await this.returnInterruptedEvents(db, now);

    const turns = db
      .selectDistinctOn([plaidWebhookEvents.itemId])
      .from(plaidWebhookEvents)
      .where(isDue(now))
      .orderBy(plaidWebhookEvents.itemId, plaidWebhookEvents.createdAt)
      .as("turns");
    return db.select().from(turns).orderBy(turns.createdAt).limit(limit);
  }

  /**
   * Return to `pending` what a processor left in `processing` when it stopped.
   * That counts as an attempt: an event that stops the process each time must
   * not do so for ever. An ITEM event of more than a day ago is left alone,
   * because the bank's sign-in may have changed since.
   */
  private async returnInterruptedEvents(
    db: PostgresJsDatabase,
    now: Date,
  ): Promise<void> {
    const before = (ms: number) => new Date(now.getTime() - ms);
    await db
      .update(plaidWebhookEvents)
      .set({
        status: sql`CASE WHEN ${plaidWebhookEvents.attempts} + 1 < ${plaidWebhookEvents.maxAttempts} THEN 'pending' ELSE 'failed' END`,
        attempts: sql`${plaidWebhookEvents.attempts} + 1`,
        nextRetryAt: null,
        errorMessage: "Processing was interrupted",
        updatedAt: now,
      })
      .where(
        and(
          eq(plaidWebhookEvents.status, "processing"),
          lt(plaidWebhookEvents.updatedAt, before(INTERRUPTED_AFTER_MS)),
          or(
            eq(plaidWebhookEvents.webhookType, "TRANSACTIONS"),
            gt(plaidWebhookEvents.createdAt, before(ITEM_NEWS_MS)),
          ),
        ),
      );
  }

  /**
   * Take an event that is due, by setting it to `processing`. False when it no
   * longer is, because another processor took it first.
   */
  async markAsProcessing(db: PostgresJsDatabase, id: string): Promise<boolean> {
    const now = new Date();
    const taken = await db
      .update(plaidWebhookEvents)
      .set({ status: "processing", updatedAt: now })
      .where(and(eq(plaidWebhookEvents.id, id), isDue(now)))
      .returning({ id: plaidWebhookEvents.id });
    return taken.length === 1;
  }

  /**
   * Take the sync that a repaired bank waits for, also before its time has come.
   * One that was tried already is `failed` and keeps its backoff.
   */
  async takeBankRepaired(
    db: PostgresJsDatabase,
    itemId: string,
  ): Promise<PlaidWebhookEvent[]> {
    return db
      .update(plaidWebhookEvents)
      .set({ status: "processing", updatedAt: new Date() })
      .where(
        and(
          eq(plaidWebhookEvents.itemId, itemId),
          eq(plaidWebhookEvents.webhookType, BANK_REPAIRED.webhookType),
          eq(plaidWebhookEvents.webhookCode, BANK_REPAIRED.webhookCode),
          eq(plaidWebhookEvents.status, "pending"),
        ),
      )
      .returning();
  }

  /**
   * Update event status to 'completed'
   */
  async markAsCompleted(db: PostgresJsDatabase, id: string): Promise<void> {
    await db
      .update(plaidWebhookEvents)
      .set({
        status: "completed",
        processedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(plaidWebhookEvents.id, id));
  }

  /**
   * Handle processing failure with exponential backoff
   */
  async markAsFailed(
    db: PostgresJsDatabase,
    id: string,
    error: Error,
  ): Promise<void> {
    const event = await this.getById(db, id);
    const newAttempts = event.attempts + 1;

    // Calculate next retry time with exponential backoff: 2, 4, 8 and 16
    // minutes with the default of five attempts
    const backoffMinutes = Math.pow(2, newAttempts);
    const nextRetryAt = new Date(Date.now() + backoffMinutes * 60 * 1000);

    const isFinalFailure = newAttempts >= event.maxAttempts;

    // Bounded, and without the values of a failed query.
    const { message, cause } = summarizeHttpError(error);

    await db
      .update(plaidWebhookEvents)
      .set({
        status: "failed",
        attempts: newAttempts,
        nextRetryAt: isFinalFailure ? null : nextRetryAt,
        errorMessage: cause?.message ? `${message}: ${cause.message}` : message,
        updatedAt: new Date(),
      })
      .where(eq(plaidWebhookEvents.id, id));
  }

  /**
   * Get events by item ID (for debugging)
   */
  async getByItemId(
    db: PostgresJsDatabase,
    itemId: string,
    limit = 100,
  ): Promise<PlaidWebhookEvent[]> {
    return db
      .select()
      .from(plaidWebhookEvents)
      .where(eq(plaidWebhookEvents.itemId, itemId))
      .orderBy(sql`${plaidWebhookEvents.createdAt} DESC`)
      .limit(limit);
  }

  /**
   * Get events by status (for monitoring)
   */
  async getByStatus(
    db: PostgresJsDatabase,
    status: PlaidWebhookEventStatus,
    limit = 100,
  ): Promise<PlaidWebhookEvent[]> {
    return db
      .select()
      .from(plaidWebhookEvents)
      .where(eq(plaidWebhookEvents.status, status))
      .orderBy(sql`${plaidWebhookEvents.createdAt} DESC`)
      .limit(limit);
  }

  async delete(db: PostgresJsDatabase, id: string): Promise<void> {
    await db.delete(plaidWebhookEvents).where(eq(plaidWebhookEvents.id, id));
  }

  /**
   * Delete completed webhook events older than the specified date
   *
   * Use this for cleanup to prevent the webhook events table from growing indefinitely.
   * Recommended: Delete events older than 30-90 days.
   *
   * @param db - Database instance
   * @param olderThan - Delete events completed before this date
   * @returns Number of deleted events
   */
  async deleteCompletedEvents(
    db: PostgresJsDatabase,
    olderThan: Date,
  ): Promise<number> {
    const result = await db
      .delete(plaidWebhookEvents)
      .where(
        and(
          eq(plaidWebhookEvents.status, "completed"),
          sql`${plaidWebhookEvents.processedAt} < ${olderThan}`,
        ),
      )
      .returning({ id: plaidWebhookEvents.id });

    return result.length;
  }
}
