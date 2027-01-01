import { ALREADY_IMPORTED_HINT } from "@/shared/errors/lookup-hints";
import { PlaidSyncService } from "../plaid-sync-service";
import { systemIdentity } from "@/server/api/identity";
import { assertLedgerAccess } from "@/features/ledger/utils/ledger-access-check";
import { buildBeancountTransaction } from "../../utils/plaid-mapper";
import { importedTransactionsQuery } from "../../utils/plaid-constants";
import { BankLoginRequiredError } from "../../utils/plaid-error";
import {
  BadUserInputError,
  ForbiddenError,
  ResourceLimitReachedError,
} from "@/shared/errors";
import { parseBankConnectionResource } from "@/server/api/authorization";
import { FavaApiError } from "@/foundation/fava/api-client";
import { NewLedgerErrorsError } from "@/shared/errors";

// Mock logger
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

jest.mock("@/features/ledger/utils/ledger-access-check");

const mockAssertLedgerAccess = assertLedgerAccess as jest.Mock;

// Mock lock
jest.mock("@/shared/lock", () => ({
  lock: {
    acquire: jest
      .fn()
      .mockImplementation((_key: string, fn: () => unknown) => fn()),
  },
  LOCK_KEYS: {
    PLAID: {
      syncTransactions: (itemId: string) => `plaid:sync-transactions:${itemId}`,
    },
  },
}));

// Mock encryption
jest.mock("../../utils/encryption", () => ({
  decryptToken: jest.fn().mockReturnValue("decrypted-access-token"),
  encryptToken: jest.fn().mockReturnValue("encrypted-access-token"),
}));

// Mock plaid-mapper
jest.mock("../../utils/plaid-mapper", () => ({
  mapToCategorizationFormat: jest
    .fn()
    .mockImplementation((txs: Array<{ name: string }>) =>
      txs.map((tx, i) => ({ rowIndex: i, description: tx.name })),
    ),
  buildBeancountTransaction: jest.fn().mockReturnValue({
    date: "2024-01-15",
    narration: "Coffee Shop",
    postings: [],
  }),
}));

const mockPlaidClient = {
  transactionsSync: jest.fn(),
  getAccounts: jest.fn(),
};

const mockFavaApiClient = {
  reports: { getLedgerAccounts: jest.fn(), getLedgerBcioOptions: jest.fn() },
  entries: { addBulkEntries: jest.fn() },
  ledgers: { getLedgerFile: jest.fn() },
  shell: { queryShellPost: jest.fn() },
};

const mockGetLedger = jest.fn();
const mockGetLedgerByRepoId = jest.fn();
const mockFavaClientFactory = {
  getPublicApiClient: jest.fn().mockResolvedValue(mockFavaApiClient),
  getAdminClient: jest.fn(() => ({
    ledgers: { getLedger: mockGetLedger },
    admin: { getLedgerByRepoId: mockGetLedgerByRepoId },
  })),
};

const mockPlaidItemModel = {
  getById: jest.fn(),
  update: jest.fn(),
  updateForBinding: jest.fn(async (db, id, _binding, input) => {
    await mockPlaidItemModel.update(db, id, input);
    return true;
  }),
};
const mockPlaidAccountModel = {
  getById: jest.fn(),
  getByItemId: jest.fn(),
  getEnabledByItemId: jest.fn(),
  create: jest.fn(),
  delete: jest.fn(),
  deleteForItem: jest.fn(async (db, id) => {
    await mockPlaidAccountModel.delete(db, id);
    return true;
  }),
};
const mockPlaidTransactionModel = {
  getByTransactionId: jest.fn(),
  getByTransactionIds: jest.fn(),
  getUnsyncedByAccountId: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  deleteMany: jest.fn(),
  markAsSynced: jest.fn(),
  updateForAccount: jest.fn(async (db, id, _accountId, input) => {
    await mockPlaidTransactionModel.update(db, id, input);
    return true;
  }),
  deleteForAccount: jest.fn(async (db, id) => {
    await mockPlaidTransactionModel.delete(db, id);
    return true;
  }),
  markAsSyncedForAccounts: jest.fn(async (db, ids, _accountIds, hash) => {
    await mockPlaidTransactionModel.markAsSynced(db, ids, hash);
    return ids.length;
  }),
  deleteManyForAccounts: jest.fn(async (db, ids) => {
    await mockPlaidTransactionModel.deleteMany(db, ids);
    return ids.length;
  }),
};
const mockPlaidSyncLogModel = {
  create: jest.fn(),
};
const mockUserModel = {};

const mockModels = {
  plaidItem: mockPlaidItemModel,
  plaidAccount: mockPlaidAccountModel,
  plaidTransaction: mockPlaidTransactionModel,
  plaidSyncLog: mockPlaidSyncLogModel,
  user: mockUserModel,
} as any;

const mockDb: any = {
  transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
    cb(mockDb),
  ),
};
let authorizedLedgerRepoId = 42;
const mockAuthorization = {
  authorize: jest.fn(),
  authorizeOrThrow: jest.fn(async ({ principal, resource }) => {
    const binding = parseBankConnectionResource(resource)!;
    const access = await mockAssertLedgerAccess(
      binding.ledgerId,
      principal.userId,
      {
        db: mockDb,
        models: mockModels,
        favaClientFactory: mockFavaClientFactory,
      },
    );
    if (access.permission === "read") throw new ForbiddenError("Forbidden");
    authorizedLedgerRepoId = access.ledgerRepoId;
    return { allowed: true };
  }),
};

