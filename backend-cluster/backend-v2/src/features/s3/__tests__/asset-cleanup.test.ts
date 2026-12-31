import { AssetStorageService } from "../service/asset-storage-service";
import { shortenTimeLimits } from "@/shared/__tests__/helpers/fake-time";
import { startObjectStore, type StoreBehaviour } from "./fake-object-store";

// What the scheduled receipt clean-up and an account deletion may delete, and
// what they never may, through the real S3 client against a loopback store.
const HOUR = 60 * 60 * 1000;
const createdAt = new Date("2026-06-01T09:00:00Z");
const deletedAt = new Date("2026-12-01T12:00:00Z");
const during = new Date("2026-09-01T00:00:00Z");
const ledger = {
  ledgerRepoId: 42,
  ledgerCreatedAt: createdAt,
  recordedAt: deletedAt,
};
const at = (from: Date, ms: number) => new Date(from.getTime() + ms);

let store: Awaited<ReturnType<typeof startObjectStore>>;
async function start(
  behaviour?: StoreBehaviour,
  credentials = { bucket: "fixture", accessKeyId: "x", secretAccessKey: "x" },
) {
  store = await startObjectStore(behaviour);
  return new AssetStorageService(
    {
      region: "us-east-1",
      endpoint: store.endpoint,
      uploadUrlExpiration: 300,
      downloadUrlExpiration: 600,
      ...credentials,
    },
    {} as never,
    { tempAssetMaxBytes: 1024 },
  );
}
const put = (key: string, written: Date | null = during) =>
  store.put(key, Buffer.from(key), written);

afterEach(async () => {
  jest.restoreAllMocks();
  await store.close();
});

