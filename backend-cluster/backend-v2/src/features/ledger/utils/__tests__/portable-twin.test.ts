import { ConflictError, NotFoundError } from "@/shared/errors";
import {
  assertNoPortableTwin,
  assertNoPrefixAmong,
  assertNoTwinsAmong,
  assertNotBlockedByDeleted,
  listingOf,
  portablePathKey,
} from "../portable-twin";

/**
 * w21/770: "Main" beside main.bean was created, and so were a decomposed
 * "café" beside the composed one and a name with a zero-width space; a clone on
 * macOS or Windows keeps one of each pair.
 */
const repository: Record<string, string[]> = {
  "": [
    "main.bean",
    "qa20261020-notes.bean",
    "qa20261020-caf\u00e9.bean",
    "sub",
  ],
  sub: ["sub/2024.bean"],
};
const list = async (dir: string | undefined) => {
  const entries = repository[dir ?? ""];
  if (entries === undefined) throw new NotFoundError(`Directory '${dir}'`);
  return entries.map((path) => ({ path }));
};
const refusal = (path: string) =>
  assertNoPortableTwin(path, list).then(
    () => null,
    (error: unknown) =>
      error instanceof ConflictError ? error.message : error,
  );

describe("assertNoPortableTwin", () => {
  it("refuses a name an existing file's differs from only by case, form or an invisible character", async () => {
    expect(await refusal("Main.bean")).toBe(
      "File conflict: Main.bean already exists as main.bean",
    );
    expect(await refusal("QA20261020-Notes.bean")).not.toBe(null);
    expect(await refusal("qa20261020-cafe\u0301.bean")).not.toBe(null);
    expect(await refusal("main\u200b.bean")).not.toBe(null);
  });

  it("refuses a folder that differs from one the repository has", async () => {
    expect(await refusal("Sub/notes.bean")).toBe(
      "File conflict: Sub/notes.bean already exists as sub",
    );
    expect(await refusal("sub/2024.BEAN")).not.toBe(null);
  });

  it("leaves a new name, a new folder and an exact one to the create itself", async () => {
    expect(await refusal("notes.bean")).toBe(null);
    expect(await refusal("archive/2023.bean")).toBe(null);
    expect(await refusal("sub/2025.bean")).toBe(null);
    expect(await refusal("main.bean")).toBe(null);
  });
});

describe("listingOf", () => {
  const files = ["main.bean", "txns/2026.bean", "txns/q1/jan.bean"];
  it("lists a walked tree's files and the folders that hold them", async () => {
    const list = listingOf(files);
    expect(await list(undefined)).toEqual([
      { path: "main.bean", type: "file" },
      { path: "txns", type: "dir" },
    ]);
    expect(await list("txns")).toEqual([
      { path: "txns/2026.bean", type: "file" },
      { path: "txns/q1", type: "dir" },
    ]);
    expect(await list("other")).toEqual([]);
  });
  // w23-routine/068: a rename lists the tree without the file it moves.
  it("finds a twin folder while a kept file is under it", async () => {
    await expect(
      assertNoPortableTwin("Txns/new.bean", listingOf(files)),
    ).rejects.toThrow(ConflictError);
    await expect(
      assertNoPortableTwin("Txns/2026.bean", listingOf(["main.bean"])),
    ).resolves.toBeUndefined();
  });
});

describe("assertNoTwinsAmong", () => {
  it("refuses a batch creating two names of one file", () => {
    expect(() => assertNoTwinsAmong(["notes.bean", "Notes.bean"])).toThrow(
      ConflictError,
    );
    expect(() => assertNoTwinsAmong(["a.bean", "b.bean"])).not.toThrow();
    expect(portablePathKey("Cafe\u0301\u200b.Bean")).toBe("caf\u00e9.bean");
  });

  // w31-routine/085: case-, Unicode-, or invisible-character-colliding parent folders
  // in one batch collapse on macOS and Windows just like colliding files do.
  it.each([
    [
      "Reports/q1.bean",
      "reports/q2.bean",
      "reports/q2.bean already exists as Reports",
    ],
    ["a/Sub/x.bean", "a/sub/y.bean", "a/sub/y.bean already exists as a/Sub"],
    [
      "Caf\u00e9/a.bean",
      "Cafe\u0301/b.bean",
      "Cafe\u0301/b.bean already exists as Caf\u00e9",
    ],
    [
      "dir\u200b/a.bean",
      "dir/b.bean",
      "dir/b.bean already exists as dir\u200b",
    ],
  ])(
    "refuses colliding parent folders %j and %j with ConflictError",
    (first, second, expectedMessage) => {
      let caught: unknown;
      try {
        assertNoTwinsAmong([first, second]);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ConflictError);
      expect(caught).toMatchObject({
        category: "CONFLICT",
        message: expect.stringContaining(expectedMessage),
        metadata: {
          hint: "macOS and Windows keep one of two names that differ only by letter case, accents or an invisible character.",
        },
      });
    },
  );

  it("allows multiple files inside the same folder spelling", () => {
    expect(() =>
      assertNoTwinsAmong([
        "Reports/q1.bean",
        "Reports/q2.bean",
        "a/Sub/x.bean",
        "a/Sub/y.bean",
      ]),
    ).not.toThrow();
  });
});

