import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { indexDatedBlocks, sliceSha256 } from "@/foundation/rustledger";
import {
  droppedConnection,
  fakeGitHost,
} from "@/features/gitea/utils/__tests__/fake-git-host";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { ConflictError, NotFoundError } from "@/shared/errors";

/**
 * w23-routine/549: a delete or an edit of one of two identical entries, sent
 * again after its answer was lost. The hash it carries counts the identical
 * entries before the one it means, so once the first call has landed the same
 * hash names the twin that is left. With `base`, the entry stays the one the
 * hash named there, and a preview finds the commit the first call made.
 *
 * The WASM engine cannot boot under jest, so a stub names a dated block by its
 * words and its place among its twins, as the engine's hash does.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(async () => ({
    directives: [],
    errors: [],
    sourceDetails: {},
  })),
}));
jest.mock("@/foundation/rustledger/source-slice-worker", () => ({
  findEntrySlicesAsync: async (
    files: Record<string, string>,
    _entryPoint: string,
    hashes: string[],
  ) =>
    hashes.map((hash) => {
      const [name, twin = "0"] = hash.split(":");
      const text = TEXTS[name!];
      const slices = Object.entries(files).flatMap(([file, content]) => [
        ...(indexDatedBlocks(file, content).bySha.get(sliceSha256(text!)) ??
          []),
      ]);
      return slices[Number(twin)] ?? null;
    }),
}));

const COFFEE =
  '2026-12-23 * "Coffee"\n  Assets:Cash  -4.00 USD\n  Expenses:Coffee  4.00 USD';
const BUDGET = '2026-01-01 custom "budget" Expenses:Food "monthly" 500.00 USD';
const BAKERY =
  '2026-12-24 * "Bakery"\n  Assets:Cash  -7.00 USD\n  Expenses:Food  7.00 USD';
const TEXTS: Record<string, string> = {
  coffee: COFFEE,
  budget: BUDGET,
  bakery: BAKERY,
};
const EDITED = COFFEE.replaceAll("4.00", "5.50");
const MAIN = `${[BUDGET, BUDGET, COFFEE, "; between", COFFEE].join("\n\n")}\n`;
const YEAR = `${BAKERY}\n`;
const NOTE = '2026-12-25 note Assets:Cash "theirs"';

let host: ReturnType<typeof fakeGitHost>;
let service: LedgerJournalService;
/** Runs once, right after the next load of the latest commit. */
let afterLoad: undefined | (() => void);

beforeEach(() => {
  host = fakeGitHost({ "main.bean": MAIN, "2026.bean": YEAR });
  afterLoad = undefined;
  (loadCachedFileMapForRepo as jest.Mock).mockImplementation(
    async (_client, _cache, _owner, _name, { ref }: { ref?: string } = {}) => {
      const sha = ref ?? host.head();
      const files = host.files(sha);
      if (!files) throw new NotFoundError("Commit", ref);
      if (!ref) {
        afterLoad?.();
        afterLoad = undefined;
      }
      return {
        files,
        ref: sha,
        entryPoint: "main.bean",
        repoPaths: Object.keys(files),
        sourceFiles: Object.keys(files),
        managedPrices: [],
        managedPricePaths: [],
      };
    },
  );
  service = new LedgerJournalService(
    { getPublicApiClient: async () => host.client } as never,
    {} as never,
    { exempt: true },
  );
});

type How = { base?: string; dryRun?: boolean };
const LEDGER = { ledgerId: "alice/books", userId: "u" };
const ref = (hash: string) => ({
  entryHash: hash,
  sha256sum: sliceSha256(TEXTS[hash.split(":")[0]!]!),
});
const count = (text: string, path?: string) =>
  host.text(path).split(text).length - 1;
const others = () =>
  host.write("main.bean", `${host.text()}\n${NOTE}${host.commits()}\n`);

/** Each write, run on one of two identical entries, and what it leaves. */
const WRITES = {
  "a delete": {
    entries: ["coffee", "coffee:1"],
    run: (hash: string, how: How) =>
      service.deleteSourceSlice({ ...LEDGER, ...ref(hash), ...how }),
    expectOnce: () => expect(count(COFFEE)).toBe(1),
  },
  "a budget delete": {
    entries: ["budget", "budget:1"],
    run: (hash: string, how: How) =>
      service.deleteSourceSlice({ ...LEDGER, ...ref(hash), ...how }),
    expectOnce: () => expect(count(BUDGET)).toBe(1),
  },
  "a delete of several, in two files": {
    entries: ["coffee", "coffee:1"],
    run: (hash: string, how: How) =>
      service.deleteMultiSourceSlices({
        ...LEDGER,
        entries: [ref(hash), ref("bakery")],
        ...how,
      }),
    expectOnce: () => {
      expect(count(COFFEE)).toBe(1);
      expect(count(BAKERY, "2026.bean")).toBe(0);
    },
  },
  "an edit": {
    entries: ["coffee", "coffee:1"],
    run: (hash: string, how: How) =>
      service.updateSourceSlice({
        ...LEDGER,
        ...ref(hash),
        newContent: EDITED,
        ...how,
      }),
    expectOnce: () => {
      expect(count(COFFEE)).toBe(1);
      expect(count(EDITED)).toBe(1);
    },
  },
};
const CASES = Object.entries(WRITES).flatMap(([name, write]) =>
  write.entries.map((hash) => [name, hash, write] as const),
);

