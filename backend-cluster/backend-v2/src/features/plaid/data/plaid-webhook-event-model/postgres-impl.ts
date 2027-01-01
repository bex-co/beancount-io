import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  not,
  notExists,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { plaidWebhookEvents } from "./schema";
import {
  ACCESS_NEWS,
  ACCESS_NEWS_RETENTION_DAYS,
  ACCESS_REVOKED,
  BANK_REPAIRED,
  GIVEN_UP_RETENTION_DAYS,
  type PlaidWebhookEvent,
  type CreatePlaidWebhookEventInput,
  type PlaidWebhookEventStatus,
  type IPlaidWebhookEventModel,
} from "./types";
import { BankStateUnknownError } from "../../utils/plaid-error";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { prefixedNanoidBase58 } from "@/shared/nanoid-base58";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long an event may be in `processing` (ADR 028, D3). The processor gives
 * one a minute, so whoever took this one has stopped.
 */
const INTERRUPTED_AFTER_MS = 15 * 60 * 1000;

/** How old interrupted news about a bank may be and still be applied. */
const BANK_NEWS_MS = DAY_MS;

/** The longest wait between two attempts at an event that is not given up. */
const LONGEST_BACKOFF_MINUTES = 24 * 60;

const older = alias(plaidWebhookEvents, "older");
type Events = typeof plaidWebhookEvents | typeof older;

/** An event that has failed as often as it may (see {@link ACCESS_REVOKED}). */
const isGivenUp = (events: Events) =>
  and(
    eq(events.status, "failed"),
    gte(events.attempts, events.maxAttempts),
    notInArray(events.webhookCode, [...ACCESS_REVOKED]),
  )!;

/** An event that waits, is being worked on or will be tried again. */
const isUnfinished = (events: Events) =>
  and(ne(events.status, "completed"), not(isGivenUp(events)));

/** An event that says how a bank's access stands, so the last one counts. */
const isBankNews = (events: Events) =>
  and(
    eq(events.webhookType, "ITEM"),
    notInArray(events.webhookCode, [...ACCESS_REVOKED]),
  )!;

/** An event that says when a bank's access ends (see {@link ACCESS_NEWS}). */
const isAccessNews = and(
  eq(plaidWebhookEvents.webhookType, "ITEM"),
  inArray(plaidWebhookEvents.webhookCode, [...ACCESS_NEWS]),
)!;

/**
 * An event that the processor may take now.
 *
 * News about one bank is applied in the order in which it came in, so each waits
 * until the one before it is over. That is the only order there is: Plaid's
 * messages carry neither a time nor a number, it retries each on its own for up
 * to 24 hours, and it guarantees no order
 * (https://plaid.com/docs/api/webhooks/). Waiting, rather than leaving an older
 * one out, needs no rule for what each kind of news overrides.
 */
