import { describe, expect, it } from "vitest";
import { matchesFileWrite } from "../file-write";

const revision = (size: number, content: string | null) => ({
  __typename: "LedgerFileContent" as const,
  name: "a.bean",
  path: "a.bean",
  sha: "a".repeat(40),
  type: "file",
  encoding: "base64",
  size,
  content,
  lastCommitSha: null,
  lastAuthorDate: null,
  lastCommitterDate: null,
});

describe("matchesFileWrite", () => {
  it.each([
    ["the same bytes", revision(1, "YQ=="), "YQ==", true],
    ["other bytes", revision(1, "Yg=="), "YQ==", false],
    // The API answers null for the content of an empty file.
    ["an empty file for no text", revision(0, null), "", true],
    ["an empty file for some text", revision(0, null), "YQ==", false],
    ["a file whose content was left out", revision(9, null), "", false],
    ["no file", null, "", false],
  ])("compares %s", (_, file, sent, same) => {
    expect(matchesFileWrite(file, sent)).toBe(same);
  });
});
