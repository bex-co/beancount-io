import type { Adapter } from "oidc-provider";
import { logger } from "@/shared/logger";

const pinClaimsLogger = logger.child({ module: "ledger-pin-claims" });

/** The provider-storage model that holds each pinned grant's repository. */
export const GRANT_LEDGER_PIN_MODEL = "LedgerPin";

/** The repository stored for the grant a token is minted under. */
interface GrantPin {
  /** The repository bound to the grant, or `undefined` when none was recorded. */
  boundRepoId(): Promise<number | undefined>;
  /** Record the repository for a grant that had none. */
  bind(repoId: number): Promise<void>;
}

/**
 * The repository each single-ledger grant is pinned to, kept beside the grant
 * in the provider's own storage: one row per grant, keyed by the grant ID.
 *
 * oidc-provider's Grant keeps only the account ID (`userId:ledgerId`), so the
 * name was all a refresh could go on. The row records the repository approved
 * at consent instead, so a rename keeps the grant and a ledger recreated under
 * the old name is never bound to it.
 *
 * The row carries the grant ID and the account, so revoking every grant a user
 * holds (`revokeAllForUser`) removes it too, and deleting a ledger, or the
 * account that owns it, revokes the grants whose row names its repository,
 * and those with no row whose account id names it (`revokePinnedToLedger`,
 * which reads `ledgerRepoId` from the stored payload); the provider's own
 * revocation reaches only its token models, so `forget` is called when it
 * revokes a grant. `lifetimeSeconds` must be at least as long as a pinnable
 * grant can stand, so the row is never gone while its grant still mints
 * tokens; after that it is swept with the other expired rows.
 */
export function grantLedgerPins(store: Adapter, lifetimeSeconds: number) {
  return {
    of({ grantId, accountId }: { grantId: string; accountId: string }) {
      const pin: GrantPin = {
        async boundRepoId() {
          const repoId = (await store.find(grantId))?.ledgerRepoId;
          return typeof repoId === "number" &&
            Number.isSafeInteger(repoId) &&
            repoId > 0
            ? repoId
            : undefined;
        },
        async bind(repoId) {
          await store.upsert(
            grantId,
            { grantId, accountId, ledgerRepoId: repoId },
            lifetimeSeconds,
          );
        },
      };
      return pin;
    },

    async forget(grantId: string): Promise<void> {
      await store.destroy(grantId);
    },
  };
}

/** The user an account id names: "userId", or "userId:ledgerId" for one ledger. */
export function userIdOf(accountId: string): string {
  return accountId.split(":")[0];
}

/** The ledger an account id is pinned to, or "" for an account-wide one. */
export function ledgerIdOf(accountId: string): string {
  return accountId.split(":").slice(1).join(":");
}

/**
 * The pin claims for an access token, from the grant's account id
 * (`userId:ledgerId` for a grant pinned to one ledger, `userId` otherwise).
 *
 * `ledger_id` is the name the grant was approved with; `ledger_repo_id` is the
 * repository consent bound the grant to, so verification follows a rename and
 * refuses a ledger recreated under the old name (w23-routine/065). Every
 * refresh replays that stored repository; the name is never looked up again.
 *
 * A grant approved before consent recorded the repository binds, on its next
 * token, to the repository its name is then, and keeps that one from then on:
 * the trust-on-first-use an API key's pin gets. A ledger that no longer exists
 * gets no ID and nothing is bound: the token then matches nothing, as a pin to
 * a missing name always has. A token minted under no grant has nothing to
 * replay or bind and takes the repository its name is now.
 */
export async function ledgerPinClaims(
  accountId: string,
  grant: GrantPin | undefined,
  resolve: (pin: { name: string }) => Promise<{ repoId?: number } | null>,
): Promise<{ ledger_id?: string; ledger_repo_id?: number }> {
  const ledgerId = ledgerIdOf(accountId);
  if (!ledgerId) return { ledger_id: undefined };

  const bound = await grant?.boundRepoId();
  if (bound !== undefined)
    return { ledger_id: ledgerId, ledger_repo_id: bound };

  const pin = await resolve({ name: ledgerId });
  if (grant && pin?.repoId !== undefined) {
    // Binding is bookkeeping: if it fails, this token still carries the
    // repository the name is now, as every token did before binding, and the
    // next one tries again.
    await grant.bind(pin.repoId).catch((error: unknown) =>
      pinClaimsLogger.warn(
        "Could not bind an OAuth grant's pin to its ledger",
        {
          error: error instanceof Error ? error.message : String(error),
        },
      ),
    );
  }
  return { ledger_id: ledgerId, ledger_repo_id: pin?.repoId };
}
