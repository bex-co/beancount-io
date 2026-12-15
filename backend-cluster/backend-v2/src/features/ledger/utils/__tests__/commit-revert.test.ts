import {
  assertRestorable,
  commitSubject,
  defaultRevertMessage,
  modifiedTexts,
  planRevert,
  REVERT_MAX_RESTORED_BYTES,
  REVERT_TOO_LARGE_HINT,
  revertedFileRenames,
  revertedStatus,
  type GitBlob,
} from "../commit-revert";
import { ErrorCategory } from "@/shared/errors";

const blob = (sha: string, content = "Y29udGVudA=="): GitBlob => ({
  sha,
  size: Buffer.byteLength(content, "base64"),
  content,
});

/** A file of `size` bytes, read in full or (`content: null`) left unread. */
const sized = (sha: string, size: number, read = true): GitBlob => ({
  sha,
  size,
  content: read ? "Y29udGVudA==" : null,
});

describe("revertedStatus", () => {
  it("narrows a git host's file status to what a revert distinguishes", () => {
    expect(revertedStatus("added")).toBe("added");
    expect(revertedStatus("removed")).toBe("removed");
    expect(revertedStatus("deleted")).toBe("removed");
    expect(revertedStatus("modified")).toBe("modified");
    expect(revertedStatus(undefined)).toBe("modified");
  });
});

