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

/*
 * The rules for each kind of event. `postgres-impl.ts` applies them, and the
 * constants below say why.
 *
 * | Kind                                    | Waits for      | Tried         | If a restart cut it off | Kept once applied |
 * | --------------------------------------- | -------------- | ------------- | ----------------------- | ----------------- |
 * | Access taken away (ACCESS_REVOKED)      | nothing        | until applied | tried, however old      | 3 days            |
 * | The bank has an error (BANK_ERRORS)     | the older news | until applied | tried, however old      | 3 days            |
 * | The bank is repaired (LOGIN_REPAIRED)   | the older news | until applied | tried, however old      | 3 days            |
 * | When its access ends (ACCESS_NEWS)      | the older news | five times    | tried for a day         | 14 days           |
 * | Other news about the bank               | the older news | five times    | tried for a day         | 3 days            |
 * | Our own sync of a bank (BANK_REPAIRED)  | nothing        | until applied | tried, however old      | 3 days            |
 * | New transactions                        | nothing        | five times    | tried, however old      | 3 days            |
 * | The same bank ended (SAME_BANK_ENDED)   | nothing        | never         | cannot be               | 3 days            |
 *
 * - News about a bank is every ITEM event but ACCESS_REVOKED. The older news is
 *   what came in before, until it is applied or has used its five attempts.
 * - After a failed attempt an event waits 2, 4, 8 and 16 minutes, and so on up to
 *   a day. An attempt that was cut off counts as well.
 * - An event that has used its five attempts holds up no other: later news about
 *   its bank goes on, and in a run its turn comes after everyone else's. It is
 *   then given up, or tried until applied. Some can never be applied, as when the
 *   user is no longer an administrator of the ledger: they are tried once a day.
 * - Later news may have been applied before such an event. So every attempt at a
 *   bank's error, and each at a repair after its fifth, asks Plaid how the bank is
 *   now and goes by the answer.
 * - What was given up is kept for 14 days after its last attempt. What is tried
 *   until applied stays until it is, or until its bank is removed.
 */

/**
 * The one event to process that Plaid does not send: this server queues it when a
 * bank's user has signed in again, or when Plaid finds no error in a bank that it
 * has reported one for, for the sync that the bank then needs
 * (`utils/mark-bank-repaired.ts`). It also queues it for a bank that only Plaid can
 * mend, where it fails until Plaid answers the sync again (w31-routine/773).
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
 * No notification, but our own note, which nothing processes: this server has ended
 * the same user's connection to the same bank on another ledger. The bank may then
 * take back the access of this one too, and Plaid may report it with the first of
 * ACCESS_REVOKED, as if the user had asked for it (`utils/same-bank.ts`).
 */
export const SAME_BANK_ENDED = {
  webhookType: "ITEM",
  webhookCode: "SAME_BANK_ENDED",
} as const;

/**
 * How long that note counts. Plaid's OAuth guide names 24 to 48 hours until it
 * notices that access was taken back at a bank, and a notification is repeated for
 * up to 24.
 *
 * @see https://plaid.com/docs/link/oauth/
 */
export const SAME_BANK_ENDED_DAYS = 3;

/**
 * Plaid's word that a bank has an error. Applying one asks Plaid how the bank is
 * now, so it does no harm late or after newer news. Plaid sends it once, and a bank
 * whose error was given up would be shown as active for ever (w31-routine/769).
 */
export const BANK_ERRORS = ["ERROR", "ITEM_LOGIN_REQUIRED"] as const;

/**
 * Plaid's word that a bank works again, after a sign-in outside this app's window.
 * Plaid sends it once, and a bank whose repair was given up would ask its user for
 * a sign-in that it does not need, and refuse to sync until then (w31-routine/770).
 */
export const LOGIN_REPAIRED = "LOGIN_REPAIRED";

/**
 * The events that are never given up. The sync of a repaired bank is one because
 * it shows whether the bank works: word of a repair can be an old one too.
 */
export const TRIED_UNTIL_APPLIED: readonly string[] = [
  ...ACCESS_REVOKED,
  ...BANK_ERRORS,
  LOGIN_REPAIRED,
  BANK_REPAIRED.webhookCode,
];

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
  hasBankRepaired(db: DbExecutor, itemId: string): Promise<boolean>;
  supersede(
    db: DbExecutor,
    itemId: string,
    webhookCodes: readonly string[],
    before: Date,
  ): Promise<void>;
  getAccessNews(db: DbExecutor, itemId: string): Promise<PlaidWebhookEvent[]>;
  rememberSameBankEnded(db: DbExecutor, itemIds: string[]): Promise<void>;
  hasSameBankEnded(db: DbExecutor, itemId: string): Promise<boolean>;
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
