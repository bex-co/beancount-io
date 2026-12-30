import { config } from "@/config/config";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { createPlaidSyncJob } from "@/scheduler/jobs/plaid-sync-job";
import { plaidBackgroundPrincipal } from "@/server/api/authorization";
import { systemIdentity } from "@/server/api/identity";
import type { PlaidItem } from "../../data/plaid-item-model/types";
import { BankLinkUnreadableError } from "../../utils/plaid-error";
import { PlaidItemService } from "../plaid-item-service";
import { PlaidSyncService } from "../plaid-sync-service";
import { PlaidWebhookService } from "../plaid-webhook-service";

/**
 * A bank whose stored token the server can no longer decrypt, because
 * `AUTH_SECRET` is not the one that encrypted it or the row is damaged. The
 * real encryption module runs: with it mocked, unlinking such a bank passed
 * here while it answered 500, and linking the bank again was refused because
 * the old row was still there. The Item table and Plaid are in memory.
 */

type LogLine = { level: string; module: string; message: string } & Record<
  string,
  unknown
>;
const mockLines: LogLine[] = [];
jest.mock("@/shared/logger", () => ({
  logger: {
    child: ({ module }: { module: string }) =>
      Object.fromEntries(
        ["debug", "info", "warn", "error"].map((level) => [
          level,
          (message: string, meta?: Record<string, unknown>) =>
            mockLines.push({ level, module, message, ...meta }),
        ]),
      ),
  },
}));

jest.mock("@/shared/lock", () => ({
  lock: {
    acquire: (_key: string, run: () => Promise<unknown>) => run(),
  },
  LOCK_KEYS: jest.requireActual("@/shared/lock/lock-keys").LOCK_KEYS,
}));

const mockActiveItems = jest.fn();
jest.mock("@/features/plaid/data/plaid-item-model", () => ({
  PlaidItemPostgresModel: jest.fn(() => ({ getActiveItems: mockActiveItems })),
}));

const USER_ID = "user_fixture";
const LEDGER_ID = "o/l";
const LEDGER = {
  data: { success: true, data: { id: 42, full_name: LEDGER_ID } },
};
const me = systemIdentity(USER_ID);
const priorSecret = config.jwt.secret;
const useSecret = (secret: string) => {
  config.jwt.secret = secret;
};

/** Plaid, as far as these calls go: each exchange makes a new live Item. */
function buildPlaid() {
  const live = new Map<string, string>();
  const itemOf = (token: string) => {
    const itemId = live.get(token);
    if (!itemId) throw new Error("INVALID_ACCESS_TOKEN");
    return itemId;
  };
  let exchanges = 0;
  const client = {
    exchangePublicToken: jest.fn(async () => {
      exchanges += 1;
      const accessToken = `access-${exchanges}`;
      live.set(accessToken, `plaid-item-${exchanges}`);
      return { accessToken, itemId: `plaid-item-${exchanges}` };
    }),
    getItem: jest.fn(async (token: string) => ({
      itemId: itemOf(token),
      institutionId: "ins_fixture",
      error: null,
    })),
    getInstitution: jest.fn(async () => ({ name: "Fixture Bank" })),
    getAccounts: jest.fn(async (token: string) => {
      itemOf(token);
      return [];
    }),
    transactionsSync: jest.fn(async (token: string) => {
      itemOf(token);
      return { added: [], modified: [], removed: [], hasMore: false };
    }),
    createUpdateModeLinkToken: jest.fn(async (_user: string, token: string) =>
      itemOf(token),
    ),
    removeItem: jest.fn(async (token: string) => {
      live.delete(token);
    }),
  };
  return { live, client };
}

