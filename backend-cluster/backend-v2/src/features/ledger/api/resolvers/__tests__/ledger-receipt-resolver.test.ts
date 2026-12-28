import "reflect-metadata";
import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import type { BcioOptionsPublic } from "@/foundation/fava";
import type { Identity } from "@/server/api/identity";
import { AuthorizationService } from "@/server/api/authorization";

jest.mock("@/foundation/fava", () => ({
  ...jest.requireActual("@/foundation/fava"),
  unwrapFavaResponse: jest.fn(async (promise: Promise<unknown>) => promise),
}));

jest.mock("@/shared/fetch-asset-base64", () => ({
  fetchAssetAsBase64: jest.fn().mockResolvedValue({ base64: "base64data" }),
}));

/** Minimal bcio options stub: the receipt storage and the ledger's default file. */
const bcio = (receipt_storage: string | null): BcioOptionsPublic =>
  ({
    receipt_storage,
    default_file: "main.bean",
  }) as unknown as BcioOptionsPublic;

/** A browser session: full trust, pinned to nothing. */
const sessionIdentity: Identity = {
  userId: "user_1",
  method: "session",
  scopes: new Set(),
};

const baseInput = {
  date: "2026-06-18",
  payee: "Cafe",
  description: "Coffee",
  postings: [
    { account: "Expenses:Food", amountNumber: "5.00", amountCurrency: "USD" },
    { account: "Assets:Cash", amountNumber: "-5.00", amountCurrency: "USD" },
  ],
  documentAccount: "Assets:Receipts",
};

function makeWorkflow({
  bcioData,
  addBulkEntries = jest.fn().mockResolvedValue({ success: true }),
  copyTempToPermanent = jest.fn().mockResolvedValue({ filename: "r.pdf" }),
  deleteTempAsset = jest.fn().mockResolvedValue(undefined),
  getObjectMetadata = jest.fn().mockResolvedValue({}),
  createLedgerFile = jest.fn().mockResolvedValue({ id: 42 }),
}: {
  bcioData: BcioOptionsPublic | undefined;
  addBulkEntries?: jest.Mock;
  copyTempToPermanent?: jest.Mock;
  deleteTempAsset?: jest.Mock;
  getObjectMetadata?: jest.Mock;
  createLedgerFile?: jest.Mock;
}) {
  const mockFavaClientFactory = {
    getPublicApiClient: jest.fn().mockResolvedValue({
      reports: {
        getLedgerBcioOptions: jest
          .fn()
          .mockResolvedValue({ data: { success: !!bcioData, data: bcioData } }),
      },
      ledgers: {
        createLedgerFile,
        getLedger: jest.fn().mockResolvedValue({ id: 42 }),
      },
    }),
    getAdminClient: jest.fn().mockReturnValue({
      ledgers: { getLedger: jest.fn().mockResolvedValue({ id: 42 }) },
    }),
  };
  const mockAssetStorage = {
    copyTempToPermanent,
    deleteTempAsset,
    getObjectMetadata,
    generateDownloadUrl: jest
      .fn()
      .mockResolvedValue({ downloadUrl: "https://s3.example/file" }),
  };
  const mockLedgerEntry = { writeBulkEntries: addBulkEntries };
  const mockConfig = { dashboard: { url: "https://dash.example" } };

  return new LedgerReceiptWorkflow(
    mockFavaClientFactory as any,
    mockAssetStorage as any,
    mockLedgerEntry as any,
    mockConfig as any,
    new AuthorizationService({
      check: async ({ user, object }) => {
        if (object.startsWith("ledger:")) return true;
        if (!object.startsWith("temp_asset:")) return false;
        const ownerId = user.slice("user:".length);
        const key = object.slice("temp_asset:".length);
        return (
          key.startsWith(`tmp/${ownerId}/`) &&
          key.length > `tmp/${ownerId}/`.length
        );
      },
    }),
  );
}

