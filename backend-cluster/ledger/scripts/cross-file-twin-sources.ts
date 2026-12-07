/**
 * Same-day twins in two files on the live engine, through the real journal
 * service (w31-routine/390). Two entries alike but for the file they are written in
 * share a content hash, so an entry's ID numbers them in the order it meets
 * them. Stock sorts a day by type and line number, with no file in the key,
 * and the stream is in that order; the source probe numbered them in the
 * engine's load order instead (the entry point, then its includes depth
 * first). Where the two orders differ, each twin took the other's file and
 * line: its Entry Context, edit and delete, a document's resolved path, and
 * the `document_files` a `document*` value links to.
 *
 * The expected files and lines are stock beancount 3.2.3's entries on the
 * same text; the linked file is Fava 1.31's `statement_path`.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { withLedger } from "@/foundation/rustledger";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { committingRepo } from "./entry-move";

type Row = {
  entry_hash: string;
  date: string;
  directive_type: string;
  filename?: string;
  narration?: string;
  document_files?: Record<string, string>;
};

const text = (...lines: string[][]) => `${lines.flat().join("\n")}\n`;

const OPENS = [
  "2024-01-01 open Assets:Cash USD",
  "2024-01-01 open Expenses:Food USD",
  "2024-01-01 open Equity:Opening USD",
];

const DOCUMENT = ['2024-01-02 document Expenses:Food "r.pdf"'];

/** Each kind's twin, written once in each of two files. */
const TWINS: Record<string, string[]> = {
  document: DOCUMENT,
  note: ['2024-01-02 note Expenses:Food "called the bank"'],
  event: ['2024-01-02 event "location" "Paris"'],
  price: ["2024-01-02 price EUR 1.10 USD"],
  balance: ["2024-01-02 balance Assets:Cash 0 USD"],
  open: ["2024-01-02 open Assets:Bank USD"],
  transaction: [
    '2024-01-02 * "coffee"',
    "  Assets:Cash  -1.00 USD",
    "  Expenses:Food  1.00 USD",
  ],
};

/** `books/a.bean:2` and `other/c.bean:1`, loaded in that order. */
const twoIncludes = (twin: string[], head: string[] = []) => ({
  "main.bean": text(
    head,
    ['include "books/a.bean"', 'include "other/c.bean"'],
    OPENS,
  ),
  "books/a.bean": text(["; statement"], twin),
  "other/c.bean": text(twin),
  "books/r.pdf": "",
  "other/r.pdf": "",
});

/** `main.bean:5` and `inc.bean:1`; the entry point loads first. */
const mainAndInclude = (twin: string[]) => ({
  "main.bean": text(['include "inc.bean"'], OPENS, twin),
  "inc.bean": text(twin),
  "r.pdf": "",
});

/** Stock's order of the twins: the lower line first, whatever the file. */
const IN_TWO_INCLUDES = ["other/c.bean:1", "books/a.bean:2"];
const IN_MAIN_AND_INCLUDE = ["inc.bean:1", "main.bean:5"];

/**
 * Each of the day's rows in ledger order: the file and line its Entry Context
 * names, the files a delete and an edit through its `entry_hash` touch (each
 * a preview), and the file it links or resolves to.
 */
async function twinRows(name: string, files: Record<string, string>) {
  const { factory, commits } = committingRepo({ ...files });
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = {
    ledgerId: `synthetic/twin-sources-${name}`,
    userId: undefined,
  };
  const rows = (
    (await journal.getJournal({ ...params, query: { limit: 100 } }))
      .data as unknown as Row[]
  )
    .filter((row) => row.date === "2024-01-02")
    .reverse();
  const read = [];
  for (const row of rows) {
    const context = await journal.getContext({
      ...params,
      entryHash: row.entry_hash,
    });
    const meta = context.entry.meta as { filename: string; lineno: number };
    const change = {
      ...params,
      userId: "usr_1",
      entryHash: row.entry_hash,
      sha256sum: context.sha256sum,
      dryRun: true,
    };
    const deleted = await journal.deleteSourceSlice(change);
    const updated = await journal.updateSourceSlice({
      ...change,
      newContent: `${context.slice}\n  checked: TRUE`,
    });
    read.push({
      at: `${meta.filename}:${meta.lineno}`,
      deletes: deleted.files,
      edits: updated.files,
      ...(row.filename === undefined ? {} : { filename: row.filename }),
    });
  }
  deepStrictEqual(commits, [], `${name}: a preview commits nothing`);
  return read;
}

