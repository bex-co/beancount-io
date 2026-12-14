import { describe, expect, it } from "vitest";
import { filesWorkspaceLedger } from "../files-workspace-path";

/**
 * The Files workspace is the pages the router renders under
 * `/ledger/$owner/$name/files/...`, in any case the router matches.
 */
describe("filesWorkspaceLedger", () => {
  it.each([
    "/ledger/alice/books/files/blob/main/notes.bean",
    "/ledger/alice/books/files/tree/main/",
    "/ledger/alice/books/files/content/",
    "/ledger/alice/books/files/new/folder",
    "/ledger/alice/books/files/upload/draft.bean",
  ])("reads the ledger on %s", (pathname) => {
    expect(filesWorkspaceLedger(pathname)).toBe("/ledger/alice/books");
  });

  // The router matches routes case-insensitively, so an uppercase spelling
  // is in the same Files workspace (as in #345 for billing and sign-in).
  // The literal `/ledger` prefix normalizes while owner and ledger names keep
  // the case they were addressed with.
  it.each([
    ["/LEDGER/alice/books/FILES/BLOB/main/notes.bean", "/ledger/alice/books"],
    ["/Ledger/Alice/Books/Files/Tree/main/", "/ledger/Alice/Books"],
    ["/ledger/alice/books/files/Content/", "/ledger/alice/books"],
    ["/LEDGER/alice/books/files/UPLOAD/draft.bean", "/ledger/alice/books"],
  ])("reads %s as %s, in any case", (pathname, expected) => {
    expect(filesWorkspaceLedger(pathname)).toBe(expected);
  });

  it.each([
    "/ledger/alice/books/journal",
    "/LEDGER/alice/books/JOURNAL",
    "/ledger/alice/books",
  ])("reads no ledger on %s", (pathname) => {
    expect(filesWorkspaceLedger(pathname)).toBeNull();
  });
});
