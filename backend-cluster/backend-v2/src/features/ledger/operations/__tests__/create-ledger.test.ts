import "reflect-metadata";
import { createLedger, CreateLedgerParams } from "../create-ledger";
import { AppConfig } from "@/config/config";
import { FavaApiError, LedgerCreate } from "@/foundation/fava";
import { getUserTier } from "@/features/stripe/operations/get-user-tier";
import { SubscriptionTier } from "@/features/stripe/service/stripe";
import {
  ConflictError,
  NotFoundError,
  ResourceLimitReachedError,
  ServiceUnavailableError,
  UnauthenticatedError,
} from "@/shared/errors";

// Mock the cross-service tier operation; the pure getTierLimits runs for real.
jest.mock("@/features/stripe/operations/get-user-tier");

const mockGetUserTier = getUserTier as jest.Mock;

describe("createLedger operation", () => {
  let deps: Omit<CreateLedgerParams, "ledgerCreate" | "userId">;
  let mockFavaApiClient: {
    ledgers: {
      createLedger: jest.Mock;
      listUserLedgers: jest.Mock;
    };
  };
  let mockUserModel: { getById: jest.Mock };
  const userId = "user-123";

  const createValidLedgerInput = (): LedgerCreate => ({
    name: "New Ledger",
    description: "Test ledger",
    private: false,
    files: {},
  });

  beforeEach(() => {
    jest.clearAllMocks();

    // Default: FREE tier (maxLedgers: 1 via real getTierLimits)
    mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);

    mockFavaApiClient = {
      ledgers: {
        createLedger: jest.fn(),
        listUserLedgers: jest.fn(),
      },
    };

    mockUserModel = {
      getById: jest.fn().mockResolvedValue({
        _id: "user-123",
        ledger_username: "testuser",
        ledger_password: "test-password",
      }),
    };

    deps = {
      favaApiClient: mockFavaApiClient as any,
      models: { user: mockUserModel } as any,
      postgresDb: {} as any,
      stripe: {} as any,
      stores: {} as any,
      config: {
        gitea: {
          hostname: "gitea.example.com",
          httpPort: 3000,
          sshPort: 2222,
        },
      } as unknown as AppConfig,
    };
  });

  describe("createLedger", () => {
    it("should create ledger successfully when under tier limit", async () => {
      const mockCreatedLedger = {
        data: {
          success: true,
          data: {
            id: 1,
            name: "new-ledger",
            full_name: "testuser/new-ledger",
            description: "Test ledger",
            private: false,
            empty: true,
            size: 0,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-01T00:00:00Z",
            permissions: {
              admin: true,
              pull: true,
              push: true,
            },
          },
        },
      };

      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockFavaApiClient.ledgers.createLedger.mockResolvedValue(
        mockCreatedLedger,
      );

      const input = createValidLedgerInput();
      const result = await createLedger({
        ...deps,
        ledgerCreate: input,
        userId,
      });

      expect(result.name).toBe("new-ledger");
      expect(result.fullName).toBe("testuser/new-ledger");
      expect(result.description).toBe("Test ledger");
      expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledWith(
        input,
      );
      // The limit comes from every plan source, a store plan included.
      expect(getUserTier).toHaveBeenCalledWith({
        stripe: deps.stripe,
        stores: deps.stores,
        userId,
      });
    });

    it("should throw error when list ledgers fails", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: { success: false, data: null },
      });

      await expect(
        createLedger({
          ...deps,
          ledgerCreate: createValidLedgerInput(),
          userId,
        }),
      ).rejects.toThrow(ServiceUnavailableError);
    });

    it("should preserve an authentication failure while listing ledgers", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockRejectedValue(
        new FavaApiError("Missing authorization header", 401, {
          success: false,
          error: "Missing authorization header",
        }),
      );

      await expect(
        createLedger({
          ...deps,
          ledgerCreate: createValidLedgerInput(),
          userId,
        }),
      ).rejects.toThrow(UnauthenticatedError);
    });

    it("should throw error when user not found", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockUserModel.getById.mockResolvedValue(null);

      await expect(
        createLedger({
          ...deps,
          ledgerCreate: createValidLedgerInput(),
          userId,
        }),
      ).rejects.toThrow(NotFoundError);
      await expect(
        createLedger({
          ...deps,
          ledgerCreate: createValidLedgerInput(),
          userId,
        }),
      ).rejects.toThrow(/User.*not found/);
    });

    it("should throw error when tier limit is exceeded", async () => {
      // FREE tier allows 1 ledger; user already has 1
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: {
          success: true,
          data: [{ name: "existing-ledger", full_name: "testuser/existing" }],
        },
      });

      await expect(
        createLedger({
          ...deps,
          ledgerCreate: createValidLedgerInput(),
          userId,
        }),
      ).rejects.toThrow(ResourceLimitReachedError);
    });

    it("should throw error when create ledger API fails", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockFavaApiClient.ledgers.createLedger.mockResolvedValue({
        data: { success: false, data: null },
      });

      await expect(
        createLedger({
          ...deps,
          ledgerCreate: createValidLedgerInput(),
          userId,
        }),
      ).rejects.toThrow(ServiceUnavailableError);
    });

    it("should translate a duplicate ledger name into a structured conflict", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockFavaApiClient.ledgers.createLedger.mockRejectedValue(
        new FavaApiError(
          "A ledger with the name 'existing-ledger' already exists.",
          400,
          {
            success: false,
            error:
              "A ledger with the name 'existing-ledger' already exists. Please choose a different name.",
          },
        ),
      );

      try {
        await createLedger({
          ...deps,
          ledgerCreate: createValidLedgerInput(),
          userId,
        });
        fail("Expected error to be thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(ConflictError);
        const conflict = error as ConflictError;
        expect(conflict.category).toBe("CONFLICT");
        expect(conflict.metadata).toEqual({
          resource: "Ledger",
          reason: "Name already exists",
          reasonCode: "LEDGER_NAME_ALREADY_EXISTS",
          field: "name",
          hint: expect.stringContaining("different ledger name"),
        });
      }
    });

    it("should recognize the ledger service's machine-readable duplicate code", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockFavaApiClient.ledgers.createLedger.mockRejectedValue(
        new FavaApiError("Ledger name conflict", 400, {
          success: false,
          error: "Ledger name conflict",
          code: "ledger_name_already_exists",
        }),
      );

      await expect(
        createLedger({
          ...deps,
          ledgerCreate: createValidLedgerInput(),
          userId,
        }),
      ).rejects.toMatchObject({
        category: "CONFLICT",
        metadata: {
          reasonCode: "LEDGER_NAME_ALREADY_EXISTS",
          field: "name",
        },
      });
    });

    it("counts the owner's own ledger list, asked for by username", async () => {
      // GROWTH tier (maxLedgers: 20) so 1 own ledger is under the limit
      mockGetUserTier.mockResolvedValue(SubscriptionTier.GROWTH);

      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: {
          success: true,
          data: [{ name: "ledger1", full_name: "testuser/ledger1" }],
        },
      });
      mockFavaApiClient.ledgers.createLedger.mockResolvedValue({
        data: {
          success: true,
          data: {
            id: 2,
            name: "new-ledger",
            full_name: "testuser/new-ledger",
            description: "Test ledger",
            private: false,
            empty: true,
            size: 0,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-01T00:00:00Z",
            permissions: { admin: true, pull: true, push: true },
          },
        },
      });

      await createLedger({
        ...deps,
        ledgerCreate: createValidLedgerInput(),
        userId,
      });

      expect(mockFavaApiClient.ledgers.listUserLedgers).toHaveBeenCalledWith(
        "testuser",
        { page: 1, limit: 50 },
        {},
      );
      expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalled();
    });

    it("should throw resource limit error with correct metadata", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: {
          success: true,
          data: [{ name: "existing-ledger", full_name: "testuser/existing" }],
        },
      });

      try {
        await createLedger({
          ...deps,
          ledgerCreate: createValidLedgerInput(),
          userId,
        });
        fail("Expected error to be thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(ResourceLimitReachedError);

        const domainError = error as ResourceLimitReachedError;
        expect(domainError.metadata).toEqual({
          resource: "Ledger",
          limit: 1,
          current: 1,
          limitOwner: "REQUESTER",
          tier: "FREE",
        });
        expect(domainError.category).toBe("RESOURCE_LIMIT_REACHED");
      }
    });
  });

  // PRFAQ005 question 21 item 6: the count read only the first 10 repositories
  // the ledger service listed, so Growth's 20 and Organization's 500 never fired.
  describe("ledger limit across every listed page", () => {
    const repo = (fullName: string) => ({ full_name: fullName });
    /** The owner's own list as Gitea pages it, 50 per page. */
    const pages = (owned: number) => {
      const all = Array.from({ length: owned }, (_, i) =>
        repo(`testuser/books-${i}`),
      );
      mockFavaApiClient.ledgers.listUserLedgers.mockImplementation(
        (_owner: string, { page, limit }: { page: number; limit: number }) =>
          Promise.resolve({
            data: {
              success: true,
              data: all.slice((page - 1) * limit, page * limit),
            },
          }),
      );
    };
    const created = () =>
      mockFavaApiClient.ledgers.createLedger.mockResolvedValue({
        data: {
          success: true,
          data: { full_name: "testuser/new", name: "new" },
        },
      });

    it.each([
      [SubscriptionTier.PREMIUM, 5],
      [SubscriptionTier.GROWTH, 20],
      [SubscriptionTier.ORGANIZATION, 500],
    ])(
      "refuses a %s owner at %i owned ledgers, however many pages they span",
      async (tier, max) => {
        mockGetUserTier.mockResolvedValue(tier);
        pages(max);

        await expect(
          createLedger({
            ...deps,
            ledgerCreate: createValidLedgerInput(),
            userId,
          }),
        ).rejects.toMatchObject({
          category: "RESOURCE_LIMIT_REACHED",
          metadata: { resource: "Ledger", limit: max, current: max },
          // Names the plan the user is on, not "Premium" for everyone.
          message: expect.stringContaining(
            `Your ${tier.charAt(0)}${tier.slice(1).toLowerCase()} plan allows ${max} ledgers, and you own ${max}.`,
          ),
        });
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
      },
    );

    it("lets an Organization owner under the limit create, reading past the first page", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.ORGANIZATION);
      pages(55);
      created();

      await createLedger({
        ...deps,
        ledgerCreate: createValidLedgerInput(),
        userId,
      });

      expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(1);
      expect(mockFavaApiClient.ledgers.listUserLedgers).toHaveBeenCalledWith(
        "testuser",
        { page: 2, limit: 50 },
        {},
      );
    });

    it("states the limit truthfully when a downgrade left more ledgers than it allows", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);
      pages(3);

      await expect(
        createLedger({
          ...deps,
          ledgerCreate: createValidLedgerInput(),
          userId,
        }),
      ).rejects.toMatchObject({
        message:
          "Your Free plan allows 1 ledger, and you own 3. Upgrade for more, or delete one you no longer need.",
      });
    });

    it("never refuses an unlimited Enterprise owner, and does not list to find out", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.ENTERPRISE);
      created();

      await createLedger({
        ...deps,
        ledgerCreate: createValidLedgerInput(),
        userId,
      });

      expect(mockFavaApiClient.ledgers.listUserLedgers).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(1);
    });

    it("keeps the mobile app exempt from the ledger limit", async () => {
      pages(5);
      created();

      await createLedger({
        ...deps,
        ledgerCreate: createValidLedgerInput(),
        userId,
        platform: "mobile",
      });

      expect(mockGetUserTier).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.listUserLedgers).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(1);
    });
  });
});
