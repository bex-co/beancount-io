import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import type { AdapterPayload } from "oidc-provider";
import type { DbExecutor } from "@/drizzle/drizzle";
import {
  GRANT_LEDGER_PIN_MODEL,
  grantLedgerPins,
} from "@/features/oauth/utils/ledger-pin-claims";
import { PostgresAdapter } from "../../oauth-adapter-model";
import { OauthGrantPostgresModel } from "../postgres-impl";

// w41 w1/m3/010: deleting a ledger revokes the OAuth grants approved for that
// repository alone. Rows are written through the same adapter and pin store
// the provider uses, shaped as oidc-provider writes them.

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const DAY = 24 * 60 * 60;
const DELETED_REPO = 7;

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: DbExecutor;
const model = new OauthGrantPostgresModel();

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });
}, 120_000);

afterAll(async () => {
  await pool?.end();
  await container?.stop();
});

beforeEach(async () => {
  await pool.query("TRUNCATE oauth_adapter_storage");
});

const store = (name: string) => new PostgresAdapter(db, name);
const pins = () => grantLedgerPins(store(GRANT_LEDGER_PIN_MODEL), 365 * DAY);

/** A grant and the refresh token and code issued under it. */
async function connect(
  grantId: string,
  accountId: string,
  repoId?: number,
): Promise<void> {
  const clientId = `client_${grantId}`;
  await store("Grant").upsert(
    grantId,
    { kind: "Grant", jti: grantId, accountId, clientId } as AdapterPayload,
    45 * DAY,
  );
  for (const kind of ["RefreshToken", "AuthorizationCode"]) {
    await store(kind).upsert(
      `${kind}_${grantId}`,
      { kind, jti: `${kind}_${grantId}`, accountId, clientId, grantId },
      45 * DAY,
    );
  }
  if (repoId !== undefined) {
    await pins().of({ grantId, accountId }).bind(repoId);
  }
}

async function rows(): Promise<string[]> {
  const result = await pool.query<{ model: string; id: string }>(
    "SELECT model, id FROM oauth_adapter_storage ORDER BY model, id",
  );
  return result.rows.map(({ model: kind, id }) => `${kind}:${id}`);
}

const issuedUnder = (grantId: string) => [
  `AuthorizationCode:AuthorizationCode_${grantId}`,
  `Grant:${grantId}`,
  `${GRANT_LEDGER_PIN_MODEL}:${grantId}`,
  `RefreshToken:RefreshToken_${grantId}`,
];

describe("OauthGrantPostgresModel.revokePinnedToLedger", () => {
  it("removes every grant pinned to the repository, whoever holds it, with its tokens and pin", async () => {
    await connect("grant_owner", "usr_alice:alice/books", DELETED_REPO);
    // A collaborator's connection to the same ledger.
    await connect("grant_collaborator", "usr_bob:alice/books", DELETED_REPO);
    await connect("grant_other_ledger", "usr_alice:alice/main", 70);
    await connect("grant_suffix_ledger", "usr_alice:alice/old", 17);
    await connect("grant_account_wide", "usr_alice");
    // Approved before consent stored the repository: nothing says which one.
    await connect("grant_unbound", "usr_alice:alice/books");
    await store("Session").upsert(
      "session_alice",
      {
        kind: "Session",
        jti: "session_alice",
        uid: "uid_alice",
        accountId: "usr_alice",
        authorizations: { client_grant_owner: { grantId: "grant_owner" } },
      } as AdapterPayload,
      DAY,
    );
    await store("Client").upsert(
      "client_grant_owner",
      { client_id: "client_grant_owner" } as AdapterPayload,
      0,
    );
    const before = await rows();

    await model.revokePinnedToLedger(db, DELETED_REPO);

    const revoked = [
      ...issuedUnder("grant_owner"),
      ...issuedUnder("grant_collaborator"),
    ];
    expect(await rows()).toEqual(
      before.filter((row) => !revoked.includes(row)),
    );
    await expect(model.findLive(db, "grant_owner")).resolves.toBeUndefined();
    await expect(
      model.findLive(db, "grant_collaborator"),
    ).resolves.toBeUndefined();
    for (const standing of [
      "grant_other_ledger",
      "grant_suffix_ledger",
      "grant_account_wide",
      "grant_unbound",
    ]) {
      await expect(model.findLive(db, standing)).resolves.toBeDefined();
    }
  });

  it("removes nothing when no grant is pinned to the repository", async () => {
    await connect("grant_other_ledger", "usr_alice:alice/main", 70);
    await connect("grant_account_wide", "usr_alice");
    const before = await rows();

    await model.revokePinnedToLedger(db, DELETED_REPO);

    expect(await rows()).toEqual(before);
  });
});

// Removing a collaborator, or their leaving, ends the grants that one user
// holds pinned to the ledger, and nobody else's.
describe("OauthGrantPostgresModel.revokeUserPinnedToLedger", () => {
  it("removes the user's grants pinned to the repository or, unbound, naming the ledger, with their tokens and pins", async () => {
    await connect("bob_bound", "usr_bob:alice/shared", 9);
    // Approved under the ledger's earlier name; the stored pin follows it.
    await connect("bob_renamed_since", "usr_bob:alice/older", 9);
    // Approved before consent stored a repository: its next token binds to
    // whatever holds the name, which is this ledger.
    await connect("bob_unbound", "usr_bob:Alice/Shared");
    // Bound elsewhere under the same name: another repository's grant.
    await connect("bob_same_name_other_repo", "usr_bob:alice/shared", 91);
    await connect("bob_other_ledger", "usr_bob:carol/main", 90);
    await connect("bob_account_wide", "usr_bob");
    await connect("alice_bound", "usr_alice:alice/shared", 9);
    await connect("alice_unbound", "usr_alice:alice/shared");
    await connect("bobby_bound", "usr_bobby:alice/shared", 9);
    const before = await rows();

    await model.revokeUserPinnedToLedger(db, "usr_bob", 9, "alice/shared");

    const revoked = [
      ...issuedUnder("bob_bound"),
      ...issuedUnder("bob_renamed_since"),
      ...issuedUnder("bob_unbound").filter(
        (row) => !row.startsWith(`${GRANT_LEDGER_PIN_MODEL}:`),
      ),
    ];
    expect(await rows()).toEqual(
      before.filter((row) => !revoked.includes(row)),
    );
    for (const standing of [
      "bob_same_name_other_repo",
      "bob_other_ledger",
      "bob_account_wide",
      "alice_bound",
      "alice_unbound",
      "bobby_bound",
    ]) {
      await expect(model.findLive(db, standing)).resolves.toBeDefined();
    }
  });
});
