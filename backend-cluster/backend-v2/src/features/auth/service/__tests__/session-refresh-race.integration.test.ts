import "reflect-metadata";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { createCache } from "cache-manager";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { closePool } from "@/drizzle/__tests__/close-pool";
import {
  fakeRedisAdmission as mockFakeRedisAdmission,
  fakeRedisCounter as mockFakeRedisCounter,
} from "@/foundation/redis/__tests__/fake-redis-counter";
import { CliAuthSessionRedisModel } from "@/features/auth/data/cli-auth-session-model/redis-impl";
import { JwtPostgresModel } from "@/features/auth/data/jwt-model";
import { MagicLinkTokenRedisModel } from "@/features/auth/data/magic-link-token-model";
import { UserPostgresModel } from "@/features/auth/data/user-model/postgres-impl";
import { resolveSessionIdentity, type Identity } from "@/server/api/identity";
import { BadUserInputError, UnauthenticatedError } from "@/shared/errors";
import { AuthService } from "../auth-service";
import { CliAuthService } from "../cli-auth-service";

jest.mock("@/foundation/redis/redis-admission", () => mockFakeRedisAdmission);
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);

// The same races as session-refresh-concurrency.test.ts, against PostgreSQL's
// own row locks and READ COMMITTED snapshots. Each pool stands for one server
// instance; the Redis-backed stores are shared, as Redis is.

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");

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

function latch() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** A pause the next call to one model method stops at, once. */
function checkpoint() {
  const reached = latch();
  const resume = latch();
  let armed = false;
  return {
    arm: () => {
      armed = true;
    },
    async pass(): Promise<void> {
      if (!armed) return;
      armed = false;
      reached.open();
      await resume.promise;
    },
    reached: reached.promise,
    resume: resume.open,
  };
}

/** Resolves once some backend is queued on a lock, or after two seconds. */
async function someoneWaitsForALock(): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const { rows } = await pools[0].query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock'",
    );
    if (rows[0].n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

let serial = 0;

async function setUp() {
  const user = new UserPostgresModel();
  const jwt = new JwtPostgresModel({
    secret: "synthetic-refresh-race-signing-secret",
    expMins: 60,
  });
  const name = `racer${++serial}`;
  const account = await user.create(drizzle(pools[0]), {
    email: `${name}@example.com`,
    password: null,
    locale: "en",
    firstName: "Race",
    lastName: "Example",
    ip: "unknown",
    ledger_username: name,
    ledger_password: "synthetic",
  });
  // Where a test holds one instance inside its transaction.
  const beforeInsert = checkpoint();
  const beforeLinkMint = checkpoint();
  const afterSessionsEnded = checkpoint();
  const sessions = {
    isCliSession: () => false,
    revoke: jwt.revoke.bind(jwt),
    exists: jwt.exists.bind(jwt),
    async create(
      db: never,
      id: string,
      options?: Parameters<typeof jwt.create>[2],
    ) {
      await beforeInsert.pass();
      return jwt.create(db, id, options);
    },
    async deleteByUserId(db: never, id: string) {
      await jwt.deleteByUserId(db, id);
      await afterSessionsEnded.pass();
    },
  };
  const magicLinkToken = new MagicLinkTokenRedisModel({ cache: createCache() });
  const regenerateToken = magicLinkToken.regenerateToken.bind(magicLinkToken);
  magicLinkToken.regenerateToken = async (id, expMins) => {
    await beforeLinkMint.pass();
    return regenerateToken(id, expMins);
  };
  const cliAuthSession = new CliAuthSessionRedisModel({ cache: createCache() });
  const service = (pool: Pool) =>
    new AuthService(
      {
        user,
        jwt: sessions,
        magicLinkToken,
        emailToken: {
          findOne: async () => ({ userId: account.id }),
          findOneAndDelete: async () => ({ userId: account.id }),
          deleteByUserId: async () => undefined,
        },
        oauthGrant: { revokeAllForUser: async () => undefined },
      } as never,
      drizzle(pool) as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      async () => false,
    );
  const identity: Identity = {
    userId: account.id,
    method: "session",
    scopes: new Set(),
  };
  const sessionCount = async () => {
    const { rows } = await pools[0].query(
      "SELECT count(*)::int AS n FROM jwts WHERE user_id = $1",
      [account.id],
    );
    return rows[0].n as number;
  };
  const cliAuth = (pool: Pool) =>
    new CliAuthService(
      { user, jwt: sessions, cliAuthSession } as never,
      drizzle(pool),
    );
  const { token } = await jwt.create(drizzle(pools[0]), account.id);
  const browser = await resolveSessionIdentity(token, {
    db: drizzle(pools[0]),
    models: { jwt },
  });
  if (!browser) throw new Error("the browser session does not resolve");
  return {
    first: service(pools[0]),
    second: service(pools[1]),
    firstCli: cliAuth(pools[0]),
    secondCli: cliAuth(pools[1]),
    beforeInsert,
    beforeLinkMint,
    afterSessionsEnded,
    identity,
    browser,
    token,
    sessionCount,
    live: async (presented: string) =>
      (await jwt.verify(drizzle(pools[0]), presented)) !== null,
  };
}

it("spends a token once when two instances refresh it at once", async () => {
  const s = await setUp();

  const outcomes = await Promise.allSettled([
    s.first.refreshToken(s.identity, s.token),
    s.second.refreshToken(s.identity, s.token),
  ]);

  const won = outcomes.filter((o) => o.status === "fulfilled");
  expect(won).toHaveLength(1);
  expect(outcomes).toContainEqual({
    status: "rejected",
    reason: expect.any(UnauthenticatedError),
  });
  expect(await s.live(s.token)).toBe(false);
  expect(await s.sessionCount()).toBe(1);
});

it("refuses a refresh that reaches the database while a reset is ending sessions", async () => {
  const s = await setUp();
  s.afterSessionsEnded.arm();
  const reset = s.first.resetPassword("reset-token", "new-password");
  // The reset has ended the sessions and holds the user row.
  await s.afterSessionsEnded.reached;

  const refresh = s.second.refreshToken(s.identity, s.token).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await someoneWaitsForALock();
  s.afterSessionsEnded.resume();
  await reset;

  expect(await refresh).toEqual({ error: expect.any(UnauthenticatedError) });
  expect(await s.sessionCount()).toBe(0);
});

it("ends the session a refresh issued when the reset waited for it", async () => {
  const s = await setUp();
  s.beforeInsert.arm();
  const refresh = s.first.refreshToken(s.identity, s.token);
  await s.beforeInsert.reached;

  const reset = s.second.resetPassword("reset-token", "new-password");
  await someoneWaitsForALock();
  s.beforeInsert.resume();
  const [refreshed] = await Promise.all([refresh, reset]);

  expect(await s.live(refreshed.token)).toBe(false);
  expect(await s.sessionCount()).toBe(0);
});

const settled = <T>(promise: Promise<T>) =>
  promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );

it("refuses a one-time link to a session a reset is ending", async () => {
  const s = await setUp();
  s.afterSessionsEnded.arm();
  const reset = s.first.resetPassword("reset-token", "new-password");
  await s.afterSessionsEnded.reached;

  const create = settled(s.second.createOneTimeToken(s.browser));
  await someoneWaitsForALock();
  s.afterSessionsEnded.resume();
  await reset;

  expect(await create).toEqual({ error: expect.any(UnauthenticatedError) });
  expect(await s.sessionCount()).toBe(0);
});

it("purges the one-time link a reset waited for", async () => {
  const s = await setUp();
  s.beforeLinkMint.arm();
  const create = s.first.createOneTimeToken(s.browser);
  await s.beforeLinkMint.reached;

  const reset = s.second.resetPassword("reset-token", "new-password");
  await someoneWaitsForALock();
  s.beforeLinkMint.resume();
  const [link] = await Promise.all([create, reset]);

  await expect(
    s.first.signInWithMagicLinkToken({ token: link.id }),
  ).rejects.toBeInstanceOf(BadUserInputError);
  expect(await s.sessionCount()).toBe(0);
});

it("refuses a CLI approval from a session a reset is ending", async () => {
  const s = await setUp();
  const login = await s.firstCli.createSession({ name: "bea" });
  s.afterSessionsEnded.arm();
  const reset = s.first.resetPassword("reset-token", "new-password");
  await s.afterSessionsEnded.reached;

  const approve = settled(
    s.secondCli.authorizeSession(login.userCode, s.browser),
  );
  await someoneWaitsForALock();
  s.afterSessionsEnded.resume();
  await reset;

  expect(await approve).toEqual({ error: expect.any(UnauthenticatedError) });
  expect(await s.firstCli.getSessionStatus(login.deviceCode)).toBe("pending");
  expect(await s.sessionCount()).toBe(0);
});

it("ends the CLI token of an approval the reset waited for", async () => {
  const s = await setUp();
  const login = await s.firstCli.createSession({ name: "bea" });
  s.beforeInsert.arm();
  const approve = s.firstCli.authorizeSession(login.userCode, s.browser);
  await s.beforeInsert.reached;

  const reset = s.second.resetPassword("reset-token", "new-password");
  await someoneWaitsForALock();
  s.beforeInsert.resume();
  await Promise.all([approve, reset]);

  const { token } = await s.secondCli.consumeSession(login.deviceCode);
  expect(await s.live(token)).toBe(false);
  expect(await s.sessionCount()).toBe(0);
});