describe("strategy routing", () => {
  it("uses git strategy when receipt_storage='git' (commits file to repo)", async () => {
    const addBulkEntries = jest.fn().mockResolvedValue({ success: true });
    const createLedgerFile = jest.fn().mockResolvedValue({ success: true });
    const copyTempToPermanent = jest.fn();
    const workflow = makeWorkflow({
      bcioData: bcio("git"),
      addBulkEntries,
      createLedgerFile,
      copyTempToPermanent,
    });

    await workflow.insertReceiptTransaction({
      ledgerId: "owner/ledger",
      receiptObjectKey: "tmp/user_1/r.pdf",
      input: baseInput,
      identity: sessionIdentity,
    });

    expect(copyTempToPermanent).not.toHaveBeenCalled();
    expect(addBulkEntries.mock.calls[0]?.[5]).toBe(false);
    expect(addBulkEntries.mock.calls[0]?.[6]).toBe(true);
    expect(addBulkEntries.mock.calls[0]?.[7]).toEqual({ refuseOnError: true });
  });

  it("uses S3 strategy when receipt_storage='s3' (no git commit)", async () => {
    const addBulkEntries = jest.fn().mockResolvedValue({ success: true });
    const createLedgerFile = jest.fn();
    const copyTempToPermanent = jest
      .fn()
      .mockResolvedValue({ filename: "r.pdf" });
    const workflow = makeWorkflow({
      bcioData: bcio("s3"),
      addBulkEntries,
      createLedgerFile,
      copyTempToPermanent,
    });

    await workflow.insertReceiptTransaction({
      ledgerId: "owner/ledger",
      receiptObjectKey: "tmp/user_1/r.pdf",
      input: baseInput,
      identity: sessionIdentity,
    });

    expect(copyTempToPermanent).toHaveBeenCalledTimes(1);
    expect(createLedgerFile).not.toHaveBeenCalled();
    expect(addBulkEntries.mock.calls[0]?.[5]).toBe(false);
    expect(addBulkEntries.mock.calls[0]?.[6]).toBe(true);
    expect(addBulkEntries.mock.calls[0]?.[7]).toEqual({ refuseOnError: true });
  });

  it("defaults to S3 strategy for an unknown value", async () => {
    const copyTempToPermanent = jest
      .fn()
      .mockResolvedValue({ filename: "r.pdf" });
    const workflow = makeWorkflow({
      bcioData: bcio("dropbox"),
      copyTempToPermanent,
    });

    await workflow.insertReceiptTransaction({
      ledgerId: "owner/ledger",
      receiptObjectKey: "tmp/user_1/r.pdf",
      input: baseInput,
      identity: sessionIdentity,
    });

    expect(copyTempToPermanent).toHaveBeenCalledTimes(1);
  });

  it("defaults to S3 strategy when bcio options are absent", async () => {
    const copyTempToPermanent = jest
      .fn()
      .mockResolvedValue({ filename: "r.pdf" });
    const workflow = makeWorkflow({ bcioData: undefined, copyTempToPermanent });

    await workflow.insertReceiptTransaction({
      ledgerId: "owner/ledger",
      receiptObjectKey: "tmp/user_1/r.pdf",
      input: baseInput,
      identity: sessionIdentity,
    });

    expect(copyTempToPermanent).toHaveBeenCalledTimes(1);
  });
});

