import { unsafeFilePathIssue } from "../../shared/lib/file-path-issue";
import { createFileNameIssue } from "../validate-create-file-name";

describe("unsafeFilePathIssue", () => {
  it("accepts ordinary and nested filenames", () => {
    expect(unsafeFilePathIssue("notes.bean")).toBeNull();
    expect(unsafeFilePathIssue("a/b/c.bean")).toBeNull();
  });

  it.each([
    ".git",
    ".git/config",
    "folder/.git/hooks/pre-commit",
    "folder/.GiT/config",
  ])("rejects reserved repository metadata segment in %s", (path) => {
    expect(unsafeFilePathIssue(path)).toBe("git");
  });

  it("preserves ordinary dotfiles and legitimate spaces in path segments", () => {
    for (const path of [
      ".gitignore",
      ".gitmodules",
      ".github/workflows/check.yml",
      "bank exports/monthly report.bean",
      "帳簿/給与 明細.bean",
    ]) {
      expect(unsafeFilePathIssue(path)).toBeNull();
    }
  });

  it("rejects empty, traversal, and backslash paths", () => {
    expect(unsafeFilePathIssue("")).toBe("unsafe");
    expect(unsafeFilePathIssue("../evil.bean")).toBe("unsafe");
    expect(unsafeFilePathIssue("/etc/passwd")).toBe("emptySegment");
    expect(unsafeFilePathIssue("a\\b.bean")).toBe("backslash");
    expect(unsafeFilePathIssue("a/./b.bean")).toBe("unsafe");
    expect(unsafeFilePathIssue("a/../b.bean")).toBe("unsafe");
  });
});

describe("createFileNameIssue", () => {
  it.each(["a//b.bean", "dir/", "/notes.bean"])(
    "identifies the empty folder segment in %s separately from traversal",
    (filename) => {
      expect(createFileNameIssue(filename, [])).toBe("emptySegment");
    },
  );

  it.each(["./notes.bean", "a/./b.bean", "a/../b.bean"])(
    "keeps the unsafe-path issue for dot segment in %s",
    (filename) => {
      expect(createFileNameIssue(filename, [])).toBe("unsafe");
    },
  );

  it("identifies complete .git segments after trimming without blocking similarly named files", () => {
    for (const filename of [
      " .git/config ",
      "nested/.GiT/hooks/config",
      ".git",
    ]) {
      expect(createFileNameIssue(filename, [])).toBe("git");
    }
    for (const filename of [
      " .gitignore ",
      ".gitmodules",
      ".github/workflows/check.yml",
      "folder/git.bean",
    ]) {
      expect(createFileNameIssue(filename, [])).toBeNull();
    }
  });

  it.each([".git", "nested/.git", ".git/hooks", "nested/.GIT/hooks"])(
    "checks the full joined target when the current directory is %s",
    (dirPath) => {
      expect(createFileNameIssue("safe.bean", [], dirPath)).toBe("git");
    },
  );

  it("checks non-reserved invalid segments in the current directory too", () => {
    expect(createFileNameIssue("notes.bean", [], "reports/")).toBe(
      "emptySegment",
    );
    expect(createFileNameIssue("notes.bean", [], "reports/../private")).toBe(
      "unsafe",
    );
    expect(createFileNameIssue("notes.bean", [], "reports\\nested")).toBe(
      "backslash",
    );
    expect(createFileNameIssue("notes.bean", [], "reports\0nested")).toBe(
      "unsafe",
    );
  });

  it("checks collisions against the trimmed name while preserving internal spaces and nested targets", () => {
    expect(createFileNameIssue(" \tmain.bean\r\n", ["main.bean"])).toBe(
      "exists",
    );
    expect(
      createFileNameIssue(
        " monthly report.bean ",
        ["monthly report.bean"],
        "bank exports",
      ),
    ).toBe("exists");
    expect(
      createFileNameIssue(
        " new report.bean ",
        ["main.bean"],
        "bank exports/2026",
      ),
    ).toBeNull();
    expect(createFileNameIssue(" nested/main.bean ", ["main.bean"])).toBeNull();
    expect(createFileNameIssue("   ", ["main.bean"], "bank exports")).toBe(
      "empty",
    );
  });

  it("waits on an unknown listing only where a clash is possible (w4/1036)", () => {
    expect(createFileNameIssue("main.bean", null)).toBe("unchecked");
    expect(createFileNameIssue("reports/main.bean", null)).toBeNull();
    expect(createFileNameIssue("../evil.bean", null)).toBe("unsafe");
    expect(createFileNameIssue("   ", null)).toBe("empty");
  });

  it("reports empty, unsafe, and colliding names", () => {
    expect(createFileNameIssue("   ", ["main.bean"])).toBe("empty");
    expect(createFileNameIssue("../evil.bean", ["main.bean"])).toBe("unsafe");
    expect(createFileNameIssue("main.bean", ["main.bean"])).toBe("exists");
    expect(createFileNameIssue("notes.bean", ["main.bean"])).toBe(null);
    expect(createFileNameIssue("a/b/c.bean", ["main.bean"])).toBe(null);
  });
});

describe("createFileNameIssue portable twins (w2/113)", () => {
  it.each(["Main.bean", "MAIN.BEAN", "ma\u200bin.bean", " Main.bean "])(
    "reports %j beside main.bean as a twin, not a new name",
    (name) => {
      expect(createFileNameIssue(name, ["main.bean"])).toBe("twin");
    },
  );

  it("still reports the exact name as existing", () => {
    expect(createFileNameIssue("main.bean", ["main.bean"])).toBe("exists");
  });
});

describe("createFileNameIssue portable names (w2/127)", () => {
  it.each(["a?b.txt", "con.txt", "trail.", "Q1: taxes.bean"])(
    "reports %j as a name the server cannot store",
    (name) => {
      expect(createFileNameIssue(name, [])).toBe("portable");
    },
  );

  it.each(["contacts.bean", "console.bean", "a#b.txt", "a b.txt"])(
    "accepts %j",
    (name) => {
      expect(createFileNameIssue(name, [])).toBeNull();
    },
  );
});
