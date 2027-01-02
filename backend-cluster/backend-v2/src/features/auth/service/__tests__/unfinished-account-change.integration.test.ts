import "reflect-metadata";
import {
  fakeRedisAdmission as mockFakeRedisAdmission,
  fakeRedisAdmissionState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { createCache } from "cache-manager";
import { eq, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { config as shippedConfig } from "@/config/config";
import { closePool } from "@/drizzle/__tests__/close-pool";
import { users } from "@/features/auth/data/user-model/schema";
import {
  buildServiceLayer,
  type ClientFactoryLayer,
} from "@/foundation/composition";
import { FavaClientFactory } from "@/foundation/clients/fava-client-factory";
import { GiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import { PostgresRedisImpl } from "@/foundation/models/postgres-redis-impl";
import type { Identity } from "@/server/api/identity";
import { createCacheHelper } from "@/shared/cache";
import { lock } from "@/shared/lock";
import { logger } from "@/shared/logger";
import { FakeGitHost, type Fate } from "../../__tests__/fake-git-host-accounts";

/**
 * A change of username or address and a sign-up, each made at the Git host and
 * in our database, when the answer of the one or the commit of the other is
 * lost (w31-routine/792). The services, clients and models are the shipped
 * ones, against PostgreSQL. The Git host is a stand-in that answers over HTTP.
 */

jest.mock("@/shared/logger", () => {
  const log = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    child: () => log,
  };
  return { logger: log };
});

jest.mock("@/foundation/redis/redis-admission", () => mockFakeRedisAdmission);
jest.mock("@/features/auth/operations/is-pwned-password", () => ({
  isPwnedPassword: async () => false,
}));

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const host = new FakeGitHost();
const config = {
  ...shippedConfig,
  favaApi: { baseUrl: "", adminUser: "admin", adminPassword: "fixture" },
  jwt: { ...shippedConfig.jwt, secret: "fixture-secret" },
  tempAssetS3: { ...shippedConfig.tempAssetS3, region: "us-east-1" },
};
const giteaUrl = shippedConfig.gitea.internalBaseUrl;

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: NodePgDatabase;
/** The next transaction does its work and ends without a commit. */
let dies = false;

beforeAll(async () => {
  await host.start();
  config.favaApi.baseUrl = host.url;
  shippedConfig.gitea.internalBaseUrl = host.url;
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });
  const transaction = db.transaction.bind(db);
  jest.spyOn(db, "transaction").mockImplementation((run) =>
    transaction(async (tx) => {
      const result = await run(tx);
      if (!dies) return result;
      dies = false;
      throw new Error("the process ended");
    }),
  );
}, 120_000);

afterAll(async () => {
  shippedConfig.gitea.internalBaseUrl = giteaUrl;
  await closePool(pool);
  await container?.stop();
  await host.stop();
}, 60_000);

let services: ReturnType<typeof buildServiceLayer>;
let cache: ReturnType<typeof createCache>;

const sendMail = jest.fn(async (_mail: { subject: string }) => undefined);
/** A server; another one is what is there after a restart. */
const build = () => {
  const models = new PostgresRedisImpl(db, cache, config);
  const built = buildServiceLayer({
    database: { db, models } as never,
    clients: {
      favaClientFactory: new FavaClientFactory(models, db, config),
      giteaClientFactory: new GiteaClientFactory(models, db, config),
      plaidClient: {},
      sendgrid: { sendMail },
      cacheHelper: createCacheHelper(cache),
    } as unknown as ClientFactoryLayer,
    config,
  });
  jest.spyOn(built.stripe, "listSubscriptions").mockResolvedValue([]);
  return built;
};

beforeEach(async () => {
  jest.clearAllMocks();
  await db.execute(sql`truncate ${users} cascade`);
  host.reset();
  fakeRedisAdmissionState.reset();
  dies = false;
  cache = createCache();
  services = build();
});

const identity = (userId: string): Identity => ({
  userId,
  method: "session",
  scopes: new Set(),
});
const ALICE = "user_alice";
const BOB = "user_bob";

