import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import cron from "node-cron";
import { PlaidEnvironments } from "plaid";
import winston from "winston";
import { logger } from "@/shared/logger";
import { systemIdentity } from "@/server/api/identity";
import { JobScheduler, type ScheduledJob } from "@/scheduler/job-scheduler";
import { createPlaidSyncJob } from "@/scheduler/jobs/plaid-sync-job";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { AccountService } from "@/features/auth/service/account-service";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { PlaidClient } from "../plaid-client";
import { PlaidItemService } from "../plaid-item-service";
import { PlaidSyncService } from "../plaid-sync-service";

// The deployed logger: production's winston JSON format, one line per entry.
jest.mock("@/config/config", () => {
  const actual =
    jest.requireActual<typeof import("@/config/config")>("@/config/config");
  return { ...actual, config: { ...actual.config, env: "production" } };
});

jest.mock("@/shared/lock", () => ({
  lock: {
    acquire: (_key: string, run: () => Promise<unknown>) => run(),
  },
  LOCK_KEYS: jest.requireActual("@/shared/lock/lock-keys").LOCK_KEYS,
}));

// The stored Item's access token, as the services decrypt it.
jest.mock("../../utils/encryption", () => ({
  decryptToken: () => "fixture-access-token",
  encryptToken: (token: string) => `sealed:${token}`,
}));

const mockActiveItems = jest.fn();
jest.mock("@/features/plaid/data/plaid-item-model", () => ({
  PlaidItemPostgresModel: jest.fn(() => ({ getActiveItems: mockActiveItems })),
}));

jest.mock("node-cron", () => ({
  schedule: jest.fn(() => ({ stop: jest.fn() })),
}));

/**
 * Every line a failed Plaid call writes, as the production logger writes it
 * (w2/m2/008). The real Plaid SDK calls a local stand-in for Plaid that
 * refuses the Item (400 `ITEM_LOGIN_REQUIRED`), so each failure is the axios
 * error the SDK rejects with: its config holds the client id and secret
 * headers and the request body with the Item's access token. No line may
 * carry any of it, and each keeps what diagnoses the failure.
 */

const CLIENT_ID = "fixture-plaid-client";
const SECRET = "fixture-plaid-secret";
const ACCESS_TOKEN = "fixture-access-token";
const REQUEST_ID = "fixtureRequest42";
const SENT = [CLIENT_ID, SECRET, ACCESS_TOKEN, "access_token", "PLAID-SECRET"];

/** Plaid's answer per path; any other path is refused. */
const ANSWERS: Record<string, unknown> = {
  "/item/public_token/exchange": {
    access_token: ACCESS_TOKEN,
    item_id: "fixture-item",
    request_id: REQUEST_ID,
  },
  "/item/get": {
    item: { item_id: "fixture-item", institution_id: "ins_fixture" },
    request_id: REQUEST_ID,
  },
};
const REFUSAL = {
  error_type: "ITEM_ERROR",
  error_code: "ITEM_LOGIN_REQUIRED",
  error_message: "the login details of this item have changed",
  display_message: null,
  request_id: REQUEST_ID,
};

/** What reached the stand-in, to show the secrets were really sent. */
const received: string[] = [];
const written: string[] = [];
const lines = () =>
  written.map((line) => JSON.parse(line) as Record<string, unknown>);

let server: Server;
let base = "";
const priorSandbox = PlaidEnvironments.sandbox;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      received.push(`${JSON.stringify(request.headers)} ${body}`);
      const answer = ANSWERS[request.url ?? ""];
      response.writeHead(answer ? 200 : 400, {
        "content-type": "application/json",
      });
      response.end(JSON.stringify(answer ?? REFUSAL));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  PlaidEnvironments.sandbox = base;

  const winstonInstance = (
    logger as unknown as { winstonInstance: winston.Logger }
  ).winstonInstance;
  winstonInstance.clear();
  winstonInstance.add(
    new winston.transports.Stream({
      stream: new Writable({
        write(chunk, _encoding, done) {
          written.push(...String(chunk).trim().split("\n"));
          done();
        },
      }),
    }),
  );
});

afterAll(async () => {
  PlaidEnvironments.sandbox = priorSandbox;
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  written.length = 0;
  received.length = 0;
});

afterEach(() => {
  // Each call reached Plaid with the client's credentials and the token.
  expect(received.join("\n")).toContain(SECRET);
  for (const line of written) {
    for (const sent of SENT) expect(line).not.toContain(sent);
  }
});

const plaidClient = () =>
  new PlaidClient({
    clientId: CLIENT_ID,
    secret: SECRET,
    environment: "sandbox",
    webhookUrl: "",
  });

/** A Plaid refusal as a log line may name it. */
const refusal = (path: string) =>
  expect.objectContaining({
    name: "AxiosError",
    message: "Request failed with status code 400",
    code: "ERR_BAD_REQUEST",
    method: "POST",
    url: `${base}${path}`,
    status: 400,
    errorType: "ITEM_ERROR",
    errorCode: "ITEM_LOGIN_REQUIRED",
    requestId: REQUEST_ID,
  });

