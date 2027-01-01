import type { DbExecutor } from "@/drizzle/drizzle";
import type { PlaidItem } from "@/features/plaid/data/plaid-item-model";
import type { IPlaidClient } from "@/features/plaid/service/plaid-client";
import { readBankToken } from "@/features/plaid/utils/read-bank-token";
import { rememberElsewhere } from "@/features/plaid/utils/same-bank";
import type { IModels } from "@/foundation/models";
import { summarizeHttpError } from "@/shared/http-error-summary";
import type { ILogger } from "@/shared/logger";
import type { LedgerRef } from "./owned-ledgers";

type EndBanksDeps = {
  plaidClient: Pick<IPlaidClient, "removeItem">;
  /** The caller's own, so that a line names the module that deletes. */
  log: Pick<ILogger, "warn" | "error">;
  /** What is being deleted, for the log. */
  during: "ledger deletion" | "account deletion";
};

/**
 * End bank connections at Plaid, while their rows still hold the tokens.
 * Never throws: a failure stops neither the others nor the deletion of the
 * rows. The bank may then still be connected, and with its row goes the only
 * token that ends it from here, so the log names it by Plaid's own ID.
 */
export async function endBanksAtPlaid<
  Bank extends Pick<PlaidItem, "id" | "itemId" | "accessToken">,
>(
  { plaidClient, log, during }: EndBanksDeps,
  banks: readonly Bank[],
  context: Record<string, unknown>,
  onEnded?: (bank: Bank) => Promise<void>,
): Promise<void> {
  await Promise.all(
    banks.map(async (bank) => {
      try {
        await plaidClient.removeItem(readBankToken(bank));
        await onEnded?.(bank);
      } catch (error) {
        log.warn(
          `Failed to remove Plaid Item during ${during}; it may still be connected at Plaid`,
          {
            ...context,
            itemId: bank.id,
            plaidItemId: bank.itemId,
            error: summarizeHttpError(error),
          },
        );
      }
    }),
  );
}

/**
 * End every member's bank connections to a ledger that is gone, whoever
 * linked them. The rows go whether or not Plaid answered: their owners can no
 * longer see or unlink them.
 *
 * Never throws: the ledger is already deleted, so a failure is logged.
 * @returns whether the rows are gone
 */
export async function removeBankConnections(
  {
    models,
    db,
    ...deps
  }: EndBanksDeps & { models: Pick<IModels, "plaidItem">; db: DbExecutor },
  { ledgerRepoId, ledgerId }: LedgerRef,
): Promise<boolean> {
  const context = { ledgerId, ledgerRepoId };
  try {
    // Read again until there is no new one: a member whose sign-in at the
    // bank began before the ledger went can still add a row meanwhile, and
    // deleting it unrevoked would lose the only copy of its token. One that is
    // added after the last look is ended by the link itself, which finds its
    // ledger or its row gone (`PlaidItemService.exchangePublicToken`).
    const ended = new Set<string>();
    for (;;) {
      const banks = await models.plaidItem.getByLedgerRepoId(db, ledgerRepoId);
      const added = banks.filter(({ id }) => !ended.has(id));
      if (added.length === 0) break;
      await endBanksAtPlaid(deps, added, context, (bank) =>
        rememberElsewhere({ models, db }, bank),
      );
      for (const { id } of added) ended.add(id);
    }
    await models.plaidItem.deleteByLedgerRepoId(db, ledgerRepoId);
    return true;
  } catch (error) {
    deps.log.error(
      "Failed to remove a deleted ledger's bank connections; their rows stay",
      { ...context, error: summarizeHttpError(error) },
    );
    return false;
  }
}