/** A user as sign-up leaves one, with a ledger. */
const join_ = async (userId: string, name: string) => {
  const email = `${name}@example.com`;
  const password = `password-of-${name}`;
  await db.insert(users).values({
    id: userId,
    email,
    ledger_username: name,
    ledger_password: password,
  });
  return host.add(name, password, email, ["books"]);
};
const row = async (userId: string) =>
  (await db.select().from(users).where(eq(users.id, userId)))[0]!;
const rename = (userId: string, name: string, on = services) =>
  on.account.updateUsername(identity(userId), name);
const profile = (userId: string) =>
  services.account.getUserProfile(identity(userId), userId);
/** What becomes of each change in turn; the last stands for all after it. */
const fates = (...turns: Fate[]) => {
  host.fate = () => (turns.length > 1 ? turns.shift()! : turns[0]!);
};
const answers = () => fates("answered");

/** Both sides agree on `name`, and the user's ledgers can be read. */
const expectTogether = async (userId: string, name: string) => {
  const { ledger_username, ledger_password } = await row(userId);
  expect(ledger_username).toBe(name);
  expect(host.opens(name, ledger_password)?.login).toBe(name);
  await expect(profile(userId)).resolves.toMatchObject({
    username: name,
    limits: { ledgersUsed: 1 },
  });
};
const unconfirmed = {
  category: "SERVICE_UNAVAILABLE",
  metadata: { reasonCode: "WRITE_UNCONFIRMED" },
};
/** What was logged, but for the ledger client's own line for every failed call. */
const logged = (...without: string[]) => {
  const { warn, error } = logger as unknown as Record<string, jest.Mock>;
  const said = JSON.stringify(
    [...warn!.mock.calls, ...error!.mock.calls].filter(
      ([message]) => message !== "[Fava API] failed",
    ),
  );
  for (const name of without) expect(said).not.toContain(name);
  return said;
};

