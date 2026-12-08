import { describe, it, expect } from "vitest";
import { getParentPath } from "../utils";

describe("Ledger Files Utilities", () => {
  describe("getParentPath", () => {
    it("should get parent path from simple path", () => {
      expect(getParentPath("folder/file.txt")).toBe("folder");
    });

    it("should get parent path from nested path", () => {
      expect(getParentPath("a/b/c/file.txt")).toBe("a/b/c");
    });

    it("should handle root level file", () => {
      expect(getParentPath("file.txt")).toBe("");
    });

    it("should handle path with trailing slash", () => {
      // When path has trailing slash, the last element is empty string
      // So we get the parent of the folder before the trailing slash
      expect(getParentPath("folder/subfolder/")).toBe("folder/subfolder");
    });

    it("should handle deep nesting", () => {
      expect(getParentPath("a/b/c/d/e/f/file.txt")).toBe("a/b/c/d/e/f");
    });

    it("should handle path with single folder and trailing slash", () => {
      expect(getParentPath("folder/")).toBe("folder");
    });

    it("should handle empty string", () => {
      expect(getParentPath("")).toBe("");
    });

    it("should handle path with special characters", () => {
      expect(getParentPath("my-folder/my_file.txt")).toBe("my-folder");
      expect(getParentPath("folder (1)/file [2].txt")).toBe("folder (1)");
    });

    it("should handle multiple dots in filename", () => {
      expect(getParentPath("folder/file.backup.txt")).toBe("folder");
    });

    it("should handle path with spaces", () => {
      expect(getParentPath("my folder/my file.txt")).toBe("my folder");
    });

    it("should preserve parent path structure", () => {
      expect(getParentPath("folder1/folder2/folder3/file.txt")).toBe(
        "folder1/folder2/folder3",
      );
    });

    it("should handle only slashes", () => {
      expect(getParentPath("/")).toBe("");
    });
  });
});
