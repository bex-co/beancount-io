import "reflect-metadata";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { createCache } from "cache-manager";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { PlaidEnvironments } from "plaid";
import { config as shippedConfig } from "@/config/config";
import { closePool } from "@/drizzle/__tests__/close-pool";
import { users } from "@/features/auth/data/user-model/schema";
import { plaidItems } from "@/features/plaid/data/plaid-item-model/schema";
import {
  buildServiceLayer,
  type ClientFactoryLayer,
} from "@/foundation/composition";
import { PostgresRedisImpl } from "@/foundation/models/postgres-redis-impl";
import type { Identity } from "@/server/api/identity";
import { formatError } from "@/server/graphql/format-error";
import { createCacheHelper } from "@/shared/cache";
import { logger } from "@/shared/logger";
import { bankErrorUpdate } from "../../utils/bank-errors";
import { itemWarningUpdate } from "../../utils/bank-warning";
import { PlaidClient } from "../plaid-client";

/**
 * What becomes of a connection that Plaid has opened when the bank is then not
 * linked (w31-routine/771), against PostgreSQL. The services, the models and the
 * Plaid SDK are the shipped ones. Plaid is a server in this test, and the ledger
 * service and the authorization decision are stand-ins.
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
jest.mock("@/features/plaid/utils/encryption", () => ({
  encryptToken: (token: string) => `sealed:${token}`,
  decryptToken: (token: string) => token.replace("sealed:", ""),
}));

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const config = {
  ...shippedConfig,
  tempAssetS3: { ...shippedConfig.tempAssetS3, region: "us-east-1" },
};
const identityOf = (name: string): Identity => ({
  userId: `user_${name}`,
  method: "session",
  scopes: new Set(),
});
const alice = identityOf("alice");
const bob = identityOf("bob");
const LEDGERS: Record<string, number> = { "alice/books": 1, "alice/club": 2 };
const BOOKS = "alice/books";
const CLUB = "alice/club";

/** An answer of Plaid's, or that there is none. */
type Answer = "no answer" | [status: number, type: string, code: string];
const OUTAGE: Answer = [503, "API_ERROR", "PLANNED_MAINTENANCE"];

const plaid = {
  /** The connections that are open, by Plaid's own ID. */
  connected: new Set<string>(),
  /** What the next calls of a path get; after them, Plaid works. */
  answers: {} as Record<string, Answer[]>,
  /** Every path that was called, in order. */
  calls: [] as string[],
  /** Plaid ends no connection before this is settled. */
  beforeEnding: Promise.resolve(),
};

/**
 * A public token names the bank that the user chose in Plaid's window and the
 * connection, as in `ins_home/first`.
 */
const connectionOf = (token: string) => `plaid-${token.split("/")[1]}`;
const tokenOf = (connection: string) => `access-${connection}`;

const PATHS: Record<string, (body: Record<string, string>) => object> = {
  "/item/public_token/exchange": ({ public_token }) => {
    plaid.connected.add(connectionOf(public_token));
    return {
      access_token: tokenOf(public_token),
      item_id: connectionOf(public_token),
    };
  },
  "/item/get": ({ access_token }) => ({
    item: {
      item_id: connectionOf(access_token),
      institution_id: access_token.replace("access-", "").split("/")[0],
      error: null,
    },
  }),
  "/institutions/get_by_id": ({ institution_id }) => ({
    institution: { name: institution_id.replace("ins_", "Bank ") },
  }),
  "/accounts/get": () => ({ accounts: [] }),
  "/item/remove": ({ access_token }) => {
    plaid.connected.delete(connectionOf(access_token));
    return {};
  },
};

let container: StartedPostgreSqlContainer;
let pool: Pool;
let db: NodePgDatabase;
let server: Server;
const priorSandbox = PlaidEnvironments.sandbox;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", async () => {
      const path = request.url ?? "";
      plaid.calls.push(path);
      if (path === "/item/remove") await plaid.beforeEnding;
      const refusal = plaid.answers[path]?.shift();
      if (refusal === "no answer") {
        request.socket.destroy();
        return;
      }
      const [status, error_type, error_code] = refusal ?? [200];
      response.writeHead(status, { "content-type": "application/json" });
      response.end(
        JSON.stringify(
          refusal
            ? { error_type, error_code, error_message: "" }
            : PATHS[path](JSON.parse(body) as Record<string, string>),
        ),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  PlaidEnvironments.sandbox = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });
  // What a bank that cannot be inserted runs into.
  await db.execute(
    sql`alter table ${plaidItems} add constraint refused check (item_id <> 'plaid-refused')`,
  );
}, 120_000);

afterAll(async () => {
  PlaidEnvironments.sandbox = priorSandbox;
  await new Promise((resolve) => server.close(resolve));
  await closePool(pool);
  await container?.stop();
}, 60_000);