describe("a change of username", () => {
  beforeEach(() => join_(ALICE, "alice"));

  it.each<[string, Fate[]]>([
    ["is made and its answer is lost", ["lost"]],
    ["is made and answered with an empty 500", ["500"]],
    ["does not arrive the first time", ["never", "answered"]],
    ["arrives after it was sent again", ["late", "lost"]],
  ])("succeeds when it %s", async (_how, turns) => {
    fates(...turns);
    await expect(rename(ALICE, "alicia")).resolves.toMatchObject({
      username: "alicia",
      limits: { ledgersUsed: 1 },
    });
    answers();
    host.land();
    await expectTogether(ALICE, "alicia");
  });

  /** Every way that leaves the Git host ahead of our row. */
  const LEAVES_APART: [string, () => Promise<void>][] = [
    [
      "the change lands after we gave up",
      async () => {
        fates("late");
        await expect(rename(ALICE, "alicia")).rejects.toMatchObject(
          unconfirmed,
        );
        host.land();
      },
    ],
    [
      "the Git host cannot be asked either",
      async () => {
        fates("lost");
        host.silent = true;
        await expect(rename(ALICE, "alicia")).rejects.toMatchObject(
          unconfirmed,
        );
        host.silent = false;
      },
    ],
    [
      "the process ends before the commit",
      async () => {
        dies = true;
        await expect(rename(ALICE, "alicia")).rejects.toThrow("ended");
      },
    ],
  ];
  const MENDS: [string, string, () => Promise<unknown>][] = [
    ["the same change", "alicia", () => rename(ALICE, "alicia", build())],
    ["another name", "ally", () => rename(ALICE, "ally", build())],
    ["the old name", "alice", () => rename(ALICE, "alice", build())],
    ["reading the profile", "alicia", () => profile(ALICE)],
  ];
  it.each(
    LEAVES_APART.flatMap(([when, leave]) =>
      MENDS.map(([how, name, mend]) => [when, how, name, leave, mend] as const),
    ),
  )("when %s, is mended by %s", async (_when, _how, name, leave, mend) => {
    await leave();
    answers();
    const { ledger_username, ledger_password } = await row(ALICE);
    expect(ledger_username).toBe("alice");
    expect(host.opens("alice", ledger_password)).toBeUndefined();

    await mend();

    await expectTogether(ALICE, name);
    expect(host.accounts).toHaveLength(1);
  });

  it("is mended by the profile when it lands after the next one", async () => {
    fates("late");
    await expect(rename(ALICE, "alicia")).rejects.toMatchObject(unconfirmed);
    answers();
    await rename(ALICE, "ally");
    host.land();
    await expect(profile(ALICE)).resolves.toMatchObject({ username: "alicia" });
    await expectTogether(ALICE, "alicia");
  });

  it("makes credential pins look their ledgers up again, mended by the profile too", async () => {
    const forget = jest.spyOn(services.ledgerPinCache, "forget");
    dies = true;
    await expect(rename(ALICE, "alicia")).rejects.toThrow("ended");
    expect(forget).toHaveBeenCalledTimes(1);
    await profile(ALICE);
    expect(forget).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["taken", "Username conflict: taken"],
    ["user", "Username conflict: user is reserved"],
  ])(
    "to %s is refused with its own message and changes nothing",
    async (name, message) => {
      host.add("taken", "not-alice", "taken@example.com");
      await expect(rename(ALICE, name)).rejects.toMatchObject({
        category: "CONFLICT",
        message,
      });
      await expectTogether(ALICE, "alice");
      expect(host.changes).toHaveLength(1);
    },
  );

  it("does not go out twice when the Git host was never reached", async () => {
    const closed = new FakeGitHost();
    await closed.start();
    await closed.stop();
    config.favaApi.baseUrl = closed.url;
    try {
      await expect(rename(ALICE, "alicia", build())).rejects.toMatchObject({
        category: "SERVICE_UNAVAILABLE",
        metadata: expect.not.objectContaining({
          reasonCode: "WRITE_UNCONFIRMED",
        }),
      });
    } finally {
      config.favaApi.baseUrl = host.url;
    }
    await expectTogether(ALICE, "alice");
  });

  it.each<Fate>(["answered", "lost"])(
    "at once with another and a new address, on two servers, ends with one name (%s)",
    async (fate) => {
      // Two servers do not share the lock; the row's is the database's.
      const unlocked = jest
        .spyOn(lock, "acquire")
        .mockImplementation(((_key: string, run: () => unknown) =>
          run()) as never);
      fates(fate);
      await Promise.all([
        rename(ALICE, "alicia"),
        rename(ALICE, "ally", build()),
        services.account.updateEmail(ALICE, "new@example.com"),
      ]);
      unlocked.mockRestore();
      answers();
      const { ledger_username } = await row(ALICE);
      expect(["alicia", "ally"]).toContain(ledger_username);
      await expectTogether(ALICE, ledger_username);
      expect((await row(ALICE)).email).toBe("new@example.com");
      expect(host.accounts[0]!.emails[0]).toBe("new@example.com");
    },
  );

  it.each<Fate>(["answered", "lost"])(
    "of two users to one name gives it to one (%s)",
    async (fate) => {
      await join_(BOB, "bob");
      fates(fate);
      const ends = await Promise.allSettled([
        rename(ALICE, "shared"),
        rename(BOB, "shared"),
      ]);
      answers();
      expect(ends.map(({ status }) => status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      const won = ends[0]!.status === "fulfilled";
      await expectTogether(ALICE, won ? "shared" : "alice");
      await expectTogether(BOB, won ? "bob" : "shared");
    },
  );

  it("never touches an account that is not the user's", async () => {
    const bobs = await join_(BOB, "bob");
    // Alice's row names Bob's account, as no change here can make it.
    await db
      .update(users)
      .set({ ledger_username: "bob" })
      .where(eq(users.id, ALICE));

    await expect(rename(ALICE, "alicia")).rejects.toMatchObject({
      category: "INTERNAL_SERVER_ERROR",
    });
    await expect(
      services.account.updateEmail(ALICE, "new@example.com"),
    ).rejects.toMatchObject({ category: "INTERNAL_SERVER_ERROR" });
    await expect(profile(ALICE)).resolves.toMatchObject({
      username: "bob",
      limits: { ledgersUsed: 0 },
    });

    expect(host.changes).toEqual([]);
    expect(bobs).toMatchObject({ login: "bob", emails: ["bob@example.com"] });
    await expectTogether(BOB, "bob");
    expect(logged("alice@", "bob")).toContain(ALICE);
  });

  it("does not take a name that another row has", async () => {
    dies = true;
    await expect(rename(ALICE, "alicia")).rejects.toThrow("ended");
    await db.insert(users).values({
      id: BOB,
      email: "bob@example.com",
      ledger_username: "alicia",
      ledger_password: "password-of-bob",
    });
    await profile(ALICE);
    expect((await row(ALICE)).ledger_username).toBe("alice");
    expect(logged("alicia", "alice@")).toContain(ALICE);
  });

  it("asks the Git host nothing for the profile of an account that is whole", async () => {
    await profile(ALICE);
    expect(host.questions).toEqual([]);
  });
});

// A name from before the rule, or from before Gitea had it (1.19).
describe("an account whose name the Git host would refuse today", () => {
  beforeEach(() => join_(ALICE, "alice_"));

  it("works, and keeps its name when a save repeats it", async () => {
    await expectTogether(ALICE, "alice_");
    await rename(ALICE, "alice_");
    await services.account.updateProfile(identity(ALICE), {
      firstName: "Alice",
      lastName: "Example",
    });
    await expectTogether(ALICE, "alice_");
    expect(await row(ALICE)).toMatchObject({ firstName: "Alice" });
  });

  it("can take a name in the rule, and no other like its own", async () => {
    await expect(rename(ALICE, "alice__")).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
      metadata: { field: "username" },
    });
    await expectTogether(ALICE, "alice_");
    await rename(ALICE, "alice");
    await expectTogether(ALICE, "alice");
  });
});