const USER_ID = "user_fixture";
const ITEM = {
  id: "pitm_fixture",
  userId: USER_ID,
  itemId: "fixture-item",
  accessToken: "sealed:fixture",
  status: "active",
  transactionsCursor: null,
  institutionId: "ins_fixture",
  institutionName: "Fixture Bank",
  ledgerRepoId: 42,
};
const LEDGER = { data: { success: true, data: { id: 42, full_name: "o/l" } } };

const favaClientFactory = {
  getAdminClient: () => ({
    ledgers: { getLedger: async () => LEDGER },
    admin: { getLedgerByRepoId: async () => LEDGER },
  }),
};
const authorization = { authorizeOrThrow: async () => ({ allowed: true }) };
const db = {
  transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
};
const plaidModels = () => ({
  plaidItem: {
    getById: jest.fn(async () => ITEM),
    getByUserId: jest.fn(async () => []),
    create: jest.fn(async () => ITEM),
    updateForBinding: jest.fn(async () => true),
    deleteForBinding: jest.fn(async () => true),
  },
  plaidAccount: { getEnabledByItemId: jest.fn(async () => []) },
  plaidTransaction: {},
  plaidSyncLog: { create: jest.fn(async () => undefined) },
  user: {},
});

const syncService = () =>
  new PlaidSyncService(
    plaidClient(),
    favaClientFactory as never,
    plaidModels() as never,
    db as never,
    authorization as never,
  );

const itemService = () =>
  new PlaidItemService(
    plaidClient(),
    favaClientFactory as never,
    plaidModels() as never,
    db as never,
    authorization as never,
    {} as never,
  );

