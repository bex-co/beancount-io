import { type DbExecutor } from "@/drizzle/drizzle";
import { type IModels } from "@/foundation/models";
import { ServiceUnavailableError } from "@/shared/errors";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { logger } from "@/shared/logger";
import { type PlaidAccount } from "../data/plaid-account-model/types";
import { type IPlaidClient } from "../service/plaid-client";
import { type PlaidApiTransaction } from "../types";
import { stopsBank } from "./bank-errors";
import { plaidErrorOf } from "./plaid-error";
import { reconcileAccounts } from "./reconcile-accounts";

const accountsLogger = logger.child({ module: "plaid-sync-accounts" });

/** The accounts that a sync stages transactions for. */
interface SyncAccounts {
  enabled: PlaidAccount[];
  /** Their `accountId`s, and in a preview those of the accounts that a sync adds. */
  enabledIds: ReadonlySet<string>;
  /**
   * Why Plaid did not say whose some transactions are. They must come again, so
   * the cursor stays, and the sync fails with this.
   */
  failure?: unknown;
}

/** The accounts of one bank, as one sync, or its preview, comes to know them. */
export function syncAccounts(
  deps: {
    plaidClient: Pick<IPlaidClient, "getAccounts">;
    models: Pick<IModels, "plaidAccount">;
    db: DbExecutor;
  },
  {
    itemId,
    accessToken,
    dryRun,
  }: { itemId: string; accessToken: string; dryRun: boolean },
) {
  const { models, db } = deps;
  // A preview must not write, so its account refresh is also a preview. The
  // would-be accounts still count, because a real sync creates them enabled.
  let addedIds: string[] = [];
  let renewed: PlaidAccount[] = [];

  /**
   * Store the accounts that the bank has started to share. Additive only:
   * removing accounts destroys their stored transactions, so that stays gated
   * behind an explicit, user-confirmed reconcile.
   */
  const refresh = async (): Promise<void> => {
    const { wouldAdd = [], wouldRenew = [] } = await reconcileAccounts(deps, {
      itemId,
      accessToken,
      allowDeletes: false,
      dryRun,
    });
    addedIds = wouldAdd.map(({ accountId }) => accountId);
    renewed = wouldRenew;
  };

  /** The stored accounts, and those of `rows` that belong to none of them. */
  const match = async (rows: PlaidApiTransaction[]) => {
    const enabled = (
      await models.plaidAccount.getEnabledByItemId(db, itemId)
    ).map((account) => renewed.find(({ id }) => id === account.id) ?? account);
    const enabledIds = new Set([
      ...enabled.map(({ accountId }) => accountId),
      ...addedIds,
    ]);
    let unknown = rows.filter(({ accountId }) => !enabledIds.has(accountId));
    if (unknown.length > 0) {
      // One that is switched off is known, and its transactions are not wanted.
      const stored = await models.plaidAccount.getByItemId(db, itemId);
      const storedIds = new Set(stored.map(({ accountId }) => accountId));
      unknown = unknown.filter(({ accountId }) => !storedIds.has(accountId));
    }
    return { enabled, enabledIds, unknown };
  };

  /**
   * The accounts of an update's transactions, once the whole update is there. Plaid
   * sends each change once, so a transaction may be left out for its account only
   * when that is certain (w31-routine/778). For one that we do not know Plaid is
   * asked again, now that it has sent a transaction of it: the request before the
   * update may have failed, or the user has shared the account since. What Plaid
   * then does not name is not shared with us, and stays out. Nor does one come in
   * that is stored for another bank, whose own sync stages its transactions.
   */
  const find = async (rows: PlaidApiTransaction[]): Promise<SyncAccounts> => {
    const { unknown, ...known } = await match(rows);
    if (unknown.length === 0) return known;

    let failure: unknown;
    try {
      await refresh();
    } catch (error) {
      failure = error;
    }
    // Also after a failure: whoever links or reconnects the bank stores them too.
    const { unknown: left, ...accounts } = await match(rows);
    if (left.length === 0) return accounts;
    const about = {
      itemId,
      accountIds: [...new Set(left.map(({ accountId }) => accountId))],
      transactionsCount: left.length,
    };
    if (failure === undefined) {
      accountsLogger.warn(
        "Left out transactions of accounts that the bank does not share",
        about,
      );
      return accounts;
    }
    accountsLogger.warn("Transactions wait until Plaid names their accounts", {
      ...about,
      error: summarizeHttpError(failure),
    });
    return { ...accounts, failure: accountsUnknown(failure) };
  };

  return { refresh, find };
}

/** An error that stops the bank says itself what helps. */
function accountsUnknown(error: unknown): unknown {
  const plaidError = plaidErrorOf(error);
  if (plaidError && stopsBank(plaidError)) return error;
  const unavailable = new ServiceUnavailableError(
    "The bank's list of accounts",
    undefined,
    "The bank has new transactions of an account that is not known here yet, and did not say which account that is. Nothing is lost: they come in with the next sync that gets an answer, and those of the other accounts do not wait for it. Sync again in a few minutes.",
  );
  // As text: the SDK's error itself holds our secret.
  unavailable.cause = new Error(
    plaidError?.errorCode ?? summarizeHttpError(error).message,
  );
  return unavailable;
}