describe("a change of address", () => {
  const change = () =>
    services.account.updateEmail(ALICE, "Alice.New@example.com ");
  const expectAddress = async () => {
    expect((await row(ALICE)).email).toBe("alice.new@example.com");
    expect(host.accounts[0]!.emails[0]).toBe("alice.new@example.com");
  };
  beforeEach(() => join_(ALICE, "alice"));

  it.each<[string, Fate[]]>([
    ["is made and its answer is lost", ["lost"]],
    ["is made and answered with an empty 500", ["500"]],
    ["does not arrive the first time", ["never", "answered"]],
  ])("succeeds when it %s", async (_how, turns) => {
    fates(...turns);
    await change();
    await expectAddress();
  });

  it("is finished by a repeat when it lands after we gave up", async () => {
    fates("late");
    await expect(change()).rejects.toMatchObject(unconfirmed);
    host.land();
    answers();
    expect((await row(ALICE)).email).toBe("alice@example.com");
    await change();
    await expectAddress();
  });

  it("is refused for an address that another account has", async () => {
    host.add("other", "not-alice", "alice.new@example.com");
    await expect(change()).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
      message: expect.stringContaining("already in use"),
    });
    expect((await row(ALICE)).email).toBe("alice@example.com");
  });
});

describe("a sign-up", () => {
  const EMAIL = "carol@example.com";
  const signUp = (username: string | null = "carol", on = services) =>
    on.auth.registerUser({
      email: EMAIL,
      password: "hashed",
      firstName: "Carol",
      lastName: "Example",
      username,
      ip: "unknown",
    });
  const carol = async () =>
    (await db.select().from(users).where(eq(users.email, EMAIL)))[0];
  /** One account on each side, each the other's. */
  const expectWhole = async (name: string) => {
    const user = (await carol())!;
    expect(user.ledger_username).toBe(name);
    expect(host.accounts).toEqual([
      expect.objectContaining({
        login: name,
        password: user.ledger_password,
        emails: [EMAIL],
      }),
    ]);
  };

  it.each<[string, Fate[]]>([
    ["is made and its answer is lost", ["lost"]],
    ["is made and answered with an empty 500", ["500"]],
    ["does not arrive the first time", ["never", "answered"]],
  ])("succeeds when its account on the Git host %s", async (_how, turns) => {
    fates(...turns);
    await expect(signUp()).resolves.toHaveProperty("token");
    await expectWhole("carol");
  });

  const LEAVES_ACCOUNT: [string, () => Promise<void>][] = [
    [
      "the account was made after we gave up",
      async () => {
        fates("late");
        await expect(signUp()).rejects.toMatchObject(unconfirmed);
        host.land();
      },
    ],
    [
      "the process ended before the commit",
      async () => {
        dies = true;
        await expect(signUp()).rejects.toThrow("ended");
      },
    ],
  ];
  it.each(
    LEAVES_ACCOUNT.flatMap(([when, leave]) =>
      [
        ["the same name", "carol", "carol"] as const,
        ["another name", "caroline", "caroline"] as const,
        ["no name", null, "carol"] as const,
      ].map(([how, asked, name]) => [when, how, asked, name, leave] as const),
    ),
  )(
    "when %s, succeeds the second time with %s",
    async (_when, _how, asked, name, leave) => {
      await leave();
      answers();
      expect(await carol()).toBeUndefined();
      const { id } = host.accounts[0]!;

      await expect(signUp(asked, build())).resolves.toHaveProperty("token");

      await expectWhole(name);
      expect(host.accounts[0]!.id).toBe(id);
    },
  );

  it("with a provider finishes one that began with a password", async () => {
    dies = true;
    await expect(signUp()).rejects.toThrow("ended");
    await services.auth.registerOidcUser({
      email: EMAIL,
      firstName: "Carol",
      lastName: "Example",
      ip: "unknown",
      oidcIdentity: { issuer: "https://id.example.com", sub: "carol" },
    });
    await expectWhole("carol");
  });

  it("can be tried again when the name it asks for the second time is taken", async () => {
    const taken = host.add("taken", "not-carol", "taken@example.com");
    dies = true;
    await expect(signUp()).rejects.toThrow("ended");
    await expect(signUp("taken")).rejects.toMatchObject({
      category: "CONFLICT",
    });
    expect(taken).toMatchObject({ login: "taken", password: "not-carol" });
    expect(await carol()).toBeUndefined();
    await signUp("caroline");
    expect(host.called("caroline")?.password).toBe(
      (await carol())!.ledger_password,
    );
  });

  it("leaves an account at the address alone that it did not make, and does not tell of it", async () => {
    const theirs = host.add("someone", "not-carol", EMAIL, ["books"]);
    const before = structuredClone(theirs);
    const refused = signUp().catch((error: Error) => error);
    expect(await refused).toMatchObject({ category: "INTERNAL_SERVER_ERROR" });
    expect(((await refused) as Error).message).not.toMatch(/mail|use|carol/i);
    expect(theirs).toEqual(before);
    expect(await carol()).toBeUndefined();
    expect(logged("carol", "someone")).toContain("at the address");
  });

  it("forgets the password it kept, and never gives it to a second account", async () => {
    await signUp();
    expect(await Promise.all([...cache.stores].map(keysOf))).toEqual([[]]);

    // Kept by a store that failed to forget it, and the address free again.
    await db.execute(sql`truncate ${users} cascade`);
    host.reset();
    const forget = jest
      .spyOn(cache, "del")
      .mockRejectedValueOnce(new Error("down"));
    await signUp();
    forget.mockRestore();
    const first = (await carol())!;
    await db
      .update(users)
      .set({ email: "moved@example.com" })
      .where(eq(users.id, first.id));
    host.accounts[0]!.emails = ["moved@example.com"];
    await signUp("carol2");
    expect((await carol())!.ledger_password).not.toBe(first.ledger_password);
  });
});

