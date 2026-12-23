import { PgDialect } from "drizzle-orm/pg-core";
import { ApiKeyPostgresModel } from "../postgres-impl";

const mockDb = {
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  returning: jest.fn(),
} as any;

describe("ApiKeyPostgresModel", () => {
  beforeEach(() => jest.clearAllMocks());

  it("binds an idempotent revocation update to both key id and owner", async () => {
    const revokedAt = new Date("2026-08-29T00:00:00.000Z");
    mockDb.returning.mockResolvedValue([
      {
        id: "akey_1",
        userId: "usr_1",
        name: "CI",
        keyDigest: "digest",
        keyPrefix: "bcio_public",
        scopes: ["ledger.read"],
        ledgerScope: null,
        lastUsedAt: null,
        expiresAt: null,
        revokedAt,
        createdAt: revokedAt,
        updatedAt: revokedAt,
      },
    ]);

    await expect(
      new ApiKeyPostgresModel().revoke(mockDb, "akey_1", "usr_1", revokedAt),
    ).resolves.toMatchObject({ id: "akey_1", userId: "usr_1", revokedAt });

    const predicate = mockDb.where.mock.calls[0][0];
    const predicateQuery = new PgDialect().sqlToQuery(predicate);
    expect(predicateQuery.sql.toLowerCase()).toContain("and");
    expect(predicateQuery.params).toEqual(["akey_1", "usr_1"]);

    const update = mockDb.set.mock.calls[0][0];
    const revokedAtQuery = new PgDialect().sqlToQuery(update.revokedAt);
    expect(revokedAtQuery.sql.toLowerCase()).toContain("coalesce");
    expect(revokedAtQuery.params).toEqual([revokedAt]);
  });

  it("revokes only live keys bound to the repository, or unbound and naming the ledger", async () => {
    const revokedAt = new Date("2026-08-29T00:00:00.000Z");
    await new ApiKeyPostgresModel().revokePinnedToLedger(
      mockDb,
      7,
      "Alice/books",
      revokedAt,
    );

    expect(mockDb.set).toHaveBeenCalledWith({
      revokedAt,
      updatedAt: revokedAt,
    });
    const predicate = new PgDialect().sqlToQuery(mockDb.where.mock.calls[0][0]);
    expect(predicate.sql).toBe(
      '("api_keys"."revoked_at" is null and ("api_keys"."ledger_scope_repo_id" = $1 or ("api_keys"."ledger_scope_repo_id" is null and lower("api_keys"."ledger_scope") = $2)))',
    );
    expect(predicate.params).toEqual([7, "alice/books"]);
  });

  // Also run against Postgres (revoke-pinned-to-ledger integration test).
  it("revokes one user's live keys pinned to the ledger, and no one else's", async () => {
    const revokedAt = new Date("2026-08-29T00:00:00.000Z");
    await new ApiKeyPostgresModel().revokeUserPinnedToLedger(
      mockDb,
      "usr_bob",
      7,
      "Alice/books",
      revokedAt,
    );

    expect(mockDb.set).toHaveBeenCalledWith({
      revokedAt,
      updatedAt: revokedAt,
    });
    const predicate = new PgDialect().sqlToQuery(mockDb.where.mock.calls[0][0]);
    expect(predicate.sql).toBe(
      '("api_keys"."user_id" = $1 and ("api_keys"."revoked_at" is null and ("api_keys"."ledger_scope_repo_id" = $2 or ("api_keys"."ledger_scope_repo_id" is null and lower("api_keys"."ledger_scope") = $3))))',
    );
    expect(predicate.params).toEqual(["usr_bob", 7, "alice/books"]);
  });
});
