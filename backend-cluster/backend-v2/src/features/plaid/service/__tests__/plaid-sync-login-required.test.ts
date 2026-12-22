import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PlaidEnvironments } from "plaid";
import { systemIdentity } from "@/server/api/identity";
import { plaidBackgroundPrincipal } from "@/server/api/authorization";
import { PlaidClient } from "../plaid-client";
import { PlaidSyncService } from "../plaid-sync-service";
import { PlaidWebhookService } from "../plaid-webhook-service";

jest.mock("@/shared/logger", () => ({
  logger: {
    child: jest.fn().mockReturnValue({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

jest.mock("@/shared/lock", () => ({
  lock: {
    acquire: (_key: string, run: () => Promise<unknown>) => run(),
  },
  LOCK_KEYS: jest.requireActual("@/shared/lock/lock-keys").LOCK_KEYS,
}));

jest.mock("../../utils/encryption", () => ({
  decryptToken: () => "fixture-access-token",
  encryptToken: (token: string) => `sealed:${token}`,
}));

/**
 * A bank whose login stopped working (w2/m2/010). The real Plaid SDK calls a
 * local stand-in for Plaid, which refuses the Item as Plaid does: HTTP 400
 * with `ITEM_LOGIN_REQUIRED` in the error body's `error_code`, never in the
 * message the SDK rejects with. The sync records it on the Item exactly as
 * Plaid's ITEM `ERROR` webhook for the same error does, so the bank lists it
 * as needing the user to sign in again.
 */

const LOGIN_REQUIRED = {
  error_type: "ITEM_ERROR",
  error_code: "ITEM_LOGIN_REQUIRED",
  error_message:
    "the login details of this item have changed (credentials, MFA, or required user action) and a user login is required to update this information. use Link's update mode to restore the item to a good state",
  display_message: null,
  request_id: "fixtureRequest42",
};

/** What the stand-in answers every call with. */
let answer: { status: number; body: Record<string, unknown> };
let server: Server;
const priorSandbox = PlaidEnvironments.sandbox;

beforeAll(async () => {
  server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  PlaidEnvironments.sandbox = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  PlaidEnvironments.sandbox = priorSandbox;
  await new Promise((resolve) => server.close(resolve));
});

const USER_ID = "user_fixture";
const LEDGER_REPO_ID = 42;
const ITEM = {
  id: "pitm_fixture",
  userId: USER_ID,
  itemId: "fixture-item",
  accessToken: "sealed:fixture",
  status: "active",
  transactionsCursor: null,
  institutionId: "ins_fixture",
  institutionName: "Fixture Bank",
  ledgerRepoId: LEDGER_REPO_ID,
};
const LEDGER = {
  data: { success: true, data: { id: LEDGER_REPO_ID, full_name: "o/l" } },
};
const favaClientFactory = {
  getAdminClient: () => ({
    ledgers: { getLedger: async () => LEDGER },
    admin: { getLedgerByRepoId: async () => LEDGER },
  }),
};
const authorization = { authorizeOrThrow: async () => ({ allowed: true }) };
const db = {};

let models: ReturnType<typeof buildModels>;
function buildModels() {
  return {
    plaidItem: {
      getById: jest.fn(async () => ITEM),
      getByItemId: jest.fn(async () => ITEM),
      updateForBinding: jest.fn(async () => true),
    },
    plaidAccount: { getEnabledByItemId: jest.fn(async () => []) },
    plaidTransaction: {},
    plaidSyncLog: { create: jest.fn(async () => undefined) },
  };
}

beforeEach(() => {
  answer = { status: 400, body: LOGIN_REQUIRED };
  models = buildModels();
});

const syncService = () =>
  new PlaidSyncService(
    new PlaidClient({
      clientId: "fixture-client",
      secret: "fixture-secret",
      environment: "sandbox",
      webhookUrl: "",
    }),
    favaClientFactory as never,
    models as never,
    db as never,
    authorization as never,
  );

/** The Item writes a sync made, as (binding, fields). */
const itemWrites = () =>
  models.plaidItem.updateForBinding.mock.calls.map(
    (call: unknown[]) => [call[2], call[3]] as const,
  );

const SYNCS = [
  [
    "a manual sync",
    () =>
      syncService().syncItemTransactions(
        systemIdentity(USER_ID),
        ITEM.id,
        "manual",
        "o/l",
      ),
  ],
  [
    "a scheduled sync",
    () =>
      syncService().syncItemTransactionsInBackground(
        plaidBackgroundPrincipal(USER_ID, "plaid_scheduler"),
        ITEM.id,
      ),
  ],
] as const;

describe("a sync Plaid refuses with ITEM_LOGIN_REQUIRED", () => {
  it.each(SYNCS)(
    "%s marks the bank as needing the user to sign in again",
    async (_case, sync) => {
      await expect(sync()).rejects.toThrow();

      expect(itemWrites()).toEqual([
        [
          { userId: USER_ID, ledgerRepoId: LEDGER_REPO_ID },
          {
            status: "requires_reauth",
            errorCode: "ITEM_LOGIN_REQUIRED",
            errorMessage: LOGIN_REQUIRED.error_message,
          },
        ],
      ]);
    },
  );

  it("leaves the Item as Plaid's ITEM ERROR webhook for the same error leaves it", async () => {
    await expect(SYNCS[0][1]()).rejects.toThrow();
    const [synced] = itemWrites();

    models.plaidItem.updateForBinding.mockClear();
    await new PlaidWebhookService(
      models as never,
      db as never,
      {} as never,
      favaClientFactory as never,
      authorization as never,
    ).handleEvent({
      webhook_type: "ITEM",
      webhook_code: "ERROR",
      item_id: ITEM.itemId,
      rawBody: JSON.stringify({
        webhook_type: "ITEM",
        webhook_code: "ERROR",
        item_id: ITEM.itemId,
        error: { ...LOGIN_REQUIRED, status: 400 },
        environment: "sandbox",
      }),
    });

    expect(itemWrites()).toEqual([synced]);
  });

  it("marks nothing on a preview, which writes nothing", async () => {
    await expect(
      syncService().syncItemTransactions(
        systemIdentity(USER_ID),
        ITEM.id,
        "manual",
        "o/l",
        true,
      ),
    ).rejects.toThrow();

    expect(models.plaidItem.updateForBinding).not.toHaveBeenCalled();
    expect(models.plaidSyncLog.create).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a rate limit",
      429,
      {
        error_type: "RATE_LIMIT_EXCEEDED",
        error_code: "TRANSACTIONS_SYNC_LIMIT",
      },
    ],
    [
      "a bank outage",
      400,
      { error_type: "INSTITUTION_ERROR", error_code: "INSTITUTION_DOWN" },
    ],
    [
      "a Plaid server error",
      500,
      { error_type: "API_ERROR", error_code: "INTERNAL_SERVER_ERROR" },
    ],
  ])("but %s leaves the bank active", async (_case, status, error) => {
    answer = {
      status,
      body: { ...error, error_message: "", display_message: null },
    };

    await expect(SYNCS[0][1]()).rejects.toThrow();

    expect(models.plaidItem.updateForBinding).not.toHaveBeenCalled();
  });
});