describe("PlaidSyncService", () => {
  let service: PlaidSyncService;

  beforeEach(() => {
    jest.clearAllMocks();
    authorizedLedgerRepoId = 42;
    mockGetLedger.mockImplementation(async () => ({
      data: {
        success: true,
        data: { id: authorizedLedgerRepoId, full_name: "owner/ledger" },
      },
    }));
    mockGetLedgerByRepoId.mockResolvedValue({
      data: { success: true, data: { id: 42, full_name: "owner/ledger" } },
    });
    mockDb.transaction.mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) => cb(mockDb),
    );
    // The pre-sync account refresh is additive-only and best-effort; default it
    // to "nothing changed" so existing cases exercise the transaction path.
    mockPlaidClient.getAccounts.mockResolvedValue([]);
    mockPlaidAccountModel.getByItemId.mockResolvedValue([]);
    // A ledger that answers, and holds nothing.
    mockFavaApiClient.shell.queryShellPost.mockResolvedValue({
      data: { data: { result: { rows: [] } } },
    });
    mockAssertLedgerAccess.mockResolvedValue({
      permission: "write",
      ledgerOwnerId: "user_test",
      ledgerRepoId: 42,
    });
    service = new PlaidSyncService(
      mockPlaidClient as any,
      mockFavaClientFactory as any,
      mockModels,
      mockDb,
      mockAuthorization as any,
    );
  });

  describe("syncItemTransactions", () => {
    const itemId = "pitm_test123";
    const userId = "user_test";

    const mockItem = {
      id: itemId,
      userId,
      itemId: "plaid-item-ext-id",
      accessToken: "salt:iv:tag:ciphertext",
      status: "active",
      transactionsCursor: null,
      institutionId: "ins_123",
      institutionName: "Test Bank",
      errorCode: null,
      errorMessage: null,
      ledgerRepoId: 42,
    };

    const mockEnabledAccounts = [
      {
        id: "pacc_1",
        accountId: "account-ext-1",
        plaidItemId: itemId,
        ledgerAccount: "Assets:Checking",
        enabled: true,
      },
    ];

    it("does no Plaid or database work after an authorization denial", async () => {
      mockAuthorization.authorizeOrThrow.mockRejectedValueOnce(
        new ForbiddenError("Forbidden"),
      );

      await expect(
        service.syncItemTransactions(
          systemIdentity(userId),
          itemId,
          "manual",
          "owner/ledger",
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      expect(mockPlaidItemModel.getById).not.toHaveBeenCalled();
      expect(mockPlaidClient.getAccounts).not.toHaveBeenCalled();
      expect(mockPlaidClient.transactionsSync).not.toHaveBeenCalled();
      expect(mockPlaidTransactionModel.create).not.toHaveBeenCalled();
      expect(mockPlaidSyncLogModel.create).not.toHaveBeenCalled();
    });

    it("picks up accounts the bank started sharing, but never deletes any", async () => {
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockPlaidAccountModel.getEnabledByItemId.mockResolvedValue(
        mockEnabledAccounts,
      );
      // Plaid shares a brand new account, and no longer shares a stored one.
      mockPlaidClient.getAccounts.mockResolvedValue([
        {
          accountId: "account-ext-new",
          name: "New Checking",
          type: "depository",
          subtype: "checking",
          mask: "9999",
        },
      ]);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([
        {
          id: "pacc_gone",
          plaidItemId: itemId,
          accountId: "account-ext-gone",
          accountName: "Closed Card",
          accountType: "credit",
          currency: "USD",
          enabled: true,
        },
      ]);
      mockPlaidClient.transactionsSync.mockResolvedValueOnce({
        added: [],
        modified: [],
        removed: [],
        nextCursor: "cursor_v2",
        hasMore: false,
      });

      await service.syncItemTransactions(
        systemIdentity(userId),
        itemId,
        "manual",
        "owner/ledger",
      );

      expect(mockPlaidAccountModel.create).toHaveBeenCalledWith(
        mockDb,
        expect.objectContaining({ accountId: "account-ext-new" }),
      );
      // Destructive reconcile stays gated behind the user-confirmed path.
      expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
    });

    it("still syncs transactions when the account refresh fails", async () => {
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockPlaidAccountModel.getEnabledByItemId.mockResolvedValue(
        mockEnabledAccounts,
      );
      mockPlaidClient.getAccounts.mockRejectedValue(new Error("plaid down"));
      mockPlaidClient.transactionsSync.mockResolvedValueOnce({
        added: [],
        modified: [],
        removed: [],
        nextCursor: "cursor_v2",
        hasMore: false,
      });

      const result = await service.syncItemTransactions(
        systemIdentity(userId),
        itemId,
        "manual",
        "owner/ledger",
      );

      expect(result.success).toBe(true);
      expect(mockPlaidClient.transactionsSync).toHaveBeenCalled();
    });

    it("should sync transactions successfully (add/modify/remove)", async () => {
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockPlaidAccountModel.getEnabledByItemId.mockResolvedValue(
        mockEnabledAccounts,
      );

      const addedTx = {
        transactionId: "tx_added_1",
        accountId: "account-ext-1",
        date: "2024-01-15",
        amount: 12.5,
        merchantName: "Coffee Shop",
        name: "Coffee Shop",
        category: ["Food"],
        isPending: false,
        pendingTransactionId: null,
      };
      const modifiedTx = {
        transactionId: "tx_modified_1",
        accountId: "account-ext-1",
        date: "2024-01-14",
        amount: 25.0,
        merchantName: "Gas Station",
        name: "Gas Station",
        category: ["Transport"],
        isPending: false,
      };
      const removedTx = { transactionId: "tx_removed_1" };

      mockPlaidClient.transactionsSync.mockResolvedValueOnce({
        added: [addedTx],
        modified: [modifiedTx],
        removed: [removedTx],
        nextCursor: "cursor_v2",
        hasMore: false,
      });

      // The added one is not stored yet; the other two are, in this Item.
      const stored: Record<string, { id: string; plaidAccountId: string }> = {
        tx_modified_1: { id: "ptxn_modified_1", plaidAccountId: "pacc_1" },
        tx_removed_1: { id: "ptxn_removed_1", plaidAccountId: "pacc_1" },
      };
      mockPlaidTransactionModel.getByTransactionId.mockImplementation(
        async (_db: unknown, transactionId: string) =>
          stored[transactionId] ?? null,
      );

      mockPlaidTransactionModel.create.mockResolvedValue({ id: "ptxn_new_1" });
      mockPlaidTransactionModel.update.mockResolvedValue(undefined);
      mockPlaidTransactionModel.delete.mockResolvedValue(undefined);
      mockPlaidItemModel.update.mockResolvedValue(undefined);
      mockPlaidSyncLogModel.create.mockResolvedValue({ id: "log_1" });

      const result = await service.syncItemTransactions(
        systemIdentity(userId),
        itemId,
        "manual",
        "owner/ledger",
      );

      expect(result.success).toBe(true);
      expect(result.transactionsAdded).toBe(1);
      expect(result.transactionsModified).toBe(1);
      expect(result.transactionsRemoved).toBe(1);
      expect(mockPlaidItemModel.update).toHaveBeenCalledWith(
        mockDb,
        itemId,
        expect.objectContaining({ transactionsCursor: "cursor_v2" }),
      );
      expect(mockPlaidSyncLogModel.create).toHaveBeenCalledWith(
        mockDb,
        expect.objectContaining({ status: "success" }),
      );
    });

    it("should throw when item is not found", async () => {
      mockPlaidItemModel.getById.mockResolvedValue(null);
      mockPlaidSyncLogModel.create.mockResolvedValue({ id: "log_1" });

      await expect(
        service.syncItemTransactions(
          systemIdentity(userId),
          itemId,
          "manual",
          "owner/ledger",
        ),
      ).rejects.toThrow("Plaid Item not found");
    });

    // w1/189: the log insert for an id that names no item violates its
    // foreign key, and its SQL — user id included — replaced the refusal.
    it("keeps the refusal when recording the failed sync fails", async () => {
      mockPlaidItemModel.getById.mockResolvedValue(null);
      mockPlaidSyncLogModel.create.mockRejectedValueOnce(
        new Error(
          'Failed query: insert into "plaid_sync_logs" params: user_test',
        ),
      );

      const refusal = await service
        .syncItemTransactions(
          systemIdentity(userId),
          itemId,
          "manual",
          "owner/ledger",
        )
        .catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(BadUserInputError);
      expect((refusal as Error).message).toBe("Plaid Item not found");
      expect(mockPlaidSyncLogModel.create).toHaveBeenCalledTimes(1);
    });

    it("writes no sync log when a dry run fails", async () => {
      mockPlaidItemModel.getById.mockResolvedValue({
        ...mockItem,
        status: "requires_reauth",
      });

      await expect(
        service.syncItemTransactions(
          systemIdentity(userId),
          itemId,
          "manual",
          "owner/ledger",
          true,
        ),
      ).rejects.toBeInstanceOf(BankLoginRequiredError);
      expect(mockPlaidSyncLogModel.create).not.toHaveBeenCalled();
    });

    it("should throw when item is not active", async () => {
      mockPlaidItemModel.getById.mockResolvedValue({
        ...mockItem,
        status: "disabled",
      });
      mockPlaidSyncLogModel.create.mockResolvedValue({ id: "log_1" });

      const refusal = await service
        .syncItemTransactions(
          systemIdentity(userId),
          itemId,
          "manual",
          "owner/ledger",
        )
        .catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(BadUserInputError);
      expect(refusal).not.toBeInstanceOf(BankLoginRequiredError);
      expect((refusal as Error).message).toBe(
        'Cannot sync transactions for Plaid Item with status "disabled". Item must be in "active" status.',
      );
    });

    it("tells the caller to reconnect a bank that needs its user to sign in again", async () => {
      mockPlaidItemModel.getById.mockResolvedValue({
        ...mockItem,
        status: "requires_reauth",
      });
      mockPlaidSyncLogModel.create.mockResolvedValue({ id: "log_1" });

      await expect(
        service.syncItemTransactions(
          systemIdentity(userId),
          itemId,
          "manual",
          "owner/ledger",
        ),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        metadata: { reasonCode: "BANK_LOGIN_REQUIRED" },
      });
      expect(mockPlaidSyncLogModel.create).toHaveBeenCalledTimes(1);
    });

    it("should scope via assertLedgerAccess when ledgerId is provided and the item matches", async () => {
      mockPlaidItemModel.getById.mockResolvedValue({
        ...mockItem,
        userId,
        ledgerRepoId: 42,
      });
      mockPlaidAccountModel.getEnabledByItemId.mockResolvedValue([]);
      mockPlaidClient.transactionsSync.mockResolvedValue({
        added: [],
        modified: [],
        removed: [],
        nextCursor: "cursor_v2",
        hasMore: false,
      });
      mockPlaidItemModel.update.mockResolvedValue(undefined);

      const result = await service.syncItemTransactions(
        systemIdentity(userId),
        itemId,
        "manual",
        "owner/ledger",
      );

      expect(mockAssertLedgerAccess).toHaveBeenCalledWith(
        "owner/ledger",
        userId,
        expect.any(Object),
      );
      expect(result.success).toBe(true);
    });

    it("should reject when ledgerId is provided but the item belongs to a different ledger", async () => {
      mockPlaidItemModel.getById.mockResolvedValue({
        ...mockItem,
        userId: "other-user",
        ledgerRepoId: 99,
      });

      await expect(
        service.syncItemTransactions(
          systemIdentity(userId),
          itemId,
          "manual",
          "owner/ledger",
        ),
      ).rejects.toThrow("Unauthorized access to Plaid Item");
    });

    it("should reject when ledgerId is provided but permission is read-only", async () => {
      mockPlaidItemModel.getById.mockResolvedValue({
        ...mockItem,
        ledgerRepoId: 42,
      });
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "read",
        ledgerOwnerId: userId,
        ledgerRepoId: 42,
      });

      await expect(
        service.syncItemTransactions(
          systemIdentity(userId),
          itemId,
          "manual",
          "owner/ledger",
        ),
      ).rejects.toThrow(ForbiddenError);
    });
  });

  describe("getUnsyncedTransactionsForCategorization", () => {
    const userId = "user_test";
    const accountId = "pacc_1";

    const mockAccount = {
      id: accountId,
      plaidItemId: "pitm_test123",
      accountId: "account-ext-1",
    };
    const mockItem = { id: "pitm_test123", userId };

    it("should return mapped transactions", async () => {
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);

      const mockTransactions = [
        {
          id: "ptxn_1",
          transactionId: "tx_1",
          name: "Coffee Shop",
          amount: "12.50",
          date: new Date("2024-01-15"),
        },
      ];
      mockPlaidTransactionModel.getUnsyncedByAccountId.mockResolvedValue(
        mockTransactions,
      );

      const result = await service.getUnsyncedTransactionsForCategorization(
        systemIdentity(userId),
        accountId,
      );

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        rowIndex: 0,
        description: "Coffee Shop",
      });
    });

    it("should return empty array when no unsynced transactions", async () => {
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockPlaidTransactionModel.getUnsyncedByAccountId.mockResolvedValue([]);

      const result = await service.getUnsyncedTransactionsForCategorization(
        systemIdentity(userId),
        accountId,
      );

      expect(result).toEqual([]);
    });

    it("should throw when account is not found", async () => {
      mockPlaidAccountModel.getById.mockResolvedValue(null);

      await expect(
        service.getUnsyncedTransactionsForCategorization(
          systemIdentity(userId),
          accountId,
        ),
      ).rejects.toThrow("PlaidAccount not found");
    });

    it("should throw when user is unauthorized", async () => {
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue({
        ...mockItem,
        userId: "other-user",
      });

      await expect(
        service.getUnsyncedTransactionsForCategorization(
          systemIdentity(userId),
          accountId,
        ),
      ).rejects.toThrow("Unauthorized access to PlaidAccount");
    });
  });

  describe("submitTransactionsToLedger", () => {
    const userId = "user_test";
    const ledgerOwner = "testuser";
    const ledgerName = "personal";

    const mockAccount = {
      id: "pacc_1",
      plaidItemId: "pitm_1",
      accountId: "account-ext-1",
      ledgerAccount: "Assets:Checking",
    };
    const mockItem = { id: "pitm_1", userId, ledgerRepoId: 42 };

    const txInputs = [
      { transactionId: "tx_1", targetAccount: "Expenses:Food" },
    ];

    const mockTransactions = [
      {
        id: "ptxn_1",
        transactionId: "tx_1",
        plaidAccountId: "pacc_1",
        syncedToLedger: false,
        date: new Date("2024-01-15"),
        amount: "12.50",
        name: "Coffee Shop",
      },
    ];

    beforeEach(() => {
      mockFavaApiClient.reports.getLedgerBcioOptions.mockResolvedValue({
        data: { success: true, data: {} },
      });
      mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
        data: { success: true, data: { content: "" } },
      });
    });

    it("should submit transactions to ledger successfully", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
        data: { success: true },
      });
      mockPlaidTransactionModel.markAsSynced.mockResolvedValue(undefined);

      const result = await service.submitTransactionsToLedger(
        systemIdentity(userId),
        ledgerOwner,
        ledgerName,
        txInputs,
      );

      expect(result.success).toBe(true);
      expect(result.addedCount).toBe(1);
      expect(mockPlaidTransactionModel.markAsSynced).toHaveBeenCalledWith(
        mockDb,
        ["ptxn_1"],
        expect.any(String),
      );
    });

    // w1/202: the bank import takes no allowInvalid, so the ledger's
    // new-error refusal must not tell the caller to pass one.
    it("refuses a write the ledger rejects without offering allowInvalid", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.entries.addBulkEntries.mockRejectedValueOnce(
        new FavaApiError("new errors", 400, {
          code: "NEW_LEDGER_ERRORS",
          message: "adding these entries would introduce 1 new error",
          details: { detail: "Account Expenses:Nope is not open", count: 1 },
        } as never),
      );

      const refusal = await service
        .submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          txInputs,
        )
        .catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(NewLedgerErrorsError);
      expect(
        String((refusal as NewLedgerErrorsError).metadata?.hint),
      ).not.toMatch(/allowInvalid/);
      expect(mockPlaidTransactionModel.markAsSynced).not.toHaveBeenCalled();
    });

    // w5/941: the staging flag is not the only record of an import.
    describe("a transaction the ledger already holds by import-id", () => {
      beforeEach(() => {
        mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
          mockTransactions,
        );
        mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
        mockPlaidItemModel.getById.mockResolvedValue(mockItem);
        mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
          data: { success: true },
        });
      });

      it("is refused without writing, naming its import-id", async () => {
        mockFavaApiClient.shell.queryShellPost.mockResolvedValue({
          data: { data: { result: { rows: [["plaid:tx_1"]] } } },
        });

        await expect(
          service.submitTransactionsToLedger(
            systemIdentity(userId),
            ledgerOwner,
            ledgerName,
            txInputs,
          ),
        ).rejects.toThrow(
          "Transaction tx_1 is already in the ledger (import-id plaid:tx_1)",
        );

        expect(mockFavaApiClient.shell.queryShellPost).toHaveBeenCalledWith(
          ledgerOwner,
          ledgerName,
          { query: importedTransactionsQuery(["tx_1"]) },
        );
        expect(mockFavaApiClient.entries.addBulkEntries).not.toHaveBeenCalled();
      });

      it("is refused by a dry run too", async () => {
        mockFavaApiClient.shell.queryShellPost.mockResolvedValue({
          data: { data: { result: { rows: [["plaid:tx_1"]] } } },
        });

        await expect(
          service.submitTransactionsToLedger(
            systemIdentity(userId),
            ledgerOwner,
            ledgerName,
            txInputs,
            undefined,
            true,
          ),
        ).rejects.toThrow("already in the ledger");
      });

      it("lets a batch the ledger does not hold through", async () => {
        mockFavaApiClient.shell.queryShellPost.mockResolvedValue({
          data: { data: { result: { rows: [] } } },
        });

        const result = await service.submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          txInputs,
        );

        expect(result.addedCount).toBe(1);
        expect(mockFavaApiClient.entries.addBulkEntries).toHaveBeenCalled();
      });

      it("asks when the lookup fails, and does not block the import", async () => {
        mockFavaApiClient.shell.queryShellPost.mockRejectedValue(
          new Error("ledger unavailable"),
        );
        const submit = (inputs: typeof txInputs) =>
          service.submitTransactionsToLedger(
            systemIdentity(userId),
            ledgerOwner,
            ledgerName,
            inputs,
          );

        await expect(submit(txInputs)).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: {
            possibleDuplicates: [
              { transactionId: "tx_1", reason: "NOT_CHECKED" },
            ],
          },
        });
        expect(mockFavaApiClient.entries.addBulkEntries).not.toHaveBeenCalled();

        const result = await submit(
          txInputs.map((input) => ({ ...input, allowDuplicate: true })),
        );
        expect(result.addedCount).toBe(1);
      });
    });

    // w5/942: the write's own result says which entries it made.
    it("reports the hashes the ledger gave the entries, and the default file", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
        data: {
          success: true,
          data: { entry_hashes: ["abc123"], included_files: [] },
        },
      });

      const result = await service.submitTransactionsToLedger(
        systemIdentity(userId),
        ledgerOwner,
        ledgerName,
        txInputs,
      );

      expect(result.entryHashes).toEqual(["abc123"]);
      expect(result.files).toEqual(["main.bean"]);
      expect(result.targetFile).toBe("main.bean");
    });

    it("reports the file it was asked to write", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
        data: {
          success: true,
          data: { entry_hashes: ["h"], included_files: [] },
        },
      });

      const result = await service.submitTransactionsToLedger(
        systemIdentity(userId),
        ledgerOwner,
        ledgerName,
        txInputs,
        "bank/2024.bean",
      );

      expect(result.files).toEqual(["bank/2024.bean"]);
      expect(result.targetFile).toBe("bank/2024.bean");
    });

    it("should throw when no transactions provided", async () => {
      await expect(
        service.submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          [],
        ),
      ).rejects.toThrow("No transactions provided");
    });

    it("should throw when some transactions not found", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue([]);

      await expect(
        service.submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          txInputs,
        ),
      ).rejects.toThrow("Some transactions not found in database");
    });

    // w5/m5/t004: an agent passed the staged row's `id` for its
    // `transactionId` and got a refusal with nothing to go on.
    it("names the id the lookup wants when a transaction is not found", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue([]);

      await expect(
        service.submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          txInputs,
        ),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        metadata: {
          field: "transactionIds",
          hint: expect.stringContaining("not its row `id`"),
        },
      });
    });

    it("should throw when transaction already synced", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue([
        { ...mockTransactions[0], syncedToLedger: true },
      ]);
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);

      await expect(
        service.submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          txInputs,
        ),
      ).rejects.toThrow("already synced to ledger");
    });

    it("tells a retrying caller that the first import landed", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue([
        { ...mockTransactions[0], syncedToLedger: true },
      ]);
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);

      const failure = await service
        .submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          txInputs,
        )
        .catch((error: unknown) => error);

      expect(failure).toMatchObject({
        category: "BAD_USER_INPUT",
        metadata: { hint: ALREADY_IMPORTED_HINT },
      });
    });

    it("should throw when ledger account not mapped", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue({
        ...mockAccount,
        ledgerAccount: null,
      });
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);

      await expect(
        service.submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          txInputs,
        ),
      ).rejects.toThrow("not mapped to ledger account");
    });

    it("should use the explicit sourceAccount override instead of the account's mapping", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
        data: { success: true },
      });
      mockPlaidTransactionModel.markAsSynced.mockResolvedValue(undefined);

      await service.submitTransactionsToLedger(
        systemIdentity(userId),
        ledgerOwner,
        ledgerName,
        [
          {
            transactionId: "tx_1",
            targetAccount: "Expenses:Food",
            sourceAccount: "Assets:Wise:USD",
          },
        ],
      );

      expect(buildBeancountTransaction).toHaveBeenCalledWith(
        mockTransactions[0],
        "Assets:Wise:USD",
        "Expenses:Food",
        "USD",
      );
    });

    it("should use the account's stored currency when building the transaction", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue({
        ...mockAccount,
        currency: "EUR",
      });
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
        data: { success: true },
      });
      mockPlaidTransactionModel.markAsSynced.mockResolvedValue(undefined);

      await service.submitTransactionsToLedger(
        systemIdentity(userId),
        ledgerOwner,
        ledgerName,
        txInputs,
      );

      expect(buildBeancountTransaction).toHaveBeenCalledWith(
        mockTransactions[0],
        "Assets:Checking",
        "Expenses:Food",
        "EUR",
      );
    });

    it("should fall back to USD when the account has no currency set", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
        data: { success: true },
      });
      mockPlaidTransactionModel.markAsSynced.mockResolvedValue(undefined);

      await service.submitTransactionsToLedger(
        systemIdentity(userId),
        ledgerOwner,
        ledgerName,
        txInputs,
      );

      expect(buildBeancountTransaction).toHaveBeenCalledWith(
        mockTransactions[0],
        "Assets:Checking",
        "Expenses:Food",
        "USD",
      );
    });

    it("should forward an existing target filename to the ledger", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
        data: { success: true, data: { path: "books/2026.bean" } },
      });
      mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
        data: { success: true },
      });
      mockPlaidTransactionModel.markAsSynced.mockResolvedValue(undefined);

      await service.submitTransactionsToLedger(
        systemIdentity(userId),
        ledgerOwner,
        ledgerName,
        txInputs,
        "books/2026.bean",
      );

      expect(mockFavaApiClient.ledgers.getLedgerFile).toHaveBeenCalledWith(
        ledgerOwner,
        ledgerName,
        { path: "books/2026.bean" },
      );
      expect(mockFavaApiClient.entries.addBulkEntries).toHaveBeenCalledWith(
        ledgerOwner,
        ledgerName,
        { entries: [expect.objectContaining({ filename: "books/2026.bean" })] },
      );
    });

    it("sends each entry to main.bean when no file is given and no option routes it", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
        data: { success: true },
      });
      mockPlaidTransactionModel.markAsSynced.mockResolvedValue(undefined);

      await service.submitTransactionsToLedger(
        systemIdentity(userId),
        ledgerOwner,
        ledgerName,
        txInputs,
      );

      expect(mockFavaApiClient.entries.addBulkEntries.mock.calls).toEqual([
        [
          ledgerOwner,
          ledgerName,
          { entries: [expect.objectContaining({ filename: "main.bean" })] },
        ],
      ]);
    });

    it("should reject a target filename that does not exist without writing anything", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
        data: { success: true, data: null },
      });

      await expect(
        service.submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          txInputs,
          "does-not-exist.bean",
        ),
      ).rejects.toThrow(BadUserInputError);

      expect(mockFavaApiClient.entries.addBulkEntries).not.toHaveBeenCalled();
      expect(mockPlaidTransactionModel.markAsSynced).not.toHaveBeenCalled();
    });

    it("should succeed with a sourceAccount override even when the account itself is unmapped", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue({
        ...mockAccount,
        ledgerAccount: null,
      });
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
        data: { success: true },
      });
      mockPlaidTransactionModel.markAsSynced.mockResolvedValue(undefined);

      const result = await service.submitTransactionsToLedger(
        systemIdentity(userId),
        ledgerOwner,
        ledgerName,
        [
          {
            transactionId: "tx_1",
            targetAccount: "Expenses:Food",
            sourceAccount: "Assets:Wise:USD",
          },
        ],
      );

      expect(result.success).toBe(true);
    });

    it.each([true, false])(
      "refuses a stored mapping that is no account name (dryRun %s)",
      async (dryRun) => {
        mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
          mockTransactions,
        );
        mockPlaidAccountModel.getById.mockResolvedValue({
          ...mockAccount,
          ledgerAccount: "資産:日本",
        });
        mockPlaidItemModel.getById.mockResolvedValue(mockItem);

        await expect(
          service.submitTransactionsToLedger(
            systemIdentity(userId),
            ledgerOwner,
            ledgerName,
            txInputs,
            undefined,
            dryRun,
          ),
        ).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "ledgerAccount" },
        });
        expect(mockFavaApiClient.entries.addBulkEntries).not.toHaveBeenCalled();
      },
    );

    it("should call assertLedgerAccess with the constructed ledgerId", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
        data: { success: true },
      });
      mockPlaidTransactionModel.markAsSynced.mockResolvedValue(undefined);

      await service.submitTransactionsToLedger(
        systemIdentity(userId),
        ledgerOwner,
        ledgerName,
        txInputs,
      );

      expect(mockAssertLedgerAccess).toHaveBeenCalledWith(
        "testuser/personal",
        userId,
        expect.any(Object),
      );
    });

    it("should throw ForbiddenError when the caller only has read access", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "read",
        ledgerOwnerId: userId,
        ledgerRepoId: 42,
      });

      await expect(
        service.submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          txInputs,
        ),
      ).rejects.toThrow(ForbiddenError);
      expect(
        mockPlaidTransactionModel.getByTransactionIds,
      ).not.toHaveBeenCalled();
    });

    // w31-routine/052: validate targetAccount, optional sourceAccount, and optional
    // filename upfront before authorization, Fava lookup, or Postgres reads.
    describe("upfront submission input validation (w31-routine/052)", () => {
      it.each([
        "",
        "   ",
        "not-an-account",
        "Expenses:Bad Account",
        "expenses:food",
        "Expenses",
        // No option can name this root, so no ledger opens it (w31-routine/252).
        "支出:食物",
      ])(
        "refuses invalid targetAccount %j before auth, Fava, or Postgres",
        async (targetAccount) => {
          await expect(
            service.submitTransactionsToLedger(
              systemIdentity(userId),
              ledgerOwner,
              ledgerName,
              [{ transactionId: "tx_1", targetAccount }],
            ),
          ).rejects.toMatchObject({
            category: "BAD_USER_INPUT",
            message: expect.stringContaining("targetAccount"),
            metadata: {
              field: "targetAccount",
              hint: expect.stringContaining("Expenses:Food:Groceries"),
            },
          });

          expect(mockAuthorization.authorizeOrThrow).not.toHaveBeenCalled();
          expect(mockGetLedger).not.toHaveBeenCalled();
          expect(
            mockPlaidTransactionModel.getByTransactionIds,
          ).not.toHaveBeenCalled();
          expect(
            mockFavaClientFactory.getPublicApiClient,
          ).not.toHaveBeenCalled();
        },
      );

      it.each([
        "",
        "   ",
        "bad account",
        "assets:checking",
        "Assets",
        "资产:银行",
      ])(
        "refuses invalid sourceAccount %j before auth, Fava, or Postgres",
        async (sourceAccount) => {
          await expect(
            service.submitTransactionsToLedger(
              systemIdentity(userId),
              ledgerOwner,
              ledgerName,
              [
                {
                  transactionId: "tx_1",
                  targetAccount: "Expenses:Food:Groceries",
                  sourceAccount,
                },
              ],
            ),
          ).rejects.toMatchObject({
            category: "BAD_USER_INPUT",
            message: expect.stringContaining("sourceAccount"),
            metadata: {
              field: "sourceAccount",
              hint: expect.stringContaining("Assets:Bank:Checking"),
            },
          });

          expect(mockAuthorization.authorizeOrThrow).not.toHaveBeenCalled();
          expect(mockGetLedger).not.toHaveBeenCalled();
          expect(
            mockPlaidTransactionModel.getByTransactionIds,
          ).not.toHaveBeenCalled();
          expect(
            mockFavaClientFactory.getPublicApiClient,
          ).not.toHaveBeenCalled();
        },
      );

      it.each([
        ["", "File path must not be empty"],
        ["   ", "File path must not be empty"],
        ["../etc/passwd", '"../etc/passwd" has a "." or ".." part'],
        [".git/config", "inside .git"],
        ["/etc/passwd", '"/etc/passwd" starts with "/"'],
        ["dir\\file.bean", 'uses "\\": separate folders with "/"'],
        ["a\0b.bean", "contains a NUL (U+0000) character"],
      ])(
        "refuses invalid filename %j before auth, Fava, or Postgres",
        async (filename, expectedMessage) => {
          await expect(
            service.submitTransactionsToLedger(
              systemIdentity(userId),
              ledgerOwner,
              ledgerName,
              txInputs,
              filename,
            ),
          ).rejects.toMatchObject({
            category: "BAD_USER_INPUT",
            message: expect.stringContaining(expectedMessage),
            metadata: {
              field: "filename",
              hint: expect.stringContaining("filename"),
            },
          });

          expect(mockAuthorization.authorizeOrThrow).not.toHaveBeenCalled();
          expect(mockGetLedger).not.toHaveBeenCalled();
          expect(
            mockPlaidTransactionModel.getByTransactionIds,
          ).not.toHaveBeenCalled();
          expect(
            mockFavaClientFactory.getPublicApiClient,
          ).not.toHaveBeenCalled();
        },
      );

      it.each([
        ["Expenses:Food:日本", "Assets:Bank:日本"],
        // A ledger can have these open, though no form opens one: the ledger
        // service refuses the entry when it does not (w23-routine/581).
        ["Expenses:食物", "Assets:银行"],
        ["Expenses:Food:१२", "Assets:Bank:۱۲۳۴"],
      ])("accepts %s from %s", async (targetAccount, sourceAccount) => {
        mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
          mockTransactions,
        );
        mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
        mockPlaidItemModel.getById.mockResolvedValue(mockItem);
        mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
          data: { success: true },
        });
        mockPlaidTransactionModel.markAsSynced.mockResolvedValue(undefined);

        const result = await service.submitTransactionsToLedger(
          systemIdentity(userId),
          ledgerOwner,
          ledgerName,
          [{ transactionId: "tx_1", targetAccount, sourceAccount }],
        );

        expect(result.success).toBe(true);
        expect(buildBeancountTransaction).toHaveBeenCalledWith(
          mockTransactions[0],
          sourceAccount,
          targetAccount,
          "USD",
        );
      });
    });

    describe("a staged transaction that is not the caller's on this ledger", () => {
      const submit = () =>
        service
          .submitTransactionsToLedger(
            systemIdentity(userId),
            ledgerOwner,
            ledgerName,
            txInputs,
          )
          .catch((error: unknown) => error);

      async function missingIdRefusal() {
        mockPlaidTransactionModel.getByTransactionIds.mockResolvedValueOnce([]);
        return submit();
      }

      beforeEach(() => {
        mockAssertLedgerAccess.mockResolvedValue({
          permission: "write",
          ledgerOwnerId: userId,
          ledgerRepoId: 42,
        });
        mockFavaApiClient.entries.addBulkEntries.mockResolvedValue({
          data: { success: true },
        });
      });

      it.each([
        [
          "another user's on another ledger",
          { userId: "other-user", ledgerRepoId: 99 },
        ],
        [
          "another user's on this ledger",
          { userId: "other-user", ledgerRepoId: 42 },
        ],
        ["the caller's on another ledger", { userId, ledgerRepoId: 99 }],
      ])("is refused as an id with no transaction: %s", async (_, owner) => {
        const missing = await missingIdRefusal();
        expect(missing).toBeInstanceOf(BadUserInputError);
        mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
          mockTransactions,
        );
        mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
        mockPlaidItemModel.getById.mockResolvedValue({
          ...mockItem,
          ...owner,
        });

        const refusal = await submit();

        expect(refusal).toBeInstanceOf(BadUserInputError);
        expect(refusal).toMatchObject({
          category: (missing as BadUserInputError).category,
          message: (missing as BadUserInputError).message,
          metadata: (missing as BadUserInputError).metadata,
        });
        expect(mockFavaApiClient.entries.addBulkEntries).not.toHaveBeenCalled();
        expect(mockPlaidTransactionModel.markAsSynced).not.toHaveBeenCalled();
      });

      it("is refused as missing when its account is gone", async () => {
        const missing = await missingIdRefusal();
        mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
          mockTransactions,
        );
        mockPlaidAccountModel.getById.mockResolvedValue(null);

        expect(await submit()).toMatchObject({
          category: (missing as BadUserInputError).category,
          metadata: (missing as BadUserInputError).metadata,
        });
      });
    });
  });

  describe("deleteTransactions", () => {
    const userId = "user_test";
    const ledgerId = "testuser/personal";

    const mockAccount = {
      id: "pacc_1",
      plaidItemId: "pitm_1",
      accountId: "account-ext-1",
      ledgerAccount: "Assets:Checking",
    };
    const mockItem = { id: "pitm_1", userId, ledgerRepoId: 42 };

    const transactionIds = ["tx_1"];

    const mockTransactions = [
      {
        id: "ptxn_1",
        transactionId: "tx_1",
        plaidAccountId: "pacc_1",
        syncedToLedger: false,
        date: new Date("2024-01-15"),
        amount: "12.50",
        name: "Coffee Shop",
      },
    ];

    it("should delete transactions successfully", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockPlaidTransactionModel.deleteMany.mockResolvedValue(undefined);

      const result = await service.deleteTransactions(
        systemIdentity(userId),
        ledgerId,
        transactionIds,
      );

      expect(result).toEqual({
        success: true,
        deletedCount: 1,
        message: "Deleted 1 transactions",
      });
      expect(mockPlaidTransactionModel.deleteMany).toHaveBeenCalledWith(
        mockDb,
        ["ptxn_1"],
      );
    });

    it("should throw when no transaction ids provided", async () => {
      await expect(
        service.deleteTransactions(systemIdentity(userId), ledgerId, []),
      ).rejects.toThrow("No transactions provided");
    });

    it("should throw when some transactions not found", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue([]);

      await expect(
        service.deleteTransactions(
          systemIdentity(userId),
          ledgerId,
          transactionIds,
        ),
      ).rejects.toThrow("Some transactions not found in database");
    });

    it("should throw when transaction already synced to ledger", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue([
        { ...mockTransactions[0], syncedToLedger: true },
      ]);
      mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);

      await expect(
        service.deleteTransactions(
          systemIdentity(userId),
          ledgerId,
          transactionIds,
        ),
      ).rejects.toThrow("already synced to ledger and cannot be deleted");
    });

    it.each([
      ["of another ledger", { ledgerRepoId: 99 }],
      ["of another user", { userId: "other-user" }],
    ])(
      "refuses a transaction %s as an id with no transaction, deleting nothing",
      async (_, owner) => {
        mockPlaidTransactionModel.getByTransactionIds.mockResolvedValueOnce([]);
        const missing = await service
          .deleteTransactions(systemIdentity(userId), ledgerId, transactionIds)
          .catch((error: unknown) => error);
        mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
          mockTransactions,
        );
        mockPlaidAccountModel.getById.mockResolvedValue(mockAccount);
        mockPlaidItemModel.getById.mockResolvedValue({ ...mockItem, ...owner });

        const refusal = await service
          .deleteTransactions(systemIdentity(userId), ledgerId, transactionIds)
          .catch((error: unknown) => error);

        expect(refusal).toBeInstanceOf(BadUserInputError);
        expect(refusal).toMatchObject({
          category: (missing as BadUserInputError).category,
          message: (missing as BadUserInputError).message,
          metadata: (missing as BadUserInputError).metadata,
        });
        expect(mockPlaidTransactionModel.deleteMany).not.toHaveBeenCalled();
      },
    );

    it("should throw ForbiddenError when the caller only has read access", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue(
        mockTransactions,
      );
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "read",
        ledgerOwnerId: userId,
        ledgerRepoId: 42,
      });

      await expect(
        service.deleteTransactions(
          systemIdentity(userId),
          ledgerId,
          transactionIds,
        ),
      ).rejects.toThrow(ForbiddenError);
    });
  });

  /**
   * w1/m10/t027 — `dry_run` promises no state change *anywhere* on the path,
   * including the pre-sync account refresh, and a preview must refuse exactly
   * what the real call would refuse.
   */
  describe("sync and submit previews", () => {
    const userId = "user_test";
    const itemId = "pitm_test123";
    const mockItem = {
      id: itemId,
      userId,
      itemId: "plaid-item-ext-id",
      accessToken: "salt:iv:tag:ciphertext",
      status: "active",
      transactionsCursor: null,
      institutionId: "ins_123",
      institutionName: "Test Bank",
      errorCode: null,
      errorMessage: null,
      ledgerRepoId: 42,
    };
    const enabledAccount = {
      id: "pacc_1",
      accountId: "account-ext-1",
      plaidItemId: itemId,
      ledgerAccount: "Assets:Checking",
      enabled: true,
    };

    it("sync preview writes nothing, even when the bank shares a new account", async () => {
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([enabledAccount]);
      mockPlaidAccountModel.getEnabledByItemId.mockResolvedValue([
        enabledAccount,
      ]);
      mockPlaidClient.getAccounts.mockResolvedValue([
        { accountId: "account-ext-1", name: "Checking", type: "depository" },
        {
          accountId: "account-ext-new",
          name: "New Savings",
          type: "depository",
        },
      ]);
      // The modified and removed rows are stored on the enabled account:
      // the real sync counts only a row it can update/delete there, so a
      // bare page entry with nothing stored behind it would count as 0.
      const storedRows: Record<string, { id: string; plaidAccountId: string }> =
        {
          tx_mod_existing: { id: "ptxn_mod", plaidAccountId: "pacc_1" },
          tx_gone: { id: "ptxn_gone", plaidAccountId: "pacc_1" },
        };
      mockPlaidTransactionModel.getByTransactionId.mockImplementation(
        async (_db: unknown, transactionId: string) =>
          storedRows[transactionId] ?? null,
      );
      mockPlaidClient.transactionsSync.mockResolvedValue({
        added: [
          { accountId: "account-ext-1", transactionId: "tx_add_1" },
          { accountId: "account-ext-new", transactionId: "tx_add_2" },
          { accountId: "account-ext-disabled", transactionId: "tx_add_3" },
        ],
        modified: [
          { accountId: "account-ext-1", transactionId: "tx_mod_existing" },
        ],
        removed: [{ transactionId: "tx_gone" }],
        hasMore: false,
        nextCursor: "cursor-next",
      });

      const result = await service.syncItemTransactions(
        systemIdentity(userId),
        itemId,
        "manual",
        "owner/ledger",
        true,
      );

      // The would-be-created account counts toward the preview, because the
      // real sync creates it enabled before filtering.
      expect(result).toMatchObject({
        dryRun: true,
        wouldAdd: 2,
        wouldModify: 1,
        wouldRemove: 1,
      });
      expect(mockPlaidAccountModel.create).not.toHaveBeenCalled();
      expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
      expect(mockPlaidTransactionModel.create).not.toHaveBeenCalled();
      expect(mockPlaidItemModel.update).not.toHaveBeenCalled();
      expect(mockPlaidSyncLogModel.create).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it("sync preview counts only what the real sync would change on the page", async () => {
      // The preview promises "what a real sync would do" (PlaidSyncResult):
      // the write skips an added transaction it already holds, a modified
      // one it cannot find on that account, and a removed one that is not
      // stored on an enabled account. Counting the bank's page raw would
      // report changes the sync then never makes. A row that the page both
      // adds and removes is never written, so it counts as neither.
      mockPlaidItemModel.getById.mockResolvedValue(mockItem);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([enabledAccount]);
      mockPlaidAccountModel.getEnabledByItemId.mockResolvedValue([
        enabledAccount,
      ]);
      mockPlaidClient.getAccounts.mockResolvedValue([
        { accountId: "account-ext-1", name: "Checking", type: "depository" },
        {
          accountId: "account-ext-new",
          name: "New Savings",
          type: "depository",
        },
      ]);
      const stored: Record<string, { id: string; plaidAccountId: string }> = {
        tx_add_dup: { id: "ptxn_dup", plaidAccountId: "pacc_1" },
        tx_mod_ok: { id: "ptxn_mod", plaidAccountId: "pacc_1" },
        tx_mod_other: { id: "ptxn_other", plaidAccountId: "pacc_other" },
        tx_gone_enabled: { id: "ptxn_gone", plaidAccountId: "pacc_1" },
        tx_gone_disabled: { id: "ptxn_gone2", plaidAccountId: "pacc_off" },
      };
      mockPlaidTransactionModel.getByTransactionId.mockImplementation(
        async (_db: unknown, transactionId: string) =>
          stored[transactionId] ?? null,
      );
      mockPlaidClient.transactionsSync.mockResolvedValue({
        added: [
          { accountId: "account-ext-1", transactionId: "tx_add_new" },
          { accountId: "account-ext-1", transactionId: "tx_add_dup" },
          { accountId: "account-ext-new", transactionId: "tx_add_new_acct" },
          { accountId: "account-ext-disabled", transactionId: "tx_add_off" },
          { accountId: "account-ext-1", transactionId: "tx_add_and_gone" },
        ],
        modified: [
          { accountId: "account-ext-1", transactionId: "tx_mod_ok" },
          { accountId: "account-ext-1", transactionId: "tx_mod_missing" },
          { accountId: "account-ext-1", transactionId: "tx_mod_other" },
          { accountId: "account-ext-new", transactionId: "tx_add_new_acct" },
          { accountId: "account-ext-new", transactionId: "tx_mod_new_missing" },
          { accountId: "account-ext-1", transactionId: "tx_add_and_gone" },
        ],
        removed: [
          { transactionId: "tx_gone_enabled" },
          { transactionId: "tx_gone_disabled" },
          { transactionId: "tx_gone_missing" },
          { transactionId: "tx_add_and_gone" },
        ],
        hasMore: false,
        nextCursor: "cursor-next",
      });

      const result = await service.syncItemTransactions(
        systemIdentity(userId),
        itemId,
        "manual",
        "owner/ledger",
        true,
      );

      expect(result).toMatchObject({
        dryRun: true,
        wouldAdd: 2,
        wouldModify: 2,
        wouldRemove: 1,
      });
      expect(mockPlaidTransactionModel.create).not.toHaveBeenCalled();
      expect(mockPlaidTransactionModel.update).not.toHaveBeenCalled();
      expect(mockPlaidTransactionModel.delete).not.toHaveBeenCalled();
    });

    it("submit preview refuses a missing target file without writing", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue([
        {
          id: "ptxn_1",
          transactionId: "tx_1",
          plaidAccountId: "pacc_1",
          syncedToLedger: false,
          date: new Date("2024-01-15"),
          amount: "12.50",
          name: "Coffee Shop",
        },
      ]);
      mockPlaidAccountModel.getById.mockResolvedValue(enabledAccount);
      mockPlaidItemModel.getById.mockResolvedValue({
        id: "pacc_1",
        userId,
        ledgerRepoId: 42,
      });
      mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        service.submitTransactionsToLedger(
          systemIdentity(userId),
          "testuser",
          "personal",
          [{ transactionId: "tx_1", targetAccount: "Expenses:Food" }],
          "missing.bean",
          true,
        ),
      ).rejects.toThrow('Target file "missing.bean" not found in ledger');

      expect(mockFavaApiClient.entries.addBulkEntries).not.toHaveBeenCalled();
      expect(mockPlaidTransactionModel.markAsSynced).not.toHaveBeenCalled();
    });

    // w5/904: the commit is refused at the ledger service when the owner's
    // directive limit is crossed, so the preview has to refuse it too.
    it("submit preview is refused when the write would cross the directive limit", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue([
        {
          id: "ptxn_1",
          transactionId: "tx_1",
          plaidAccountId: "pacc_1",
          syncedToLedger: false,
          date: new Date("2024-01-15"),
          amount: "12.50",
          name: "Coffee Shop",
        },
      ]);
      mockPlaidAccountModel.getById.mockResolvedValue(enabledAccount);
      mockPlaidItemModel.getById.mockResolvedValue({
        id: "pacc_1",
        userId,
        ledgerRepoId: 42,
      });
      const assertRoom = jest
        .fn()
        .mockRejectedValue(
          new ResourceLimitReachedError("Directive", 1000, 1001, "over"),
        );
      const limited = new PlaidSyncService(
        mockPlaidClient as any,
        mockFavaClientFactory as any,
        mockModels,
        mockDb,
        mockAuthorization as any,
        { assertRoom },
      );

      await expect(
        limited.submitTransactionsToLedger(
          systemIdentity(userId),
          "testuser",
          "personal",
          [{ transactionId: "tx_1", targetAccount: "Expenses:Food" }],
          undefined,
          true,
        ),
      ).rejects.toBeInstanceOf(ResourceLimitReachedError);

      expect(assertRoom).toHaveBeenCalledWith(
        expect.objectContaining({
          owner: "testuser",
          repo: "personal",
          adding: 1,
        }),
      );
      expect(mockFavaApiClient.entries.addBulkEntries).not.toHaveBeenCalled();
      expect(mockPlaidTransactionModel.markAsSynced).not.toHaveBeenCalled();
    });

    it("submit preview accepts an existing target file and still writes nothing", async () => {
      mockPlaidTransactionModel.getByTransactionIds.mockResolvedValue([
        {
          id: "ptxn_1",
          transactionId: "tx_1",
          plaidAccountId: "pacc_1",
          syncedToLedger: false,
          date: new Date("2024-01-15"),
          amount: "12.50",
          name: "Coffee Shop",
        },
      ]);
      mockPlaidAccountModel.getById.mockResolvedValue(enabledAccount);
      mockPlaidItemModel.getById.mockResolvedValue({
        id: "pacc_1",
        userId,
        ledgerRepoId: 42,
      });
      mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
        data: { success: true, data: { path: "books.bean" } },
      });

      const result = await service.submitTransactionsToLedger(
        systemIdentity(userId),
        "testuser",
        "personal",
        [{ transactionId: "tx_1", targetAccount: "Expenses:Food" }],
        "books.bean",
        true,
      );

      expect(result).toMatchObject({ dryRun: true, wouldAddCount: 1 });
      expect(mockFavaApiClient.ledgers.getLedgerFile).toHaveBeenCalledWith(
        "testuser",
        "personal",
        { path: "books.bean" },
      );
      expect(mockFavaApiClient.entries.addBulkEntries).not.toHaveBeenCalled();
      expect(mockPlaidTransactionModel.markAsSynced).not.toHaveBeenCalled();
    });
  });
});
