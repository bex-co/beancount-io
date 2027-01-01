import "reflect-metadata";
import {
  fakeRedisIdempotency as mockFakeRedisIdempotency,
  fakeRedisIdempotencyState,
} from "@/foundation/redis/__tests__/fake-redis-idempotency";
import { ApiClient, type FavaApiClient } from "@/foundation/fava";
import {
  type EntryWriteRun,
  sendCommit,
} from "@/features/ledger/utils/entry-write-idempotency";
import { ensureRoutedFiles } from "@/features/ledger/operations/routed-entry-files";
import { LedgerPublicKeyService } from "@/features/ledger/service/ledger-public-key-service";
import { LedgerCollaboratorsWorkflow } from "@/features/ledger/workflow/ledger-collaborators-workflow";
import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import {
  ServiceUnavailableError,
  UnconfirmedWriteError,
} from "@/shared/errors";

jest.mock(
  "@/foundation/redis/redis-idempotency",
  () => mockFakeRedisIdempotency,
);

/**
 * w31-routine/791: what the writes say that `lost-answer-parity.test.ts` does
 * not send over the three surfaces, when the connection drops under them. The
 * real client meets the drop, so each call's own route decides.
 */
const identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set<string>(),
} as never;
const envelope = (data: unknown) => ({ data: { success: true, data } });
const authorization = {
  authorizeOrThrow: async () => ({ allowed: true }),
} as never;
const user = { id: "usr_alice", ledger_username: "alice" };
const users = {
  getById: async () => user,
  getUserByUsername: async () => user,
};

const wire = (cause: object) =>
  new ApiClient({
    baseUrl: "http://ledger.test",
    customFetch: async () => {
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error(), cause),
      });
    },
  });
const DROPPED = { code: "UND_ERR_SOCKET" };
const REFUSED = { code: "ECONNREFUSED", syscall: "connect" };

/** Every request is lost but the reads that come first. */
function setup() {
  const state = { cause: DROPPED as object };
  const client = (): FavaApiClient => {
    const lost = wire(state.cause);
    return {
      ...lost,
      ledgers: {
        ...lost.ledgers,
        getLedger: async () => envelope({ id: 1, full_name: "alice/main" }),
        getLedgerFile: async (_o: string, _n: string, q: { path: string }) =>
          envelope(q.path === "main.bean" ? { path: q.path } : null),
        listUserLedgers: async () => envelope([]),
      },
      reports: {
        ...lost.reports,
        getLedgerBcioOptions: async () => envelope({}),
      },
      shell: {
        ...lost.shell,
        queryShellPost: async () =>
          envelope({ types: [], rows: [], result: { rows: [] } }),
      },
      collaborators: {
        ...lost.collaborators,
        listLedgerCollaborators: async () => envelope([]),
        getLedgerCollaboratorPermission: async () =>
          envelope({ permission: "read" }),
      },
      admin: {
        ...lost.admin,
        getLedgerByRepoId: async () => envelope({ full_name: "alice/main" }),
      },
    } as never;
  };
  const clients = {
    getPublicApiClient: async () => client(),
    getAdminClient: client,
    getApiContext: async () => ({
      favaApiClient: client(),
      favaUser: { username: "alice" },
    }),
  } as never;
  const tiers = {
    stripe: { listSubscriptions: async () => [] },
    stores: { grantedStoreTiers: async () => ["PREMIUM"] },
  } as never;
  const records = new Map<string, string>();
  const ledgers = new LedgerWorkflow(
    clients,
    { getUserApiClient: async () => ({}) } as never,
    {} as never,
    tiers,
    {} as never,
    { user: users } as never,
    {} as never,
    { gitea: { hostname: "example.com", externalHttpPort: 443 } } as never,
    authorization,
    {
      getStrict: async (key: string) => records.get(key),
      setStrict: async (key: string, value: string) => records.set(key, value),
      delStrict: async (key: string) => records.delete(key),
    } as never,
  );
  const people = new LedgerCollaboratorsWorkflow(
    clients,
    tiers,
    authorization,
    { user: users } as never,
    {} as never,
    jest.fn(),
  );
  const keys = new LedgerPublicKeyService(clients, authorization, jest.fn());
  return { state, client, clients, ledgers, people, keys };
}
type Services = ReturnType<typeof setup>;
const ledgerId = "alice/main";

const unconfirmed = (hint: string) => ({
  category: "SERVICE_UNAVAILABLE",
  message: "Ledger API did not confirm this write; it may have been made",
  metadata: {
    reasonCode: "WRITE_UNCONFIRMED",
    hint: expect.stringContaining(hint),
  },
});
const AGAIN_AS_IT_IS = "The same call can be sent again as it is";
const AGAIN_UNDER_ID = "Send the same call again with the same `requestId`";

const create = (f: Services, requestId?: string) =>
  f.ledgers.createLedger({ identity, input: { name: "book", requestId } });