describe("deleting one ledger's receipts", () => {
  it("empties its prefix over several pages and touches no other ledger", async () => {
    const storage = await start({ pageSize: 2 });
    for (const file of ["a", "b", "c", "d", "e"])
      put(`assets/repo_42/${file}.pdf`);
    const others = [
      "assets/a.pdf",
      "assets/repo_4/a.pdf",
      "assets/repo_421/a.pdf",
      "tmp/usr_1/a.pdf",
    ];
    others.forEach((key) => put(key));

    expect(await storage.deleteLedgerAssets(ledger)).toEqual({
      deleted: 5,
      skipped: 0,
      refused: false,
    });
    expect(store.keys("").sort()).toEqual(others);
  });

  it("keeps a receipt older than the ledger, one written over an hour after its deletion, and one of unknown age", async () => {
    const storage = await start();
    put("assets/repo_42/first.pdf", createdAt);
    put("assets/repo_42/last.pdf", at(deletedAt, HOUR));
    // An ID used again, by an earlier ledger and by a later one.
    put("assets/repo_42/older.pdf", at(createdAt, -1000));
    put("assets/repo_42/later.pdf", at(deletedAt, 2 * HOUR));
    put("assets/repo_42/undated.pdf", null);

    expect(await storage.deleteLedgerAssets(ledger)).toEqual({
      deleted: 2,
      skipped: 3,
      refused: false,
    });
    expect(store.keys("").sort()).toEqual([
      "assets/repo_42/later.pdf",
      "assets/repo_42/older.pdf",
      "assets/repo_42/undated.pdf",
    ]);
  });

  it.each(["ledgerCreatedAt", "recordedAt"])(
    "throws on an invalid %s without asking storage",
    async (field) => {
      const storage = await start();
      put("assets/repo_42/a.pdf");

      await expect(
        storage.deleteLedgerAssets({ ...ledger, [field]: new Date("") }),
      ).rejects.toThrow("valid times");
      expect(store.requests).toEqual([]);
    },
  );

  it("deletes nothing of another prefix when the store lists the whole bucket", async () => {
    const storage = await start();
    store.answers.ignoresPrefix = true;
    put("assets/repo_42/a.pdf");
    put("assets/repo_43/a.pdf");

    await storage.deleteLedgerAssets(ledger);
    expect(store.keys("")).toEqual(["assets/repo_43/a.pdf"]);
  });

  it.each(["list", "delete"] as const)(
    "answers a refusal, not an error, when the key may not %s",
    async (action) => {
      const storage = await start();
      store.answers[action] = 403;
      put("assets/repo_42/a.pdf");

      expect(await storage.deleteLedgerAssets(ledger)).toEqual({
        deleted: 0,
        skipped: 0,
        refused: true,
      });
      expect(store.keys("")).toEqual(["assets/repo_42/a.pdf"]);
    },
  );

  it("throws when the store fails, so the clean-up tries again", async () => {
    const storage = await start();
    store.answers.list = 500;
    put("assets/repo_42/a.pdf");

    await expect(storage.deleteLedgerAssets(ledger)).rejects.toThrow();
    expect(store.keys("")).toEqual(["assets/repo_42/a.pdf"]);
  });

  it.each([
    ["page", 1_000, 2],
    ["few pages", 2, 4],
  ])(
    "gives up on a store that repeats its %s for ever, and deletes nothing",
    async (_what, pageSize, lists) => {
      const storage = await start({ pageSize });
      store.answers.listsForEver = true;
      const receipts = ["a", "b", "c", "d", "e"].map(
        (file) => `assets/repo_42/${file}.pdf`,
      );
      receipts.forEach((key) => put(key));

      await expect(storage.deleteLedgerAssets(ledger)).rejects.toThrow(
        "repeats",
      );
      expect(store.requests).toEqual(Array(lists).fill("LIST assets/repo_42/"));
      expect(store.keys("")).toEqual(receipts);
    },
  );

  it("gives up on a store that never answers", async () => {
    const limits = shortenTimeLimits(50);
    const storage = await start();
    store.answers.never = true;

    await expect(storage.deleteLedgerAssets(ledger)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(limits).toHaveBeenCalledWith(30_000);
  });

  it("gives up on a store that lists and then never answers a delete", async () => {
    // The list keeps its own limit: on a busy host it can take over 50 ms.
    const limits = shortenTimeLimits(50).mockReturnValueOnce(
      new AbortController().signal,
    );
    const storage = await start();
    store.answers.never = "delete";
    put("assets/repo_42/a.pdf");

    await expect(storage.deleteLedgerAssets(ledger)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(limits.mock.calls).toEqual([[30_000], [30_000]]);
    expect(store.keys("")).toEqual(["assets/repo_42/a.pdf"]);
  });
});

describe("deleting an account's uploads", () => {
  it("empties tmp/ for that user alone, whenever they were written", async () => {
    const storage = await start({ pageSize: 1 });
    put("tmp/usr_1/a.pdf");
    put("tmp/usr_1/b.csv", null);
    put("tmp/usr_12/a.pdf");
    put("assets/repo_42/a.pdf");

    expect(await storage.deleteTempAssetsOf("usr_1")).toEqual({
      deleted: 2,
      skipped: 0,
      refused: false,
    });
    expect(store.keys("").sort()).toEqual([
      "assets/repo_42/a.pdf",
      "tmp/usr_12/a.pdf",
    ]);
  });

  it.each(["", "../assets/repo_42", "usr_1/x", "."])(
    "refuses %j, which is no user ID, without asking storage",
    async (userId) => {
      const storage = await start();
      await expect(storage.deleteTempAssetsOf(userId)).rejects.toThrow(
        "single path segment",
      );
      expect(store.requests).toEqual([]);
    },
  );

  it("shares one limit of ten seconds between all its calls", async () => {
    const limits = shortenTimeLimits(50);
    const storage = await start();
    store.answers.never = true;

    await expect(storage.deleteTempAssetsOf("usr_1")).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(limits.mock.calls).toEqual([[10_000]]);
  });
});

it.each(["bucket", "accessKeyId", "secretAccessKey"])(
  "is not configured without %s, and deletes nothing",
  async (missing) => {
    const storage = await start(undefined, {
      bucket: "fixture",
      accessKeyId: "x",
      secretAccessKey: "x",
      [missing]: "",
    });
    expect(storage.isConfigured()).toBe(false);
    await expect(storage.deleteLedgerAssets(ledger)).rejects.toThrow(
      "Object storage is not configured",
    );
    expect(store.requests).toEqual([]);
  },
);
