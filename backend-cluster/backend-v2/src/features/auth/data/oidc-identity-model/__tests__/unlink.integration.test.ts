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
import { UserPostgresModel } from "@/features/auth/data/user-model/postgres-impl";
import { OidcIdentityPostgresModel } from "../postgres-impl";

// An unlink holds against sign-in by email until the account links again.

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const ISSUER = "https://id.example.com/realms/home";

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: DbExecutor;
const model = new OidcIdentityPostgresModel();
const users = new UserPostgresModel();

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

const addUser = async (name: string) =>
  (
    await users.create(db, {
      email: `${name}@example.com`,
      password: "hashed",
      ip: "",
      ledger_username: name,
      ledger_password: "secret",
    })
  ).id;

describe("OidcIdentityPostgresModel unlinks", () => {
  it("records the unlink per account and issuer", async () => {
    const kept = await addUser("kept");
    expect(
      await model.link(db, { issuer: ISSUER, sub: "kept", userId: kept }),
    ).toBe(true);

    await model.unlink(db, kept, ISSUER);
    await model.unlink(db, kept, ISSUER);

    expect(await model.isLinked(db, kept, ISSUER)).toBe(false);
    expect(await model.hasUnlinked(db, kept, ISSUER)).toBe(true);
    expect(await model.hasUnlinked(db, kept, "https://other.example.com")).toBe(
      false,
    );
    expect(await model.hasUnlinked(db, "usr_bystander", ISSUER)).toBe(false);
  });

  it("clears the unlink on a link, and keeps it when the link is refused", async () => {
    const relinks = await addUser("relinks");
    const refused = await addUser("refused");
    await model.unlink(db, relinks, ISSUER);
    await model.unlink(db, refused, ISSUER);

    expect(
      await model.link(db, { issuer: ISSUER, sub: "relinks", userId: relinks }),
    ).toBe(true);
    expect(await model.hasUnlinked(db, relinks, ISSUER)).toBe(false);

    // Another account holds this provider ID.
    expect(
      await model.link(db, { issuer: ISSUER, sub: "relinks", userId: refused }),
    ).toBe(false);
    expect(await model.hasUnlinked(db, refused, ISSUER)).toBe(true);
  });

  it("goes with the deleted account", async () => {
    const cleared = await addUser("cleared");
    const cascaded = await addUser("cascaded");
    await model.unlink(db, cleared, ISSUER);
    await model.unlink(db, cascaded, ISSUER);

    await model.deleteByUserId(db, cleared);
    await users.deleteByUserId(db, cascaded);

    expect(await model.hasUnlinked(db, cleared, ISSUER)).toBe(false);
    expect(await model.hasUnlinked(db, cascaded, ISSUER)).toBe(false);
  });
});
