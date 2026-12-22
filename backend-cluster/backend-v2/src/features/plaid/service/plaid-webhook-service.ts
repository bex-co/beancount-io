import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import { PlaidWebhookEventPostgresModel } from "../data/plaid-webhook-event-model";
import type {
  CreatePlaidWebhookEventInput,
  PlaidWebhookEvent,
} from "../data/plaid-webhook-event-model";
import type { PlaidWebhookRequest } from "../api/rest/plaid-webhook-schemas";
import type { IPlaidSyncService } from "./plaid-sync-service";
import {
  AUTHORIZATION_ACTIONS,
  bankConnectionResource,
  plaidBackgroundPrincipal,
  type IAuthorizationService,
} from "@/server/api/authorization";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import { unwrapFavaResponse } from "@/foundation/fava";
import { ServiceUnavailableError } from "@/shared/errors";
import type { PlaidItem } from "../data/plaid-item-model/types";
import { itemErrorUpdate } from "../utils/plaid-error";

const webhookLogger = logger.child({ module: "plaid-webhook-service" });

/**
 * Plaid's webhook payloads carry more fields than we parse into columns; the
 * untouched JSON is kept in `rawBody`. Everything read out of it is optional,
 * so a malformed body yields null rather than throwing.
 */
function parseRawBody(rawBody?: string): Record<string, unknown> | null {
  if (!rawBody) return null;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function readStringField(
  rawBody: string | undefined,
  field: string,
): string | undefined {
  const value = parseRawBody(rawBody)?.[field];
  return typeof value === "string" && value ? value : undefined;
}

interface IPlaidWebhookService {
  handleEvent(event: PlaidWebhookRequest): Promise<void>;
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

  private async authorizeItemWebhook(item: PlaidItem): Promise<void> {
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
      webhookLogger.error("Webhook bank ledger source unavailable", {
        itemId: item.id,
        ledgerRepoId: item.ledgerRepoId,
        error: summarizeHttpError(error),
      });
      throw new ServiceUnavailableError("Bank ledger source");
    }

    await this.authorization.authorizeOrThrow({
      principal: plaidBackgroundPrincipal(item.userId, "plaid_webhook"),
      action: AUTHORIZATION_ACTIONS.BANK_WEBHOOK_ITEM_APPLY,
      resource: bankConnectionResource(ledgerId, item.id),
    });
  }

  async handleEvent(event: PlaidWebhookRequest): Promise<void> {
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

    const { id: itemDbId, userId } = item;

    switch (webhook_code) {
      case "SYNC_UPDATES_AVAILABLE":
      case "DEFAULT_UPDATE":
      case "INITIAL_UPDATE":
      case "HISTORICAL_UPDATE": {
        webhookLogger.info("Transaction updates available, triggering sync", {
          item_id,
          userId,
          webhook_code,
        });

        this.plaidSyncService
          .syncItemTransactionsInBackground(
            plaidBackgroundPrincipal(userId, "plaid_webhook"),
            itemDbId,
          )
          .then(() => {
            webhookLogger.info("Webhook-triggered sync completed", { item_id });
          })
          .catch((err) => {
            webhookLogger.error("Webhook-triggered sync failed", {
              item_id,
              error: summarizeHttpError(err),
            });
          });
        break;
      }

      case "TRANSACTIONS_REMOVED": {
        webhookLogger.info("Transactions removed webhook received", {
          item_id,
        });
        this.plaidSyncService
          .syncItemTransactionsInBackground(
            plaidBackgroundPrincipal(userId, "plaid_webhook"),
            itemDbId,
          )
          .catch((err) => {
            webhookLogger.error("Sync failed after transactions removed", {
              item_id,
              error: summarizeHttpError(err),
            });
          });
        break;
      }

      default:
        webhookLogger.warn("Unhandled TRANSACTIONS webhook code", {
          webhook_code,
          item_id,
        });
    }
  }

  private async handleItemWebhook(event: PlaidWebhookRequest): Promise<void> {
    const { webhook_code, item_id } = event;

    const item = await this.models.plaidItem.getByItemId(this.db, item_id);
    if (!item) {
      webhookLogger.warn("ITEM webhook for unknown Item", { item_id });
      return;
    }

    await this.authorizeItemWebhook(item);
    const itemDbId = item.id;

    switch (webhook_code) {
      case "ERROR": {
        const parsed = parseRawBody(event.rawBody);
        const error = parsed?.error as
          | { error_code: string; error_message: string }
          | undefined;

        if (error) {
          webhookLogger.warn("Item error reported", { item_id, error });
          await this.models.plaidItem.updateForBinding(
            this.db,
            itemDbId,
            { userId: item.userId, ledgerRepoId: item.ledgerRepoId },
            itemErrorUpdate({
              errorCode: error.error_code,
              errorMessage: error.error_message,
            }),
          );
        }
        break;
      }

      case "ITEM_LOGIN_REQUIRED":
      case "PENDING_DISCONNECT":
      case "PENDING_EXPIRATION": {
        webhookLogger.warn("Item pending expiration", { item_id });
        await this.models.plaidItem.updateForBinding(
          this.db,
          itemDbId,
          { userId: item.userId, ledgerRepoId: item.ledgerRepoId },
          { status: "requires_reauth" },
        );
        break;
      }

      case "LOGIN_REPAIRED": {
        webhookLogger.info("Item login repaired", { item_id });
        await this.models.plaidItem.updateForBinding(
          this.db,
          itemDbId,
          { userId: item.userId, ledgerRepoId: item.ledgerRepoId },
          { status: "active", errorCode: null, errorMessage: null },
        );
        break;
      }

      // Item-level: the user revoked access to the whole Item, so the entire
      // connection goes. Do NOT merge USER_ACCOUNT_REVOKED into this branch —
      // that one is account-scoped and carries its own account_id.
      case "USER_PERMISSION_REVOKED":
        webhookLogger.warn("User permission revoked for Item", { item_id });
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
