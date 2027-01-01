import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { logger } from "@/shared/logger";
import type { PlaidItem } from "../data/plaid-item-model/types";
import { PlaidWebhookEventPostgresModel } from "../data/plaid-webhook-event-model";
import { BANK_REPAIRED } from "../data/plaid-webhook-event-model/types";
import { bankWarning, NO_WARNING, updateBankWarning } from "./bank-warning";

const repairLogger = logger.child({ module: "plaid-bank-repair" });

/**
 * How long the sync leaves the dashboard's Reconnect to store the accounts that
 * the user chose in Plaid's window. A sync would add them too, but unmapped.
 */
const ACCOUNTS_FIRST_MS = 30 * 1000;

/**
 * Set a bank to `active` after its user has signed in again, and queue one sync
 * for what came in while it waited: nothing fetched it then (w31-routine/753).
 * Every way in which a bank is repaired comes through here, and they can come
 * together: the one that changes the status is the one whose sync stays.
 *
 * The sync is an event like Plaid's own, so it is tried again when it fails. It
 * is queued first: a stop between the two writes then costs a sync that the bank
 * refuses, and not the one that it needs.
 *
 * A warning that the access will end is back with the repair, which did not renew
 * it. Without an error code there is none to bring back: an error has hidden none.
 */
export async function markBankRepaired(
  deps: { models: Pick<IModels, "plaidItem">; db: DbExecutor },
  item: PlaidItem,
): Promise<void> {
  if (item.status === "active") {
    if (item.errorCode) await updateBankWarning(deps, item, { repaired: true });
    return;
  }
  const { models, db } = deps;
  const warning =
    item.errorCode && (await bankWarning(db, item, { repaired: true }));
  const events = new PlaidWebhookEventPostgresModel();
  const sync = await events.create(db, {
    ...BANK_REPAIRED,
    itemId: item.itemId,
    rawBody: "{}",
    nextRetryAt: new Date(Date.now() + ACCOUNTS_FIRST_MS),
  });
  const repaired = await models.plaidItem.updateForBinding(
    db,
    item.id,
    {
      userId: item.userId,
      ledgerRepoId: item.ledgerRepoId,
      statusNot: "active",
    },
    { status: "active", ...(warning || NO_WARNING) },
  );
  if (!repaired) await events.delete(db, sync.id);
}

/**
 * Leave out what Plaid notified about a bank before `askedAt`, when it has
 * answered since without an error: its answer is the newer news, and Plaid sends
 * no `LOGIN_REPAIRED` for a sign-in in this app's own window. That is every error
 * that still waits to be applied. Only when the user was in that window, which
 * renews the access (`renewed`), is it also all about when the access ends.
 *
 * It never fails, because the repair itself counts without it.
 */
export async function supersedeOlderNews(
  db: DbExecutor,
  item: PlaidItem,
  { askedAt, renewed }: { askedAt: Date; renewed: boolean },
): Promise<void> {
  const events = new PlaidWebhookEventPostgresModel();
  try {
    await events.supersede(
      db,
      item.itemId,
      ["ERROR", "ITEM_LOGIN_REQUIRED"],
      askedAt,
    );
    if (renewed) await events.deleteAccessNews(db, item.itemId, askedAt);
  } catch (err) {
    repairLogger.warn("Older news about a repaired bank still waits", {
      itemId: item.id,
      error: summarizeHttpError(err),
    });
  }
}
