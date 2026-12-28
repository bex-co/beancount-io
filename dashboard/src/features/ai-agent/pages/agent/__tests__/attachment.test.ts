import { describe, expect, it, beforeEach } from "vitest";
import {
  createStagedEntries as stage,
  isStagedFileReady,
  MAX_ATTACHMENT_BYTES,
  markStagedUploadFailed,
  markStagedUploadSucceeded,
  removeStagedFile,
  resetStagedFileIdCounterForTests,
  type StagedFile,
} from "../attachment";

function fakeFile(name: string): File {
  return new File(["col\n1"], name, { type: "text/csv" });
}

/** A file whose reported size is `size`, without allocating its bytes. */
function sizedFile(name: string, size: number, type = "text/csv"): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

const TOO_LARGE = "Attachments can be up to 20 MB.";
const UNREADABLE = "This file type can't be read.";
const createStagedEntries = (files: File[]) =>
  stage(files, { unreadable: UNREADABLE, tooLarge: TOO_LARGE });

describe("staged attachment identity", () => {
  beforeEach(() => {
    resetStagedFileIdCounterForTests();
  });

  it("assigns distinct ids including duplicate filenames", () => {
    const [a, b] = createStagedEntries([
      fakeFile("dup.csv"),
      fakeFile("dup.csv"),
    ]);
    expect(a.id).not.toBe(b.id);
    expect(a.file.name).toBe("dup.csv");
    expect(b.file.name).toBe("dup.csv");
  });

  it("ignores completion for a removed earlier file without touching the later one", () => {
    let staged = createStagedEntries([
      fakeFile("first.csv"),
      fakeFile("second.csv"),
    ]);
    const [first, second] = staged;

    staged = removeStagedFile(staged, first.id);
    expect(staged).toHaveLength(1);
    expect(staged[0]?.id).toBe(second.id);
    expect(staged[0]?.uploading).toBe(true);

    // Late failure for the removed first must not mutate second.
    staged = markStagedUploadFailed(staged, first.id, "Connection problem");
    expect(staged).toHaveLength(1);
    expect(staged[0]?.id).toBe(second.id);
    expect(staged[0]?.uploading).toBe(true);
    expect(staged[0]?.error).toBeUndefined();

    staged = markStagedUploadFailed(staged, second.id, "Connection problem");
    expect(staged[0]?.uploading).toBe(false);
    expect(staged[0]?.error).toBe("Connection problem");
  });

  it("keeps each surviving file's own objectKey across out-of-order completion", () => {
    let staged = createStagedEntries([
      fakeFile("first.csv"),
      fakeFile("second.csv"),
      fakeFile("third.csv"),
    ]);
    const [first, second, third] = staged;

    staged = removeStagedFile(staged, second.id);

    staged = markStagedUploadSucceeded(staged, third.id, "key-third");
    staged = markStagedUploadSucceeded(staged, first.id, "key-first");
    // Removed middle file's success must not rewrite another entry.
    staged = markStagedUploadSucceeded(staged, second.id, "key-second-gone");

    expect(staged.map((sf: StagedFile) => [sf.id, sf.objectKey])).toEqual([
      [first.id, "key-first"],
      [third.id, "key-third"],
    ]);
    expect(staged.every((sf) => !sf.uploading)).toBe(true);
  });

  it("supports later batches after removals without index aliasing", () => {
    let staged = createStagedEntries([fakeFile("a.csv"), fakeFile("b.csv")]);
    const [a, b] = staged;
    staged = removeStagedFile(staged, a.id);

    const [c] = createStagedEntries([fakeFile("c.csv")]);
    staged = [...staged, c];

    staged = markStagedUploadSucceeded(staged, b.id, "key-b");
    staged = markStagedUploadSucceeded(staged, c.id, "key-c");

    expect(staged.map((sf) => sf.objectKey)).toEqual(["key-b", "key-c"]);
  });
});

describe("attachment size limit", () => {
  beforeEach(() => {
    resetStagedFileIdCounterForTests();
  });

  it("matches the 20 MiB the API reads", () => {
    expect(MAX_ATTACHMENT_BYTES).toBe(20 * 1024 * 1024);
  });

  it("stages a file over the limit already refused, with the reason and no upload", () => {
    const [over, atLimit] = createStagedEntries([
      sizedFile("scan.png", MAX_ATTACHMENT_BYTES + 1, "image/png"),
      sizedFile("statement.csv", MAX_ATTACHMENT_BYTES),
    ]);

    expect(over).toMatchObject({
      uploading: false,
      error: TOO_LARGE,
      refused: true,
    });
    // Never shown, so never given an object URL to leak.
    expect(over.previewObjectUrl).toBeUndefined();
    expect(isStagedFileReady(over)).toBe(false);

    expect(atLimit.uploading).toBe(true);
    expect(atLimit.error).toBeUndefined();
    expect(atLimit.refused).toBeUndefined();
  });
});

const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("attachment types", () => {
  it.each([
    ["photo.heic", "image/heic"],
    ["photo.HEIC", ""],
    ["scan.tiff", "image/tiff"],
    ["logo.svg", "image/svg+xml"],
    ["scan.bmp", "image/bmp"],
    ["may.xlsx", XLSX],
    ["may.xls", "application/vnd.ms-excel"],
    ["may.xlsx", ""],
    ["statement", ""],
  ])("stages %s (%s) already refused, with the reason", (name, type) => {
    const [entry] = createStagedEntries([new File(["x"], name, { type })]);

    expect(entry).toMatchObject({
      uploading: false,
      error: UNREADABLE,
      refused: true,
    });
    expect(entry.previewObjectUrl).toBeUndefined();
  });

  it.each([
    ["receipt.jpg", "image/jpeg"],
    ["receipt.jpg", "image/jpg"],
    ["receipt.JPG", ""],
    ["receipt.png", "image/png"],
    ["receipt.gif", "image/gif"],
    ["receipt.webp", "image/webp"],
    ["may.pdf", "application/pdf"],
    ["may.csv", "text/csv"],
    // Windows gives a CSV Excel's type, and browsers give an OFX none.
    ["may.csv", "application/vnd.ms-excel"],
    ["may.ofx", ""],
    ["MAY.QFX", ""],
    ["may.qfx", "application/vnd.intu.qfx"],
    ["may.qif", ""],
    ["notes.md", "text/markdown"],
  ])("uploads %s (%s)", (name, type) => {
    const [entry] = createStagedEntries([new File(["x"], name, { type })]);

    expect(entry).toMatchObject({ uploading: true });
    expect(entry.refused).toBeUndefined();
  });

  it("names the type of a file that is also too large", () => {
    const [entry] = createStagedEntries([
      sizedFile("scan.tiff", MAX_ATTACHMENT_BYTES + 1, "image/tiff"),
    ]);
    expect(entry.error).toBe(UNREADABLE);
  });
});
