import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { logger } from "@/shared/logger";
import type {
  PlaidItem,
  PlaidItemUpdateBinding,
} from "../data/plaid-item-model/types";
import { PlaidWebhookEventPostgresModel } from "../data/plaid-webhook-event-model";
import {
  BANK_ERRORS,
  BANK_REPAIRED,
} from "../data/plaid-webhook-event-model/types";
import type { PlaidError } from "../types";
import { bankErrorUpdate, isAskedAgain, waitsForPlaid } from "./bank-errors";
import { bankWarning, NO_WARNING, updateBankWarning } from "./bank-warning";

const repairLogger = logger.child({ module: "plaid-bank-repair" });

type Deps = { models: Pick<IModels, "plaidItem">; db: DbExecutor };

/**
 * How long the sync leaves the dashboard's Reconnect to store the accounts that
 * the user chose in Plaid's window. A sync would add them too, but unmapped.
 */
const ACCOUNTS_FIRST_MS = 30 * 1000;

const queueSync = (db: DbExecutor, item: PlaidItem) =>
  new PlaidWebhookEventPostgresModel().create(db, {
    ...BANK_REPAIRED,
    itemId: item.itemId,
    rawBody: "{}",
    nextRetryAt: new Date(Date.now() + ACCOUNTS_FIRST_MS),
  });

/**
 * Record an error that stops a bank, and answer whether it was recorded.
 *
 * Where Plaid is asked again, one sync is queued that fails until Plaid answers it
 * (w31-routine/773): no notification of Plaid's says that such an error is over. It
 * is queued first, so that a stop between the two writes leaves no bank that
 * nothing asks about.
 */
export async function markBankStopped(
  { models, db }: Deps,
  item: PlaidItem,
  error: PlaidError,
  { statusNot }: Pick<PlaidItemUpdateBinding, "statusNot"> = {},
): Promise<boolean> {
  if (
    isAskedAgain(error) &&
    !(await new PlaidWebhookEventPostgresModel().hasBankRepaired(
      db,
      item.itemId,
    ))
  )
    await queueSync(db, item);
  return models.plaidItem.updateForBinding(
    db,
    item.id,
    { userId: item.userId, ledgerRepoId: item.ledgerRepoId, statusNot },
    bankErrorUpdate(error),
  );
}

/**
 * Set a bank back to `active` that only Plaid could mend, now that Plaid has
 * answered its sync. Not when it has got another error meanwhile.
 */
export async function markBankAnswered(
  { models, db }: Deps,
  item: PlaidItem,
): Promise<void> {
  const warning = await bankWarning(db, item, { repaired: true });
  await models.plaidItem.updateForBinding(
    db,
    item.id,
    {
      userId: item.userId,
      ledgerRepoId: item.ledgerRepoId,
      status: item.status,
      errorCode: item.errorCode,
    },
    { status: "active", ...(warning ?? NO_WARNING) },
  );
}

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
 *
 * A bank that only Plaid can mend stays as it is: neither a sign-in nor Plaid's
 * answer how the bank is says anything of that, only a sync does.
 */
export async function markBankRepaired(
  deps: Deps,
  item: PlaidItem,
): Promise<void> {
  if (item.status === "active") {
    if (item.errorCode) await updateBankWarning(deps, item, { repaired: true });
    return;
  }
  if (waitsForPlaid(item)) return;
  const { models, db } = deps;
  const warning =
    item.errorCode && (await bankWarning(db, item, { repaired: true }));
  const sync = await queueSync(db, item);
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
  if (!repaired) await new PlaidWebhookEventPostgresModel().delete(db, sync.id);
}

/**
 * Keep a bank `active`, or set it back, when Plaid has reported an error but
 * answers that there is none: the report was an old one (w31-routine/763).
 *
 * Plaid does not document that its answer is never older than its report, and no
 * second report may come. So a sync follows in any case, which Plaid refuses when
 * the bank has stopped working after all.
 */
export async function keepBankActive(
  deps: Deps,
  item: PlaidItem,
): Promise<void> {
  if (item.status === "active") await queueSync(deps.db, item);
  else await markBankRepaired(deps, item);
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
    await events.supersede(db, item.itemId, BANK_ERRORS, askedAt);
    if (renewed) await events.deleteAccessNews(db, item.itemId, askedAt);
  } catch (err) {
    repairLogger.warn("Older news about a repaired bank still waits", {
      itemId: item.id,
      error: summarizeHttpError(err),
    });
  }
}