describe.each(CASES)(
  "%s of %s, sent again on its base",
  (_name, hash, write) => {
    it("is found by a preview, which answers as the first call did", async () => {
      const base = host.head();
      const first = await write.run(hash, { base });
      expect(first.commit).toBe(host.head());
      expect(await write.run(hash, { base, dryRun: true })).toEqual(first);
      expect(host.commits()).toBe(1);
      write.expectOnce();
    });

    it("is found on a later version than its base, under and over other commits", async () => {
      const base = host.head();
      others();
      // Another commit lands between this write's load and its own commit too.
      afterLoad = others;
      const first = await write.run(hash, { base });
      const landed = host.head();
      others();
      host.write("main.bean", MAIN);
      expect(await write.run(hash, { base, dryRun: true })).toEqual(first);
      expect(first.commit).toBe(landed);
      expect(host.commits()).toBe(5);
    });

    it("is refused if it still runs, and leaves the other entry alone", async () => {
      const base = host.head();
      await write.run(hash, { base });
      others();
      const before = host.head();
      await expect(write.run(hash, { base })).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect(host.head()).toBe(before);
      write.expectOnce();
    });

    it("is a preview when it never landed, whatever else did", async () => {
      const base = host.head();
      others();
      const head = host.head();
      const preview = await write.run(hash, { base, dryRun: true });
      expect(preview).not.toHaveProperty("commit");
      expect(preview.message).toMatch(/^Would /);
      expect(host.head()).toBe(head);
      // So it is sent again, and lands on the latest commit.
      await write.run(hash, { base });
      write.expectOnce();
      expect(host.text()).toContain(NOTE);
    });

    it("reports the landing when the Git host's answer is lost under another commit", async () => {
      const base = host.head();
      let landed = "";
      host.losesAnswer = () => {
        landed = host.head();
        others();
        throw droppedConnection();
      };
      expect((await write.run(hash, { base })).commit).toBe(landed);
      expect(host.commits()).toBe(2);
      write.expectOnce();
    });
  },
);

describe("a write on a base", () => {
  it("takes the other entry without one: the hash names it by then", async () => {
    await WRITES["a delete"].run("coffee", {});
    await WRITES["a delete"].run("coffee", {});
    expect(count(COFFEE)).toBe(0);
  });

  it("does not take another entry's delete for its own", async () => {
    const base = host.head();
    await WRITES["a delete"].run("coffee:1", { base });
    const asked = await WRITES["a delete"]
      .run("coffee", {
        base,
        dryRun: true,
      })
      .catch((error: unknown) => error);
    // Which of the two it means can no longer be told on the latest commit.
    expect(asked).toBeInstanceOf(ConflictError);
  });

  it("is not made by a commit that made only part of its change", async () => {
    const base = host.head();
    const write = WRITES["a delete of several, in two files"];
    // Another client deletes the same coffee, and leaves the bakery.
    await WRITES["a delete"].run("coffee", { base });
    await expect(
      write.run("coffee", { base, dryRun: true }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(count(BAKERY, "2026.bean")).toBe(1);
  });

  it("is refused once an identical entry was added", async () => {
    const base = host.head();
    host.write("main.bean", `${COFFEE}\n\n${host.text()}`);
    await expect(
      WRITES["a delete"].run("coffee", { base }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(count(COFFEE)).toBe(3);
  });

  it("is refused on a commit the history no longer holds", async () => {
    await expect(
      WRITES["a delete"].run("coffee", { base: "0".repeat(40) }),
    ).rejects.toThrow("it has changed since it was loaded");
    expect(host.commits()).toBe(0);
  });
});

// w31-routine/787: with nothing between the copies, the deletes of either want
// the same bytes, and the one that lost the race took the other's commit for
// its own.
describe("two deletes of identical entries at once", () => {
  const remove = (hash: string) =>
    service.deleteSourceSlice({ ...LEDGER, ...ref(hash) });

  it.each([
    ["each of its own copy", "budget", "budget:1"],
    ["both of the first copy", "budget", "budget"],
  ])("%s: one is deleted, and only its call succeeds", async (_name, a, b) => {
    host.races = true;
    const answers = await Promise.allSettled([remove(a), remove(b)]);
    const [done, refused] = [
      answers.filter((answer) => answer.status === "fulfilled"),
      answers.filter((answer) => answer.status === "rejected"),
    ];
    expect(done.map(({ value }) => value.commit)).toEqual([host.head()]);
    expect(refused.map(({ reason }) => reason)).toEqual([
      expect.any(ConflictError),
    ]);
    expect(host.commits()).toBe(1);
    expect(count(BUDGET)).toBe(1);
  });

  it("runs again, its check included, when a push changed another file", async () => {
    host.races = true;
    host.overtakes = () => void host.write("2026.bean", `${YEAR}; pushed\n`);
    const loads = (loadCachedFileMapForRepo as jest.Mock).mock.calls.length;
    const { commit } = await remove("coffee");
    expect(commit).toBe(host.head());
    expect(count(COFFEE)).toBe(1);
    expect(host.text("2026.bean")).toContain("; pushed");
    expect(
      (loadCachedFileMapForRepo as jest.Mock).mock.calls.length - loads,
    ).toBe(2);
  });
});