describe("s3 receipt storage strategy — promotion and temp cleanup ordering", () => {
  const order: string[] = [];

  const addBulkEntries = jest.fn();
  const copyTempToPermanent = jest.fn();
  const deleteTempAsset = jest.fn();
  const getObjectMetadata = jest.fn();

  beforeEach(() => {
    order.length = 0;
    addBulkEntries.mockReset();
    // `writeBulkEntries(…, dryRun)`: the entry is checked with a dry run
    // before the receipt is promoted (w23-routine/058).
    addBulkEntries.mockImplementation(async (...args: unknown[]) => {
      order.push(args[6] === true ? "check" : "write");
      return { success: true };
    });
    copyTempToPermanent.mockReset();
    copyTempToPermanent.mockImplementation(async () => {
      order.push("copy");
      return { filename: "r.pdf" };
    });
    deleteTempAsset.mockReset();
    deleteTempAsset.mockImplementation(async () => {
      order.push("delete");
    });
    getObjectMetadata.mockReset();
    getObjectMetadata.mockImplementation(async () => {
      order.push("head");
      return {};
    });
  });

  // w31-routine/433: promoted before the commit, a refused or overtaken
  // commit left a permanent copy that no entry named.
  it("promotes the receipt and deletes the temp asset only AFTER the ledger write commits", async () => {
    const workflow = makeWorkflow({
      bcioData: undefined,
      addBulkEntries,
      copyTempToPermanent,
      deleteTempAsset,
      getObjectMetadata,
    });

    await workflow.insertReceiptTransaction({
      ledgerId: "owner/ledger",
      receiptObjectKey: "tmp/user_1/2026-06-18-r.pdf",
      input: baseInput,
      identity: sessionIdentity,
    });

    expect(order).toEqual(["check", "head", "write", "copy", "delete"]);
    // The entry names the copy the upload key gives, before it exists.
    expect(addBulkEntries.mock.calls[1]?.[3]).toMatchObject([
      {
        entry: {
          meta: {
            receipt:
              "https://dash.example/ledger_assets/42/static/2026-06-18-r.pdf",
          },
        },
      },
    ]);
  });

  it("refuses an upload that holds nothing before writing the entry", async () => {
    getObjectMetadata.mockImplementation(async () => {
      order.push("head");
      throw new Error("Temporary asset not found");
    });
    const workflow = makeWorkflow({
      bcioData: undefined,
      addBulkEntries,
      copyTempToPermanent,
      deleteTempAsset,
      getObjectMetadata,
    });

    await expect(
      workflow.insertReceiptTransaction({
        ledgerId: "owner/ledger",
        receiptObjectKey: "tmp/user_1/2026-06-18-r.pdf",
        input: baseInput,
        identity: sessionIdentity,
      }),
    ).rejects.toThrow("Temporary asset not found");

    expect(order).toEqual(["check", "head"]);
  });

  it("promotes nothing and keeps the temp asset when the ledger write fails (retry stays safe)", async () => {
    addBulkEntries.mockImplementation(async (...args: unknown[]) => {
      if (args[6] === true) return { success: true };
      throw new Error("ledger write failed");
    });
    const workflow = makeWorkflow({
      bcioData: undefined,
      addBulkEntries,
      copyTempToPermanent,
      deleteTempAsset,
    });

    await expect(
      workflow.insertReceiptTransaction({
        ledgerId: "owner/ledger",
        receiptObjectKey: "tmp/user_1/2026-06-18-r.pdf",
        input: baseInput,
        identity: sessionIdentity,
      }),
    ).rejects.toThrow("ledger write failed");

    expect(copyTempToPermanent).not.toHaveBeenCalled();
    expect(deleteTempAsset).not.toHaveBeenCalled();
  });

  it("promotes nothing when the entry check refuses (w23-routine/058)", async () => {
    addBulkEntries.mockRejectedValue(new Error("unbalanced"));
    const workflow = makeWorkflow({
      bcioData: undefined,
      addBulkEntries,
      copyTempToPermanent,
      deleteTempAsset,
    });

    await expect(
      workflow.insertReceiptTransaction({
        ledgerId: "owner/ledger",
        receiptObjectKey: "tmp/user_1/2026-06-18-r.pdf",
        input: baseInput,
        identity: sessionIdentity,
      }),
    ).rejects.toThrow();

    expect(copyTempToPermanent).not.toHaveBeenCalled();
    expect(deleteTempAsset).not.toHaveBeenCalled();
  });
});

describe("temp asset ownership", () => {
  it("refuses a receipt key uploaded by another user before any strategy runs", async () => {
    const copyTempToPermanent = jest.fn();
    const createLedgerFile = jest.fn();
    const addBulkEntries = jest.fn();
    const workflow = makeWorkflow({
      bcioData: bcio("s3"),
      copyTempToPermanent,
      createLedgerFile,
      addBulkEntries,
    });

    await expect(
      workflow.insertReceiptTransaction({
        ledgerId: "owner/ledger",
        receiptObjectKey: "tmp/other-user/r.pdf",
        input: baseInput,
        identity: sessionIdentity,
      }),
    ).rejects.toThrow("Temporary asset not found");

    expect(copyTempToPermanent).not.toHaveBeenCalled();
    expect(createLedgerFile).not.toHaveBeenCalled();
    expect(addBulkEntries).not.toHaveBeenCalled();
  });

  it("refuses an ownerless (pre-binding) key", async () => {
    const copyTempToPermanent = jest.fn();
    const workflow = makeWorkflow({
      bcioData: bcio("s3"),
      copyTempToPermanent,
    });

    await expect(
      workflow.insertReceiptTransaction({
        ledgerId: "owner/ledger",
        receiptObjectKey: "tmp/2026-06-18-r.pdf",
        input: baseInput,
        identity: sessionIdentity,
      }),
    ).rejects.toThrow("Temporary asset not found");

    expect(copyTempToPermanent).not.toHaveBeenCalled();
  });
});
