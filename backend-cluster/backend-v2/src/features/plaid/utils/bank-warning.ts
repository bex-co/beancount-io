import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import type { PlaidItem, PlaidWarning } from "../data/plaid-item-model/types";
import {
  PlaidWebhookEventPostgresModel,
  type PlaidWebhookEvent,
} from "../data/plaid-webhook-event-model";
import { parseRawBody, readStringField } from "./plaid-webhook-body";

type Deps = { models: Pick<IModels, "plaidItem">; db: DbExecutor };

/**
 * What an Item records when Plaid warns that its access will end (`endsAt`, when
 * Plaid names the time). Not its status: the bank goes on syncing until Plaid
 * refuses it. The message is what a client without words of its own for the
 * warning shows beside "Active".
 */
export function itemWarningUpdate(warning: PlaidWarning, endsAt?: string) {
  const time = new Date(endsAt ?? NaN);
  const when = Number.isNaN(time.getTime())
    ? "soon"
    : `on ${time.toISOString().slice(0, 10)} (UTC)`;
  return {
    errorCode: warning,
    errorMessage: `This bank still syncs, but its access ends ${when}. Sign in to the bank again before then to keep new transactions coming in.`,
  };
}

/** When the access ends, as one of Plaid's warnings names it. */
export const accessEndsAt = (rawBody?: string) =>
  readStringField(rawBody, "disconnect_time") ??
  readStringField(rawBody, "consent_expiration_time");

export const NO_WARNING = { errorCode: null, errorMessage: null };

/** How long before the access ends Plaid warns. */
const NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

interface Warning {
  code: PlaidWarning;
  endsAt?: string;
  /** The time of `endsAt`, or the latest it can be when Plaid names none. */
  until: number;
}

/**
 * The warnings that stand after `news`, which is in order: null for one that is
 * over. Access ends for one of two reasons, and a user who changes at the bank
 * how long the consent lasts puts off only that end: a bank that moves to another
 * connection disconnects all the same.
 *
 * @see https://plaid.com/docs/api/items/#consent_updated
 */
function standingWarnings(news: PlaidWebhookEvent[], now: number) {
  let consent: Warning | null | undefined;
  let move: Warning | undefined;
  for (const { webhookCode, rawBody, createdAt } of news) {
    const endsAt = accessEndsAt(rawBody);
    const time = Date.parse(endsAt ?? "");
    if (webhookCode === "CONSENT_UPDATED") {
      const isEndless = parseRawBody(rawBody)?.consent_expiration_time === null;
      // Neither holds for a time that cannot be read, which changes nothing.
      if (time <= now + NOTICE_MS)
        consent = { code: "PENDING_DISCONNECT", endsAt, until: time };
      else if (consent && (isEndless || time > now + NOTICE_MS)) consent = null;
      continue;
    }
    const warning = {
      code: webhookCode as PlaidWarning,
      endsAt,
      until: Number.isNaN(time) ? createdAt.getTime() + NOTICE_MS : time,
    };
    if (
      webhookCode === "PENDING_EXPIRATION" ||
      readStringField(rawBody, "reason") === "INSTITUTION_TOKEN_EXPIRATION"
    )
      consent = warning;
    else move = warning;
  }
  return [consent, move].filter((warning) => warning !== undefined);
}

/**
 * The error fields of a bank that has no error, by what Plaid has notified about
 * the end of its access since the user was last in its window: the warning that
 * ends first, or none. Undefined when nothing is stored that says so: a warning
 * that the Item carries nevertheless may still hold.
 *
 * An error takes the warning's place on the Item, and a repair outside that window
 * is not known to renew the access, so the warning has to come back with it
 * (w31-routine/758). Not when the bank is `repaired` after the day: it has
 * outlived the warning.
 */
export async function bankWarning(
  db: DbExecutor,
  item: PlaidItem,
  { repaired }: { repaired: boolean },
) {
  const now = Date.now();
  const warnings = standingWarnings(
    await new PlaidWebhookEventPostgresModel().getAccessNews(db, item.itemId),
    now,
  );
  if (!warnings.length) return undefined;
  const [first] = warnings
    .filter((warning) => warning !== null)
    .filter(({ until }) => !repaired || until > now)
    .sort((a, b) => a.until - b.until);
  return first ? itemWarningUpdate(first.code, first.endsAt) : NO_WARNING;
}

/** Bring the warning that a bank carries up to date with Plaid's news. */
export async function updateBankWarning(
  { models, db }: Deps,
  item: PlaidItem,
  { repaired } = { repaired: false },
): Promise<void> {
  const warning = await bankWarning(db, item, { repaired });
  if (!warning) return;
  await models.plaidItem.updateForBinding(
    db,
    item.id,
    {
      userId: item.userId,
      ledgerRepoId: item.ledgerRepoId,
      statusNot: "requires_reauth",
    },
    warning,
  );
}

/** Drop Plaid's warning about a bank whose user was in its window since. */
export async function clearBankWarning(
  { models, db }: Deps,
  item: PlaidItem,
): Promise<void> {
  if (item.status !== "active" || !item.errorCode) return;
  await models.plaidItem.updateForBinding(
    db,
    item.id,
    {
      userId: item.userId,
      ledgerRepoId: item.ledgerRepoId,
      statusNot: "requires_reauth",
    },
    NO_WARNING,
  );
}

/**
 * Let a bank sync again that has waited for its user only because of a warning.
 * Before w31-routine/755 a warning was saved as a sign-in that had failed, and
 * only those have no code of Plaid's. Banks here are in the US and Canada, whose
 * warning is `PENDING_DISCONNECT`. Where access has ended since, the sync is
 * refused and the bank waits for its user again, with the code.
 */
export async function resumeWarnedBank(
  { models, db }: Deps,
  item: PlaidItem,
): Promise<void> {
  if (item.status !== "requires_reauth" || item.errorCode) return;
  await models.plaidItem.updateForBinding(
    db,
    item.id,
    {
      userId: item.userId,
      ledgerRepoId: item.ledgerRepoId,
      statusNot: "active",
    },
    { status: "active", ...itemWarningUpdate("PENDING_DISCONNECT") },
  );
}
