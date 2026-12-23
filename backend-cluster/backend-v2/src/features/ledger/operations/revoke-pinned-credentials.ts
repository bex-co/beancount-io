import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import type { LedgerRef } from "./owned-ledgers";
import { logger } from "@/shared/logger";

const pinLogger = logger.child({ module: "revoke-pinned-credentials" });

/**
 * End the credentials confined to one ledger: everyone's, now that it is
 * gone, or only `holder`'s, now that they are no longer on it. Each OAuth
 * grant goes with its refresh tokens, so the host's next refresh fails with
 * invalid_grant and it asks the user to connect again; each API key is
 * revoked, so it lists as revoked and frees its place under the key limit.
 * Credentials for other ledgers are untouched, and so are those of anyone
 * but `holder` when one is named.
 *
 * Best-effort and after the change: the ledger, or the holder's access to it,
 * is already gone, so a failure is logged with `context`, and neither kind's
 * failure stops the other's.
 */
export async function revokePinnedCredentials(
  models: Pick<IModels, "oauthGrant" | "apiKey">,
  db: DbExecutor,
  ledger: LedgerRef,
  {
    holder,
    context = {},
  }: { holder?: string; context?: Record<string, unknown> } = {},
): Promise<void> {
  const { ledgerRepoId, ledgerId } = ledger;
  const attempt = async (kind: string, revoke: () => Promise<void>) => {
    try {
      await revoke();
    } catch (error) {
      pinLogger.warn("Failed to revoke credentials pinned to a ledger", {
        ...context,
        ...(holder !== undefined && { userId: holder }),
        kind,
        ledgerId,
        ledgerRepoId,
        error,
      });
    }
  };
  const revokedAt = new Date();
  await Promise.all([
    attempt("oauth_grant", () =>
      holder === undefined
        ? models.oauthGrant.revokePinnedToLedger(db, ledgerRepoId, ledgerId)
        : models.oauthGrant.revokeUserPinnedToLedger(
            db,
            holder,
            ledgerRepoId,
            ledgerId,
          ),
    ),
    attempt("api_key", () =>
      holder === undefined
        ? models.apiKey.revokePinnedToLedger(
            db,
            ledgerRepoId,
            ledgerId,
            revokedAt,
          )
        : models.apiKey.revokeUserPinnedToLedger(
            db,
            holder,
            ledgerRepoId,
            ledgerId,
            revokedAt,
          ),
    ),
  ]);
}
