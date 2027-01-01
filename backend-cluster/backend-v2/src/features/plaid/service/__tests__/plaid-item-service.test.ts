import "reflect-metadata";
import { systemIdentity } from "@/server/api/identity";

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

jest.mock("../../utils/encryption", () => ({
  decryptToken: jest.fn().mockReturnValue("decrypted-access-token"),
  encryptToken: jest.fn().mockReturnValue("encrypted-access-token"),
}));

jest.mock("@/features/llm/utils/suggest-account-mapping", () => ({
  suggestAccountMapping: jest.fn(),
}));
jest.mock("@/features/llm/utils/categorize-transactions", () => ({
  categorizeTransactions: jest.fn(),
}));

import { PlaidItemService } from "../plaid-item-service";
import { config } from "@/config/config";
import { assertLedgerAccess } from "@/features/ledger/utils/ledger-access-check";
import {
  BadUserInputError,
  ForbiddenError,
  NotFoundError,
  ResourceLimitReachedError,
} from "@/shared/errors";
import { suggestAccountMapping as mockSuggestAccountMappingLLM } from "@/features/llm/utils/suggest-account-mapping";
import { categorizeTransactions } from "@/features/llm/utils/categorize-transactions";
import { estimateCategorizationTokens } from "@/features/llm/utils/categorize-transactions/estimate-tokens";
import { estimateAccountMappingTokens } from "@/features/llm/utils/suggest-account-mapping/estimate-tokens";
import {
  AUTHORIZATION_ACTIONS,
  bankConnectionResource,
  parseBankConnectionResource,
} from "@/server/api/authorization";
import { answering } from "@/features/llm/service/__tests__/helpers/answering";
import { ModelCallError } from "@/features/llm/utils/ai-error-summary";

const mockAssertLedgerAccess = assertLedgerAccess as jest.Mock;

const mockPlaidItemModel = {
  getById: jest.fn(),
  getByUserId: jest.fn(),
  getByLedgerRepoIdAndUserId: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  create: jest.fn(),
  updateForBinding: jest.fn(async (db, id, _binding, input) => {
    await mockPlaidItemModel.update(db, id, input);
    return true;
  }),
  deleteForBinding: jest.fn(async (db, id) => {
    await mockPlaidItemModel.delete(db, id);
    return true;
  }),
};
const mockPlaidAccountModel = {
  getById: jest.fn(),
  getByItemId: jest.fn(),
  getEnabledByLedgerRepoIdAndUserId: jest.fn(),
  update: jest.fn(),
  create: jest.fn(),
  delete: jest.fn(),
  updateForItem: jest.fn(async (db, id, _itemId, input) => {
    await mockPlaidAccountModel.update(db, id, input);
    return true;
  }),
  deleteForItem: jest.fn(async (db, id) => {
    await mockPlaidAccountModel.delete(db, id);
    return true;
  }),
};
const mockPlaidTransactionModel = {
  getUnsyncedByAccountId: jest.fn(),
  getUnsyncedByAccountIds: jest.fn(),
};
const mockPlaidSyncLogModel = {
  getLatestByItemIds: jest.fn(async () => new Map()),
};
const mockUserModel = {};

const mockModels = {
  plaidItem: mockPlaidItemModel,
  plaidAccount: mockPlaidAccountModel,
  plaidTransaction: mockPlaidTransactionModel,
  plaidSyncLog: mockPlaidSyncLogModel,
  user: mockUserModel,
} as any;

const mockPlaidClient = {
  createLinkToken: jest.fn(),
  createUpdateModeLinkToken: jest.fn(),
  getItem: jest.fn(),
  removeItem: jest.fn(),
  exchangePublicToken: jest.fn(),
  getInstitution: jest.fn(),
  getAccounts: jest.fn(),
} as any;
const mockGetLedger = jest.fn();
const mockGetLedgerByRepoId = jest.fn();
const mockFavaClientFactory = {
  getAdminClient: () => ({
    ledgers: { getLedger: mockGetLedger },
    admin: { getLedgerByRepoId: mockGetLedgerByRepoId },
  }),
} as any;
// Runs the callback against the same executor, so assertions can just look at
// the model mocks without caring whether a write went through `db` or `tx`.
const mockDb: any = {
  transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
    cb(mockDb),
  ),
};
let authorizedLedgerRepoId = 42;
const mockAuthorization = {
  authorize: jest.fn(),
  authorizeOrThrow: jest.fn(async ({ principal, resource }) => {
    const binding = parseBankConnectionResource(resource);
    if (!binding) {
      return { allowed: true, action: "test", resource };
    }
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
    return { allowed: true, action: "test", resource };
  }),
} as any;

// The caller's AI allowance: room to spare unless a test spends it.
const mockAiAllowance = {
  check: jest.fn(),
  reserve: jest.fn(),
  settle: jest.fn(async () => undefined),
};
function allowAiUse() {
  mockAiAllowance.check.mockResolvedValue({
    allowed: true,
    currentCount: 0,
    maxAllowed: 20_000,
    billingMonth: "2026-12",
  });
  mockAiAllowance.reserve.mockImplementation(
    async (_userId: string, tokens: number) => ({
      allowed: true,
      currentCount: tokens,
      maxAllowed: 20_000,
      billingMonth: "2026-12",
      reservedTokens: tokens,
    }),
  );
}

/** The allowance's refusal, as `check` or `reserve` reports a spent one. */
const SPENT = {
  allowed: false,
  currentCount: 20_000,
  maxAllowed: 20_000,
  billingMonth: "2026-12",
};
const RESERVATION = {
  allowed: true,
  currentCount: 900,
  maxAllowed: 20_000,
  billingMonth: "2026-12",
  reservedTokens: 900,
};

function expectAllowanceRefusal(error: unknown) {
  expect(error).toBeInstanceOf(ResourceLimitReachedError);
  expect(error).toMatchObject({
    category: "RESOURCE_LIMIT_REACHED",
    metadata: expect.objectContaining({
      resource: "AI CFO Token",
      limitOwner: "REQUESTER",
    }),
  });
}

