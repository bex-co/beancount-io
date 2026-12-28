import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { type DbExecutor } from "@/drizzle/drizzle";
import { apiKeys } from "./schema";
import type { ApiKey, CreateApiKeyInput, IApiKeyModel } from "./types";

/** Live keys pinned to one ledger: bound to its repository, or unbound and naming it. */
function livePinnedTo(repoId: number, ledgerId: string) {
  return and(
    // A key revoked earlier keeps its first revocation time.
    isNull(apiKeys.revokedAt),
    or(
      eq(apiKeys.ledgerScopeRepoId, repoId),
      // The host reads ledger names without regard to case, and a pin is
      // stored as it was typed.
      and(
        isNull(apiKeys.ledgerScopeRepoId),
        eq(sql`lower(${apiKeys.ledgerScope})`, ledgerId.toLowerCase()),
      ),
    ),
  );
}

export class ApiKeyPostgresModel implements IApiKeyModel {
  private toPlainObject(row: typeof apiKeys.$inferSelect): ApiKey {
    return {
      id: row.id,
      userId: row.userId,
      name: row.name,
      keyDigest: row.keyDigest,
      keyPrefix: row.keyPrefix,
      scopes: row.scopes,
      ledgerScope: row.ledgerScope ?? undefined,
      ledgerScopeRepoId: row.ledgerScopeRepoId ?? undefined,
      lastUsedAt: row.lastUsedAt ?? undefined,
      expiresAt: row.expiresAt ?? undefined,
      revokedAt: row.revokedAt ?? undefined,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  public async create(
    db: DbExecutor,
    input: CreateApiKeyInput,
  ): Promise<ApiKey> {
    const rows = await db.insert(apiKeys).values(input).returning();
    return this.toPlainObject(rows[0]);
  }

  public async findByDigest(
    db: DbExecutor,
    keyDigest: string,
  ): Promise<ApiKey | null> {
    const rows = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.keyDigest, keyDigest))
      .limit(1);
    return rows[0] ? this.toPlainObject(rows[0]) : null;
  }

  public async findById(db: DbExecutor, id: string): Promise<ApiKey | null> {
    const rows = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.id, id))
      .limit(1);
    return rows[0] ? this.toPlainObject(rows[0]) : null;
  }

  public async listByUserId(db: DbExecutor, userId: string): Promise<ApiKey[]> {
    const rows = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.userId, userId))
      .orderBy(desc(apiKeys.createdAt));
    return rows.map((row: typeof apiKeys.$inferSelect) =>
      this.toPlainObject(row),
    );
  }

  public async countLiveByUserId(
    db: DbExecutor,
    userId: string,
    now: Date,
  ): Promise<number> {
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(apiKeys)
      .where(
        and(
          eq(apiKeys.userId, userId),
          isNull(apiKeys.revokedAt),
          or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, now)),
        ),
      );
    return rows[0]?.count ?? 0;
  }

  public async revoke(
    db: DbExecutor,
    id: string,
    ownerUserId: string,
    revokedAt: Date,
  ): Promise<ApiKey | null> {
    const rows = await db
      .update(apiKeys)
      // Preserve the first revocation timestamp while keeping the operation
      // idempotent. Ownership is part of the atomic write predicate so a
      // direct service call cannot revoke another user's credential.
      .set({
        revokedAt: sql`coalesce(${apiKeys.revokedAt}, ${revokedAt})`,
        updatedAt: revokedAt,
      })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, ownerUserId)))
      .returning();
    return rows[0] ? this.toPlainObject(rows[0]) : null;
  }

  public async revokePinnedToLedger(
    db: DbExecutor,
    repoId: number,
    ledgerId: string,
    revokedAt: Date,
  ): Promise<void> {
    await db
      .update(apiKeys)
      .set({ revokedAt, updatedAt: revokedAt })
      .where(livePinnedTo(repoId, ledgerId));
  }

  public async revokeUserPinnedToLedger(
    db: DbExecutor,
    userId: string,
    repoId: number,
    ledgerId: string,
    revokedAt: Date,
  ): Promise<void> {
    await db
      .update(apiKeys)
      .set({ revokedAt, updatedAt: revokedAt })
      .where(and(eq(apiKeys.userId, userId), livePinnedTo(repoId, ledgerId)));
  }

  public async touchLastUsedAt(
    db: DbExecutor,
    id: string,
    at: Date,
  ): Promise<void> {
    await db.update(apiKeys).set({ lastUsedAt: at }).where(eq(apiKeys.id, id));
  }

  public async bindLedgerScopeRepoId(
    db: DbExecutor,
    id: string,
    repoId: number,
  ): Promise<void> {
    // Only a still-unbound pin: a key already bound to a repository is never
    // moved to another one by a later lookup.
    await db
      .update(apiKeys)
      .set({ ledgerScopeRepoId: repoId })
      .where(and(eq(apiKeys.id, id), isNull(apiKeys.ledgerScopeRepoId)));
  }

  public async deleteByUserId(db: DbExecutor, userId: string): Promise<void> {
    await db.delete(apiKeys).where(eq(apiKeys.userId, userId));
  }
}