/** What each row should read: its own file and line, and only that file. */
const ownRows = (labels: string[], filenames?: string[]) =>
  labels.map((at, index) => {
    const file = at.split(":")[0]!;
    return {
      at,
      deletes: [file],
      edits: [file],
      ...(filenames ? { filename: filenames[index] } : {}),
    };
  });

export async function verifyCrossFileTwinSources(): Promise<void> {
  // The engine alone lists the twins in load order, `books/a.bean` first.
  // Once a bump sorts a day as stock does, the probe needs no reordering.
  deepStrictEqual(
    await withLedger(
      {
        "main.bean": 'include "books/a.bean"\ninclude "other/c.bean"\n',
        "books/a.bean":
          '; statement\n2024-01-02 document Expenses:Food "a.pdf"\n',
        "other/c.bean": '2024-01-02 document Expenses:Food "c.pdf"\n',
      },
      "main.bean",
      (ledger) =>
        ledger
          .getDirectives()
          .flatMap((directive) =>
            directive.type === "document" ? [directive.path] : [],
          ),
    ),
    ["a.pdf", "c.pdf"],
    "the raw engine still lists a day's documents from two files in load order (w31-routine/390)",
  );

  // The note's ledger: `lunch` links Fava's `other/r.pdf`, with and without
  // the plugin, on the journal, the account journal and Entry Context.
  const LUNCH = [
    '2024-01-05 * "lunch"',
    '  document: "r.pdf"',
    "  Assets:Cash  -1.00 USD",
    "  Expenses:Food  1.00 USD",
  ];
  for (const plugin of [false, true]) {
    const label = plugin ? "with link_documents" : "without a plugin";
    const files = twoIncludes(
      DOCUMENT,
      plugin ? ['plugin "fava.plugins.link_documents"'] : [],
    );
    files["main.bean"] += text(LUNCH);
    const journal = new LedgerJournalService(
      committingRepo({ ...files }).factory as never,
      {} as never,
    );
    const params = {
      ledgerId: `synthetic/twin-documents-${plugin}`,
      userId: undefined,
    };
    const linked = (rows: Row[]) =>
      rows
        .filter((row) => row.narration === "lunch")
        .map((row) => row.document_files);
    const rows = (
      await journal.getJournal({ ...params, query: { limit: 100 } })
    ).data as unknown as Row[];
    const account = (
      (await journal.getAccountJournal({
        ...params,
        query: { account: "Expenses:Food", limit: 100 },
      })) as unknown as { items: { entry: Row }[] }
    ).items.map((item) => item.entry);
    const lunch = rows.find((row) => row.narration === "lunch")!;
    const context = await journal.getContext({
      ...params,
      entryHash: lunch.entry_hash,
    });
    deepStrictEqual(
      {
        journal: linked(rows),
        account: linked(account),
        context: linked([context.entry as Row]),
      },
      {
        journal: [{ document: "other/r.pdf" }],
        account: [{ document: "other/r.pdf" }],
        context: [{ document: "other/r.pdf" }],
      },
      `a document* value links the twin stock lists first, as Fava's statement_path does, ${label} (w31-routine/390)`,
    );
    deepStrictEqual(
      await twinRows(`documents-${plugin}`, files),
      ownRows(IN_TWO_INCLUDES, ["other/r.pdf", "books/r.pdf"]),
      `each twin document resolves, opens, edits and deletes in its own file, ${label} (w31-routine/390)`,
    );
  }

  for (const [kind, twin] of Object.entries(TWINS)) {
    const documents = kind === "document";
    deepStrictEqual(
      await twinRows(`${kind}-includes`, twoIncludes(twin)),
      ownRows(
        IN_TWO_INCLUDES,
        documents ? ["other/r.pdf", "books/r.pdf"] : undefined,
      ),
      `twin ${kind} entries in two includes open in their own files, as stock lists them (w31-routine/390)`,
    );
    deepStrictEqual(
      await twinRows(`${kind}-main`, mainAndInclude(twin)),
      ownRows(IN_MAIN_AND_INCLUDE, documents ? ["r.pdf", "r.pdf"] : undefined),
      `a twin ${kind} in the entry point opens after its included twin, as stock lists them (w31-routine/390)`,
    );
  }
  console.log(
    "✓ same-day twins in two files keep their own file and line, as stock lists them (w31-routine/390)",
  );
}
