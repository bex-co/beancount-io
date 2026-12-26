import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every ledger write refreshes with `useLedgerWriteRefresh`. Without it the
 * pages read earlier keep the ledger from before the write, and Out of date
 * flags the reader's own commit within 30 seconds (w3-routine/650, w5/1230).
 */
const LEDGER_WRITES = [
  // Merging a pull request commits to main; rejecting one does not.
  "ApprovePullRequestDocument",
  "BulkEntriesDocument",
  "CreateLedgerFileDocument",
  "DeleteLedgerEntrySourceSliceDocument",
  "DeleteLedgerFileDocument",
  "DeleteMultipleLedgerEntrySourceSlicesDocument",
  "InsertReceiptTransactionDocument",
  "RenameLedgerFileDocument",
  "SubmitPlaidTransactionsToLedgerDocument",
  "UpdateLedgerEntrySourceSliceDocument",
  "UpdateLedgerFileDocument",
];

/** Writers whose success the component that opens them refreshes. */
const REFRESHED_BY_OPENER: Record<string, string> = {
  "features/journal/components/new-directive-dialog/balance-form.tsx":
    "features/journal/components/new-directive-dialog/index.tsx",
  "features/journal/components/new-directive-dialog/note-form.tsx":
    "features/journal/components/new-directive-dialog/index.tsx",
  "features/journal/components/new-directive-dialog/open-account-form.tsx":
    "features/journal/components/new-directive-dialog/index.tsx",
  "features/journal/components/new-directive-dialog/transaction-form.tsx":
    "features/journal/components/new-directive-dialog/index.tsx",
  "features/ledger-data/accounts/close-account-dialog.tsx":
    "features/ledger-data/accounts/index.tsx",
  "features/ledger-data/accounts/delete-account-dialog.tsx":
    "features/ledger-data/accounts/index.tsx",
  "features/ledger-data/accounts/open-account-dialog.tsx":
    "features/ledger-data/accounts/index.tsx",
  "features/ledger-editor/create-file/include-new-file.ts":
    "features/ledger-editor/create-file/index.tsx",
  "features/ledger-editor/create-file/recover-created-file.ts":
    "features/ledger-editor/create-file/index.tsx",
};

const SRC = join(__dirname, "../../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const refreshes = (path: string) =>
  readFileSync(join(SRC, path), "utf8").includes("useLedgerWriteRefresh()");

describe("ledger writes", () => {
  const writers = sourceFiles(SRC)
    .filter((path) => !path.endsWith("graphql/definitions.ts"))
    .filter((path) => {
      const source = readFileSync(path, "utf8");
      return LEDGER_WRITES.some((document) => source.includes(document));
    })
    .map((path) => relative(SRC, path));

  it("refresh the ledger's pages where they are sent", () => {
    const unrefreshed = writers
      .filter((path) => !refreshes(path))
      .filter((path) => !(path in REFRESHED_BY_OPENER))
      .sort();

    expect(unrefreshed).toEqual([]);
  });

  it("or where the form that sends them is opened", () => {
    for (const [writer, opener] of Object.entries(REFRESHED_BY_OPENER)) {
      expect(writers, writer).toContain(writer);
      expect(refreshes(opener), opener).toBe(true);
    }
  });
});