/**
 * The name of a new account: the one its user chose, or one made from the
 * address. Only the Git host's answer says that a name is reserved, or that an
 * account there has it which no row here has (w31-routine/794).
 */
describe("the name of a sign-up", () => {
  const profileOf = (email: string) => ({
    email,
    firstName: "Carol",
    lastName: "Example",
    ip: "unknown",
  });
  const signUp = (email: string, username: string | null, on = services) =>
    on.auth.registerUser({
      ...profileOf(email),
      password: "hashed",
      username,
    });
  const WAYS: [string, (email: string) => Promise<unknown>][] = [
    ["a password", (email) => signUp(email, null)],
    [
      "a provider",
      (email) =>
        services.auth.registerOidcUser({
          ...profileOf(email),
          oidcIdentity: { issuer: "https://id.example.com", sub: email },
        }),
    ],
  ];
  const account = async (email: string) =>
    (await db.select().from(users).where(eq(users.email, email)))[0];
  /** The account for `email` is `name` on both sides, each the other's. */
  const expectNamed = async (email: string, name: string) => {
    const user = (await account(email))!;
    expect(user.ledger_username).toBe(name);
    expect(host.opens(name, user.ledger_password)).toMatchObject({
      login: name,
      emails: [email],
    });
  };
  /** An account on the Git host that no row here has. */
  const onlyThere = (...names: string[]) => {
    for (const name of names)
      host.add(name, "not-carol", `${name}@elsewhere.example.com`);
  };
  const created = () =>
    host.changes.filter((change) => change === "POST /admin/users").length;

  describe.each(WAYS)("with %s and no username", (_way, join) => {
    it.each([
      ["user@example.com", "user2"],
      ["api@example.com", "api2"],
      ["alexander.hamiltons.x@example.com", "alexander_hamiltons"],
    ])("for %s is %s", async (email, name) => {
      await join(email);
      await expectNamed(email, name);
      expect(await db.select().from(users)).toHaveLength(1);
      expect(host.accounts).toHaveLength(1);
    });

    it("is the next that neither side has", async () => {
      await join_(ALICE, "carol");
      onlyThere("carol2", "carol3");
      await join("carol@example.org");
      await expectNamed("carol@example.org", "carol4");
      expect(created()).toBe(3);
    });
  });

  it("is given up after ten that the Git host refuses, and can then be chosen", async () => {
    const names = Array.from({ length: 10 }, (_, i) =>
      i ? `carol${i + 1}` : "carol",
    );
    onlyThere(...names);
    const refused = await signUp("carol@example.com", null).catch(
      (error: Error) => error,
    );
    expect(refused).toMatchObject({
      category: "CONFLICT",
      metadata: { hint: expect.stringContaining("username") },
    });
    // It was not asked for, so nobody is told whose it is.
    expect((refused as Error).message).not.toContain("carol");
    expect(created()).toBe(10);
    expect(await account("carol@example.com")).toBeUndefined();

    await signUp("carol@example.com", "caroline");
    await expectNamed("carol@example.com", "caroline");
  });

  it("is the tenth when nine are refused", async () => {
    onlyThere("carol", ...Array.from({ length: 8 }, (_, i) => `carol${i + 2}`));
    await signUp("carol@example.com", null);
    await expectNamed("carol@example.com", "carol10");
  });

  it.each<[string, Fate[]]>([
    ["lost", ["answered", "lost"]],
    ["an empty 500", ["answered", "500"]],
    ["lost, and the first did not arrive", ["answered", "never", "lost"]],
  ])("is the same when the answer to it is %s", async (_how, turns) => {
    fates(...turns);
    await signUp("user@example.com", null);
    await expectNamed("user@example.com", "user2");
    expect(host.accounts).toHaveLength(1);
  });

  it.each<[string, () => void, object, number]>([
    [
      "the change may have been made",
      () => {
        fates("lost");
        host.silent = true;
      },
      unconfirmed,
      1,
    ],
    [
      "another account there has the address",
      () => void host.add("someone", "not-carol", "carol@example.com"),
      { category: "INTERNAL_SERVER_ERROR" },
      1,
    ],
    [
      "the Git host refuses the name and cannot be asked whose it is",
      () => {
        onlyThere("carol");
        host.silent = true;
      },
      { category: "SERVICE_UNAVAILABLE" },
      1,
    ],
  ])(
    "is not tried again under another when %s",
    async (_when, set, error, times) => {
      set();
      await expect(signUp("carol@example.com", null)).rejects.toMatchObject(
        error,
      );
      expect(created()).toBe(times);
      expect(host.called("carol2")).toBeUndefined();
      expect(await account("carol@example.com")).toBeUndefined();
    },
  );

  it.each([
    ["no username", null, "user2"],
    ["a username", "carol", "carol"],
  ])(
    "is %s's for an account that an earlier sign-up left",
    async (_how, username, name) => {
      const transaction = jest.mocked(db.transaction);
      const run = transaction.getMockImplementation()!;
      // The one for `user` is refused; the next ends before its commit.
      transaction
        .mockImplementationOnce(run)
        .mockImplementationOnce((work, config) => {
          dies = true;
          return run(work, config);
        });
      await expect(signUp("user@example.com", null)).rejects.toThrow("ended");
      const { id } = host.called("user2")!;
      expect(await account("user@example.com")).toBeUndefined();

      // Asking for the reserved one changes nothing of it.
      await expect(signUp("user@example.com", "user")).rejects.toMatchObject({
        metadata: { reasonCode: "USERNAME_RESERVED" },
      });
      expect(host.called("user2")?.id).toBe(id);

      await signUp("user@example.com", username, build());
      await expectNamed("user@example.com", name);
      expect(host.accounts.map((kept) => kept.id)).toEqual([id]);
    },
  );

  it("is another for each of three at once, on two servers", async () => {
    const emails = ["carol@a.example", "carol@b.example", "carol@c.example"];
    const other = build();
    await Promise.all(
      emails.map((email, i) => signUp(email, null, i ? other : services)),
    );
    const names = await Promise.all(
      emails.map(async (email) => {
        const { ledger_username } = (await account(email))!;
        await expectNamed(email, ledger_username);
        return ledger_username;
      }),
    );
    expect(names.sort()).toEqual(["carol", "carol2", "carol3"]);
  });

  it.each([
    ["user", "USERNAME_RESERVED", "user is reserved"],
    ["theirs", "USERNAME_TAKEN", "theirs"],
  ])(
    "that its user chose, %s, is refused and never changed",
    async (username, reasonCode, reason) => {
      onlyThere("theirs");
      await expect(signUp("carol@example.com", username)).rejects.toMatchObject(
        {
          category: "CONFLICT",
          metadata: { reasonCode, reason },
        },
      );
      expect(created()).toBe(1);
      expect(host.accounts).toHaveLength(1);
      expect(await account("carol@example.com")).toBeUndefined();
    },
  );
});

