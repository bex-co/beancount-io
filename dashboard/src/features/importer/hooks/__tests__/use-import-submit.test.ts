import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import {
  REFRESHED,
  UNTOUCHED,
  refreshAfterSeed,
  seedReadsBeforeWrite,
} from "@/test/ledger-write-refresh";
import { useImportSubmit } from "../use-import-submit";
import type { ImportTransaction } from "../../types";
import type { AddEntryInput } from "@/graphql/definitions";

const { track } = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("@/common/analytics", () => ({ track }));

// The post-write error check (w3-routine/640) has its own suite.
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));

// ---------------------------------------------------------------------------
// Hoist mocks so they are available before module imports
// ---------------------------------------------------------------------------
const { mockMutate, mockUseMutation, mockUseLedgerPermission, apollo } =
  vi.hoisted(() => {
    const mockMutate = vi.fn();
    const mockUseMutation = vi.fn(() => [mockMutate, { loading: false }]);

    const mockUseLedgerPermission = vi.fn(() => ({ canWrite: true }));
    // A real cache: the write is mocked, the refresh after it is not.
    const apollo = { client: undefined as unknown };
    return { mockMutate, mockUseMutation, mockUseLedgerPermission, apollo };
  });

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => apollo.client,
  useMutation: mockUseMutation,
}));

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: mockUseLedgerPermission,
}));

vi.mock("@/graphql/definitions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/graphql/definitions")>()),
  BulkEntriesDocument: "BULK_ENTRIES",
  LedgerEntryType: { Transaction: "TRANSACTION" },
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const makeTransaction = (
  overrides: Partial<ImportTransaction> = {},
): ImportTransaction => ({
  rowIndex: 0,
  date: "2024-01-15",
  payee: "Starbucks",
  description: "Morning coffee",
  amount: "5.5",
  sourceAccount: "Assets:Checking",
  targetAccount: "Expenses:Coffee",
  currency: "USD",
  ...overrides,
});