const isDue = (db: PostgresJsDatabase, now: Date): SQL | undefined =>
  and(
    inArray(plaidWebhookEvents.status, ["pending", "failed"]),
    isUnfinished(plaidWebhookEvents),
    or(
      isNull(plaidWebhookEvents.nextRetryAt),
      lte(plaidWebhookEvents.nextRetryAt, now),
    ),
    or(
      not(isBankNews(plaidWebhookEvents)),
      notExists(
        db
          .select({ id: older.id })
          .from(older)
          .where(
            and(
              eq(older.itemId, plaidWebhookEvents.itemId),
              lt(older.createdAt, plaidWebhookEvents.createdAt),
              isBankNews(older),
              isUnfinished(older),
            ),
          ),
      ),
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
      .where(isDue(db, now))
      .orderBy(plaidWebhookEvents.itemId, plaidWebhookEvents.createdAt)
      .as("turns");
    return db.select().from(turns).orderBy(turns.createdAt).limit(limit);
  }

  /**
   * Return to `pending` what a processor left in `processing` when it stopped.
   * That counts as an attempt: an event that stops the process each time must
   * not do so for ever. News about a bank of more than a day ago is given up,
   * because the bank's sign-in may have changed since.
   */
  private async returnInterruptedEvents(
    db: PostgresJsDatabase,
    now: Date,
  ): Promise<void> {
    const before = (ms: number) => new Date(now.getTime() - ms);
    const { attempts, maxAttempts, createdAt } = plaidWebhookEvents;
    const isOldNews = and(
      isBankNews(plaidWebhookEvents),
      lte(createdAt, before(BANK_NEWS_MS)),
    );
    const counted = sql`CASE WHEN ${isOldNews} THEN ${maxAttempts} ELSE ${attempts} + 1 END`;
    await db
      .update(plaidWebhookEvents)
      .set({
        status: sql`CASE WHEN ${counted} < ${maxAttempts} THEN 'pending' ELSE 'failed' END`,
        attempts: counted,
        nextRetryAt: null,
        errorMessage: "Processing was interrupted",
        updatedAt: now,
      })
      .where(
        and(
          eq(plaidWebhookEvents.status, "processing"),
          lt(plaidWebhookEvents.updatedAt, before(INTERRUPTED_AFTER_MS)),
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
      .where(and(eq(plaidWebhookEvents.id, id), isDue(db, now)))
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
   * Finish, without applying it, the news about a bank that came in before
   * `before`, when Plaid itself has answered since.
   */
  async supersede(
    db: PostgresJsDatabase,
    itemId: string,
    webhookCodes: readonly string[],
    before: Date,
  ): Promise<void> {
    const now = new Date();
    await db
      .update(plaidWebhookEvents)
      .set({
        status: "completed",
        errorMessage: "Not applied: the bank was repaired since",
        processedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(plaidWebhookEvents.itemId, itemId),
          inArray(plaidWebhookEvents.webhookCode, [...webhookCodes]),
          lt(plaidWebhookEvents.createdAt, before),
          isBankNews(plaidWebhookEvents),
          isUnfinished(plaidWebhookEvents),
        ),
      );
  }

  /** What Plaid has notified about when a bank's access ends, oldest first. */
  async getAccessNews(
    db: PostgresJsDatabase,
    itemId: string,
  ): Promise<PlaidWebhookEvent[]> {
    return db
      .select()
      .from(plaidWebhookEvents)
      .where(and(eq(plaidWebhookEvents.itemId, itemId), isAccessNews))
      .orderBy(asc(plaidWebhookEvents.createdAt));
  }

  /**
   * Forget that news when it came in before `before`, also where it still waits
   * to be applied: the access was renewed since.
   */
  async deleteAccessNews(
    db: PostgresJsDatabase,
    itemId: string,
    before: Date,
  ): Promise<void> {
    await db
      .delete(plaidWebhookEvents)
      .where(
        and(
          eq(plaidWebhookEvents.itemId, itemId),
          lt(plaidWebhookEvents.createdAt, before),
          isAccessNews,
        ),
      );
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
   * Handle processing failure with exponential backoff. An attempt at which Plaid
   * could not be asked whether the bank works does not count towards the last one,
   * so the event is tried until Plaid answers.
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
    const backoffMinutes = Math.min(
      Math.pow(2, newAttempts),
      LONGEST_BACKOFF_MINUTES,
    );
    const nextRetryAt = new Date(Date.now() + backoffMinutes * 60 * 1000);

    const maxAttempts =
      event.maxAttempts + (error instanceof BankStateUnknownError ? 1 : 0);
    const isFinalFailure =
      newAttempts >= maxAttempts &&
      !ACCESS_REVOKED.some((code) => code === event.webhookCode);

    // Bounded, and without the values of a failed query.
    const { message, cause } = summarizeHttpError(error);

    await db
      .update(plaidWebhookEvents)
      .set({
        status: "failed",
        attempts: newAttempts,
        maxAttempts,
        nextRetryAt: isFinalFailure ? null : nextRetryAt,
        errorMessage: cause?.message ? `${message}: ${cause.message}` : message,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(plaidWebhookEvents.id, id),
          // Not when it was superseded meanwhile.
          eq(plaidWebhookEvents.status, "processing"),
        ),
      );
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
   * Delete the events that are over, so that neither the table nor Plaid's raw
   * messages in it are kept for ever: those completed before `olderThan`, those
   * given up more than {@link GIVEN_UP_RETENTION_DAYS} days ago, and completed
   * news of when a bank's access ends after {@link ACCESS_NEWS_RETENTION_DAYS}.
   *
   * @returns Number of deleted events
   */
  async deleteCompletedEvents(
    db: PostgresJsDatabase,
    olderThan: Date,
  ): Promise<number> {
    const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
    const result = await db
      .delete(plaidWebhookEvents)
      .where(
        or(
          and(
            eq(plaidWebhookEvents.status, "completed"),
            lt(plaidWebhookEvents.processedAt, olderThan),
            or(
              not(isAccessNews),
              lt(
                plaidWebhookEvents.processedAt,
                daysAgo(ACCESS_NEWS_RETENTION_DAYS),
              ),
            ),
          ),
          and(
            isGivenUp(plaidWebhookEvents),
            lt(plaidWebhookEvents.updatedAt, daysAgo(GIVEN_UP_RETENTION_DAYS)),
          ),
        ),
      )
      .returning({ id: plaidWebhookEvents.id });

    return result.length;
  }
}
