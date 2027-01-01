import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { withTimeout } from "@/shared/with-timeout";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import { PlaidWebhookEventPostgresModel } from "../data/plaid-webhook-event-model";
import {
  ACCESS_REVOKED,
  BANK_REPAIRED,
  LOGIN_REPAIRED,
} from "../data/plaid-webhook-event-model/types";
import type {
  CreatePlaidWebhookEventInput,
  PlaidWebhookEvent,
} from "../data/plaid-webhook-event-model";
import { readStringField } from "../utils/plaid-webhook-body";
import type { PlaidWebhookRequest } from "../utils/plaid-webhook-schemas";
import type { IPlaidSyncService } from "./plaid-sync-service";
import {
  AUTHORIZATION_ACTIONS,
  bankConnectionResource,
  plaidBackgroundPrincipal,
  type IAuthorizationService,
} from "@/server/api/authorization";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import { unwrapFavaResponse } from "@/foundation/fava";
import {
  DomainError,
  ErrorCategory,
  ServiceUnavailableError,
} from "@/shared/errors";
import type { PlaidItem } from "../data/plaid-item-model/types";
import {
  accessEndsAt,
  itemWarningUpdate,
  updateBankWarning,
} from "../utils/bank-warning";
import {
  keepBankActive,
  markBankRepaired,
  markBankStopped,
  supersedeOlderNews,
} from "../utils/mark-bank-repaired";
import { ENDED_ELSEWHERE, isEndedElsewhere } from "../utils/same-bank";
import { processWebhookEvent } from "./process-webhook-event";
import {
  BankConnectionEndedError,
  BankLinkUnreadableError,
  BankLoginRequiredError,
} from "../utils/plaid-error";

const webhookLogger = logger.child({ module: "plaid-webhook-service" });

/**
 * How long a user who has reconnected a bank waits for what it missed. Plaid's
 * calls give up after 5 seconds each, so this shows a sync that fails as well.
 */
const RECONNECT_WAIT_MS = 15 * 1000;

type StoredWebhook = PlaidWebhookRequest & {
  /** It has used its attempts, so later news may have been applied before it. */
  isLate?: boolean;
};

export interface IPlaidWebhookService {
  handleEvent(event: StoredWebhook): Promise<void>;
  syncRepairedBank(itemId: string): Promise<void>;
  recordEvent(
    input: CreatePlaidWebhookEventInput,
  ): Promise<PlaidWebhookEvent | null>;
}

export class PlaidWebhookService implements IPlaidWebhookService {
  constructor(
    private readonly models: Pick<IModels, "plaidItem" | "plaidAccount">,
    private readonly db: DbExecutor,
    private readonly plaidSyncService: IPlaidSyncService,
    private readonly favaClientFactory: IFavaClientFactory,
    private readonly authorization: IAuthorizationService,
  ) {}

