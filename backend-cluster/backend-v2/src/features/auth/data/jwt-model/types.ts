type UserId = string;

/**
 * The CLI's credential lives 30 days, not the browser session's year.
 *
 * The ceremony's whole purpose is to hand a token to a machine that keeps it on
 * disk, where it is neither watched nor logged out of. A shorter life is the one
 * thing that bounds a token nobody notices has escaped.
 */
export const CLI_SESSION_TTL_MINS = 30 * 24 * 60;

type AuthJwt = {
  jti: string;
  sub: UserId;
  exp: number;
  iat: number;
  /**
   * Whether the token was minted for the CLI. Signed into every session token
   * `create` mints; absent on tokens minted before the claim existed.
   */
  cli?: boolean;
};

/** What a session token is minted for, beyond the user it names. */
type SessionTokenOptions = {
  /**
   * A CLI sign-in: the token carries `cli: true` and lives
   * `CLI_SESSION_TTL_MINS`, or less where the deployment gives a browser less.
   */
  cli?: boolean;
  /**
   * A fixed moment the token ends by, for one that replaces a token with a
   * deadline to keep.
   */
  notAfter?: Date;
};

/**
 * A verified session token, with the lifetime its own claims assert.
 *
 * `verify` used to return a bare user id and drop `exp`/`iat` on the floor.
 * Token introspection (ADR 0017) has to report when a credential expires, and
 * re-decoding the token a second time to learn it would mean two places that
 * can disagree about what a token says.
 */
type SessionJwtVerification = {
  userId: UserId;
  /** Stable session row id from the verified JWT's `jti`, never the raw JWT. */
  tokenId: string;
  /** Seconds since the Unix epoch, from the token's `iat`. */
  issuedAt: number;
  /** Seconds since the Unix epoch, from the token's `exp`. */
  expiresAt: number;
  /** The token's `cli` claim; undefined for a token minted before it existed. */
  cli?: boolean;
};

/**
 * Database executor type - represents any database connection/transaction.
 * This allows the interface to remain database-agnostic while supporting transactions.
 */
type DbExecutor = any;

// Database-agnostic interface
// All methods now accept a DbExecutor as the first parameter to support transactions.
export interface IJwtModel {
  /**
   * Mint a session JWT, signing into it whether it is a CLI sign-in. A browser
   * session lives the configured session life; a CLI one has no reason to
   * inherit a browser session's year (`SessionTokenOptions`).
   */
  create(
    db: DbExecutor,
    userId: string,
    options?: SessionTokenOptions,
  ): Promise<{ token: string; expireAt: Date }>;
  /**
   * Whether a session is a CLI sign-in rather than a browser one, told by the
   * token's signed `cli` claim, so at every configured session life and across
   * a change to it. A token minted before the claim existed is told by its
   * lifetime instead, until those tokens have all expired.
   */
  isCliSession(session: {
    cli?: boolean;
    issuedAt?: number;
    expiresAt?: number;
  }): boolean;
  /**
   * Check signature *and* that the session row still exists — logout deletes
   * it, so a structurally valid token whose row is gone is not valid here.
   */
  verify(db: DbExecutor, token: string): Promise<SessionJwtVerification | null>;
  /**
   * Whether the session row a verified token named (its `tokenId`) is still
   * there: logout, a refresh and a password reset each delete it.
   */
  exists(db: DbExecutor, tokenId: string): Promise<boolean>;
  /**
   * Delete the token's session row. True only when this call deleted it: a
   * token already logged out, rotated or ended by a password reset gives false.
   */
  revoke(db: DbExecutor, token: string): Promise<boolean>;
  deleteByUserId(db: DbExecutor, userId: string): Promise<void>;
  deleteExpired(db: DbExecutor): Promise<void>;
}

// `UserId` stays local: it was exported only because `verify` used to return
// one bare. It now returns a `SessionJwtVerification`, which is what callers
// need — the alias is an internal spelling of `string`.
export type { AuthJwt, SessionJwtVerification, SessionTokenOptions };
