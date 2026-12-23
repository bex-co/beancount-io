/**
 * Live WASM + worker-pool verification for `option "documents"` discovery and
 * `fava.plugins.link_documents` / `tag_discovered_documents` in BQL
 * (w31-routine/492).
 *
 * `LedgerShellService.runQuery` passed `repoPaths` to `parseLedgerFiles` for
 * `snapshot()`, but dropped it when calling `queryLedgerFilesResult`, so
 * discovered documents and their `dok-…` links appeared in `getDocuments` and
 * `getJournal` while vanishing from `#documents`, `#entries`, `postings.links`,
 * and `PRINT`.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, strictEqual } from "node:assert";
import { queryLedgerFilesResult } from "@/foundation/rustledger";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { fileMapRepoFactory } from "./single-file-repo";

const STATEMENT = "docs/Assets/Bank/Checking/2026-01-03.statement.txt";
const SECOND_STATEMENT = "docs/Assets/Bank/Checking/2026-01-04.notice.txt";

const BODY = [
  "2026-01-01 open Assets:Bank:Checking USD",
  "2026-01-01 open Income:Salary USD",
  '2026-01-02 * "Pay"',
  '  document: "2026-01-03.statement.txt"',
  "  Assets:Bank:Checking 1.00 USD",
  "  Income:Salary -1.00 USD",
  "",
].join("\n");

const LINKED_SOURCE = [
  'option "documents" "docs"',
  'plugin "fava.plugins.link_documents"',
  BODY,
].join("\n");

const PLAIN_SOURCE = ['option "documents" "docs"', BODY].join("\n");

const TAGGED_SOURCE = [
  'option "documents" "docs"',
  'plugin "fava.plugins.tag_discovered_documents"',
  "2026-01-01 open Assets:Bank:Checking USD",
  '2026-01-02 document Assets:Bank:Checking "receipt.txt"',
  "",
].join("\n");

const RAW_MODE_SOURCE = [
  'option "plugin_processing_mode" "raw"',
  'option "documents" "docs"',
  BODY,
].join("\n");

export async function verifyBqlDiscoveredDocuments(): Promise<void> {
  // 1. `option "documents"` + `fava.plugins.link_documents`: BQL matches
  //    LedgerDataService.getDocuments, LedgerJournalService.getJournal, and
  //    stock bean-query across #documents, #entries, postings.links, and PRINT.
  const linkedFactory = fileMapRepoFactory({
    "main.bean": LINKED_SOURCE,
    [STATEMENT]: "statement\n",
  });
  const shell = new LedgerShellService(linkedFactory as never, {} as never);
  const data = new LedgerDataService(linkedFactory as never, {} as never);
  const journal = new LedgerJournalService(linkedFactory as never, {} as never);
  const params = { ledgerId: "synthetic/bql-docs-linked", userId: undefined };

  const documents = await data.getDocuments(params);
  deepStrictEqual(documents, [
    {
      date: "2026-01-03",
      account: "Assets:Bank:Checking",
      filename: STATEMENT,
      tags: ["linked"],
      links: ["dok-2026-01-02"],
      meta: {},
    },
  ]);

  const journalPage = await journal.getJournal({ ...params, query: {} });
  const journalTxn = journalPage.data.find(
    (item) => item.directive_type === "Transaction",
  );
  const journalDoc = journalPage.data.find(
    (item) => item.directive_type === "Document",
  );
  deepStrictEqual(
    journalTxn?.links ?? [],
    ["dok-2026-01-02"],
    "journal transaction carries dok-2026-01-02",
  );
  deepStrictEqual(
    journalDoc
      ? [journalDoc.filename, journalDoc.tags, journalDoc.links]
      : [],
    [STATEMENT, ["linked"], ["dok-2026-01-02"]],
    "journal document carries filename, #linked and dok-2026-01-02",
  );

  const bqlDocs = await shell.queryShell({
    ...params,
    query: "SELECT * FROM #documents",
  });
  deepStrictEqual(
    bqlDocs.table?.rows,
    [["2026-01-03", "Assets:Bank:Checking", STATEMENT, "linked", "dok-2026-01-02"]],
    "BQL SELECT * FROM #documents matches getDocuments and stock bean-query",
  );

  const bqlEntries = await shell.queryShell({
    ...params,
    query: "SELECT date, type, tags, links FROM #entries ORDER BY date, type",
  });
  deepStrictEqual(
    bqlEntries.table?.rows,
    [
      // An open has no tags or links: stock reads None, as 0.25 does (w6/m14).
      ["2026-01-01", "open", null, null],
      ["2026-01-01", "open", null, null],
      ["2026-01-02", "transaction", "", "dok-2026-01-02"],
      ["2026-01-03", "document", "linked", "dok-2026-01-02"],
    ],
    "BQL #entries sees the discovered document and link_documents tags/links",
  );

  const bqlPostings = await shell.queryShell({
    ...params,
    query: "SELECT date, narration, links FROM postings",
  });
  deepStrictEqual(
    bqlPostings.table?.rows,
    [
      ["2026-01-02", "Pay", "dok-2026-01-02"],
      ["2026-01-02", "Pay", "dok-2026-01-02"],
    ],
    "BQL postings.links carries link_documents links",
  );

  const bqlPrintText = await shell.queryShellText({ ...params, query: "PRINT" });
  strictEqual(bqlPrintText.rowCount, 4, "PRINT counts the discovered document");
  strictEqual(
    bqlPrintText.text.includes('2026-01-02 * "Pay" ^dok-2026-01-02'),
    true,
    "PRINT includes transaction ^dok-2026-01-02",
  );
  strictEqual(
    bqlPrintText.text.includes(
      `2026-01-03 document Assets:Bank:Checking "${STATEMENT}" #linked ^dok-2026-01-02`,
    ),
    true,
    "PRINT includes the discovered document with #linked ^dok-2026-01-02",
  );

  // 2. Plain `option "documents"` without any fava plugin still reaches BQL.
  const plainFactory = fileMapRepoFactory({
    "main.bean": PLAIN_SOURCE,
    [STATEMENT]: "statement\n",
  });
  const plainShell = new LedgerShellService(plainFactory as never, {} as never);
  const plainParams = {
    ledgerId: "synthetic/bql-docs-plain",
    userId: undefined,
  };
  const plainDocs = await plainShell.queryShell({
    ...plainParams,
    query: "SELECT * FROM #documents",
  });
  deepStrictEqual(
    plainDocs.table?.rows,
    [["2026-01-03", "Assets:Bank:Checking", STATEMENT, "", ""]],
    "plain option documents reaches BQL #documents without any fava plugin",
  );
  const plainPrint = await plainShell.queryShellText({
    ...plainParams,
    query: "PRINT",
  });
  strictEqual(
    plainPrint.text.includes(
      `2026-01-03 document Assets:Bank:Checking "${STATEMENT}"`,
    ),
    true,
    "plain option documents reaches BQL PRINT without any fava plugin",
  );

  // 3. `tag_discovered_documents` tags only the discovered statement, not a written document.
  const taggedFactory = fileMapRepoFactory({
    "main.bean": TAGGED_SOURCE,
    "receipt.txt": "written\n",
    [STATEMENT]: "discovered\n",
  });
  const taggedShell = new LedgerShellService(
    taggedFactory as never,
    {} as never,
  );
  const taggedDocs = await taggedShell.queryShell({
    ledgerId: "synthetic/bql-docs-tagged",
    userId: undefined,
    query: "SELECT date, filename, tags FROM #documents ORDER BY date",
  });
  deepStrictEqual(
    taggedDocs.table?.rows,
    [
      ["2026-01-02", "receipt.txt", ""],
      ["2026-01-03", STATEMENT, "discovered"],
    ],
    "tag_discovered_documents tags only discovered statements in BQL #documents",
  );

  // 4. Raw plugin mode without beancount.ops.documents skips discovery in BQL too.
  const rawDocs = await queryLedgerFilesResult(
    { "main.bean": RAW_MODE_SOURCE },
    "main.bean",
    "SELECT * FROM #documents",
    { repoPaths: ["main.bean", STATEMENT] },
  );
  deepStrictEqual(
    rawDocs.rows,
    [],
    "raw plugin mode without beancount.ops.documents keeps #documents empty",
  );

  // 5. Cache isolation across repoPaths changes on the same FileMap.
  const plainFiles = { "main.bean": PLAIN_SOURCE };
  const emptyDocs = await queryLedgerFilesResult(
    plainFiles,
    "main.bean",
    "SELECT filename FROM #documents ORDER BY filename",
    { repoPaths: ["main.bean"] },
  );
  deepStrictEqual(emptyDocs.rows, []);

  const oneDoc = await queryLedgerFilesResult(
    plainFiles,
    "main.bean",
    "SELECT filename FROM #documents ORDER BY filename",
    { repoPaths: ["main.bean", STATEMENT] },
  );
  deepStrictEqual(oneDoc.rows, [[STATEMENT]]);

  const twoDocs = await queryLedgerFilesResult(
    plainFiles,
    "main.bean",
    "SELECT filename FROM #documents ORDER BY filename",
    { repoPaths: ["main.bean", STATEMENT, SECOND_STATEMENT] },
  );
  deepStrictEqual(twoDocs.rows, [[STATEMENT], [SECOND_STATEMENT]]);

  const removedDocs = await queryLedgerFilesResult(
    plainFiles,
    "main.bean",
    "SELECT filename FROM #documents ORDER BY filename",
    { repoPaths: ["main.bean"] },
  );
  deepStrictEqual(removedDocs.rows, []);

  console.log(
    "✓ BQL #documents, #entries, postings.links and PRINT read repoPaths for option documents and fava document plugins (w31-routine/492)",
  );
}
