/**
 * A document an `option "documents"` folder supplies, opened by the hash the
 * journal lists, on the live engine (w5/m15). Since w21/738 such a file is a
 * `document` entry with no line in any ledger file, and Entry Context looked
 * for its text, found none and answered `NOT_FOUND`, telling an agent its
 * hash was stale; an edit or delete of it said the same. It opens with its
 * file instead, and a write is refused naming the file. A `document` line
 * written in the ledger opens on its text as before. Run by
 * `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, rejects } from "node:assert";
import { OperationNotAllowedError } from "@/shared/errors";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { fileMapRepoFactory } from "./single-file-repo";

const FILE = "docs/Expenses/Food/Coffee/2026-08-05.receipt.txt";
const WRITTEN =
  '2026-08-04 document Expenses:Food:Coffee "docs/manual receipt.txt"';

export async function verifyDiscoveredDocumentContext(): Promise<void> {
  // fava's tag_discovered_documents rewrites the discovered entry, which
  // must still read as one.
  for (const plugin of ["", 'plugin "fava.plugins.tag_discovered_documents"']) {
    const main = [
      'option "documents" "docs"',
      plugin,
      "2026-01-01 open Expenses:Food:Coffee",
      WRITTEN,
      "",
    ].join("\n");
    const journal = new LedgerJournalService(
      fileMapRepoFactory({
        "main.bean": main,
        "docs/manual receipt.txt": "manual\n",
        [FILE]: "receipt\n",
      }) as never,
      {} as never,
    );
    const label = plugin ? "tag_discovered_documents" : "no plugin";
    const params = {
      ledgerId: `synthetic/discovered-document-${plugin ? "tagged" : "plain"}`,
      userId: undefined,
    };
    const rows = (await journal.getJournal(params)).data as {
      entry_hash: string;
      directive_type: string;
      filename?: string;
    }[];
    const hashOf = (filename: string) =>
      rows.find(
        (row) => row.directive_type === "Document" && row.filename === filename,
      )?.entry_hash as string;

    const discovered = await journal.getContext({
      ...params,
      entryHash: hashOf(FILE),
    });
    deepStrictEqual(
      {
        date: discovered.entry.date,
        account: discovered.entry.account,
        document_file: discovered.document_file,
        slice: discovered.slice,
        sha256sum: discovered.sha256sum,
        generated_from: discovered.generated_from,
      },
      {
        date: "2026-08-05",
        account: "Expenses:Food:Coffee",
        document_file: FILE,
        slice: "",
        sha256sum: "",
        generated_from: null,
      },
      `a discovered document's Entry Context opens with its file (${label})`,
    );

    const written = await journal.getContext({
      ...params,
      entryHash: hashOf("docs/manual receipt.txt"),
    });
    deepStrictEqual(
      {
        document_file: written.document_file,
        slice: written.slice,
        lineno: (written.entry.meta as { lineno?: number }).lineno,
      },
      { document_file: null, slice: WRITTEN, lineno: 4 },
      `a written document line opens on its text (${label})`,
    );

    const refused = {
      name: OperationNotAllowedError.name,
      message: new RegExp(
        `^Operation 'edit discovered document' not allowed: ${FILE} is a document`,
      ),
    };
    const write = {
      ...params,
      userId: "user-1",
      entryHash: hashOf(FILE),
      sha256sum: written.sha256sum,
    };
    await rejects(
      journal.updateSourceSlice({ ...write, newContent: WRITTEN }),
      refused,
      `an edit of a discovered document is refused by name (${label})`,
    );
    await rejects(
      journal.deleteSourceSlice(write),
      refused,
      `a delete of a discovered document is refused by name (${label})`,
    );
  }
  console.log(
    "✓ a discovered document opens with its file, and its edit and delete are refused by name (w5/m15)",
  );
}
