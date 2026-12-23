import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import type { Identity } from "@/server/api/identity";
import { BadUserInputError } from "@/shared/errors";
import { startStreamingObjectServer } from "@/shared/__tests__/helpers/streaming-object-server";

/**
 * Under git storage the receipt is downloaded, held whole and base64-encoded
 * into the commit, so an upload of any size (the upload URL signs no length)
 * was read into memory, about 4x its size. Over the cap, the insert is
 * refused before the download; an object replaced by a larger one after the
 * check stops at the cap mid-download. Either way nothing is committed and
 * the upload is kept for a retry.
 */
const MIB = 1024 * 1024;
const maxBytes = MIB;
const receiptObjectKey = "tmp/usr_1/2026-12-20-abcdefgh.pdf";
const identity: Identity = {
  userId: "usr_1",
  method: "session",
  scopes: new Set(),
};
const input = {
  date: "2026-12-20",
  payee: "Synthetic Cafe",
  description: "Coffee",
  postings: [
    { account: "Expenses:Food", amountNumber: "5.00", amountCurrency: "USD" },
    { account: "Assets:Cash", amountNumber: "-5.00", amountCurrency: "USD" },
  ],
  documentAccount: "Assets:Cash",
};

function fixture(receiptStorage: "git" | "s3" = "git") {
  const getObjectMetadata = jest.fn();
  const generateDownloadUrl = jest.fn();
  const copyTempToPermanent = jest.fn().mockResolvedValue(undefined);
  const deleteTempAsset = jest.fn().mockResolvedValue(undefined);
  const writeBulkEntries = jest.fn().mockResolvedValue({ success: true });
  const workflow = new LedgerReceiptWorkflow(
    {
      getAdminClient: () => ({
        ledgers: {
          getLedger: async () => ({
            data: { success: true, data: { id: 42 } },
          }),
        },
      }),
      getPublicApiClient: async () => ({
        reports: {
          getLedgerBcioOptions: async () => ({
            data: {
              success: true,
              data: {
                receipt_storage: receiptStorage,
                default_file: "main.bean",
              },
            },
          }),
        },
      }),
    } as never,
    {
      getObjectMetadata,
      generateDownloadUrl,
      deleteTempAsset,
      copyTempToPermanent,
    } as never,
    { writeBulkEntries } as never,
    {
      dashboard: { url: "https://dash.example" },
      tempAssetMaxBytes: maxBytes,
    },
    { authorizeOrThrow: jest.fn() } as never,
  );
  const insert = () =>
    workflow.insertReceiptTransaction({
      ledgerId: "alice/books",
      receiptObjectKey,
      input,
      identity,
    });
  /** The writes that were not the dry-run check: commits. */
  const commits = () =>
    writeBulkEntries.mock.calls.filter((call) => call[6] !== true);
  return {
    getObjectMetadata,
    generateDownloadUrl,
    copyTempToPermanent,
    deleteTempAsset,
    writeBulkEntries,
    insert,
    commits,
  };
}

describe("git-storage receipt insert upload cap", () => {
  it("refuses a receipt whose stored size is over the cap before downloading it, committing nothing", async () => {
    const f = fixture();
    f.getObjectMetadata.mockResolvedValue({
      contentType: "application/pdf",
      contentLength: maxBytes + 1,
    });

    const refusal = f.insert();
    await expect(refusal).rejects.toBeInstanceOf(BadUserInputError);
    await expect(refusal).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
      metadata: {
        field: "receiptObjectKey",
        hint: expect.stringContaining("1 MiB (1,048,576 bytes)"),
      },
    });
    expect(f.getObjectMetadata).toHaveBeenCalledWith(receiptObjectKey);
    expect(f.generateDownloadUrl).not.toHaveBeenCalled();
    expect(f.writeBulkEntries).toHaveBeenCalledTimes(1);
    expect(f.commits()).toHaveLength(0);
    expect(f.deleteTempAsset).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "stops a receipt that grew past the cap after its check mid-download, committing nothing (declares length: %s)",
    async (declareLength) => {
      const size = 64 * maxBytes;
      const store = await startStreamingObjectServer({
        size,
        declareLength,
        contentType: "application/pdf",
      });
      const f = fixture();
      f.getObjectMetadata.mockResolvedValue({
        contentType: "application/pdf",
        contentLength: 10,
      });
      f.generateDownloadUrl.mockResolvedValue({
        downloadUrl: store.url,
        expiresIn: 600,
      });
      try {
        const refusal = f.insert();
        await expect(refusal).rejects.toBeInstanceOf(BadUserInputError);
        await expect(refusal).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "receiptObjectKey" },
        });
        expect(await store.closedEarly).toBe(true);
        expect(store.sent()).toBeLessThan(size);
        expect(f.commits()).toHaveLength(0);
        expect(f.deleteTempAsset).not.toHaveBeenCalled();
      } finally {
        await store.close();
      }
    },
  );

  it("commits a receipt of exactly the cap", async () => {
    const store = await startStreamingObjectServer({
      size: maxBytes,
      contentType: "application/pdf",
    });
    const f = fixture();
    f.getObjectMetadata.mockResolvedValue({
      contentType: "application/pdf",
      contentLength: maxBytes,
    });
    f.generateDownloadUrl.mockResolvedValue({
      downloadUrl: store.url,
      expiresIn: 600,
    });
    try {
      await expect(f.insert()).resolves.toMatchObject({ success: true });
      const [commit] = f.commits();
      expect(commit[7]).toEqual({
        attachments: [
          {
            path: expect.stringMatching(/\.pdf$/),
            content: Buffer.alloc(maxBytes, "1").toString("base64"),
          },
        ],
      });
      expect(f.deleteTempAsset).toHaveBeenCalledWith(receiptObjectKey);
    } finally {
      await store.close();
    }
  });
});

// Never downloaded, but kept for good: the same cap, before the entry commits.
describe("object-storage receipt insert upload cap", () => {
  it("refuses a receipt whose stored size is over the cap, committing, copying and deleting nothing", async () => {
    const f = fixture("s3");
    f.getObjectMetadata.mockResolvedValue({
      contentType: "application/pdf",
      contentLength: maxBytes + 1,
    });

    const refusal = f.insert();
    await expect(refusal).rejects.toBeInstanceOf(BadUserInputError);
    await expect(refusal).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
      metadata: {
        field: "receiptObjectKey",
        hint: expect.stringContaining("1 MiB (1,048,576 bytes)"),
      },
    });
    expect(f.commits()).toHaveLength(0);
    expect(f.copyTempToPermanent).not.toHaveBeenCalled();
    expect(f.deleteTempAsset).not.toHaveBeenCalled();
  });

  it("commits and keeps a receipt of exactly the cap", async () => {
    const f = fixture("s3");
    f.getObjectMetadata.mockResolvedValue({
      contentType: "application/pdf",
      contentLength: maxBytes,
      etag: '"checked"',
    });

    await expect(f.insert()).resolves.toMatchObject({ success: true });
    expect(f.commits()).toHaveLength(1);
    expect(f.copyTempToPermanent).toHaveBeenCalledWith({
      objectKey: receiptObjectKey,
      scope: "repo_42",
      checked: { etag: '"checked"', maxBytes },
    });
    expect(f.deleteTempAsset).toHaveBeenCalledWith(receiptObjectKey);
  });
});