describe("file versus folder (w23-routine/204)", () => {
  const kept = ["main.bean", "txns/2026.bean"];
  const rejects = (path: string) => assertNoPortableTwin(path, listingOf(kept));

  it("refuses a path beneath an existing file", async () => {
    await expect(rejects("main.bean/x.bean")).rejects.toThrow(
      "main.bean is a file, not a folder",
    );
  });

  it("refuses a file at an existing folder's path", async () => {
    await expect(rejects("txns")).rejects.toThrow("existing folder");
  });

  it("allows a file beside the folder and a file in it", async () => {
    await expect(rejects("txns/2027.bean")).resolves.toBeUndefined();
    await expect(rejects("other.bean")).resolves.toBeUndefined();
  });
});

describe("assertNotBlockedByDeleted (w31-routine/459)", () => {
  const check = (path: string, deleted: string[]) => () =>
    assertNotBlockedByDeleted(path, deleted, "hint");

  it("refuses a path beneath a deleted file and a file at its folder", () => {
    expect(check("acc/x.bean", ["acc"])).toThrow(
      "acc/x.bean cannot be created: acc is a file, not a folder",
    );
    expect(check("d2", ["d2/sub/only.bean"])).toThrow(
      "d2 cannot be created: it is an existing folder",
    );
  });

  it("allows a name that only shares a prefix of letters, or another case", () => {
    expect(check("acc.d/x.bean", ["acc"])).not.toThrow();
    expect(check("ACC/x.bean", ["acc"])).not.toThrow();
    expect(check("d2.bean", ["d2/only.bean"])).not.toThrow();
  });
});

describe("assertNoPrefixAmong", () => {
  it.each([
    ["a.bean", "a.bean/child.bean"],
    ["a.bean/child.bean", "a.bean"],
    ["d/e", "d/e/f.bean"],
    ["Reports", "reports/q3.bean"],
  ])("refuses a batch holding %s and %s", (first, second) => {
    expect(() => assertNoPrefixAmong([first, second])).toThrow(ConflictError);
  });

  it("allows siblings and a name that only shares a prefix of letters", () => {
    expect(() =>
      assertNoPrefixAmong(["a.bean", "a.bean2", "a/b.bean", "a/c.bean"]),
    ).not.toThrow();
  });
});

/** A batch reads a folder once, not once per path. Counted, not timed. */
describe("a large batch", () => {
  const SIZE = 3_000;
  const named = (prefix: string) =>
    Array.from({ length: SIZE }, (_, i) => `${prefix}${i}.bean`);

  afterEach(() => jest.restoreAllMocks());

  it("works out each listed name's key once, and each new path's once", async () => {
    const root = [{ path: "txns", type: "dir" as const }];
    const folder = named("txns/old").map((path) => ({ path }));
    // Every portablePathKey call normalizes its path once.
    const keys = jest.spyOn(String.prototype, "normalize");
    for (const path of named("txns/new")) {
      await assertNoPortableTwin(path, async (dir) => (dir ? folder : root));
    }
    expect(keys.mock.calls.length).toBeLessThanOrEqual(2 * SIZE + root.length);
  });

  it("still finds a twin after other paths were checked against the folder", async () => {
    const folder = named("old").map((path) => ({ path }));
    const list = async () => folder;
    await assertNoPortableTwin("new.bean", list);
    await expect(assertNoPortableTwin("OLD7.bean", list)).rejects.toThrow(
      "OLD7.bean already exists as old7.bean",
    );
    await expect(
      assertNoPortableTwin("old7.bean", list),
    ).resolves.toBeUndefined();
  });

  it("lists a walked tree's folder without searching the tree for each file", async () => {
    let reads = 0;
    const files = new Proxy(named("txns/f"), {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    expect(await listingOf(files)("txns")).toHaveLength(SIZE);
    expect(reads).toBeLessThanOrEqual(2 * SIZE);
  });

  it("reads the deleted paths once for all the created ones", () => {
    let reads = 0;
    const deleted = {
      *[Symbol.iterator]() {
        for (const path of named("gone/f")) {
          reads += 1;
          yield path;
        }
      },
    };
    for (const path of named("new/f")) {
      assertNotBlockedByDeleted(path, deleted, "hint");
    }
    expect(() =>
      assertNotBlockedByDeleted("gone/f7.bean/x", deleted, "hint"),
    ).toThrow("gone/f7.bean is a file, not a folder");
    expect(() => assertNotBlockedByDeleted("gone", deleted, "hint")).toThrow(
      "existing folder",
    );
    expect(reads).toBe(SIZE);
  });
});