describe("a write whose answer is lost", () => {
  beforeEach(() => fakeRedisIdempotencyState.reset());
  afterEach(() => jest.restoreAllMocks());

  it.each<[string, (f: Services) => Promise<unknown>]>([
    ["a new ledger", (f) => create(f)],
    [
      "a ledger's settings",
      (f) =>
        f.ledgers.updateLedger({ identity, ledgerId, input: { name: "new" } }),
    ],
    [
      "a new collaborator",
      (f) =>
        f.people.addOrUpdateCollaborator({
          identity,
          ledgerId,
          collaborator: "bob",
          permission: "read",
        }),
    ],
    [
      "a removed collaborator",
      (f) =>
        f.people.deleteCollaborator({
          identity,
          ledgerId,
          collaborator: "bob",
        }),
    ],
    [
      "a collaborator who leaves",
      (f) => f.people.leaveLedger({ identity, ledgerId }),
    ],
    [
      "a new key",
      (f) =>
        f.keys.createPublicKey(identity, { key: "ssh-ed25519 A", title: "" }),
    ],
    ["a deleted key", (f) => f.keys.deletePublicKey(identity, 1)],
  ])("%s can be sent again", async (_name, write) => {
    await expect(write(setup())).rejects.toMatchObject(
      unconfirmed(AGAIN_AS_IT_IS),
    );
  });

  it("a deleted ledger can be sent again, when nobody can say that it is gone", async () => {
    const f = setup();
    const gone = jest
      .spyOn(
        f.ledgers as unknown as { resolveLedgerRepo: () => Promise<null> },
        "resolveLedgerRepo",
      )
      .mockResolvedValue(null);
    await expect(
      f.ledgers.deleteLedger({ identity, ledgerId }),
    ).rejects.toMatchObject(unconfirmed(AGAIN_AS_IT_IS));
    expect(gone).toHaveBeenCalled();
  });

  it("a new ledger under an id goes out again under it, also after the repeat met an outage", async () => {
    const f = setup();
    for (const cause of [DROPPED, REFUSED]) {
      f.state.cause = cause;
      await expect(create(f, "once")).rejects.toMatchObject(
        unconfirmed(AGAIN_UNDER_ID),
      );
    }
  });

  it("is a plain outage for a ledger that was never asked for", async () => {
    const f = setup();
    f.state.cause = REFUSED;
    for (const requestId of [undefined, "once"]) {
      const error = await create(f, requestId).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ServiceUnavailableError);
      expect(error).not.toBeInstanceOf(UnconfirmedWriteError);
    }
  });

  // The entries come after it, and a repeat finds the file or makes it.
  it("is a plain outage for the empty file that entries are routed to", async () => {
    const f = setup();
    const error = await ensureRoutedFiles({
      client: f.client(),
      owner: "alice",
      repo: "main",
      routes: [{ path: "2027.bean" }],
      check: async () => undefined,
    }).catch((e: unknown) => e);
    expect(error).toMatchObject({
      message: "Ledger API is temporarily unavailable",
      metadata: { service: "Ledger API" },
    });
    expect(error).not.toBeInstanceOf(UnconfirmedWriteError);
  });

  it("a receipt would be booked again without an id, and goes out again under one", async () => {
    /** What becomes of its entries; an earlier attempt is asked about first. */
    let end: Error = new UnconfirmedWriteError("Ledger API");
    const writeBulkEntries = async (...args: unknown[]) => {
      const [dryRun, options] = args.slice(6) as [
        boolean,
        { run?: EntryWriteRun<string> },
      ];
      if (dryRun) return { success: true };
      return sendCommit(options.run, "base", () => Promise.reject(end));
    };
    const receipts = new LedgerReceiptWorkflow(
      setup().clients,
      {
        getObjectMetadata: async () => ({ contentLength: 1, etag: "e" }),
      } as never,
      { writeBulkEntries } as never,
      {
        dashboard: { url: "https://beancount.test" },
        tempAssetMaxBytes: 10,
      } as never,
      authorization,
    );
    const insert = (requestId?: string) =>
      receipts.insertReceiptTransaction({
        identity,
        ledgerId,
        requestId,
        receiptObjectKey: "temp/usr_alice/receipt.pdf",
        input: {
          date: "2027-01-01",
          payee: "Cafe",
          description: "",
          documentAccount: "Expenses:Food",
          postings: [
            {
              account: "Expenses:Food",
              amountNumber: "4",
              amountCurrency: "USD",
            },
            {
              account: "Assets:Cash",
              amountNumber: "-4",
              amountCurrency: "USD",
            },
          ],
        },
      });
    await expect(insert()).rejects.toMatchObject(unconfirmed("a second time"));
    await expect(insert("once")).rejects.toMatchObject(
      unconfirmed(AGAIN_UNDER_ID),
    );
    end = new ServiceUnavailableError("Ledger API", undefined, undefined, true);
    await expect(insert("once")).rejects.toMatchObject(
      unconfirmed(AGAIN_UNDER_ID),
    );
  });

  it("a bank import can be sent again, since its rows name themselves", async () => {
    const f = setup();
    const account = {
      id: "pacc_main",
      plaidItemId: "pitm_main",
      ledgerAccount: "Assets:Bank",
      currency: "USD",
    };
    const db = {
      transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    };
    const bank = new PlaidSyncService(
      {} as never,
      f.clients,
      {
        plaidItem: {
          getById: async () => ({
            id: "pitm_main",
            userId: "usr_alice",
            ledgerRepoId: 1,
          }),
        },
        plaidAccount: { getById: async () => account },
        plaidTransaction: {
          getByTransactionIds: async () => [
            {
              id: "row_1",
              plaidAccountId: account.id,
              transactionId: "ptxn_1",
              syncedToLedger: false,
              date: new Date("2026-11-20T00:00:00Z"),
              amount: "12.50",
              name: "Cafe",
              merchantName: "Cafe",
            },
          ],
        },
      } as never,
      db as never,
      authorization,
    );
    await expect(
      bank.submitTransactionsToLedger(
        identity,
        "alice",
        "main",
        [{ transactionId: "ptxn_1", targetAccount: "Expenses:Food" }],
        undefined,
      ),
    ).rejects.toMatchObject(unconfirmed("Send the same import again"));
  });
});
