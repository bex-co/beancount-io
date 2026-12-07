import type { BeancountError } from "@rustledger/wasm";
import { reconcileDocumentErrors } from "../document-validation";

function fileNotFound(
  path: string,
  over: Partial<BeancountError> = {},
): BeancountError {
  return {
    message: `Document file not found: ${path}`,
    code: "E8001",
    phase: "validate",
    hint: null,
    file: "main.bean",
    line: null,
    column: null,
    end_line: null,
    end_column: null,
    severity: "error",
    ...over,
  };
}

function rootError(root: string): BeancountError {
  return {
    message: `[E7006] Document root '${root}' does not exist`,
    code: null,
    phase: null,
    hint: null,
    file: null,
    line: null,
    column: null,
    end_line: null,
    end_column: null,
    severity: "error",
  };
}

describe("reconcileDocumentErrors", () => {
  describe("E8001 (explicit `document` directive)", () => {
    it("without repoPaths, drops the always-failing engine error", () => {
      expect(
        reconcileDocumentErrors([fileNotFound("receipts/x.pdf")], undefined),
      ).toEqual([]);
    });

    it("drops the error when the referenced file exists in the repo inventory", () => {
      const out = reconcileDocumentErrors(
        [fileNotFound("documents/receipt.pdf")],
        ["main.bean", "documents/receipt.pdf"],
      );
      expect(out).toEqual([]);
    });

    it("keeps the ORIGINAL error (source location preserved) when the file is genuinely missing", () => {
      const original = fileNotFound("typo.pdf", {
        file: "sub/included.bean",
        line: 42,
        column: 3,
      });
      const out = reconcileDocumentErrors(
        [original],
        ["main.bean", "documents/receipt.pdf"],
      );
      // The engine's own error is retained — not rebuilt — so `file`/`line` survive.
      expect(out).toEqual([original]);
      expect(out[0].file).toBe("sub/included.bean");
      expect(out[0].line).toBe(42);
    });
  });

  describe("relative document paths (resolved vs the declaring file, issue #6)", () => {
    it("resolves a relative path against the declaring file's directory", () => {
      // `document "receipts/x.pdf"` in sub/ledger.bean -> sub/receipts/x.pdf.
      const out = reconcileDocumentErrors(
        [fileNotFound("receipts/x.pdf", { file: "sub/ledger.bean" })],
        ["main.bean", "sub/receipts/x.pdf"],
      );
      expect(out).toEqual([]); // exists at the resolved path -> false positive dropped
    });

    it("does NOT match a same-named file at the repo root", () => {
      // The declaring file is in sub/, so a repo-root receipts/x.pdf is NOT it.
      const out = reconcileDocumentErrors(
        [fileNotFound("receipts/x.pdf", { file: "sub/ledger.bean" })],
        ["main.bean", "receipts/x.pdf"], // repo root — not sub/receipts/x.pdf
      );
      expect(out).toHaveLength(1); // genuinely missing at sub/receipts/x.pdf -> kept
    });

    it("treats an absolute path as repo-root-relative", () => {
      const out = reconcileDocumentErrors(
        [fileNotFound("/receipts/x.pdf", { file: "sub/ledger.bean" })],
        ["receipts/x.pdf"],
      );
      expect(out).toEqual([]); // /receipts/x.pdf -> receipts/x.pdf at root -> dropped
    });
  });

  describe("POSIX path normalization", () => {
    it("resolves `..` segments (documents/../receipts/x.pdf -> receipts/x.pdf)", () => {
      const out = reconcileDocumentErrors(
        [fileNotFound("documents/../receipts/x.pdf")],
        ["receipts/x.pdf"],
      );
      expect(out).toEqual([]); // normalizes to an existing file -> dropped
    });

    it("resolves `.` and collapses duplicate slashes", () => {
      const out = reconcileDocumentErrors(
        [fileNotFound("./a//b/./c.pdf")],
        ["a/b/c.pdf"],
      );
      expect(out).toEqual([]);
    });

    it("normalizes the repo-inventory side too", () => {
      const out = reconcileDocumentErrors(
        [fileNotFound("a/b.pdf")],
        ["./a//b.pdf"],
      );
      expect(out).toEqual([]);
    });

    it("still flags a genuinely-different path after normalization", () => {
      const out = reconcileDocumentErrors(
        [fileNotFound("documents/../typo.pdf")],
        ["receipts/x.pdf"],
      );
      expect(out).toHaveLength(1); // typo.pdf is not in the repo -> kept
    });
  });

  // w31-routine/393: stock checks the path with `os.path.exists`. A quoted filename
  // may hold a line break, which this read as no path at all and dropped,
  // and a folder exists as well as a file, which this called missing.
  describe("a path as stock's os.path.exists finds it", () => {
    const repo = ["main.bean", "sub/ledger.bean", "receipts/2026/x.pdf"];
    const kept = (path: string, file = "main.bean", paths = repo) =>
      reconcileDocumentErrors([fileNotFound(path, { file })], paths).length;

    it.each(["qa-x\ny.pdf", "qa-x\r\ny.pdf"])(
      "keeps a missing filename that holds a line break (%j)",
      (path) => {
        const original = fileNotFound(path, { line: 2 });
        expect(reconcileDocumentErrors([original], repo)).toEqual([original]);
      },
    );

    it("drops one when the repository holds that name", () => {
      expect(kept("qa-x\ny.pdf", "main.bean", [...repo, "qa-x\ny.pdf"])).toBe(
        0,
      );
    });

    it.each([
      ["a folder", "receipts", "main.bean"],
      ["a nested folder", "receipts/2026", "main.bean"],
      ["a folder with a trailing slash", "receipts/2026/", "main.bean"],
      ["the root", ".", "main.bean"],
      ["the root with a slash", "./", "main.bean"],
      ["an empty name, the declaring folder", "", "main.bean"],
      ["the folder above the root", "..", "main.bean"],
      ["the root from an included file", "..", "sub/ledger.bean"],
      ["the included file's own folder", ".", "sub/ledger.bean"],
      ["an absolute root", "/", "sub/ledger.bean"],
    ])("drops %s (%j in %s)", (_name, path, file) => {
      expect(kept(path, file)).toBe(0);
    });

    it.each([
      ["a name a folder only starts with", "receipt", "main.bean"],
      ["a folder beside another file", "receipts", "sub/ledger.bean"],
      ["a file above the root", "../x.pdf", "main.bean"],
    ])("keeps %s (%j in %s)", (_name, path, file) => {
      expect(kept(path, file)).toBe(1);
    });

    it("finds a folder only while some file is under it", () => {
      expect(kept("receipts", "main.bean", ["main.bean"])).toBe(1);
      expect(kept(".", "main.bean", ["main.bean"])).toBe(0);
    });
  });

  // w31-routine/021: discovery reports a missing root itself, resolved against the
  // entry point; keeping the engine's check too would report it twice.
  describe('E7006 (`option "documents"` root)', () => {
    it.each([
      ["without repoPaths", undefined],
      ["when the root exists", ["main.bean", "documents/Assets/x.pdf"]],
      ["when the root does not exist", ["main.bean", "other/x.pdf"]],
    ])("drops the engine's error %s", (_name, repoPaths) => {
      expect(
        reconcileDocumentErrors([rootError("documents")], repoPaths),
      ).toEqual([]);
    });
  });

  it("leaves unrelated errors untouched", () => {
    const balance = fileNotFound("x.pdf", {
      code: "E3001",
      message: "does not balance",
    });
    // Not a document error (code E3001, no document message tag) -> always kept.
    expect(reconcileDocumentErrors([balance], ["main.bean"])).toEqual([
      balance,
    ]);
  });

  // w1/208: the engine spends E8001 on "Plugin not found" too, and this
  // dropped it as a missing document whatever the inventory said.
  it.each([undefined, ["main.bean"]])(
    "keeps a plugin E8001 with repoPaths %j",
    (repoPaths) => {
      const plugin = fileNotFound("x", {
        message: 'Plugin not found: "noduplicate"',
        phase: "plugin",
        file: null,
      });
      expect(reconcileDocumentErrors([plugin], repoPaths)).toEqual([plugin]);
    },
  );
});
