import { SOURCE_SLICE_EXECUTORS } from "../mcp-source-slices";
import type { Identity } from "@/server/api/identity";

const IDENTITY: Identity = {
  userId: "user-123",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
};
const LEDGER_ID = "alice/personal";
/** The ledger's projection, which every entry write returns (w23-routine/161). */
const CLEAN = { errorsBefore: 0, errorsAfter: 0, newErrors: [], valid: true };

function context(ledgerJournal: unknown) {
  return {
    services: {
      ledgerJournal,
      ledgerData: { getErrors: jest.fn().mockResolvedValue([]) },
    } as any,
    identity: IDENTITY,
    ledgerId: LEDGER_ID,
  } as any;
}

describe("SOURCE_SLICE_EXECUTORS", () => {
  it("update returns the new hash for follow-up edits, not the stale one", async () => {
    const updateSourceSlice = jest.fn().mockResolvedValue({
      message: "Updated",
      entryHash: "hash-old",
      newSha256sum: "newsum",
      newEntryHash: "hash-new",
      validation: CLEAN,
    });
    const result = await SOURCE_SLICE_EXECUTORS.update(
      context({ updateSourceSlice }),
      {
        ledger: LEDGER_ID,
        entryHash: "hash-old",
        sha256sum: "oldsum",
        newContent: '2024-01-02 * "new"\n',
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.result).toEqual(
      expect.objectContaining({
        newEntryHash: "hash-new",
        entryHashes: ["hash-new"],
        validation: {
          errorsBefore: 0,
          errorsAfter: 0,
          newErrors: [],
          valid: true,
        },
      }),
    );
    expect(String(result.result.summary)).toContain("hash-new");
  });

  it("delete_many returns the deleted count with the requested hashes", async () => {
    const deleteMultiSourceSlices = jest.fn().mockResolvedValue({
      message: "Deleted",
      deletedCount: 2,
      validation: CLEAN,
    });
    const entries = [
      { entryHash: "h1", sha256sum: "s1" },
      { entryHash: "h2", sha256sum: "s2" },
    ];
    const result = await SOURCE_SLICE_EXECUTORS.delete_many(
      context({ deleteMultiSourceSlices }),
      { ledger: LEDGER_ID, entries },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.result).toEqual(
      expect.objectContaining({
        deletedCount: 2,
        entryHashes: ["h1", "h2"],
      }),
    );
    expect(String(result.result.summary)).toContain("2 entries");
  });

  // w23-routine/042: a hash sent twice deletes one entry and is reported once, and
  // the rewritten files are reported once each.
  it("delete_many reports each hash and each file once", async () => {
    const deleteMultiSourceSlices = jest.fn().mockResolvedValue({
      message: "Deleted",
      deletedCount: 1,
      files: ["2026/a.bean", "2026/a.bean"],
      validation: CLEAN,
    });
    const result = await SOURCE_SLICE_EXECUTORS.delete_many(
      context({ deleteMultiSourceSlices }),
      {
        ledger: LEDGER_ID,
        entries: [
          { entryHash: "h1", sha256sum: "s1" },
          { entryHash: "h1", sha256sum: "s1" },
        ],
      },
    );
    if (!result.ok) throw new Error("expected ok");
    expect(result.result).toMatchObject({
      entryHashes: ["h1"],
      wrote: [{ path: "2026/a.bean" }],
    });
    expect(result.result).not.toHaveProperty("files");
  });

  // A commit reports the ledger's projection, as REST and GraphQL do, never
  // a read of the ledger's errors after it. Diffed by message and file, that
  // read named an error a delete moved to another file as new (w31-routine/128), and
  // it never saw a budget the delete orphaned, which the ledger reports
  // (w31-routine/170).
  it("a commit reports the ledger's verdict without reading the errors after it", async () => {
    const orphaned = {
      message:
        "budget account Expenses:Food:Groceries is not opened in this ledger, nor is any account under it",
      source: "budgets.bean:2",
    };
    const deleteSourceSlice = jest.fn().mockResolvedValue({
      message: "Entry deleted successfully",
      entryHash: "h1",
      files: ["accounts.bean"],
      dryRun: false,
      validation: {
        errorsBefore: 0,
        errorsAfter: 1,
        newErrors: [orphaned],
        valid: false,
      },
    });
    const ctx = context({ deleteSourceSlice });
    const result = await SOURCE_SLICE_EXECUTORS.delete(ctx, {
      ledger: LEDGER_ID,
      entryHash: "h1",
      sha256sum: "s1",
      allowInvalid: true,
    });
    if (!result.ok) throw new Error("expected ok");
    expect(result.result.validation).toEqual({
      errorsBefore: 0,
      errorsAfter: 1,
      newErrors: [orphaned],
      valid: false,
    });
    expect(String(result.result.summary)).toBe(
      `Deleted entry h1. 1 new bean-check error: ${orphaned.message} (budgets.bean:2)`,
    );
    expect(ctx.services.ledgerData.getErrors).not.toHaveBeenCalled();
  });
});
