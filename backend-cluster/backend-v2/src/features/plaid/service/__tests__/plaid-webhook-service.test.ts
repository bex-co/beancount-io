import { PlaidWebhookService } from "../plaid-webhook-service";
import type { IPlaidSyncService } from "../plaid-sync-service";
import { ForbiddenError, InternalServerError } from "@/shared/errors";
import { BankLoginRequiredError } from "../../utils/plaid-error";

const mockWebhookEventCreate = jest.fn();
jest.mock("@/features/plaid/data/plaid-webhook-event-model", () => ({
  PlaidWebhookEventPostgresModel: jest.fn().mockImplementation(() => ({
    create: mockWebhookEventCreate,
  })),
}));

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

const mockPlaidItemModel = {
  getByItemId: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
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
  getByAccountId: jest.fn(),
  delete: jest.fn(),
  deleteForItem: jest.fn(async (db, id) => {
    await mockPlaidAccountModel.delete(db, id);
    return true;
  }),
};

const mockModels = {
  plaidItem: mockPlaidItemModel,
  plaidAccount: mockPlaidAccountModel,
} as any;
const mockDb = {} as any;
const mockAuthorization = {
  authorizeOrThrow: jest.fn().mockResolvedValue({ allowed: true }),
};

function buildMockSyncService(): jest.Mocked<IPlaidSyncService> {
  return {
    syncItemTransactions: jest.fn(),
    syncItemTransactionsInBackground: jest.fn(),
    getBankError: jest.fn().mockResolvedValue({
      errorCode: "ITEM_LOGIN_REQUIRED",
      errorMessage: "Login required",
    }),
    getUnsyncedTransactionsForCategorization: jest.fn(),
    submitTransactionsToLedger: jest.fn(),
    deleteTransactions: jest.fn(),
  };
}

