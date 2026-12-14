import { LedgerJournalService } from "../ledger-journal-service";
import {
  BadUserInputError,
  ConflictError,
  ForbiddenError,
  InternalServerError,
  NotFoundError,
  ValidationError,
} from "@/shared/errors";
import { FavaApiError } from "@/foundation/fava";
import {
  CustomSubtype,
  DirectiveType,
  DocumentSubtype,
  TransactionSubtype,
} from "@/foundation/fava";
import { authorizeLedger } from "@/features/ledger/utils/authorize-ledger";
import type { Identity } from "@/server/api/identity";

// Exercises this service's own behavior; authorizeLedger has its own suite.
jest.mock("@/features/ledger/utils/authorize-ledger", () => ({
  ...jest.requireActual("@/features/ledger/utils/authorize-ledger"),
  authorizeLedger: jest.fn(),
}));

const mockGetJournal = jest.fn();
const mockGetContext = jest.fn();
const mockPlaintextJournal = jest.fn();
const mockGetAccountJournal = jest.fn();
const mockDeleteSourceSlice = jest.fn();
const mockDeleteMultiSourceSlices = jest.fn();
const mockMoveSourceSlices = jest.fn();
const mockUpdateSourceSlice = jest.fn();
const mockGetLedgerDirContent = jest.fn();
const mockGetLedgerAccounts = jest.fn();

const mockFavaApiClient = {
  journal: {
    getJournal: mockGetJournal,
    getContext: mockGetContext,
    plaintextJournal: mockPlaintextJournal,
    getAccountJournal: mockGetAccountJournal,
    deleteSourceSlice: mockDeleteSourceSlice,
    deleteMultiSourceSlices: mockDeleteMultiSourceSlices,
    moveSourceSlices: mockMoveSourceSlices,
    updateSourceSlice: mockUpdateSourceSlice,
  },
  ledgers: {
    getLedgerDirContent: mockGetLedgerDirContent,
  },
  reports: {
    getLedgerAccounts: mockGetLedgerAccounts,
  },
};

const mockFavaClientFactory = {
  getPublicApiClient: jest.fn().mockResolvedValue(mockFavaApiClient),
};

const LEDGER_ID = "testowner/testledger";
const USER_ID = "user-123";
const IDENTITY: Identity = {
  userId: USER_ID,
  method: "oauth",
  scopes: new Set(),
};

