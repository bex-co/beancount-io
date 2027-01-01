import type { InferSelectModel } from "drizzle-orm";
import { type DbExecutor } from "@/drizzle/drizzle";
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
 * user has signed in again, for the sync that the bank then needs
 * (`utils/mark-bank-repaired.ts`).
 */
export const BANK_REPAIRED = {
  webhookType: "TRANSACTIONS",
  webhookCode: "BANK_REPAIRED",
} as const;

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
