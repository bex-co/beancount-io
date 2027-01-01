import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import type { PlaidItem, PlaidWarning } from "../data/plaid-item-model/types";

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

/** Drop Plaid's warning about a bank whose user has signed in again since. */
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
    { errorCode: null, errorMessage: null },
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
