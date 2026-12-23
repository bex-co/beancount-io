import {
  and,
  eq,
  inArray,
  notInArray,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { type DbExecutor } from "@/drizzle/drizzle";
import { GRANT_LEDGER_PIN_MODEL } from "@/features/oauth/utils/ledger-pin-claims";
import { oauthAdapterStorage } from "../oauth-adapter-model/schema";
import { PostgresAdapter } from "../oauth-adapter-model/postgres-impl";
import type { IOauthGrantModel, LiveGrant } from "./types";

/**
 * The user an adapter row belongs to. oidc-provider's `accountId` is the bare
 * user id for identity and account-wide grants and `userId:ledgerId` for a
 * grant pinned to one ledger (oidc-route.ts), so compare its first segment.
 */
const rowUserId = sql`split_part(${oauthAdapterStorage.payload}->>'accountId', ':', 1)`;

/**
 * Delete the grants with these ids, and every row that names one of them:
 * refresh tokens, codes, stored access tokens and ledger pins. A JWT access
 * token is not stored; `findLive` no longer finding its grant stops it.
 */
async function deleteGrants(
  db: DbExecutor,
  grantIds: SQLWrapper,
): Promise<void> {
  await db
    .delete(oauthAdapterStorage)
    .where(
      or(
        and(
          eq(oauthAdapterStorage.model, "Grant"),
          inArray(oauthAdapterStorage.id, grantIds),
        ),
        inArray(oauthAdapterStorage.grantId, grantIds),
      ),
    );
}

export class OauthGrantPostgresModel implements IOauthGrantModel {
  public async revokeAllForUser(db: DbExecutor, userId: string): Promise<void> {
    const ownedByUser = sql`${rowUserId} = ${userId}`;
    const grants = db
      .select({ id: oauthAdapterStorage.id })
      .from(oauthAdapterStorage)
      .where(and(eq(oauthAdapterStorage.model, "Grant"), ownedByUser));

    // Rows carrying the account (Grant, Session, RefreshToken, AuthorizationCode,
    // …) and rows that only carry a grant id. Clients and registration tokens
    // carry neither, so they stay.
    await db
      .delete(oauthAdapterStorage)
      .where(or(ownedByUser, inArray(oauthAdapterStorage.grantId, grants)));
  }

  public async revokePinnedToLedger(
    db: DbExecutor,
    ledgerRepoId: number,
  ): Promise<void> {
    // A ledger pin row is keyed by its grant's id and stores the repository
    // as a JSON number; `->>` reads it as text, so compare it as text.
    const pinnedGrants = db
      .select({ id: oauthAdapterStorage.id })
      .from(oauthAdapterStorage)
      .where(
        and(
          eq(oauthAdapterStorage.model, GRANT_LEDGER_PIN_MODEL),
          sql`${oauthAdapterStorage.payload}->>'ledgerRepoId' = ${String(ledgerRepoId)}`,
        ),
      );

    await deleteGrants(db, pinnedGrants);
  }

  public async revokeUserPinnedToLedger(
    db: DbExecutor,
    userId: string,
    ledgerRepoId: number,
    ledgerId: string,
  ): Promise<void> {
    const pinRows = db
      .select({ id: oauthAdapterStorage.id })
      .from(oauthAdapterStorage)
      .where(eq(oauthAdapterStorage.model, GRANT_LEDGER_PIN_MODEL));
    // The user's grants whose stored pin names the repository, and those
    // with no stored pin whose account id names the ledger: such a grant
    // binds, at its next token, to whatever holds that name, which is this
    // ledger. Names are compared as the host reads them, without case.
    const revoked = db
      .select({ id: oauthAdapterStorage.id })
      .from(oauthAdapterStorage)
      .where(
        and(
          sql`${rowUserId} = ${userId}`,
          or(
            and(
              eq(oauthAdapterStorage.model, GRANT_LEDGER_PIN_MODEL),
              sql`${oauthAdapterStorage.payload}->>'ledgerRepoId' = ${String(ledgerRepoId)}`,
            ),
            and(
              eq(oauthAdapterStorage.model, "Grant"),
              sql`lower(${oauthAdapterStorage.payload}->>'accountId') = ${`${userId}:${ledgerId}`.toLowerCase()}`,
              notInArray(oauthAdapterStorage.id, pinRows),
            ),
          ),
        ),
      );

    await deleteGrants(db, revoked);
  }

  // The provider's own read of a Grant row, so "live" cannot mean something
  // here that it does not mean at the token endpoint. The row it reads already
  // names the account and client, so holding a token to them costs no query.
  public async findLive(
    db: DbExecutor,
    grantId: string,
  ): Promise<LiveGrant | undefined> {
    const grant = await new PostgresAdapter(db, "Grant").find(grantId);
    const { accountId, clientId } = grant ?? {};
    return typeof accountId === "string" && typeof clientId === "string"
      ? { accountId, clientId }
      : undefined;
  }
}
