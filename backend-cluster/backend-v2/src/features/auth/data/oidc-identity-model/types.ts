import type { DbExecutor } from "@/drizzle/drizzle";

export interface IOidcIdentityModel {
  findUserId(
    db: DbExecutor,
    issuer: string,
    sub: string,
  ): Promise<string | null>;
  isLinked(db: DbExecutor, userId: string, issuer: string): Promise<boolean>;
  /**
   * False when the provider ID or the account is already linked. A link
   * clears the account's unlink.
   */
  link(
    db: DbExecutor,
    input: { issuer: string; sub: string; userId: string },
  ): Promise<boolean>;
  /** Removes the link and records the unlink, until the next link. */
  unlink(db: DbExecutor, userId: string, issuer: string): Promise<void>;
  /** Whether the account unlinked this issuer and has not linked it since. */
  hasUnlinked(db: DbExecutor, userId: string, issuer: string): Promise<boolean>;
  deleteByUserId(db: DbExecutor, userId: string): Promise<void>;
}
