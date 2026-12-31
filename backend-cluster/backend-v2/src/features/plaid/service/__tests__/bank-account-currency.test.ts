import { PlaidApi } from "plaid";
import type { Identity } from "@/server/api/identity";
import { AuthorizationService } from "@/server/api/authorization";
import type {
  CreatePlaidAccountInput,
  PlaidAccount,
  UpdatePlaidAccountInput,
} from "../../data/plaid-account-model/types";
import type {
  CreatePlaidTransactionInput,
  PlaidTransaction,
} from "../../data/plaid-transaction-model/types";
import { PlaidClient } from "../plaid-client";
import { PlaidItemService } from "../plaid-item-service";
import { PlaidSyncService } from "../plaid-sync-service";

/**
 * w31-routine/676. Plaid names each account's currency, and the server dropped
 * it: a Canadian account was stored, and its rows booked, in US dollars. The
 * Plaid SDK's answers are written by hand here and the tables are in memory;
 * the client, the two services and the mapper are real.
 */
jest.mock("@/shared/lock", () => ({
  ...jest.requireActual("@/shared/lock"),
  lock: { acquire: (_key: string, run: () => unknown) => run() },
}));
jest.mock("../../utils/encryption", () => ({
  decryptToken: () => "access-token",
  encryptToken: () => "sealed",
}));

const LEDGER = "alice/main";
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};

/** An account as Plaid's `/accounts/get` answers it. */
const bankAccount = (
  id: string,
  iso: string | null,
  unofficial: string | null = null,
) => ({
  account_id: id,
  name: "Everyday Chequing",
  type: "depository",
  subtype: "checking",
  mask: "0000",
  balances: {
    available: 100,
    current: 100,
    limit: null,
    iso_currency_code: iso,
    unofficial_currency_code: unofficial,
  },
});
const bankRow = (id: string, amount: number, name: string) => ({
  transaction_id: id,
  account_id: "chequing",
  amount,
  date: "2026-12-20",
  name,
  iso_currency_code: "CAD",
  pending: false,
  pending_transaction_id: null,
});

function fixture() {
  let bankAccounts = [bankAccount("chequing", "CAD")];
  let bankRows: ReturnType<typeof bankRow>[] = [];
  const answer = (data: unknown) => ({ data }) as never;
  const api = PlaidApi.prototype;
  jest
    .spyOn(api, "itemPublicTokenExchange")
    .mockResolvedValue(
      answer({ access_token: "access-token", item_id: "item" }),
    );
  jest
    .spyOn(api, "itemGet")
    .mockResolvedValue(answer({ item: { item_id: "item" } }));
  jest
    .spyOn(api, "accountsGet")
    .mockImplementation(async () => answer({ accounts: bankAccounts }));
  jest.spyOn(api, "transactionsSync").mockImplementation(async () =>
    answer({
      added: bankRows.splice(0),
      modified: [],
      removed: [],
      next_cursor: "next",
      has_more: false,
    }),
  );

  const item = {
    id: "pitm_1",
    userId: identity.userId,
    ledgerRepoId: 1,
    status: "active",
    accessToken: "sealed",
    institutionName: "First Bank",
  };
  const accounts: PlaidAccount[] = [];
  const rows: PlaidTransaction[] = [];
  const now = new Date();
  const models = {
    plaidItem: {
      getById: async () => item,
      getByUserId: async () => [],
      create: async () => item,
      updateForBinding: async () => true,
    },
    plaidAccount: {
      getById: async (_db: unknown, id: string) =>
        accounts.find((account) => account.id === id) ?? null,
      getByItemId: async () => [...accounts],
      getEnabledByItemId: async () => [...accounts],
      create: async (_db: unknown, input: CreatePlaidAccountInput) => {
        const account = {
          ...input,
          id: `pacc_${input.accountId}`,
          // The column's own default.
          currency: input.currency ?? "USD",
          enabled: true,
          createdAt: now,
          updatedAt: now,
        };
        accounts.push(account);
        return account;
      },
      updateForItem: async (
        _db: unknown,
        id: string,
        _itemId: string,
        input: UpdatePlaidAccountInput,
      ) => {
        const account = accounts.find((candidate) => candidate.id === id);
        return Boolean(account && Object.assign(account, input));
      },
    },
    plaidTransaction: {
      getByTransactionId: async (_db: unknown, id: string) =>
        rows.find((row) => row.transactionId === id) ?? null,
      getByTransactionIds: async (_db: unknown, ids: string[]) =>
        rows.filter((row) => ids.includes(row.transactionId)),
      create: async (_db: unknown, input: CreatePlaidTransactionInput) =>
        rows.push({
          ...input,
          id: `ptxn_${input.transactionId}`,
          syncedToLedger: false,
          createdAt: now,
          updatedAt: now,
        }),
      markAsSyncedForAccounts: async (_db: unknown, ids: string[]) =>
        ids.length,
    },
    plaidSyncLog: {
      create: async () => ({}),
      getLatestByItemIds: async () => new Map(),
    },
  };

  /** The postings of every entry the ledger was sent. */
  const postings: string[] = [];
  const getLedger = async () => ({
    data: { success: true, data: { id: 1, full_name: LEDGER } },
  });
  const fava = {
    getAdminClient: () => ({ ledgers: { getLedger } }),
    getPublicApiClient: async () => ({
      // No routing option set, so rows go to main.bean, which exists.
      reports: {
        getLedgerBcioOptions: async () => ({
          data: { success: true, data: {} },
        }),
      },
      ledgers: {
        getLedgerFile: async () => ({ data: { success: true, data: {} } }),
      },
      shell: {
        queryShellPost: async () => ({
          data: { success: true, data: { result: { types: [], rows: [] } } },
        }),
      },
      entries: {
        addBulkEntries: async (
          _owner: string,
          _repo: string,
          body: {
            entries: {
              item: {
                postings: {
                  account: string;
                  units: { number: string; currency: string };
                }[];
              };
            }[];
          },
        ) => {
          for (const { item: entry } of body.entries)
            for (const { account, units } of entry.postings)
              postings.push(`${account} ${units.number} ${units.currency}`);
          return { data: { success: true, data: { entry_hashes: [] } } };
        },
      },
    }),
  };
  const db = { transaction: (run: (tx: unknown) => unknown) => run(db) };
  const authorization = new AuthorizationService(
    { check: async () => true },
    jest.fn(),
  );
  const plaid = new PlaidClient({
    clientId: "client-id",
    secret: "secret",
    environment: "sandbox",
    webhookUrl: "",
  });
  const itemService = new PlaidItemService(
    plaid,
    fava as never,
    models as never,
    db as never,
    authorization,
    // No AI allowance: a linked account stays unmapped.
    { check: async () => ({ allowed: false }) } as never,
  );
  const syncService = new PlaidSyncService(
    plaid,
    fava as never,
    models as never,
    db as never,
    authorization,
  );

  return {
    postings,
    bankAnswers: (...answers: ReturnType<typeof bankAccount>[]) => {
      bankAccounts = answers;
    },
    currencies: () =>
      Object.fromEntries(accounts.map((a) => [a.accountId, a.currency])),
    link: () => itemService.exchangePublicToken(identity, LEDGER, "public"),
    sync: (...added: ReturnType<typeof bankRow>[]) => {
      bankRows = added;
      return syncService.syncItemTransactions(
        identity,
        item.id,
        "manual",
        LEDGER,
      );
    },
    setCurrency: (accountId: string, currency: string) =>
      itemService.updateAccountCurrency(
        identity,
        `pacc_${accountId}`,
        currency,
        LEDGER,
      ),
    /** Import staged rows of the chequing account. */
    book: async (...ids: string[]) => {
      await itemService.updateAccountMapping(
        identity,
        "pacc_chequing",
        "Assets:Bank:Chequing",
        LEDGER,
      );
      await syncService.submitTransactionsToLedger(
        identity,
        "alice",
        "main",
        ids.map((transactionId) => ({
          transactionId,
          targetAccount: "Expenses:Food",
        })),
      );
    },
  };
}

