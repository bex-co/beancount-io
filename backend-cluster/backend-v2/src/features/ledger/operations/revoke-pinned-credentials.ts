import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import type { LedgerRef } from "./owned-ledgers";
import { logger } from "@/shared/logger";

const pinLogger = logger.child({ module: "revoke-pinned-credentials" });

/**
 * End the credentials confined to one ledger, now that it is gone, whoever
 * holds them. Each OAuth grant goes with its refresh tokens, so the host's
 * next refresh fails with invalid_grant and it asks the user to connect again;
 * each API key is revoked, so it lists as revoked and frees its place under
 * the key limit. Credentials for other ledgers are untouched.
 *
 * Best-effort and after the delete: the ledger is already gone, so a failure
 * is logged with `context`, and neither kind's failure stops the other's.
 */
export async function revokePinnedCredentials(
  models: Pick<IModels, "oauthGrant" | "apiKey">,
  db: DbExecutor,
  ledger: LedgerRef,
  context: Record<string, unknown> = {},
): Promise<void> {
  const { ledgerRepoId, ledgerId } = ledger;
  const attempt = async (kind: string, revoke: () => Promise<void>) => {
    try {
      await revoke();
    } catch (error) {
      pinLogger.warn(
        "Failed to revoke credentials pinned to a deleted ledger",
        {
          ...context,
          kind,
          ledgerId,
          ledgerRepoId,
          error,
        },
      );
    }
  };
  await Promise.all([
    attempt("oauth_grant", () =>
      models.oauthGrant.revokePinnedToLedger(db, ledgerRepoId),
    ),
    attempt("api_key", () =>
      models.apiKey.revokePinnedToLedger(
        db,
        ledgerRepoId,
        ledgerId,
        new Date(),
      ),
    ),
  ]);
}
