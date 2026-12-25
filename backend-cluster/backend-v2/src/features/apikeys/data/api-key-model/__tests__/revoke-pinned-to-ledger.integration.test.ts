import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { closePool } from "@/drizzle/__tests__/close-pool";
import type { DbExecutor } from "@/drizzle/drizzle";
import { ApiKeyPostgresModel } from "../postgres-impl";

// Deleting a ledger revokes the API keys pinned to it alone.

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const DELETED_REPO = 7;
const NOW = new Date("2026-08-29T00:00:00.000Z");

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: DbExecutor;
const model = new ApiKeyPostgresModel();

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });
}, 120_000);

afterAll(async () => {
  await closePool(pool);
  await container?.stop();
});

const mint = (
  id: string,
  userId: string,
  ledgerScope?: string,
  ledgerScopeRepoId?: number,
) =>
  model.create(db, {
    id,
    userId,
    name: id,
    keyDigest: `digest_${id}`,
    keyPrefix: "bcio_abc",
    scopes: ["ledger.read"],
    ledgerScope,
    ledgerScopeRepoId,
  });

describe("ApiKeyPostgresModel.revokePinnedToLedger", () => {
  it("revokes bound and unbound keys of the ledger, whoever holds them, and no others", async () => {
    await mint("bound", "usr_alice", "alice/books", DELETED_REPO);
    await mint("collaborator", "usr_bob", "alice/books", DELETED_REPO);
    // Minted before the ledger took its present name.
    await mint("renamed_since", "usr_alice", "alice/old", DELETED_REPO);
    await mint("unbound", "usr_alice", "alice/books");
    await mint("unbound_other_case", "usr_bob", "Alice/books");
    await mint("already_revoked", "usr_alice", "alice/books", DELETED_REPO);
    const earlier = await model.revoke(
      db,
      "already_revoked",
      "usr_alice",
      new Date("2026-01-01T00:00:00.000Z"),
    );
    // The name belongs to another repository's key.
    await mint("same_name_other_repo", "usr_alice", "alice/books", 17);
    await mint("other_ledger", "usr_alice", "alice/main", 70);
    await mint("unbound_other_ledger", "usr_alice", "alice/books-2");
    await mint("account_wide", "usr_alice");

    await model.revokePinnedToLedger(db, DELETED_REPO, "alice/books", NOW);

    const keys = [
      ...(await model.listByUserId(db, "usr_alice")),
      ...(await model.listByUserId(db, "usr_bob")),
    ];
    expect(
      Object.fromEntries(keys.map((key) => [key.id, key.revokedAt])),
    ).toEqual({
      bound: NOW,
      collaborator: NOW,
      renamed_since: NOW,
      unbound: NOW,
      unbound_other_case: NOW,
      already_revoked: earlier?.revokedAt,
      same_name_other_repo: undefined,
      other_ledger: undefined,
      unbound_other_ledger: undefined,
      account_wide: undefined,
    });
  });
});

// Removing a collaborator, or their leaving, revokes the keys that one user
// holds pinned to the ledger, and nobody else's.
describe("ApiKeyPostgresModel.revokeUserPinnedToLedger", () => {
  it("revokes the user's bound and unbound keys of the ledger, and no one else's", async () => {
    await mint("bob_bound", "usr_bob", "alice/shared", 9);
    await mint("bob_renamed_since", "usr_bob", "alice/older", 9);
    await mint("bob_unbound", "usr_bob", "Alice/Shared");
    await mint("bob_other_ledger", "usr_bob", "carol/main", 90);
    await mint("bob_same_name_other_repo", "usr_bob", "alice/shared", 91);
    await mint("bob_account_wide", "usr_bob");
    await mint("alice_bound", "usr_alice", "alice/shared", 9);
    await mint("alice_unbound", "usr_alice", "alice/shared");
    await mint("carol_bound", "usr_carol", "alice/shared", 9);

    await model.revokeUserPinnedToLedger(db, "usr_bob", 9, "alice/shared", NOW);

    const keys = [
      ...(await model.listByUserId(db, "usr_bob")),
      ...(await model.listByUserId(db, "usr_alice")),
      ...(await model.listByUserId(db, "usr_carol")),
    ].filter((key) => /^(bob|alice|carol)_/.test(key.id));
    expect(
      Object.fromEntries(keys.map((key) => [key.id, key.revokedAt])),
    ).toEqual({
      bob_bound: NOW,
      bob_renamed_since: NOW,
      bob_unbound: NOW,
      bob_other_ledger: undefined,
      bob_same_name_other_repo: undefined,
      bob_account_wide: undefined,
      alice_bound: undefined,
      alice_unbound: undefined,
      carol_bound: undefined,
    });
  });
});