function buildWorld() {
  const rows = new Map<string, PlaidItem>();
  const plaid = buildPlaid();
  const syncLogs: Record<string, unknown>[] = [];
  const models = {
    plaidItem: {
      getById: async (_db: unknown, id: string) => rows.get(id) ?? null,
      getByItemId: async (_db: unknown, itemId: string) =>
        [...rows.values()].find((row) => row.itemId === itemId) ?? null,
      getByUserId: async () => [...rows.values()],
      create: async (_db: unknown, input: Partial<PlaidItem>) => {
        const row = {
          id: `pitm_${rows.size + plaid.live.size}`,
          status: "active",
          createdAt: new Date(0),
          updatedAt: new Date(0),
          ...input,
        } as PlaidItem;
        rows.set(row.id, row);
        return row;
      },
      updateForBinding: async (
        _db: unknown,
        id: string,
        _binding: unknown,
        input: Partial<PlaidItem>,
      ) => {
        rows.set(id, { ...rows.get(id)!, ...input });
        return true;
      },
      deleteForBinding: async (_db: unknown, id: string) => rows.delete(id),
    },
    plaidAccount: {
      getByItemId: async () => [],
      getEnabledByItemId: async () => [],
    },
    plaidTransaction: {},
    plaidSyncLog: {
      getLatestByItemIds: async () => new Map(),
      create: async (_db: unknown, log: Record<string, unknown>) => {
        syncLogs.push(log);
      },
    },
    user: {},
  };
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => LEDGER },
      admin: { getLedgerByRepoId: async () => LEDGER },
    }),
  };
  const authorization = { authorizeOrThrow: async () => ({ allowed: true }) };
  const db = {
    transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
  };
  const items = new PlaidItemService(
    plaid.client as never,
    fava as never,
    models as never,
    db as never,
    authorization as never,
    {} as never,
  );
  const sync = new PlaidSyncService(
    plaid.client as never,
    fava as never,
    models as never,
    db as never,
    authorization as never,
  );
  const webhooks = new PlaidWebhookService(
    models as never,
    db as never,
    sync,
    fava as never,
    authorization as never,
  );
  const job = createPlaidSyncJob(
    {
      database: { db, models },
      clients: { plaidClient: plaid.client, favaClientFactory: fava },
      services: { authorization },
    } as unknown as AppLayers,
    {} as AppConfig,
  );
  return { rows, plaid, syncLogs, items, sync, webhooks, job };
}
type World = ReturnType<typeof buildWorld>;

const link = (world: World) =>
  world.items.exchangePublicToken(me, LEDGER_ID, "public-token");

const ACTIONS: [string, (world: World, id: string) => Promise<unknown>][] = [
  [
    "a sync",
    ({ sync }, id) => sync.syncItemTransactions(me, id, "manual", LEDGER_ID),
  ],
  [
    "a sync's preview",
    ({ sync }, id) =>
      sync.syncItemTransactions(me, id, "manual", LEDGER_ID, true),
  ],
  [
    "a background sync",
    ({ sync }, id) =>
      sync.syncItemTransactionsInBackground(
        plaidBackgroundPrincipal(USER_ID, "plaid_scheduler"),
        id,
      ),
  ],
  [
    "a status refresh",
    ({ items }, id) => items.refreshItemStatus(me, id, LEDGER_ID),
  ],
  [
    "a reconcile",
    ({ items }, id) => items.reconcileItemAccounts(me, id, LEDGER_ID),
  ],
  [
    "a reconcile's preview",
    ({ items }, id) => items.reconcileItemAccounts(me, id, LEDGER_ID, true),
  ],
  [
    "opening Link in update mode",
    ({ items }, id) => items.createUpdateModeLinkToken(me, id, LEDGER_ID),
  ],
];

const errors = () => mockLines.filter(({ level }) => level === "error");

beforeEach(() => {
  mockLines.length = 0;
  useSecret("old-secret");
});
afterAll(() => useSecret(priorSecret));

