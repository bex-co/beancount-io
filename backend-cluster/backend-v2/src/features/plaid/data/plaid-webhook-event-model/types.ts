import type { InferSelectModel } from "drizzle-orm";
import { type DbExecutor } from "@/drizzle/drizzle";
import { PLAID_WARNINGS } from "../plaid-item-model/types";
import type { plaidWebhookEvents } from "./schema";

export type PlaidWebhookEvent = InferSelectModel<typeof plaidWebhookEvents>;

export type PlaidWebhookEventStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed";

export interface CreatePlaidWebhookEventInput {
  webhookType: string;
  webhookCode: string;
  itemId: string;
  rawBody: string;
  /** Not to be processed before this time. */
  nextRetryAt?: Date;
}

/**
 * The one event that Plaid does not send: this server queues it when a bank's
 * user has signed in again, or when Plaid finds no error in a bank that it has
 * reported one for, for the sync that the bank then needs
 * (`utils/mark-bank-repaired.ts`).
 */
export const BANK_REPAIRED = {
  webhookType: "TRANSACTIONS",
  webhookCode: "BANK_REPAIRED",
} as const;

/**
 * Plaid's word that a user has taken access away, so data of theirs must go. Such
 * an event is never old news: it waits for no other, and it is tried until it has
 * been applied. A bank that is removed although its user has given access again
 * can be connected again; data that stays is seen by nobody.
 */
export const ACCESS_REVOKED = [
  "USER_PERMISSION_REVOKED",
  "USER_ACCOUNT_REVOKED",
] as const;

/**
 * What Plaid notifies about when a bank's access ends: its warnings, and that the
 * user has changed the time at the bank. While the Item shows an error these are
 * all that remembers a warning (`utils/bank-warning.ts`).
 */
export const ACCESS_NEWS = [...PLAID_WARNINGS, "CONSENT_UPDATED"] as const;

/** How long those are kept: Plaid warns seven days before the access ends. */
export const ACCESS_NEWS_RETENTION_DAYS = 14;

/**
 * How long an event that was given up is kept to look into, Plaid's raw message
 * included: as long as Plaid's own dashboard shows what it has sent.
 *
 * @see https://plaid.com/docs/account/activity/
 */
export const GIVEN_UP_RETENTION_DAYS = 14;

export interface IPlaidWebhookEventModel {
  create(
    db: DbExecutor,
    input: CreatePlaidWebhookEventInput,
  ): Promise<PlaidWebhookEvent>;
  getById(db: DbExecutor, id: string): Promise<PlaidWebhookEvent>;
  getPendingEvents(
    db: DbExecutor,
    limit?: number,
  ): Promise<PlaidWebhookEvent[]>;
  markAsProcessing(db: DbExecutor, id: string): Promise<boolean>;
  takeBankRepaired(
    db: DbExecutor,
    itemId: string,
  ): Promise<PlaidWebhookEvent[]>;
  supersede(
    db: DbExecutor,
    itemId: string,
    webhookCodes: readonly string[],
    before: Date,
  ): Promise<void>;
  getAccessNews(db: DbExecutor, itemId: string): Promise<PlaidWebhookEvent[]>;
  deleteAccessNews(db: DbExecutor, itemId: string, before: Date): Promise<void>;
  markAsCompleted(db: DbExecutor, id: string): Promise<void>;
  markAsFailed(db: DbExecutor, id: string, error: Error): Promise<void>;
  getByItemId(
    db: DbExecutor,
    itemId: string,
    limit?: number,
  ): Promise<PlaidWebhookEvent[]>;
  getByStatus(
    db: DbExecutor,
    status: PlaidWebhookEventStatus,
    limit?: number,
  ): Promise<PlaidWebhookEvent[]>;
  delete(db: DbExecutor, id: string): Promise<void>;
  deleteCompletedEvents(db: DbExecutor, olderThan: Date): Promise<number>;
}