let f: ReturnType<typeof fixture>;
beforeEach(() => {
  f = fixture();
});
afterEach(() => jest.restoreAllMocks());

/** An account comes to be stored when its bank is linked, or by a later sync. */
const CREATED_BY = ["link", "sync"] as const;

describe("a bank account's currency", () => {
  it.each(CREATED_BY)(
    "is the bank's when a %s creates it, and its rows are booked in it",
    async (path) => {
      await f[path]();
      expect(f.currencies()).toEqual({ chequing: "CAD" });

      await f.sync(
        bankRow("coffee", 12.5, "TIM HORTONS #0412"),
        bankRow("pay", -2000, "PAYROLL"),
      );
      await f.book("coffee", "pay");
      expect(f.postings).toEqual([
        "Assets:Bank:Chequing -12.50 CAD",
        "Expenses:Food 12.50 CAD",
        "Assets:Bank:Chequing 2000.00 CAD",
        "Expenses:Food -2000.00 CAD",
      ]);
    },
  );

  it.each(CREATED_BY)(
    "is USD when a %s finds none that a posting can hold",
    async (path) => {
      f.bankAnswers(
        bankAccount("dollars", "USD"),
        bankAccount("none", null),
        bankAccount("lowercase", "cad"),
        bankAccount("unofficial", null, "BTC"),
      );
      await f[path]();
      expect(f.currencies()).toEqual({
        dollars: "USD",
        none: "USD",
        lowercase: "USD",
        unofficial: "BTC",
      });
    },
  );

  it("stays what the user set, also for rows staged before that", async () => {
    await f.link();
    await f.sync(bankRow("before", 12.5, "TIM HORTONS #0412"));
    await f.setCurrency("chequing", "EUR");
    await f.sync(bankRow("after", 3, "TIM HORTONS #0412"));
    expect(f.currencies()).toEqual({ chequing: "EUR" });

    await f.book("before", "after");
    expect(f.postings).toEqual([
      "Assets:Bank:Chequing -12.50 EUR",
      "Expenses:Food 12.50 EUR",
      "Assets:Bank:Chequing -3.00 EUR",
      "Expenses:Food 3.00 EUR",
    ]);
  });
});