describe("a failed Plaid call's log lines", () => {
  it("name the call, status and Plaid's error for a failed sync, and carry no credential", async () => {
    // Production JSON lines.
    expect(logger.level).toBe("info");
    const failure = await syncService()
      .syncItemTransactions(systemIdentity(USER_ID), ITEM.id, "manual", "o/l")
      .then(
        () => undefined,
        (error: unknown) => error as Error,
      );

    // What the REST, GraphQL and MCP boundaries log and answer with: the
    // bank needs its user to sign in again (w2/m3/012).
    expect(failure).toMatchObject({ category: "BAD_USER_INPUT" });
    for (const sent of SENT) {
      expect(failure?.message).not.toContain(sent);
      expect(failure?.stack).not.toContain(sent);
      expect(JSON.stringify(failure)).not.toContain(sent);
    }
    expect(lines()).toEqual([
      expect.objectContaining({
        level: "warn",
        module: "plaid-sync-service",
        message: "Failed to refresh accounts before sync; continuing",
        itemId: ITEM.id,
        error: refusal("/accounts/get"),
      }),
      expect.objectContaining({
        level: "error",
        module: "plaid-sync-service",
        message: "Transaction sync failed",
        itemId: ITEM.id,
        error: refusal("/transactions/sync"),
      }),
    ]);
  });

  it("summarise a failed account reconcile", async () => {
    await expect(
      itemService().reconcileItemAccounts(
        systemIdentity(USER_ID),
        ITEM.id,
        "o/l",
      ),
    ).rejects.toMatchObject({ category: "BAD_USER_INPUT" });
    expect(lines()).toEqual([
      expect.objectContaining({
        level: "warn",
        module: "plaid-item-service",
        message: "Failed to reconcile accounts",
        error: refusal("/accounts/get"),
      }),
    ]);
  });

  it("summarise a refused unlink, which still unlinks", async () => {
    await expect(
      itemService().unlinkItem(systemIdentity(USER_ID), ITEM.id, "o/l"),
    ).resolves.toEqual({ dryRun: false, unlinked: true });
    expect(lines()).toEqual([
      expect.objectContaining({
        level: "warn",
        module: "plaid-item-service",
        message:
          "Failed to remove Item from Plaid; it may still be connected there",
        error: refusal("/item/remove"),
      }),
      expect.objectContaining({ message: "Plaid Item unlinked" }),
    ]);
  });

  it("summarise a failed institution lookup while linking", async () => {
    // The accounts read after it fails too, and propagates to the boundary.
    await expect(
      itemService().exchangePublicToken(
        systemIdentity(USER_ID),
        "o/l",
        "fixture-public-token",
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(lines()).toEqual([
      expect.objectContaining({
        level: "warn",
        module: "plaid-item-service",
        message: "Failed to get institution name",
        institutionId: "ins_fixture",
        error: refusal("/institutions/get_by_id"),
      }),
    ]);
  });

  it("summarise a refused unlink while deleting the account", async () => {
    const noop = () => jest.fn(async () => undefined);
    const service = new AccountService(
      {
        user: {
          getById: jest.fn(async () => ({ id: USER_ID })),
          getByIdForUpdate: noop(),
          deleteByUserId: noop(),
        },
        paidCustomer: {
          findByUserId: jest.fn(async () => []),
          deleteByUserId: noop(),
        },
        plaidItem: {
          getByUserId: jest.fn(async () => [ITEM]),
          deleteByUserId: noop(),
        },
        jwt: { deleteByUserId: noop() },
        oauthGrant: { revokeAllForUser: noop() },
        apiKey: { deleteByUserId: noop() },
        oidcIdentity: { deleteByUserId: noop() },
        storeSubscription: { releaseByUserId: noop() },
        billingIdentity: { deleteByUserId: noop() },
        emailToken: { deleteByUserId: noop() },
        magicLinkToken: { deleteByUserId: noop() },
      } as never,
      db as never,
      {} as never,
      favaClientFactory as never,
      plaidClient(),
      authorization as never,
      { cancelGooglePlayRenewals: noop() } as never,
    );

    await expect(service.deleteAccount(systemIdentity(USER_ID))).resolves.toBe(
      true,
    );
    expect(lines()).toEqual([
      expect.objectContaining({
        level: "warn",
        module: "account-service",
        message:
          "Failed to remove Plaid Item during account deletion; it may still be connected at Plaid",
        itemId: ITEM.id,
        error: refusal("/item/remove"),
      }),
    ]);
  });

  it("summarise a refused unlink while deleting the ledger, which is still deleted", async () => {
    const created_at = "2026-01-01T00:00:00Z";
    const getLedger = async () => ({
      data: { success: true, data: { ...LEDGER.data.data, created_at } },
    });
    const deleteLedger = jest.fn(async () => ({
      data: { success: true, data: null },
    }));
    const noop = () => jest.fn(async () => undefined);
    const workflow = new LedgerWorkflow(
      {
        getPublicApiClient: async () => ({
          ledgers: { getLedger, deleteLedger },
        }),
      } as never,
      {} as never,
      plaidClient(),
      {} as never,
      {} as never,
      {
        plaidItem: {
          getByLedgerRepoId: jest.fn(async () => [ITEM]),
          deleteByLedgerRepoId: noop(),
        },
        receiptCleanup: { record: noop() },
        oauthGrant: { revokePinnedToLedger: noop() },
        apiKey: { revokePinnedToLedger: noop() },
      } as never,
      db as never,
      {} as never,
      authorization as never,
    );

    await expect(
      workflow.deleteLedger({
        identity: systemIdentity(USER_ID),
        ledgerId: "o/l",
      }),
    ).resolves.toEqual({ ledgerId: "o/l", dryRun: false });
    expect(deleteLedger).toHaveBeenCalledWith("o", "l");
    expect(lines()).toEqual([
      expect.objectContaining({
        level: "warn",
        module: "ledger-workflow",
        message:
          "Failed to remove Plaid Item during ledger deletion; it may still be connected at Plaid",
        ledgerId: "o/l",
        ledgerRepoId: 42,
        itemId: ITEM.id,
        error: refusal("/item/remove"),
      }),
    ]);
  });
});

describe("a failed job's log lines", () => {
  it("summarise a scheduled Plaid sync's failures", async () => {
    mockActiveItems.mockResolvedValueOnce([ITEM]);
    const job = createPlaidSyncJob(
      {
        database: { db, models: plaidModels() },
        clients: { plaidClient: plaidClient(), favaClientFactory },
        services: { authorization },
      } as unknown as AppLayers,
      {} as AppConfig,
    );

    await job.task();

    expect(lines()).toEqual([
      expect.objectContaining({
        message: "Failed to refresh accounts before sync; continuing",
        error: refusal("/accounts/get"),
      }),
      expect.objectContaining({
        message: "Transaction sync failed",
        error: refusal("/transactions/sync"),
      }),
      expect.objectContaining({
        level: "error",
        module: "PlaidSyncJob",
        message: "Failed to sync Item in scheduled job",
        itemId: ITEM.id,
        error: expect.objectContaining({
          name: "BankLoginRequiredError",
          code: "BAD_USER_INPUT",
        }),
      }),
    ]);
  });

  it("summarise whatever a job throws, keeping where it was thrown", async () => {
    const client = plaidClient();
    const job: ScheduledJob = {
      name: "plaid-fixture",
      schedule: "* * * * *",
      task: () => client.removeItem(ACCESS_TOKEN),
      enabled: true,
    };
    jest
      .spyOn(
        JobScheduler.prototype as unknown as {
          getJobConfigs(): ScheduledJob[];
        },
        "getJobConfigs",
      )
      .mockReturnValue([job]);
    const scheduler = new JobScheduler({} as AppLayers, {} as AppConfig);
    scheduler.start();
    const run = (cron.schedule as jest.Mock).mock.calls.at(
      -1,
    )?.[1] as () => Promise<void>;
    written.length = 0;

    await run();

    expect(lines()).toEqual([
      expect.objectContaining({
        level: "error",
        module: "job-scheduler",
        message: "Job failed: plaid-fixture",
        job: "plaid-fixture",
        error: refusal("/item/remove"),
        stack: expect.stringContaining("plaid-client.ts"),
      }),
    ]);
  });
});
