import "reflect-metadata";
import { LedgerWorkflow } from "../ledger-workflow";
import {
  ErrorCategory,
  InternalServerError,
  NotFoundError,
  BadUserInputError,
  ForbiddenError,
  OperationNotAllowedError,
  ServiceUnavailableError,
} from "@/shared/errors";
import { Ledger } from "@/features/ledger/api/resolvers/ledger-resolver.types";
import { LedgerTemplate } from "../ledger-workflow.types";
import {
  defaultLedgerTemplate,
  ledgerWithMultipleFilesTemplate,
} from "@/features/ledger/utils/ledger-template";
import {
  AUTHORIZATION_ACTIONS,
  ledgerResource,
  userResource,
} from "@/server/api/authorization";
import { FavaApiError } from "@/foundation/fava";
import { MAKE_PUBLIC_WARNING } from "@/features/ledger/utils/ledger-visibility";
import { logger } from "@/shared/logger";

jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: jest.fn().mockReturnValue("decrypted-access-token"),
}));

jest.mock("@/shared/logger", () => {
  const logger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    child: jest.fn(),
  };
  logger.child.mockReturnValue(logger);
  return { logger };
});

interface MockFavaApiClient {
  ledgers: {
    createLedger: jest.Mock;
    listLedgers: jest.Mock;
    listUserLedgers: jest.Mock;
    searchLedgers: jest.Mock;
    updateLedger: jest.Mock;
    deleteLedger: jest.Mock;
    getLedger: jest.Mock;
    createLedgerFile: jest.Mock;
    updateLedgerFile: jest.Mock;
    deleteLedgerFile: jest.Mock;
    getLedgerFile: jest.Mock;
    getLedgerDirContent: jest.Mock;
    getLedgerFilesContent: jest.Mock;
    changeLedgerFiles: jest.Mock;
  };
  reports: {
    getLedgerAttributes: jest.Mock;
    getLedgerOptions: jest.Mock;
    getLedgerFavaOptions: jest.Mock;
    getLedgerSourceFiles: jest.Mock;
    checkLedgerFiles: jest.Mock;
  };
}

const USER_ID = "user-123";
const IDENTITY = {
  userId: USER_ID,
  method: "session",
  scopes: new Set<string>(),
} as const;

const fixtureName = (n: number) => `ledger-${String(n).padStart(3, "0")}`;

/** `testuser/ledger-001` … `ledger-<count>`: name order, as Gitea lists them. */
function catalogFixture(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: fixtureName(i + 1),
    full_name: `testuser/${fixtureName(i + 1)}`,
    description: null,
    private: false,
    empty: false,
    size: 1,
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
  }));
}

/** Ledger ids `from` … `to` of {@link catalogFixture}, inclusive. */
const fixtureIds = (from: number, to: number) =>
  Array.from(
    { length: to - from + 1 },
    (_, i) => `testuser/${fixtureName(from + i)}`,
  );

type PageQuery = { page?: number | null; limit?: number | null };

/**
 * Serves a catalog the way the ledger service relays Gitea's lists: at most
 * 50 per page (API.MAX_RESPONSE_ITEMS), 30 when `limit` is omitted
 * (DEFAULT_PAGING_NUM), and page numbers below 1 read as page 1.
 */
function giteaPaged(ledgers: ReturnType<typeof catalogFixture>) {
  return ({ page, limit }: PageQuery = {}) => {
    const size = Math.min(limit && limit > 0 ? limit : 30, 50);
    const start = ((page && page > 0 ? page : 1) - 1) * size;
    return Promise.resolve({
      data: { success: true, data: ledgers.slice(start, start + size) },
    });
  };
}

/** {@link giteaPaged} behind `listUserLedgers(username, query)`. */
function ownedPaged(ledgers: ReturnType<typeof catalogFixture>) {
  const serve = giteaPaged(ledgers);
  return (_username: string, query: PageQuery) => serve(query);
}

const ids = (ledgers: { id: string }[]) => ledgers.map((ledger) => ledger.id);

