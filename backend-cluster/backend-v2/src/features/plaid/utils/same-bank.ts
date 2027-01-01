import type { DbExecutor } from "@/drizzle/drizzle";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import { unwrapFavaResponse } from "@/foundation/fava";
import type { IModels } from "@/foundation/models";
import {
  AUTHORIZATION_ACTIONS,
  ledgerResource,
  type IAuthorizationService,
} from "@/server/api/authorization";
import type { Identity } from "@/server/api/identity";
import { DomainError, ErrorCategory } from "@/shared/errors";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { logger } from "@/shared/logger";
import type { PlaidItem } from "../data/plaid-item-model/types";
import { PlaidWebhookEventPostgresModel } from "../data/plaid-webhook-event-model";
import type { PlaidError } from "../types";

/*
 * One user can connect the same bank to several ledgers, each by a connection of
 * its own. At Capital One, Bank of America, US Bank, USAA and Citi, ending one
 * "will also remove your app" at the bank, and Plaid does not say whether another
 * goes on working after that. So it may stop, and it may not (w31-routine/775).
 *
 * @see https://plaid.com/documents/oauth-institution-ux.pdf ("Removing items")
 */

const sameBankLogger = logger.child({ module: "plaid-same-bank" });

type Deps = { models: Pick<IModels, "plaidItem">; db: DbExecutor };
type Bank = Pick<PlaidItem, "id" | "userId" | "institutionId" | "ledgerRepoId">;

/** What is stored for a bank that Plaid could not name: two may be different ones. */
export const UNNAMED_INSTITUTION = "unknown";
const isNamed = ({ institutionId }: Pick<PlaidItem, "institutionId">) =>
  Boolean(institutionId) && institutionId !== UNNAMED_INSTITUTION;

/** The user's connections to this bank on other ledgers. */
async function onOtherLedgers(
  { models, db }: Deps,
  userId: string,
  bank: Bank,
): Promise<PlaidItem[]> {
  if (!isNamed(bank)) return [];
  return (await models.plaidItem.getByUserId(db, userId)).filter(
    ({ institutionId, ledgerRepoId }) =>
      institutionId === bank.institutionId &&
      ledgerRepoId !== bank.ledgerRepoId,
  );
}

/**
 * The other ledgers to which the caller has connected this bank as well, by name
 * and only those that the caller can read. Undefined when that is not known: the
 * ledger service did not answer, or the credential is limited to one ledger, and is
 * then not told whether there is another.
 */
export async function alsoConnectedTo(
  deps: Deps & {
    favaClientFactory: Pick<IFavaClientFactory, "getAdminClient">;
    authorization: Pick<IAuthorizationService, "authorize">;
  },
  identity: Identity,
  bank: Bank,
): Promise<string[] | undefined> {
  if (identity.ledgerScope !== undefined) return undefined;
  const readable = async (ledgerRepoId: number) => {
    let ledgerId: string;
    try {
      const ledger = await unwrapFavaResponse(
        deps.favaClientFactory
          .getAdminClient()
          .admin.getLedgerByRepoId(ledgerRepoId),
        "resolve bank ledger",
      );
      ledgerId = ledger.full_name;
    } catch (error) {
      const isGone =
        error instanceof DomainError &&
        error.category === ErrorCategory.NOT_FOUND;
      if (isGone) return [];
      throw error;
    }
    const { allowed } = await deps.authorization.authorize({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
      resource: ledgerResource(ledgerId),
    });
    return allowed ? [ledgerId] : [];
  };
  try {
    const others = await onOtherLedgers(deps, identity.userId, bank);
    const ledgers = new Set(others.map(({ ledgerRepoId }) => ledgerRepoId));
    return (await Promise.all([...ledgers].map(readable))).flat().sort();
  } catch (error) {
    sameBankLogger.warn("Could not tell where else a user has a bank", {
      itemId: bank.id,
      error: summarizeHttpError(error),
    });
    return undefined;
  }
}

export const WAITING_TRANSACTIONS_DESCRIPTION =
  "Staged transactions that still wait for review; disconnecting the bank deletes them. Absent when they could not be counted.";

export const ALSO_CONNECTED_TO_DESCRIPTION =
  "Your other ledgers with the same bank, as owner/name: disconnecting it here may stop it there too. Only those that you can read; absent when that is not known, as for a credential limited to one ledger.";

/** The field of a ledger's deletion preview, as every surface publishes it. */
export const BANKS_ELSEWHERE_DESCRIPTION =
  "Your own banks here that other ledgers of yours have too, where they may stop as well. Names only ledgers that you can read; absent when that is not known, as for a credential limited to one ledger.";

/** What a preview says of it; nothing when the caller has the bank nowhere else. */
export function alsoConnectedWarnings(
  institutionName: string,
  ledgers: string[] | undefined,
): string[] {
  if (!ledgers)
    return [
      `It is not known whether you connected ${institutionName} to another ledger too, where it may stop as well.`,
    ];
  if (ledgers.length === 0) return [];
  return [
    `You connected ${institutionName} to ${ledgers.join(", ")} too, and it may stop there as well. If it does, sign in to it again there: nothing is deleted there.`,
  ];
}

/**
 * Remember, on the user's other connections to a bank that Plaid has just ended for
 * this server, that it did. Plaid may then report their access as taken back by the
 * user, who has not asked for that there: see {@link isEndedElsewhere}.
 *
 * It never fails, because what the user asked for is the end of this bank.
 */
export async function rememberElsewhere(deps: Deps, bank: Bank): Promise<void> {
  try {
    const others = await onOtherLedgers(deps, bank.userId, bank);
    await new PlaidWebhookEventPostgresModel().rememberSameBankEnded(
      deps.db,
      others.map(({ itemId }) => itemId),
    );
  } catch (error) {
    sameBankLogger.warn(
      "Could not remember that a bank was ended; if Plaid reports the same bank on another ledger as revoked, it is deleted there",
      { itemId: bank.id, error: summarizeHttpError(error) },
    );
  }
}

/**
 * What such a bank records instead of being deleted. A new sign-in can restore it,
 * by Plaid's page on that notification.
 *
 * @see https://plaid.com/docs/api/items/#user_permission_revoked
 */
export const ENDED_ELSEWHERE: PlaidError = {
  errorCode: "USER_PERMISSION_REVOKED",
  errorMessage:
    "The bank has ended this connection, after the same bank was disconnected from another ledger. Sign in to it again to go on: nothing here was deleted.",
};

/** Whether this server has ended the same bank on another ledger a short time ago. */
export const isEndedElsewhere = async (
  db: DbExecutor,
  bank: PlaidItem,
): Promise<boolean> =>
  isNamed(bank) &&
  new PlaidWebhookEventPostgresModel().hasSameBankEnded(db, bank.itemId);
