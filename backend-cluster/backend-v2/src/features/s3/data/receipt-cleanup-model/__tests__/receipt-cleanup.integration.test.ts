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
import { ReceiptCleanupPostgresModel } from "../postgres-impl";

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const createdAt = new Date("2026-06-01T09:00:00Z");
const first = new Date("2026-12-01T10:00:00.123Z");
const second = new Date("2026-12-02T10:00:00.456Z");
const missingSince = new Date("2026-12-03T04:25:00Z");

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: DbExecutor;
const model = new ReceiptCleanupPostgresModel();
const record = (recordedAt: Date, ledgerRepoId = 42) =>
  model.record(db, { ledgerRepoId, ledgerCreatedAt: createdAt, recordedAt });

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  // A time read back must not depend on the database's own zone.
  pool = new Pool({
    connectionString: container.getConnectionUri(),
    options: "-c TimeZone=America/Los_Angeles",
  });
  db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });
}, 120_000);

afterAll(async () => {
  await closePool(pool);
  await container?.stop();
});

beforeEach(() => pool.query("delete from receipt_cleanups"));

describe("ReceiptCleanupPostgresModel", () => {
  it("reads every time back as it was written, on a database that is not on UTC", async () => {
    await record(first);
    const [row] = await model.list(db);
    await model.markMissing(db, row, missingSince);

    expect(await model.list(db)).toEqual([
      {
        id: expect.stringMatching(/^rcln_/),
        ledgerRepoId: 42,
        ledgerCreatedAt: createdAt,
        recordedAt: first,
        missingSince,
      },
    ]);
  });

  it("keeps one row per ledger, with its latest deletion and no longer missing", async () => {
    await record(first);
    const [row] = await model.list(db);
    await model.markMissing(db, row, missingSince);
    await record(second);

    expect(await model.list(db)).toEqual([
      { ...row, recordedAt: second, missingSince: null },
    ]);
  });

  it("neither marks nor removes a row recorded again since it was read", async () => {
    await record(first);
    const [stale] = await model.list(db);
    await record(second);

    await model.markMissing(db, stale, missingSince);
    await model.remove(db, stale);
    const [fresh] = await model.list(db);
    expect(fresh).toMatchObject({ recordedAt: second, missingSince: null });

    await model.remove(db, fresh);
    expect(await model.list(db)).toEqual([]);
  });

  it("forgets every ledger's missing time at once", async () => {
    await record(first, 42);
    await record(second, 43);
    for (const row of await model.list(db))
      await model.markMissing(db, row, missingSince);

    await model.clearMissing(db);
    expect(
      (await model.list(db)).map((row) => [row.ledgerRepoId, row.missingSince]),
    ).toEqual([
      [42, null],
      [43, null],
    ]);
  });
});