  /**
   * Store a verified webhook payload for asynchronous processing. Retries the
   * insert once; a store that keeps failing is logged and reported as lost
   * (null) so the receiver can still answer 200 — Plaid retries its own
   * deliveries.
   */
  async recordEvent(
    input: CreatePlaidWebhookEventInput,
  ): Promise<PlaidWebhookEvent | null> {
    const eventModel = new PlaidWebhookEventPostgresModel();
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const event = await eventModel.create(this.db, input);
        webhookLogger.debug("Webhook received and queued", {
          eventId: event.id,
          webhookType: input.webhookType,
          webhookCode: input.webhookCode,
          itemId: input.itemId,
        });
        return event;
      } catch (err) {
        webhookLogger.error("Webhook storage failed", {
          error: summarizeHttpError(err),
          attempt,
          webhookType: input.webhookType,
          webhookCode: input.webhookCode,
          itemId: input.itemId,
        });
      }
    }
    return null;
  }

  /**
   * Sync a repaired bank now rather than with the processor's next run, when
   * that sync still waits. It never fails: a sync that does is tried again like
   * any other event, and one that takes longer goes on without its caller.
   */
  async syncRepairedBank(itemId: string): Promise<void> {
    const events = new PlaidWebhookEventPostgresModel();
    try {
      await withTimeout(async () => {
        for (const event of await events.takeBankRepaired(this.db, itemId))
          await processWebhookEvent(
            { db: this.db, events, webhooks: this },
            event,
          );
      }, RECONNECT_WAIT_MS);
    } catch (err) {
      webhookLogger.warn("Not waiting for the sync of a repaired bank", {
        itemId,
        error: summarizeHttpError(err),
      });
    }
  }

  /**
   * Whether the notification may change the bank. Most need what an
   * administrator of the ledger may do, of the user who linked the bank. Those
   * with which that user takes our access away need only that the bank is theirs:
   * they remove the data also when the user has lost the role, or when the
   * ledger or the user is gone (w31-routine/764).
   */
  private async authorizeItemWebhook(
    item: PlaidItem,
    webhookCode: string,
  ): Promise<void> {
    const revokesAccess = ACCESS_REVOKED.some((code) => code === webhookCode);
    let ledgerId: string;
    try {
      const ledger = await unwrapFavaResponse(
        this.favaClientFactory
          .getAdminClient()
          .admin.getLedgerByRepoId(item.ledgerRepoId),
        "resolve webhook bank ledger",
      );
      ledgerId = ledger.full_name;
    } catch (error) {
      const isGone =
        error instanceof DomainError &&
        error.category === ErrorCategory.NOT_FOUND;
      if (!revokesAccess || !isGone) {
        webhookLogger.error("Webhook bank ledger source unavailable", {
          itemId: item.id,
          ledgerRepoId: item.ledgerRepoId,
          error: summarizeHttpError(error),
        });
        throw new ServiceUnavailableError("Bank ledger source");
      }
      // Only for the audit event: nothing is asked of the ledger.
      ledgerId = String(item.ledgerRepoId);
    }

    await this.authorization.authorizeOrThrow({
      principal: plaidBackgroundPrincipal(item.userId, "plaid_webhook"),
      action: revokesAccess
        ? AUTHORIZATION_ACTIONS.BANK_WEBHOOK_ACCESS_REVOKE
        : AUTHORIZATION_ACTIONS.BANK_WEBHOOK_ITEM_APPLY,
      resource: bankConnectionResource(ledgerId, item.id),
    });
  }

  async handleEvent(event: StoredWebhook): Promise<void> {
    const { webhook_type, webhook_code, item_id } = event;

    webhookLogger.info("Processing Plaid webhook event", {
      webhook_type,
      webhook_code,
      item_id,
    });

    switch (webhook_type) {
      case "TRANSACTIONS":
        await this.handleTransactionsWebhook(event);
        break;
      case "ITEM":
        await this.handleItemWebhook(event);
        break;
      default:
        webhookLogger.warn("Unhandled webhook type", {
          webhook_type,
          webhook_code,
          item_id,
        });
    }
  }

  private async handleTransactionsWebhook(
    event: PlaidWebhookRequest,
  ): Promise<void> {
    const { webhook_code, item_id } = event;

    const item = await this.models.plaidItem.getByItemId(this.db, item_id);
    if (!item) {
      webhookLogger.warn("TRANSACTIONS webhook for unknown Item", { item_id });
      return;
    }

    switch (webhook_code) {
      case "SYNC_UPDATES_AVAILABLE":
      case "DEFAULT_UPDATE":
      case "INITIAL_UPDATE":
      case "HISTORICAL_UPDATE":
      case "TRANSACTIONS_REMOVED":
      case BANK_REPAIRED.webhookCode: {
        webhookLogger.info("Transaction updates available, triggering sync", {
          item_id,
          userId: item.userId,
          webhook_code,
        });
        await this.syncItem(item, webhook_code);
        break;
      }

      default:
        webhookLogger.warn("Unhandled TRANSACTIONS webhook code", {
          webhook_code,
          item_id,
        });
    }
  }

  /**
   * Sync a bank, and fail when the sync does, so that the event is tried again
   * (ADR 028, D3). Not when a repeat cannot help: the bank waits for its user, or
   * this server cannot read its token. A bank that waits for Plaid is asked about
   * again by the one sync that this server has queued for it, and by no other.
   */
  private async syncItem(item: PlaidItem, webhookCode: string): Promise<void> {
    try {
      await this.plaidSyncService.syncItemTransactionsInBackground(
        plaidBackgroundPrincipal(item.userId, "plaid_webhook"),
        item.id,
      );
    } catch (err) {
      const isOver =
        err instanceof BankConnectionEndedError
          ? !err.isAskedAgain || webhookCode !== BANK_REPAIRED.webhookCode
          : err instanceof BankLoginRequiredError ||
            err instanceof BankLinkUnreadableError;
      if (!isOver) throw err;
      webhookLogger.error("Webhook-triggered sync failed", {
        item_id: item.itemId,
        error: summarizeHttpError(err),
      });
      return;
    }
    webhookLogger.info("Webhook-triggered sync completed", {
      item_id: item.itemId,
    });
  }

  /**
   * Ask Plaid how a bank is now, and save the error when it names one. Answers
   * whether it named none.
   */
  private async checkBank(item: PlaidItem): Promise<boolean> {
    const error = await this.plaidSyncService.getBankError(item);
    webhookLogger.warn("Item checked with Plaid", {
      item_id: item.itemId,
      // Null when Plaid finds none now
      error,
    });
    if (!error) return true;
    await markBankStopped({ models: this.models, db: this.db }, item, error, {
      // Repaired while Plaid answered, so that answer is the older one.
      statusNot: item.status === "active" ? undefined : "active",
    });
    return false;
  }

  /**
   * Apply Plaid's word that a bank works again. It is taken as it comes, but for
   * one that is late: newer news may have been applied before it, so Plaid is asked
   * first (w31-routine/770). Its answer also settles the errors that still wait, or
   * each would be followed by a sync of its own.
   */
  private async applyRepair(item: PlaidItem, isLate: boolean): Promise<void> {
    if (isLate) {
      const askedAt = new Date();
      if (!(await this.checkBank(item))) return;
      // A bank that is active gets no sync here, so an error keeps its own.
      if (item.status !== "active")
        await supersedeOlderNews(this.db, item, { askedAt, renewed: false });
    }
    await markBankRepaired({ models: this.models, db: this.db }, item);
  }

  private async handleItemWebhook(event: StoredWebhook): Promise<void> {
    const { webhook_code, item_id, isLate = false } = event;

    const item = await this.models.plaidItem.getByItemId(this.db, item_id);
    if (!item) {
      webhookLogger.warn("ITEM webhook for unknown Item", { item_id });
      return;
    }

    await this.authorizeItemWebhook(item, webhook_code);
    const itemDbId = item.id;

    switch (webhook_code) {
      // Neither carries a time, and Plaid repeats a delivery for up to 24 hours,
      // so a repair can have come in before it (w31-routine/763).
      case "ERROR":
      case "ITEM_LOGIN_REQUIRED":
        if (await this.checkBank(item))
          await keepBankActive({ models: this.models, db: this.db }, item);
        break;

      // Plaid answers for seven more days: the bank goes on syncing, and a
      // sync that is refused then marks it (w31-routine/755).
      case "PENDING_DISCONNECT":
      case "PENDING_EXPIRATION": {
        webhookLogger.warn("Item access will end", { item_id, webhook_code });
        await this.models.plaidItem.updateForBinding(
          this.db,
          itemDbId,
          {
            userId: item.userId,
            ledgerRepoId: item.ledgerRepoId,
            status: "active",
          },
          itemWarningUpdate(webhook_code, accessEndsAt(event.rawBody)),
        );
        break;
      }

      // The user has changed at the bank how long the access lasts.
      case "CONSENT_UPDATED": {
        webhookLogger.info("Item consent updated", { item_id });
        await updateBankWarning({ models: this.models, db: this.db }, item);
        break;
      }

      case LOGIN_REPAIRED:
        webhookLogger.info("Item login repaired", { item_id, isLate });
        await this.applyRepair(item, isLate);
        break;

      // Item-level: the user revoked access to the whole Item, so the entire
      // connection goes. Do NOT merge USER_ACCOUNT_REVOKED into this branch —
      // that one is account-scoped and carries its own account_id.
      case "USER_PERMISSION_REVOKED":
        webhookLogger.warn("User permission revoked for Item", { item_id });
        // Not when this server has just ended the same bank on another ledger: the
        // user has asked for that there, and not here (w31-routine/775).
        if (await isEndedElsewhere(this.db, item)) {
          await markBankStopped(
            { models: this.models, db: this.db },
            item,
            ENDED_ELSEWHERE,
          );
          break;
        }
        await this.models.plaidItem.deleteForBinding(this.db, itemDbId, {
          userId: item.userId,
          ledgerRepoId: item.ledgerRepoId,
        });
        break;

      // Account-level: the user revoked one account at their bank's portal.
      // Deleting the Item here would destroy every other account under the same
      // bank along with all of their transactions.
      case "USER_ACCOUNT_REVOKED": {
        const accountId = readStringField(event.rawBody, "account_id");
        if (!accountId) {
          // Without an account_id there is nothing safe to do. Never fall back
          // to deleting the Item.
          webhookLogger.error(
            "USER_ACCOUNT_REVOKED without account_id; leaving Item untouched",
            { item_id },
          );
          break;
        }

        const account = await this.models.plaidAccount.getByAccountId(
          this.db,
          accountId,
        );
        if (!account) {
          // Already gone (e.g. removed by a reconcile) — nothing to do.
          webhookLogger.info("USER_ACCOUNT_REVOKED for unknown account", {
            item_id,
            accountId,
          });
          break;
        }

        if (account.plaidItemId !== itemDbId) {
          webhookLogger.error(
            "USER_ACCOUNT_REVOKED account belongs to a different Item",
            { item_id, accountId, accountItemId: account.plaidItemId },
          );
          break;
        }

        // The delete cascades to this account's transactions and cannot be
        // undone, so leave a trail.
        webhookLogger.warn("Deleting revoked Plaid account", {
          item_id,
          id: account.id,
          accountId: account.accountId,
          accountName: account.accountName,
          mask: account.mask,
          ledgerAccount: account.ledgerAccount,
        });
        await this.models.plaidAccount.deleteForItem(
          this.db,
          account.id,
          itemDbId,
        );
        break;
      }

      default:
        webhookLogger.warn("Unhandled ITEM webhook code", {
          webhook_code,
          item_id,
        });
    }
  }
}