describe("LedgerJournalService", () => {
  let service: LedgerJournalService;

  beforeEach(() => {
    jest.clearAllMocks();
    (authorizeLedger as jest.Mock).mockResolvedValue({
      ledgerRepoId: 1,
      ownerUserId: USER_ID,
    });
    mockGetLedgerDirContent.mockResolvedValue({
      data: { success: true, data: [] },
    });
    mockGetLedgerAccounts.mockResolvedValue({
      data: { success: true, data: {} },
    });
    service = new LedgerJournalService(mockFavaClientFactory as any, {} as any);
  });

  describe("getJournal", () => {
    it("returns mapped journal data on success", async () => {
      mockGetJournal.mockResolvedValue({
        data: {
          success: true,
          data: { total: 5, items: [{ id: 1 }], is_empty: false },
        },
      });

      const result = await service.getJournal({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
      });

      expect(result).toEqual({ total: 5, data: [{ id: 1 }], is_empty: false });
      expect(mockGetJournal).toHaveBeenCalledWith("testowner", "testledger", {
        account: undefined,
        filter: undefined,
        time: undefined,
        directive_types: undefined,
        limit: 20,
        offset: 0,
        transaction_subtypes: undefined,
        document_subtypes: undefined,
        custom_subtypes: undefined,
      });
    });

    it("passes query params to the fava client", async () => {
      mockGetJournal.mockResolvedValue({
        data: {
          success: true,
          data: { total: 0, items: [], is_empty: true },
        },
      });

      await service.getJournal({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        query: {
          account: "Assets:Cash",
          limit: 50,
          offset: 10,
          filter: "year:2024",
        },
      });

      expect(mockGetJournal).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        expect.objectContaining({
          account: "Assets:Cash",
          limit: 50,
          offset: 10,
          filter: "year:2024",
        }),
      );
    });

    it("throws InternalServerError when fava response is not successful", async () => {
      mockGetJournal.mockResolvedValue({ data: { success: false } });

      await expect(
        service.getJournal({ ledgerId: LEDGER_ID, identity: IDENTITY }),
      ).rejects.toThrow(InternalServerError);
    });

    it("maps a ledger 400 for a malformed filter to BadUserInputError", async () => {
      mockGetJournal.mockRejectedValue(
        new FavaApiError("Unexpected end of filter", 400, {
          success: false,
          error: "Unexpected end of filter",
        }),
      );

      await expect(
        service.getJournal({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          query: { filter: "(" },
        }),
      ).rejects.toThrow(BadUserInputError);
    });
  });

  describe("getContext", () => {
    // Entry hashes are 32 lowercase hex digits.
    const DEAD = "de".repeat(16);
    const ABC = "ab".repeat(16);
    const H = "0f".repeat(16);
    const X = "9a".repeat(16);

    it("maps a ledger 404 for a dead entry hash to NotFoundError", async () => {
      mockGetContext.mockRejectedValue(
        new FavaApiError("Entry not found", 404, { error: "Entry not found" }),
      );

      await expect(
        service.getContext({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entryHash: DEAD,
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it("returns mapped entry context on success", async () => {
      mockGetContext.mockResolvedValue({
        data: {
          success: true,
          data: {
            entry: { type: "TxnPosting" },
            balances_before: { "Assets:Cash": ["100 USD"] },
            balances_after: null,
            sha256sum: "abc123",
            slice: "some slice",
          },
        },
      });

      const result = await service.getContext({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entryHash: ABC,
      });

      expect(result.sha256sum).toBe("abc123");
      expect(result.slice).toBe("some slice");
      expect(result.balances_before).toEqual({ "Assets:Cash": ["100 USD"] });
      expect(mockGetContext).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        ABC,
      );
    });

    it("passes through the managed price source, defaulting to null", async () => {
      const context = (managed_source?: string | null) => ({
        data: {
          success: true,
          data: { entry: {}, sha256sum: "s", slice: "x", managed_source },
        },
      });
      mockGetContext.mockResolvedValueOnce(
        context("https://beancount.io/prices/BTC-USD"),
      );
      const managed = await service.getContext({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entryHash: H,
      });
      expect(managed.managed_source).toBe(
        "https://beancount.io/prices/BTC-USD",
      );

      // An older ledger service omits the field: read as "not managed".
      mockGetContext.mockResolvedValueOnce(context(undefined));
      const plain = await service.getContext({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entryHash: H,
      });
      expect(plain.managed_source).toBeNull();
    });

    it("throws InternalServerError on failure", async () => {
      mockGetContext.mockResolvedValue({ data: { success: false } });

      await expect(
        service.getContext({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entryHash: X,
        }),
      ).rejects.toThrow(InternalServerError);
    });
  });

  describe("plaintextJournal", () => {
    it("returns content on success", async () => {
      mockPlaintextJournal.mockResolvedValue({
        data: { success: true, data: { content: "2024-01-01 * ...\n" } },
      });

      const result = await service.plaintextJournal({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
      });

      expect(result.content).toBe("2024-01-01 * ...\n");
    });

    it("throws InternalServerError on failure", async () => {
      mockPlaintextJournal.mockResolvedValue({ data: { success: false } });

      await expect(
        service.plaintextJournal({ ledgerId: LEDGER_ID, identity: IDENTITY }),
      ).rejects.toThrow(InternalServerError);
    });

    it("maps a ledger 400 for a malformed filter to BadUserInputError", async () => {
      mockPlaintextJournal.mockRejectedValue(
        new FavaApiError("Unexpected end of filter", 400, {
          success: false,
          error: "Unexpected end of filter",
        }),
      );

      await expect(
        service.plaintextJournal({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          query: { filter: "(" },
        }),
      ).rejects.toThrow(BadUserInputError);
    });
  });

  describe("getAccountJournal", () => {
    it("returns mapped account journal on success", async () => {
      mockGetAccountJournal.mockResolvedValue({
        data: {
          success: true,
          data: {
            items: [
              {
                entry: { id: 1 },
                change: { USD: "100" },
                balance: { USD: "200" },
              },
            ],
            total: 1,
            account: "Assets:Cash",
            with_children: false,
          },
        },
      });

      const result = await service.getAccountJournal({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        query: { account: "Assets:Cash" },
      });

      expect(result.account).toBe("Assets:Cash");
      expect(result.total).toBe(1);
      expect(result.items[0].change).toEqual({ USD: "100" });
    });

    // w31-routine/426: a missing with_children reaches the ledger missing, so
    // the ledger's account-journal-include-children option decides, and the
    // answer echoes what the ledger applied.
    it("leaves a missing with_children to the ledger and defaults conversion to at_cost", async () => {
      mockGetAccountJournal.mockResolvedValue({
        data: {
          success: true,
          data: {
            items: [],
            total: 0,
            account: "Assets:Cash",
            with_children: false,
          },
        },
      });

      const result = await service.getAccountJournal({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        query: { account: "Assets:Cash" },
      });

      expect(result.with_children).toBe(false);
      expect(
        mockGetAccountJournal.mock.calls[0][2].with_children,
      ).toBeUndefined();
      expect(mockGetAccountJournal).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        expect.objectContaining({
          conversion: "at_cost",
          directive_types: undefined,
          transaction_subtypes: undefined,
          document_subtypes: undefined,
          custom_subtypes: undefined,
        }),
      );
    });

    it("forwards optional display selectors to the ledger client", async () => {
      mockGetAccountJournal.mockResolvedValue({
        data: {
          success: true,
          data: {
            items: [],
            total: 0,
            account: "Assets:Cash",
            with_children: true,
          },
        },
      });

      await service.getAccountJournal({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        query: {
          account: "Assets:Cash",
          directiveTypes: [DirectiveType.Transaction],
          transactionSubtypes: [TransactionSubtype.Pending],
          documentSubtypes: [DocumentSubtype.Linked],
          customSubtypes: [CustomSubtype.Budget],
        },
      });

      expect(mockGetAccountJournal).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        expect.objectContaining({
          directive_types: [DirectiveType.Transaction],
          transaction_subtypes: [TransactionSubtype.Pending],
          document_subtypes: [DocumentSubtype.Linked],
          custom_subtypes: [CustomSubtype.Budget],
        }),
      );
    });

    it("throws InternalServerError on failure", async () => {
      mockGetAccountJournal.mockResolvedValue({ data: { success: false } });

      await expect(
        service.getAccountJournal({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          query: { account: "A" },
        }),
      ).rejects.toThrow(InternalServerError);
    });

    it("maps a ledger 400 for a malformed filter to BadUserInputError", async () => {
      mockGetAccountJournal.mockRejectedValue(
        new FavaApiError("Unexpected end of filter", 400, {
          success: false,
          error: "Unexpected end of filter",
        }),
      );

      await expect(
        service.getAccountJournal({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          query: { account: "Income:US:Hoogle:Salary", filter: "(" },
        }),
      ).rejects.toThrow(BadUserInputError);
    });

    it.each(["", "  ", "\t", "\n"])(
      "refuses empty or whitespace-only account=%j as BadUserInputError before calling the ledger",
      async (blankAccount) => {
        mockGetAccountJournal.mockResolvedValue({
          data: {
            success: true,
            data: {
              items: [],
              total: 0,
              account: blankAccount,
              with_children: true,
            },
          },
        });
        const failure = await service
          .getAccountJournal({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            query: { account: blankAccount },
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "account" },
        });
        expect(mockGetAccountJournal).not.toHaveBeenCalled();
      },
    );
  });

  describe("deleteSourceSlice", () => {
    const HASH_ABC = "ab".repeat(16);
    const HASH_DUP = `${"ab".repeat(16)}:2`;
    const SHA_ABC = "a1".repeat(32);

    it("returns message and entryHash on success", async () => {
      mockDeleteSourceSlice.mockResolvedValue({
        data: {
          success: true,
          data: { message: "Deleted", entry_hash: HASH_ABC },
        },
      });

      const result = await service.deleteSourceSlice({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entryHash: HASH_ABC,
        sha256sum: SHA_ABC,
      });

      expect(result.message).toBe("Deleted");
      expect(result.entryHash).toBe(HASH_ABC);
      expect(mockDeleteSourceSlice).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        { entry_hash: HASH_ABC, sha256sum: SHA_ABC },
      );
    });

    it("accepts a valid duplicate :<n> entryHash suffix", async () => {
      mockDeleteSourceSlice.mockResolvedValue({
        data: {
          success: true,
          data: { message: "Deleted", entry_hash: HASH_DUP },
        },
      });

      const result = await service.deleteSourceSlice({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entryHash: HASH_DUP,
        sha256sum: SHA_ABC,
      });

      expect(result.entryHash).toBe(HASH_DUP);
      expect(mockDeleteSourceSlice).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        { entry_hash: HASH_DUP, sha256sum: SHA_ABC },
      );
    });

    it.each(["", "   ", "not-a-hash", HASH_ABC.toUpperCase(), `${HASH_ABC}:0`])(
      "refuses malformed entryHash=%j with BadUserInputError before calling the ledger",
      async (badHash) => {
        const failure = await service
          .deleteSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: badHash,
            sha256sum: SHA_ABC,
            dryRun: true,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "entryHash" },
        });
        expect(mockDeleteSourceSlice).not.toHaveBeenCalled();
      },
    );

    it.each(["", "   ", "not-a-sha", HASH_ABC, SHA_ABC.toUpperCase()])(
      "refuses malformed sha256sum=%j with BadUserInputError before calling the ledger",
      async (badSha) => {
        const failure = await service
          .deleteSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_ABC,
            sha256sum: badSha,
            dryRun: true,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "sha256sum" },
        });
        expect(mockDeleteSourceSlice).not.toHaveBeenCalled();
      },
    );

    it("throws InternalServerError on failure", async () => {
      mockDeleteSourceSlice.mockResolvedValue({ data: { success: false } });

      await expect(
        service.deleteSourceSlice({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entryHash: HASH_ABC,
          sha256sum: SHA_ABC,
        }),
      ).rejects.toThrow(InternalServerError);
    });
  });

  describe("deleteMultiSourceSlices", () => {
    const H1 = "1a".repeat(16);
    const H2 = "2b".repeat(16);
    const H2_DUP = `${H2}:1`;
    const S1 = "1a".repeat(32);
    const S2 = "2b".repeat(32);

    it("returns message and deletedHashes on success", async () => {
      mockDeleteMultiSourceSlices.mockResolvedValue({
        data: {
          success: true,
          data: { message: "Deleted 2", deleted_hashes: [H1, H2_DUP] },
        },
      });

      const result = await service.deleteMultiSourceSlices({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entries: [
          { entryHash: H1, sha256sum: S1 },
          { entryHash: H2_DUP, sha256sum: S2 },
        ],
      });

      expect(result.deletedCount).toBe(2);
      expect(mockDeleteMultiSourceSlices).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        {
          entries: [
            { entry_hash: H1, sha256sum: S1 },
            { entry_hash: H2_DUP, sha256sum: S2 },
          ],
        },
      );
    });

    it.each(["", "   ", "not-a-hash", H1.toUpperCase(), `${H1}:0`])(
      "refuses malformed entryHash=%j in any entry with BadUserInputError before calling the ledger",
      async (badHash) => {
        const failure = await service
          .deleteMultiSourceSlices({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entries: [
              { entryHash: H1, sha256sum: S1 },
              { entryHash: badHash, sha256sum: S2 },
            ],
            dryRun: true,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "entryHash" },
        });
        expect(mockDeleteMultiSourceSlices).not.toHaveBeenCalled();
      },
    );

    it.each(["", "   ", "not-a-sha", H2, S2.toUpperCase()])(
      "refuses malformed sha256sum=%j in any entry with BadUserInputError before calling the ledger",
      async (badSha) => {
        const failure = await service
          .deleteMultiSourceSlices({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entries: [
              { entryHash: H1, sha256sum: S1 },
              { entryHash: H2, sha256sum: badSha },
            ],
            dryRun: true,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "sha256sum" },
        });
        expect(mockDeleteMultiSourceSlices).not.toHaveBeenCalled();
      },
    );

    it("throws InternalServerError on failure", async () => {
      mockDeleteMultiSourceSlices.mockResolvedValue({
        data: { success: false },
      });

      await expect(
        service.deleteMultiSourceSlices({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entries: [{ entryHash: H1, sha256sum: S1 }],
        }),
      ).rejects.toThrow(InternalServerError);
    });

    it.each([false, true])(
      "refuses empty entries with BadUserInputError without calling the ledger (dryRun: %s)",
      async (dryRun) => {
        const failure = await service
          .deleteMultiSourceSlices({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entries: [],
            dryRun,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          message: "entries must name at least one entry",
          metadata: { field: "entries" },
        });
        expect(mockDeleteMultiSourceSlices).not.toHaveBeenCalled();
      },
    );
  });

  describe("moveSourceSlices", () => {
    const H1 = "3c".repeat(16);
    const H2_DUP = `${"4d".repeat(16)}:1`;
    const S1 = "3c".repeat(32);
    const S2 = "4d".repeat(32);

    it("forwards valid hashes including :<n> suffixes to the ledger", async () => {
      mockMoveSourceSlices.mockResolvedValue({
        data: {
          success: true,
          data: {
            message: "Moved 2 entries to 2026.bean",
            moved_hashes: [H1, H2_DUP],
            include_added: false,
            files: ["main.bean", "2026.bean"],
          },
        },
      });

      const result = await service.moveSourceSlices({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entries: [
          { entryHash: H1, sha256sum: S1 },
          { entryHash: H2_DUP, sha256sum: S2 },
        ],
        toPath: "2026.bean",
      });

      expect(result.movedHashes).toEqual([H1, H2_DUP]);
      expect(mockMoveSourceSlices).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        {
          entries: [
            { entry_hash: H1, sha256sum: S1 },
            { entry_hash: H2_DUP, sha256sum: S2 },
          ],
          to_path: "2026.bean",
        },
      );
    });

    it.each(["", "   ", "not-a-hash", H1.toUpperCase(), `${H1}:0`])(
      "refuses malformed entryHash=%j in any entry with BadUserInputError before calling the ledger",
      async (badHash) => {
        const failure = await service
          .moveSourceSlices({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entries: [
              { entryHash: H1, sha256sum: S1 },
              { entryHash: badHash, sha256sum: S2 },
            ],
            toPath: "2026.bean",
            dryRun: true,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "entryHash" },
        });
        expect(mockMoveSourceSlices).not.toHaveBeenCalled();
      },
    );

    it.each(["", "   ", "not-a-sha", H1, S2.toUpperCase()])(
      "refuses malformed sha256sum=%j in any entry with BadUserInputError before calling the ledger",
      async (badSha) => {
        const failure = await service
          .moveSourceSlices({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entries: [
              { entryHash: H1, sha256sum: S1 },
              { entryHash: H2_DUP, sha256sum: badSha },
            ],
            toPath: "2026.bean",
            dryRun: true,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "sha256sum" },
        });
        expect(mockMoveSourceSlices).not.toHaveBeenCalled();
      },
    );

    describe("portable twin and file-vs-folder collision guards (w31-routine/086)", () => {
      const dirListing = (entries: Array<{ path: string; type: string }>) => ({
        data: { success: true, data: entries },
      });

      const stubTree = () => {
        mockGetLedgerDirContent.mockImplementation(
          async (
            _owner: string,
            _name: string,
            query?: { dir_path?: string },
          ) => {
            if (!query?.dir_path) {
              return dirListing([
                { path: "main.bean", type: "file" },
                { path: "2026.bean", type: "file" },
                { path: "caf\u00e9.bean", type: "file" },
                { path: "books", type: "dir" },
                { path: "books.bean", type: "dir" },
                { path: "link.bean", type: "symlink" },
              ]);
            }
            if (query.dir_path === "books") {
              return dirListing([{ path: "books/jan.bean", type: "file" }]);
            }
            throw new FavaApiError("not found", 404, { error: "not found" });
          },
        );
      };

      it.each([
        [
          "case twin of existing file",
          "Main.bean",
          /already exists as main\.bean/,
        ],
        [
          "Unicode NFD twin of existing NFC file",
          "cafe\u0301.bean",
          /already exists as caf\u00e9\.bean/,
        ],
        [
          "invisible-character twin of existing file",
          "main\u200b.bean",
          /already exists as main\.bean/,
        ],
        [
          "case-colliding parent folder",
          "Books/2026.bean",
          /already exists as books/,
        ],
        [
          "case twin inside existing folder",
          "books/Jan.bean",
          /already exists as books\/jan\.bean/,
        ],
        [
          "child path beneath existing file",
          "main.bean/sub.bean",
          /main\.bean is a file, not a folder/,
        ],
        [
          "child path beneath existing symlink",
          "link.bean/sub.bean",
          /link\.bean is a file, not a folder/,
        ],
        ["existing folder at toPath", "books.bean", /it is an existing folder/],
      ])(
        "refuses %s (%s) with ConflictError before calling the ledger",
        async (_label, toPath, pattern) => {
          stubTree();

          const failure = await service
            .moveSourceSlices({
              ledgerId: LEDGER_ID,
              identity: IDENTITY,
              entries: [{ entryHash: H1, sha256sum: S1 }],
              toPath,
              includeFrom: "main.bean",
              dryRun: true,
            })
            .catch((error: unknown) => error);

          expect(failure).toBeInstanceOf(ConflictError);
          expect(failure).toMatchObject({ category: "CONFLICT" });
          expect((failure as Error).message).toMatch(pattern);
          expect(mockMoveSourceSlices).not.toHaveBeenCalled();
        },
      );

      it.each([
        ["exact-match existing file", "2026.bean", 1],
        ["exact-match existing nested file", "books/jan.bean", 2],
        ["brand-new nested path", "newdir/2026.bean", 1],
      ])(
        "allows %s (%s) and forwards to the ledger",
        async (_label, toPath, expectedDirCalls) => {
          stubTree();
          mockMoveSourceSlices.mockResolvedValue({
            data: {
              success: true,
              data: {
                message: `Moved 1 entry to ${toPath}`,
                moved_hashes: [H1],
                include_added: false,
                files: ["main.bean", toPath],
              },
            },
          });

          const result = await service.moveSourceSlices({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entries: [{ entryHash: H1, sha256sum: S1 }],
            toPath,
            includeFrom: "main.bean",
          });

          expect(result.toPath).toBe(toPath);
          expect(mockGetLedgerDirContent).toHaveBeenCalledTimes(
            expectedDirCalls,
          );
          expect(mockMoveSourceSlices).toHaveBeenCalledTimes(1);
        },
      );

      it("returns early without failing when directory listing answers NOT_FOUND", async () => {
        mockGetLedgerDirContent.mockRejectedValue(
          new FavaApiError("not found", 404, { error: "not found" }),
        );
        mockMoveSourceSlices.mockResolvedValue({
          data: {
            success: true,
            data: {
              message: "Moved 1 entry to newdir/2026.bean",
              moved_hashes: [H1],
              include_added: true,
              files: ["main.bean", "newdir/2026.bean"],
            },
          },
        });

        await service.moveSourceSlices({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entries: [{ entryHash: H1, sha256sum: S1 }],
          toPath: "newdir/2026.bean",
          includeFrom: "main.bean",
        });

        expect(mockMoveSourceSlices).toHaveBeenCalledTimes(1);
      });

      it("refuses unauthorized callers before listing directories", async () => {
        (authorizeLedger as jest.Mock).mockRejectedValue(
          new ForbiddenError("read-only"),
        );

        await expect(
          service.moveSourceSlices({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entries: [{ entryHash: H1, sha256sum: S1 }],
            toPath: "Main.bean",
            includeFrom: "main.bean",
            dryRun: true,
          }),
        ).rejects.toBeInstanceOf(ForbiddenError);

        expect(mockGetLedgerDirContent).not.toHaveBeenCalled();
        expect(mockMoveSourceSlices).not.toHaveBeenCalled();
      });
    });
  });

  describe("updateSourceSlice", () => {
    const HASH_OLD = "aa".repeat(16);
    const HASH_NEW = "bb".repeat(16);
    const HASH_STALE = "cc".repeat(16);
    const HASH_DUP = `${HASH_OLD}:1`;
    const SHA_OLD = "5e".repeat(32);
    const SHA_NEW = "6f".repeat(32);

    it("returns mapped result on success", async () => {
      mockUpdateSourceSlice.mockResolvedValue({
        data: {
          success: true,
          data: {
            message: "Updated",
            entry_hash: HASH_NEW,
            new_sha256sum: SHA_NEW,
            new_entry_hash: HASH_NEW,
          },
        },
      });

      const result = await service.updateSourceSlice({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entryHash: HASH_OLD,
        sha256sum: SHA_OLD,
        newContent: '2024-01-02 * "new"\n',
      });

      expect(result.newSha256sum).toBe(SHA_NEW);
      expect(result.entryHash).toBe(HASH_NEW);
      expect(result.newEntryHash).toBe(HASH_NEW);
      expect(mockUpdateSourceSlice).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        {
          entry_hash: HASH_OLD,
          sha256sum: SHA_OLD,
          new_content: '2024-01-02 * "new"\n',
        },
        {},
      );
    });

    it("accepts a valid duplicate :<n> entryHash suffix", async () => {
      mockUpdateSourceSlice.mockResolvedValue({
        data: {
          success: true,
          data: {
            message: "Updated",
            entry_hash: HASH_NEW,
            new_sha256sum: SHA_NEW,
            new_entry_hash: HASH_NEW,
          },
        },
      });

      await service.updateSourceSlice({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entryHash: HASH_DUP,
        sha256sum: SHA_OLD,
        newContent: '2024-01-02 * "new"\n',
      });

      expect(mockUpdateSourceSlice).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        expect.objectContaining({ entry_hash: HASH_DUP }),
        {},
      );
    });

    it.each(["", "   ", "not-a-hash", HASH_OLD.toUpperCase(), `${HASH_OLD}:0`])(
      "refuses malformed entryHash=%j with BadUserInputError before calling the ledger",
      async (badHash) => {
        const failure = await service
          .updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: badHash,
            sha256sum: SHA_OLD,
            newContent: '2024-01-02 * "new"\n',
            dryRun: true,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "entryHash" },
        });
        expect(mockUpdateSourceSlice).not.toHaveBeenCalled();
      },
    );

    it.each(["", "   ", "not-a-sha", HASH_OLD, SHA_OLD.toUpperCase()])(
      "refuses malformed sha256sum=%j with BadUserInputError before calling the ledger",
      async (badSha) => {
        const failure = await service
          .updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_OLD,
            sha256sum: badSha,
            newContent: '2024-01-02 * "new"\n',
            dryRun: true,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "sha256sum" },
        });
        expect(mockUpdateSourceSlice).not.toHaveBeenCalled();
      },
    );

    // w23-routine/m43: the ledger service decides from the file bytes. A checksum that
    // equals the request's does not make an edit a no-op (a comment kept beside
    // the entry is not in it), and a ledger service that predates the field
    // reports a change.
    it.each([
      ["reports the ledger's unchanged", { unchanged: true }, true, []],
      [
        "does not infer it from the checksum",
        { unchanged: false },
        false,
        ["main.bean"],
      ],
      ["treats an absent flag as a change", {}, false, ["main.bean"]],
    ])("%s", async (_name, flag, expected, files) => {
      mockUpdateSourceSlice.mockResolvedValue({
        data: {
          success: true,
          data: {
            message: "Updated",
            entry_hash: HASH_NEW,
            new_sha256sum: SHA_OLD,
            new_entry_hash: HASH_NEW,
            files: ["main.bean"],
            ...flag,
          },
        },
      });

      const result = await service.updateSourceSlice({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entryHash: HASH_OLD,
        sha256sum: SHA_OLD,
        newContent: "x",
      });

      expect(result.unchanged).toBe(expected);
      expect(result.files).toEqual(files);
      if (expected) expect(result.message).toMatch(/^No change/);
    });

    // A slice edit can add directives, so the ledger service holds it to the
    // limit — and the mobile app, exempt by product policy, must say so.
    it("forwards the directive-limit exemption for a mobile edit", async () => {
      mockUpdateSourceSlice.mockResolvedValue({
        data: {
          success: true,
          data: {
            message: "Updated",
            entry_hash: HASH_NEW,
            new_sha256sum: SHA_NEW,
            new_entry_hash: HASH_NEW,
          },
        },
      });

      await service.updateSourceSlice({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        entryHash: HASH_OLD,
        sha256sum: SHA_OLD,
        newContent: "x",
        platform: "mobile",
      });

      expect(mockUpdateSourceSlice).toHaveBeenLastCalledWith(
        "testowner",
        "testledger",
        expect.anything(),
        { headers: { "x-directive-limit-exempt": "1" } },
      );
    });

    // w21/120: an emptied edit replaced the entry with a blank line, deleting
    // it without the delete confirmation and reporting it saved.
    it("refuses an empty or whitespace-only edit before the ledger sees it", async () => {
      for (const newContent of ["", "  ", "\n\t\n"]) {
        await expect(
          service.updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_OLD,
            sha256sum: SHA_OLD,
            newContent,
          }),
        ).rejects.toMatchObject({ category: "BAD_USER_INPUT" });
      }
      expect(mockUpdateSourceSlice).not.toHaveBeenCalled();
    });

    // w23-routine/081: the slice commits verbatim, and an amount past the engine's
    // 28 digits would read back rounded with no check failing. REST,
    // GraphQL and MCP all edit through here.
    it("refuses an amount past 28 digits before the ledger sees it", async () => {
      const newContent = [
        '2021-01-02 * "raw"',
        "  Assets:Cash  9999999999999999999999999999.99 USD",
        "  Equity:Initial",
        "",
      ].join("\n");
      await expect(
        service.updateSourceSlice({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entryHash: HASH_OLD,
          sha256sum: SHA_OLD,
          newContent,
        }),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: expect.stringContaining(
          "9999999999999999999999999999.99 has more than 28 significant digits",
        ),
      });
      expect(mockUpdateSourceSlice).not.toHaveBeenCalled();
    });

    it("throws InternalServerError on failure", async () => {
      mockUpdateSourceSlice.mockResolvedValue({ data: { success: false } });

      await expect(
        service.updateSourceSlice({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entryHash: HASH_OLD,
          sha256sum: SHA_OLD,
          newContent: "x",
        }),
      ).rejects.toThrow(InternalServerError);
    });

    // A stale entry hash (the entry was edited, so its content-derived
    // identity moved) is a client-visible condition, not a server fault.
    it("maps a ledger 404 for a stale entry hash to NotFoundError", async () => {
      mockUpdateSourceSlice.mockRejectedValue(
        new FavaApiError("Entry not found", 404, { error: "Entry not found" }),
      );

      await expect(
        service.updateSourceSlice({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entryHash: HASH_STALE,
          sha256sum: SHA_OLD,
          newContent: "x",
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it("maps a ledger 409 for a changed slice to ConflictError", async () => {
      mockUpdateSourceSlice.mockRejectedValue(
        new FavaApiError("Entry conflict", 409, {
          error: "Entry conflict: it has changed since it was loaded",
        }),
      );

      await expect(
        service.updateSourceSlice({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entryHash: HASH_OLD,
          sha256sum: SHA_OLD,
          newContent: "x",
        }),
      ).rejects.toThrow(ConflictError);
    });

    describe("custom budget account validation (w31-routine/096)", () => {
      const UNOPENED_BUDGET =
        '2026-02-10 custom "budget" Expenses:DoesNotExist "monthly" 100 USD\n';
      const OPENED_PARENT_BUDGET =
        '2026-02-10 custom "budget" Expenses:Food "monthly" 100 USD\n';

      /** The ledger's accounts, each opened at its 1-based place in main.bean. */
      const stubAccounts = (
        accounts: string[],
        currencies: Record<string, string[]> = {},
        closes: { account: string; date: string; lineno: number }[] = [],
      ) => {
        mockGetLedgerAccounts.mockResolvedValue({
          data: {
            success: true,
            data: Object.fromEntries(accounts.map((a) => [a, {}])),
          },
        });
        mockGetJournal.mockImplementation(
          async (
            _owner: string,
            _name: string,
            query?: { directive_types?: string[] },
          ) => ({
            data: {
              success: true,
              data: query?.directive_types?.includes("Close")
                ? {
                    items: closes.map(({ account, date, lineno }) => ({
                      directive_type: "Close",
                      account,
                      date,
                      source: { path: "main.bean", lineno },
                    })),
                    total: closes.length,
                  }
                : {
                    items: accounts.map((account, index) => ({
                      directive_type: "Open",
                      account,
                      currencies: currencies[account] ?? null,
                      source: { path: "main.bean", lineno: index + 1 },
                    })),
                    total: accounts.length,
                  },
            },
          }),
        );
      };

      const okSliceResponse = (extra: Record<string, unknown> = {}) => ({
        data: {
          success: true,
          data: {
            message: "Updated",
            entry_hash: HASH_NEW,
            new_sha256sum: SHA_NEW,
            new_entry_hash: HASH_NEW,
            errors_before: 0,
            errors_after: 0,
            new_errors: [],
            preview: [{ path: "main.bean", text: UNOPENED_BUDGET }],
            ...extra,
          },
        },
      });

      it("marks dryRun preview invalid with nearest opened accounts for an unopened budget", async () => {
        stubAccounts([
          "Assets:Cash",
          "Expenses:Food:Coffee",
          "Expenses:Food:Groceries",
        ]);
        mockUpdateSourceSlice.mockResolvedValue(okSliceResponse());

        const result = await service.updateSourceSlice({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entryHash: HASH_OLD,
          sha256sum: SHA_OLD,
          newContent: UNOPENED_BUDGET,
          dryRun: true,
        });

        expect(result.validation).toEqual({
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [
            {
              message: expect.stringContaining(
                "entry 0: budget account Expenses:DoesNotExist is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
              ),
            },
          ],
          valid: false,
        });
        expect(mockUpdateSourceSlice).toHaveBeenCalledWith(
          "testowner",
          "testledger",
          expect.objectContaining({ dryRun: true, allowInvalid: true }),
          {},
        );
      });

      it("probes with dryRun and refuses commit with ValidationError for an unopened budget", async () => {
        stubAccounts(["Expenses:Food:Coffee", "Expenses:Food:Groceries"]);
        mockUpdateSourceSlice.mockResolvedValue(okSliceResponse());

        const failure = await service
          .updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_OLD,
            sha256sum: SHA_OLD,
            newContent: UNOPENED_BUDGET,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(ValidationError);
        expect(failure).toMatchObject({
          category: "VALIDATION_FAILED",
          message: expect.stringContaining(
            "entry 0: budget account Expenses:DoesNotExist is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
          ),
          metadata: expect.objectContaining({
            field: "newContent",
            entry: 0,
            account: "Expenses:DoesNotExist",
            hint: expect.stringContaining("allowInvalid: true"),
          }),
        });
        // Probed without mutating and without suppressing bean-check errors.
        expect(mockUpdateSourceSlice).toHaveBeenCalledTimes(1);
        expect(mockUpdateSourceSlice).toHaveBeenCalledWith(
          "testowner",
          "testledger",
          {
            entry_hash: HASH_OLD,
            sha256sum: SHA_OLD,
            new_content: UNOPENED_BUDGET,
            dryRun: true,
          },
          {},
        );
      });

      it("refuses a commit for an unopened budget under an org-mode heading", async () => {
        stubAccounts(["Expenses:Food:Coffee", "Expenses:Food:Groceries"]);
        mockUpdateSourceSlice.mockResolvedValue(okSliceResponse());

        const failure = await service
          .updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_OLD,
            sha256sum: SHA_OLD,
            newContent: `* Monthly caps\n${UNOPENED_BUDGET}`,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(ValidationError);
        expect(failure).toMatchObject({
          category: "VALIDATION_FAILED",
          message: expect.stringContaining(
            "entry 0: budget account Expenses:DoesNotExist is not opened",
          ),
        });
        // Probed without mutating: the commit never ran.
        expect(mockUpdateSourceSlice).toHaveBeenCalledTimes(1);
        expect(mockUpdateSourceSlice).toHaveBeenCalledWith(
          "testowner",
          "testledger",
          expect.objectContaining({ dryRun: true }),
          {},
        );
      });

      it.each([
        ["commit", false],
        ["preview", true],
      ])(
        "reports unopened budget as valid: false when allowInvalid is true on %s (w31-routine/587)",
        async (_mode, dryRun) => {
          stubAccounts(["Expenses:Food:Coffee", "Expenses:Food:Groceries"]);
          mockUpdateSourceSlice.mockResolvedValue(okSliceResponse());

          const result = await service.updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_OLD,
            sha256sum: SHA_OLD,
            newContent: UNOPENED_BUDGET,
            allowInvalid: true,
            dryRun,
          });

          expect(result.validation).toEqual({
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [
              {
                message: expect.stringContaining(
                  "entry 0: budget account Expenses:DoesNotExist is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee, Expenses:Food:Groceries",
                ),
              },
            ],
            valid: false,
          });
          expect(mockGetLedgerAccounts).toHaveBeenCalledTimes(1);
          expect(mockUpdateSourceSlice).toHaveBeenCalledWith(
            "testowner",
            "testledger",
            {
              entry_hash: HASH_OLD,
              sha256sum: SHA_OLD,
              new_content: UNOPENED_BUDGET,
              allowInvalid: true,
              ...(dryRun && { dryRun: true }),
            },
            {},
          );
        },
      );

      it.each([
        ["commit", false],
        ["preview", true],
      ])(
        "reports closed-account and wrong-currency budgets as valid: false with allowInvalid on %s (w31-routine/587)",
        async (_mode, dryRun) => {
          stubAccounts(
            ["Expenses:Food:Coffee"],
            { "Expenses:Food:Coffee": ["USD"] },
            [
              {
                account: "Expenses:Food:Coffee",
                date: "2026-01-31",
                lineno: 9,
              },
            ],
          );
          mockUpdateSourceSlice.mockResolvedValue(okSliceResponse());

          const closedRes = await service.updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_OLD,
            sha256sum: SHA_OLD,
            newContent: OPENED_PARENT_BUDGET,
            allowInvalid: true,
            dryRun,
          });
          expect(closedRes.validation).toEqual({
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [
              {
                message: expect.stringContaining(
                  "entry 0: Every account opened at or under Expenses:Food is closed on or before the budget's date 2026-02-10",
                ),
              },
            ],
            valid: false,
          });

          stubAccounts(["Expenses:Food:Coffee"], {
            "Expenses:Food:Coffee": ["USD"],
          });
          const currencyRes = await service.updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_OLD,
            sha256sum: SHA_OLD,
            newContent: OPENED_PARENT_BUDGET.replace("USD", "EUR"),
            allowInvalid: true,
            dryRun,
          });
          expect(currencyRes.validation).toEqual({
            errorsBefore: 0,
            errorsAfter: 1,
            newErrors: [
              {
                message: expect.stringContaining(
                  "entry 0: Every account opened at or under Expenses:Food allows other currencies only (Expenses:Food:Coffee at main.bean:1 for USD), so a EUR budget on Expenses:Food would match no spending",
                ),
              },
            ],
            valid: false,
          });
        },
      );

      it.each([false, true])(
        "reports a valid budget as valid: true with allowInvalid (dryRun: %s)",
        async (dryRun) => {
          stubAccounts(["Expenses:Food:Coffee"]);
          mockUpdateSourceSlice.mockResolvedValue(okSliceResponse());

          const result = await service.updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_OLD,
            sha256sum: SHA_OLD,
            newContent: OPENED_PARENT_BUDGET,
            allowInvalid: true,
            dryRun,
          });

          expect(result.validation).toEqual({
            errorsBefore: 0,
            errorsAfter: 0,
            newErrors: [],
            valid: true,
          });
        },
      );

      it("allows a budget on an opened parent account and commits directly", async () => {
        stubAccounts(["Expenses:Food:Coffee"]);
        mockUpdateSourceSlice.mockResolvedValue(okSliceResponse());

        const result = await service.updateSourceSlice({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entryHash: HASH_OLD,
          sha256sum: SHA_OLD,
          newContent: OPENED_PARENT_BUDGET,
        });

        expect(result.validation.valid).toBe(true);
        expect(mockGetLedgerAccounts).toHaveBeenCalledTimes(1);
        expect(mockUpdateSourceSlice).toHaveBeenCalledWith(
          "testowner",
          "testledger",
          {
            entry_hash: HASH_OLD,
            sha256sum: SHA_OLD,
            new_content: OPENED_PARENT_BUDGET,
          },
          {},
        );
      });

      // w1/444: the CLI's w1/443 rule, with the same probe-first precedence.
      it("probes and refuses a commit for a budget in a currency its account's open forbids", async () => {
        stubAccounts(["Expenses:Food:Coffee"], {
          "Expenses:Food:Coffee": ["USD"],
        });
        mockUpdateSourceSlice.mockResolvedValue(okSliceResponse());
        const failure = await service
          .updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_OLD,
            sha256sum: SHA_OLD,
            newContent: OPENED_PARENT_BUDGET.replace("USD", "EUR"),
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(ValidationError);
        expect(failure).toMatchObject({
          category: "VALIDATION_FAILED",
          message: expect.stringContaining(
            "entry 0: Every account opened at or under Expenses:Food allows other currencies only (Expenses:Food:Coffee at main.bean:1 for USD), so a EUR budget on Expenses:Food would match no spending",
          ),
          metadata: expect.objectContaining({
            field: "newContent",
            account: "Expenses:Food",
            currency: "EUR",
            hint: "Budget in USD, or widen one of those opens; or pass `allowInvalid: true` to record the budget anyway.",
          }),
        });
        expect(mockUpdateSourceSlice).toHaveBeenCalledTimes(1);
        expect(mockUpdateSourceSlice).toHaveBeenCalledWith(
          "testowner",
          "testledger",
          expect.objectContaining({ dryRun: true }),
          {},
        );
      });

      it("does not read accounts for non-budget edits or non-budget custom directives", async () => {
        mockUpdateSourceSlice.mockResolvedValue(okSliceResponse());

        await service.updateSourceSlice({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          entryHash: HASH_OLD,
          sha256sum: SHA_OLD,
          newContent:
            '2026-02-10 custom "fava-option" "default-file" "main.bean"\n',
        });

        expect(mockGetLedgerAccounts).not.toHaveBeenCalled();
      });

      it.each([
        [
          "stale sha256sum (CONFLICT)",
          new FavaApiError("Entry conflict", 409, { error: "Entry conflict" }),
          ConflictError,
        ],
        [
          "missing entryHash (NOT_FOUND)",
          new FavaApiError("Entry not found", 404, {
            error: "Entry not found",
          }),
          NotFoundError,
        ],
        [
          "multi-directive or malformed newContent (BAD_USER_INPUT)",
          new FavaApiError("newContent holds 2 entries", 400, {
            error: "newContent holds 2 entries",
          }),
          BadUserInputError,
        ],
      ])(
        "preserves %s precedence over unopened budget errors on commit and preview",
        async (_label, ledgerError, expectedClass) => {
          stubAccounts(["Expenses:Food:Coffee"]);
          for (const dryRun of [false, true]) {
            mockUpdateSourceSlice.mockRejectedValueOnce(ledgerError);
            await expect(
              service.updateSourceSlice({
                ledgerId: LEDGER_ID,
                identity: IDENTITY,
                entryHash: HASH_OLD,
                sha256sum: SHA_OLD,
                newContent: UNOPENED_BUDGET,
                dryRun,
              }),
            ).rejects.toBeInstanceOf(expectedClass);
          }
        },
      );

      it.each([
        [false, false],
        [false, true],
        [true, false],
        [true, true],
      ])(
        "keeps unchanged no-op edits valid without throwing (dryRun: %s, allowInvalid: %s)",
        async (dryRun, allowInvalid) => {
          stubAccounts(["Expenses:Food:Coffee"]);
          mockUpdateSourceSlice.mockResolvedValue(
            okSliceResponse({ unchanged: true }),
          );

          const result = await service.updateSourceSlice({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            entryHash: HASH_OLD,
            sha256sum: SHA_OLD,
            newContent: UNOPENED_BUDGET,
            dryRun,
            allowInvalid,
          });

          expect(result.unchanged).toBe(true);
          expect(result.validation.valid).toBe(true);
          expect(result.validation.newErrors).toEqual([]);
          expect(result.files).toEqual([]);
          expect(result.preview).toEqual(
            dryRun ? [{ path: "main.bean", text: UNOPENED_BUDGET }] : [],
          );
          if (dryRun) {
            expect(mockGetLedgerAccounts).not.toHaveBeenCalled();
          }
        },
      );
    });
  });
});