describe("PlaidWebhookService", () => {
  let webhookService: PlaidWebhookService;
  let mockSyncService: jest.Mocked<IPlaidSyncService>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSyncService = buildMockSyncService();
    mockSyncService.syncItemTransactionsInBackground.mockResolvedValue({
      success: true,
      transactionsFetched: 0,
      transactionsAdded: 0,
      transactionsModified: 0,
      transactionsRemoved: 0,
    });
    webhookService = new PlaidWebhookService(
      mockModels,
      mockDb,
      mockSyncService,
      {
        getAdminClient: () => ({
          admin: {
            getLedgerByRepoId: jest.fn().mockResolvedValue({
              data: {
                success: true,
                data: { id: 42, full_name: "owner/ledger" },
              },
            }),
          },
        }),
      } as never,
      mockAuthorization as never,
    );
  });

  describe("handleEvent - TRANSACTIONS webhooks", () => {
    const mockItem = { id: "pitm_1", userId: "user_1", ledgerRepoId: 42 };

    beforeEach(() => {
      mockPlaidItemModel.getByItemId.mockResolvedValue(mockItem);
    });

    it("should trigger sync for SYNC_UPDATES_AVAILABLE", async () => {
      await webhookService.handleEvent({
        webhook_type: "TRANSACTIONS",
        webhook_code: "SYNC_UPDATES_AVAILABLE",
        item_id: "plaid-item-ext-id",
      });

      expect(mockPlaidItemModel.getByItemId).toHaveBeenCalledWith(
        mockDb,
        "plaid-item-ext-id",
      );
      // syncItemTransactions is fire-and-forget; flush all pending microtasks
      await new Promise((resolve) => setImmediate(resolve));
      expect(
        mockSyncService.syncItemTransactionsInBackground,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ userId: "user_1" }),
        "pitm_1",
      );
    });

    it("should trigger sync for DEFAULT_UPDATE", async () => {
      await webhookService.handleEvent({
        webhook_type: "TRANSACTIONS",
        webhook_code: "DEFAULT_UPDATE",
        item_id: "plaid-item-ext-id",
      });

      await new Promise((resolve) => setImmediate(resolve));
      expect(
        mockSyncService.syncItemTransactionsInBackground,
      ).toHaveBeenCalled();
    });

    it("should trigger sync for TRANSACTIONS_REMOVED", async () => {
      await webhookService.handleEvent({
        webhook_type: "TRANSACTIONS",
        webhook_code: "TRANSACTIONS_REMOVED",
        item_id: "plaid-item-ext-id",
      });

      await new Promise((resolve) => setImmediate(resolve));
      expect(
        mockSyncService.syncItemTransactionsInBackground,
      ).toHaveBeenCalled();
    });

    describe.each([
      "SYNC_UPDATES_AVAILABLE",
      "DEFAULT_UPDATE",
      "INITIAL_UPDATE",
      "HISTORICAL_UPDATE",
      "TRANSACTIONS_REMOVED",
    ])("%s", (webhook_code) => {
      const handle = () =>
        webhookService.handleEvent({
          webhook_type: "TRANSACTIONS",
          webhook_code,
          item_id: "plaid-item-ext-id",
        });

      it("fails when its sync fails, so that it is tried again", async () => {
        const failure = new InternalServerError("Transaction sync failed");
        mockSyncService.syncItemTransactionsInBackground.mockRejectedValue(
          failure,
        );
        await expect(handle()).rejects.toBe(failure);
      });

      it("is done when the bank needs its user to sign in again", async () => {
        mockSyncService.syncItemTransactionsInBackground.mockRejectedValue(
          new BankLoginRequiredError(),
        );
        await expect(handle()).resolves.toBeUndefined();
      });
    });

    it("should log warning for unknown TRANSACTIONS code", async () => {
      await webhookService.handleEvent({
        webhook_type: "TRANSACTIONS",
        webhook_code: "UNKNOWN_CODE",
        item_id: "plaid-item-ext-id",
      });

      expect(
        mockSyncService.syncItemTransactionsInBackground,
      ).not.toHaveBeenCalled();
    });
  });

  describe("handleEvent - ITEM webhooks", () => {
    const mockItem = { id: "pitm_1", userId: "user_1" };

    beforeEach(() => {
      mockPlaidItemModel.getByItemId.mockResolvedValue(mockItem);
      mockPlaidItemModel.update.mockResolvedValue(undefined);
      mockPlaidItemModel.delete.mockResolvedValue(undefined);
    });

    it("should update item status with error for ITEM/ERROR", async () => {
      await webhookService.handleEvent({
        webhook_type: "ITEM",
        webhook_code: "ERROR",
        item_id: "plaid-item-ext-id",
        rawBody: JSON.stringify({
          error: {
            error_code: "ITEM_LOGIN_REQUIRED",
            error_message: "Login required",
          },
        }),
      });

      expect(mockPlaidItemModel.update).toHaveBeenCalledWith(
        mockDb,
        "pitm_1",
        expect.objectContaining({
          status: "requires_reauth",
          errorCode: "ITEM_LOGIN_REQUIRED",
        }),
      );
    });

    it("performs no item mutation when background authorization denies", async () => {
      mockAuthorization.authorizeOrThrow.mockRejectedValueOnce(
        new ForbiddenError("Forbidden"),
      );

      await expect(
        webhookService.handleEvent({
          webhook_type: "ITEM",
          webhook_code: "USER_PERMISSION_REVOKED",
          item_id: "plaid-item-ext-id",
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);

      expect(mockPlaidItemModel.updateForBinding).not.toHaveBeenCalled();
      expect(mockPlaidItemModel.deleteForBinding).not.toHaveBeenCalled();
      expect(mockPlaidAccountModel.deleteForItem).not.toHaveBeenCalled();
    });

    // Against a real decision: `plaid-revoked-access.integration.test.ts`.
    it.each([
      ["ERROR", "bank.webhook.item.apply"],
      ["ITEM_LOGIN_REQUIRED", "bank.webhook.item.apply"],
      ["PENDING_DISCONNECT", "bank.webhook.item.apply"],
      ["LOGIN_REPAIRED", "bank.webhook.item.apply"],
      ["USER_PERMISSION_REVOKED", "bank.webhook.access.revoke"],
      ["USER_ACCOUNT_REVOKED", "bank.webhook.access.revoke"],
    ])("%s has to be allowed as %s", async (webhook_code, action) => {
      await webhookService.handleEvent({
        webhook_type: "ITEM",
        webhook_code,
        item_id: "plaid-item-ext-id",
      });

      expect(mockAuthorization.authorizeOrThrow.mock.calls).toEqual([
        [expect.objectContaining({ action })],
      ]);
    });

    it("records PENDING_EXPIRATION and leaves the item's status", async () => {
      await webhookService.handleEvent({
        webhook_type: "ITEM",
        webhook_code: "PENDING_EXPIRATION",
        item_id: "plaid-item-ext-id",
      });

      expect(mockPlaidItemModel.update).toHaveBeenCalledWith(mockDb, "pitm_1", {
        errorCode: "PENDING_EXPIRATION",
        errorMessage: expect.stringContaining("still syncs"),
      });
    });

    it("should update item to active for LOGIN_REPAIRED", async () => {
      await webhookService.handleEvent({
        webhook_type: "ITEM",
        webhook_code: "LOGIN_REPAIRED",
        item_id: "plaid-item-ext-id",
      });

      expect(mockPlaidItemModel.update).toHaveBeenCalledWith(
        mockDb,
        "pitm_1",
        expect.objectContaining({
          status: "active",
          errorCode: null,
          errorMessage: null,
        }),
      );
    });

    it("queues one sync for LOGIN_REPAIRED, and none for a bank that is active", async () => {
      const repaired = () =>
        webhookService.handleEvent({
          webhook_type: "ITEM",
          webhook_code: "LOGIN_REPAIRED",
          item_id: "plaid-item-ext-id",
        });
      const waiting = { ...mockItem, itemId: "plaid-item-ext-id" };
      mockPlaidItemModel.getByItemId
        .mockResolvedValueOnce({ ...waiting, status: "requires_reauth" })
        .mockResolvedValueOnce({ ...waiting, status: "active" });

      await repaired();
      await repaired();

      expect(mockWebhookEventCreate).toHaveBeenCalledTimes(1);
      const [, queued] = mockWebhookEventCreate.mock.calls[0];
      expect(queued).toMatchObject({ itemId: "plaid-item-ext-id" });
      await webhookService.handleEvent({
        webhook_type: queued.webhookType,
        webhook_code: queued.webhookCode,
        item_id: queued.itemId,
      });
      expect(
        mockSyncService.syncItemTransactionsInBackground,
      ).toHaveBeenCalledTimes(1);
    });

    it("should delete item for USER_PERMISSION_REVOKED", async () => {
      await webhookService.handleEvent({
        webhook_type: "ITEM",
        webhook_code: "USER_PERMISSION_REVOKED",
        item_id: "plaid-item-ext-id",
      });

      expect(mockPlaidItemModel.delete).toHaveBeenCalledWith(mockDb, "pitm_1");
      expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
    });

    describe("USER_ACCOUNT_REVOKED", () => {
      // This code is account-scoped. Deleting the Item would take every other
      // account under the same bank — and all of their transactions — with it,
      // so every case here asserts the Item survives.
      const revokedAccount = {
        id: "pacc_1",
        plaidItemId: "pitm_1",
        accountId: "acc_ext_1",
        accountName: "Plaid Checking",
        mask: "0000",
        ledgerAccount: "Assets:US:BofA:Checking",
      };

      function fireRevoked(rawBody?: string) {
        return webhookService.handleEvent({
          webhook_type: "ITEM",
          webhook_code: "USER_ACCOUNT_REVOKED",
          item_id: "plaid-item-ext-id",
          rawBody,
        });
      }

      it("deletes only the revoked account and leaves the Item intact", async () => {
        mockPlaidAccountModel.getByAccountId.mockResolvedValue(revokedAccount);

        await fireRevoked(JSON.stringify({ account_id: "acc_ext_1" }));

        expect(mockPlaidAccountModel.getByAccountId).toHaveBeenCalledWith(
          mockDb,
          "acc_ext_1",
        );
        expect(mockPlaidAccountModel.delete).toHaveBeenCalledWith(
          mockDb,
          "pacc_1",
        );
        expect(mockPlaidItemModel.delete).not.toHaveBeenCalled();
      });

      it("does nothing when the payload carries no account_id", async () => {
        await fireRevoked(JSON.stringify({ user_id: "usr_1" }));

        expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
        expect(mockPlaidItemModel.delete).not.toHaveBeenCalled();
      });

      it("does nothing when there is no rawBody at all", async () => {
        await fireRevoked(undefined);

        expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
        expect(mockPlaidItemModel.delete).not.toHaveBeenCalled();
      });

      it("does nothing when rawBody is malformed JSON", async () => {
        await fireRevoked("{not json");

        expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
        expect(mockPlaidItemModel.delete).not.toHaveBeenCalled();
      });

      it("is a no-op when the account is already gone", async () => {
        mockPlaidAccountModel.getByAccountId.mockResolvedValue(null);

        await expect(
          fireRevoked(JSON.stringify({ account_id: "acc_ext_1" })),
        ).resolves.toBeUndefined();

        expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
        expect(mockPlaidItemModel.delete).not.toHaveBeenCalled();
      });

      it("refuses to delete an account belonging to a different Item", async () => {
        mockPlaidAccountModel.getByAccountId.mockResolvedValue({
          ...revokedAccount,
          plaidItemId: "pitm_other",
        });

        await fireRevoked(JSON.stringify({ account_id: "acc_ext_1" }));

        expect(mockPlaidAccountModel.delete).not.toHaveBeenCalled();
        expect(mockPlaidItemModel.delete).not.toHaveBeenCalled();
      });
    });

    it("should log warning for unknown ITEM code", async () => {
      await webhookService.handleEvent({
        webhook_type: "ITEM",
        webhook_code: "SOME_UNKNOWN_CODE",
        item_id: "plaid-item-ext-id",
      });

      expect(mockPlaidItemModel.update).not.toHaveBeenCalled();
      expect(mockPlaidItemModel.delete).not.toHaveBeenCalled();
    });
  });

  describe("handleEvent - unknown webhook type", () => {
    it("should log warning for unknown type", async () => {
      await webhookService.handleEvent({
        webhook_type: "ASSETS",
        webhook_code: "PRODUCT_READY",
        item_id: "plaid-item-ext-id",
      });
      // Should not throw
    });
  });

  describe("handleEvent - unknown item_id", () => {
    it("should log warning and return early when item not found", async () => {
      mockPlaidItemModel.getByItemId.mockResolvedValue(null);

      await webhookService.handleEvent({
        webhook_type: "TRANSACTIONS",
        webhook_code: "SYNC_UPDATES_AVAILABLE",
        item_id: "unknown-item-id",
      });

      await new Promise((resolve) => setImmediate(resolve));
      expect(
        mockSyncService.syncItemTransactionsInBackground,
      ).not.toHaveBeenCalled();
    });
  });

  describe("recordEvent", () => {
    const input = {
      webhookType: "TRANSACTIONS",
      webhookCode: "SYNC_UPDATES_AVAILABLE",
      itemId: "plaid-item-ext-id",
      rawBody: "{}",
    };

    it("stores the event and returns it", async () => {
      mockWebhookEventCreate.mockResolvedValue({ id: "pwe_1" });

      await expect(webhookService.recordEvent(input)).resolves.toEqual({
        id: "pwe_1",
      });
      expect(mockWebhookEventCreate).toHaveBeenCalledWith(mockDb, input);
    });

    it("retries once when the first insert fails", async () => {
      mockWebhookEventCreate
        .mockRejectedValueOnce(new Error("connection reset"))
        .mockResolvedValueOnce({ id: "pwe_2" });

      await expect(webhookService.recordEvent(input)).resolves.toEqual({
        id: "pwe_2",
      });
      expect(mockWebhookEventCreate).toHaveBeenCalledTimes(2);
    });

    it("returns null when both attempts fail", async () => {
      mockWebhookEventCreate.mockRejectedValue(new Error("down"));

      await expect(webhookService.recordEvent(input)).resolves.toBeNull();
      expect(mockWebhookEventCreate).toHaveBeenCalledTimes(2);
    });
  });
});
