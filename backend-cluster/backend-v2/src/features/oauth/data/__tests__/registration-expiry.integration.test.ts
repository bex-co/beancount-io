import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { closePool } from "@/drizzle/__tests__/close-pool";
import {
  createPostgresAdapterFactory,
  deleteExpiredOauthAdapterRecords,
} from "../oauth-adapter-model";
import {
  keepRegisteredClient,
  withRegistrationExpiry,
} from "../registration-expiry";

// The cleanup job deletes by `expires_at` alone, so which registrations it
// takes is decided by what the adapter and an approval leave in that column.

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");

let container: StartedPostgreSqlContainer;
let pool: Pool;

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS });
}, 120_000);

afterAll(async () => {
  await closePool(pool);
  await container?.stop();
}, 60_000);

it("sweeps an unapproved registration after 7 days, never an approved or older one", async () => {
  const db = drizzle(pool);
  const storage = createPostgresAdapterFactory(db);
  const registering = withRegistrationExpiry(storage);

  // As stored before registrations expired.
  await storage("Client").upsert("older", { client_id: "older" }, 0);
  for (const id of ["waiting", "approved"]) {
    // oidc-provider passes no lifetime for either row.
    const none = undefined as unknown as number;
    await registering("Client").upsert(id, { client_id: id }, none);
    await registering("RegistrationAccessToken").upsert(
      `${id}-token`,
      {},
      none,
    );
  }
  await keepRegisteredClient(storage, "approved");
  // A fixed id or a metadata document is not stored, and stays that way.
  await keepRegisteredClient(storage, "claude");

  /** What a sweep leaves once `days` more have passed. */
  const leftAfter = async (days: number) => {
    await pool.query(
      "UPDATE oauth_adapter_storage SET expires_at = expires_at - make_interval(days => $1)",
      [days],
    );
    await deleteExpiredOauthAdapterRecords(db);
    const { rows } = await pool.query(
      "SELECT id FROM oauth_adapter_storage ORDER BY id",
    );
    return rows.map((row) => row.id as string);
  };

  expect(await leftAfter(6)).toEqual([
    "approved",
    "approved-token",
    "older",
    "waiting",
    "waiting-token",
  ]);
  expect(await leftAfter(2)).toEqual(["approved", "older"]);
  expect(await storage("Client").find("approved")).toEqual({
    client_id: "approved",
  });
});
