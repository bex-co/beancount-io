import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import {
  startObjectStore,
  type StoreBehaviour,
} from "@/features/s3/__tests__/fake-object-store";
import { AssetStorageService } from "@/features/s3/service/asset-storage-service";
import type { Identity } from "@/server/api/identity";

/**
 * Under S3 storage the upload's size is checked before its entry commits and
 * the upload is promoted after, and its upload URL can replace the object in
 * between. Only the object the check saw is promoted: a store that honours
 * `x-amz-copy-source-if-match` refuses the copy, and where one ignores it,
 * a copy over the cap is deleted. Either way nothing over the cap stays under
 * `assets/`. Driven through the real S3 client against a loopback store.
 */
const MIB = 1024 * 1024;
const maxBytes = MIB;
const receiptObjectKey = "tmp/usr_1/2026-12-20-abcdefgh.pdf";
const promotedKey = "assets/repo_42/2026-12-20-abcdefgh.pdf";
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

async function fixture(behaviour: StoreBehaviour) {
  const store = await startObjectStore(behaviour);
  const storage = new AssetStorageService(
    {
      region: "us-east-1",
      bucket: "fixture",
      accessKeyId: "fixture",
      secretAccessKey: "fixture",
      endpoint: store.endpoint,
      uploadUrlExpiration: 300,
      downloadUrlExpiration: 600,
    },
    {} as never,
    { tempAssetMaxBytes: maxBytes },
  );
  /** Runs while the entry commits: after the size check, before the copy. */
  let duringCommit = () => {};
  const writeBulkEntries = jest.fn(async (...call: unknown[]) => {
    if (call[6] !== true) duringCommit();
    return { success: true };
  });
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
              data: { receipt_storage: "s3", default_file: "main.bean" },
            },
          }),
        },
      }),
    } as never,
    storage,
    { writeBulkEntries } as never,
    {
      dashboard: { url: "https://dash.example" },
      tempAssetMaxBytes: maxBytes,
    },
    { authorizeOrThrow: jest.fn() } as never,
  );
  return {
    store,
    replaceDuringCommit: (body: Buffer) => {
      duringCommit = () => store.put(receiptObjectKey, body);
    },
    insert: () =>
      workflow.insertReceiptTransaction({
        ledgerId: "alice/books",
        receiptObjectKey,
        input,
        identity,
      }),
  };
}

const checkedReceipt = Buffer.alloc(10, "1");
const overCap = Buffer.alloc(maxBytes + 1, "2");

describe.each([
  ["honours", true],
  ["ignores", false],
])("a store that %s the copy's ETag condition", (_name, honoursCopyIfMatch) => {
  const behaviour = { honoursCopyIfMatch, copyKeepsEtag: true };

  it("promotes nothing when the upload is replaced by one over the cap while the entry commits", async () => {
    const f = await fixture(behaviour);
    try {
      f.store.put(receiptObjectKey, checkedReceipt);
      f.replaceDuringCommit(overCap);

      // The entry has committed, so the insert answers it; the failed
      // promotion only logs, and the upload is kept.
      await expect(f.insert()).resolves.toMatchObject({ success: true });
      expect(f.store.keys("assets/")).toEqual([]);
      expect(f.store.refusedCopies()).toEqual(
        honoursCopyIfMatch ? [promotedKey] : [],
      );
      expect(f.store.get(receiptObjectKey)).toEqual(overCap);
    } finally {
      await f.store.close();
    }
  });

  it("promotes and consumes an unchanged upload", async () => {
    const f = await fixture(behaviour);
    try {
      f.store.put(receiptObjectKey, checkedReceipt);

      await expect(f.insert()).resolves.toMatchObject({ success: true });
      expect(f.store.keys("assets/")).toEqual([promotedKey]);
      expect(f.store.get(promotedKey)).toEqual(checkedReceipt);
      expect(f.store.keys("tmp/")).toEqual([]);
    } finally {
      await f.store.close();
    }
  });
});

// A store that encrypts each object under its own key gives a copy a new
// ETag, so a differing ETag alone must not cost the receipt.
it("promotes an unchanged upload on a store whose copies get a new ETag", async () => {
  const f = await fixture({ honoursCopyIfMatch: true, copyKeepsEtag: false });
  try {
    f.store.put(receiptObjectKey, checkedReceipt);

    await expect(f.insert()).resolves.toMatchObject({ success: true });
    expect(f.store.get(promotedKey)).toEqual(checkedReceipt);
    expect(f.store.keys("tmp/")).toEqual([]);
  } finally {
    await f.store.close();
  }
});