describe("planRevert", () => {
  it("deletes a file the commit added, checking it is untouched since", () => {
    expect(
      planRevert([{ path: "new.bean", status: "added" }], {
        "new.bean": {
          atCommit: blob("c1"),
          atParent: null,
          current: blob("c1"),
        },
      }),
    ).toEqual({
      operations: [{ operation: "delete", path: "new.bean", sha: "c1" }],
      conflicts: [],
      tooLarge: [],
    });
  });

  it("sets a modified file back to its parent's contents", () => {
    expect(
      planRevert([{ path: "main.bean", status: "modified" }], {
        "main.bean": {
          atCommit: blob("c2", "bmV3"),
          atParent: blob("p2", "b2xk"),
          current: blob("c2", "bmV3"),
        },
      }),
    ).toEqual({
      operations: [
        { operation: "update", path: "main.bean", content: "b2xk", sha: "c2" },
      ],
      conflicts: [],
      tooLarge: [],
    });
  });

  it("creates a removed file again from the parent", () => {
    expect(
      planRevert([{ path: "old.bean", status: "removed" }], {
        "old.bean": {
          atCommit: null,
          atParent: blob("p3", "b2xk"),
          current: null,
        },
      }),
    ).toEqual({
      operations: [{ operation: "create", path: "old.bean", content: "b2xk" }],
      conflicts: [],
      tooLarge: [],
    });
  });

  // A later commit that touched the file would be discarded by the revert.
  it.each([
    [
      "modified",
      { atCommit: blob("c"), atParent: blob("p"), current: blob("later") },
    ],
    ["added", { atCommit: blob("c"), atParent: null, current: blob("later") }],
  ] as const)("refuses a %s file a later commit changed", (status, blobs) => {
    const plan = planRevert([{ path: "f.bean", status }], { "f.bean": blobs });
    expect(plan.operations).toEqual([]);
    expect(plan.conflicts).toEqual(["f.bean has changed since the commit"]);
  });

  it("refuses a file that is gone, one that exists again, and one with no parent", () => {
    expect(
      planRevert([{ path: "a", status: "added" }], {
        a: { atCommit: blob("c"), atParent: null, current: null },
      }).conflicts,
    ).toEqual(["a was added by the commit and has since been removed"]);
    expect(
      planRevert([{ path: "b", status: "removed" }], {
        b: { atCommit: null, atParent: blob("p"), current: blob("again") },
      }).conflicts,
    ).toEqual(["b was removed by the commit and exists again"]);
    expect(
      planRevert([{ path: "c", status: "modified" }], {
        c: { atCommit: blob("c1"), atParent: null, current: blob("c1") },
      }).conflicts,
    ).toEqual([
      "c is not in the commit's parent, so there is nothing to restore",
    ]);
  });

  it("reports every file in the way, and plans nothing it would half do", () => {
    const plan = planRevert(
      [
        { path: "ok.bean", status: "added" },
        { path: "moved.bean", status: "modified" },
      ],
      {
        "ok.bean": { atCommit: blob("c"), atParent: null, current: blob("c") },
        "moved.bean": {
          atCommit: blob("c"),
          atParent: blob("p"),
          current: blob("x"),
        },
      },
    );
    expect(plan.conflicts).toEqual(["moved.bean has changed since the commit"]);
  });

  // w31-routine/464: a file the git host left out of its contents answer was
  // planned as an empty one.
  it("never plans a write of a file it did not read, and names it", () => {
    const huge = 11 * 1024 * 1024;
    const plan = planRevert(
      [
        { path: "big.csv", status: "modified" },
        { path: "gone.csv", status: "removed" },
        { path: "ok.bean", status: "modified" },
      ],
      {
        "big.csv": {
          atCommit: sized("c", huge, false),
          atParent: sized("p", huge, false),
          current: sized("c", huge, false),
        },
        "gone.csv": {
          atCommit: null,
          atParent: sized("p2", huge + 1, false),
          current: null,
        },
        "ok.bean": {
          atCommit: blob("c3", "bmV3"),
          atParent: blob("p3", "b2xk"),
          current: blob("c3", "bmV3"),
        },
      },
    );
    expect(plan.operations).toEqual([
      { operation: "update", path: "ok.bean", content: "b2xk", sha: "c3" },
    ]);
    // Largest first; the small file that fits is not named.
    expect(plan.tooLarge).toEqual([
      { path: "gone.csv", size: huge + 1 },
      { path: "big.csv", size: huge },
    ]);
  });

  it("deletes a file it did not read: a delete needs only its sha", () => {
    expect(
      planRevert([{ path: "big.csv", status: "added" }], {
        "big.csv": {
          atCommit: sized("c", 11 * 1024 * 1024, false),
          atParent: null,
          current: sized("c", 11 * 1024 * 1024, false),
        },
      }),
    ).toEqual({
      operations: [{ operation: "delete", path: "big.csv", sha: "c" }],
      conflicts: [],
      tooLarge: [],
    });
  });

  it("names the largest files that alone take the revert past what it writes", () => {
    const share = REVERT_MAX_RESTORED_BYTES / 2;
    const removed = (size: number) => ({
      atCommit: null,
      atParent: sized("p", size),
      current: null,
    });
    const restore = (sizes: Record<string, number>) =>
      planRevert(
        Object.keys(sizes).map((path) => ({ path, status: "removed" })),
        Object.fromEntries(
          Object.entries(sizes).map(([path, size]) => [path, removed(size)]),
        ),
      ).tooLarge;
    // Exactly the limit fits.
    expect(restore({ "a.csv": share, "b.csv": share })).toEqual([]);
    expect(
      restore({ "a.csv": share, "b.csv": share, "c.csv": 2, "d.csv": 1 }),
    ).toEqual([
      { path: "a.csv", size: share },
      { path: "b.csv", size: share },
      { path: "c.csv", size: 2 },
    ]);
  });
});

describe("assertRestorable", () => {
  it("refuses a plan past what a revert writes, naming each file and the limit", () => {
    expect.assertions(3);
    try {
      assertRestorable("0123456789abcdef", {
        operations: [],
        conflicts: [],
        tooLarge: [
          { path: "big.csv", size: 11534336 },
          { path: "b.csv", size: 7 },
        ],
      });
    } catch (error) {
      expect(error).toMatchObject({
        category: ErrorCategory.OPERATION_NOT_ALLOWED,
        metadata: { hint: REVERT_TOO_LARGE_HINT },
      });
      expect((error as Error).message).toContain(
        `0123456789ab would restore big.csv (11534336 bytes), b.csv (7 bytes), more than the ${REVERT_MAX_RESTORED_BYTES} bytes a revert writes in one commit; nothing was reverted`,
      );
    }
    expect(() =>
      assertRestorable("c1", { operations: [], conflicts: [], tooLarge: [] }),
    ).not.toThrow();
  });
});