describe("a bank linked before the secret changed", () => {
  let world: World;
  let id: string;
  beforeEach(async () => {
    world = buildWorld();
    ({ id } = await link(world));
    useSecret("new-secret");
    mockLines.length = 0;
    jest.clearAllMocks();
  });

  it("can be unlinked, and then linked and synced again", async () => {
    // The reason unlinking has to work: the old row stands in the way.
    await expect(link(world)).rejects.toMatchObject({ category: "CONFLICT" });
    mockLines.length = 0;

    await expect(
      world.items.unlinkItem(me, id, LEDGER_ID, true),
    ).resolves.toMatchObject({ dryRun: true, wouldUnlink: true });
    await expect(world.items.unlinkItem(me, id, LEDGER_ID)).resolves.toEqual({
      dryRun: false,
      unlinked: true,
    });
    expect(world.rows.size).toBe(0);
    // Removing it at Plaid needs the token, so the operator is told which
    // Item is left there.
    expect(world.plaid.client.removeItem).not.toHaveBeenCalled();
    expect(mockLines.filter(({ level }) => level === "warn")).toEqual([
      expect.objectContaining({
        message:
          "Unlinking a bank whose stored token cannot be read: it stays connected at Plaid",
        itemId: id,
        plaidItemId: "plaid-item-1",
      }),
    ]);

    const again = await link(world);
    await expect(ACTIONS[0][1](world, again.id)).resolves.toMatchObject({
      success: true,
    });
  });

  it.each(ACTIONS)(
    "refuses %s with the named error, changing nothing, until the old secret is back",
    async (_action, act) => {
      const before = { ...world.rows.get(id)! };

      const refusal = await act(world, id).catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(BankLinkUnreadableError);
      expect(refusal).toMatchObject({
        category: "BAD_USER_INPUT",
        message:
          "This server can no longer read its saved connection to this bank.",
        metadata: {
          reasonCode: "BANK_LINK_UNREADABLE",
          hint: "If the server's AUTH_SECRET was changed by mistake, whoever runs it can restore the old value and nothing is lost. Otherwise disconnect the bank and connect it again in the web app. Disconnecting deletes its account mappings and the transactions still waiting for review.",
        },
      });
      expect(world.rows.get(id)).toEqual(before);
      for (const call of Object.values(world.plaid.client)) {
        expect(call).not.toHaveBeenCalled();
      }
      // The answer is a 400, so the log is where the operator sees it.
      expect(errors()).toEqual([
        expect.objectContaining({
          itemId: id,
          error: expect.objectContaining({ name: "BankLinkUnreadableError" }),
        }),
      ]);

      useSecret("old-secret");
      await expect(act(world, id)).resolves.toBeDefined();
    },
  );

  it("fails a webhook's sync once, and completes the webhook", async () => {
    const before = { ...world.rows.get(id)! };

    await world.webhooks.handleEvent({
      webhook_type: "TRANSACTIONS",
      webhook_code: "SYNC_UPDATES_AVAILABLE",
      item_id: "plaid-item-1",
    } as never);
    // The sync runs on after the webhook is done with.
    await new Promise((resolve) => setImmediate(resolve));

    expect(errors().map(({ message }) => message)).toEqual([
      "Transaction sync failed",
      "Webhook-triggered sync failed",
    ]);
    expect(world.syncLogs).toEqual([
      expect.objectContaining({ syncType: "webhook", status: "failed" }),
    ]);
    expect(world.rows.get(id)).toEqual(before);
  });

  it("fails a scheduled sync once a run", async () => {
    const before = { ...world.rows.get(id)! };
    mockActiveItems.mockResolvedValueOnce([before]);

    await world.job.task();

    expect(errors().map(({ message }) => message)).toEqual([
      "Transaction sync failed",
      "Failed to sync Item in scheduled job",
    ]);
    expect(world.syncLogs).toEqual([
      expect.objectContaining({ syncType: "scheduled", status: "failed" }),
    ]);
    expect(world.rows.get(id)).toEqual(before);
  });
});

it("a damaged row under the right secret is refused, and unlinked, the same way", async () => {
  const world = buildWorld();
  const { id } = await link(world);
  world.rows.get(id)!.accessToken = "not-a-stored-token";

  await expect(
    world.items.refreshItemStatus(me, id, LEDGER_ID),
  ).rejects.toBeInstanceOf(BankLinkUnreadableError);
  await expect(
    world.items.unlinkItem(me, id, LEDGER_ID),
  ).resolves.toMatchObject({ unlinked: true });
  expect(world.rows.size).toBe(0);
});
