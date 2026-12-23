import http from "node:http";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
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

type StoreBehaviour = {
  /** Refuse a copy whose `x-amz-copy-source-if-match` names another ETag. */
  honoursCopyIfMatch: boolean;
  /** A copy keeps the source's ETag (an MD5), or gets one of its own. */
  copyKeepsEtag: boolean;
};

function errorXml(code: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`;
}

/** A path-style object store holding one bucket in memory. */
async function startObjectStore(behaviour: StoreBehaviour) {
  const objects = new Map<string, { body: Buffer; etag: string }>();
  const refusedCopies: string[] = [];
  let copies = 0;
  const put = (key: string, body: Buffer) =>
    objects.set(key, {
      body,
      etag: `"${createHash("md5").update(body).digest("hex")}"`,
    });
  const keyOf = (path: string) =>
    path
      .replace(/^\//, "")
      .split("/")
      .slice(1)
      .map(decodeURIComponent)
      .join("/");

  const server = http.createServer((request, response) => {
    const key = keyOf(new URL(request.url ?? "/", "http://store").pathname);
    const object = objects.get(key);
    const copySource = request.headers["x-amz-copy-source"];
    if (request.method === "HEAD") {
      if (!object) {
        response.writeHead(404).end();
        return;
      }
      response
        .writeHead(200, {
          "Content-Length": object.body.length,
          "Content-Type": "application/pdf",
          ETag: object.etag,
        })
        .end();
      return;
    }
    if (request.method === "PUT" && typeof copySource === "string") {
      const source = objects.get(keyOf(copySource));
      if (!source) {
        response.writeHead(404).end(errorXml("NoSuchKey"));
        return;
      }
      const ifMatch = request.headers["x-amz-copy-source-if-match"];
      if (
        behaviour.honoursCopyIfMatch &&
        ifMatch !== undefined &&
        ifMatch !== source.etag
      ) {
        refusedCopies.push(key);
        response.writeHead(412).end(errorXml("PreconditionFailed"));
        return;
      }
      copies += 1;
      const etag = behaviour.copyKeepsEtag ? source.etag : `"copy-${copies}"`;
      objects.set(key, { body: source.body, etag });
      response
        .writeHead(200, { "Content-Type": "application/xml" })
        .end(
          `<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>${etag.replaceAll('"', "&quot;")}</ETag><LastModified>2026-12-20T00:00:00.000Z</LastModified></CopyObjectResult>`,
        );
      return;
    }
    if (request.method === "DELETE") {
      objects.delete(key);
      response.writeHead(204).end();
      return;
    }
    response.writeHead(501).end(errorXml("NotImplemented"));
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    put,
    get: (key: string) => objects.get(key)?.body,
    keys: (prefix: string) =>
      [...objects.keys()].filter((key) => key.startsWith(prefix)),
    refusedCopies: () => refusedCopies,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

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
