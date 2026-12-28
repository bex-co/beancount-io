import { type DbExecutor } from "@/drizzle/drizzle";

/**
 * Account-level control over what the OAuth provider has issued to a user.
 *
 * oidc-provider stores its grants, refresh tokens and sessions through the
 * adapter in `oauth-adapter-model`, one row at a time and keyed by its own ids.
 * This model works across all of them for one user, which the provider itself
 * never does.
 */
export interface IOauthGrantModel {
  /**
   * Delete every grant the user holds, every row issued under those grants
   * (refresh tokens, authorization codes, stored access tokens) and the user's
   * provider sessions, for every client. Already-issued JWT access tokens are
   * not stored; each names its grant, and `findLive` no longer finding that
   * grant is what stops them at once.
   */
  revokeAllForUser(db: DbExecutor, userId: string): Promise<void>;

  /**
   * Delete every grant pinned to one ledger, whoever holds it, and every row
   * issued under those grants, as `revokeAllForUser` does for a user's: those
   * whose stored pin (`ledger-pin-claims.ts`) names the repository, and those
   * with no stored pin whose account id names `ledgerId`. A grant for the
   * whole account and a grant whose stored pin names another repository stay.
   */
  revokePinnedToLedger(
    db: DbExecutor,
    ledgerRepoId: number,
    ledgerId: string,
  ): Promise<void>;

  /**
   * Delete the grants one user holds pinned to one ledger, and every row
   * issued under them: those whose stored pin names the repository, and
   * those with no stored pin whose account id names `ledgerId`. Every other
   * user's grants, and this user's other grants, stay.
   */
  revokeUserPinnedToLedger(
    db: DbExecutor,
    userId: string,
    ledgerRepoId: number,
    ledgerId: string,
  ): Promise<void>;

  /**
   * The grant an access token was issued under, if it still stands: present
   * and unexpired, read exactly as the provider reads it. Revocation, refresh
   * reuse, a password reset and account deletion all delete the grant row.
   * Returns whom the grant was issued to, so a token can be held to it.
   */
  findLive(db: DbExecutor, grantId: string): Promise<LiveGrant | undefined>;
}

/** Whom a standing grant was issued to, as oidc-provider stored it. */
export interface LiveGrant {
  /**
   * oidc-provider's accountId: the user id, or `userId:ledgerId` for a grant
   * pinned to one ledger. Every token minted from the grant carries it as `sub`.
   */
  accountId: string;
  /** The OAuth client the grant was approved for; tokens carry it as `client_id`. */
  clientId: string;
}