beforeEach(async () => {
  plaid.connected = new Set();
  plaid.answers = {};
  plaid.calls = [];
  plaid.beforeEnding = Promise.resolve();
  await db.execute(sql`truncate ${plaidItems}, ${users} cascade`);
  await db.insert(users).values(
    ["alice", "bob"].map((name) => ({
      id: `user_${name}`,
      email: `${name}@example.com`,
      ledger_username: name,
      ledger_password: "fixture",
    })),
  );
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

function buildServer() {
  const api = {
    ledgers: {
      getLedger: async (owner: string, name: string) => ({
        data: {
          success: true,
          data: {
            id: LEDGERS[`${owner}/${name}`],
            full_name: `${owner}/${name}`,
            created_at: "2026-06-01T09:00:00Z",
          },
        },
      }),
    },
    admin: {
      getLedgerByRepoId: async (id: number) => ({
        data: { success: true, data: { id } },
      }),
    },
  };
  const cache = createCache();
  const clients = {
    favaClientFactory: {
      getAdminClient: () => api,
      getPublicApiClient: async () => api,
    },
    giteaClientFactory: {},
    plaidClient: new PlaidClient({
      clientId: "client",
      secret: "fixture-plaid-secret",
      environment: "sandbox",
      webhookUrl: "",
    }),
    sendgrid: {},
    cacheHelper: createCacheHelper(cache),
  } as unknown as ClientFactoryLayer;
  const models = new PostgresRedisImpl(db, cache, config);
  const services = buildServiceLayer({
    database: { db, models } as never,
    clients,
    config,
  });
  // Who may do it is covered elsewhere.
  jest
    .spyOn(services.authorization, "authorizeOrThrow")
    .mockResolvedValue({} as never);
  return { service: services.plaidItem };
}

/** What the dashboard asks for once the user has finished in Plaid's window. */
const link = (
  connection: string,
  {
    ledger = BOOKS,
    /** The bank as Plaid's window named it. */
    chosen = connection.split("/")[0] as string | undefined,
  } = {},
) =>
  buildServer().service.exchangePublicToken(alice, ledger, connection, chosen);
/** A dashboard that does not say which bank the user chose. */
const linkUnnamed = (connection: string) =>
  buildServer().service.exchangePublicToken(alice, BOOKS, connection);

/** A bank that is linked, and works. */
const linked = async (
  connection: string,
  {
    who = alice,
    ledger = BOOKS,
    state = {} as Partial<typeof plaidItems.$inferInsert>,
  } = {},
) => {
  const itemId = connectionOf(connection);
  plaid.connected.add(itemId);
  await db.insert(plaidItems).values({
    id: itemId,
    userId: who.userId,
    ledgerRepoId: LEDGERS[ledger],
    itemId,
    accessToken: `sealed:${tokenOf(connection)}`,
    institutionId: connection.split("/")[0],
    institutionName: "Bank home",
    ...state,
  });
};

const stored = async () =>
  (await db.select().from(plaidItems)).map(({ itemId }) => itemId).sort();
const connected = () => [...plaid.connected].sort();
const warnings = () => jest.mocked(logger.warn).mock.calls;
const count = (path: string) =>
  plaid.calls.filter((call) => call === path).length;

/** Until what a link began and did not wait for is done. */
async function until(check: () => void) {
  for (let i = 0; ; i += 1) {
    try {
      return check();
    } catch (error) {
      if (i === 300) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}
/** Long enough for a call to Plaid that must not come. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

/** Ways in which a link fails once Plaid has opened its connection. */
const FAILURES: [
  string,
  { connection: string; itemGet?: Answer; answer: object },
][] = [
  [
    "Plaid cannot say which bank it is",
    {
      connection: "ins_home/new",
      itemGet: OUTAGE,
      answer: { isAxiosError: true, status: 503 },
    },
  ],
  [
    "Plaid does not answer",
    {
      connection: "ins_home/new",
      itemGet: "no answer",
      answer: { isAxiosError: true, code: "ECONNRESET" },
    },
  ],
  [
    "it cannot be inserted",
    {
      connection: "ins_home/refused",
      answer: { cause: { constraint: "refused" } },
    },
  ],
];

describe.each(FAILURES)(
  "a bank that is not linked because %s",
  (_why, { connection, itemGet, answer }) => {
    const itemId = connectionOf(connection);
    beforeEach(() => {
      if (itemGet) plaid.answers["/item/get"] = [itemGet];
    });

    it.each([
      ["", link],
      [", for a dashboard that does not name it", linkUnnamed],
    ])("ends at Plaid, and its user reads why%s", async (_, ask) => {
      await expect(ask(connection)).rejects.toMatchObject(answer);

      await until(() => expect(count("/item/remove")).toBe(1));
      await until(() => expect(connected()).toEqual([]));
      expect(await stored()).toEqual([]);
      expect(warnings()).toEqual([]);
    });

    it("is answered before Plaid has ended it", async () => {
      let end!: () => void;
      plaid.beforeEnding = new Promise((resolve) => (end = resolve));

      await expect(link(connection)).rejects.toMatchObject(answer);

      await until(() => expect(count("/item/remove")).toBe(1));
      expect(connected()).toEqual([itemId]);
      end();
      await until(() => expect(connected()).toEqual([]));
    });

    it("ends also when Plaid fails at that first", async () => {
      plaid.answers["/item/remove"] = [OUTAGE];

      await expect(link(connection)).rejects.toMatchObject(answer);

      await until(() => expect(connected()).toEqual([]));
      expect(count("/item/remove")).toBe(2);
      expect(warnings()).toEqual([]);
    });

    it("is named in the log when Plaid does not end it", async () => {
      plaid.answers["/item/remove"] = [
        [400, "INVALID_INPUT", "INVALID_API_KEYS"],
      ];

      await expect(link(connection)).rejects.toMatchObject(answer);

      await until(() => expect(warnings()).toHaveLength(1));
      expect(warnings()[0]).toEqual([
        expect.stringContaining("may still be connected"),
        expect.objectContaining({ plaidItemId: itemId }),
      ]);
      expect(JSON.stringify(warnings())).not.toContain("access-");
    });

    it("ends beside other banks, which go on", async () => {
      await linked("ins_other/other");
      await linked("ins_home/bobs", { who: bob });

      await expect(link(connection)).rejects.toMatchObject(answer);

      await until(() =>
        expect(connected()).toEqual(["plaid-bobs", "plaid-other"]),
      );
      expect(await stored()).toEqual(["plaid-bobs", "plaid-other"]);
    });

    // At some banks Plaid takes the app's whole access away with a connection.
    it("stays at Plaid, and in the log, when its user has the same bank in another ledger", async () => {
      await linked("ins_home/first", { ledger: CLUB });

      await expect(link(connection)).rejects.toMatchObject(answer);

      await settle();
      expect(count("/item/remove")).toBe(0);
      expect(connected()).toEqual(["plaid-first", itemId].sort());
      expect(warnings()).toEqual([
        [
          expect.stringContaining("stays connected"),
          expect.objectContaining({ plaidItemId: itemId }),
        ],
      ]);
    });
  },
);

it("a connection whose bank nobody knows stays when its user has another bank", async () => {
  await linked("ins_home/first", { ledger: CLUB });
  plaid.answers["/item/get"] = [OUTAGE];

  await expect(linkUnnamed("ins_home/new")).rejects.toMatchObject({
    status: 503,
  });

  await settle();
  expect(count("/item/remove")).toBe(0);
  expect(warnings()).toEqual([
    [
      expect.stringContaining("stays connected"),
      expect.objectContaining({ plaidItemId: "plaid-new" }),
    ],
  ]);
});

it("a bank that may be stored after all does not end", async () => {
  const transaction = db.transaction.bind(db);
  jest.spyOn(db, "transaction").mockImplementationOnce(async (run) => {
    await transaction(run);
    throw new Error("Connection terminated unexpectedly");
  });

  await expect(link("ins_home/new")).rejects.toThrow("Connection terminated");

  await settle();
  expect(await stored()).toEqual(["plaid-new"]);
  expect(connected()).toEqual(["plaid-new"]);
  expect(warnings()).toEqual([
    [
      expect.stringContaining("may be stored"),
      expect.objectContaining({ plaidItemId: "plaid-new" }),
    ],
  ]);
});

describe("a bank that is linked to the ledger already", () => {
  const REFUSAL = {
    category: "CONFLICT",
    metadata: {
      resource: "Institution",
      reason:
        "You already have an active connection to Bank home. Please keep that one.",
    },
  };

  it("is refused before Plaid opens another connection", async () => {
    await linked("ins_home/first");

    await expect(link("ins_home/new")).rejects.toMatchObject(REFUSAL);

    await settle();
    expect(plaid.calls).toEqual([]);
    expect(connected()).toEqual(["plaid-first"]);
    expect(await stored()).toEqual(["plaid-first"]);
  });

  it.each([
    ["a dashboard does not name it", linkUnnamed],
    [
      "Plaid's window named another one",
      (connection: string) => link(connection, { chosen: "ins_parent" }),
    ],
  ])(
    "is refused afterwards when %s, and neither connection ends",
    async (_, ask) => {
      await linked("ins_home/first");

      await expect(ask("ins_home/new")).rejects.toMatchObject(REFUSAL);

      await settle();
      expect(count("/item/remove")).toBe(0);
      expect(connected()).toEqual(["plaid-first", "plaid-new"]);
      expect(await stored()).toEqual(["plaid-first"]);
      // The only trace of the connection that nobody here can end.
      expect(warnings()).toEqual([
        [
          expect.stringContaining("duplicate"),
          expect.objectContaining({ plaidItemId: "plaid-new" }),
        ],
      ]);
    },
  );

  it.each([
    ["to another ledger", { ledger: CLUB }],
    ["by another user", { who: bob }],
  ])("is no reason to refuse it when it was linked %s", async (_, options) => {
    await linked("ins_home/first", options);

    await expect(link("ins_home/new")).resolves.toMatchObject({
      itemId: "plaid-new",
    });

    expect(await stored()).toEqual(["plaid-first", "plaid-new"]);
    expect(connected()).toEqual(["plaid-first", "plaid-new"]);
  });
});

// w31-routine/774: the answer said to unlink the bank, whatever was the matter with it.
describe("what to do with the bank that is linked already", () => {
  const LOSS =
    "Disconnecting deletes its account mappings and the transactions still waiting for review.";
  const RECONNECT = ["choose Reconnect Bank", "Reconnecting keeps the account"];
  const CONNECT_ANEW = ["disconnect the bank and connect it again", LOSS];
  const warning = itemWarningUpdate(
    "PENDING_DISCONNECT",
    "2027-01-07T13:25:17Z",
  );
  const stoppedBy = (errorCode: string) =>
    bankErrorUpdate({ errorCode, errorMessage: "Plaid's words" });

  it.each<
    [
      string,
      Partial<typeof plaidItems.$inferInsert>,
      reasonCode: string,
      reason: string,
      hint: string[],
    ]
  >([
    [
      "works",
      {},
      "BANK_ALREADY_CONNECTED",
      "an active connection",
      ["choose Manage accounts", "only to remove the bank", LOSS],
    ],
    [
      "needs a new sign-in",
      stoppedBy("ITEM_LOGIN_REQUIRED"),
      "BANK_LOGIN_REQUIRED",
      "needs you to sign in again",
      RECONNECT,
    ],
    [
      "was locked at the bank",
      stoppedBy("ITEM_LOCKED"),
      "BANK_LOGIN_REQUIRED",
      "needs you to sign in again",
      ["bank's own website", ...RECONNECT],
    ],
    [
      "needs it since before its code was stored",
      { status: "requires_reauth" },
      "BANK_LOGIN_REQUIRED",
      "needs you to sign in again",
      RECONNECT,
    ],
    [
      "still works, with Plaid's warning",
      warning,
      "BANK_LOGIN_REQUIRED",
      "still syncs, but its access ends on 2027-01-07",
      RECONNECT,
    ],
    [
      "is over",
      stoppedBy("ITEM_NOT_FOUND"),
      "BANK_CONNECTION_ENDED",
      "no longer connected",
      CONNECT_ANEW,
    ],
    [
      "was disabled without a code",
      { status: "disabled" },
      "BANK_CONNECTION_ENDED",
      "no longer connected",
      CONNECT_ANEW,
    ],
    [
      "is not supported by Plaid any more",
      stoppedBy("INSTITUTION_NO_LONGER_SUPPORTED"),
      "BANK_CONNECTION_ENDED",
      "no new transactions come in",
      CONNECT_ANEW,
    ],
    [
      "waits for Plaid alone",
      stoppedBy("UNSUPPORTED_RESPONSE"),
      "BANK_CONNECTION_ENDED",
      "no new transactions come in",
      ["Keep the bank connected"],
    ],
  ])("when it %s", async (_, state, reasonCode, reason, hint) => {
    await linked("ins_home/first", { state });

    for (const ask of [link, linkUnnamed]) {
      const refusal = await ask("ins_home/new").catch(
        (error: unknown) => error,
      );

      // As GraphQL, the only surface that connects a bank, puts it on the wire.
      const { message, extensions } = formatError(
        { message: "" },
        refusal as Error,
      );
      expect(extensions).toMatchObject({
        code: "CONFLICT",
        resource: "Institution",
        reasonCode,
        bankId: "plaid-first",
        institutionName: "Bank home",
      });
      expect(message).toContain("Bank home");
      expect(message).toContain(reason);
      for (const part of hint) expect(extensions?.hint).toContain(part);
      expect(`${message} ${String(extensions?.hint)}`).not.toMatch(/unlink/i);
      // By these words a dashboard from before this change tells its user to
      // unlink the bank, and by these it finds the name.
      expect(/already have an active connection/i.test(message)).toBe(
        reasonCode === "BANK_ALREADY_CONNECTED",
      );
      if (reasonCode === "BANK_ALREADY_CONNECTED")
        expect(message.match(/active connection to (.+?)\. Please/)?.[1]).toBe(
          "Bank home",
        );
    }

    expect(await db.select().from(plaidItems)).toMatchObject([
      { id: "plaid-first", ...state },
    ]);
  });
});