describe("modifiedTexts", () => {
  const text = (value: string): GitBlob =>
    blob("s", Buffer.from(value).toString("base64"));

  it("reads each modified file as text at its parent and at the commit", () => {
    expect(
      modifiedTexts(
        [{ path: "main.bean", status: "modified" }],
        [{ atCommit: text("after\n"), atParent: text("before\n") }],
      ),
    ).toEqual([{ path: "main.bean", before: "before\n", after: "after\n" }]);
  });

  // w31-routine/464: an unread file was read as "" and compared as a rename.
  it.each([
    [
      "at the commit",
      { atCommit: sized("c", 11 << 20, false), atParent: text("a\n") },
    ],
    [
      "at the parent",
      { atCommit: text("a\n"), atParent: sized("p", 11 << 20, false) },
    ],
  ])(
    "reads nothing when a modified file was not read %s",
    (_label, revision) => {
      expect(
        modifiedTexts(
          [
            { path: "main.bean", status: "modified" },
            { path: "big.csv", status: "modified" },
          ],
          [{ atCommit: text("after\n"), atParent: text("before\n") }, revision],
        ),
      ).toEqual([]);
    },
  );
});

describe("revertedFileRenames", () => {
  it("maps an added file to the removed file with the exact same blob sha", () => {
    expect(
      revertedFileRenames(
        [
          { path: "err1.bean", status: "removed" },
          { path: "err2.bean", status: "added" },
          { path: "main.bean", status: "modified" },
        ],
        [
          { atCommit: null, atParent: blob("same-sha") },
          { atCommit: blob("same-sha"), atParent: null },
          { atCommit: blob("m-after"), atParent: blob("m-before") },
        ],
      ),
    ).toEqual(new Map([["err2.bean", "err1.bean"]]));
  });

  it("maps multiple unambiguous 1:1 renames and skips ambiguous duplicate shas", () => {
    expect(
      revertedFileRenames(
        [
          { path: "a1.bean", status: "removed" },
          { path: "a2.bean", status: "added" },
          { path: "b1.bean", status: "removed" },
          { path: "b2.bean", status: "added" },
          // Ambiguous 2:1 (two added with same sha as one removed)
          { path: "dup-old.bean", status: "removed" },
          { path: "dup-new1.bean", status: "added" },
          { path: "dup-new2.bean", status: "added" },
          // Ambiguous 1:2 (one added with same sha as two removed)
          { path: "rem1.bean", status: "removed" },
          { path: "rem2.bean", status: "removed" },
          { path: "add1.bean", status: "added" },
          // Different content sha (not a rename)
          { path: "diff-old.bean", status: "removed" },
          { path: "diff-new.bean", status: "added" },
        ],
        [
          { atCommit: null, atParent: blob("sha-a") },
          { atCommit: blob("sha-a"), atParent: null },
          { atCommit: null, atParent: blob("sha-b") },
          { atCommit: blob("sha-b"), atParent: null },
          { atCommit: null, atParent: blob("sha-dup") },
          { atCommit: blob("sha-dup"), atParent: null },
          { atCommit: blob("sha-dup"), atParent: null },
          { atCommit: null, atParent: blob("sha-rem") },
          { atCommit: null, atParent: blob("sha-rem") },
          { atCommit: blob("sha-rem"), atParent: null },
          { atCommit: null, atParent: blob("sha-old") },
          { atCommit: blob("sha-new"), atParent: null },
        ],
      ),
    ).toEqual(
      new Map([
        ["a2.bean", "a1.bean"],
        ["b2.bean", "b1.bean"],
      ]),
    );
  });

  it("returns an empty map for modified-only commits or missing blobs", () => {
    expect(
      revertedFileRenames(
        [
          { path: "main.bean", status: "modified" },
          { path: "added.bean", status: "added" },
          { path: "removed.bean", status: "removed" },
        ],
        [
          { atCommit: blob("c"), atParent: blob("p") },
          { atCommit: null, atParent: null },
          { atCommit: null, atParent: null },
        ],
      ).size,
    ).toBe(0);
  });
});

describe("the revert message", () => {
  it("quotes the first line in git's wording", () => {
    expect(commitSubject("Add rent\n\nbody")).toBe("Add rent");
    expect(defaultRevertMessage("abc123", "Add rent")).toBe(
      'Revert "Add rent"\n\nThis reverts commit abc123.',
    );
  });
});