describe("useImportSubmit", () => {
  const ledgerId = "test-ledger-id";

  beforeEach(() => {
    vi.clearAllMocks();
    apollo.client = new ApolloClient({
      cache: new InMemoryCache(),
      link: ApolloLink.empty(),
    });
    mockUseMutation.mockReturnValue([mockMutate, { loading: false }]);
    mockUseLedgerPermission.mockReturnValue({ canWrite: true });
    // Mock Date.now() to always return a value far in the future relative to
    // startTime, so the "minimum 2-second UX delay" in the hook is skipped.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5_000);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("ledger write access", () => {
    it("refuses submission without write permission and reports a localized failure", async () => {
      mockUseLedgerPermission.mockReturnValue({ canWrite: false });
      const { result } = renderHook(() => useImportSubmit(ledgerId));

      await act(() => result.current.submitImport([makeTransaction()]));

      expect(mockMutate).not.toHaveBeenCalled();
      expect(result.current.isSubmitting).toBe(false);
      expect(result.current.importResult).toMatchObject({
        success: false,
        successCount: 0,
        message: "You don't have permission to perform this action.",
      });
    });

    it("refuses a retained callback after write access is lost", async () => {
      const { result, rerender } = renderHook(() => useImportSubmit(ledgerId));
      const submitBeforePermissionLoss = result.current.submitImport;
      mockUseLedgerPermission.mockReturnValue({ canWrite: false });
      rerender();

      await act(() => submitBeforePermissionLoss([makeTransaction()]));

      expect(mockMutate).not.toHaveBeenCalled();
      expect(result.current.importResult?.success).toBe(false);
      expect(result.current.isSubmitting).toBe(false);
    });

    it("refuses a retained callback after the page unmounts its workflow", async () => {
      const { result, unmount } = renderHook(() => useImportSubmit(ledgerId));
      const submitBeforeUnmount = result.current.submitImport;
      unmount();

      await submitBeforeUnmount([makeTransaction()]);

      expect(mockMutate).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Initial state
  // -------------------------------------------------------------------------
  describe("initial state", () => {
    it("should start with importResult null", () => {
      const { result } = renderHook(() => useImportSubmit(ledgerId));
      expect(result.current.importResult).toBeNull();
    });

    it("should start with isSubmitting false", () => {
      const { result } = renderHook(() => useImportSubmit(ledgerId));
      expect(result.current.isSubmitting).toBe(false);
    });

    it("should expose a submitImport function", () => {
      const { result } = renderHook(() => useImportSubmit(ledgerId));
      expect(typeof result.current.submitImport).toBe("function");
    });
  });

  // -------------------------------------------------------------------------
  // Transaction transformation
  // -------------------------------------------------------------------------
  describe("transaction transformation", () => {
    it("should submit the canonical calendar day unchanged", async () => {
      mockMutate.mockResolvedValueOnce({
        data: {
          bulkEntries: {
            success: true,
            successCount: 1,
            failureCount: 0,
            message: null,
            errors: [],
          },
        },
      });

      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const txn = makeTransaction({ date: "2024-06-15" });

      const submitPromise = result.current.submitImport([txn]);
      await submitPromise;

      const [[callArg]] = mockMutate.mock.calls;
      expect(callArg.variables.entries[0].transaction.date).toBe("2024-06-15");
    });

    it.each(["Pacific/Apia", "America/Los_Angeles", "Asia/Shanghai", "UTC"])(
      "keeps the calendar day in %s",
      async (timeZone) => {
        const originalTZ = process.env.TZ;
        process.env.TZ = timeZone;
        try {
          mockMutate.mockResolvedValueOnce({
            data: {
              bulkEntries: {
                success: true,
                successCount: 2,
                failureCount: 0,
                message: null,
                errors: [],
              },
            },
          });

          const { result } = renderHook(() => useImportSubmit(ledgerId));
          await result.current.submitImport([
            makeTransaction({ rowIndex: 0, date: "2011-12-30" }),
            makeTransaction({ rowIndex: 1, date: "2024-06-15" }),
          ]);

          const [[callArg]] = mockMutate.mock.calls;
          expect(
            callArg.variables.entries.map(
              (entry: { transaction: { date: string } }) =>
                entry.transaction.date,
            ),
          ).toEqual(["2011-12-30", "2024-06-15"]);
        } finally {
          process.env.TZ = originalTZ;
        }
      },
    );

    it("should set flag to '*'", async () => {
      mockMutate.mockResolvedValueOnce({
        data: {
          bulkEntries: {
            success: true,
            successCount: 1,
            failureCount: 0,
            message: null,
            errors: [],
          },
        },
      });

      const { result } = renderHook(() => useImportSubmit(ledgerId));

      const submitPromise = result.current.submitImport([makeTransaction()]);
      await submitPromise;

      const [[callArg]] = mockMutate.mock.calls;
      expect(callArg.variables.entries[0].transaction.flag).toBe("*");
    });

    it("keeps signed bank movements on the source posting", async () => {
      mockMutate.mockResolvedValueOnce({
        data: {
          bulkEntries: {
            success: true,
            successCount: 4,
            failureCount: 0,
            message: null,
            errors: [],
          },
        },
      });

      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const txns = [
        makeTransaction({
          rowIndex: 0,
          payee: "QA Sign Expense",
          amount: "-4.5",
          sourceAccount: "Assets:Bank:Checking",
          targetAccount: "Expenses:Crypto:Fees:Trading",
        }),
        makeTransaction({
          rowIndex: 1,
          payee: "QA Sign Income",
          amount: "2500",
          sourceAccount: "Assets:Bank:Checking",
          targetAccount: "Income:Crypto:CapitalGains:LongTerm",
        }),
        makeTransaction({
          rowIndex: 2,
          payee: "QA Refund",
          amount: "12.3",
          sourceAccount: "Assets:Bank:Checking",
          targetAccount: "Expenses:Coffee",
        }),
        makeTransaction({
          rowIndex: 3,
          payee: "QA Transfer Out",
          amount: "-100",
          sourceAccount: "Assets:Bank:Checking",
          targetAccount: "Assets:Bank:Savings",
        }),
      ];

      await result.current.submitImport(txns);

      const [[callArg]] = mockMutate.mock.calls;
      const postingPairs = callArg.variables.entries.map(
        (entry: {
          transaction: {
            postings: Array<{
              account: string;
              units: { number: string; currency: string };
            }>;
          };
        }) => entry.transaction.postings,
      );

      expect(postingPairs).toEqual([
        [
          {
            account: "Assets:Bank:Checking",
            units: { number: "-4.5", currency: "USD" },
          },
          {
            account: "Expenses:Crypto:Fees:Trading",
            units: { number: "4.5", currency: "USD" },
          },
        ],
        [
          {
            account: "Assets:Bank:Checking",
            units: { number: "2500", currency: "USD" },
          },
          {
            account: "Income:Crypto:CapitalGains:LongTerm",
            units: { number: "-2500", currency: "USD" },
          },
        ],
        [
          {
            account: "Assets:Bank:Checking",
            units: { number: "12.3", currency: "USD" },
          },
          {
            account: "Expenses:Coffee",
            units: { number: "-12.3", currency: "USD" },
          },
        ],
        [
          {
            account: "Assets:Bank:Checking",
            units: { number: "-100", currency: "USD" },
          },
          {
            account: "Assets:Bank:Savings",
            units: { number: "100", currency: "USD" },
          },
        ],
      ]);
    });

    it("submits high-precision and large amounts exactly, negating them as text", async () => {
      mockMutate.mockResolvedValueOnce({
        data: {
          bulkEntries: {
            success: true,
            successCount: 2,
            failureCount: 0,
            message: null,
            errors: [],
          },
        },
      });

      const { result } = renderHook(() => useImportSubmit(ledgerId));
      await result.current.submitImport([
        makeTransaction({ rowIndex: 0, amount: "0.00000001" }),
        makeTransaction({ rowIndex: 1, amount: "-12345678901234567890" }),
      ]);

      const [[callArg]] = mockMutate.mock.calls;
      const numbers = callArg.variables.entries.map(
        (entry: {
          transaction: { postings: Array<{ units: { number: string } }> };
        }) => entry.transaction.postings.map((posting) => posting.units.number),
      );
      expect(numbers).toEqual([
        ["0.00000001", "-0.00000001"],
        ["-12345678901234567890", "12345678901234567890"],
      ]);
    });

    it("should pass payee and narration from the transaction", async () => {
      mockMutate.mockResolvedValueOnce({
        data: {
          bulkEntries: {
            success: true,
            successCount: 1,
            failureCount: 0,
            message: null,
            errors: [],
          },
        },
      });

      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const txn = makeTransaction({
        payee: "Amazon",
        description: "Prime subscription",
      });

      const submitPromise = result.current.submitImport([txn]);
      await submitPromise;

      const [[callArg]] = mockMutate.mock.calls;
      const txnInput = callArg.variables.entries[0].transaction;
      expect(txnInput.payee).toBe("Amazon");
      expect(txnInput.narration).toBe("Prime subscription");
    });

    it("should pass the correct ledgerId", async () => {
      mockMutate.mockResolvedValueOnce({
        data: {
          bulkEntries: {
            success: true,
            successCount: 1,
            failureCount: 0,
            message: null,
            errors: [],
          },
        },
      });

      const { result } = renderHook(() => useImportSubmit("my-ledger"));

      const submitPromise = result.current.submitImport([makeTransaction()]);
      await submitPromise;

      const [[callArg]] = mockMutate.mock.calls;
      expect(callArg.variables.ledgerId).toBe("my-ledger");
    });

    it("should submit multiple transactions at once", async () => {
      mockMutate.mockResolvedValueOnce({
        data: {
          bulkEntries: {
            success: true,
            successCount: 3,
            failureCount: 0,
            message: null,
            errors: [],
          },
        },
      });

      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const txns = [
        makeTransaction({ rowIndex: 0, payee: "A" }),
        makeTransaction({ rowIndex: 1, payee: "B" }),
        makeTransaction({ rowIndex: 2, payee: "C" }),
      ];

      const submitPromise = result.current.submitImport(txns);
      await submitPromise;

      const [[callArg]] = mockMutate.mock.calls;
      expect(callArg.variables.entries).toHaveLength(3);
    });
  });

  // -------------------------------------------------------------------------
  // Success result
  // -------------------------------------------------------------------------
  describe("success result", () => {
    it("should set importResult with success=true on a successful response", async () => {
      mockMutate.mockResolvedValueOnce({
        data: {
          bulkEntries: {
            success: true,
            successCount: 2,
            failureCount: 0,
            message: "All imported",
            errors: [],
          },
        },
      });

      const { result } = renderHook(() => useImportSubmit(ledgerId));

      const submitPromise = result.current.submitImport([
        makeTransaction({ rowIndex: 0 }),
        makeTransaction({ rowIndex: 1 }),
      ]);
      await submitPromise;

      await waitFor(() => expect(result.current.importResult).not.toBeNull());

      expect(result.current.importResult!.success).toBe(true);
      expect(result.current.importResult!.successCount).toBe(2);
      expect(result.current.importResult!.message).toBe("All imported");
    });
  });

  // -------------------------------------------------------------------------
  // Refreshing the ledger's pages (w5/1230)
  // -------------------------------------------------------------------------
  describe("after the import", () => {
    const client = () => apollo.client as ApolloClient;

    it("refreshes every ledger read and keeps the account once the rows land", async () => {
      const clearsBefore = seedReadsBeforeWrite(client(), ledgerId);
      mockMutate.mockResolvedValueOnce({
        data: { bulkEntries: { success: true, message: null } },
      });
      const { result } = renderHook(() => useImportSubmit(ledgerId));

      await act(() => result.current.submitImport([makeTransaction()]));

      expect(result.current.importResult?.success).toBe(true);
      expect(refreshAfterSeed(client(), clearsBefore)).toEqual(REFRESHED);
    });

    it.each([
      [
        "refused",
        () =>
          mockMutate.mockResolvedValueOnce({
            data: { bulkEntries: { success: false, message: "Refused" } },
          }),
      ],
      [
        "unsent",
        () => mockMutate.mockRejectedValueOnce(new Error("Network error")),
      ],
    ])("refreshes nothing for a %s import", async (_, answer) => {
      const clearsBefore = seedReadsBeforeWrite(client(), ledgerId);
      answer();
      const { result } = renderHook(() => useImportSubmit(ledgerId));

      await act(() => result.current.submitImport([makeTransaction()]));

      expect(result.current.importResult?.success).toBe(false);
      expect(refreshAfterSeed(client(), clearsBefore)).toEqual(UNTOUCHED);
    });
  });

  // -------------------------------------------------------------------------
  // Network / mutation errors
  // -------------------------------------------------------------------------
  describe("error handling", () => {
    it("should set importResult with success=false when the mutation throws", async () => {
      mockMutate.mockRejectedValueOnce(new Error("Network error"));

      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const txns = [makeTransaction()];

      const submitPromise = result.current
        .submitImport(txns)
        .catch(() => undefined);
      await submitPromise;

      await waitFor(() => expect(result.current.importResult).not.toBeNull());

      expect(result.current.importResult!.success).toBe(false);
      expect(result.current.importResult!.message).toBe(
        "Something went wrong. Please try again.",
      );
    });

    it("resolves a thrown refusal with its message, once (w5/1276)", async () => {
      mockMutate.mockRejectedValueOnce(new Error("Server error"));

      const { result } = renderHook(() => useImportSubmit(ledgerId));

      let outcome: unknown;
      await act(async () => {
        outcome = await result.current.submitImport([makeTransaction()]);
      });

      // One message: the form shows it beside Import, not a second copy.
      expect(outcome).toEqual({
        success: false,
        message: "Something went wrong. Please try again.",
        successCount: 0,
      });
    });

    it("should reset isSubmitting to false after an error", async () => {
      mockMutate.mockRejectedValueOnce(new Error("Oops"));

      const { result } = renderHook(() => useImportSubmit(ledgerId));

      const submitPromise = result.current
        .submitImport([makeTransaction()])
        .catch(() => undefined);
      await submitPromise;

      await waitFor(() => expect(result.current.isSubmitting).toBe(false));
    });
  });

  // -------------------------------------------------------------------------
  // Analytics (docs/event-taxonomy.md)
  // -------------------------------------------------------------------------
  describe("analytics", () => {
    const accepted = {
      data: { bulkEntries: { success: true, message: null } },
    };

    it("reports a refused attempt and the accepted retry once each, bare", async () => {
      mockMutate
        .mockResolvedValueOnce({
          data: {
            bulkEntries: {
              success: false,
              message: "Account Expenses:Food:Grocery was never opened",
            },
          },
        })
        .mockResolvedValueOnce(accepted);
      const { result } = renderHook(() => useImportSubmit(ledgerId));

      await act(async () => {
        await result.current.submitImport([makeTransaction()]);
      });
      expect(track.mock.calls).toEqual([["import_failed", {}]]);

      await act(async () => {
        await result.current.submitImport([makeTransaction()]);
      });
      // Bare events: no account, payee, amount or message leaves the page.
      expect(track.mock.calls).toEqual([
        ["import_failed", {}],
        ["import_completed", {}],
      ]);
    });

    it("reports a request that throws as one failed attempt", async () => {
      mockMutate.mockRejectedValueOnce(new Error("Network error"));
      const { result } = renderHook(() => useImportSubmit(ledgerId));

      await act(async () => {
        await result.current.submitImport([makeTransaction()]);
      });

      expect(track.mock.calls).toEqual([["import_failed", {}]]);
    });
  });
  // -------------------------------------------------------------------------
  // Batches the server takes (w5/1532)
  // -------------------------------------------------------------------------
  describe("batches of at most 1000 entries (w5/1532)", () => {
    // Answers queued for calls a test never makes must not reach the next.
    beforeEach(() => mockMutate.mockReset());

    const client = () => apollo.client as ApolloClient;
    const accepted = {
      data: { bulkEntries: { success: true, message: null } },
    };
    const opens = [
      { type: "OPEN", open: { date: "2026-01-01", account: "Expenses:A" } },
      { type: "OPEN", open: { date: "2026-01-01", account: "Expenses:B" } },
    ] as unknown as AddEntryInput[];
    const transactions = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        makeTransaction({ rowIndex: index, payee: `Payee ${index}` }),
      );
    type SentEntry = { type: string; transaction?: { payee: string } };
    type SentCall = { entries: SentEntry[]; requestId: string };
    const sent = () =>
      mockMutate.mock.calls.map(([arg]) => arg.variables as SentCall);

    it("sends 2,500 transactions in calls of 1000, the opens first", async () => {
      mockMutate.mockResolvedValue(accepted);
      const { result } = renderHook(() => useImportSubmit(ledgerId));

      let outcome: unknown;
      await act(async () => {
        outcome = await result.current.submitImport(transactions(2500), opens);
      });

      const calls = sent();
      expect(calls.map((call) => call.entries.length)).toEqual([
        1000, 1000, 502,
      ]);
      expect(calls[0].entries.slice(0, 2)).toEqual(opens);
      const written = calls.flatMap((call) => call.entries).slice(2);
      expect(written.every((entry) => entry.type === "TRANSACTION")).toBe(true);
      expect(written.map((entry) => entry.transaction?.payee)).toEqual(
        transactions(2500).map((txn) => txn.payee),
      );
      // Each batch is its own write, retried under its own id.
      expect(new Set(calls.map((call) => call.requestId)).size).toBe(3);
      expect(outcome).toEqual({
        success: true,
        message: null,
        successCount: 2500,
      });
      expect(track.mock.calls).toEqual([["import_completed", {}]]);
    });

    /** Import again as Configure does: the rest of the rows, and the opens still missing. */
    const importAll = async (
      submit: () => Promise<{ successCount: number }>,
    ) => {
      let successCount = -1;
      await act(async () => {
        ({ successCount } = await submit());
      });
      return successCount;
    };
    const lost = () => new TypeError("Failed to fetch");

    it("repeats a first call whose answer was lost, opens and cuts alike, once the accounts are listed (w23-routine/557)", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockMutate.mockRejectedValueOnce(lost()).mockResolvedValue(accepted);
      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const rows = transactions(2500);

      await importAll(() => result.current.submitImport(rows, opens));
      const landed = await importAll(() =>
        result.current.submitImport(rows, []),
      );

      const [first, ...again] = sent();
      expect(first!.entries.slice(0, 2)).toEqual(opens);
      expect(again[0]).toEqual(first);
      expect(
        again.flatMap((call) =>
          call.entries.flatMap(({ transaction }) => transaction?.payee ?? []),
        ),
      ).toEqual(rows.map((txn) => txn.payee));
      expect(landed).toBe(2500);
    });

    it("counts the rows, not the kept opens, when a call after the repeat is refused (w23-routine/557)", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockMutate
        .mockRejectedValueOnce(lost())
        .mockResolvedValueOnce(accepted)
        .mockResolvedValueOnce({
          data: { bulkEntries: { success: false, message: "Refused" } },
        });
      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const rows = transactions(2500);

      await importAll(() => result.current.submitImport(rows, opens));

      expect(await importAll(() => result.current.submitImport(rows, []))).toBe(
        998,
      );
    });

    it("repeats a later call whose answer was lost under its id (w23-routine/557)", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockMutate
        .mockResolvedValueOnce(accepted)
        .mockRejectedValueOnce(lost())
        .mockResolvedValue(accepted);
      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const rows = transactions(2500);

      const landed = await importAll(() =>
        result.current.submitImport(rows, opens),
      );
      await importAll(() =>
        result.current.submitImport(rows.slice(landed), []),
      );

      expect(landed).toBe(998);
      expect(sent()).toHaveLength(4);
      expect(sent()[2]).toEqual(sent()[1]);
    });

    it("says which rows a call without an answer held, and sends what is left of them under its id (w31-routine/783)", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockMutate
        .mockResolvedValueOnce(accepted)
        .mockRejectedValueOnce(lost())
        .mockResolvedValue(accepted);
      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const rows = transactions(3500);

      let outcome: unknown;
      await act(async () => {
        outcome = await result.current.submitImport(rows, opens);
      });
      const { requestId } = sent()[1]!;
      expect(outcome).toEqual({
        success: false,
        message:
          "Connection problem. Please check your internet connection and try again. The transactions may have been added anyway, so check the Journal before importing them again.",
        // The last 1,502 rows were never sent.
        successCount: 998,
        unanswered: { requestId, count: 1000, known: false },
      });

      await importAll(() =>
        result.current.submitImport(rows.slice(999), [], requestId),
      );
      const again = sent().slice(2);
      expect(again.map((call) => call.entries.length)).toEqual([
        1000, 1000, 501,
      ]);
      expect(again[0]!.requestId).toBe(requestId);
      expect(new Set(again.map((call) => call.requestId)).size).toBe(3);
    });

    it("sends only the opens still missing after a refused first call (w23-routine/557)", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockMutate
        .mockRejectedValueOnce(
          new CombinedGraphQLErrors({
            errors: [
              {
                message: "Duplicate open",
                extensions: { code: "VALIDATION_FAILED" },
              },
            ],
          }),
        )
        .mockResolvedValue(accepted);
      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const rows = transactions(3);

      await importAll(() => result.current.submitImport(rows, opens));
      await importAll(() => result.current.submitImport(rows, opens.slice(1)));

      expect(
        sent()[1]!
          .entries.slice(0, 2)
          .map(({ type }) => type),
      ).toEqual(["OPEN", "TRANSACTION"]);
    });

    it("reports what landed when a later call is refused, and refreshes", async () => {
      const clearsBefore = seedReadsBeforeWrite(client(), ledgerId);
      mockMutate.mockResolvedValueOnce(accepted).mockResolvedValueOnce({
        data: {
          bulkEntries: {
            success: false,
            message: "Account Expenses:Typo was never opened",
          },
        },
      });
      const { result } = renderHook(() => useImportSubmit(ledgerId));

      let outcome: unknown;
      await act(async () => {
        outcome = await result.current.submitImport(transactions(2500), opens);
      });

      // The third batch is not sent after the second is refused.
      expect(mockMutate).toHaveBeenCalledTimes(2);
      expect(outcome).toEqual({
        success: false,
        message: "Account Expenses:Typo was never opened",
        // The first call held the two opens and 998 transactions.
        successCount: 998,
      });
      expect(refreshAfterSeed(client(), clearsBefore)).toEqual(REFRESHED);
      expect(track.mock.calls).toEqual([["import_failed", {}]]);
    });

    it("reports what landed when a later call fails to send", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockMutate
        .mockResolvedValueOnce(accepted)
        .mockResolvedValueOnce(accepted)
        .mockRejectedValueOnce(new Error("Network error"));
      const { result } = renderHook(() => useImportSubmit(ledgerId));

      let outcome: unknown;
      await act(async () => {
        outcome = await result.current.submitImport(transactions(2500));
      });

      expect(outcome).toEqual({
        success: false,
        message: "Something went wrong. Please try again.",
        successCount: 2000,
      });
      expect(track.mock.calls).toEqual([["import_failed", {}]]);
    });

    const addsErrors = (named: string) =>
      new CombinedGraphQLErrors({
        errors: [
          {
            message: "Validation failed for entries",
            extensions: { code: "VALIDATION_FAILED", newLedgerErrors: named },
          },
        ],
      });

    it("sends with allowInvalid only the call that the user allows, and asks about a later one in its turn (w31-routine/807)", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockMutate
        .mockResolvedValueOnce(accepted)
        .mockRejectedValueOnce(
          addsErrors(
            "No lot: correct it, or send this write with allowInvalid (in entry 2 being added to main.bean)",
          ),
        )
        .mockResolvedValueOnce(accepted)
        .mockRejectedValueOnce(addsErrors("Unused Pad entry (main.bean:11)"))
        .mockResolvedValue(accepted);
      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const all = transactions(2500);
      const submit = async (rows: ImportTransaction[], opening = false) => {
        let outcome!: Awaited<ReturnType<typeof result.current.submitImport>>;
        await act(async () => {
          outcome = await result.current.submitImport(
            rows,
            opening ? opens : [],
          );
        });
        return outcome;
      };

      const first = await submit(all, true);
      // The third entry of the second call, after two opens and 998 rows.
      expect(first).toMatchObject({
        success: false,
        message:
          "This would add an error to your ledger: No lot: correct it, or import this anyway (in row 1001 being added to main.bean)",
        successCount: 998,
      });
      first.allow!();
      const second = await submit(all.slice(998));
      expect(second).toMatchObject({ success: false, successCount: 1000 });
      second.allow!();
      const third = await submit(all.slice(1998));
      expect(third).toEqual({
        success: true,
        message: null,
        successCount: 502,
      });

      const calls = sent() as (SentCall & { allowInvalid?: true })[];
      expect(
        calls.map(({ entries, allowInvalid = false }) => [
          entries.length,
          allowInvalid,
        ]),
      ).toEqual([
        [1000, false],
        [1000, false],
        [1000, true],
        [502, false],
        [502, true],
      ]);
      // Each row is in the ledger once.
      const landed = [calls[0]!, calls[2]!, calls[4]!].flatMap((call) =>
        call.entries.flatMap(({ transaction }) => transaction?.payee ?? []),
      );
      expect(landed).toEqual(all.map(({ payee }) => payee));
    });

    it("has other rows checked again, and offers nothing for another refusal (w31-routine/807)", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockMutate
        .mockRejectedValueOnce(addsErrors("Unused Pad entry (main.bean:11)"))
        .mockRejectedValueOnce(new Error("Network error"));
      const { result } = renderHook(() => useImportSubmit(ledgerId));
      const rows = transactions(3);

      let outcome!: Awaited<ReturnType<typeof result.current.submitImport>>;
      await act(async () => {
        outcome = await result.current.submitImport(rows);
      });
      outcome.allow!();
      await act(async () => {
        outcome = await result.current.submitImport(rows.slice(1));
      });

      expect(sent()[1]).not.toHaveProperty("allowInvalid");
      expect(outcome).not.toHaveProperty("allow");
    });

    it("writes nothing when the first call is refused", async () => {
      const clearsBefore = seedReadsBeforeWrite(client(), ledgerId);
      mockMutate.mockResolvedValueOnce({
        data: { bulkEntries: { success: false, message: "Refused" } },
      });
      const { result } = renderHook(() => useImportSubmit(ledgerId));

      let outcome: unknown;
      await act(async () => {
        outcome = await result.current.submitImport(transactions(2500));
      });

      expect(mockMutate).toHaveBeenCalledTimes(1);
      expect(outcome).toEqual({
        success: false,
        message: "Refused",
        successCount: 0,
      });
      expect(refreshAfterSeed(client(), clearsBefore)).toEqual(UNTOUCHED);
    });
  });
});