/** What the form says before a code is mailed (w31-routine/795). */
describe("a username that was chosen", () => {
  const EMAIL = "carol@example.com";
  const ask = (username: string) =>
    services.auth.createSignUpSession({
      email: EMAIL,
      password: "correct horse battery",
      firstName: "Carol",
      lastName: "Example",
      username,
      ip: "unknown",
    });
  /** A welcome mail can still come from the test before. */
  const codesMailed = () =>
    sendMail.mock.calls.filter(([mail]) => /^Verify/.test(mail.subject)).length;
  const finish = async (sessionId: string) => {
    const session = await services.auth.getSignupOtpSession(sessionId);
    return services.auth.verifySignUpOtp({ sessionId, otp: session!.otp });
  };

  it("and is reserved is refused before the mail, and another can be sent at once", async () => {
    await expect(ask("user")).rejects.toMatchObject({
      category: "CONFLICT",
      metadata: { reasonCode: "USERNAME_RESERVED" },
    });
    expect(codesMailed()).toBe(0);
    expect(host.accounts).toEqual([]);

    const sessionId = await ask("carol");
    expect(codesMailed()).toBe(1);
    expect(host.accounts).toEqual([]);
    await finish(sessionId);
    expect(host.called("carol")?.emails).toEqual([EMAIL]);
  });

  it("is refused after the code when the Git host did not answer before", async () => {
    host.silent = true;
    const sessionId = await ask("user");
    expect(codesMailed()).toBe(1);
    host.silent = false;
    await expect(finish(sessionId)).rejects.toMatchObject({
      metadata: { reasonCode: "USERNAME_RESERVED" },
    });
  });

  it("is not called taken when an earlier sign-up for the address left it", async () => {
    dies = true;
    await expect(finish(await ask("carol"))).rejects.toThrow("ended");
    const { id } = host.called("carol")!;
    fakeRedisAdmissionState.reset();
    await finish(await ask("carol"));
    expect(host.accounts.map((account) => account.id)).toEqual([id]);
  });
});

const keysOf = async (store: { iterator?: unknown }) => {
  const keys: string[] = [];
  const entries = store.iterator as
    | ((namespace?: string) => AsyncIterable<[string, unknown]>)
    | undefined;
  if (!entries) throw new Error("the store cannot be listed");
  for await (const [key, value] of entries.call(store, undefined))
    if (value !== undefined) keys.push(key);
  return keys;
};
