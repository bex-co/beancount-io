import "reflect-metadata";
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
import { UserPostgresModel } from "../postgres-impl";

// Two instances of a self-hosted server share a database but no process lock.
// Each pool stands for one of them.

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const model = new UserPostgresModel();

let container: StartedPostgreSqlContainer;
let pools: Pool[] = [];

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pools = [1, 2].map(
    () => new Pool({ connectionString: container.getConnectionUri() }),
  );
  await migrate(drizzle(pools[0]), { migrationsFolder: MIGRATIONS });
}, 120_000);

afterAll(async () => {
  await Promise.all(pools.map(closePool));
  await container?.stop();
}, 60_000);

/** Sign up as `name` on one instance, if it sees no account yet. */
const signUp = (pool: Pool, name: string): Promise<boolean> =>
  drizzle(pool).transaction(async (transaction) => {
    const tx = transaction as unknown as DbExecutor;
    await model.lockFirstAccount(tx);
    if ((await model.countUsers(tx)) > 0) return false;
    // Long enough for the other instance to count too, were it not waiting.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await model.create(tx, {
      email: `${name}@example.com`,
      password: null,
      locale: "en",
      firstName: name,
      lastName: "Example",
      ip: "unknown",
      ledger_username: name,
      ledger_password: "synthetic",
    });
    return true;
  });

it("lets one of two instances create the first account", async () => {
  const created = await Promise.all([
    signUp(pools[0], "ada"),
    signUp(pools[1], "bo"),
  ]);

  expect(created.filter(Boolean)).toHaveLength(1);
  expect(await model.countUsers(drizzle(pools[0]))).toBe(1);
});