function makeItem(overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    id: "pitm_1",
    userId: "user_owner",
    ledgerRepoId: 42,
    itemId: "ext-item-1",
    accessToken: "encrypted",
    institutionId: "ins_1",
    institutionName: "Test Bank",
    status: "active",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("PlaidItemService", () => {
  let service: PlaidItemService;

  beforeEach(() => {
    jest.clearAllMocks();
    allowAiUse();
    authorizedLedgerRepoId = 42;
    mockDb.transaction.mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) => cb(mockDb),
    );
    mockAssertLedgerAccess.mockResolvedValue({
      permission: "write",
      ledgerOwnerId: "user_owner",
      ledgerRepoId: 42,
    });
    mockGetLedger.mockImplementation(async () => ({
      data: {
        success: true,
        data: { id: authorizedLedgerRepoId, full_name: "owner/ledger" },
      },
    }));
    mockGetLedgerByRepoId.mockResolvedValue({
      data: { success: true, data: { id: 42, full_name: "owner/ledger" } },
    });
    service = new PlaidItemService(
      mockPlaidClient,
      mockFavaClientFactory,
      mockModels,
      mockDb,
      mockAuthorization,
      mockAiAllowance,
    );
  });

  describe("getItems", () => {
    it("scopes to the ledger via assertLedgerAccess", async () => {
      mockPlaidItemModel.getByLedgerRepoIdAndUserId.mockResolvedValue([
        makeItem(),
      ]);

      const result = await service.getItems(
        systemIdentity("user_owner"),
        "owner/ledger",
      );

      expect(mockAssertLedgerAccess).toHaveBeenCalledWith(
        "owner/ledger",
        "user_owner",
        expect.objectContaining({ db: mockDb, models: mockModels }),
      );
      expect(
        mockPlaidItemModel.getByLedgerRepoIdAndUserId,
      ).toHaveBeenCalledWith(mockDb, 42, "user_owner");
      expect(result).toHaveLength(1);
    });

    it("propagates the ForbiddenError thrown by assertLedgerAccess", async () => {
      mockAssertLedgerAccess.mockRejectedValue(new Error("Forbidden"));

      await expect(
        service.getItems(systemIdentity("user_other"), "owner/ledger"),
      ).rejects.toThrow("Forbidden");
    });

    // w31-routine/m1: the rows REST, MCP and GraphQL all return carry the newest sync,
    // read for the whole list in one query.
    it("carries each connection's newest sync, null when it never synced", async () => {
      const startedAt = new Date("2026-12-01T10:00:00Z");
      const completedAt = new Date("2026-12-01T10:00:09Z");
      mockPlaidItemModel.getByLedgerRepoIdAndUserId.mockResolvedValue([
        makeItem({ id: "pitm_done" }),
        makeItem({ id: "pitm_failed" }),
        makeItem({ id: "pitm_never" }),
      ]);
      mockPlaidSyncLogModel.getLatestByItemIds.mockResolvedValueOnce(
        new Map([
          [
            "pitm_done",
            { status: "success", startedAt, completedAt, transactionsAdded: 5 },
          ],
          // The sync service logs a failure with no completion time.
          [
            "pitm_failed",
            {
              status: "failed",
              startedAt,
              transactionsAdded: 0,
              errorMessage: "ITEM_LOGIN_REQUIRED",
            },
          ],
        ]),
      );

      const result = await service.getItems(
        systemIdentity("user_owner"),
        "owner/ledger",
      );

      expect(mockPlaidSyncLogModel.getLatestByItemIds).toHaveBeenCalledTimes(1);
      expect(mockPlaidSyncLogModel.getLatestByItemIds).toHaveBeenCalledWith(
        mockDb,
        ["pitm_done", "pitm_failed", "pitm_never"],
      );
      expect(result.map((row) => row.lastSync)).toEqual([
        {
          status: "success",
          timestamp: completedAt,
          transactionsAdded: 5,
          errorMessage: null,
        },
        {
          status: "failed",
          timestamp: startedAt,
          transactionsAdded: 0,
          errorMessage: "ITEM_LOGIN_REQUIRED",
        },
        null,
      ]);
    });

    it("reads no sync logs for a ledger with no connections", async () => {
      mockPlaidItemModel.getByLedgerRepoIdAndUserId.mockResolvedValue([]);

      await service.getItems(systemIdentity("user_owner"), "owner/ledger");

      expect(mockPlaidSyncLogModel.getLatestByItemIds).not.toHaveBeenCalled();
    });
  });

  describe("getAccounts", () => {
    it("verifies the item belongs to the resolved ledgerRepoId", async () => {
      mockPlaidItemModel.getById.mockResolvedValue(
        makeItem({ userId: "user_owner", ledgerRepoId: 42 }),
      );
      mockPlaidAccountModel.getByItemId.mockResolvedValue([]);

      await service.getAccounts(
        systemIdentity("user_owner"),
        "pitm_1",
        "owner/ledger",
      );

      expect(mockAssertLedgerAccess).toHaveBeenCalledWith(
        "owner/ledger",
        "user_owner",
        expect.any(Object),
      );
      expect(mockPlaidAccountModel.getByItemId).toHaveBeenCalledWith(
        mockDb,
        "pitm_1",
      );
    });

    it("rejects when the item belongs to a different ledger than the one resolved", async () => {
      mockPlaidItemModel.getById.mockResolvedValue(
        makeItem({ userId: "user_owner", ledgerRepoId: 42 }),
      );
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "write",
        ledgerOwnerId: "user_other",
        ledgerRepoId: 99,
      });

      await expect(
        service.getAccounts(
          systemIdentity("user_other"),
          "pitm_1",
          "other/ledger",
        ),
      ).rejects.toThrow(BadUserInputError);
      expect(mockPlaidAccountModel.getByItemId).not.toHaveBeenCalled();
    });
  });

  describe("getAccountsForLedger", () => {
    it("scopes to the resolved ledgerRepoId and carries the institution name", async () => {
      const now = new Date();
      mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId.mockResolvedValue(
        [
          {
            id: "pacc_1",
            plaidItemId: "pitm_1",
            accountId: "ext-acc-1",
            accountName: "Checking",
            accountType: "depository",
            accountSubtype: "checking",
            mask: "0000",
            ledgerAccount: "Assets:Chase:Checking",
            currency: "USD",
            enabled: true,
            createdAt: now,
            updatedAt: now,
            institutionName: "Chase",
          },
        ],
      );

      const result = await service.getAccountsForLedger(
        systemIdentity("user_owner"),
        "owner/ledger",
      );

      expect(
        mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId,
      ).toHaveBeenCalledWith(mockDb, 42, "user_owner");
      expect(result).toEqual([
        expect.objectContaining({
          id: "pacc_1",
          plaidItemId: "pitm_1",
          accountName: "Checking",
          mask: "0000",
          institutionName: "Chase",
        }),
      ]);
    });

    it("denies a read-only collaborator without bank-admin authority", async () => {
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "read",
        ledgerOwnerId: "user_owner",
        ledgerRepoId: 42,
      });
      mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId.mockResolvedValue(
        [],
      );

      await expect(
        service.getAccountsForLedger(
          systemIdentity("user_reader"),
          "owner/ledger",
        ),
      ).rejects.toThrow(ForbiddenError);
    });

    it("propagates the error thrown by assertLedgerAccess", async () => {
      mockAssertLedgerAccess.mockRejectedValue(new Error("Forbidden"));

      await expect(
        service.getAccountsForLedger(
          systemIdentity("user_other"),
          "owner/ledger",
        ),
      ).rejects.toThrow("Forbidden");
      expect(
        mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId,
      ).not.toHaveBeenCalled();
    });
  });

  describe("getUnsyncedTransactions", () => {
    function mockAccountAndItem(itemOverrides: Record<string, unknown> = {}) {
      mockPlaidAccountModel.getById.mockResolvedValue({
        id: "pacc_1",
        plaidItemId: "pitm_1",
      });
      mockPlaidItemModel.getById.mockResolvedValue(makeItem(itemOverrides));
    }

    it("verifies the item belongs to the resolved ledgerRepoId", async () => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 42 });
      mockPlaidTransactionModel.getUnsyncedByAccountId.mockResolvedValue([]);

      await service.getUnsyncedTransactions(
        systemIdentity("user_owner"),
        "pacc_1",
        "owner/ledger",
      );

      expect(
        mockPlaidTransactionModel.getUnsyncedByAccountId,
      ).toHaveBeenCalledWith(mockDb, "pacc_1");
    });

    it("rejects when the item belongs to a different ledger than the one resolved", async () => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 42 });
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "write",
        ledgerOwnerId: "user_other",
        ledgerRepoId: 99,
      });

      await expect(
        service.getUnsyncedTransactions(
          systemIdentity("user_other"),
          "pacc_1",
          "other/ledger",
        ),
      ).rejects.toThrow(NotFoundError);
      expect(
        mockPlaidTransactionModel.getUnsyncedByAccountId,
      ).not.toHaveBeenCalled();
    });

    it("aggregates across every enabled account in the ledger when accountId is omitted", async () => {
      mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId.mockResolvedValue(
        [
          {
            id: "pacc_1",
            accountName: "USD account",
            institutionName: "Wise (US)",
            ledgerAccount: "Assets:Wise:USD",
          },
          {
            id: "pacc_2",
            accountName: "GBP account",
            institutionName: "Wise (US)",
            ledgerAccount: "Assets:Wise:GBP",
          },
        ],
      );
      mockPlaidTransactionModel.getUnsyncedByAccountIds.mockResolvedValue([
        {
          id: "ptxn_1",
          plaidAccountId: "pacc_2",
          transactionId: "tx_1",
          date: new Date(),
          amount: "10.00",
          name: "Coffee",
          isPending: false,
          syncedToLedger: false,
          createdAt: new Date(),
        },
      ]);

      const result = await service.getUnsyncedTransactions(
        systemIdentity("user_owner"),
        undefined,
        "owner/ledger",
      );

      expect(
        mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId,
      ).toHaveBeenCalledWith(mockDb, 42, "user_owner");
      expect(
        mockPlaidTransactionModel.getUnsyncedByAccountIds,
      ).toHaveBeenCalledWith(mockDb, ["pacc_1", "pacc_2"]);
      expect(result).toEqual([
        expect.objectContaining({
          plaidAccountId: "pacc_2",
          accountName: "GBP account",
          institutionName: "Wise (US)",
          ledgerAccount: "Assets:Wise:GBP",
        }),
      ]);
    });

    it("includes transactions from an unmapped (ledgerAccount unset) enabled account when accountId is omitted", async () => {
      mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId.mockResolvedValue(
        [
          {
            id: "pacc_1",
            accountName: "Unmapped account",
            institutionName: "New Bank",
            ledgerAccount: undefined,
          },
        ],
      );
      mockPlaidTransactionModel.getUnsyncedByAccountIds.mockResolvedValue([
        {
          id: "ptxn_1",
          plaidAccountId: "pacc_1",
          transactionId: "tx_1",
          date: new Date(),
          amount: "10.00",
          name: "Coffee",
          isPending: false,
          syncedToLedger: false,
          createdAt: new Date(),
        },
      ]);

      const result = await service.getUnsyncedTransactions(
        systemIdentity("user_owner"),
        undefined,
        "owner/ledger",
      );

      expect(result).toEqual([
        expect.objectContaining({
          plaidAccountId: "pacc_1",
          accountName: "Unmapped account",
          institutionName: "New Bank",
          ledgerAccount: undefined,
        }),
      ]);
    });

    it.each(["", "   "])(
      "refuses blank accountId %j before authorization or lookup",
      async (blankAccountId) => {
        await expect(
          service.getUnsyncedTransactions(
            systemIdentity("user_owner"),
            blankAccountId,
            "owner/ledger",
          ),
        ).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: expect.objectContaining({ field: "accountId" }),
        });

        expect(mockAuthorization.authorizeOrThrow).not.toHaveBeenCalled();
        expect(mockPlaidAccountModel.getById).not.toHaveBeenCalled();
        expect(
          mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId,
        ).not.toHaveBeenCalled();
        expect(
          mockPlaidTransactionModel.getUnsyncedByAccountId,
        ).not.toHaveBeenCalled();
        expect(
          mockPlaidTransactionModel.getUnsyncedByAccountIds,
        ).not.toHaveBeenCalled();
      },
    );
  });

  describe("createLinkToken", () => {
    it("fails fast when the caller only has read access", async () => {
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "read",
        ledgerOwnerId: "user_owner",
        ledgerRepoId: 42,
      });

      await expect(
        service.createLinkToken(systemIdentity("user_other"), "owner/ledger"),
      ).rejects.toThrow(ForbiddenError);
      expect(mockPlaidClient.createLinkToken).not.toHaveBeenCalled();
    });

    it("succeeds when the caller has write access", async () => {
      mockPlaidClient.createLinkToken.mockResolvedValue("link-token-abc");

      const result = await service.createLinkToken(
        systemIdentity("user_owner"),
        "owner/ledger",
      );

      expect(result).toEqual({ linkToken: "link-token-abc" });
    });
  });

  describe("exchangePublicToken", () => {
    beforeEach(() => {
      mockPlaidClient.exchangePublicToken.mockResolvedValue({
        accessToken: "plaid-access-token",
        itemId: "ext-item-1",
      });
      mockPlaidClient.getItem.mockResolvedValue({ institutionId: "ins_1" });
      mockPlaidClient.getInstitution.mockResolvedValue({ name: "Test Bank" });
      mockPlaidClient.getAccounts.mockResolvedValue([]);
      mockPlaidItemModel.getByUserId.mockResolvedValue([]);
      mockPlaidItemModel.create.mockResolvedValue(
        makeItem({ ledgerRepoId: 42 }),
      );
    });

    it("checks ledger write access before exchanging the (one-time-use) public token", async () => {
      mockAssertLedgerAccess.mockRejectedValue(new ForbiddenError("nope"));

      await expect(
        service.exchangePublicToken(
          systemIdentity("user_other"),
          "owner/ledger",
          "public-token",
        ),
      ).rejects.toThrow(ForbiddenError);
      expect(mockPlaidClient.exchangePublicToken).not.toHaveBeenCalled();
    });

    it("rejects when the caller only has read access to the ledger", async () => {
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "read",
        ledgerOwnerId: "user_owner",
        ledgerRepoId: 42,
      });

      await expect(
        service.exchangePublicToken(
          systemIdentity("user_other"),
          "owner/ledger",
          "public-token",
        ),
      ).rejects.toThrow(ForbiddenError);
      expect(mockPlaidClient.exchangePublicToken).not.toHaveBeenCalled();
    });

    it("persists the resolved ledgerRepoId on the created item", async () => {
      await service.exchangePublicToken(
        systemIdentity("user_owner"),
        "owner/ledger",
        "public-token",
      );

      expect(mockPlaidItemModel.create).toHaveBeenCalledWith(
        mockDb,
        expect.objectContaining({ ledgerRepoId: 42, userId: "user_owner" }),
      );
    });

    it("allows connecting the same institution to a different ledger", async () => {
      mockPlaidItemModel.getByUserId.mockResolvedValue([
        makeItem({ institutionId: "ins_1", ledgerRepoId: 99 }),
      ]);

      const result = await service.exchangePublicToken(
        systemIdentity("user_owner"),
        "owner/ledger",
        "public-token",
      );

      expect(result).toBeDefined();
      expect(mockPlaidItemModel.create).toHaveBeenCalled();
    });

    it("rejects a duplicate institution on the same ledger", async () => {
      mockPlaidItemModel.getByUserId.mockResolvedValue([
        makeItem({ institutionId: "ins_1", ledgerRepoId: 42 }),
      ]);

      await expect(
        service.exchangePublicToken(
          systemIdentity("user_owner"),
          "owner/ledger",
          "public-token",
        ),
      ).rejects.toThrow("already have an active connection");
      expect(mockPlaidItemModel.create).not.toHaveBeenCalled();
    });

    it("auto-suggests and persists ledgerAccount mappings for newly created accounts via the LLM util", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([
        {
          accountId: "ext_acc_1",
          name: "USD account",
          type: "depository",
          subtype: "checking",
          mask: "1234",
        },
        {
          accountId: "ext_acc_2",
          name: "GBP account",
          type: "depository",
          subtype: "checking",
          mask: "5678",
        },
      ]);
      mockPlaidAccountModel.create
        .mockResolvedValueOnce({
          id: "pacc_1",
          accountName: "USD account",
          accountType: "depository",
        })
        .mockResolvedValueOnce({
          id: "pacc_2",
          accountName: "GBP account",
          accountType: "depository",
        });
      mockFavaClientFactory.getPublicApiClient = jest.fn().mockResolvedValue({
        reports: {
          getLedgerAccounts: jest.fn().mockResolvedValue({
            data: {
              success: true,
              data: { "Assets:Cash": { close_date: null } },
            },
          }),
          getLedgerPlugins: jest.fn().mockResolvedValue({
            data: {
              success: true,
              data: ["beancount.plugins.auto_accounts"],
            },
          }),
        },
      });
      (mockSuggestAccountMappingLLM as jest.Mock).mockImplementation(
        answering(0, {
          suggestions: [
            {
              accountId: "pacc_1",
              suggestedAccount: "Assets:Wise:USD",
              confidence: 0.9,
              reasoning: "r1",
            },
            {
              accountId: "pacc_2",
              suggestedAccount: "Assets:Wise:GBP",
              confidence: 0.3,
              reasoning: "r2",
            },
          ],
        }),
      );

      await service.exchangePublicToken(
        systemIdentity("user_owner"),
        "owner/ledger",
        "public-token",
      );

      expect(mockSuggestAccountMappingLLM).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          accounts: [
            expect.objectContaining({ accountId: "pacc_1" }),
            expect.objectContaining({ accountId: "pacc_2" }),
          ],
          existingAccounts: ["Assets:Cash"],
          autoAccounts: true,
        }),
      );
      expect(mockPlaidAccountModel.update).toHaveBeenCalledWith(
        mockDb,
        "pacc_1",
        { ledgerAccount: "Assets:Wise:USD" },
      );
      expect(mockPlaidAccountModel.update).toHaveBeenCalledWith(
        mockDb,
        "pacc_2",
        { ledgerAccount: "Assets:Wise:GBP" },
      );
    });

    it("passes autoAccounts: false when the ledger has no auto-accounts plugin", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([
        { accountId: "ext_acc_1", name: "USD account", type: "depository" },
      ]);
      mockPlaidAccountModel.create.mockResolvedValue({
        id: "pacc_1",
        accountName: "USD account",
        accountType: "depository",
      });
      mockFavaClientFactory.getPublicApiClient = jest.fn().mockResolvedValue({
        reports: {
          getLedgerAccounts: jest.fn().mockResolvedValue({
            data: { success: true, data: {} },
          }),
          getLedgerPlugins: jest.fn().mockResolvedValue({
            data: { success: true, data: [] },
          }),
        },
      });
      (mockSuggestAccountMappingLLM as jest.Mock).mockImplementation(
        answering(0, {
          suggestions: [],
        }),
      );

      await service.exchangePublicToken(
        systemIdentity("user_owner"),
        "owner/ledger",
        "public-token",
      );

      expect(mockSuggestAccountMappingLLM).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ autoAccounts: false }),
      );
    });

    it("still succeeds and leaves accounts unmapped when the AI suggestion step fails", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([
        { accountId: "ext_acc_1", name: "USD account", type: "depository" },
      ]);
      mockPlaidAccountModel.create.mockResolvedValue({
        id: "pacc_1",
        accountName: "USD account",
        accountType: "depository",
      });
      mockFavaClientFactory.getPublicApiClient = jest
        .fn()
        .mockRejectedValue(new Error("fava down"));

      const result = await service.exchangePublicToken(
        systemIdentity("user_owner"),
        "owner/ledger",
        "public-token",
      );

      expect(result).toBeDefined();
      expect(mockPlaidAccountModel.update).not.toHaveBeenCalled();
    });

    describe("AI allowance (w4/m62)", () => {
      const ACCOUNT = {
        id: "pacc_1",
        accountName: "USD account",
        accountType: "depository",
      };
      beforeEach(() => {
        mockPlaidClient.getAccounts.mockResolvedValue([
          { accountId: "ext_acc_1", name: "USD account", type: "depository" },
        ]);
        mockPlaidAccountModel.create.mockResolvedValue(ACCOUNT);
        mockFavaClientFactory.getPublicApiClient = jest.fn().mockResolvedValue({
          reports: {
            getLedgerAccounts: jest.fn().mockResolvedValue({
              data: {
                success: true,
                data: { "Assets:Cash": { close_date: null } },
              },
            }),
            getLedgerPlugins: jest.fn().mockResolvedValue({
              data: { success: true, data: [] },
            }),
          },
        });
        (mockSuggestAccountMappingLLM as jest.Mock).mockImplementation(
          answering(300, {
            suggestions: [
              {
                accountId: "pacc_1",
                suggestedAccount: "Assets:Cash",
                confidence: 0.9,
                reasoning: "r",
              },
            ],
          }),
        );
      });

      it("holds the account-mapping call against the caller's allowance and settles what it used", async () => {
        mockAiAllowance.reserve.mockResolvedValueOnce(RESERVATION);

        await service.exchangePublicToken(
          systemIdentity("user_owner"),
          "owner/ledger",
          "public-token",
        );

        expect(mockAiAllowance.check).toHaveBeenCalledWith("user_owner");
        expect(mockAiAllowance.reserve).toHaveBeenCalledWith(
          "user_owner",
          estimateAccountMappingTokens({
            institutionName: "Test Bank",
            accounts: [
              {
                accountId: "pacc_1",
                accountName: "USD account",
                accountType: "depository",
                accountSubtype: undefined,
                mask: undefined,
              },
            ],
            existingAccounts: ["Assets:Cash"],
            autoAccounts: false,
          }),
          undefined,
        );
        expect(mockAiAllowance.settle).toHaveBeenCalledWith(
          "user_owner",
          {
            ...RESERVATION,
            surface: "bankAccountMapping",
            model: expect.any(String),
          },
          300,
        );
        expect(mockPlaidAccountModel.update).toHaveBeenCalledWith(
          mockDb,
          "pacc_1",
          { ledgerAccount: "Assets:Cash" },
        );
      });

      it.each([
        ["checked", () => mockAiAllowance.check.mockResolvedValue(SPENT)],
        ["reserved", () => mockAiAllowance.reserve.mockResolvedValue(SPENT)],
      ])(
        "links the bank and leaves its accounts unmapped when the allowance is spent (%s)",
        async (_when, spend) => {
          spend();

          const result = await service.exchangePublicToken(
            systemIdentity("user_owner"),
            "owner/ledger",
            "public-token",
          );

          expect(result).toBeDefined();
          expect(mockSuggestAccountMappingLLM).not.toHaveBeenCalled();
          expect(mockAiAllowance.settle).not.toHaveBeenCalled();
          expect(mockPlaidAccountModel.update).not.toHaveBeenCalled();
        },
      );
    });

    it("skips the AI mapping step entirely when no accounts are returned from Plaid", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([]);
      mockFavaClientFactory.getPublicApiClient = jest.fn();

      await service.exchangePublicToken(
        systemIdentity("user_owner"),
        "owner/ledger",
        "public-token",
      );

      expect(mockFavaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
      expect(mockSuggestAccountMappingLLM).not.toHaveBeenCalled();
    });
  });

  describe("updateAccountMapping", () => {
    function mockAccountAndItem(itemOverrides: Record<string, unknown> = {}) {
      mockPlaidAccountModel.getById.mockResolvedValue({
        id: "pacc_1",
        plaidItemId: "pitm_1",
      });
      mockPlaidItemModel.getById.mockResolvedValue(makeItem(itemOverrides));
    }

    it("succeeds when the caller has write access and the item matches the ledger", async () => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 42 });
      mockPlaidAccountModel.update.mockResolvedValue(undefined);

      const result = await service.updateAccountMapping(
        systemIdentity("user_owner"),
        "pacc_1",
        "Assets:Checking",
        "owner/ledger",
      );

      expect(result).toBe(true);
    });

    it.each([
      "Assets:Bank:Checking",
      "Liabilities:CreditCard:Visa",
      "Assets:Bank:日本",
      "Assets:Bank:Café",
      "Assets:Bank:خانه‌ها",
      "Assets:2026:Checking",
      // A ledger can have these open, though no form opens one (w23-routine/581).
      "Assets:银行",
      "Assets:Bank:۱۲۳۴",
      "Assets:Bank:épargne",
      "Assets:Cash:🍕",
    ])(
      "accepts valid Beancount account name %j",
      async (validLedgerAccount) => {
        mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 42 });
        mockPlaidAccountModel.update.mockResolvedValue(undefined);

        const result = await service.updateAccountMapping(
          systemIdentity("user_owner"),
          "pacc_1",
          validLedgerAccount,
          "owner/ledger",
        );

        expect(result).toBe(true);
        expect(mockPlaidAccountModel.update).toHaveBeenCalledWith(
          expect.anything(),
          "pacc_1",
          { ledgerAccount: validLedgerAccount },
        );
      },
    );

    it.each([
      "",
      "   ",
      "not-an-account",
      "Assets",
      "Assets:Bad Account",
      "assets:checking",
      "Assets:Bank\n",
      "Assets:Bank\x00",
      "Assets:épargne",
      "Assets:€",
      "Assets:😀",
      "Assets:Bank:Foo\u200bBar",
      // No option can name this root, so no ledger opens it (w31-routine/252).
      "资产:银行",
    ])(
      "refuses invalid ledgerAccount %j before authorization or lookup",
      async (invalidLedgerAccount) => {
        await expect(
          service.updateAccountMapping(
            systemIdentity("user_owner"),
            "pacc_nonexistent",
            invalidLedgerAccount,
            "owner/ledger",
          ),
        ).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: expect.objectContaining({
            field: "ledgerAccount",
            hint: expect.stringContaining("Assets:Bank:Checking"),
          }),
        });
        expect(mockAuthorization.authorizeOrThrow).not.toHaveBeenCalled();
        expect(mockGetLedger).not.toHaveBeenCalled();
        expect(mockPlaidAccountModel.getById).not.toHaveBeenCalled();
        expect(mockPlaidAccountModel.update).not.toHaveBeenCalled();
      },
    );

    it("rejects when the caller only has read access", async () => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 42 });
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "read",
        ledgerOwnerId: "user_owner",
        ledgerRepoId: 42,
      });

      await expect(
        service.updateAccountMapping(
          systemIdentity("user_other"),
          "pacc_1",
          "Assets:Checking",
          "owner/ledger",
        ),
      ).rejects.toThrow(ForbiddenError);
      expect(mockPlaidAccountModel.update).not.toHaveBeenCalled();
    });

    it("rejects when the item belongs to a different ledger than the one resolved", async () => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 99 });
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "write",
        ledgerOwnerId: "user_other",
        ledgerRepoId: 42,
      });

      await expect(
        service.updateAccountMapping(
          systemIdentity("user_other"),
          "pacc_1",
          "Assets:Checking",
          "owner/ledger",
        ),
      ).rejects.toThrow(NotFoundError);
      expect(mockPlaidAccountModel.update).not.toHaveBeenCalled();
    });
  });

  describe("updateAccountCurrency", () => {
    function mockAccountAndItem(itemOverrides: Record<string, unknown> = {}) {
      mockPlaidAccountModel.getById.mockResolvedValue({
        id: "pacc_1",
        plaidItemId: "pitm_1",
      });
      mockPlaidItemModel.getById.mockResolvedValue(makeItem(itemOverrides));
    }

    it("succeeds when the caller has write access and the item matches the ledger", async () => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 42 });
      mockPlaidAccountModel.update.mockResolvedValue(undefined);

      const result = await service.updateAccountCurrency(
        systemIdentity("user_owner"),
        "pacc_1",
        "EUR",
        "owner/ledger",
      );

      expect(result).toBe(true);
      expect(mockPlaidAccountModel.update).toHaveBeenCalledWith(
        expect.anything(),
        "pacc_1",
        { currency: "EUR" },
      );
    });

    it.each([
      "USD",
      "EUR",
      "CAD",
      "USDC",
      "MUSD",
      "VBTLX",
      "A1B",
      "V",
      "BRK.B",
      "A".repeat(24),
      // w31-routine/378: no length cap, as Beancount 3 reads a currency, and a
      // futures contract, as a structured write takes one.
      "A".repeat(25),
      "QA20261205RLONGCURRENCYTOKEN",
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD",
      "/QAESZ26",
      "/6E",
    ])("accepts valid Beancount currency %j", async (validCurrency) => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 42 });
      mockPlaidAccountModel.update.mockResolvedValue(undefined);

      const result = await service.updateAccountCurrency(
        systemIdentity("user_owner"),
        "pacc_1",
        validCurrency,
        "owner/ledger",
      );

      expect(result).toBe(true);
      expect(mockPlaidAccountModel.update).toHaveBeenCalledWith(
        expect.anything(),
        "pacc_1",
        { currency: validCurrency },
      );
    });

    it.each([
      "",
      "   ",
      "usd",
      "123",
      "not a currency",
      "USD ",
      " USD",
      "US-",
      "USD\n",
      "USD\x00",
      `${"A".repeat(39)}-`,
      "/6",
      "/6E-",
      "/",
    ])(
      "refuses invalid currency %j before authorization or lookup",
      async (invalidCurrency) => {
        await expect(
          service.updateAccountCurrency(
            systemIdentity("user_owner"),
            "pacc_nonexistent",
            invalidCurrency,
            "owner/ledger",
          ),
        ).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: expect.objectContaining({
            field: "currency",
            hint: expect.stringContaining("USD"),
          }),
        });
        expect(mockAuthorization.authorizeOrThrow).not.toHaveBeenCalled();
        expect(mockGetLedger).not.toHaveBeenCalled();
        expect(mockPlaidAccountModel.getById).not.toHaveBeenCalled();
        expect(mockPlaidAccountModel.update).not.toHaveBeenCalled();
      },
    );

    it("rejects when the caller only has read access", async () => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 42 });
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "read",
        ledgerOwnerId: "user_owner",
        ledgerRepoId: 42,
      });

      await expect(
        service.updateAccountCurrency(
          systemIdentity("user_other"),
          "pacc_1",
          "EUR",
          "owner/ledger",
        ),
      ).rejects.toThrow(ForbiddenError);
      expect(mockPlaidAccountModel.update).not.toHaveBeenCalled();
    });

    it("rejects when the item belongs to a different ledger than the one resolved", async () => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 99 });
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "write",
        ledgerOwnerId: "user_other",
        ledgerRepoId: 42,
      });

      await expect(
        service.updateAccountCurrency(
          systemIdentity("user_other"),
          "pacc_1",
          "EUR",
          "owner/ledger",
        ),
      ).rejects.toThrow(NotFoundError);
      expect(mockPlaidAccountModel.update).not.toHaveBeenCalled();
    });
  });

  describe("suggestCategories", () => {
    function mockAccountAndItem(itemOverrides: Record<string, unknown> = {}) {
      mockPlaidAccountModel.getById.mockResolvedValue({
        id: "pacc_1",
        plaidItemId: "pitm_1",
      });
      mockPlaidItemModel.getById.mockResolvedValue(makeItem(itemOverrides));
      mockPlaidTransactionModel.getUnsyncedByAccountId.mockResolvedValue([]);
    }

    it("chain-verifies against the resolved ledgerRepoId", async () => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 42 });

      const result = await service.suggestCategories(
        systemIdentity("user_owner"),
        "owner/ledger",
        "pacc_1",
      );

      expect(result).toEqual([]);
      expect(mockAuthorization.authorizeOrThrow).toHaveBeenCalledWith({
        principal: expect.objectContaining({ userId: "user_owner" }),
        action: AUTHORIZATION_ACTIONS.BANK_TRANSACTION_CATEGORIES_SUGGEST,
        resource: bankConnectionResource("owner/ledger", "pitm_1"),
      });
    });

    it("denies before reading staged transactions", async () => {
      mockAuthorization.authorizeOrThrow.mockRejectedValueOnce(
        new Error("source unavailable"),
      );

      await expect(
        service.suggestCategories(
          systemIdentity("user_owner"),
          "owner/ledger",
          "pacc_1",
        ),
      ).rejects.toThrow("source unavailable");
      // Authority is decided before the account is even looked up (w23-routine/024).
      expect(mockPlaidAccountModel.getById).not.toHaveBeenCalled();
      expect(
        mockPlaidTransactionModel.getUnsyncedByAccountId,
      ).not.toHaveBeenCalled();
    });

    it("rejects when the item belongs to a different ledger than the one resolved", async () => {
      mockAccountAndItem({ userId: "user_owner", ledgerRepoId: 99 });
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "write",
        ledgerOwnerId: "user_other",
        ledgerRepoId: 42,
      });

      await expect(
        service.suggestCategories(
          systemIdentity("user_other"),
          "other/ledger",
          "pacc_1",
        ),
      ).rejects.toThrow(NotFoundError);
    });

    it.each(["", "   "])(
      "refuses blank accountId %j before authorization or lookup",
      async (blankAccountId) => {
        await expect(
          service.suggestCategories(
            systemIdentity("user_owner"),
            "owner/ledger",
            blankAccountId,
          ),
        ).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: expect.objectContaining({ field: "accountId" }),
        });

        expect(mockAuthorization.authorizeOrThrow).not.toHaveBeenCalled();
        expect(mockPlaidAccountModel.getById).not.toHaveBeenCalled();
        expect(
          mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId,
        ).not.toHaveBeenCalled();
        expect(
          mockPlaidTransactionModel.getUnsyncedByAccountId,
        ).not.toHaveBeenCalled();
        expect(
          mockPlaidTransactionModel.getUnsyncedByAccountIds,
        ).not.toHaveBeenCalled();
      },
    );

    it.each([undefined, null])(
      "aggregates across enabled accounts when accountId is %s",
      async (omittedAccountId) => {
        mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId.mockResolvedValue(
          [],
        );
        mockPlaidTransactionModel.getUnsyncedByAccountIds.mockResolvedValue([]);

        const result = await service.suggestCategories(
          systemIdentity("user_owner"),
          "owner/ledger",
          omittedAccountId,
        );

        expect(result).toEqual([]);
        expect(
          mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId,
        ).toHaveBeenCalledWith(mockDb, 42, "user_owner");
        expect(
          mockPlaidTransactionModel.getUnsyncedByAccountIds,
        ).toHaveBeenCalledWith(mockDb, []);
        // Nothing staged, nothing to ask the model: the allowance is untouched.
        expect(mockAiAllowance.check).not.toHaveBeenCalled();
        expect(mockAiAllowance.reserve).not.toHaveBeenCalled();
      },
    );

    describe("rows named by transactionId, inside the AI allowance (w4/m62)", () => {
      const LEDGER_ACCOUNTS = ["Expenses:Food:Coffee", "Income:Salary"];
      let getLedgerAccounts: jest.Mock;

      /** `count` staged rows across the ledger, newest first as the model reads them. */
      function stage(count: number) {
        const rows = Array.from({ length: count }, (_, i) => ({
          id: `ptxn_${i}`,
          plaidAccountId: "pacc_1",
          transactionId: `plaid_tx_${i}`,
          date: new Date("2026-12-04T00:00:00Z"),
          amount: "4.50",
          merchantName: `Shop ${i}`,
          name: `SHOP ${i}`,
          isPending: false,
          syncedToLedger: false,
          createdAt: new Date("2026-12-04T00:00:00Z"),
        }));
        mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId.mockResolvedValue(
          [{ id: "pacc_1", accountName: "Checking", institutionName: "Bank" }],
        );
        mockPlaidTransactionModel.getUnsyncedByAccountIds.mockResolvedValue(
          rows,
        );
        getLedgerAccounts = jest.fn().mockResolvedValue({
          data: {
            success: true,
            data: Object.fromEntries(
              LEDGER_ACCOUNTS.map((a) => [a, { close_date: null }]),
            ),
          },
        });
        mockFavaClientFactory.getPublicApiClient = jest
          .fn()
          .mockResolvedValue({ reports: { getLedgerAccounts } });
        return rows;
      }

      /** The model answers every row it was sent, echoing its rowIndex. */
      function modelAnswersEveryRow() {
        jest
          .mocked(categorizeTransactions)
          .mockImplementation(async (client, { transactions }) =>
            answering(400, {
              suggestions: transactions.map((t) => ({
                rowIndex: t.rowIndex,
                targetAccount: "Expenses:Food:Coffee",
                confidence: 0.9,
                reasoning: "r",
              })),
            })(client),
          );
      }

      const suggest = () =>
        service.suggestCategories(
          systemIdentity("user_owner"),
          "owner/ledger",
          undefined,
        );

      beforeEach(() => {
        jest.mocked(categorizeTransactions).mockReset();
      });

      it("names each suggestion's transaction and drops one for a row the model was not sent", async () => {
        stage(3);
        jest.mocked(categorizeTransactions).mockImplementation(
          answering(400, {
            suggestions: [
              {
                rowIndex: 2,
                targetAccount: "Income:Salary",
                confidence: 0.95,
                reasoning: "payroll",
              },
              {
                rowIndex: 7,
                targetAccount: "Expenses:Food:Coffee",
                confidence: 0.9,
                reasoning: "made up",
              },
              {
                rowIndex: -1,
                targetAccount: "Expenses:Food:Coffee",
                confidence: 0.9,
                reasoning: "made up",
              },
              {
                rowIndex: 0.5,
                targetAccount: "Expenses:Food:Coffee",
                confidence: 0.9,
                reasoning: "made up",
              },
              {
                rowIndex: 0,
                targetAccount: "Expenses:Food:Coffee",
                confidence: 0.2,
                reasoning: "coffee",
              },
            ],
          }),
        );

        await expect(suggest()).resolves.toEqual([
          {
            rowIndex: 2,
            transactionId: "plaid_tx_2",
            targetAccount: "Income:Salary",
            confidence: 0.95,
            reasoning: "payroll",
            source: "ai",
          },
          {
            rowIndex: 0,
            transactionId: "plaid_tx_0",
            targetAccount: "Expenses:Food:Coffee",
            confidence: 0.2,
            reasoning: "coffee",
            source: "ai",
          },
        ]);
      });

      it("holds the model call against the caller's allowance and settles the tokens it used", async () => {
        const rows = stage(3);
        modelAnswersEveryRow();
        mockAiAllowance.reserve.mockResolvedValueOnce(RESERVATION);

        await suggest();

        expect(mockAiAllowance.check).toHaveBeenCalledWith("user_owner");
        expect(mockAiAllowance.reserve).toHaveBeenCalledWith(
          "user_owner",
          estimateCategorizationTokens({
            transactions: rows.map((row, rowIndex) => ({
              rowIndex,
              date: "2026-12-04",
              payee: row.merchantName,
              description: row.name,
              amount: 4.5,
            })),
            existingAccounts: LEDGER_ACCOUNTS,
            autoAccounts: false,
          }),
          undefined,
        );
        expect(mockAiAllowance.settle).toHaveBeenCalledWith(
          "user_owner",
          {
            ...RESERVATION,
            surface: "bankSuggestCategories",
            model: expect.any(String),
          },
          400,
        );
      });

      it("refuses a spent allowance before the ledger read or the model", async () => {
        stage(3);
        mockAiAllowance.check.mockResolvedValue(SPENT);

        const error = await suggest().catch((e: unknown) => e);

        expectAllowanceRefusal(error);
        expect(getLedgerAccounts).not.toHaveBeenCalled();
        expect(mockAiAllowance.reserve).not.toHaveBeenCalled();
        expect(categorizeTransactions).not.toHaveBeenCalled();
      });

      it("refuses when the reservation finds the allowance spent", async () => {
        stage(3);
        mockAiAllowance.reserve.mockResolvedValue(SPENT);

        expectAllowanceRefusal(await suggest().catch((e: unknown) => e));
        expect(categorizeTransactions).not.toHaveBeenCalled();
        expect(mockAiAllowance.settle).not.toHaveBeenCalled();
      });

      it("releases the hold when the model call fails", async () => {
        stage(3);
        jest
          .mocked(categorizeTransactions)
          .mockRejectedValue(new Error("model down"));
        mockAiAllowance.reserve.mockResolvedValueOnce(RESERVATION);

        await expect(suggest()).rejects.toThrow("model down");
        expect(mockAiAllowance.settle).toHaveBeenCalledWith(
          "user_owner",
          {
            ...RESERVATION,
            surface: "bankSuggestCategories",
            model: expect.any(String),
          },
          0,
        );
      });

      it("charges a failed second batch once, and the first as it answered", async () => {
        stage(1200);
        jest
          .mocked(categorizeTransactions)
          .mockImplementationOnce(answering(400, { suggestions: [] }))
          .mockImplementationOnce(async (client) => {
            await answering(700, undefined)(client);
            throw new ModelCallError({
              name: "AI_NoObjectGeneratedError",
              message: "No object generated.",
            });
          });

        await expect(suggest()).rejects.toMatchObject({
          category: "SERVICE_UNAVAILABLE",
          message:
            "The AI could not finish this request. This attempt used part of this month's AI allowance.",
          metadata: expect.objectContaining({ aiAllowanceUsed: true }),
        });

        expect(categorizeTransactions).toHaveBeenCalledTimes(2);
        expect(mockAiAllowance.reserve).toHaveBeenCalledTimes(2);
        expect(
          mockAiAllowance.settle.mock.calls.map(
            (call: unknown[]) => call.at(-1) as number,
          ),
        ).toEqual([400, 700]);
      });

      it("sends 1,200 staged rows as prompts of at most 500, each held and settled, and answers every row by its transactionId", async () => {
        stage(1200);
        modelAnswersEveryRow();

        const suggestions = await suggest();

        const prompts = jest
          .mocked(categorizeTransactions)
          .mock.calls.map(([, request]) => request.transactions);
        expect(prompts.map((rows) => rows.length)).toEqual([500, 500, 200]);
        expect(mockAiAllowance.reserve).toHaveBeenCalledTimes(3);
        expect(mockAiAllowance.settle).toHaveBeenCalledTimes(3);
        expect(suggestions).toHaveLength(1200);
        suggestions.forEach((suggestion, i) => {
          expect(suggestion).toMatchObject({
            rowIndex: i,
            transactionId: `plaid_tx_${i}`,
          });
        });
      });

      it("stops at the batch the allowance refuses", async () => {
        stage(1200);
        modelAnswersEveryRow();
        mockAiAllowance.reserve
          .mockResolvedValueOnce(RESERVATION)
          .mockResolvedValueOnce(SPENT);

        expectAllowanceRefusal(await suggest().catch((e: unknown) => e));
        expect(categorizeTransactions).toHaveBeenCalledTimes(1);
        expect(mockAiAllowance.settle).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe("suggestAccountMapping", () => {
    function mockItemAndAccounts(
      accounts: Array<Record<string, unknown>>,
      itemOverrides: Record<string, unknown> = {},
    ) {
      mockPlaidItemModel.getById.mockResolvedValue(
        makeItem({ institutionName: "Wise (US)", ...itemOverrides }),
      );
      mockPlaidAccountModel.getByItemId.mockResolvedValue(accounts);
    }

    it("returns [] without calling Fava/LLM when there are no unmapped accounts", async () => {
      mockItemAndAccounts([
        {
          id: "pacc_1",
          accountName: "USD account",
          ledgerAccount: "Assets:Wise:USD",
        },
      ]);

      const result = await service.suggestAccountMapping(
        systemIdentity("user_owner"),
        "owner/ledger",
        "pitm_1",
      );

      expect(result).toEqual([]);
      expect(mockSuggestAccountMappingLLM).not.toHaveBeenCalled();
    });

    it("denies before reading the Plaid item", async () => {
      mockAuthorization.authorizeOrThrow.mockRejectedValueOnce(
        new Error("source unavailable"),
      );

      await expect(
        service.suggestAccountMapping(
          systemIdentity("user_owner"),
          "owner/ledger",
          "pitm_1",
        ),
      ).rejects.toThrow("source unavailable");
      expect(mockPlaidItemModel.getById).not.toHaveBeenCalled();
      expect(mockSuggestAccountMappingLLM).not.toHaveBeenCalled();
    });

    it("suggests distinct mappings for each unmapped account via the LLM util", async () => {
      mockItemAndAccounts([
        { id: "pacc_1", accountName: "USD account", accountType: "depository" },
        { id: "pacc_2", accountName: "GBP account", accountType: "depository" },
      ]);
      mockFavaClientFactory.getPublicApiClient = jest.fn().mockResolvedValue({
        reports: {
          getLedgerAccounts: jest.fn().mockResolvedValue({
            data: {
              success: true,
              data: { "Assets:Cash": { close_date: null } },
            },
          }),
          getLedgerPlugins: jest.fn().mockResolvedValue({
            data: {
              success: true,
              data: ["beancount.plugins.auto_accounts"],
            },
          }),
        },
      });
      const expectedSuggestions = [
        {
          accountId: "pacc_1",
          suggestedAccount: "Assets:Wise:USD",
          confidence: 0.9,
          reasoning: "r1",
        },
        {
          accountId: "pacc_2",
          suggestedAccount: "Assets:Wise:GBP",
          confidence: 0.9,
          reasoning: "r2",
        },
      ];
      (mockSuggestAccountMappingLLM as jest.Mock).mockImplementation(
        answering(0, {
          suggestions: expectedSuggestions,
        }),
      );

      const result = await service.suggestAccountMapping(
        systemIdentity("user_owner"),
        "owner/ledger",
        "pitm_1",
      );

      expect(mockSuggestAccountMappingLLM).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          institutionName: "Wise (US)",
          accounts: [
            expect.objectContaining({ accountId: "pacc_1" }),
            expect.objectContaining({ accountId: "pacc_2" }),
          ],
          existingAccounts: ["Assets:Cash"],
          autoAccounts: true,
        }),
      );
      expect(result).toEqual(expectedSuggestions);
    });

    it("passes autoAccounts: false when the ledger has no auto-accounts plugin", async () => {
      mockItemAndAccounts([
        { id: "pacc_1", accountName: "USD account", accountType: "depository" },
      ]);
      mockFavaClientFactory.getPublicApiClient = jest.fn().mockResolvedValue({
        reports: {
          getLedgerAccounts: jest.fn().mockResolvedValue({
            data: { success: true, data: {} },
          }),
          getLedgerPlugins: jest.fn().mockResolvedValue({
            data: { success: true, data: [] },
          }),
        },
      });
      (mockSuggestAccountMappingLLM as jest.Mock).mockImplementation(
        answering(0, {
          suggestions: [],
        }),
      );

      await service.suggestAccountMapping(
        systemIdentity("user_owner"),
        "owner/ledger",
        "pitm_1",
      );

      expect(mockSuggestAccountMappingLLM).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ autoAccounts: false }),
      );
    });

    describe("AI allowance (w4/m62)", () => {
      let getLedgerAccounts: jest.Mock;
      beforeEach(() => {
        mockItemAndAccounts([
          {
            id: "pacc_1",
            accountName: "USD account",
            accountType: "depository",
          },
        ]);
        getLedgerAccounts = jest.fn().mockResolvedValue({
          data: {
            success: true,
            data: { "Assets:Cash": { close_date: null } },
          },
        });
        mockFavaClientFactory.getPublicApiClient = jest.fn().mockResolvedValue({
          reports: {
            getLedgerAccounts,
            getLedgerPlugins: jest.fn().mockResolvedValue({
              data: { success: true, data: [] },
            }),
          },
        });
        (mockSuggestAccountMappingLLM as jest.Mock).mockImplementation(
          answering(150, {
            suggestions: [],
          }),
        );
      });
      const suggest = () =>
        service.suggestAccountMapping(
          systemIdentity("user_owner"),
          "owner/ledger",
          "pitm_1",
        );

      it("holds the model call against the caller's allowance and settles the tokens it used", async () => {
        mockAiAllowance.reserve.mockResolvedValueOnce(RESERVATION);

        await suggest();

        expect(mockAiAllowance.check).toHaveBeenCalledWith("user_owner");
        expect(mockAiAllowance.reserve).toHaveBeenCalledWith(
          "user_owner",
          estimateAccountMappingTokens({
            institutionName: "Wise (US)",
            accounts: [
              {
                accountId: "pacc_1",
                accountName: "USD account",
                accountType: "depository",
                accountSubtype: undefined,
                mask: undefined,
              },
            ],
            existingAccounts: ["Assets:Cash"],
            autoAccounts: false,
          }),
          undefined,
        );
        expect(mockAiAllowance.settle).toHaveBeenCalledWith(
          "user_owner",
          {
            ...RESERVATION,
            surface: "bankAccountMapping",
            model: expect.any(String),
          },
          150,
        );
      });

      it("refuses a spent allowance before the ledger read or the model", async () => {
        mockAiAllowance.check.mockResolvedValue(SPENT);

        expectAllowanceRefusal(await suggest().catch((e: unknown) => e));
        expect(getLedgerAccounts).not.toHaveBeenCalled();
        expect(mockSuggestAccountMappingLLM).not.toHaveBeenCalled();
      });

      it("refuses when the reservation finds the allowance spent", async () => {
        mockAiAllowance.reserve.mockResolvedValue(SPENT);

        expectAllowanceRefusal(await suggest().catch((e: unknown) => e));
        expect(mockSuggestAccountMappingLLM).not.toHaveBeenCalled();
        expect(mockAiAllowance.settle).not.toHaveBeenCalled();
      });
    });

    it("rejects when the item belongs to a different ledger than the one resolved", async () => {
      mockItemAndAccounts([], { ledgerRepoId: 99 });

      await expect(
        service.suggestAccountMapping(
          systemIdentity("user_other"),
          "other/ledger",
          "pitm_1",
        ),
      ).rejects.toThrow(BadUserInputError);
      expect(mockSuggestAccountMappingLLM).not.toHaveBeenCalled();
    });
  });

  describe("createUpdateModeLinkToken", () => {
    beforeEach(() => {
      mockPlaidItemModel.getById.mockResolvedValue(makeItem());
      mockPlaidClient.createUpdateModeLinkToken.mockResolvedValue("link-token");
    });

    it("does not request account selection by default", async () => {
      await service.createUpdateModeLinkToken(
        systemIdentity("user_owner"),
        "pitm_1",
        "owner/ledger",
      );

      expect(mockPlaidClient.createUpdateModeLinkToken).toHaveBeenCalledWith(
        "user_owner",
        "decrypted-access-token",
        { accountSelectionEnabled: false },
      );
    });

    it("requests account selection when asked", async () => {
      await service.createUpdateModeLinkToken(
        systemIdentity("user_owner"),
        "pitm_1",
        "owner/ledger",
        true,
      );

      expect(mockPlaidClient.createUpdateModeLinkToken).toHaveBeenCalledWith(
        "user_owner",
        "decrypted-access-token",
        { accountSelectionEnabled: true },
      );
    });
  });

  describe("reconcileItemAccounts", () => {
    function remoteAccount(accountId: string, name = `Account ${accountId}`) {
      return {
        accountId,
        name,
        type: "depository",
        subtype: "checking",
        mask: "0000",
      };
    }

    function localAccount(accountId: string, id = `pacc_${accountId}`) {
      const now = new Date();
      return {
        id,
        plaidItemId: "pitm_1",
        accountId,
        accountName: `Account ${accountId}`,
        accountType: "depository",
        accountSubtype: "checking",
        mask: "0000",
        ledgerAccount: "Assets:Checking",
        currency: "USD",
        enabled: true,
        createdAt: now,
        updatedAt: now,
      };
    }

    beforeEach(() => {
      mockPlaidItemModel.getById.mockResolvedValue(makeItem());
      mockPlaidAccountModel.create.mockImplementation(
        async (_db: unknown, input: { accountId: string }) =>
          localAccount(input.accountId),
      );
      (mockSuggestAccountMappingLLM as jest.Mock).mockResolvedValue({
        suggestions: [],
      });
    });

    it("creates rows for accounts Plaid newly shares", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([
        remoteAccount("acc_1"),
        remoteAccount("acc_2"),
      ]);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([
        localAccount("acc_1"),
      ]);

      const result = await service.reconcileItemAccounts(
        systemIdentity("user_owner"),
        "pitm_1",
        "owner/ledger",
      );

      expect(mockPlaidAccountModel.create).toHaveBeenCalledTimes(1);
      expect(mockPlaidAccountModel.create).toHaveBeenCalledWith(
        mockDb,
        expect.objectContaining({ plaidItemId: "pitm_1", accountId: "acc_2" }),
      );
      expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
      expect(result).toEqual({
        success: true,
        addedCount: 1,
        removedCount: 0,
      });
    });

    it("deletes rows for accounts Plaid no longer shares", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([remoteAccount("acc_1")]);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([
        localAccount("acc_1"),
        localAccount("acc_2"),
      ]);

      const result = await service.reconcileItemAccounts(
        systemIdentity("user_owner"),
        "pitm_1",
        "owner/ledger",
      );

      expect(mockPlaidAccountModel.delete).toHaveBeenCalledTimes(1);
      expect(mockPlaidAccountModel.delete).toHaveBeenCalledWith(
        mockDb,
        "pacc_acc_2",
      );
      expect(mockPlaidAccountModel.create).not.toHaveBeenCalled();
      expect(result).toEqual({
        success: true,
        addedCount: 0,
        removedCount: 1,
        removedAccounts: [
          expect.objectContaining({
            accountId: "acc_2",
            accountName: "Account acc_2",
          }),
        ],
      });
    });

    it("writes nothing when both sides already agree", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([
        remoteAccount("acc_1"),
        remoteAccount("acc_2"),
      ]);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([
        localAccount("acc_1"),
        localAccount("acc_2"),
      ]);

      const result = await service.reconcileItemAccounts(
        systemIdentity("user_owner"),
        "pitm_1",
        "owner/ledger",
      );

      expect(mockPlaidAccountModel.create).not.toHaveBeenCalled();
      expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
      expect(mockPlaidAccountModel.update).not.toHaveBeenCalled();
      expect(result).toEqual({
        success: true,
        addedCount: 0,
        removedCount: 0,
      });
    });

    it("refuses to delete anything when Plaid returns no accounts", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([]);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([
        localAccount("acc_1"),
        localAccount("acc_2"),
      ]);

      await expect(
        service.reconcileItemAccounts(
          systemIdentity("user_owner"),
          "pitm_1",
          "owner/ledger",
        ),
      ).rejects.toThrow(BadUserInputError);

      expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it("allows an empty response when nothing is stored yet", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([]);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([]);

      const result = await service.reconcileItemAccounts(
        systemIdentity("user_owner"),
        "pitm_1",
        "owner/ledger",
      );

      expect(result).toEqual({
        success: true,
        addedCount: 0,
        removedCount: 0,
      });
    });

    it("converts a failing accounts read into a user-facing error", async () => {
      mockPlaidClient.getAccounts.mockRejectedValue(
        new Error("ITEM_LOGIN_REQUIRED"),
      );
      mockPlaidAccountModel.getByItemId.mockResolvedValue([]);

      await expect(
        service.reconcileItemAccounts(
          systemIdentity("user_owner"),
          "pitm_1",
          "owner/ledger",
        ),
      ).rejects.toThrow(BadUserInputError);

      expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
      expect(mockPlaidAccountModel.create).not.toHaveBeenCalled();
    });

    it("rejects a read-only collaborator", async () => {
      mockAssertLedgerAccess.mockResolvedValue({
        permission: "read",
        ledgerOwnerId: "user_owner",
        ledgerRepoId: 42,
      });

      await expect(
        service.reconcileItemAccounts(
          systemIdentity("user_reader"),
          "pitm_1",
          "owner/ledger",
        ),
      ).rejects.toThrow(ForbiddenError);

      expect(mockPlaidClient.getAccounts).not.toHaveBeenCalled();
    });

    it("rejects an item belonging to a different ledger", async () => {
      mockPlaidItemModel.getById.mockResolvedValue(
        makeItem({ ledgerRepoId: 99 }),
      );

      await expect(
        service.reconcileItemAccounts(
          systemIdentity("user_owner"),
          "pitm_1",
          "owner/ledger",
        ),
      ).rejects.toThrow(BadUserInputError);

      expect(mockPlaidClient.getAccounts).not.toHaveBeenCalled();
    });

    it("runs AI mapping for newly created accounts only", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([
        remoteAccount("acc_1"),
        remoteAccount("acc_2"),
      ]);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([
        localAccount("acc_1"),
      ]);
      (mockSuggestAccountMappingLLM as jest.Mock).mockImplementation(
        answering(0, {
          suggestions: [
            { accountId: "pacc_acc_2", suggestedAccount: "Assets:New" },
          ],
        }),
      );

      await service.reconcileItemAccounts(
        systemIdentity("user_owner"),
        "pitm_1",
        "owner/ledger",
      );

      expect(mockSuggestAccountMappingLLM).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          institutionName: "Test Bank",
          accounts: [expect.objectContaining({ accountId: "pacc_acc_2" })],
        }),
      );
      expect(mockPlaidAccountModel.update).toHaveBeenCalledWith(
        mockDb,
        "pacc_acc_2",
        { ledgerAccount: "Assets:New" },
      );
    });

    it("skips AI mapping when nothing was created", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([remoteAccount("acc_1")]);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([
        localAccount("acc_1"),
        localAccount("acc_2"),
      ]);

      await service.reconcileItemAccounts(
        systemIdentity("user_owner"),
        "pitm_1",
        "owner/ledger",
      );

      expect(mockSuggestAccountMappingLLM).not.toHaveBeenCalled();
    });

    it("still succeeds when AI mapping fails", async () => {
      mockPlaidClient.getAccounts.mockResolvedValue([remoteAccount("acc_1")]);
      mockPlaidAccountModel.getByItemId.mockResolvedValue([]);
      (mockSuggestAccountMappingLLM as jest.Mock).mockRejectedValue(
        new Error("llm down"),
      );

      const result = await service.reconcileItemAccounts(
        systemIdentity("user_owner"),
        "pitm_1",
        "owner/ledger",
      );

      expect(result).toEqual({
        success: true,
        addedCount: 1,
        removedCount: 0,
      });
    });
  });

  describe("a suggestion the fallback provider answers", () => {
    /** The model the fallback provider reports it ran (config asks for `gpt-4o`). */
    const FALLBACK_MODEL = "gpt-4o-2024-08-06";

    /** One OpenAI Responses API reply whose text is `output`, as JSON unless it is text. */
    const fallbackReply = (
      output: unknown,
      usage: { input_tokens: number; output_tokens: number },
    ) =>
      Response.json({
        id: "resp_fixture",
        object: "response",
        created_at: 0,
        status: "completed",
        model: FALLBACK_MODEL,
        output: [
          {
            type: "message",
            id: "msg_fixture",
            status: "completed",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text:
                  typeof output === "string" ? output : JSON.stringify(output),
                annotations: [],
              },
            ],
          },
        ],
        usage: {
          ...usage,
          total_tokens: usage.input_tokens + usage.output_tokens,
        },
      });

    let priorKeys: { anthropic: string; openai: string };
    let modelRequests: string[];
    let fetchSpy: jest.SpiedFunction<typeof fetch>;
    beforeEach(() => {
      // The fallback model takes its keys from config when the service is built.
      priorKeys = {
        anthropic: config.anthropic.apiKey,
        openai: config.openai.apiKey,
      };
      config.anthropic.apiKey = "fixture";
      config.openai.apiKey = "fixture";
      service = new PlaidItemService(
        mockPlaidClient,
        mockFavaClientFactory,
        mockModels,
        mockDb,
        mockAuthorization,
        mockAiAllowance,
      );
      jest
        .mocked(categorizeTransactions)
        .mockImplementation(
          jest.requireActual<
            typeof import("@/features/llm/utils/categorize-transactions")
          >("@/features/llm/utils/categorize-transactions")
            .categorizeTransactions,
        );
      jest
        .mocked(mockSuggestAccountMappingLLM)
        .mockImplementation(
          jest.requireActual<
            typeof import("@/features/llm/utils/suggest-account-mapping")
          >("@/features/llm/utils/suggest-account-mapping")
            .suggestAccountMapping,
        );
      mockFavaClientFactory.getPublicApiClient = jest.fn().mockResolvedValue({
        reports: {
          getLedgerAccounts: jest.fn().mockResolvedValue({
            data: {
              success: true,
              data: { "Expenses:Food:Coffee": { close_date: null } },
            },
          }),
          getLedgerPlugins: jest
            .fn()
            .mockResolvedValue({ data: { success: true, data: [] } }),
        },
      });
      modelRequests = [];
      // The primary (Anthropic) is overloaded; the fallback (OpenAI) answers.
      fetchSpy = jest
        .spyOn(global, "fetch")
        .mockImplementation(async (input, init) => {
          const url = String(input);
          if (url.endsWith("/messages")) {
            modelRequests.push("primary");
            return Response.json(
              {
                type: "error",
                error: { type: "overloaded_error", message: "Overloaded" },
              },
              { status: 529 },
            );
          }
          if (url.endsWith("/responses")) {
            modelRequests.push("fallback");
            // Only the categorization schema has a rowIndex.
            return String(init?.body).includes("rowIndex")
              ? fallbackReply(
                  {
                    suggestions: [
                      {
                        rowIndex: 0,
                        targetAccount: "Expenses:Food:Coffee",
                        confidence: 0.9,
                        reasoning: "A coffee shop purchase.",
                      },
                    ],
                  },
                  { input_tokens: 500, output_tokens: 40 },
                )
              : fallbackReply(
                  {
                    suggestions: [
                      {
                        accountId: "pacc_1",
                        suggestedAccount: "Assets:Wise:USD",
                        confidence: 0.9,
                        reasoning: "A Wise USD balance.",
                      },
                    ],
                  },
                  { input_tokens: 200, output_tokens: 30 },
                );
          }
          throw new Error(`unexpected request to ${url}`);
        });
    });
    afterEach(() => {
      config.anthropic.apiKey = priorKeys.anthropic;
      config.openai.apiKey = priorKeys.openai;
      fetchSpy.mockRestore();
      jest.mocked(categorizeTransactions).mockReset();
      jest.mocked(mockSuggestAccountMappingLLM).mockReset();
    });

    it("records a category batch against the fallback's model, as it reports it", async () => {
      mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId.mockResolvedValue(
        [{ id: "pacc_1", accountName: "Checking", institutionName: "Bank" }],
      );
      mockPlaidTransactionModel.getUnsyncedByAccountIds.mockResolvedValue([
        {
          id: "ptxn_0",
          plaidAccountId: "pacc_1",
          transactionId: "plaid_tx_0",
          date: new Date("2026-12-04T00:00:00Z"),
          amount: "4.50",
          merchantName: "Corner Cafe",
          name: "CORNER CAFE",
          isPending: false,
          syncedToLedger: false,
          createdAt: new Date("2026-12-04T00:00:00Z"),
        },
      ]);
      mockAiAllowance.reserve.mockResolvedValueOnce(RESERVATION);

      await expect(
        service.suggestCategories(
          systemIdentity("user_owner"),
          "owner/ledger",
          undefined,
        ),
      ).resolves.toMatchObject([
        { transactionId: "plaid_tx_0", targetAccount: "Expenses:Food:Coffee" },
      ]);

      expect(modelRequests).toEqual(["primary", "fallback"]);
      expect(mockAiAllowance.settle).toHaveBeenCalledWith(
        "user_owner",
        {
          ...RESERVATION,
          surface: "bankSuggestCategories",
          model: FALLBACK_MODEL,
        },
        540,
      );
    });

    it("records an account mapping against the fallback's model, as it reports it", async () => {
      mockPlaidItemModel.getById.mockResolvedValue(
        makeItem({ institutionName: "Wise (US)" }),
      );
      mockPlaidAccountModel.getByItemId.mockResolvedValue([
        { id: "pacc_1", accountName: "USD account", accountType: "depository" },
      ]);
      mockAiAllowance.reserve.mockResolvedValueOnce(RESERVATION);

      await expect(
        service.suggestAccountMapping(
          systemIdentity("user_owner"),
          "owner/ledger",
          "pitm_1",
        ),
      ).resolves.toMatchObject([
        { accountId: "pacc_1", suggestedAccount: "Assets:Wise:USD" },
      ]);

      expect(modelRequests).toEqual(["primary", "fallback"]);
      expect(mockAiAllowance.settle).toHaveBeenCalledWith(
        "user_owner",
        {
          ...RESERVATION,
          surface: "bankAccountMapping",
          model: FALLBACK_MODEL,
        },
        230,
      );
    });

    describe("that cannot be used", () => {
      /** The fallback answers every request with words, not suggestions. */
      const answersProse = () => {
        const answer = fetchSpy.getMockImplementation()!;
        fetchSpy.mockImplementation(async (input, init) =>
          String(input).endsWith("/responses")
            ? fallbackReply("I cannot help with that.", {
                input_tokens: 8_000,
                output_tokens: 20,
              })
            : answer(input, init),
        );
      };
      const CHARGED = {
        category: "SERVICE_UNAVAILABLE",
        message: expect.stringContaining(
          "This attempt used part of this month's AI allowance.",
        ),
      };
      const expectCharged = (surface: string) =>
        expect(mockAiAllowance.settle.mock.calls).toEqual([
          [
            "user_owner",
            { ...RESERVATION, surface, model: FALLBACK_MODEL },
            8_020,
          ],
        ]);

      beforeEach(() => {
        mockAiAllowance.reserve.mockResolvedValueOnce(RESERVATION);
        mockPlaidItemModel.getById.mockResolvedValue(makeItem());
        mockPlaidAccountModel.getByItemId.mockResolvedValue([
          {
            id: "pacc_1",
            accountName: "USD account",
            accountType: "depository",
          },
        ]);
        answersProse();
      });

      it("charges a category batch what the provider reported, and says so", async () => {
        mockPlaidAccountModel.getEnabledByLedgerRepoIdAndUserId.mockResolvedValue(
          [{ id: "pacc_1", accountName: "Checking", institutionName: "Bank" }],
        );
        mockPlaidTransactionModel.getUnsyncedByAccountIds.mockResolvedValue([
          {
            id: "ptxn_0",
            plaidAccountId: "pacc_1",
            transactionId: "plaid_tx_0",
            date: new Date("2026-12-04T00:00:00Z"),
            amount: "4.50",
            merchantName: "Corner Cafe",
            name: "CORNER CAFE",
          },
        ]);

        await expect(
          service.suggestCategories(
            systemIdentity("user_owner"),
            "owner/ledger",
            undefined,
          ),
        ).rejects.toMatchObject(CHARGED);
        expectCharged("bankSuggestCategories");
      });

      it("charges an account mapping what the provider reported, and says so", async () => {
        await expect(
          service.suggestAccountMapping(
            systemIdentity("user_owner"),
            "owner/ledger",
            "pitm_1",
          ),
        ).rejects.toMatchObject(CHARGED);
        expectCharged("bankAccountMapping");
      });

      it("still links the bank, its accounts unmapped and the mapping charged", async () => {
        mockAssertLedgerAccess.mockResolvedValue({
          ledgerRepoId: 42,
          accessLevel: "owner",
        });
        mockPlaidClient.getAccounts.mockResolvedValue([
          { accountId: "ext_acc_1", name: "USD account", type: "depository" },
        ]);
        mockPlaidItemModel.create.mockResolvedValue(makeItem());
        mockPlaidAccountModel.create.mockResolvedValue({
          id: "pacc_1",
          accountName: "USD account",
          accountType: "depository",
        });

        await expect(
          service.exchangePublicToken(
            systemIdentity("user_owner"),
            "owner/ledger",
            "public-token",
          ),
        ).resolves.toMatchObject({ id: "pitm_1" });
        expect(mockPlaidAccountModel.update).not.toHaveBeenCalled();
        expectCharged("bankAccountMapping");
      });
    });
  });
});