describe("LedgerWorkflow", () => {
  let workflow: LedgerWorkflow;
  let mockFavaApiClient: MockFavaApiClient;
  let favaClientFactory: {
    getApiContext: jest.Mock;
    getPublicApiClient: jest.Mock;
    getAdminClient: jest.Mock;
  };
  /** The host's administrator, asked for a repository by its ID. */
  let getLedgerByRepoId: jest.Mock;
  let giteaClientFactory: { getUserApiClient: jest.Mock };
  let plaidClient: { removeItem: jest.Mock };
  let tiers: {
    stripe: { listSubscriptions: jest.Mock };
    stores: { grantedStoreTiers: jest.Mock };
  };
  let ledgerDataService: {
    getEntriesCountPerType: jest.Mock;
    getErrors?: jest.Mock;
  };
  let models: {
    user: { getById: jest.Mock };
    paidCustomer: {
      findByUserIdWithActivePeriod: jest.Mock;
      findByUserId: jest.Mock;
    };
    plaidItem: {
      getByLedgerRepoId: jest.Mock;
      deleteByLedgerRepoId: jest.Mock;
    };
    oauthGrant: { revokePinnedToLedger: jest.Mock };
    apiKey: { revokePinnedToLedger: jest.Mock };
    receiptCleanup: { record: jest.Mock };
  };
  const db = {};
  let authorization: { authorizeOrThrow: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();

    mockFavaApiClient = {
      ledgers: {
        createLedger: jest.fn(),
        listLedgers: jest.fn(),
        listUserLedgers: jest.fn(),
        searchLedgers: jest.fn(),
        updateLedger: jest.fn(),
        deleteLedger: jest.fn(),
        getLedger: jest.fn(),
        createLedgerFile: jest.fn(),
        updateLedgerFile: jest.fn(),
        deleteLedgerFile: jest.fn(),
        getLedgerFile: jest.fn(),
        getLedgerDirContent: jest.fn(),
        getLedgerFilesContent: jest.fn().mockResolvedValue({
          data: { success: true, data: [] },
        }),
        changeLedgerFiles: jest.fn(),
      },
      reports: {
        getLedgerAttributes: jest.fn(),
        getLedgerOptions: jest.fn(),
        getLedgerFavaOptions: jest.fn(),
        getLedgerSourceFiles: jest.fn(),
        // The ledger service's repository-free bean-check (w23-routine/048): clean
        // unless a test says otherwise.
        checkLedgerFiles: jest
          .fn()
          .mockResolvedValue({ data: { success: true, data: [] } }),
      },
    };

    getLedgerByRepoId = jest
      .fn()
      .mockResolvedValue({ data: { success: true, data: { id: 555 } } });
    favaClientFactory = {
      getApiContext: jest.fn().mockResolvedValue({
        favaApiClient: mockFavaApiClient,
        favaUser: { username: "testuser", password: "test-password" },
      }),
      getPublicApiClient: jest.fn().mockResolvedValue(mockFavaApiClient),
      getAdminClient: jest.fn(() => ({ admin: { getLedgerByRepoId } })),
    };
    giteaClientFactory = { getUserApiClient: jest.fn() };
    plaidClient = { removeItem: jest.fn().mockResolvedValue(undefined) };
    tiers = {
      stripe: { listSubscriptions: jest.fn().mockResolvedValue([]) },
      stores: { grantedStoreTiers: jest.fn().mockResolvedValue([]) },
    };
    ledgerDataService = { getEntriesCountPerType: jest.fn() };
    models = {
      user: {
        getById: jest.fn().mockResolvedValue({
          id: USER_ID,
          ledger_username: "testuser",
          ledger_password: "test-password",
        }),
      },
      paidCustomer: {
        findByUserIdWithActivePeriod: jest.fn().mockResolvedValue(null),
        findByUserId: jest.fn().mockResolvedValue([]),
      },
      plaidItem: {
        getByLedgerRepoId: jest.fn().mockResolvedValue([]),
        deleteByLedgerRepoId: jest.fn().mockResolvedValue(undefined),
      },
      oauthGrant: {
        revokePinnedToLedger: jest.fn().mockResolvedValue(undefined),
      },
      apiKey: {
        revokePinnedToLedger: jest.fn().mockResolvedValue(undefined),
      },
      receiptCleanup: { record: jest.fn().mockResolvedValue(undefined) },
    };
    authorization = {
      authorizeOrThrow: jest.fn().mockResolvedValue({ allowed: true }),
    };

    const config = { gitea: { hostName: "gitea", httpPort: 3000 } };

    workflow = new LedgerWorkflow(
      favaClientFactory as never,
      giteaClientFactory as never,
      plaidClient as never,
      tiers as never,
      ledgerDataService as never,
      models as never,
      db as never,
      config as never,
      authorization as never,
    );
  });

  describe("updateLedger", () => {
    const ledgerId = "testuser/test-ledger";

    it("authorizes before provisioning a Fava client", async () => {
      authorization.authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(
        workflow.updateLedger({
          identity: IDENTITY,
          ledgerId,
          input: { name: "new-name" },
        }),
      ).rejects.toThrow("denied");
      expect(authorization.authorizeOrThrow).toHaveBeenCalledWith({
        principal: IDENTITY,
        action: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_UPDATE,
        resource: ledgerResource(ledgerId),
      });
      expect(favaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.updateLedger).not.toHaveBeenCalled();
    });

    it("should update ledger with name change and return new ledger ID", async () => {
      mockFavaApiClient.ledgers.updateLedger.mockResolvedValue({
        data: {
          success: true,
          data: {
            id: 1,
            name: "my-new-ledger",
            full_name: "testuser/my-new-ledger",
            description: "Updated description",
            private: true,
            empty: false,
            size: 2048,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-02T00:00:00Z",
          },
        },
      });

      const result = await workflow.updateLedger({
        identity: IDENTITY,
        ledgerId,
        input: {
          name: "My New Ledger",
          description: "Updated description",
          private: true,
        },
      });

      expect(mockFavaApiClient.ledgers.updateLedger).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        {
          name: "My New Ledger",
          description: "Updated description",
          private: true,
        },
      );
      expect(result.id).toBe("testuser/my-new-ledger");
      expect(result.name).toBe("my-new-ledger");
      expect(result.fullName).toBe("testuser/my-new-ledger");
      expect(result.private).toBe(true);
    });

    it("should throw error when update fails", async () => {
      mockFavaApiClient.ledgers.updateLedger.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.updateLedger({
          identity: IDENTITY,
          ledgerId,
          input: { name: "New Name" },
        }),
      ).rejects.toThrow(InternalServerError);
    });

    it("should throw error when response data is null", async () => {
      mockFavaApiClient.ledgers.updateLedger.mockResolvedValue({
        data: { success: true, data: null },
      });

      await expect(
        workflow.updateLedger({
          identity: IDENTITY,
          ledgerId,
          input: { description: "Test" },
        }),
      ).rejects.toThrow(InternalServerError);
    });

    it("should correctly parse ledger ID and call API with owner and name", async () => {
      mockFavaApiClient.ledgers.updateLedger.mockResolvedValue({
        data: {
          success: true,
          data: {
            id: 2,
            name: "another-ledger",
            full_name: "anotheruser/another-ledger",
            description: null,
            private: false,
            empty: true,
            size: 0,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-01T00:00:00Z",
          },
        },
      });

      await workflow.updateLedger({
        identity: IDENTITY,
        ledgerId: "anotheruser/another-ledger",
        input: { description: "Test" },
      });

      expect(mockFavaApiClient.ledgers.updateLedger).toHaveBeenCalledWith(
        "anotheruser",
        "another-ledger",
        expect.any(Object),
      );
    });

    it("echoes dryRun:false and no preview on a commit", async () => {
      mockFavaApiClient.ledgers.updateLedger.mockResolvedValue({
        data: {
          success: true,
          data: {
            id: 3,
            name: "test-ledger",
            full_name: "testuser/test-ledger",
            description: "New description",
            private: true,
            empty: false,
            size: 100,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-02T00:00:00Z",
          },
        },
      });

      const result = await workflow.updateLedger({
        identity: IDENTITY,
        ledgerId,
        input: { description: "New description" },
      });

      expect(result.dryRun).toBe(false);
      expect(result.preview).toBeUndefined();
    });
  });

  describe("updateLedger preview (w23-routine/m13/t002)", () => {
    const ledgerId = "testuser/test-ledger";
    const currentLedger = {
      id: 1,
      name: "test-ledger",
      full_name: "testuser/test-ledger",
      description: "Old description",
      private: true,
      empty: false,
      size: 100,
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-01T00:00:00Z",
    };

    beforeEach(() => {
      mockFavaApiClient.ledgers.getLedger.mockResolvedValue({
        data: { success: true, data: currentLedger },
      });
    });

    it("renders the current→new diff and commits nothing", async () => {
      const result = await workflow.updateLedger({
        identity: IDENTITY,
        ledgerId,
        input: { name: "renamed", private: true, dryRun: true },
      });

      expect(mockFavaApiClient.ledgers.updateLedger).not.toHaveBeenCalled();
      expect(result.dryRun).toBe(true);
      expect(result.name).toBe("test-ledger");
      expect(result.preview).toMatchObject({
        name: { from: "test-ledger", to: "renamed" },
        private: { from: true, to: true },
      });
      expect(result.preview?.description).toBeUndefined();
    });

    it("warns unmissably on a flip to public", async () => {
      const result = await workflow.updateLedger({
        identity: IDENTITY,
        ledgerId,
        input: { private: false, dryRun: true },
      });

      expect(result.preview?.private).toEqual({ from: true, to: false });
      expect(result.preview?.warnings).toEqual([MAKE_PUBLIC_WARNING]);
    });

    it("authorizes before reading anything, like the commit", async () => {
      authorization.authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(
        workflow.updateLedger({
          identity: IDENTITY,
          ledgerId,
          input: { name: "renamed", dryRun: true },
        }),
      ).rejects.toThrow("denied");
      expect(mockFavaApiClient.ledgers.getLedger).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.updateLedger).not.toHaveBeenCalled();
    });
  });

  describe("createLedger", () => {
    it("authorizes before locking, quota reads, or ledger creation", async () => {
      authorization.authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(
        workflow.createLedger({
          identity: IDENTITY,
          input: { name: "new-ledger" },
        }),
      ).rejects.toThrow("denied");
      expect(authorization.authorizeOrThrow).toHaveBeenCalledWith({
        principal: IDENTITY,
        action: AUTHORIZATION_ACTIONS.LEDGER_CREATE,
        resource: userResource(USER_ID),
      });
      expect(favaClientFactory.getApiContext).not.toHaveBeenCalled();
      expect(models.paidCustomer.findByUserId).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
    });

    it("should create ledger and return correct data", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockFavaApiClient.ledgers.createLedger.mockResolvedValue({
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
          },
        },
      });

      const result = await workflow.createLedger({
        identity: IDENTITY,
        input: {
          name: "New Ledger",
          description: "Test ledger",
          private: false,
        },
      });

      expect(result.id).toBe("testuser/new-ledger");
      expect(result.name).toBe("new-ledger");
      expect(result.fullName).toBe("testuser/new-ledger");
      expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledWith(
        expect.objectContaining({ files: defaultLedgerTemplate }),
      );
    });

    it("should create a ledger from the selected sample template", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockFavaApiClient.ledgers.createLedger.mockResolvedValue({
        data: {
          success: true,
          data: {
            id: 1,
            name: "sample-ledger",
            full_name: "testuser/sample-ledger",
            description: null,
            private: true,
            empty: false,
            size: 0,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-01T00:00:00Z",
          },
        },
      });

      await workflow.createLedger({
        identity: IDENTITY,
        input: {
          name: "sample-ledger",
          private: true,
          template: LedgerTemplate.SAMPLE,
        },
      });

      expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledWith(
        expect.objectContaining({ files: ledgerWithMultipleFilesTemplate }),
      );
    });

    describe("setup and idempotent creation (w3-routine/m53/t003)", () => {
      const createdLedger = {
        data: {
          success: true,
          data: {
            id: 1,
            name: "setup-ledger",
            full_name: "testuser/setup-ledger",
            description: null,
            private: true,
            empty: true,
            size: 0,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-01T00:00:00Z",
          },
        },
      };

      const workflowWithStore = () => {
        const records = new Map<string, string>();
        const store = {
          getStrict: jest.fn(async (key: string) => records.get(key)),
          setStrict: jest.fn(async (key: string, value: string) => {
            records.set(key, value);
          }),
          delStrict: jest.fn(async (key: string) => {
            records.delete(key);
          }),
        };
        const config = { gitea: { hostName: "gitea", httpPort: 3000 } };
        const withStore = new LedgerWorkflow(
          favaClientFactory as never,
          giteaClientFactory as never,
          plaidClient as never,
          tiers as never,
          ledgerDataService as never,
          models as never,
          db as never,
          config as never,
          authorization as never,
          store as never,
        );
        return { withStore, records };
      };

      beforeEach(() => {
        mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
          data: { success: true, data: [] },
        });
        mockFavaApiClient.ledgers.createLedger.mockResolvedValue(createdLedger);
      });

      it("creates files from a setup specification", async () => {
        const { withStore } = workflowWithStore();
        await withStore.createLedger({
          identity: IDENTITY,
          input: {
            name: "setup-ledger",
            setup: {
              preset: "personal@1",
              operatingCurrency: "EUR",
              historyStart: "2026-02-01",
              accounts: [
                {
                  name: "Assets:Cash",
                  openingState: "known",
                  amount: "100",
                },
              ],
            },
          },
        });
        const files = mockFavaApiClient.ledgers.createLedger.mock.calls[0][0]
          .files as Record<string, string>;
        expect(files["main.bean"]).toContain(
          'option "operating_currency" "EUR"',
        );
        expect(files["main.bean"]).toContain(
          "2026-02-01 balance Assets:Cash 100 EUR",
        );
      });

      it("refuses setup combined with template and creates nothing", async () => {
        const { withStore } = workflowWithStore();
        await expect(
          withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "setup-ledger",
              template: LedgerTemplate.SAMPLE,
              setup: { preset: "personal@1" },
            },
          }),
        ).rejects.toMatchObject({
          message:
            "Validation failed for setup: setup and template are mutually exclusive",
          metadata: { field: "setup" },
        });
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
      });

      it("returns the original ledger for a repeated requestId", async () => {
        const { withStore } = workflowWithStore();
        const input = {
          name: "setup-ledger",
          requestId: "req-1",
          setup: { preset: "blank@1" as const },
        };
        const first = await withStore.createLedger({
          identity: IDENTITY,
          input,
        });
        const second = await withStore.createLedger({
          identity: IDENTITY,
          input,
        });
        expect(second).toEqual(first);
        expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(1);
      });

      it("refuses a reused requestId with a changed request, naming requestId as the field (w21/438)", async () => {
        const { withStore } = workflowWithStore();
        await withStore.createLedger({
          identity: IDENTITY,
          input: {
            name: "setup-ledger",
            requestId: "req-1",
            setup: { preset: "blank@1" as const },
          },
        });
        await expect(
          withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "setup-ledger",
              requestId: "req-1",
              setup: { preset: "blank@1" as const, title: "Changed" },
            },
          }),
        ).rejects.toMatchObject({
          message:
            "Validation failed for requestId: requestId was already used with a different creation request",
          metadata: { field: "requestId" },
        });
      });

      describe("canonical idempotency fingerprint (w31-routine/503)", () => {
        it("replays when setup keys are reordered at top level, in capabilities, in modules, and in accounts", async () => {
          const { withStore, records } = workflowWithStore();
          const first = await withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "setup-ledger",
              requestId: "req-order-freelance",
              setup: {
                preset: "freelance@1",
                operatingCurrency: "EUR",
                historyStart: "2026-02-01",
                title: "Freelance Books",
                capabilities: {
                  invoices: "enabled",
                  "client-projects": "declined",
                },
                accounts: [
                  {
                    name: "Assets:Bank",
                    openingState: "known",
                    amount: "250.00",
                    currency: "EUR",
                  },
                ],
              },
            },
          });
          const replay = await withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "setup-ledger",
              requestId: "req-order-freelance",
              setup: {
                accounts: [
                  {
                    currency: "EUR",
                    amount: "250.00",
                    openingState: "known",
                    name: "Assets:Bank",
                  },
                ],
                capabilities: {
                  "client-projects": "declined",
                  invoices: "enabled",
                },
                title: "Freelance Books",
                historyStart: "2026-02-01",
                operatingCurrency: "EUR",
                preset: "freelance@1",
              },
            },
          });
          expect(replay).toEqual(first);
          expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(
            1,
          );
          const stored = JSON.parse(
            records.get(
              `ledger:create_request:user:${USER_ID}:id:req-order-freelance`,
            )!,
          ) as { requestHash: string };
          expect(stored.requestHash).toMatch(/^[0-9a-f]{64}$/);

          const firstPersonal = await withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "setup-ledger",
              requestId: "req-order-personal",
              setup: {
                preset: "personal@1",
                modules: [{ id: "rental-property@1", propertyName: "Oak" }],
                accounts: [{ name: "Assets:Cash", openingState: "zero" }],
              },
            },
          });
          const replayPersonal = await withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "setup-ledger",
              requestId: "req-order-personal",
              setup: {
                accounts: [{ openingState: "zero", name: "Assets:Cash" }],
                modules: [{ propertyName: "Oak", id: "rental-property@1" }],
                preset: "personal@1",
              },
            },
          });
          expect(replayPersonal).toEqual(firstPersonal);
          expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(
            2,
          );
        });

        it("replays when GraphQL null or undefined optionals appear inside setup and at top level", async () => {
          const { withStore } = workflowWithStore();
          const minimal = {
            name: "setup-ledger",
            requestId: "req-nulls-1",
            setup: {
              preset: "personal@1" as const,
              modules: [{ id: "investments@1" as const }],
              accounts: [{ name: "Assets:Cash" }],
            },
          };
          const withGraphQlNulls = {
            name: "setup-ledger",
            description: null,
            private: null,
            template: null,
            currency: null,
            requestId: "req-nulls-1",
            setup: {
              preset: "personal@1" as const,
              title: null as never,
              operatingCurrency: null as never,
              historyStart: undefined,
              capabilities: null as never,
              modules: [
                { id: "investments@1" as const, propertyName: null as never },
              ],
              accounts: [
                {
                  name: "Assets:Cash",
                  currency: null as never,
                  openingState: null as never,
                  amount: null as never,
                },
              ],
            },
          };

          const first = await withStore.createLedger({
            identity: IDENTITY,
            input: minimal,
          });
          const replay = await withStore.createLedger({
            identity: IDENTITY,
            input: withGraphQlNulls,
          });
          expect(replay).toEqual(first);
          expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(
            1,
          );

          // Reverse direction: GraphQL nulls first, omitted optionals on retry.
          const firstGql = await withStore.createLedger({
            identity: IDENTITY,
            input: { ...withGraphQlNulls, requestId: "req-nulls-2" },
          });
          const replayRest = await withStore.createLedger({
            identity: IDENTITY,
            input: { ...minimal, requestId: "req-nulls-2" },
          });
          expect(replayRest).toEqual(firstGql);
          expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(
            2,
          );
        });

        it("treats omitted private, private: null, and private: true as identical while rejecting private: false", async () => {
          const { withStore } = workflowWithStore();
          const first = await withStore.createLedger({
            identity: IDENTITY,
            input: { name: "setup-ledger", requestId: "req-priv-omitted" },
          });
          await expect(
            withStore.createLedger({
              identity: IDENTITY,
              input: {
                name: "setup-ledger",
                private: true,
                requestId: "req-priv-omitted",
              },
            }),
          ).resolves.toEqual(first);
          await expect(
            withStore.createLedger({
              identity: IDENTITY,
              input: {
                name: "setup-ledger",
                private: null,
                requestId: "req-priv-omitted",
              },
            }),
          ).resolves.toEqual(first);
          await expect(
            withStore.createLedger({
              identity: IDENTITY,
              input: {
                name: "setup-ledger",
                private: false,
                requestId: "req-priv-omitted",
              },
            }),
          ).rejects.toMatchObject({
            category: ErrorCategory.VALIDATION_FAILED,
            metadata: { field: "requestId" },
          });
          expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(
            1,
          );

          // Reverse: private: true first, omitted on retry.
          const firstExplicit = await withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "setup-ledger",
              private: true,
              requestId: "req-priv-true",
            },
          });
          await expect(
            withStore.createLedger({
              identity: IDENTITY,
              input: { name: "setup-ledger", requestId: "req-priv-true" },
            }),
          ).resolves.toEqual(firstExplicit);
          expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(
            2,
          );

          // Public creation (private: false) rejects omitted, null, and true retries.
          const firstPublic = await withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "setup-ledger",
              private: false,
              requestId: "req-priv-false",
            },
          });
          await expect(
            withStore.createLedger({
              identity: IDENTITY,
              input: {
                name: "setup-ledger",
                private: false,
                requestId: "req-priv-false",
              },
            }),
          ).resolves.toEqual(firstPublic);
          for (const privateValue of [undefined, null, true] as const) {
            await expect(
              withStore.createLedger({
                identity: IDENTITY,
                input: {
                  name: "setup-ledger",
                  ...(privateValue !== undefined
                    ? { private: privateValue }
                    : {}),
                  requestId: "req-priv-false",
                },
              }),
            ).rejects.toMatchObject({
              category: ErrorCategory.VALIDATION_FAILED,
              metadata: { field: "requestId" },
            });
          }
          expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(
            3,
          );
        });

        it("still rejects genuine payload mismatches under the same requestId with VALIDATION_FAILED", async () => {
          const { withStore } = workflowWithStore();
          const baseSetup = {
            preset: "personal@1" as const,
            operatingCurrency: "USD",
            historyStart: "2026-02-01",
            title: "Original",
            capabilities: { ownership: "enabled" as const },
            modules: [
              { id: "rental-property@1" as const, propertyName: "Oak" },
            ],
            accounts: [
              {
                name: "Assets:Cash",
                openingState: "known" as const,
                amount: "100",
              },
              {
                name: "Assets:Bank",
                openingState: "zero" as const,
              },
            ],
          };
          await withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "setup-ledger",
              requestId: "req-mismatch",
              setup: baseSetup,
            },
          });

          const mismatches = [
            { name: "other-ledger", setup: baseSetup },
            { name: "setup-ledger", description: "Added", setup: baseSetup },
            { name: "setup-ledger", description: "", setup: baseSetup },
            { name: "setup-ledger", private: false, setup: baseSetup },
            {
              name: "setup-ledger",
              setup: { ...baseSetup, title: "Different" },
            },
            {
              name: "setup-ledger",
              setup: { ...baseSetup, operatingCurrency: "EUR" },
            },
            {
              name: "setup-ledger",
              setup: {
                ...baseSetup,
                capabilities: { ownership: "declined" as const },
              },
            },
            {
              name: "setup-ledger",
              setup: {
                ...baseSetup,
                modules: [
                  { id: "rental-property@1" as const, propertyName: "Maple" },
                ],
              },
            },
            {
              name: "setup-ledger",
              setup: {
                ...baseSetup,
                accounts: [
                  {
                    name: "Assets:Cash",
                    openingState: "known" as const,
                    amount: "101",
                  },
                  baseSetup.accounts[1],
                ],
              },
            },
            {
              name: "setup-ledger",
              setup: {
                ...baseSetup,
                accounts: [baseSetup.accounts[1], baseSetup.accounts[0]],
              },
            },
            {
              name: "setup-ledger",
              template: LedgerTemplate.SAMPLE,
            },
          ];

          for (const mismatch of mismatches) {
            await expect(
              withStore.createLedger({
                identity: IDENTITY,
                input: { ...mismatch, requestId: "req-mismatch" },
              }),
            ).rejects.toMatchObject({
              category: ErrorCategory.VALIDATION_FAILED,
              metadata: { field: "requestId" },
            });
          }
          expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(
            1,
          );
        });

        it("rejects private: false against a legacy pre-deploy record whose private was null", async () => {
          const { withStore, records } = workflowWithStore();
          records.set(
            `ledger:create_request:user:${USER_ID}:id:req-legacy-priv`,
            JSON.stringify({
              requestHash: JSON.stringify({
                name: "setup-ledger",
                description: null,
                private: null,
                template: null,
                setup: null,
              }),
              status: "done",
              ledger: { id: "testuser/setup-ledger", name: "setup-ledger" },
            }),
          );
          await expect(
            withStore.createLedger({
              identity: IDENTITY,
              input: {
                name: "setup-ledger",
                private: true,
                requestId: "req-legacy-priv",
              },
            }),
          ).resolves.toEqual({
            id: "testuser/setup-ledger",
            name: "setup-ledger",
          });
          await expect(
            withStore.createLedger({
              identity: IDENTITY,
              input: {
                name: "setup-ledger",
                private: false,
                requestId: "req-legacy-priv",
              },
            }),
          ).rejects.toMatchObject({
            category: ErrorCategory.VALIDATION_FAILED,
            metadata: { field: "requestId" },
          });
          expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
        });
      });

      it("refuses an empty or oversized requestId and a too-long setup title, as REST and MCP do (w21/203)", async () => {
        const { withStore } = workflowWithStore();
        for (const requestId of ["", "r".repeat(201)]) {
          await expect(
            withStore.createLedger({
              identity: IDENTITY,
              input: { name: "setup-ledger", requestId },
            }),
          ).rejects.toMatchObject({
            message:
              "Validation failed for requestId: requestId must be 1-200 characters",
            metadata: { field: "requestId" },
          });
        }
        await expect(
          withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "setup-ledger",
              setup: { preset: "blank@1", title: "t".repeat(201) },
            },
          }),
        ).rejects.toThrow("Title must be at most 200 characters");
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
      });

      it("refuses a whitespace-only requestId before touching Redis or creating a ledger (w31-routine/044)", async () => {
        const { withStore, records } = workflowWithStore();
        for (const requestId of ["   ", "\t\n"]) {
          await expect(
            withStore.createLedger({
              identity: IDENTITY,
              input: { name: "setup-ledger", requestId },
            }),
          ).rejects.toMatchObject({
            category: ErrorCategory.VALIDATION_FAILED,
            metadata: { field: "requestId" },
          });
        }
        expect(records.size).toBe(0);
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
      });

      it("refuses the same requestId with a different request", async () => {
        const { withStore } = workflowWithStore();
        await withStore.createLedger({
          identity: IDENTITY,
          input: { name: "setup-ledger", requestId: "req-2" },
        });
        await expect(
          withStore.createLedger({
            identity: IDENTITY,
            input: { name: "other-ledger", requestId: "req-2" },
          }),
        ).rejects.toThrow("requestId");
        expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(1);
      });

      it("reports in-progress for a repeated requestId whose first attempt has not finished", async () => {
        const { withStore, records } = workflowWithStore();
        const input = { name: "setup-ledger", requestId: "req-3" };
        // Seed the in-progress record the first attempt writes inside the lock.
        const hash = JSON.stringify({
          name: "setup-ledger",
          description: null,
          private: null,
          template: null,
          setup: null,
        });
        records.set(
          `ledger:create_request:user:${USER_ID}:id:req-3`,
          JSON.stringify({ requestHash: hash, status: "in-progress" }),
        );
        await expect(
          withStore.createLedger({ identity: IDENTITY, input }),
        ).rejects.toThrow("still in progress");
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
      });

      // w23-routine/008: a refused or failed attempt used to leave its record
      // "in-progress" for 24 hours, so the retry answered CONFLICT forever.
      it("lets the same requestId retry after the plan limit refused it", async () => {
        const { withStore, records } = workflowWithStore();
        const input = { name: "setup-ledger", requestId: "req-limit" };
        // At the free plan's limit for the first attempt only.
        mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValueOnce({
          data: {
            success: true,
            data: Array.from({ length: 50 }, (_, i) => ({ id: i })),
          },
        });
        await expect(
          withStore.createLedger({ identity: IDENTITY, input }),
        ).rejects.toMatchObject({ category: "RESOURCE_LIMIT_REACHED" });
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
        expect(records.size).toBe(0);

        const ledger = await withStore.createLedger({
          identity: IDENTITY,
          input,
        });
        expect(ledger).toBeDefined();
        expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(1);
        // The success is recorded, so a further repeat replays it.
        await expect(
          withStore.createLedger({ identity: IDENTITY, input }),
        ).resolves.toEqual(ledger);
        expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(1);
      });

      it("lets the same requestId retry after the ledger service was not reached", async () => {
        const { withStore, records } = workflowWithStore();
        const input = { name: "setup-ledger", requestId: "req-outage" };
        mockFavaApiClient.ledgers.createLedger.mockRejectedValueOnce(
          new FavaApiError(
            "fetch failed",
            undefined,
            undefined,
            false,
            undefined,
            true,
          ),
        );
        await expect(
          withStore.createLedger({ identity: IDENTITY, input }),
        ).rejects.toThrow();
        expect(records.size).toBe(0);
        await expect(
          withStore.createLedger({ identity: IDENTITY, input }),
        ).resolves.toBeDefined();
        expect(mockFavaApiClient.ledgers.createLedger).toHaveBeenCalledTimes(2);
      });

      it("tells an in-progress repeat how to retry, not how to edit an entry", async () => {
        const { withStore, records } = workflowWithStore();
        records.set(
          `ledger:create_request:user:${USER_ID}:id:req-busy`,
          JSON.stringify({
            requestHash: JSON.stringify({
              name: "setup-ledger",
              description: null,
              private: null,
              template: null,
              setup: null,
            }),
            status: "in-progress",
          }),
        );
        const error = await withStore
          .createLedger({
            identity: IDENTITY,
            input: { name: "setup-ledger", requestId: "req-busy" },
          })
          .catch((caught: unknown) => caught);
        expect(error).toMatchObject({
          category: "CONFLICT",
          metadata: { hint: expect.stringContaining("same requestId") },
        });
      });

      it("previews a setup without creating anything", async () => {
        const preview = await workflow.previewLedgerSetup({
          identity: IDENTITY,
          setup: { preset: "personal@1", operatingCurrency: "EUR" },
        });
        expect(preview.preset).toBe("personal@1");
        expect(preview.operatingCurrency).toBe("EUR");
        expect(preview.accounts).toContain("Assets:Cash");
        expect(preview.files["main.bean"]).toContain("Assets:Cash");
        expect(preview.validation).toEqual({ ok: true, errors: [] });
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
      });

      // w23-routine/048: ADR026 has the files validated before the ledger service
      // creates anything; the preview reports the same verdict.
      it("checks the setup's files and refuses to create a ledger that would not load", async () => {
        mockFavaApiClient.reports.checkLedgerFiles.mockResolvedValue({
          data: {
            success: true,
            data: [
              {
                message: "Duplicate open directive for Equity:OpeningBalances",
                source: { filename: "main.bean", lineno: 9 },
                severity: "error",
              },
            ],
          },
        });
        const setup = { preset: "personal@1" as const };
        const preview = await workflow.previewLedgerSetup({
          identity: IDENTITY,
          setup,
        });
        expect(preview.validation).toEqual({
          ok: false,
          errors: [
            {
              message: "Duplicate open directive for Equity:OpeningBalances",
              source: "main.bean:9",
            },
          ],
        });
        const [{ files }] =
          mockFavaApiClient.reports.checkLedgerFiles.mock.calls[0];
        expect(Buffer.from(files[0].content, "base64").toString("utf8")).toBe(
          preview.files["main.bean"],
        );
        await expect(
          workflow.createLedger({
            identity: IDENTITY,
            input: { name: "household", setup },
          }),
        ).rejects.toMatchObject({
          category: "VALIDATION_FAILED",
          message: expect.stringContaining(
            "would not load: Duplicate open directive for Equity:OpeningBalances (main.bean:9)",
          ),
        });
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
      });

      // w31-routine/059: 0001-01-01 + known opening would underflow to 0000-12-31.
      it("refuses historyStart 0001-01-01 with a known opening before checking or creating a ledger", async () => {
        const setup = {
          preset: "personal@1" as const,
          operatingCurrency: "USD",
          historyStart: "0001-01-01",
          accounts: [
            {
              name: "Assets:Cash",
              openingState: "known" as const,
              amount: "100",
            },
          ],
        };
        await expect(
          workflow.previewLedgerSetup({ identity: IDENTITY, setup }),
        ).rejects.toMatchObject({
          category: "VALIDATION_FAILED",
          metadata: expect.objectContaining({ field: "setup" }),
          message: expect.stringContaining("0001-01-02"),
        });
        await expect(
          workflow.createLedger({
            identity: IDENTITY,
            input: { name: "household", setup },
          }),
        ).rejects.toMatchObject({
          category: "VALIDATION_FAILED",
          metadata: expect.objectContaining({ field: "setup" }),
          message: expect.stringContaining("0001-01-02"),
        });
        expect(
          mockFavaApiClient.reports.checkLedgerFiles,
        ).not.toHaveBeenCalled();
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
      });

      // w31-routine/078: setup opening amounts exceeding the 28-significant-digit
      // engine Decimal limit must fail upfront before checkSetupFiles or repo
      // creation.
      it.each([
        "1.0000000000000000000000000001",
        "0.000000000000000000000000000001",
        "10000000000000000000000000000",
        "9999999999999999999999999999999999",
      ])(
        "refuses oversized setup opening amount %s before checking or creating a ledger",
        async (amount) => {
          const setup = {
            preset: "personal@1" as const,
            operatingCurrency: "USD",
            historyStart: "2026-02-01",
            accounts: [
              {
                name: "Assets:Bank",
                openingState: "known" as const,
                amount,
              },
            ],
          };
          await expect(
            workflow.previewLedgerSetup({ identity: IDENTITY, setup }),
          ).rejects.toMatchObject({
            category: "VALIDATION_FAILED",
            metadata: expect.objectContaining({ field: "setup" }),
            message: expect.stringContaining("28 significant digits"),
          });
          await expect(
            workflow.createLedger({
              identity: IDENTITY,
              input: { name: "household", setup },
            }),
          ).rejects.toMatchObject({
            category: "VALIDATION_FAILED",
            metadata: expect.objectContaining({ field: "setup" }),
            message: expect.stringContaining("28 significant digits"),
          });
          expect(
            mockFavaApiClient.reports.checkLedgerFiles,
          ).not.toHaveBeenCalled();
          expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
        },
      );
    });

    describe("starter currency (w3-routine/m62)", () => {
      const created = {
        data: {
          success: true,
          data: {
            id: 1,
            name: "euro-ledger",
            full_name: "testuser/euro-ledger",
            description: null,
            private: true,
            empty: true,
            size: 0,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-01T00:00:00Z",
          },
        },
      };
      const createdFiles = () =>
        mockFavaApiClient.ledgers.createLedger.mock.calls[0][0].files as Record<
          string,
          string
        >;

      beforeEach(() => {
        mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
          data: { success: true, data: [] },
        });
        mockFavaApiClient.ledgers.createLedger.mockResolvedValue(created);
      });

      it("keeps a request without currency on today's USD starter, byte for byte", async () => {
        await workflow.createLedger({
          identity: IDENTITY,
          input: { name: "euro-ledger", currency: null },
        });
        expect(createdFiles()).toEqual(defaultLedgerTemplate);
        expect(createdFiles()["main.bean"]).toContain(
          'option "operating_currency" "USD"',
        );
      });

      it("re-denominates only the operating currency of the starter", async () => {
        await workflow.createLedger({
          identity: IDENTITY,
          input: { name: "euro-ledger", currency: "EUR" },
        });
        const main = createdFiles()["main.bean"];
        expect(main).toContain('option "operating_currency" "EUR"');
        expect(main).not.toContain("USD");
        expect(main.replace('"EUR"', '"USD"')).toBe(
          defaultLedgerTemplate["main.bean"],
        );
      });

      it.each(["usd", "XXX", "EURO", ""])(
        "refuses unsupported currency %p and creates nothing",
        async (currency) => {
          await expect(
            workflow.createLedger({
              identity: IDENTITY,
              input: { name: "euro-ledger", currency },
            }),
          ).rejects.toMatchObject({
            category: "VALIDATION_FAILED",
            metadata: { field: "currency" },
          });
          expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
        },
      );

      it.each([
        ["SAMPLE", { template: LedgerTemplate.SAMPLE }],
        ["a setup", { setup: { preset: "personal@1" as const } }],
      ])("refuses currency with %s", async (_label, extra) => {
        await expect(
          workflow.createLedger({
            identity: IDENTITY,
            input: { name: "euro-ledger", currency: "EUR", ...extra },
          }),
        ).rejects.toMatchObject({
          category: "VALIDATION_FAILED",
          metadata: { field: "currency" },
        });
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
      });

      it("answers a retry recorded before the field existed with the original ledger", async () => {
        const records = new Map<string, string>();
        const store = {
          getStrict: jest.fn(async (key: string) => records.get(key)),
          setStrict: jest.fn(),
          delStrict: jest.fn(),
        };
        const withStore = new LedgerWorkflow(
          favaClientFactory as never,
          giteaClientFactory as never,
          plaidClient as never,
          tiers as never,
          ledgerDataService as never,
          models as never,
          db as never,
          { gitea: { hostName: "gitea", httpPort: 3000 } } as never,
          authorization as never,
          store as never,
        );
        const original = { id: "testuser/euro-ledger", name: "euro-ledger" };
        records.set(
          `ledger:create_request:user:${USER_ID}:id:req-old`,
          JSON.stringify({
            requestHash: JSON.stringify({
              name: "euro-ledger",
              description: null,
              private: null,
              template: null,
              setup: null,
            }),
            status: "done",
            ledger: original,
          }),
        );
        await expect(
          withStore.createLedger({
            identity: IDENTITY,
            input: { name: "euro-ledger", requestId: "req-old" },
          }),
        ).resolves.toEqual(original);
        await expect(
          withStore.createLedger({
            identity: IDENTITY,
            input: {
              name: "euro-ledger",
              requestId: "req-old",
              currency: "EUR",
            },
          }),
        ).rejects.toMatchObject({ metadata: { field: "requestId" } });
        expect(mockFavaApiClient.ledgers.createLedger).not.toHaveBeenCalled();
      });
    });
  });

  describe("deleteLedger", () => {
    const ledgerId = "testuser/test-ledger";
    const LEDGER_REPO_ID = 42;

    it("authorizes before repository lookup, Plaid cleanup, or the delete", async () => {
      authorization.authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(
        workflow.deleteLedger({ identity: IDENTITY, ledgerId }),
      ).rejects.toThrow("denied");
      expect(authorization.authorizeOrThrow).toHaveBeenCalledWith({
        principal: IDENTITY,
        action: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_DELETE,
        resource: ledgerResource(ledgerId),
      });
      expect(favaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
      expect(models.plaidItem.getByLedgerRepoId).not.toHaveBeenCalled();
      expect(plaidClient.removeItem).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.deleteLedger).not.toHaveBeenCalled();
      expect(models.oauthGrant.revokePinnedToLedger).not.toHaveBeenCalled();
    });

    const mockGetLedgerSuccess = () => {
      mockFavaApiClient.ledgers.getLedger.mockResolvedValue({
        data: {
          success: true,
          data: {
            id: LEDGER_REPO_ID,
            name: "test-ledger",
            full_name: ledgerId,
            description: null,
            empty: false,
            private: false,
            size: 0,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-01T00:00:00Z",
          },
        },
      });
    };

    /** Every bank connection and pinned credential is as it was. */
    const expectNothingRemoved = () => {
      expect(plaidClient.removeItem).not.toHaveBeenCalled();
      expect(models.plaidItem.deleteByLedgerRepoId).not.toHaveBeenCalled();
      expect(models.oauthGrant.revokePinnedToLedger).not.toHaveBeenCalled();
      expect(models.apiKey.revokePinnedToLedger).not.toHaveBeenCalled();
    };

    it("should delete ledger and return ledger ID", async () => {
      mockGetLedgerSuccess();
      mockFavaApiClient.ledgers.deleteLedger.mockResolvedValue({
        data: { success: true },
      });

      const result = await workflow.deleteLedger({
        identity: IDENTITY,
        ledgerId,
      });

      expect(mockFavaApiClient.ledgers.getLedger).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
      );
      expect(mockFavaApiClient.ledgers.deleteLedger).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
      );
      expect(models.plaidItem.deleteByLedgerRepoId).toHaveBeenCalledWith(
        expect.any(Object),
        LEDGER_REPO_ID,
      );
      expect(result.ledgerId).toBe(ledgerId);
      // w23-routine/m13/t003: commits echo the flag off with no preview.
      expect(result.dryRun).toBe(false);
      expect(result.preview).toBeUndefined();
    });

    it("should throw error when delete fails", async () => {
      mockGetLedgerSuccess();
      mockFavaApiClient.ledgers.deleteLedger.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.deleteLedger({ identity: IDENTITY, ledgerId }),
      ).rejects.toThrow(InternalServerError);
      expectNothingRemoved();
    });

    // w41 w1/m3/010: a connection approved for this ledger alone can do
    // nothing once it is gone; its grant goes, so the next refresh fails.
    it("revokes the OAuth grants and API keys pinned to the deleted repository once it is gone", async () => {
      mockGetLedgerSuccess();
      const order: string[] = [];
      mockFavaApiClient.ledgers.deleteLedger.mockImplementation(async () => {
        order.push("repository-delete");
        return { data: { success: true } };
      });
      models.oauthGrant.revokePinnedToLedger.mockImplementation(async () => {
        order.push("oauth-revoke");
      });
      models.apiKey.revokePinnedToLedger.mockImplementation(async () => {
        order.push("api-key-revoke");
      });

      const result = await workflow.deleteLedger({
        identity: IDENTITY,
        ledgerId,
      });

      expect(models.oauthGrant.revokePinnedToLedger).toHaveBeenCalledTimes(1);
      expect(models.oauthGrant.revokePinnedToLedger).toHaveBeenCalledWith(
        db,
        LEDGER_REPO_ID,
        ledgerId,
      );
      expect(models.apiKey.revokePinnedToLedger).toHaveBeenCalledTimes(1);
      expect(models.apiKey.revokePinnedToLedger).toHaveBeenCalledWith(
        db,
        LEDGER_REPO_ID,
        ledgerId,
        expect.any(Date),
      );
      expect(order).toEqual([
        "repository-delete",
        "oauth-revoke",
        "api-key-revoke",
      ]);
      expect(result).toEqual({ ledgerId, dryRun: false });
    });

    it.each(["oauthGrant", "apiKey"] as const)(
      "still deletes the ledger when revoking its pinned %s rows fails, tries the other kind, and logs it",
      async (kind) => {
        mockGetLedgerSuccess();
        mockFavaApiClient.ledgers.deleteLedger.mockResolvedValue({
          data: { success: true },
        });
        const failure = new Error("storage unavailable");
        models[kind].revokePinnedToLedger.mockRejectedValue(failure);

        const result = await workflow.deleteLedger({
          identity: IDENTITY,
          ledgerId,
        });

        expect(models.oauthGrant.revokePinnedToLedger).toHaveBeenCalledTimes(1);
        expect(models.apiKey.revokePinnedToLedger).toHaveBeenCalledTimes(1);

        expect(result).toEqual({ ledgerId, dryRun: false });
        expect(mockFavaApiClient.ledgers.deleteLedger).toHaveBeenCalledWith(
          "testuser",
          "test-ledger",
        );
        expect(logger.warn).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            ledgerId,
            ledgerRepoId: LEDGER_REPO_ID,
            error: failure,
          }),
        );
      },
    );

    it("renders the destroy summary and destroys nothing on a preview", async () => {
      mockGetLedgerSuccess();

      const result = await workflow.deleteLedger({
        identity: IDENTITY,
        ledgerId,
        input: { dryRun: true },
      });

      expect(mockFavaApiClient.ledgers.deleteLedger).not.toHaveBeenCalled();
      expectNothingRemoved();
      expect(result.dryRun).toBe(true);
      expect(result.preview).toMatchObject({
        ledgerId,
        name: "test-ledger",
        description: null,
        private: false,
        empty: false,
        size: 0,
      });
      expect(result.preview?.warnings).toEqual([
        `This would permanently delete ${ledgerId}, including its full history. This cannot be undone.`,
        "Any linked bank connections would be revoked and their synced items removed.",
      ]);
    });

    it("requires destroy authority before reading anything to preview", async () => {
      authorization.authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(
        workflow.deleteLedger({
          identity: IDENTITY,
          ledgerId,
          input: { dryRun: true },
        }),
      ).rejects.toThrow("denied");
      expect(mockFavaApiClient.ledgers.getLedger).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.deleteLedger).not.toHaveBeenCalled();
    });

    it("reads the ledger's Plaid items once the repository is gone, revokes them, then deletes their rows", async () => {
      mockGetLedgerSuccess();
      const order: string[] = [];
      const items = [{ id: "pitm_1", accessToken: "enc-1" }];
      mockFavaApiClient.ledgers.deleteLedger.mockImplementation(async () => {
        order.push("repository-delete");
        // Linked by another member while the delete ran.
        items.push({ id: "pitm_2", accessToken: "enc-2" });
        return { data: { success: true } };
      });
      models.plaidItem.getByLedgerRepoId.mockImplementation(async () => [
        ...items,
      ]);
      plaidClient.removeItem.mockImplementation(async () => {
        order.push("plaid-remove");
      });
      models.plaidItem.deleteByLedgerRepoId.mockImplementation(async () => {
        order.push("rows-delete");
      });

      const result = await workflow.deleteLedger({
        identity: IDENTITY,
        ledgerId,
      });

      expect(models.plaidItem.getByLedgerRepoId).toHaveBeenCalledWith(
        db,
        LEDGER_REPO_ID,
      );
      expect(plaidClient.removeItem).toHaveBeenCalledWith(
        "decrypted-access-token",
      );
      expect(order).toEqual([
        "repository-delete",
        "plaid-remove",
        "plaid-remove",
        "rows-delete",
      ]);
      expect(models.plaidItem.deleteByLedgerRepoId).toHaveBeenCalledWith(
        db,
        LEDGER_REPO_ID,
      );
      expect(result.ledgerId).toBe(ledgerId);
    });

    describe("when the repository delete throws", () => {
      const failDelete = (failure: FavaApiError) => {
        mockGetLedgerSuccess();
        mockFavaApiClient.ledgers.deleteLedger.mockRejectedValue(failure);
        models.plaidItem.getByLedgerRepoId.mockResolvedValue([
          { id: "pitm_1", accessToken: "enc-1" },
        ]);
      };

      it.each([
        [
          "user should be the owner of the repo",
          `Only the owner of ${ledgerId} can delete it`,
        ],
        [
          "You do not have permission to delete this repository.",
          "You do not have permission to delete this repository.",
        ],
      ])("a refusal of %j removes nothing", async (upstream, message) => {
        failDelete(
          new FavaApiError("Forbidden", 403, {
            success: false,
            error: upstream,
          } as never),
        );
        // A refusal is the host's own answer: the ledger is not looked up.
        getLedgerByRepoId.mockRejectedValue(new FavaApiError("missing", 404));

        const refusal = await workflow
          .deleteLedger({ identity: IDENTITY, ledgerId })
          .catch((error: unknown) => error);

        expect(refusal).toBeInstanceOf(ForbiddenError);
        // The wording is the contract here: it says who can delete.
        expect(refusal).toMatchObject({ message });
        expectNothingRemoved();
      });

      it.each([
        ["the ledger is still there", undefined],
        ["the lookup fails too", new FavaApiError("broken", 500)],
      ])(
        "returns that error and removes nothing when %s",
        async (_, lookup) => {
          failDelete(new FavaApiError("unavailable", 503));
          if (lookup) getLedgerByRepoId.mockRejectedValue(lookup);

          await expect(
            workflow.deleteLedger({ identity: IDENTITY, ledgerId }),
          ).rejects.toBeInstanceOf(ServiceUnavailableError);

          expect(getLedgerByRepoId).toHaveBeenCalledWith(LEDGER_REPO_ID);
          expectNothingRemoved();
        },
      );

      it("finishes the deletion when the ledger is gone", async () => {
        failDelete(new FavaApiError("late", undefined, undefined, true));
        getLedgerByRepoId.mockRejectedValue(new FavaApiError("missing", 404));

        await expect(
          workflow.deleteLedger({ identity: IDENTITY, ledgerId }),
        ).resolves.toEqual({ ledgerId, dryRun: false });

        expect(plaidClient.removeItem).toHaveBeenCalledTimes(1);
        expect(models.plaidItem.deleteByLedgerRepoId).toHaveBeenCalledWith(
          db,
          LEDGER_REPO_ID,
        );
        expect(models.oauthGrant.revokePinnedToLedger).toHaveBeenCalledTimes(1);
        expect(models.apiKey.revokePinnedToLedger).toHaveBeenCalledTimes(1);
      });

      it("returns that error when the ledger's ID could not be read", async () => {
        failDelete(new FavaApiError("unavailable", 503));
        mockFavaApiClient.ledgers.getLedger.mockRejectedValue(
          new FavaApiError("unavailable", 503),
        );

        await expect(
          workflow.deleteLedger({ identity: IDENTITY, ledgerId }),
        ).rejects.toBeInstanceOf(ServiceUnavailableError);

        expect(getLedgerByRepoId).not.toHaveBeenCalled();
        expectNothingRemoved();
      });
    });

    it.each(["getByLedgerRepoId", "deleteByLedgerRepoId"] as const)(
      "still succeeds, revokes the pinned credentials and logs it when %s fails after the delete",
      async (query) => {
        mockGetLedgerSuccess();
        mockFavaApiClient.ledgers.deleteLedger.mockResolvedValue({
          data: { success: true },
        });
        models.plaidItem[query].mockRejectedValue(new Error("storage down"));

        await expect(
          workflow.deleteLedger({ identity: IDENTITY, ledgerId }),
        ).resolves.toEqual({ ledgerId, dryRun: false });

        expect(models.oauthGrant.revokePinnedToLedger).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            ledgerId,
            ledgerRepoId: LEDGER_REPO_ID,
            error: expect.objectContaining({ message: "storage down" }),
          }),
        );
      },
    );

    it("should tolerate a Plaid removeItem failure and still complete the deletion", async () => {
      mockGetLedgerSuccess();
      mockFavaApiClient.ledgers.deleteLedger.mockResolvedValue({
        data: { success: true },
      });
      models.plaidItem.getByLedgerRepoId.mockResolvedValue([
        { id: "pitm_1", accessToken: "enc-1" },
        { id: "pitm_2", accessToken: "enc-2" },
      ]);
      plaidClient.removeItem
        .mockRejectedValueOnce(new Error("already removed"))
        .mockResolvedValueOnce(undefined);

      const result = await workflow.deleteLedger({
        identity: IDENTITY,
        ledgerId,
      });

      expect(models.plaidItem.deleteByLedgerRepoId).toHaveBeenCalledWith(
        expect.any(Object),
        LEDGER_REPO_ID,
      );
      expect(result.ledgerId).toBe(ledgerId);
    });

    it("should short-circuit cleanly when there are no Plaid items for the ledger", async () => {
      mockGetLedgerSuccess();
      mockFavaApiClient.ledgers.deleteLedger.mockResolvedValue({
        data: { success: true },
      });
      models.plaidItem.getByLedgerRepoId.mockResolvedValue([]);

      const result = await workflow.deleteLedger({
        identity: IDENTITY,
        ledgerId,
      });

      expect(plaidClient.removeItem).not.toHaveBeenCalled();
      expect(models.plaidItem.deleteByLedgerRepoId).toHaveBeenCalledWith(
        expect.any(Object),
        LEDGER_REPO_ID,
      );
      expect(result.ledgerId).toBe(ledgerId);
    });

    it("should skip Plaid cleanup but still delete the Gitea repo when ledgerRepoId cannot be resolved", async () => {
      mockFavaApiClient.ledgers.getLedger.mockResolvedValue({
        data: { success: false },
      });
      mockFavaApiClient.ledgers.deleteLedger.mockResolvedValue({
        data: { success: true },
      });

      const result = await workflow.deleteLedger({
        identity: IDENTITY,
        ledgerId,
      });

      expect(models.plaidItem.getByLedgerRepoId).not.toHaveBeenCalled();
      expect(models.plaidItem.deleteByLedgerRepoId).not.toHaveBeenCalled();
      // With no repository id there is no pin to match: nothing is revoked.
      expect(models.oauthGrant.revokePinnedToLedger).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.deleteLedger).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
      );
      expect(result.ledgerId).toBe(ledgerId);
    });
  });

  describe("listLedgers", () => {
    it("should return list of ledgers", async () => {
      mockFavaApiClient.ledgers.listLedgers.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              id: 1,
              name: "ledger-1",
              full_name: "testuser/ledger-1",
              description: "First ledger",
              private: false,
              empty: false,
              size: 1024,
              created_at: "2024-01-01T00:00:00Z",
              updated_at: "2024-01-02T00:00:00Z",
            },
            {
              id: 2,
              name: "ledger-2",
              full_name: "testuser/ledger-2",
              description: "Second ledger",
              private: true,
              empty: true,
              size: 0,
              created_at: "2024-01-03T00:00:00Z",
              updated_at: "2024-01-03T00:00:00Z",
            },
          ],
        },
      });

      const result = await workflow.listLedgers({
        identity: IDENTITY,
        args: { page: 1, limit: 10 },
      });

      expect(mockFavaApiClient.ledgers.listLedgers).toHaveBeenCalledWith({
        page: 1,
        limit: 10,
      });
      expect(result).toHaveLength(2);
      expect(result[0].id).toBe("testuser/ledger-1");
      expect(result[1].id).toBe("testuser/ledger-2");
    });

    it("should throw error when list fails", async () => {
      mockFavaApiClient.ledgers.listLedgers.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.listLedgers({ identity: IDENTITY, args: {} }),
      ).rejects.toThrow(InternalServerError);
    });

    describe("over a catalog larger than one upstream page", () => {
      beforeEach(() => {
        mockFavaApiClient.ledgers.listLedgers.mockImplementation(
          giteaPaged(catalogFixture(91)),
        );
      });

      it("returns every ledger when neither page nor limit is given", async () => {
        const result = await workflow.listLedgers({
          identity: IDENTITY,
          args: {},
        });

        expect(ids(result)).toEqual(fixtureIds(1, 91));
        expect(mockFavaApiClient.ledgers.listLedgers).toHaveBeenCalledTimes(2);
      });

      it("treats GraphQL's explicit null page and limit as no paging", async () => {
        const result = await workflow.listLedgers({
          identity: IDENTITY,
          args: { page: null, limit: null } as never,
        });

        expect(ids(result)).toEqual(fixtureIds(1, 91));
      });

      it("passes an explicit page and a small limit through unchanged", async () => {
        const result = await workflow.listLedgers({
          identity: IDENTITY,
          args: { page: 2, limit: 7 },
        });

        expect(ids(result)).toEqual(fixtureIds(8, 14));
        expect(mockFavaApiClient.ledgers.listLedgers.mock.calls).toEqual([
          [{ page: 2, limit: 7 }],
        ]);
      });

      it("keeps the ledger service's default page size for a page-only read", async () => {
        const result = await workflow.listLedgers({
          identity: IDENTITY,
          args: { page: 2 },
        });

        expect(ids(result)).toEqual(fixtureIds(31, 60));
        expect(mockFavaApiClient.ledgers.listLedgers).toHaveBeenCalledTimes(1);
      });

      it("keeps page boundaries when one page spans upstream pages", async () => {
        const read = (page: number, limit: number) =>
          workflow
            .listLedgers({ identity: IDENTITY, args: { page, limit } })
            .then(ids);

        expect(await read(1, 75)).toEqual(fixtureIds(1, 75));
        expect(await read(2, 60)).toEqual(fixtureIds(61, 91));
        expect(await read(2, 100)).toEqual([]);
      });

      it("keeps one upstream call when page arithmetic would pass 2^53", async () => {
        const result = await workflow.listLedgers({
          identity: IDENTITY,
          args: { page: 2 ** 52, limit: 100 },
        });

        expect(result).toEqual([]);
        expect(mockFavaApiClient.ledgers.listLedgers.mock.calls).toEqual([
          [{ page: 2 ** 52, limit: 100 }],
        ]);
      });

      it("refuses a limit past 100 before contacting the ledger service (w1/205)", async () => {
        await expect(
          workflow.listLedgers({
            identity: IDENTITY,
            args: { page: 1, limit: 1e12 },
          }),
        ).rejects.toThrow("limit must be an integer from 1 to 100");
        expect(mockFavaApiClient.ledgers.listLedgers).not.toHaveBeenCalled();
      });
    });

    it("fails the whole read, never a partial list, when a later page fails", async () => {
      const firstPage = catalogFixture(50);
      mockFavaApiClient.ledgers.listLedgers
        .mockResolvedValueOnce({ data: { success: true, data: firstPage } })
        .mockResolvedValueOnce({ data: { success: false } });

      await expect(
        workflow.listLedgers({ identity: IDENTITY, args: {} }),
      ).rejects.toThrow(InternalServerError);
    });

    it("stops at the page cap when the ledger service never returns a short page", async () => {
      const fullPage = catalogFixture(50);
      mockFavaApiClient.ledgers.listLedgers.mockResolvedValue({
        data: { success: true, data: fullPage },
      });

      const result = await workflow.listLedgers({
        identity: IDENTITY,
        args: {},
      });

      expect(mockFavaApiClient.ledgers.listLedgers).toHaveBeenCalledTimes(200);
      expect(result).toHaveLength(10_000);
    });
  });

  describe("listUserOwnedLedgers", () => {
    it("should return list of user owned ledgers", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              id: 1,
              name: "my-ledger",
              full_name: "testuser/my-ledger",
              description: "My personal ledger",
              private: false,
              empty: false,
              size: 2048,
              created_at: "2024-01-01T00:00:00Z",
              updated_at: "2024-01-02T00:00:00Z",
            },
          ],
        },
      });

      const result = await workflow.listUserOwnedLedgers({
        identity: IDENTITY,
        args: { page: 1, limit: 10 },
      });

      expect(mockFavaApiClient.ledgers.listUserLedgers).toHaveBeenCalledWith(
        "testuser",
        { page: 1, limit: 10 },
      );
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("testuser/my-ledger");
    });

    it("should throw error when list user ledgers fails", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.listUserOwnedLedgers({ identity: IDENTITY, args: {} }),
      ).rejects.toThrow(InternalServerError);
    });

    describe("over a catalog larger than one upstream page", () => {
      beforeEach(() => {
        mockFavaApiClient.ledgers.listUserLedgers.mockImplementation(
          ownedPaged(catalogFixture(91)),
        );
      });

      it("returns every owned ledger when neither page nor limit is given", async () => {
        const result = await workflow.listUserOwnedLedgers({
          identity: IDENTITY,
          args: {},
        });

        expect(ids(result)).toEqual(fixtureIds(1, 91));
        // The fake ignores the owner, so assert every page asked for ours.
        expect(
          mockFavaApiClient.ledgers.listUserLedgers.mock.calls.map(
            ([username]) => username,
          ),
        ).toEqual(["testuser", "testuser"]);
      });

      it("returns a full page of a limit above the ledger service's 50", async () => {
        const result = await workflow.listUserOwnedLedgers({
          identity: IDENTITY,
          args: { page: 1, limit: 60 },
        });

        expect(ids(result)).toEqual(fixtureIds(1, 60));
      });

      it("finds a pinned ledger that sorts after the first upstream page", async () => {
        const result = await workflow.listUserOwnedLedgers({
          identity: { ...IDENTITY, ledgerScope: "testuser/ledger-082" },
          args: {},
        });

        expect(ids(result)).toEqual(["testuser/ledger-082"]);
      });
    });
  });

  describe("listUserOwnedLedgersWithDirectiveCounts", () => {
    it("sums directive counts, skips empty ledgers, and nulls out failed ones", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              id: 1,
              name: "active-ledger",
              full_name: "testuser/active-ledger",
              description: null,
              private: true,
              empty: false,
              size: 2048,
              created_at: "2024-01-01T00:00:00Z",
              updated_at: "2024-01-02T00:00:00Z",
            },
            {
              id: 2,
              name: "empty-ledger",
              full_name: "testuser/empty-ledger",
              description: null,
              private: false,
              empty: true,
              size: 0,
              created_at: "2024-01-01T00:00:00Z",
              updated_at: "2024-01-02T00:00:00Z",
            },
            {
              id: 3,
              name: "broken-ledger",
              full_name: "testuser/broken-ledger",
              description: null,
              private: false,
              empty: false,
              size: 512,
              created_at: "2024-01-01T00:00:00Z",
              updated_at: "2024-01-02T00:00:00Z",
            },
          ],
        },
      });

      ledgerDataService.getEntriesCountPerType.mockImplementation(
        ({ ledgerId }: { ledgerId: string }) => {
          if (ledgerId === "testuser/active-ledger") {
            return Promise.resolve([
              { type: "Transaction", number: 40 },
              { type: "Open", number: 2 },
            ]);
          }
          return Promise.reject(new Error("fava parse error"));
        },
      );

      const result = await workflow.listUserOwnedLedgersWithDirectiveCounts({
        userId: USER_ID,
      });

      expect(ledgerDataService.getEntriesCountPerType).toHaveBeenCalledTimes(2);
      expect(ledgerDataService.getEntriesCountPerType).not.toHaveBeenCalledWith(
        expect.objectContaining({ ledgerId: "testuser/empty-ledger" }),
      );
      expect(result).toEqual([
        expect.objectContaining({
          id: "testuser/active-ledger",
          empty: false,
          directiveCount: 42,
        }),
        expect.objectContaining({
          id: "testuser/empty-ledger",
          empty: true,
          directiveCount: 0,
        }),
        expect.objectContaining({
          id: "testuser/broken-ledger",
          empty: false,
          directiveCount: null,
        }),
      ]);
    });

    it("counts every owned ledger, not just the first upstream page", async () => {
      mockFavaApiClient.ledgers.listUserLedgers.mockImplementation(
        ownedPaged(catalogFixture(91)),
      );
      ledgerDataService.getEntriesCountPerType.mockResolvedValue([
        { type: "Transaction", number: 1 },
      ]);

      const result = await workflow.listUserOwnedLedgersWithDirectiveCounts({
        userId: USER_ID,
      });

      expect(ids(result)).toEqual(fixtureIds(1, 91));
      expect(result.every((ledger) => ledger.directiveCount === 1)).toBe(true);
    });
  });

  describe("searchLedgers", () => {
    it("refuses a NUL in q as BAD_USER_INPUT before the search", async () => {
      await expect(
        workflow.searchLedgers({ identity: IDENTITY, args: { q: "a\u0000b" } }),
      ).rejects.toMatchObject({ category: "BAD_USER_INPUT" });
      expect(mockFavaApiClient.ledgers.searchLedgers).not.toHaveBeenCalled();
    });

    it("should return search results", async () => {
      mockFavaApiClient.ledgers.searchLedgers.mockResolvedValue({
        data: {
          success: true,
          data: {
            data: [
              {
                id: 1,
                name: "matching-ledger",
                full_name: "testuser/matching-ledger",
                description: "Matching description",
                private: false,
                empty: false,
                size: 1024,
                created_at: "2024-01-01T00:00:00Z",
                updated_at: "2024-01-02T00:00:00Z",
              },
            ],
          },
        },
      });

      const result = await workflow.searchLedgers({
        identity: IDENTITY,
        args: { q: "matching", page: 1, limit: 10 },
      });

      expect(mockFavaApiClient.ledgers.searchLedgers).toHaveBeenCalledWith({
        q: "matching",
        page: 1,
        limit: 10,
      });
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("testuser/matching-ledger");
    });

    it("should return empty array when no data found", async () => {
      mockFavaApiClient.ledgers.searchLedgers.mockResolvedValue({
        data: { success: true, data: { data: null } },
      });

      const result = await workflow.searchLedgers({
        identity: IDENTITY,
        args: { q: "nomatch" },
      });

      expect(result).toEqual([]);
    });

    it("should throw error when search fails", async () => {
      mockFavaApiClient.ledgers.searchLedgers.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.searchLedgers({ identity: IDENTITY, args: { q: "test" } }),
      ).rejects.toThrow(InternalServerError);
    });

    // w31-routine/448
    describe("for a credential pinned to one ledger", () => {
      const PIN = "testuser/ledger-082";
      const PINNED = { ...IDENTITY, ledgerScope: PIN };
      const PIN_OWNER_ID = 7;
      type SearchQuery = PageQuery & { q?: string; owner_id?: number };
      const repoGet = jest.fn();
      /** `count` public ledgers of others, which sort before the pin's. */
      const publicCatalog = (count: number) =>
        catalogFixture(count).map((ledger) => ({
          ...ledger,
          full_name: `someone/${ledger.name}`,
        }));
      const searched = () => mockFavaApiClient.ledgers.searchLedgers.mock.calls;

      /** Searches as the ledger service does: names holding `q`, one owner's alone when asked. */
      function serveSearch(
        ledgers: ReturnType<typeof catalogFixture>,
        { knowsOwnerId = true } = {},
      ) {
        mockFavaApiClient.ledgers.searchLedgers.mockImplementation(
          async ({ q, owner_id, ...page }: SearchQuery) => {
            const found = ledgers.filter(
              ({ full_name }) =>
                full_name.includes(q ?? "") &&
                (!knowsOwnerId ||
                  owner_id === undefined ||
                  (owner_id === PIN_OWNER_ID &&
                    full_name.startsWith("testuser/"))),
            );
            const { data } = await giteaPaged(found)(page);
            return { data: { ...data, data: { data: data.data } } };
          },
        );
      }

      beforeEach(() => {
        repoGet
          .mockReset()
          .mockResolvedValue({ data: { owner: { id: PIN_OWNER_ID } } });
        giteaClientFactory.getUserApiClient.mockResolvedValue({
          repos: { repoGet },
        });
      });

      it("reads its owner's matches only until the ledger turns up", async () => {
        serveSearch([...publicCatalog(1000), ...catalogFixture(120)]);

        const result = await workflow.searchLedgers({
          identity: PINNED,
          args: { q: "ledger", page: 1, limit: 10 },
        });

        expect(ids(result)).toEqual([PIN]);
        expect(repoGet.mock.calls).toEqual([
          ["testuser", "ledger-082", { format: "json" }],
        ]);
        expect(searched()).toEqual([
          [{ q: "ledger", owner_id: PIN_OWNER_ID, page: 1, limit: 50 }],
          [{ q: "ledger", owner_id: PIN_OWNER_ID, page: 2, limit: 50 }],
        ]);
      });

      it.each(["ledger-0", "someone", "nothing", undefined])(
        "reads one page of a large catalog when the pin does not match q=%s",
        async (q) => {
          serveSearch([
            ...publicCatalog(1000),
            { ...catalogFixture(1)[0], full_name: "testuser/travel" },
          ]);

          expect(
            await workflow.searchLedgers({ identity: PINNED, args: { q } }),
          ).toEqual([]);
          expect(searched()).toHaveLength(1);
        },
      );

      it("keeps the caller's own owner filters beside the pin's owner", async () => {
        serveSearch(catalogFixture(100));

        const result = await workflow.searchLedgers({
          identity: PINNED,
          args: { uid: 3, priorityOwnerId: 4 },
        });

        expect(ids(result)).toEqual([PIN]);
        expect(searched()[0]).toEqual([
          {
            uid: 3,
            priority_owner_id: 4,
            owner_id: PIN_OWNER_ID,
            page: 1,
            limit: 50,
          },
        ]);
      });

      it("finds the ledger when the ledger service does not know owner_id", async () => {
        serveSearch([...publicCatalog(120), ...catalogFixture(120)], {
          knowsOwnerId: false,
        });

        expect(
          ids(await workflow.searchLedgers({ identity: PINNED, args: {} })),
        ).toEqual([PIN]);
      });

      it("answers a later page of the search and of the owned list without a read", async () => {
        const args = { page: 2, limit: 10 };
        expect(
          await workflow.searchLedgers({
            identity: PINNED,
            args: { q: "ledger", ...args },
          }),
        ).toEqual([]);
        expect(
          await workflow.listUserOwnedLedgers({ identity: PINNED, args }),
        ).toEqual([]);
        expect(repoGet).not.toHaveBeenCalled();
        expect(searched()).toEqual([]);
        expect(
          mockFavaApiClient.ledgers.listUserLedgers,
        ).not.toHaveBeenCalled();
      });

      it("finds nothing, without a search, once the user cannot read the ledger", async () => {
        repoGet.mockRejectedValue(new Response(null, { status: 404 }));

        expect(
          await workflow.searchLedgers({ identity: PINNED, args: {} }),
        ).toEqual([]);
        expect(searched()).toEqual([]);
      });

      it("fails, rather than searching every ledger, when the owner lookup fails", async () => {
        repoGet.mockRejectedValue(new Response(null, { status: 502 }));

        await expect(
          workflow.searchLedgers({ identity: PINNED, args: {} }),
        ).rejects.toThrow(ServiceUnavailableError);
        expect(searched()).toEqual([]);
      });
    });
  });

  describe("getLedger", () => {
    const ledgerId = "testuser/test-ledger";

    it("denies before provisioning a content client", async () => {
      authorization.authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(
        workflow.getLedger({ ledgerId, identity: IDENTITY }),
      ).rejects.toThrow("denied");
      expect(favaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.getLedger).not.toHaveBeenCalled();
    });

    it("should return a single ledger", async () => {
      mockFavaApiClient.ledgers.getLedger.mockResolvedValue({
        data: {
          success: true,
          data: {
            id: 1,
            name: "test-ledger",
            full_name: "testuser/test-ledger",
            description: "Test description",
            private: false,
            empty: false,
            size: 2048,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-02T00:00:00Z",
          },
        },
      });

      const result = await workflow.getLedger({
        ledgerId,
        identity: IDENTITY,
      });

      expect(mockFavaApiClient.ledgers.getLedger).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
      );
      expect(result.id).toBe(ledgerId);
      expect(result.name).toBe("test-ledger");
    });

    it("should throw error when get fails", async () => {
      mockFavaApiClient.ledgers.getLedger.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.getLedger({ ledgerId, identity: IDENTITY }),
      ).rejects.toThrow(InternalServerError);
    });

    it("should strip permissions when no userId provided", async () => {
      mockFavaApiClient.ledgers.getLedger.mockResolvedValue({
        data: {
          success: true,
          data: {
            id: 1,
            name: "test-ledger",
            full_name: "testuser/test-ledger",
            description: null,
            private: false,
            empty: false,
            size: 1024,
            created_at: "2024-01-01T00:00:00Z",
            updated_at: "2024-01-02T00:00:00Z",
            permissions: { admin: true, pull: true, push: true },
          },
        },
      });

      const result = await workflow.getLedger({ ledgerId });

      expect(result.permissions).toBeUndefined();
    });
  });

  describe("createLedgerFile", () => {
    // The portable-name check lists the folder first (w21/770).
    beforeEach(() => {
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
    });
    const ledgerId = "testuser/test-ledger";

    it("denies before path validation or Fava work", async () => {
      authorization.authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(
        workflow.createLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { path: "../../unsafe", content: "secret" },
          platform: "web",
        }),
      ).rejects.toThrow("denied");
      expect(favaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
      expect(mockFavaApiClient.ledgers.createLedgerFile).not.toHaveBeenCalled();
    });

    it("should create a new ledger file", async () => {
      mockFavaApiClient.ledgers.createLedgerFile.mockResolvedValue({
        data: {
          success: true,
          data: {
            path: "accounts.bean",
            content: "; Accounts file\n",
            sha: "abc123",
            encoding: "base64",
          },
        },
      });

      const result = await workflow.createLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: {
          path: "accounts.bean",
          content: "; Accounts file\n",
          message: "Add accounts file",
        },
        platform: "web",
      });

      expect(mockFavaApiClient.ledgers.createLedgerFile).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        {
          path: "accounts.bean",
          content: "; Accounts file\n",
          message: "Add accounts file",
        },
        // Web writes carry no exemption; a mobile write would pass the
        // x-directive-limit-exempt header here instead.
        {},
      );
      expect(result.path).toBe("accounts.bean");
    });

    // w23-routine/m42: the sha the ledger service reports for the commit it made.
    it("returns the commit the ledger service made", async () => {
      mockFavaApiClient.ledgers.createLedgerFile.mockResolvedValue({
        data: {
          success: true,
          data: {
            path: "accounts.bean",
            content: "; Accounts file\n",
            sha: "abc123",
            encoding: "base64",
            commit: "c0mm1t5ha",
          },
        },
      });

      const result = await workflow.createLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: { path: "accounts.bean", content: "; Accounts file\n" },
        platform: "web",
      });

      expect(result.commit).toBe("c0mm1t5ha");
    });

    it("should throw error when create file fails", async () => {
      mockFavaApiClient.ledgers.createLedgerFile.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.createLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { path: "test.bean", content: "test" },
          platform: "web",
        }),
      ).rejects.toThrow(OperationNotAllowedError);
    });

    // w21/770: "Main.bean" beside main.bean was created, and a clone on macOS
    // or Windows keeps only one of the pair.
    it("refuses a name an existing file's differs from only by case", async () => {
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [{ path: "main.bean", name: "main.bean", type: "file" }],
        },
      });

      await expect(
        workflow.createLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { path: "Main.bean", content: "" },
          platform: "web",
        }),
      ).rejects.toThrow("Main.bean already exists as main.bean");
      expect(mockFavaApiClient.ledgers.createLedgerFile).not.toHaveBeenCalled();
    });

    // w23-routine/081: an amount past the engine's 28 digits reads back rounded with
    // no check failing.
    it("refuses text holding an amount past 28 digits", async () => {
      const text = [
        '2021-01-02 * "raw"',
        "  Assets:Cash  999999999999999999999999999.99 USD",
        "  Equity:Initial",
        "",
      ].join("\n");
      await expect(
        workflow.createLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: {
            path: "raw.bean",
            content: Buffer.from(text, "utf8").toString("base64"),
          },
          platform: "web",
        }),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: expect.stringContaining(
          "999999999999999999999999999.99 has more than 28 significant digits",
        ),
      });
      expect(mockFavaApiClient.ledgers.createLedgerFile).not.toHaveBeenCalled();
    });

    // The same mutations carry binary uploads (receipt PDFs), which never
    // reach the engine as amounts and skip the scan (w23-routine/081).
    it("does not scan binary content for amounts", async () => {
      mockFavaApiClient.ledgers.createLedgerFile.mockResolvedValue({
        data: {
          success: true,
          data: { path: "scan.pdf", content: "", sha: "pdf1" },
        },
      });
      const binary = Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff]),
        Buffer.from(" 999999999999999999999999999.99 USD"),
      ]);
      await workflow.createLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: {
          path: "scan.pdf",
          content: binary.toString("base64"),
        },
        platform: "web",
      });
      expect(mockFavaApiClient.ledgers.createLedgerFile).toHaveBeenCalled();
    });
  });

  describe("updateLedgerFile", () => {
    const ledgerId = "testuser/test-ledger";
    const BLOB_SHA_1 = "a".repeat(40);
    const BLOB_SHA_2 = "b".repeat(40);

    it("should update an existing ledger file", async () => {
      mockFavaApiClient.ledgers.updateLedgerFile.mockResolvedValue({
        data: {
          success: true,
          data: {
            path: "accounts.bean",
            content: "; Updated accounts file\n",
            sha: BLOB_SHA_2,
            encoding: "base64",
          },
        },
      });

      const result = await workflow.updateLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: {
          path: "accounts.bean",
          content: "; Updated accounts file\n",
          sha: BLOB_SHA_1,
          message: "Update accounts",
        },
        platform: "web",
      });

      expect(mockFavaApiClient.ledgers.updateLedgerFile).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        {
          path: "accounts.bean",
          content: "; Updated accounts file\n",
          sha: BLOB_SHA_1,
          message: "Update accounts",
        },
        {},
      );
      expect(result.path).toBe("accounts.bean");
      expect(result.sha).toBe(BLOB_SHA_2);
    });

    it("should throw error when update file fails", async () => {
      mockFavaApiClient.ledgers.updateLedgerFile.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.updateLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { path: "test.bean", content: "test", sha: BLOB_SHA_1 },
          platform: "web",
        }),
      ).rejects.toThrow(OperationNotAllowedError);
    });

    // w31-routine/066: malformed blob SHAs refuse upfront without calling Gitea.
    it.each(["", "   ", "not-a-sha", "A".repeat(40)])(
      "refuses malformed sha=%j as BadUserInputError without calling Fava",
      async (badSha) => {
        await expect(
          workflow.updateLedgerFile({
            identity: IDENTITY,
            ledgerId,
            input: {
              path: "accounts.bean",
              content: Buffer.from("; x\n").toString("base64"),
              sha: badSha,
            },
            platform: "web",
          }),
        ).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "sha" },
        });
        expect(favaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
        expect(
          mockFavaApiClient.ledgers.updateLedgerFile,
        ).not.toHaveBeenCalled();
      },
    );

    // w23-routine/081: a replacement is all new text.
    it("refuses a replacement holding an amount past 28 digits", async () => {
      const text = [
        '2021-01-02 * "raw"',
        "  Assets:Cash  9999999999999999999999999999.99 USD",
        "  Equity:Initial",
        "",
      ].join("\n");
      await expect(
        workflow.updateLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: {
            path: "raw.bean",
            content: Buffer.from(text, "utf8").toString("base64"),
            sha: BLOB_SHA_1,
          },
          platform: "web",
        }),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: expect.stringContaining("more than 28 significant digits"),
      });
      expect(mockFavaApiClient.ledgers.updateLedgerFile).not.toHaveBeenCalled();
    });
  });

  describe("deleteLedgerFile", () => {
    const ledgerId = "testuser/test-ledger";
    const BLOB_SHA_1 = "a".repeat(40);

    it("should delete a ledger file", async () => {
      mockFavaApiClient.ledgers.deleteLedgerFile.mockResolvedValue({
        data: { success: true },
      });
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });

      const result = await workflow.deleteLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: {
          path: "accounts.bean",
          sha: BLOB_SHA_1,
          message: "Delete accounts",
        },
      });

      expect(mockFavaApiClient.ledgers.deleteLedgerFile).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        { path: "accounts.bean", sha: BLOB_SHA_1, message: "Delete accounts" },
      );
      expect(result.path).toBe("accounts.bean");
    });

    it("returns the commit the ledger service made", async () => {
      mockFavaApiClient.ledgers.deleteLedgerFile.mockResolvedValue({
        data: { success: true, data: { commit: "c0mm1t5ha" } },
      });
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });

      const result = await workflow.deleteLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: { path: "accounts.bean", sha: BLOB_SHA_1 },
      });

      expect(result).toEqual({ path: "accounts.bean", commit: "c0mm1t5ha" });
    });

    it("returns the commit from changeLedgerFiles when removeIncludes rewrites an includer", async () => {
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            { type: "file", path: "main.bean" },
            { type: "file", path: "second.bean" },
          ],
        },
      });
      mockFavaApiClient.ledgers.getLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              path: "main.bean",
              sha: BLOB_SHA_1,
              content: '; main\ninclude "second.bean"\n',
              encoding: null,
            },
          ],
        },
      });
      mockFavaApiClient.ledgers.changeLedgerFiles.mockResolvedValue({
        data: { success: true, data: { commit: "c0mm1t5ha" } },
      });

      const result = await workflow.deleteLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: {
          path: "second.bean",
          sha: BLOB_SHA_1,
          message: "Drop second",
          removeIncludes: true,
        },
      });

      expect(mockFavaApiClient.ledgers.changeLedgerFiles).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        {
          files: [
            { operation: "delete", path: "second.bean", sha: BLOB_SHA_1 },
            {
              operation: "update",
              path: "main.bean",
              content: Buffer.from("; main\n", "utf-8").toString("base64"),
              sha: BLOB_SHA_1,
            },
          ],
          message: "Drop second",
        },
      );
      expect(mockFavaApiClient.ledgers.deleteLedgerFile).not.toHaveBeenCalled();
      expect(result).toEqual({ path: "second.bean", commit: "c0mm1t5ha" });
    });

    // w31-routine/100: an includer that starts with a byte-order mark is read past it,
    // as the engine reads it, and keeps it when the include is dropped.
    it.each([
      ["a first-line include", 'include "second.bean"\n; main\n', "; main\n"],
      [
        "an include after a first-line odd-quote # line",
        '# a 5" ruler\ninclude "second.bean"\n',
        '# a 5" ruler\n',
      ],
    ])(
      "keeps the byte-order mark of an includer whose include it drops: %s",
      async (_case, before, after) => {
        const bom = Buffer.from([0xef, 0xbb, 0xbf]);
        const bytes = (text: string) =>
          Buffer.concat([bom, Buffer.from(text, "utf-8")]).toString("base64");
        mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
          data: {
            success: true,
            data: [
              { type: "file", path: "main.bean" },
              { type: "file", path: "second.bean" },
            ],
          },
        });
        mockFavaApiClient.ledgers.getLedgerFilesContent.mockResolvedValue({
          data: {
            success: true,
            data: [
              {
                path: "main.bean",
                sha: BLOB_SHA_1,
                content: bytes(before),
                encoding: "base64",
              },
            ],
          },
        });
        mockFavaApiClient.ledgers.changeLedgerFiles.mockResolvedValue({
          data: { success: true, data: { commit: "c0mm1t5ha" } },
        });

        await workflow.deleteLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { path: "second.bean", sha: BLOB_SHA_1, removeIncludes: true },
        });

        expect(
          mockFavaApiClient.ledgers.changeLedgerFiles,
        ).toHaveBeenCalledWith("testuser", "test-ledger", {
          files: [
            { operation: "delete", path: "second.bean", sha: BLOB_SHA_1 },
            {
              operation: "update",
              path: "main.bean",
              content: bytes(after),
              sha: BLOB_SHA_1,
            },
          ],
          message: expect.any(String),
        });
        expect(
          mockFavaApiClient.ledgers.deleteLedgerFile,
        ).not.toHaveBeenCalled();
      },
    );

    it("omits commit when changeLedgerFiles returns no commit for removeIncludes", async () => {
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            { type: "file", path: "main.bean" },
            { type: "file", path: "second.bean" },
          ],
        },
      });
      mockFavaApiClient.ledgers.getLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              path: "main.bean",
              sha: BLOB_SHA_1,
              content: '; main\ninclude "second.bean"\n',
              encoding: null,
            },
          ],
        },
      });
      mockFavaApiClient.ledgers.changeLedgerFiles.mockResolvedValue({
        data: { success: true, data: {} },
      });

      const result = await workflow.deleteLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: {
          path: "second.bean",
          sha: BLOB_SHA_1,
          removeIncludes: true,
        },
      });

      expect(result).toEqual({ path: "second.bean" });
    });

    // w31-routine/066: malformed blob SHAs refuse upfront without calling Gitea.
    it.each(["", "   ", "not-a-sha", "A".repeat(40)])(
      "refuses malformed sha=%j as BadUserInputError without calling Fava",
      async (badSha) => {
        await expect(
          workflow.deleteLedgerFile({
            identity: IDENTITY,
            ledgerId,
            input: { path: "accounts.bean", sha: badSha },
          }),
        ).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "sha" },
        });
        expect(favaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
        expect(
          mockFavaApiClient.ledgers.deleteLedgerFile,
        ).not.toHaveBeenCalled();
      },
    );

    // w23-routine/m4/t002: the workflow path guards includes exactly like the
    // repo-service path — same scan, same message.
    it("should refuse deleting a still-included file naming the includers", async () => {
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            { type: "file", path: "main.bean" },
            { type: "file", path: "second.bean" },
          ],
        },
      });
      mockFavaApiClient.ledgers.getLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              path: "main.bean",
              sha: BLOB_SHA_1,
              content: 'include "second.bean"\n',
              encoding: null,
            },
          ],
        },
      });

      await expect(
        workflow.deleteLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { path: "second.bean", sha: BLOB_SHA_1 },
        }),
      ).rejects.toThrow(/second\.bean is still included by main\.bean/);
      expect(mockFavaApiClient.ledgers.deleteLedgerFile).not.toHaveBeenCalled();
    });

    it("should throw error when path is empty", async () => {
      await expect(
        workflow.deleteLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { path: "", sha: BLOB_SHA_1 },
        }),
      ).rejects.toThrow(BadUserInputError);
    });

    it("should throw error when trying to delete main.bean", async () => {
      await expect(
        workflow.deleteLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { path: "main.bean", sha: BLOB_SHA_1 },
        }),
      ).rejects.toThrow(BadUserInputError);
    });

    it("should throw error when delete file fails", async () => {
      mockFavaApiClient.ledgers.deleteLedgerFile.mockResolvedValue({
        data: { success: false },
      });
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });

      await expect(
        workflow.deleteLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { path: "test.bean", sha: BLOB_SHA_1 },
        }),
      ).rejects.toThrow(OperationNotAllowedError);
    });
  });

  describe("getLedgerFile", () => {
    const ledgerId = "testuser/test-ledger";

    it("should get file content", async () => {
      mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
        data: {
          success: true,
          data: {
            path: "main.bean",
            content: "2024-01-01 * Opening\n",
            sha: "abc123",
            encoding: "base64",
          },
        },
      });

      const result = await workflow.getLedgerFile({
        ledgerId,
        identity: IDENTITY,
        args: { path: "main.bean" },
      });

      expect(mockFavaApiClient.ledgers.getLedgerFile).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        { path: "main.bean" },
      );
      expect(result?.path).toBe("main.bean");
      expect(result?.content).toBe("2024-01-01 * Opening\n");
    });

    it("should throw error when get file fails", async () => {
      mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.getLedgerFile({
          ledgerId,
          identity: IDENTITY,
          args: { path: "test.bean" },
        }),
      ).rejects.toThrow(InternalServerError);
    });

    describe("missing files and directories (w21/201)", () => {
      const read = (missingAsError?: boolean) =>
        workflow.getLedgerFile({
          ledgerId,
          identity: IDENTITY,
          args: { path: "nope.bean", missingAsError },
        });

      it("returns null for a missing file by default (shipped clients)", async () => {
        mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
          data: { success: true, data: null },
        });
        await expect(read()).resolves.toBeNull();
      });

      it("fails a missing file with NOT_FOUND when asked", async () => {
        mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
          data: { success: true, data: null },
        });
        await expect(read(true)).rejects.toMatchObject({
          category: ErrorCategory.NOT_FOUND,
        });
      });

      it("fails a directory path with BAD_USER_INPUT when asked", async () => {
        mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
          data: {
            success: true,
            data: { path: "nope.bean", type: "dir", sha: "x", size: 0 },
          },
        });
        await expect(read(true)).rejects.toThrow(BadUserInputError);
      });

      it("fails a directory path with BAD_USER_INPUT when upstream getLedgerFile returns null (w31-routine/087)", async () => {
        mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
          data: { success: true, data: null },
        });
        mockFavaApiClient.ledgers.getLedgerFilesContent.mockResolvedValue({
          data: {
            success: true,
            data: [{ path: "reports", type: "dir", sha: "d1", size: 0 }],
          },
        });

        await expect(
          workflow.getLedgerFile({
            ledgerId,
            identity: IDENTITY,
            args: { path: "reports", missingAsError: true },
          }),
        ).rejects.toMatchObject({
          category: ErrorCategory.BAD_USER_INPUT,
          message: "reports is a directory, not a file",
        });

        await expect(
          workflow.getLedgerFile({
            ledgerId,
            identity: IDENTITY,
            args: { path: "reports", missingAsError: false },
          }),
        ).resolves.toBeNull();
      });

      it("passes a coded upstream failure through instead of INTERNAL_SERVER_ERROR", async () => {
        mockFavaApiClient.ledgers.getLedgerFile.mockRejectedValue(
          new NotFoundError("File", "nope.bean"),
        );
        await expect(read()).rejects.toThrow(NotFoundError);
      });
    });

    it("rejects traversal before provisioning a ledger client", async () => {
      await expect(
        workflow.getLedgerFile({
          ledgerId,
          identity: IDENTITY,
          args: { path: "../../private/main.bean" },
        }),
      ).rejects.toThrow(BadUserInputError);
      expect(favaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
    });
  });

  describe("getLedgerDirContent", () => {
    const ledgerId = "testuser/test-ledger";

    it("should get directory content", async () => {
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            { path: "main.bean", content: null, sha: "abc123", encoding: null },
            {
              path: "accounts.bean",
              content: null,
              sha: "def456",
              encoding: null,
            },
          ],
        },
      });

      const result = await workflow.getLedgerDirContent({
        ledgerId,
        identity: IDENTITY,
        args: { dirPath: "reports" },
      });

      expect(
        mockFavaApiClient.ledgers.getLedgerDirContent,
      ).toHaveBeenCalledWith("testuser", "test-ledger", {
        dir_path: "reports",
      });
      expect(result).toHaveLength(2);
      expect(result[0].path).toBe("main.bean");
      expect(result[1].path).toBe("accounts.bean");
    });

    it("should throw error when get dir content fails", async () => {
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.getLedgerDirContent({
          ledgerId,
          identity: IDENTITY,
          args: {},
        }),
      ).rejects.toThrow(InternalServerError);
    });

    it("rejects a traversal directory before provisioning a ledger client", async () => {
      await expect(
        workflow.getLedgerDirContent({
          ledgerId,
          identity: IDENTITY,
          args: { dirPath: "../private" },
        }),
      ).rejects.toThrow(BadUserInputError);
      expect(favaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
    });
  });

  describe("renameLedgerFile", () => {
    const ledgerId = "testuser/test-ledger";
    const oldFile = {
      name: "old.bean",
      path: "old.bean",
      type: "file",
      sha: "sha-old",
      size: 8,
      content: "; Café\n",
      encoding: null,
    };

    beforeEach(() => {
      mockFavaApiClient.ledgers.getLedgerFile.mockImplementation(
        async (_o, _n, query: { path: string }) => ({
          data: {
            success: true,
            data: query.path === "old.bean" ? oldFile : null,
          },
        }),
      );
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              name: "old.bean",
              path: "old.bean",
              type: "file",
              sha: "sha-old",
              size: 8,
            },
          ],
        },
      });
      mockFavaApiClient.ledgers.changeLedgerFiles.mockResolvedValue({
        data: { success: true },
      });
      const reports = mockFavaApiClient.reports as unknown as Record<
        string,
        jest.Mock
      >;
      reports.checkProjectedErrors = jest.fn().mockResolvedValue({
        data: { success: true, data: [] },
      });
      reports.getProjectedSourceFiles = jest.fn().mockResolvedValue({
        data: { success: true, data: [] },
      });
      reports.getLedgerAccounts = jest.fn().mockResolvedValue({
        data: { success: true, data: {} },
      });
    });

    it("should rename a ledger file preserving content", async () => {
      const result = await workflow.renameLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: {
          oldPath: "old.bean",
          newPath: "new.bean",
          message: "Rename file",
        },
      });

      expect(mockFavaApiClient.ledgers.changeLedgerFiles).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        {
          files: [
            {
              operation: "create",
              path: "new.bean",
              content: Buffer.from("; Café\n", "utf-8").toString("base64"),
            },
            { operation: "delete", path: "old.bean", sha: "sha-old" },
          ],
          message: "Rename file",
        },
      );
      expect(result.oldPath).toBe("old.bean");
      expect(result.newPath).toBe("new.bean");
      expect(result.updatedIncludes).toEqual([]);
    });

    it("should default the commit message to Rename a → b", async () => {
      await workflow.renameLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: { oldPath: "old.bean", newPath: "new.bean" },
      });

      expect(mockFavaApiClient.ledgers.changeLedgerFiles).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        expect.objectContaining({ message: "Rename old.bean → new.bean" }),
      );
    });

    it("should refuse when the target already exists", async () => {
      mockFavaApiClient.ledgers.getLedgerFile.mockImplementation(
        async (_o, _n, query: { path: string }) => ({
          data: {
            success: true,
            data:
              query.path === "old.bean"
                ? oldFile
                : query.path === "new.bean"
                  ? { ...oldFile, path: "new.bean", sha: "sha-new" }
                  : null,
          },
        }),
      );

      await expect(
        workflow.renameLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { oldPath: "old.bean", newPath: "new.bean" },
        }),
      ).rejects.toThrow(BadUserInputError);
      expect(
        mockFavaApiClient.ledgers.changeLedgerFiles,
      ).not.toHaveBeenCalled();
    });

    it("should refuse when the old path is still included", async () => {
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              name: "main.bean",
              path: "main.bean",
              type: "file",
              sha: "sha-main",
              size: 18,
            },
            {
              name: "old.bean",
              path: "old.bean",
              type: "file",
              sha: "sha-old",
              size: 8,
            },
          ],
        },
      });
      mockFavaApiClient.ledgers.getLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              name: "main.bean",
              path: "main.bean",
              type: "file",
              sha: "sha-main",
              size: 18,
              content: 'include "old.bean"\n',
              encoding: null,
            },
          ],
        },
      });

      await expect(
        workflow.renameLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { oldPath: "old.bean", newPath: "new.bean" },
        }),
      ).rejects.toThrow(/still included by main\.bean/);
      expect(
        mockFavaApiClient.ledgers.changeLedgerFiles,
      ).not.toHaveBeenCalled();
    });

    it("should rewrite includes with updateIncludes in the same commit", async () => {
      mockFavaApiClient.ledgers.getLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              name: "main.bean",
              path: "main.bean",
              type: "file",
              sha: "sha-main",
              size: 18,
            },
            {
              name: "old.bean",
              path: "old.bean",
              type: "file",
              sha: "sha-old",
              size: 8,
            },
          ],
        },
      });
      mockFavaApiClient.ledgers.getLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              name: "main.bean",
              path: "main.bean",
              type: "file",
              sha: "sha-main",
              size: 18,
              content: 'include "old.bean"\n',
              encoding: null,
            },
          ],
        },
      });

      const result = await workflow.renameLedgerFile({
        identity: IDENTITY,
        ledgerId,
        input: {
          oldPath: "old.bean",
          newPath: "new.bean",
          updateIncludes: true,
        },
      });

      expect(result.updatedIncludes).toEqual(["main.bean"]);
      expect(mockFavaApiClient.ledgers.changeLedgerFiles).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        {
          files: [
            {
              operation: "create",
              path: "new.bean",
              content: Buffer.from("; Café\n", "utf-8").toString("base64"),
            },
            { operation: "delete", path: "old.bean", sha: "sha-old" },
            {
              operation: "update",
              path: "main.bean",
              content: Buffer.from('include "new.bean"\n', "utf-8").toString(
                "base64",
              ),
              sha: "sha-main",
            },
          ],
          message: "Rename old.bean → new.bean",
        },
      );
    });

    it("should refuse when oldPath is an existing directory (w31-routine/087)", async () => {
      mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
        data: { success: true, data: null },
      });
      mockFavaApiClient.ledgers.getLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [{ path: "reports", type: "dir", sha: "d1", size: 0 }],
        },
      });

      await expect(
        workflow.renameLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { oldPath: "reports", newPath: "reports2" },
        }),
      ).rejects.toMatchObject({
        category: ErrorCategory.BAD_USER_INPUT,
        message: "reports is a directory, not a file",
        metadata: expect.objectContaining({ field: "oldPath" }),
      });
      expect(
        mockFavaApiClient.ledgers.changeLedgerFiles,
      ).not.toHaveBeenCalled();
    });

    it("should throw NOT_FOUND when oldPath does not exist", async () => {
      mockFavaApiClient.ledgers.getLedgerFile.mockResolvedValue({
        data: { success: true, data: null },
      });
      mockFavaApiClient.ledgers.getLedgerFilesContent.mockResolvedValue({
        data: { success: true, data: [] },
      });

      await expect(
        workflow.renameLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { oldPath: "missing.bean", newPath: "new.bean" },
        }),
      ).rejects.toThrow(NotFoundError);
      expect(
        mockFavaApiClient.ledgers.changeLedgerFiles,
      ).not.toHaveBeenCalled();
    });

    it("should throw error when rename fails", async () => {
      mockFavaApiClient.ledgers.changeLedgerFiles.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.renameLedgerFile({
          identity: IDENTITY,
          ledgerId,
          input: { oldPath: "old.bean", newPath: "new.bean" },
        }),
      ).rejects.toThrow(OperationNotAllowedError);
    });

    // w31-routine/619: renaming an unloaded file into a path matched by a glob
    // include newly loads it and activates any invalid custom "budget" inside,
    // while renaming an already-loaded file carrying a pre-existing broken
    // budget must not report it as new.
    describe("budget validation on rename (w31-routine/619)", () => {
      const setupBudgetRename = ({
        files,
        loadedBefore,
        loadedAfter,
        accounts = [],
        journalOpens = [],
        journalCloses = [],
      }: {
        files: Record<string, string>;
        loadedBefore: string[];
        loadedAfter: string[];
        accounts?: string[];
        journalOpens?: {
          account: string;
          currencies: string[] | null;
          source: { path: string; lineno: number };
        }[];
        journalCloses?: {
          account: string;
          date: string;
          source: { path: string; lineno: number };
        }[];
      }) => {
        mockFavaApiClient.ledgers.getLedgerFile.mockImplementation(
          async (_o, _n, query: { path: string }) => ({
            data: {
              success: true,
              data:
                query.path in files
                  ? {
                      name: query.path.split("/").pop(),
                      path: query.path,
                      type: "file",
                      sha: `sha-${query.path}`,
                      size: files[query.path]!.length,
                      content: files[query.path]!,
                      encoding: null,
                    }
                  : null,
            },
          }),
        );
        mockFavaApiClient.ledgers.getLedgerDirContent.mockImplementation(
          async (_o, _n, query?: { dir_path?: string }) => {
            const prefix = query?.dir_path ? `${query.dir_path}/` : "";
            const entries = new Map<
              string,
              { type: string; path: string; name: string }
            >();
            for (const path of Object.keys(files)) {
              if (!path.startsWith(prefix)) continue;
              const rest = path.slice(prefix.length);
              const slash = rest.indexOf("/");
              if (slash === -1) {
                entries.set(path, { type: "file", path, name: rest });
              } else {
                const sub = prefix + rest.slice(0, slash);
                entries.set(sub, {
                  type: "dir",
                  path: sub,
                  name: rest.slice(0, slash),
                });
              }
            }
            return { data: { success: true, data: [...entries.values()] } };
          },
        );
        mockFavaApiClient.ledgers.getLedgerFilesContent.mockImplementation(
          async (_o, _n, body?: { files?: string[] }) => ({
            data: {
              success: true,
              data: (body?.files ?? Object.keys(files))
                .filter((path) => path in files)
                .map((path) => ({
                  name: path.split("/").pop(),
                  path,
                  type: "file",
                  sha: `sha-${path}`,
                  size: files[path]!.length,
                  content: files[path]!,
                  encoding: null,
                })),
            },
          }),
        );
        mockFavaApiClient.ledgers.changeLedgerFiles.mockResolvedValue({
          data: { success: true, data: { commit: "cccccccccccc" } },
        });
        mockFavaApiClient.reports.getLedgerSourceFiles.mockResolvedValue({
          data: { success: true, data: loadedBefore },
        });
        const reports = mockFavaApiClient.reports as unknown as Record<
          string,
          jest.Mock
        >;
        reports.checkProjectedErrors = jest.fn().mockResolvedValue({
          data: { success: true, data: [] },
        });
        reports.getProjectedSourceFiles = jest.fn(
          async (
            _o: string,
            _n: string,
            body?: { files?: { path: string; content: string | null }[] },
          ) => ({
            data: {
              success: true,
              data:
                (body?.files?.length ?? 0) === 0 ? loadedBefore : loadedAfter,
            },
          }),
        );
        reports.getLedgerAccounts = jest.fn().mockResolvedValue({
          data: {
            success: true,
            data: Object.fromEntries(accounts.map((account) => [account, {}])),
          },
        });
        (
          mockFavaApiClient as unknown as {
            journal?: { getJournal: jest.Mock };
          }
        ).journal = {
          getJournal: jest.fn(
            async (
              _o: string,
              _n: string,
              query?: { directive_types?: string[] },
            ) => {
              const items = query?.directive_types?.includes("Close")
                ? journalCloses.map((close) => ({
                    directive_type: "Close",
                    ...close,
                  }))
                : journalOpens.map((open) => ({
                    directive_type: "Open",
                    ...open,
                  }));
              return {
                data: { success: true, data: { items, total: items.length } },
              };
            },
          ),
        };
      };

      it("reports an unopened budget when renaming an unloaded file into a glob include (preview and commit)", async () => {
        for (const dryRun of [true, false]) {
          jest.clearAllMocks();
          setupBudgetRename({
            files: {
              "main.bean":
                'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Food USD\n',
              "txns/dummy.bean": "; keep glob non-empty\n",
              "draft.bean":
                '2026-01-01 custom "budget" Expenses:QA:NeverOpened "monthly" 100 USD\n',
            },
            loadedBefore: ["main.bean", "txns/dummy.bean"],
            loadedAfter: ["main.bean", "txns/dummy.bean", "txns/2026.bean"],
            accounts: ["Expenses:QA:Food"],
          });

          const result = await workflow.renameLedgerFile({
            identity: IDENTITY,
            ledgerId,
            input: { oldPath: "draft.bean", newPath: "txns/2026.bean", dryRun },
          });

          expect(result.validation).toEqual({
            valid: false,
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [
              {
                message:
                  "budget account Expenses:QA:NeverOpened is not opened in this ledger, nor is any account under it; nearest: Expenses:QA:Food",
                source: "txns/2026.bean:1",
              },
            ],
          });
        }
      });

      it("reports wrong-currency and post-close budgets when renaming an unloaded file into a glob include (preview and commit)", async () => {
        for (const dryRun of [true, false]) {
          jest.clearAllMocks();
          setupBudgetRename({
            files: {
              "main.bean":
                'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
              "txns/dummy.bean": "; keep glob non-empty\n",
              "draft.bean":
                '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n',
            },
            loadedBefore: ["main.bean", "txns/dummy.bean"],
            loadedAfter: ["main.bean", "txns/dummy.bean", "txns/2026.bean"],
            accounts: ["Expenses:QA:Bud"],
            journalOpens: [
              {
                account: "Expenses:QA:Bud",
                currencies: ["USD"],
                source: { path: "main.bean", lineno: 2 },
              },
            ],
          });

          const wrongCurrency = await workflow.renameLedgerFile({
            identity: IDENTITY,
            ledgerId,
            input: { oldPath: "draft.bean", newPath: "txns/2026.bean", dryRun },
          });
          expect(wrongCurrency.validation).toEqual({
            valid: false,
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [
              {
                message:
                  "Expenses:QA:Bud is opened at main.bean:2 for USD only, so a EUR budget on Expenses:QA:Bud would match no spending: budget reports never convert currencies. Budget in USD, or widen that open.",
                source: "txns/2026.bean:1",
              },
            ],
          });

          jest.clearAllMocks();
          setupBudgetRename({
            files: {
              "main.bean":
                'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Open USD\n2026-01-01 open Expenses:QA:Closed USD\n2026-03-01 close Expenses:QA:Closed\n',
              "txns/dummy.bean": "; keep glob non-empty\n",
              "draft.bean":
                '2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD\n',
            },
            loadedBefore: ["main.bean", "txns/dummy.bean"],
            loadedAfter: ["main.bean", "txns/dummy.bean", "txns/2026.bean"],
            accounts: ["Expenses:QA:Open", "Expenses:QA:Closed"],
            journalOpens: [
              {
                account: "Expenses:QA:Open",
                currencies: ["USD"],
                source: { path: "main.bean", lineno: 2 },
              },
              {
                account: "Expenses:QA:Closed",
                currencies: ["USD"],
                source: { path: "main.bean", lineno: 3 },
              },
            ],
            journalCloses: [
              {
                account: "Expenses:QA:Closed",
                date: "2026-03-01",
                source: { path: "main.bean", lineno: 4 },
              },
            ],
          });

          const postClose = await workflow.renameLedgerFile({
            identity: IDENTITY,
            ledgerId,
            input: { oldPath: "draft.bean", newPath: "txns/2026.bean", dryRun },
          });
          expect(postClose.validation).toEqual({
            valid: false,
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [
              {
                message:
                  "budget account Expenses:QA:Closed is closed on 2026-03-01 at main.bean:4, on or before the budget's date 2026-04-01, so a budget report would match no spending to it: Beancount refuses every posting to a closed account. Budget an account still open on 2026-04-01 (nearest open: Expenses:QA:Open), or open a new one first.",
                source: "txns/2026.bean:1",
              },
            ],
          });
        }
      });

      it("keeps newErrors empty when renaming an already-loaded file carrying pre-existing broken budgets", async () => {
        const legacyBudgets = [
          '2026-01-01 custom "budget" Expenses:QA:NeverOpened "monthly" 100 USD',
          '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR',
          '2026-04-01 custom "budget" Expenses:QA:Closed "monthly" 100 USD',
          "",
        ].join("\n");
        for (const dryRun of [true, false]) {
          jest.clearAllMocks();
          setupBudgetRename({
            files: {
              "main.bean":
                'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n2026-01-01 open Expenses:QA:Closed USD\n2026-03-01 close Expenses:QA:Closed\n',
              "txns/legacy.bean": legacyBudgets,
            },
            loadedBefore: ["main.bean", "txns/legacy.bean"],
            loadedAfter: ["main.bean", "txns/renamed.bean"],
            accounts: ["Expenses:QA:Bud", "Expenses:QA:Closed"],
            journalOpens: [
              {
                account: "Expenses:QA:Bud",
                currencies: ["USD"],
                source: { path: "main.bean", lineno: 2 },
              },
              {
                account: "Expenses:QA:Closed",
                currencies: ["USD"],
                source: { path: "main.bean", lineno: 3 },
              },
            ],
            journalCloses: [
              {
                account: "Expenses:QA:Closed",
                date: "2026-03-01",
                source: { path: "main.bean", lineno: 4 },
              },
            ],
          });

          const result = await workflow.renameLedgerFile({
            identity: IDENTITY,
            ledgerId,
            input: {
              oldPath: "txns/legacy.bean",
              newPath: "txns/renamed.bean",
              dryRun,
            },
          });
          expect(result.validation).toEqual({
            valid: true,
            errorsBefore: 0,
            errorsAfter: 0,
            newErrors: [],
          });
        }
      });

      it("keeps valid: true when moving an unloaded file to another unloaded path or activating a valid budget", async () => {
        for (const dryRun of [true, false]) {
          jest.clearAllMocks();
          setupBudgetRename({
            files: {
              "main.bean":
                'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
              "draft.bean":
                '2026-01-01 custom "budget" Expenses:QA:NeverOpened "monthly" 100 USD\n',
            },
            loadedBefore: ["main.bean"],
            loadedAfter: ["main.bean"],
            accounts: ["Expenses:QA:Bud"],
          });

          const stillUnloaded = await workflow.renameLedgerFile({
            identity: IDENTITY,
            ledgerId,
            input: { oldPath: "draft.bean", newPath: "draft2.bean", dryRun },
          });
          expect(stillUnloaded.validation).toEqual({
            valid: true,
            errorsBefore: 0,
            errorsAfter: 0,
            newErrors: [],
          });

          jest.clearAllMocks();
          setupBudgetRename({
            files: {
              "main.bean":
                'include "txns/*.bean"\n2026-01-01 open Expenses:QA:Bud USD\n',
              "txns/dummy.bean": "; keep glob non-empty\n",
              "draft.bean":
                '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 USD\n',
            },
            loadedBefore: ["main.bean", "txns/dummy.bean"],
            loadedAfter: ["main.bean", "txns/dummy.bean", "txns/2026.bean"],
            accounts: ["Expenses:QA:Bud"],
            journalOpens: [
              {
                account: "Expenses:QA:Bud",
                currencies: ["USD"],
                source: { path: "main.bean", lineno: 2 },
              },
            ],
          });

          const validBudget = await workflow.renameLedgerFile({
            identity: IDENTITY,
            ledgerId,
            input: { oldPath: "draft.bean", newPath: "txns/2026.bean", dryRun },
          });
          expect(validBudget.validation).toEqual({
            valid: true,
            errorsBefore: 0,
            errorsAfter: 0,
            newErrors: [],
          });
        }
      });
    });
  });

  describe("getLedgerAttributes", () => {
    const ledgerId = "testuser/test-ledger";

    it("should return ledger attributes", async () => {
      mockFavaApiClient.reports.getLedgerAttributes.mockResolvedValue({
        data: {
          success: true,
          data: {
            accounts: ["Assets:Bank", "Expenses:Food"],
            tags: ["tag1", "tag2"],
            years: [2023, 2024],
            links: ["link1"],
            payees: ["Payee1", "Payee2"],
            currencies: ["USD", "EUR"],
          },
        },
      });

      const result = await workflow.getLedgerAttributes({
        ledgerId,
        identity: IDENTITY,
      });

      expect(
        mockFavaApiClient.reports.getLedgerAttributes,
      ).toHaveBeenCalledWith("testuser", "test-ledger");
      expect(result.accounts).toEqual(["Assets:Bank", "Expenses:Food"]);
      expect(result.tags).toEqual(["tag1", "tag2"]);
      expect(result.years).toEqual([2023, 2024]);
    });

    it("should throw error when get attributes fails", async () => {
      mockFavaApiClient.reports.getLedgerAttributes.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.getLedgerAttributes({ ledgerId, identity: IDENTITY }),
      ).rejects.toThrow(InternalServerError);
    });
  });

  describe("getLedgerOptions", () => {
    const ledgerId = "testuser/test-ledger";

    it("should return ledger options", async () => {
      mockFavaApiClient.reports.getLedgerOptions.mockResolvedValue({
        data: {
          success: true,
          data: {
            title: "My Ledger",
            name_assets: "Assets",
            name_equity: "Equity",
            name_expenses: "Expenses",
            name_income: "Income",
            name_liabilities: "Liabilities",
            account_current_conversions: "Equity:Conversions:Current",
            account_current_earnings: "Equity:Earnings:Current",
            render_commas: false,
            operating_currency: ["USD"],
          },
        },
      });

      const result = await workflow.getLedgerOptions({
        ledgerId,
        identity: IDENTITY,
      });

      expect(mockFavaApiClient.reports.getLedgerOptions).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
      );
      expect(result.title).toBe("My Ledger");
      expect(result.nameAssets).toBe("Assets");
      expect(result.renderCommas).toBe(false);
      expect(result.operatingCurrency).toEqual(["USD"]);
    });

    it("should throw error when get options fails", async () => {
      mockFavaApiClient.reports.getLedgerOptions.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.getLedgerOptions({ ledgerId, identity: IDENTITY }),
      ).rejects.toThrow(InternalServerError);
    });
  });

  describe("getLedgerFavaOptions", () => {
    const ledgerId = "testuser/test-ledger";

    it("should map fava options from snake_case to camelCase", async () => {
      mockFavaApiClient.reports.getLedgerFavaOptions.mockResolvedValue({
        data: {
          success: true,
          data: {
            account_journal_include_children: true,
            auto_reload: false,
            collapse_pattern: ["^Assets:.*:.*$"],
            conversion_currencies: ["USD", "EUR"],
            currency_column: 61,
            default_page: "income_statement/",
            fiscal_year_end: { month: 12, day: 31 },
            indent: 2,
            invert_income_liabilities_equity: false,
            language: "en",
            locale: "en_US",
            show_accounts_with_zero_balance: true,
            show_accounts_with_zero_transactions: true,
            show_closed_accounts: false,
            sidebar_show_queries: 5,
            unrealized: "Unrealized",
            upcoming_events: 7,
            uptodate_indicator_grey_lookback_days: 60,
            use_external_editor: false,
          },
        },
      });

      const result = await workflow.getLedgerFavaOptions({
        ledgerId,
        identity: IDENTITY,
      });

      expect(
        mockFavaApiClient.reports.getLedgerFavaOptions,
      ).toHaveBeenCalledWith("testuser", "test-ledger");
      expect(result.accountJournalIncludeChildren).toBe(true);
      expect(result.collapsePattern).toEqual(["^Assets:.*:.*$"]);
      expect(result.fiscalYearEnd).toEqual({ month: 12, day: 31 });
      expect(result.language).toBe("en");
      expect(result.locale).toBe("en_US");
    });

    it("should handle null language and locale", async () => {
      mockFavaApiClient.reports.getLedgerFavaOptions.mockResolvedValue({
        data: {
          success: true,
          data: {
            account_journal_include_children: true,
            auto_reload: false,
            collapse_pattern: [],
            conversion_currencies: [],
            currency_column: 61,
            default_page: "income_statement/",
            fiscal_year_end: { month: 12, day: 31 },
            indent: 2,
            invert_income_liabilities_equity: false,
            language: null,
            locale: null,
            show_accounts_with_zero_balance: true,
            show_accounts_with_zero_transactions: true,
            show_closed_accounts: false,
            sidebar_show_queries: 5,
            unrealized: "Unrealized",
            upcoming_events: 7,
            uptodate_indicator_grey_lookback_days: 60,
            use_external_editor: false,
          },
        },
      });

      const result = await workflow.getLedgerFavaOptions({
        ledgerId,
        identity: IDENTITY,
      });

      expect(result.language).toBeNull();
      expect(result.locale).toBeNull();
    });

    it("should throw error when get fava options fails", async () => {
      mockFavaApiClient.reports.getLedgerFavaOptions.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        workflow.getLedgerFavaOptions({ ledgerId, identity: IDENTITY }),
      ).rejects.toThrow(InternalServerError);
    });
  });

  describe("starLedger", () => {
    const ledgerId = "testuser/test-ledger";

    it("should star a ledger successfully", async () => {
      const giteaClient = {
        user: {
          userCurrentPutStar: jest.fn().mockResolvedValue({ status: 204 }),
        },
      };
      giteaClientFactory.getUserApiClient.mockResolvedValue(giteaClient);

      const result = await workflow.starLedger({
        identity: IDENTITY,
        ledgerId,
      });

      expect(giteaClient.user.userCurrentPutStar).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        { format: "json" },
      );
      expect(result.success).toBe(true);
      expect(result.isStarred).toBe(true);
    });

    it("should return failure when starring throws an error", async () => {
      const giteaClient = {
        user: {
          userCurrentPutStar: jest
            .fn()
            .mockRejectedValue(new Error("Network error")),
        },
      };
      giteaClientFactory.getUserApiClient.mockResolvedValue(giteaClient);

      const result = await workflow.starLedger({
        identity: IDENTITY,
        ledgerId,
      });

      expect(result.success).toBe(false);
      expect(result.isStarred).toBe(false);
    });

    it("does not provision a Gitea writer when authorization denies", async () => {
      authorization.authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(
        workflow.starLedger({ identity: IDENTITY, ledgerId }),
      ).rejects.toThrow("denied");
      expect(giteaClientFactory.getUserApiClient).not.toHaveBeenCalled();
    });

    it("throws BadUserInputError for an invalid ledger id without authorizing or calling Gitea", async () => {
      await expect(
        workflow.starLedger({ identity: IDENTITY, ledgerId: "invalid" }),
      ).rejects.toThrow(BadUserInputError);
      expect(authorization.authorizeOrThrow).not.toHaveBeenCalled();
      expect(giteaClientFactory.getUserApiClient).not.toHaveBeenCalled();
    });
  });

  describe("unstarLedger", () => {
    const ledgerId = "testuser/test-ledger";

    it("should unstar a ledger successfully", async () => {
      const giteaClient = {
        user: {
          userCurrentDeleteStar: jest.fn().mockResolvedValue({ status: 204 }),
        },
      };
      giteaClientFactory.getUserApiClient.mockResolvedValue(giteaClient);

      const result = await workflow.unstarLedger({
        identity: IDENTITY,
        ledgerId,
      });

      expect(giteaClient.user.userCurrentDeleteStar).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        { format: "json" },
      );
      expect(result.success).toBe(true);
      expect(result.isStarred).toBe(false);
    });

    it("should return failure when unstarring throws an error", async () => {
      const giteaClient = {
        user: {
          userCurrentDeleteStar: jest
            .fn()
            .mockRejectedValue(new Error("Network error")),
        },
      };
      giteaClientFactory.getUserApiClient.mockResolvedValue(giteaClient);

      const result = await workflow.unstarLedger({
        identity: IDENTITY,
        ledgerId,
      });

      expect(result.success).toBe(false);
      expect(result.isStarred).toBe(true);
    });

    it("throws BadUserInputError for an invalid ledger id without authorizing or calling Gitea", async () => {
      await expect(
        workflow.unstarLedger({ identity: IDENTITY, ledgerId: "invalid" }),
      ).rejects.toThrow(BadUserInputError);
      expect(authorization.authorizeOrThrow).not.toHaveBeenCalled();
      expect(giteaClientFactory.getUserApiClient).not.toHaveBeenCalled();
    });
  });

  // w23-routine/009: REST and MCP read the caller's star state through this.
  describe("getLedgerMetadata", () => {
    const ledgerId = "testuser/test-ledger";
    const starring = jest.fn();
    beforeEach(() => {
      starring.mockReset().mockResolvedValue({ status: 204 });
      giteaClientFactory.getUserApiClient.mockResolvedValue({
        user: { userCurrentCheckStarring: starring },
      });
      mockFavaApiClient.ledgers.getLedger.mockResolvedValue({
        data: {
          success: true,
          data: {
            id: 1,
            name: "test-ledger",
            full_name: ledgerId,
            private: false,
            empty: false,
          },
        },
      });
    });

    it("adds the caller's star state to the ledger", async () => {
      const result = await workflow.getLedgerMetadata({
        ledgerId,
        identity: IDENTITY,
      });
      expect(result).toMatchObject({ id: ledgerId, isStarred: true });
    });

    it("leaves star state out for an anonymous reader without checking it", async () => {
      const result = await workflow.getLedgerMetadata({ ledgerId });
      expect(result.id).toBe(ledgerId);
      expect(result).not.toHaveProperty("isStarred");
      expect(starring).not.toHaveBeenCalled();
    });

    it("still returns the metadata when the star check alone is refused", async () => {
      authorization.authorizeOrThrow
        .mockResolvedValueOnce({ allowed: true })
        .mockRejectedValueOnce(new ForbiddenError("no social read"));
      const result = await workflow.getLedgerMetadata({
        ledgerId,
        identity: IDENTITY,
      });
      expect(result.id).toBe(ledgerId);
      expect(result).not.toHaveProperty("isStarred");
    });

    it("does not hide an authorization outage", async () => {
      authorization.authorizeOrThrow
        .mockResolvedValueOnce({ allowed: true })
        .mockRejectedValueOnce(new ServiceUnavailableError("Authorization"));
      await expect(
        workflow.getLedgerMetadata({ ledgerId, identity: IDENTITY }),
      ).rejects.toThrow(ServiceUnavailableError);
    });
  });

  describe("isLedgerStarred", () => {
    const mockLedger: Ledger = {
      id: "testuser/test-ledger",
      name: "test-ledger",
      fullName: "testuser/test-ledger",
      description: "Test ledger",
      private: false,
    } as unknown as Ledger;

    it("should return true when ledger is starred (204)", async () => {
      const giteaClient = {
        user: {
          userCurrentCheckStarring: jest
            .fn()
            .mockResolvedValue({ status: 204 }),
        },
      };
      giteaClientFactory.getUserApiClient.mockResolvedValue(giteaClient);

      const result = await workflow.isLedgerStarred({
        ledgerId: mockLedger.id,
        identity: IDENTITY,
      });

      expect(result).toBe(true);
      expect(giteaClient.user.userCurrentCheckStarring).toHaveBeenCalledWith(
        "testuser",
        "test-ledger",
        { format: "json" },
      );
    });

    it("should return false when ledger is not starred (404)", async () => {
      const giteaClient = {
        user: {
          userCurrentCheckStarring: jest
            .fn()
            .mockResolvedValue({ status: 404 }),
        },
      };
      giteaClientFactory.getUserApiClient.mockResolvedValue(giteaClient);

      const result = await workflow.isLedgerStarred({
        ledgerId: mockLedger.id,
        identity: IDENTITY,
      });

      expect(result).toBe(false);
    });

    it("should return undefined when user is not authenticated", async () => {
      const result = await workflow.isLedgerStarred({
        ledgerId: mockLedger.id,
        identity: undefined,
      });

      expect(result).toBeUndefined();
      expect(giteaClientFactory.getUserApiClient).not.toHaveBeenCalled();
    });

    it("should return false when gitea client throws an error", async () => {
      const giteaClient = {
        user: {
          userCurrentCheckStarring: jest
            .fn()
            .mockRejectedValue(new Error("Not found")),
        },
      };
      giteaClientFactory.getUserApiClient.mockResolvedValue(giteaClient);

      const result = await workflow.isLedgerStarred({
        ledgerId: mockLedger.id,
        identity: IDENTITY,
      });

      expect(result).toBe(false);
    });

    it("preserves false for an invalid ledger id without source work", async () => {
      await expect(
        workflow.isLedgerStarred({
          ledgerId: "invalid",
          identity: IDENTITY,
        }),
      ).resolves.toBe(false);
      expect(authorization.authorizeOrThrow).not.toHaveBeenCalled();
      expect(giteaClientFactory.getUserApiClient).not.toHaveBeenCalled();
    });
  });

  // w31-routine/088: revertLedgerCommit runs assertNoPortableTwin on every create
  // operation before dry-run validation or changeLedgerFiles, while ignoring
  // files and emptied directories removed by the same revert.
  describe("revertLedgerCommit", () => {
    const ledgerId = "testuser/test-ledger";
    const parentSha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const commitSha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    const setupRevert = ({
      commitFiles,
      currentFiles = [],
      blobs = {},
      dirs = {},
      accounts = [],
      projectedSourceFiles,
      journalOpens = [],
      journalCloses = [],
      errorsBefore,
      errorsAfter,
    }: {
      commitFiles: { filename: string; status: string }[];
      currentFiles?: { path: string; sha: string; content?: string }[];
      blobs?: Record<string, { sha: string; content: string }>;
      dirs?: Record<string, { path: string; type: "file" | "dir" }[]>;
      accounts?: string[];
      projectedSourceFiles?: string[];
      journalOpens?: {
        account: string;
        currencies?: string[] | null;
        source?: { path: string; lineno: number };
      }[];
      journalCloses?: {
        account: string;
        date: string;
        source?: { path: string; lineno: number };
      }[];
      errorsBefore?: {
        message: string;
        source?: { filename: string; lineno: number };
        code?: string;
      }[];
      errorsAfter?: {
        message: string;
        source?: { filename: string; lineno: number };
        code?: string;
      }[];
    }) => {
      const repoGetAllCommits = jest.fn().mockResolvedValue({
        data: [
          {
            sha: commitSha,
            commit: { message: "Commit subject" },
            parents: [{ sha: parentSha }],
            files: commitFiles,
          },
        ],
      });
      const repoGetContents = jest
        .fn()
        .mockImplementation(
          async (
            _owner: string,
            _repo: string,
            encodedPath: string,
            query?: { ref?: string },
          ) => {
            const path = encodedPath
              .split("/")
              .map(decodeURIComponent)
              .join("/");
            const key = `${query?.ref}:${path}`;
            const blob = blobs[key];
            if (!blob) throw new Response(null, { status: 404 });
            return {
              data: {
                sha: blob.sha,
                content: Buffer.from(blob.content, "utf-8").toString("base64"),
                encoding: "base64",
              },
            };
          },
        );
      giteaClientFactory.getUserApiClient.mockResolvedValue({
        repos: { repoGetAllCommits, repoGetContents },
      });
      mockFavaApiClient.ledgers.getLedgerFilesContent.mockImplementation(
        async (_o: string, _n: string, body?: { files?: string[] }) => ({
          data: {
            success: true,
            data: body?.files
              ? currentFiles.filter((file) => body.files!.includes(file.path))
              : currentFiles,
          },
        }),
      );
      mockFavaApiClient.ledgers.getLedgerDirContent.mockImplementation(
        async (_o: string, _n: string, query?: { dir_path?: string }) => ({
          data: {
            success: true,
            data: dirs[query?.dir_path ?? ""] ?? [],
          },
        }),
      );
      mockFavaApiClient.ledgers.changeLedgerFiles.mockResolvedValue({
        data: { success: true, data: { commit: "cccccccccccc" } },
      });
      const reports = mockFavaApiClient.reports as unknown as Record<
        string,
        jest.Mock
      >;
      reports.checkProjectedErrors = jest.fn().mockResolvedValue({
        data: { success: true, data: errorsAfter ?? [] },
      });
      if (errorsBefore !== undefined || errorsAfter !== undefined) {
        ledgerDataService.getErrors = jest
          .fn()
          .mockResolvedValueOnce(errorsBefore ?? [])
          .mockResolvedValueOnce(errorsAfter ?? []);
      } else {
        delete ledgerDataService.getErrors;
      }
      reports.getLedgerAccounts = jest.fn().mockResolvedValue({
        data: {
          success: true,
          data: Object.fromEntries(accounts.map((account) => [account, {}])),
        },
      });
      if (projectedSourceFiles) {
        reports.getProjectedSourceFiles = jest.fn().mockResolvedValue({
          data: { success: true, data: projectedSourceFiles },
        });
      }
      (
        mockFavaApiClient as unknown as {
          journal?: { getJournal: jest.Mock };
        }
      ).journal = {
        getJournal: jest.fn(
          async (
            _o: string,
            _n: string,
            query?: { directive_types?: string[] },
          ) => {
            const items = query?.directive_types?.includes("Close")
              ? journalCloses.map((close) => ({
                  directive_type: "Close",
                  ...close,
                }))
              : journalOpens.map((open) => ({
                  directive_type: "Open",
                  ...open,
                }));
            return {
              data: { success: true, data: { items, total: items.length } },
            };
          },
        ),
      };
    };

    it.each([
      [
        "case twin",
        "notes.bean",
        [{ path: "Notes.bean", type: "file" as const }],
        /notes\.bean already exists as Notes\.bean/,
      ],
      [
        "Unicode NFD twin",
        "café.bean",
        [{ path: "cafe\u0301.bean", type: "file" as const }],
        /café\.bean already exists as cafe\u0301\.bean/,
      ],
      [
        "invisible-character twin",
        "notes.bean",
        [{ path: "notes\u200b.bean", type: "file" as const }],
        /notes\.bean already exists as notes\u200b\.bean/,
      ],
      [
        "nested file under existing regular file",
        "reports/sub.bean",
        [{ path: "reports", type: "file" as const }],
        /reports\/sub\.bean cannot be created: reports is a file, not a folder/,
      ],
      [
        "nested file under case-colliding folder",
        "Reports/sub.bean",
        [{ path: "reports", type: "dir" as const }],
        /Reports\/sub\.bean already exists as reports/,
      ],
    ])(
      "refuses %s with CONFLICT on both dryRun=true and dryRun=false without writing",
      async (_label, restoredPath, rootEntries, expectedMessage) => {
        for (const dryRun of [true, false]) {
          jest.clearAllMocks();
          setupRevert({
            commitFiles: [{ filename: restoredPath, status: "removed" }],
            blobs: {
              [`${parentSha}:${restoredPath}`]: {
                sha: "blob-1",
                content: "; restored\n",
              },
            },
            dirs: {
              "": [{ path: "main.bean", type: "file" }, ...rootEntries],
            },
          });

          await expect(
            workflow.revertLedgerCommit({
              identity: IDENTITY,
              ledgerId,
              input: { sha: commitSha, dryRun },
            }),
          ).rejects.toMatchObject({
            category: ErrorCategory.CONFLICT,
            message: expect.stringMatching(expectedMessage),
          });
          expect(
            mockFavaApiClient.ledgers.changeLedgerFiles,
          ).not.toHaveBeenCalled();
        }
      },
    );

    it.each([
      [
        "two twin files",
        ["notes.bean", "Notes.bean"],
        // Git lists `Notes.bean` first (w31-routine/425).
        /notes\.bean already exists as Notes\.bean/,
      ],
      [
        "a file and a path beneath it",
        ["reports", "reports/sub.bean"],
        /reports\/sub\.bean cannot be created beside reports/,
      ],
    ])(
      "refuses a legacy commit that deleted %s before any directory lookup",
      async (_label, paths, expectedMessage) => {
        setupRevert({
          commitFiles: paths.map((filename) => ({
            filename,
            status: "removed",
          })),
          blobs: Object.fromEntries(
            paths.map((path, index) => [
              `${parentSha}:${path}`,
              { sha: `blob-${index}`, content: "; restored\n" },
            ]),
          ),
        });

        await expect(
          workflow.revertLedgerCommit({
            identity: IDENTITY,
            ledgerId,
            input: { sha: commitSha, dryRun: true },
          }),
        ).rejects.toMatchObject({
          category: ErrorCategory.CONFLICT,
          message: expect.stringMatching(expectedMessage),
        });
        expect(
          mockFavaApiClient.ledgers.getLedgerDirContent,
        ).not.toHaveBeenCalled();
        expect(
          mockFavaApiClient.ledgers.changeLedgerFiles,
        ).not.toHaveBeenCalled();
      },
    );

    it("allows reverting a case-only file rename commit in one batch", async () => {
      setupRevert({
        commitFiles: [
          { filename: "notes.bean", status: "removed" },
          { filename: "Notes.bean", status: "added" },
        ],
        currentFiles: [{ path: "Notes.bean", sha: "blob-same" }],
        blobs: {
          [`${parentSha}:notes.bean`]: {
            sha: "blob-same",
            content: "; notes\n",
          },
          [`${commitSha}:Notes.bean`]: {
            sha: "blob-same",
            content: "; notes\n",
          },
        },
        dirs: {
          "": [
            { path: "main.bean", type: "file" },
            { path: "Notes.bean", type: "file" },
          ],
        },
      });

      const result = await workflow.revertLedgerCommit({
        identity: IDENTITY,
        ledgerId,
        input: { sha: commitSha, dryRun: false },
      });

      expect(result.commit).toBe("cccccccccccc");
      expect(mockFavaApiClient.ledgers.changeLedgerFiles).toHaveBeenCalledTimes(
        1,
      );
    });

    it("allows reverting a case-only folder rename when the folder is emptied, and refuses when another file remains", async () => {
      setupRevert({
        commitFiles: [
          { filename: "Reports/sub.bean", status: "removed" },
          { filename: "reports/sub.bean", status: "added" },
        ],
        currentFiles: [{ path: "reports/sub.bean", sha: "blob-sub" }],
        blobs: {
          [`${parentSha}:Reports/sub.bean`]: {
            sha: "blob-sub",
            content: "; sub\n",
          },
          [`${commitSha}:reports/sub.bean`]: {
            sha: "blob-sub",
            content: "; sub\n",
          },
        },
        dirs: {
          "": [
            { path: "main.bean", type: "file" },
            { path: "reports", type: "dir" },
          ],
          reports: [{ path: "reports/sub.bean", type: "file" }],
        },
      });

      const allowed = await workflow.revertLedgerCommit({
        identity: IDENTITY,
        ledgerId,
        input: { sha: commitSha, dryRun: true },
      });
      expect(allowed.files).toEqual([
        { path: "Reports/sub.bean", change: "created" },
        { path: "reports/sub.bean", change: "deleted" },
      ]);

      // A surviving sibling keeps `reports/` alive, so restoring `Reports/sub.bean`
      // would create colliding folders `Reports/` and `reports/`.
      setupRevert({
        commitFiles: [
          { filename: "Reports/sub.bean", status: "removed" },
          { filename: "reports/sub.bean", status: "added" },
        ],
        currentFiles: [{ path: "reports/sub.bean", sha: "blob-sub" }],
        blobs: {
          [`${parentSha}:Reports/sub.bean`]: {
            sha: "blob-sub",
            content: "; sub\n",
          },
          [`${commitSha}:reports/sub.bean`]: {
            sha: "blob-sub",
            content: "; sub\n",
          },
        },
        dirs: {
          "": [
            { path: "main.bean", type: "file" },
            { path: "reports", type: "dir" },
          ],
          reports: [
            { path: "reports/sub.bean", type: "file" },
            { path: "reports/other.bean", type: "file" },
          ],
        },
      });

      await expect(
        workflow.revertLedgerCommit({
          identity: IDENTITY,
          ledgerId,
          input: { sha: commitSha, dryRun: true },
        }),
      ).rejects.toMatchObject({
        category: ErrorCategory.CONFLICT,
        message: expect.stringMatching(
          /Reports\/sub\.bean already exists as reports/,
        ),
      });
    });

    // w31-routine/425: Gitea lists a commit's files by status group, in an
    // order that changes from one call to the next, so the same revert
    // previewed its files in a different order on identical calls.
    it("previews a mixed commit's files in git's order whatever order Gitea lists them in", async () => {
      const rows = [
        { filename: "z.bean", status: "added" },
        { filename: "a.bean", status: "removed" },
        { filename: "main.bean", status: "modified" },
      ];
      const orders = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ].map((order) => order.map((index) => rows[index]!));
      for (const commitFiles of orders) {
        setupRevert({
          commitFiles,
          currentFiles: [
            { path: "main.bean", sha: "blob-new" },
            { path: "z.bean", sha: "blob-z" },
          ],
          blobs: {
            [`${parentSha}:a.bean`]: { sha: "blob-a", content: "; a\n" },
            [`${parentSha}:main.bean`]: { sha: "blob-old", content: "; old\n" },
            [`${commitSha}:main.bean`]: { sha: "blob-new", content: "; new\n" },
            [`${commitSha}:z.bean`]: { sha: "blob-z", content: "; z\n" },
          },
          dirs: {
            "": [
              { path: "main.bean", type: "file" },
              { path: "z.bean", type: "file" },
            ],
          },
        });

        const preview = await workflow.revertLedgerCommit({
          identity: IDENTITY,
          ledgerId,
          input: { sha: commitSha, dryRun: true },
        });
        expect(preview.files).toEqual([
          { path: "a.bean", change: "created" },
          { path: "main.bean", change: "updated" },
          { path: "z.bean", change: "deleted" },
        ]);
      }
    });

    it("skips directory lookups when a revert creates no files", async () => {
      setupRevert({
        commitFiles: [{ filename: "main.bean", status: "modified" }],
        currentFiles: [{ path: "main.bean", sha: "blob-new" }],
        blobs: {
          [`${parentSha}:main.bean`]: { sha: "blob-old", content: "; old\n" },
          [`${commitSha}:main.bean`]: { sha: "blob-new", content: "; new\n" },
        },
      });

      await workflow.revertLedgerCommit({
        identity: IDENTITY,
        ledgerId,
        input: { sha: commitSha, dryRun: true },
      });
      expect(
        mockFavaApiClient.ledgers.getLedgerDirContent,
      ).not.toHaveBeenCalled();
    });

    it("denies unauthorized callers before touching Gitea or directory listings", async () => {
      authorization.authorizeOrThrow.mockRejectedValueOnce(
        new ForbiddenError("write required"),
      );
      await expect(
        workflow.revertLedgerCommit({
          identity: IDENTITY,
          ledgerId,
          input: { sha: commitSha, dryRun: true },
        }),
      ).rejects.toThrow(ForbiddenError);
      expect(giteaClientFactory.getUserApiClient).not.toHaveBeenCalled();
      expect(
        mockFavaApiClient.ledgers.getLedgerDirContent,
      ).not.toHaveBeenCalled();
    });

    // w31-routine/601: validationServices must wire getOpensUnder and
    // getClosesUnder so revertLedgerCommit flags wrong-currency and post-close
    // budgets restored by a revert, on both preview and commit.
    it("reports a wrong-currency budget restored by reverting a fix commit (preview and commit)", async () => {
      const broken =
        '2026-01-01 open Expenses:QA:Bud USD\n2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n';
      const fixed =
        '2026-01-01 open Expenses:QA:Bud USD\n2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 USD\n';
      for (const dryRun of [true, false]) {
        jest.clearAllMocks();
        setupRevert({
          commitFiles: [{ filename: "main.bean", status: "modified" }],
          currentFiles: [
            { path: "main.bean", sha: "blob-fixed", content: fixed },
          ],
          blobs: {
            [`${parentSha}:main.bean`]: { sha: "blob-broken", content: broken },
            [`${commitSha}:main.bean`]: { sha: "blob-fixed", content: fixed },
          },
          accounts: ["Expenses:QA:Bud"],
          projectedSourceFiles: ["main.bean"],
          journalOpens: [
            {
              account: "Expenses:QA:Bud",
              currencies: ["USD"],
              source: { path: "main.bean", lineno: 1 },
            },
          ],
        });

        const result = await workflow.revertLedgerCommit({
          identity: IDENTITY,
          ledgerId,
          input: { sha: commitSha, dryRun },
        });
        expect(result.validation).toEqual({
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [
            {
              message:
                "Expenses:QA:Bud is opened at main.bean:1 for USD only, so a EUR budget on Expenses:QA:Bud would match no spending: budget reports never convert currencies. Budget in USD, or widen that open.",
              source: "main.bean:2",
            },
          ],
        });
      }
    });

    it("reports wrong-currency and post-close budgets restored in a separate budgets file via getOpensUnder and getClosesUnder", async () => {
      const wrongCurrency =
        '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 EUR\n';
      const fixedCurrency =
        '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 USD\n';
      const postClose =
        '2026-04-01 custom "budget" Expenses:QA:Old "monthly" 100 USD\n';
      const preClose =
        '2026-02-01 custom "budget" Expenses:QA:Old "monthly" 100 USD\n';

      for (const dryRun of [true, false]) {
        jest.clearAllMocks();
        setupRevert({
          commitFiles: [{ filename: "budgets.bean", status: "modified" }],
          currentFiles: [
            {
              path: "budgets.bean",
              sha: "blob-fixed",
              content: fixedCurrency,
            },
          ],
          blobs: {
            [`${parentSha}:budgets.bean`]: {
              sha: "blob-broken",
              content: wrongCurrency,
            },
            [`${commitSha}:budgets.bean`]: {
              sha: "blob-fixed",
              content: fixedCurrency,
            },
          },
          accounts: ["Expenses:QA:Bud"],
          projectedSourceFiles: ["main.bean", "budgets.bean"],
          journalOpens: [
            {
              account: "Expenses:QA:Bud",
              currencies: ["USD"],
              source: { path: "main.bean", lineno: 2 },
            },
          ],
        });

        const currencyResult = await workflow.revertLedgerCommit({
          identity: IDENTITY,
          ledgerId,
          input: { sha: commitSha, dryRun },
        });
        expect(currencyResult.validation).toEqual({
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [
            {
              message:
                "Expenses:QA:Bud is opened at main.bean:2 for USD only, so a EUR budget on Expenses:QA:Bud would match no spending: budget reports never convert currencies. Budget in USD, or widen that open.",
              source: "budgets.bean:1",
            },
          ],
        });

        jest.clearAllMocks();
        setupRevert({
          commitFiles: [{ filename: "budgets.bean", status: "modified" }],
          currentFiles: [
            { path: "budgets.bean", sha: "blob-pre", content: preClose },
          ],
          blobs: {
            [`${parentSha}:budgets.bean`]: {
              sha: "blob-post",
              content: postClose,
            },
            [`${commitSha}:budgets.bean`]: {
              sha: "blob-pre",
              content: preClose,
            },
          },
          accounts: ["Expenses:QA:Bud", "Expenses:QA:Old"],
          projectedSourceFiles: ["main.bean", "budgets.bean"],
          journalOpens: [
            {
              account: "Expenses:QA:Bud",
              currencies: ["USD"],
              source: { path: "main.bean", lineno: 2 },
            },
            {
              account: "Expenses:QA:Old",
              currencies: ["USD"],
              source: { path: "main.bean", lineno: 3 },
            },
          ],
          journalCloses: [
            {
              account: "Expenses:QA:Old",
              date: "2026-03-01",
              source: { path: "main.bean", lineno: 4 },
            },
          ],
        });

        const closeResult = await workflow.revertLedgerCommit({
          identity: IDENTITY,
          ledgerId,
          input: { sha: commitSha, dryRun },
        });
        expect(closeResult.validation).toEqual({
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [
            {
              message:
                "budget account Expenses:QA:Old is closed on 2026-03-01 at main.bean:4, on or before the budget's date 2026-04-01, so a budget report would match no spending to it: Beancount refuses every posting to a closed account. Budget an account still open on 2026-04-01 (nearest open: Expenses:QA:Bud), or open a new one first.",
              source: "budgets.bean:1",
            },
          ],
        });
      }
    });

    it("keeps valid: true when reverting a clean budget edit", async () => {
      const before =
        '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 100 USD\n';
      const after =
        '2026-01-01 custom "budget" Expenses:QA:Bud "monthly" 200 USD\n';
      for (const dryRun of [true, false]) {
        jest.clearAllMocks();
        setupRevert({
          commitFiles: [{ filename: "budgets.bean", status: "modified" }],
          currentFiles: [
            { path: "budgets.bean", sha: "blob-after", content: after },
          ],
          blobs: {
            [`${parentSha}:budgets.bean`]: {
              sha: "blob-before",
              content: before,
            },
            [`${commitSha}:budgets.bean`]: {
              sha: "blob-after",
              content: after,
            },
          },
          accounts: ["Expenses:QA:Bud"],
          projectedSourceFiles: ["main.bean", "budgets.bean"],
          journalOpens: [
            {
              account: "Expenses:QA:Bud",
              currencies: ["USD"],
              source: { path: "main.bean", lineno: 2 },
            },
          ],
        });

        const result = await workflow.revertLedgerCommit({
          identity: IDENTITY,
          ledgerId,
          input: { sha: commitSha, dryRun },
        });
        expect(result.validation).toEqual({
          valid: true,
          errorsBefore: 0,
          errorsAfter: 0,
          newErrors: [],
        });
      }
    });

    // w31-routine/620: exact repro — reverting a file rename or account rename
    // whose moved file / renamed account has a pre-existing balance failure
    // (E2001) must report valid: true with newErrors: [], while reverting a
    // fix commit that reintroduces the failure still reports valid: false.
    it("carries pre-existing balance error across reverted file rename (preview and commit)", async () => {
      const fileText =
        "2026-01-01 open Assets:QA:ErrOld USD\n2026-01-05 balance Assets:QA:ErrOld 999 USD\n";
      const mainBefore = 'include "err1.bean"\n';
      const mainAfter = 'include "err2.bean"\n';
      const errMsg =
        "Balance failed for Assets:QA:ErrOld: expected 999 USD, got 0 USD (999 too little)";
      for (const dryRun of [true, false]) {
        jest.clearAllMocks();
        setupRevert({
          commitFiles: [
            { filename: "err1.bean", status: "removed" },
            { filename: "err2.bean", status: "added" },
            { filename: "main.bean", status: "modified" },
          ],
          currentFiles: [
            { path: "err2.bean", sha: "blob-err", content: fileText },
            { path: "main.bean", sha: "blob-main-after", content: mainAfter },
          ],
          blobs: {
            [`${parentSha}:err1.bean`]: { sha: "blob-err", content: fileText },
            [`${commitSha}:err2.bean`]: { sha: "blob-err", content: fileText },
            [`${parentSha}:main.bean`]: {
              sha: "blob-main-before",
              content: mainBefore,
            },
            [`${commitSha}:main.bean`]: {
              sha: "blob-main-after",
              content: mainAfter,
            },
          },
          dirs: { "": [{ path: "err2.bean", type: "file" }] },
          accounts: ["Assets:QA:ErrOld"],
          projectedSourceFiles: ["main.bean", "err1.bean"],
          errorsBefore: [
            {
              message: errMsg,
              source: { filename: "err2.bean", lineno: 2 },
              code: "E2001",
            },
          ],
          errorsAfter: [
            {
              message: errMsg,
              source: { filename: "err1.bean", lineno: 2 },
              code: "E2001",
            },
          ],
        });

        const result = await workflow.revertLedgerCommit({
          identity: IDENTITY,
          ledgerId,
          input: { sha: commitSha, dryRun },
        });
        expect(result.validation).toEqual({
          valid: true,
          errorsBefore: 1,
          errorsAfter: 1,
          newErrors: [],
        });
      }
    });

    it("carries pre-existing balance error across reverted account rename (preview and commit)", async () => {
      const before =
        "2026-01-01 open Assets:QA:ErrOld USD\n2026-01-05 balance Assets:QA:ErrOld 999 USD\n";
      const after =
        "2026-01-01 open Assets:QA:ErrNew USD\n2026-01-05 balance Assets:QA:ErrNew 999 USD\n";
      for (const dryRun of [true, false]) {
        jest.clearAllMocks();
        setupRevert({
          commitFiles: [{ filename: "err2.bean", status: "modified" }],
          currentFiles: [
            { path: "err2.bean", sha: "blob-after", content: after },
          ],
          blobs: {
            [`${parentSha}:err2.bean`]: { sha: "blob-before", content: before },
            [`${commitSha}:err2.bean`]: { sha: "blob-after", content: after },
          },
          accounts: ["Assets:QA:ErrNew"],
          projectedSourceFiles: ["main.bean", "err2.bean"],
          errorsBefore: [
            {
              message:
                "Balance failed for Assets:QA:ErrNew: expected 999 USD, got 0 USD (999 too little)",
              source: { filename: "err2.bean", lineno: 2 },
              code: "E2001",
            },
          ],
          errorsAfter: [
            {
              message:
                "Balance failed for Assets:QA:ErrOld: expected 999 USD, got 0 USD (999 too little)",
              source: { filename: "err2.bean", lineno: 2 },
              code: "E2001",
            },
          ],
        });

        const result = await workflow.revertLedgerCommit({
          identity: IDENTITY,
          ledgerId,
          input: { sha: commitSha, dryRun },
        });
        expect(result.validation).toEqual({
          valid: true,
          errorsBefore: 1,
          errorsAfter: 1,
          newErrors: [],
        });
      }
    });

    it("still reports valid: false when reverting a fix commit reintroduces a balance error (preview and commit)", async () => {
      const broken =
        "2026-01-01 open Assets:QA:ErrOld USD\n2026-01-05 balance Assets:QA:ErrOld 999 USD\n";
      const fixed =
        "2026-01-01 open Assets:QA:ErrOld USD\n2026-01-05 balance Assets:QA:ErrOld 0 USD\n";
      const errMsg =
        "Balance failed for Assets:QA:ErrOld: expected 999 USD, got 0 USD (999 too little)";
      for (const dryRun of [true, false]) {
        jest.clearAllMocks();
        setupRevert({
          commitFiles: [{ filename: "err1.bean", status: "modified" }],
          currentFiles: [
            { path: "err1.bean", sha: "blob-fixed", content: fixed },
          ],
          blobs: {
            [`${parentSha}:err1.bean`]: { sha: "blob-broken", content: broken },
            [`${commitSha}:err1.bean`]: { sha: "blob-fixed", content: fixed },
          },
          accounts: ["Assets:QA:ErrOld"],
          projectedSourceFiles: ["main.bean", "err1.bean"],
          errorsBefore: [],
          errorsAfter: [
            {
              message: errMsg,
              source: { filename: "err1.bean", lineno: 2 },
              code: "E2001",
            },
          ],
        });

        const result = await workflow.revertLedgerCommit({
          identity: IDENTITY,
          ledgerId,
          input: { sha: commitSha, dryRun },
        });
        expect(result.validation).toEqual({
          valid: false,
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [
            {
              message: errMsg,
              source: "err1.bean:2",
              code: "E2001",
            },
          ],
        });
      }
    });
  });
});
