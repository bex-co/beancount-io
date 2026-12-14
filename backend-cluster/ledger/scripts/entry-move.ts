/**
 * Moving entries into a new file on the live engine, through the real journal
 * service over an in-memory repository that commits (w1/m45). Three August
 * transactions — two in `main.bean`, one in an included `imports.bean` — that
 * a September `balance` assertion depends on move to `2026/08.bean`, with
 * `main.bean` gaining its include in the same commit. The preview reports no
 * new error; the commit is exactly one; afterwards the ledger's errors and
 * every account balance are what they were, the entries' text is byte for
 * byte in the target, and `main.bean` includes it once. A stale checksum for
 * any listed entry refuses the whole move.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { createHash } from "node:crypto";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import {
  accountHierarchy,
  buildPriceMap,
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger";

const TEA = '2026-08-04 * "Tea"\n  Expenses:Food  4.00 USD\n  Assets:Cash';
const CAKE = '2026-08-09 * "Cake"\n  Expenses:Food  6.50 USD\n  Assets:Cash';
const LUNCH = '2026-08-20 * "Lunch"\n  Expenses:Food  12.25 USD\n  Assets:Cash';

function fail(message: string): never {
  throw new Error(`entry move: ${message}`);
}

/** A repository the loader reads and `commitLedgerFiles` writes, one commit per change. */
export function committingRepo(files: Record<string, string>) {
  const commits: string[][] = [];
  const blob = (text: string) =>
    createHash("sha1").update(text).digest("hex");
  const factory = {
    getPublicApiClient: async () => ({
      repos: {
        repoGetAllCommits: async () => ({ data: [] }),
        getTree: async () => ({
          data: {
            tree: Object.keys(files).map((path) => ({ path, type: "blob" })),
            truncated: false,
          },
        }),
        repoGetContents: async (_owner: string, _repo: string, path: string) => {
          const text = files[decodeURIComponent(path)];
          if (text === undefined) throw { status: 404, error: "Not Found" };
          return {
            data: {
              type: "file",
              encoding: "base64",
              content: Buffer.from(text).toString("base64"),
              sha: blob(text),
            },
          };
        },
        repoChangeFiles: async (
          _owner: string,
          _repo: string,
          body: {
            files: { operation: string; path: string; content?: string }[];
          },
        ) => {
          for (const op of body.files) {
            if (op.operation === "delete") delete files[op.path];
            else files[op.path] = Buffer.from(op.content ?? "", "base64").toString();
          }
          commits.push(body.files.map((op) => op.path));
          return { data: { commit: { sha: `c${commits.length}` } } };
        },
      },
    }),
  };
  return { factory, commits };
}

/** A journal row as `includeSource` returns it (w1/m44). */
type SourcedRow = {
  entry_hash: string;
  narration?: string;
  source?: { sha256sum: string } | null;
};

/** The ledger's errors and the balance of every root, as the engine reads them. */
async function ledgerState(files: Record<string, string>) {
  const snapshot = await parseLedgerFiles({ ...files }, "main.bean");
  const prices = buildPriceMap(snapshot.directives);
  const balances = Object.fromEntries(
    ["Assets", "Expenses", "Equity"].map((root) => [
      root,
      accountHierarchy(snapshot.directives, root, "USD", prices)
        .balance_children,
    ]),
  );
  return {
    errors: snapshot.errors.map((error) => error.message).sort(),
    balances,
  };
}

export async function verifyEntryMove(): Promise<void> {
  const files: Record<string, string> = {
    "main.bean": [
      'option "operating_currency" "USD"',
      'include "accounts.bean"',
      'include "imports.bean"',
      "",
      '2026-07-31 * "Opening"',
      "  Assets:Cash  100.00 USD",
      "  Equity:Opening",
      "",
      TEA,
      "",
      CAKE,
      "",
      "2026-09-01 balance Assets:Cash  77.25 USD",
      "",
    ].join("\n"),
    "accounts.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      "2026-01-01 open Equity:Opening USD",
      "",
    ].join("\n"),
    "imports.bean": `${LUNCH}\n`,
  };
  const { factory, commits } = committingRepo(files);
  // Read through a function: the checks below must see each new commit.
  const commitCount = () => commits.length;
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/entry-move", userId: "usr_1" };

  const before = await ledgerState(files);
  if (before.errors.length > 0)
    fail(`the fixture has errors: ${JSON.stringify(before.errors)}`);

  // Each entry's hash and checksum, from one journal page with source (m44).
  const { data } = await journal.getJournal({
    ...params,
    userId: undefined,
    query: { includeSource: true },
  });
  const rows = data as unknown as SourcedRow[];
  const pick = (narration: string) => {
    const row = rows.find((item) => item.narration === narration);
    if (!row?.source) fail(`no source for ${narration}`);
    return { entryHash: row.entry_hash, sha256sum: row.source.sha256sum };
  };
  const entries = [pick("Tea"), pick("Cake"), pick("Lunch")];
  const move = { ...params, entries, toPath: "2026/08.bean", includeFrom: "main.bean" };

  const preview = await journal.moveSourceSlices({ ...move, dryRun: true });
  if (commitCount() !== 0) fail("the preview committed");
  if (preview.validation.newErrors.length !== 0 || preview.commit)
    fail(`the preview is not clean: ${JSON.stringify(preview.validation)}`);
  if (preview.preview.length !== 3 || !preview.includeAdded)
    fail(`the preview names ${preview.preview.length} entries`);

  const result = await journal.moveSourceSlices(move);
  if (commitCount() !== 1 || result.commit !== "c1")
    fail(`expected one commit, got ${JSON.stringify(commits)}`);
  if (
    JSON.stringify([...commits[0]].sort()) !==
    JSON.stringify(["2026/08.bean", "imports.bean", "main.bean"])
  )
    fail(`the commit wrote ${JSON.stringify(commits[0])}`);
  // Ledger order: by file path, then line.
  if (files["2026/08.bean"] !== `${LUNCH}\n\n${TEA}\n\n${CAKE}\n`)
    fail(`the target holds:\n${files["2026/08.bean"]}`);
  if (files["main.bean"].split('include "2026/08.bean"').length !== 2)
    fail(`main.bean does not include the target once:\n${files["main.bean"]}`);
  if (["Tea", "Cake"].some((name) => files["main.bean"].includes(name)))
    fail("an entry is still in main.bean");
  if (files["imports.bean"].includes("Lunch"))
    fail("Lunch is still in imports.bean");

  const after = await ledgerState(files);
  if (JSON.stringify(after) !== JSON.stringify(before))
    fail(
      `the ledger changed: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`,
    );

  // A stale checksum for one listed entry refuses the whole move.
  files["main.bean"] = `${files["main.bean"]}\n${TEA.replace("Tea", "Tea again")}\n`;
  const { data: again } = await journal.getJournal({
    ...params,
    userId: undefined,
    query: { includeSource: true },
  });
  const fresh = (again as unknown as SourcedRow[]).find(
    (item) => item.narration === "Tea again",
  );
  if (!fresh?.source) fail("no source for the second Tea");
  const refused = await journal
    .moveSourceSlices({
      ...params,
      entries: [
        { entryHash: fresh.entry_hash, sha256sum: fresh.source.sha256sum },
        { entryHash: entries[0].entryHash, sha256sum: "0".repeat(64) },
      ],
      toPath: "2026/08.bean",
    })
    .then(
      () => null,
      (error: Error) => error,
    );
  if (!refused || commitCount() !== 1)
    fail("a stale checksum did not refuse the whole move");

  console.log(
    "✓ moving entries a balance assertion depends on into a new, included file keeps errors and balances, in one commit (w1/m45)",
  );
}

/**
 * Moving an entry that already has an error (w31-routine/126): the error goes with
 * the entry to `toPath`. Matched on message and file it read as new there, so
 * the preview said `valid: false` with the error count unchanged and the
 * commit was refused. Two entries post to an account the ledger never opens;
 * one moves. On the live engine the preview adds no error, the move commits
 * without `allowInvalid`, and afterwards the same two errors stand, one at
 * the moved entry in the target and one where the other entry stayed.
 */
export async function verifyEntryMoveWithKnownError(): Promise<void> {
  const unopened = (day: string, narration: string) =>
    `2026-08-${day} * "qa-move" "${narration}"\n  Expenses:Qa:Unopened   5.00 USD\n  Assets:Cash  -5.00 USD`;
  const files: Record<string, string> = {
    "main.bean": [
      'option "operating_currency" "USD"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      "",
      CAKE,
      "",
      unopened("28", "stays"),
      "",
      unopened("30", "moves"),
      "",
    ].join("\n"),
  };
  const { factory, commits } = committingRepo(files);
  // Read through a function: the checks below must see each new commit.
  const commitCount = () => commits.length;
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/known-error-move", userId: "usr_1" };
  const located = async () =>
    (await parseLedgerFiles({ ...files }, "main.bean")).errors
      .map((error) => `${error.message} @ ${error.file}`)
      .sort();

  const before = await located();
  if (
    before.length !== 2 ||
    !before.every((line) => /never opened @ main\.bean$/.test(line))
  )
    fail(`the known-error fixture reads ${JSON.stringify(before)}`);
  const { data } = await journal.getJournal({
    ...params,
    userId: undefined,
    query: { includeSource: true },
  });
  const row = (data as unknown as SourcedRow[]).find(
    (item) => item.narration === "moves",
  );
  if (!row?.source) fail("no source for the broken entry");
  const move = {
    ...params,
    entries: [{ entryHash: row.entry_hash, sha256sum: row.source.sha256sum }],
    toPath: "qa-move.bean",
    includeFrom: "main.bean",
  };

  // backend-v2 sends every preview with allowInvalid (w23-routine/m7/t008).
  const preview = await journal.moveSourceSlices({
    ...move,
    dryRun: true,
    allowInvalid: true,
  });
  const { errorsBefore, errorsAfter, newErrors } = preview.validation;
  if (errorsBefore !== 2 || errorsAfter !== 2 || newErrors.length !== 0)
    fail(`the preview reads ${JSON.stringify(preview.validation)}`);
  if (commitCount() !== 0) fail("the preview committed");

  const result = await journal.moveSourceSlices(move);
  if (commitCount() !== 1 || result.validation.newErrors.length !== 0)
    fail(`the move did not commit cleanly: ${JSON.stringify(result.validation)}`);
  if (!files["qa-move.bean"]?.includes('"moves"') || files["main.bean"].includes('"moves"'))
    fail(`the entry did not move:\n${files["main.bean"]}`);
  const after = await located();
  if (
    JSON.stringify(after.map((line) => line.replace(/ @ .*/, ""))) !==
      JSON.stringify(before.map((line) => line.replace(/ @ .*/, ""))) ||
    after.filter((line) => line.endsWith("@ qa-move.bean")).length !== 1
  )
    fail(`the ledger's errors changed: ${JSON.stringify({ before, after })}`);

  console.log(
    "✓ an entry that already has an error moves without allowInvalid, and its error goes with it (w31-routine/126)",
  );
}

/** A journal row's identity and what its scope gave it. */
type ScopedRow = SourcedRow & {
  type: string;
  payee?: string;
  comment?: string;
  tags?: string[];
  meta?: Record<string, unknown> | null;
};

/**
 * Moving entries out of a `pushtag`/`pushmeta` scope (w31-routine/016): the push
 * statements stay behind, so the move writes the scope onto each entry. On the
 * live engine, every moved entry keeps its tags, its pushed metadata and its
 * hash; `getContext` resolves each reported hash in the target; an unscoped
 * entry's text is byte for byte; and the ledger's errors and balances are
 * what they were.
 */
export async function verifyScopedEntryMove(): Promise<void> {
  const tagged =
    '2026-09-02 * "PAYEE-A" "tagged by the scope"\n  Expenses:Food   3.00 USD\n  Assets:Cash';
  const inline =
    '2026-09-03 * "PAYEE-B" "inline tag" #qa-inline\n  Expenses:Food   4.00 USD\n  Assets:Cash';
  const withMeta =
    '2026-09-04 * "PAYEE-C" "meta from the scope"\n  Expenses:Food   5.00 USD\n  Assets:Cash';
  const files: Record<string, string> = {
    "main.bean": [
      'option "operating_currency" "USD"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      "",
      "pushtag #qa-trip",
      tagged,
      '2026-09-02 note Assets:Cash "counted the float"',
      "poptag #qa-trip",
      "",
      inline,
      "",
      'pushmeta qa-meta: "pm"',
      withMeta,
      "popmeta qa-meta:",
      "",
    ].join("\n"),
  };
  const { factory, commits } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/scoped-move", userId: "usr_1" };
  const rows = async (filter?: string) =>
    (
      await journal.getJournal({
        ...params,
        userId: undefined,
        query: { includeSource: true, filter },
      })
    ).data as unknown as ScopedRow[];
  // The tag filter reads a note's pushed tags (w21/655), and its journal row
  // carries them (w31-routine/341).
  const tripHashes = async () =>
    (await rows("#qa-trip")).map((row) => row.entry_hash).sort();
  const find = (list: ScopedRow[], label: string) => {
    const row = list.find(
      (item) => item.payee === label || item.comment === label,
    );
    if (!row?.source) fail(`no source for ${label}`);
    return row;
  };
  const labels = ["PAYEE-A", "counted the float", "PAYEE-B", "PAYEE-C"];
  const shape = (row: ScopedRow) => ({
    hash: row.entry_hash,
    tags: [...(row.tags ?? [])].sort(),
    meta: row.meta?.["qa-meta"] ?? null,
  });

  const before = await ledgerState(files);
  if (before.errors.length > 0)
    fail(`the scoped fixture has errors: ${JSON.stringify(before.errors)}`);
  const listed = await rows();
  const was = labels.map((label) => shape(find(listed, label)));
  const trip = await tripHashes();
  if (
    JSON.stringify(was.map(({ tags, meta }) => [tags, meta])) !==
      JSON.stringify([
        [["qa-trip"], null],
        [["qa-trip"], null],
        [["qa-inline"], null],
        [[], "pm"],
      ]) ||
    JSON.stringify(trip) !==
      JSON.stringify([was[0].hash, was[1].hash].sort())
  )
    fail(`the fixture reads ${JSON.stringify({ was, trip })}`);
  const entries = labels.map((label) => {
    const { entry_hash, source } = find(listed, label);
    return { entryHash: entry_hash, sha256sum: source!.sha256sum };
  });
  const move = { ...params, entries, toPath: "moved.bean", includeFrom: "main.bean" };

  const preview = await journal.moveSourceSlices({ ...move, dryRun: true });
  const written = [
    '2026-09-02 * "PAYEE-A" "tagged by the scope" #qa-trip\n  Expenses:Food   3.00 USD\n  Assets:Cash',
    '2026-09-02 note Assets:Cash "counted the float" #qa-trip',
    inline,
    '2026-09-04 * "PAYEE-C" "meta from the scope"\n  qa-meta: "pm"\n  Expenses:Food   5.00 USD\n  Assets:Cash',
  ];
  if (
    JSON.stringify(preview.preview.map(({ text }) => text)) !==
    JSON.stringify(written)
  )
    fail(`the preview shows ${JSON.stringify(preview.preview)}`);
  if (preview.validation.newErrors.length !== 0 || commits.length !== 0)
    fail(`the preview is not clean: ${JSON.stringify(preview.validation)}`);

  const result = await journal.moveSourceSlices(move);
  if (files["moved.bean"] !== `${written.join("\n\n")}\n`)
    fail(`the target holds:\n${files["moved.bean"]}`);
  if (files["main.bean"].includes("PAYEE-"))
    fail(`an entry is still in main.bean:\n${files["main.bean"]}`);
  const now = await rows();
  const is = labels.map((label) => shape(find(now, label)));
  if (JSON.stringify(is) !== JSON.stringify(was))
    fail(
      `a moved entry changed: ${JSON.stringify(was)} -> ${JSON.stringify(is)}`,
    );
  if (JSON.stringify(await tripHashes()) !== JSON.stringify(trip))
    fail(`#qa-trip now lists ${JSON.stringify(await tripHashes())}`);
  if (
    JSON.stringify(result.movedHashes) !==
    JSON.stringify(was.map(({ hash }) => hash))
  )
    fail(`movedHashes ${JSON.stringify(result.movedHashes)}`);
  for (const hash of result.movedHashes) {
    const context = await journal.getContext({
      ...params,
      userId: undefined,
      entryHash: hash,
    });
    if (!files["moved.bean"].includes(context.slice))
      fail(`${hash} resolves outside moved.bean: ${context.slice}`);
  }
  const after = await ledgerState(files);
  if (JSON.stringify(after) !== JSON.stringify(before))
    fail(
      `the ledger changed: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`,
    );

  console.log(
    "✓ entries moved out of a pushtag/pushmeta scope keep its tags, metadata and their hashes; an unscoped one moves byte for byte (w31-routine/016)",
  );
}

/**
 * Moving a document entry to another folder (w31-routine/133). Beancount resolves a
 * relative `document` filename against the folder of the file that declares
 * it, so the entry moved as it stood named a file beside the target that is
 * not there, and the move was refused for the `Document file not found` it
 * would add. On the live engine, the move writes the filename for the
 * target's folder: the preview and the commit are clean, the journal names
 * the same file, and `getContext` resolves the new hash the move reports.
 */
export async function verifyDocumentEntryMove(): Promise<void> {
  const receipt = '2026-08-30 document Assets:Cash "receipt.txt" #qa-trip';
  const main = [
    'option "operating_currency" "USD"',
    "2026-01-01 open Assets:Cash USD",
    'include "qa-books/docs.bean"',
    "",
  ].join("\n");
  const files: Record<string, string> = {
    "main.bean": main,
    "qa-books/docs.bean": `${receipt}\n`,
    "qa-books/receipt.txt": "receipt\n",
  };
  const { factory, commits } = committingRepo(files);
  // Read through a function: the checks below must see each new commit.
  const commitCount = () => commits.length;
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/document-move", userId: "usr_1" };
  // The document check needs the repository's file list.
  const errorsOf = async (layout: Record<string, string>) =>
    (
      await parseLedgerFiles({ ...layout }, "main.bean", {
        repoPaths: Object.keys(layout),
      })
    ).errors.map((error) => error.message);
  const document = async () => {
    const { data } = await journal.getJournal({
      ...params,
      userId: undefined,
      query: { includeSource: true },
    });
    const row = (data as unknown as (SourcedRow & { filename?: string })[]).find(
      (item) => item.filename !== undefined,
    );
    if (!row?.source) fail("no source for the document");
    return row;
  };

  if ((await errorsOf(files)).length > 0)
    fail(`the document fixture has errors: ${JSON.stringify(await errorsOf(files))}`);
  // The control: the same line, moved as it stands, names a file not there.
  const bare = await errorsOf({
    ...files,
    "main.bean": `${main}${receipt}\n`,
    "qa-books/docs.bean": "",
  });
  if (!bare.some((message) => message.includes("Document file not found")))
    fail(`the bare move reads ${JSON.stringify(bare)}`);

  const was = await document();
  if (was.filename !== "qa-books/receipt.txt")
    fail(`the document names ${was.filename}`);
  const move = {
    ...params,
    entries: [{ entryHash: was.entry_hash, sha256sum: was.source!.sha256sum }],
    toPath: "main.bean",
  };
  const written = '2026-08-30 document Assets:Cash "qa-books/receipt.txt" #qa-trip';

  const preview = await journal.moveSourceSlices({ ...move, dryRun: true });
  if (commitCount() !== 0) fail("the preview committed");
  if (preview.validation.newErrors.length !== 0)
    fail(`the preview is not clean: ${JSON.stringify(preview.validation)}`);
  if (JSON.stringify(preview.preview.map(({ text }) => text)) !== JSON.stringify([written]))
    fail(`the preview shows ${JSON.stringify(preview.preview)}`);

  const result = await journal.moveSourceSlices(move);
  if (commitCount() !== 1 || result.validation.newErrors.length !== 0)
    fail(`the move did not commit cleanly: ${JSON.stringify(result.validation)}`);
  if (files["main.bean"] !== `${main.trimEnd()}\n\n${written}\n`)
    fail(`main.bean holds:\n${files["main.bean"]}`);
  if ((await errorsOf(files)).length > 0)
    fail(`the moved ledger has errors: ${JSON.stringify(await errorsOf(files))}`);
  const is = await document();
  if (is.filename !== "qa-books/receipt.txt")
    fail(`the moved document names ${is.filename}`);
  // The filename is part of the hash, so the move reports the new one, the
  // preview the same as the commit.
  if (
    is.entry_hash === was.entry_hash ||
    JSON.stringify(result.movedHashes) !== JSON.stringify([is.entry_hash]) ||
    JSON.stringify(preview.movedHashes) !== JSON.stringify(result.movedHashes)
  )
    fail(
      `movedHashes ${JSON.stringify({ preview: preview.movedHashes, commit: result.movedHashes, was: was.entry_hash, is: is.entry_hash })}`,
    );
  const context = await journal.getContext({
    ...params,
    userId: undefined,
    entryHash: result.movedHashes[0],
  });
  if (context.slice !== written)
    fail(`${result.movedHashes[0]} resolves to ${context.slice}`);

  // w31-routine/571: date-glued and escape-bearing document entries also move
  // cleanly across folders on the live engine with 0 errors.
  const gluedDoc = '2026-08-31document Assets:Cash "receipt.txt"';
  const escapedDoc = '2026-09-01document Assets:Cash "a\\tb.txt"';
  const gluedFiles: Record<string, string> = {
    "main.bean": main,
    "qa-books/docs.bean": `${gluedDoc}\n${escapedDoc}\n`,
    "qa-books/receipt.txt": "receipt\n",
    "qa-books/a\tb.txt": "tabbed\n",
  };
  if ((await errorsOf(gluedFiles)).length > 0)
    fail(
      `the date-glued document fixture has errors: ${JSON.stringify(await errorsOf(gluedFiles))}`,
    );
  const gluedRepo = committingRepo(gluedFiles);
  const gluedJournal = new LedgerJournalService(
    gluedRepo.factory as never,
    {} as never,
  );
  const { data: gluedRows } = await gluedJournal.getJournal({
    ...params,
    userId: undefined,
    query: { includeSource: true },
  });
  const docsToMove = (
    gluedRows as unknown as (SourcedRow & { filename?: string })[]
  ).filter((item) => item.filename !== undefined);
  if (docsToMove.length !== 2)
    fail(`expected 2 date-glued documents, saw ${docsToMove.length}`);
  const gluedWritten = [
    '2026-08-31document Assets:Cash "qa-books/receipt.txt"',
    '2026-09-01document Assets:Cash "qa-books/a\\tb.txt"',
  ];
  const gluedMove = {
    ...params,
    entries: docsToMove.map((row) => ({
      entryHash: row.entry_hash,
      sha256sum: row.source!.sha256sum,
    })),
    toPath: "main.bean",
  };
  const gluedPreview = await gluedJournal.moveSourceSlices({
    ...gluedMove,
    dryRun: true,
  });
  if (gluedPreview.validation.newErrors.length !== 0)
    fail(
      `date-glued document move preview not clean: ${JSON.stringify(gluedPreview.validation)}`,
    );
  if (
    JSON.stringify(gluedPreview.preview.map(({ text }) => text)) !==
    JSON.stringify(gluedWritten)
  )
    fail(`date-glued preview shows ${JSON.stringify(gluedPreview.preview)}`);
  const gluedResult = await gluedJournal.moveSourceSlices(gluedMove);
  if (gluedResult.validation.newErrors.length !== 0)
    fail(
      `date-glued document move did not commit cleanly: ${JSON.stringify(gluedResult.validation)}`,
    );
  if ((await errorsOf(gluedFiles)).length > 0)
    fail(
      `the moved date-glued ledger has errors: ${JSON.stringify(await errorsOf(gluedFiles))}`,
    );
  if (
    gluedFiles["main.bean"] !==
    `${main.trimEnd()}\n\n${gluedWritten.join("\n\n")}\n`
  )
    fail(`glued main.bean holds:\n${gluedFiles["main.bean"]}`);

  console.log(
    "✓ a document entry moved to another folder keeps naming its file, and its new hash resolves (w31-routine/133, w31-routine/571)",
  );
}

/**
 * An entry that writes a key an open `pushmeta` holds keeps its own value, as
 * Beancount's grammar sets the pushed keys first and the entry's on top
 * (w31-routine/028). The engine let the push win, so the journal, the entry context
 * and BQL `entry_meta` read the pushed value, and the w31-routine/016 move, which
 * writes only the entry's own key, flipped that reading under the same hash.
 * Checked on the live engine before and after the move, with an entry that
 * writes no key of its own (it keeps the pushed value) and a nested push.
 */
export async function verifyOwnKeyUnderPushmeta(): Promise<void> {
  const own =
    '2026-09-26 * "PAYEE-C1" "own key"\n  qa-c: "own"\n  Expenses:Food   1.00 USD\n  Assets:Cash';
  const files: Record<string, string> = {
    "main.bean": [
      'option "operating_currency" "USD"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      "",
      'pushmeta qa-c: "pushed"',
      own,
      '2026-09-27 * "PAYEE-C2" "no key of its own"',
      "  Expenses:Food   2.00 USD",
      "  Assets:Cash",
      'pushmeta qa-c: "inner"',
      '2026-09-28 * "PAYEE-C3" "own key, nested"',
      '  qa-c: "own-3"',
      "  Expenses:Food   3.00 USD",
      "  Assets:Cash",
      '2026-09-28 * "PAYEE-C4" "nested, no key of its own"',
      "  Expenses:Food   4.00 USD",
      "  Assets:Cash",
      "popmeta qa-c:",
      "popmeta qa-c:",
      "",
    ].join("\n"),
  };
  const expected = {
    "PAYEE-C1": "own",
    "PAYEE-C2": "pushed",
    "PAYEE-C3": "own-3",
    "PAYEE-C4": "inner",
  };
  const { factory } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/pushmeta-own-key", userId: "usr_1" };
  const listed = async () =>
    (
      await journal.getJournal({
        ...params,
        userId: undefined,
        query: { includeSource: true },
      })
    ).data as unknown as ScopedRow[];
  const readings = async () => {
    const rows = (await listed()).filter((row) => row.payee?.startsWith("PAYEE-C"));
    const context = await Promise.all(
      rows.map(async (row) => {
        const { entry } = await journal.getContext({
          ...params,
          userId: undefined,
          entryHash: row.entry_hash,
        });
        return (entry.meta as Record<string, unknown>)["qa-c"];
      }),
    );
    const bql = await queryLedgerFilesResult(
      { ...files },
      "main.bean",
      "SELECT DISTINCT payee, entry_meta('qa-c') WHERE payee ~ '^PAYEE-C' ORDER BY payee",
    );
    if (bql.errors.length > 0) fail(`BQL: ${JSON.stringify(bql.errors)}`);
    return {
      journal: Object.fromEntries(
        rows.map((row) => [row.payee, row.meta?.["qa-c"] ?? null]),
      ),
      context: Object.fromEntries(
        rows.map((row, index) => [row.payee, context[index] ?? null]),
      ),
      bql: Object.fromEntries(bql.rows.map(([payee, value]) => [payee, value])),
      hashes: rows.map((row) => row.entry_hash),
    };
  };
  const want = (label: string, got: Record<string, unknown>) => {
    const sorted = Object.fromEntries(Object.entries(got).sort());
    if (JSON.stringify(sorted) !== JSON.stringify(expected))
      fail(`${label} reads ${JSON.stringify(sorted)}`);
  };

  const before = await ledgerState(files);
  if (before.errors.length > 0)
    fail(`the pushmeta fixture has errors: ${JSON.stringify(before.errors)}`);
  const was = await readings();
  want("the journal", was.journal);
  want("the entry context", was.context);
  want("BQL entry_meta", was.bql);

  const row = (await listed()).find((item) => item.payee === "PAYEE-C1");
  if (!row?.source) fail("no source for PAYEE-C1");
  const result = await journal.moveSourceSlices({
    ...params,
    entries: [{ entryHash: row.entry_hash, sha256sum: row.source.sha256sum }],
    toPath: "moved.bean",
    includeFrom: "main.bean",
  });
  if (files["moved.bean"] !== `${own}\n`)
    fail(`the target holds:\n${files["moved.bean"]}`);
  if (result.validation.newErrors.length !== 0)
    fail(`the move reports ${JSON.stringify(result.validation.newErrors)}`);
  const is = await readings();
  want("the journal after the move", is.journal);
  want("the entry context after the move", is.context);
  want("BQL entry_meta after the move", is.bql);
  if (JSON.stringify([...is.hashes].sort()) !== JSON.stringify([...was.hashes].sort()))
    fail(`the hashes changed: ${JSON.stringify(was.hashes)} -> ${JSON.stringify(is.hashes)}`);
  const after = await ledgerState(files);
  if (JSON.stringify(after) !== JSON.stringify(before))
    fail(
      `the ledger changed: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`,
    );

  console.log(
    "✓ an entry's own key wins over an open pushmeta of it on the journal, entry context and BQL, before and after a move (w31-routine/028)",
  );
}

/**
 * A `pushmeta` reaches transactions alone, as Beancount's grammar adds the
 * stack's metadata only when it builds a transaction (w31-routine/370). The engine
 * gave it to every directive in the scope, so a journal filter on the key and
 * BQL `meta()` found the note, event, price and balance beside the payment,
 * where Fava 1.31 and bean-query 3.2.3 find the payment alone; and the move
 * wrote the key under each of them, so stock then read metadata the author
 * never gave them. Checked on the live engine, with no pad (a pad sends BQL
 * to the snapshot's stream already), before and after a move.
 */
export async function verifyPushmetaOnTransactionsAlone(): Promise<void> {
  const rent =
    '2026-08-30 * "LANDLORD" "rent"\n  Expenses:Housing:Rent  1.00 USD\n  Assets:Bank:Checking';
  const others = [
    '2026-08-30 note Assets:Bank:Checking "called the bank"',
    '2026-08-30 event "location" "Lisbon"',
    "2026-08-30 price EUR 1.10 USD",
    "2026-08-31 balance Assets:Bank:Checking  -1.00 USD",
  ];
  const files: Record<string, string> = {
    "main.bean": [
      'option "operating_currency" "USD"',
      "2026-01-01 open Assets:Bank:Checking USD",
      "2026-01-01 open Expenses:Housing:Rent USD",
      "",
      'pushmeta stmt: "2026-08"',
      rent,
      ...others,
      "popmeta stmt:",
      "",
    ].join("\n"),
  };
  const { factory } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/pushmeta-transactions", userId: "usr_1" };
  const rows = async (filter?: string) =>
    (
      await journal.getJournal({
        ...params,
        userId: undefined,
        query: { includeSource: true, filter },
      })
    ).data as unknown as (ScopedRow & { directive_type: string; date: string })[];
  const bql = async (query: string) => {
    const result = await queryLedgerFilesResult({ ...files }, "main.bean", query);
    if (result.errors.length > 0) fail(`BQL: ${JSON.stringify(result.errors)}`);
    return result.rows;
  };
  // Stock bean-query 3.2.3 and Fava 1.31 on the same file.
  const stock = {
    filtered: ["Transaction"],
    meta: {
      Balance: null,
      Event: null,
      Note: null,
      Price: null,
      Transaction: "2026-08",
    },
    bql: [[null], [null], [null], [null], ["2026-08"]],
  };
  const readings = async () => {
    const listed = (await rows()).filter((row) => row.date >= "2026-08-30");
    return {
      filtered: (await rows('stmt:"2026-08"')).map(
        (row) => row.directive_type,
      ),
      meta: Object.fromEntries(
        listed
          .map((row) => [row.directive_type, row.meta?.stmt ?? null])
          .sort(([a], [b]) => String(a).localeCompare(String(b))),
      ),
      bql: [
        ...(await bql("SELECT meta('stmt') FROM #notes")),
        ...(await bql("SELECT meta('stmt') FROM #events")),
        ...(await bql("SELECT meta('stmt') FROM #prices")),
        ...(await bql("SELECT meta('stmt') FROM #balances")),
        ...(await bql("SELECT DISTINCT entry_meta('stmt') FROM #postings")),
      ],
      hashes: listed.map((row) => row.entry_hash).sort(),
      listed,
    };
  };
  const want = (label: string, got: Awaited<ReturnType<typeof readings>>) => {
    const read = { filtered: got.filtered, meta: got.meta, bql: got.bql };
    if (JSON.stringify(read) !== JSON.stringify(stock))
      fail(`${label} reads ${JSON.stringify(read)}`);
  };

  // Every kind of directive in a scope, and a pad's padding, as stock 3.2.3
  // loads the same file: only the payment takes the key, and a note keeps
  // the value it writes itself.
  const everyKind = await parseLedgerFiles(
    {
      "main.bean": [
        "2026-01-01 open Assets:Bank:Checking USD",
        "2026-01-01 open Expenses:Housing:Rent USD",
        "2026-01-01 open Equity:Opening",
        'pushmeta stmt: "2026-08"',
        "2026-08-01 open Assets:Other USD",
        "2026-08-01 commodity EUR",
        "2026-08-25 pad Assets:Bank:Checking Equity:Opening",
        rent,
        ...others.slice(0, 3),
        '2026-08-30 custom "budget" Expenses:Housing:Rent "monthly" 1.00 USD',
        "2026-08-31 balance Assets:Bank:Checking  100.00 USD",
        '2026-08-31 query "q" "SELECT 1"',
        "2026-08-31 close Assets:Other",
        '2026-08-31 note Assets:Bank:Checking "own key"\n  stmt: "own"',
        "popmeta stmt:",
        "",
      ].join("\n"),
    },
    "main.bean",
  );
  const kinds = everyKind.directives
    .filter((directive) => directive.date >= "2026-08-01")
    .map((directive) =>
      [
        directive.type === "transaction" ? directive.flag : directive.type,
        directive.meta?.stmt,
      ]
        .filter((part) => part !== undefined)
        .join(" "),
    );
  const stockKinds = [
    "open",
    "commodity",
    "pad",
    "P",
    "* 2026-08",
    "note",
    "event",
    "price",
    "custom",
    "balance",
    "query",
    "note own",
    "close",
  ];
  if (
    everyKind.errors.length > 0 ||
    JSON.stringify(kinds) !== JSON.stringify(stockKinds)
  )
    fail(
      `every kind reads ${JSON.stringify({ kinds, errors: everyKind.errors })}`,
    );

  const before = await ledgerState(files);
  if (before.errors.length > 0)
    fail(`the pushmeta fixture has errors: ${JSON.stringify(before.errors)}`);
  const was = await readings();
  want("the scoped fixture", was);

  const result = await journal.moveSourceSlices({
    ...params,
    entries: was.listed.map((row) => ({
      entryHash: row.entry_hash,
      sha256sum: row.source!.sha256sum,
    })),
    toPath: "moved.bean",
    includeFrom: "main.bean",
  });
  if (result.validation.newErrors.length !== 0)
    fail(`the move reports ${JSON.stringify(result.validation.newErrors)}`);
  const moved = files["moved.bean"] ?? "";
  // The payment takes the scope's key; the other directives move as written.
  const rentMoved = rent.replace("\n", '\n  stmt: "2026-08"\n');
  if (
    !moved.includes(rentMoved) ||
    others.some((text) => !moved.includes(`${text}\n`)) ||
    moved.split("stmt:").length !== 2
  )
    fail(`the target holds:\n${moved}`);
  const is = await readings();
  want("the ledger after the move", is);
  if (JSON.stringify(is.hashes) !== JSON.stringify(was.hashes))
    fail(`the hashes changed: ${JSON.stringify(was.hashes)} -> ${JSON.stringify(is.hashes)}`);
  const after = await ledgerState(files);
  if (JSON.stringify(after) !== JSON.stringify(before))
    fail(
      `the ledger changed: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`,
    );

  console.log(
    "✓ a pushmeta reaches transactions alone on the journal, its filter and BQL meta(), and a move writes it onto the transaction only (w31-routine/370)",
  );
}

/**
 * Recovered (`// pushmeta`, `#review pushmeta`, `option "title" "T" pushmeta`),
 * indented (`  pushmeta`), and BOM-prefixed (`\uFEFFpushmeta`, in `main.bean`
 * or an included file) stack statements preserve transaction-owned metadata
 * (w31-routine/028) and never leak pushed keys onto non-transaction directives
 * (w31-routine/370), in both `parseLedgerFiles` / Journal and BQL
 * (w31-routine/562).
 */
export async function verifyNonColumnZeroPushmeta(): Promise<void> {
  const base = [
    'option "operating_currency" "USD"',
    "2026-01-01 open Assets:Bank:Checking USD",
    "2026-01-01 open Expenses:Food:Coffee USD",
    "2026-01-01 open Equity:Opening",
    "",
  ];
  const combined: Record<string, string> = {
    "main.bean": [
      ...base,
      'pushmeta qa_ctrl: "pushed"',
      '// pushmeta qa_recov: "pushed"',
      '#review pushmeta qa_tag: "pushed"',
      'option "title" "T" pushmeta qa_opt: "pushed"',
      '  pushmeta qa_indent: "pushed"',
      '2026-08-29 * "qa-pm-own"',
      '  qa_ctrl: "own"',
      '  qa_recov: "own"',
      '  qa_tag: "own"',
      '  qa_opt: "own"',
      '  qa_indent: "own"',
      "  Expenses:Food:Coffee  1.00 USD",
      "  Assets:Bank:Checking",
      '2026-08-29 * "qa-pm-inh"',
      "  Expenses:Food:Coffee  1.00 USD",
      "  Assets:Bank:Checking",
      "2026-08-29 open Assets:Other USD",
      "2026-08-29 pad Assets:Bank:Checking Equity:Opening",
      '2026-08-29 note Assets:Bank:Checking "qa-pm-note"',
      '2026-08-29 event "location" "Lisbon"',
      "2026-08-29 price EUR 1.10 USD",
      '2026-08-29 document Assets:Bank:Checking "2026-08-29.pdf"',
      '2026-08-29 custom "memo" "ok"',
      "2026-08-30 balance Assets:Bank:Checking  -2.00 USD",
      "popmeta qa_ctrl:",
      "// popmeta qa_recov:",
      "#done popmeta qa_tag:",
      "popmeta qa_opt:",
      "  popmeta qa_indent:",
      "",
    ].join("\n"),
  };
  const keys = ["qa_ctrl", "qa_recov", "qa_tag", "qa_opt", "qa_indent"] as const;
  const parsed = await parseLedgerFiles(combined, "main.bean");
  const ownTxn = parsed.directives.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "qa-pm-own",
  );
  const inhTxn = parsed.directives.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "qa-pm-inh",
  );
  const wantOwn = Object.fromEntries(keys.map((key) => [key, "own"]));
  const wantInh = Object.fromEntries(keys.map((key) => [key, "pushed"]));
  if (JSON.stringify(ownTxn?.meta) !== JSON.stringify(wantOwn)) {
    fail(`recovered/indented own txn meta reads ${JSON.stringify(ownTxn?.meta)}`);
  }
  if (
    JSON.stringify(
      Object.fromEntries(keys.map((key) => [key, inhTxn?.meta?.[key]])),
    ) !== JSON.stringify(wantInh)
  ) {
    fail(`recovered/indented inh txn meta reads ${JSON.stringify(inhTxn?.meta)}`);
  }
  for (const directive of parsed.directives.filter(
    (item) => item.type !== "transaction" && item.date >= "2026-08-29",
  )) {
    if (directive.meta !== undefined) {
      fail(
        `recovered/indented ${directive.type} leaked meta ${JSON.stringify(directive.meta)}`,
      );
    }
  }
  const bqlTxn = await queryLedgerFilesResult(
    combined,
    "main.bean",
    `SELECT DISTINCT narration, ${keys.map((key) => `entry_meta('${key}')`).join(", ")} WHERE narration ~ '^qa-pm-' ORDER BY narration`,
  );
  if (
    bqlTxn.errors.length > 0 ||
    JSON.stringify(bqlTxn.rows) !==
      JSON.stringify([
        ["qa-pm-inh", ...keys.map(() => "pushed")],
        ["qa-pm-own", ...keys.map(() => "own")],
      ])
  ) {
    fail(`recovered/indented BQL txn reads ${JSON.stringify(bqlTxn)}`);
  }
  for (const table of ["#notes", "#events", "#prices", "#balances"] as const) {
    const bqlOther = await queryLedgerFilesResult(
      combined,
      "main.bean",
      `SELECT ${keys.map((key) => `meta('${key}')`).join(", ")} FROM ${table}`,
    );
    if (
      bqlOther.errors.length > 0 ||
      JSON.stringify(bqlOther.rows) !== JSON.stringify([keys.map(() => null)])
    ) {
      fail(`recovered/indented BQL ${table} reads ${JSON.stringify(bqlOther)}`);
    }
  }

  // BOM-prefixed pushmeta in main.bean and in an included file, plus an
  // indented note written straight after a pushmeta.
  const bomCases: ReadonlyArray<readonly [string, Record<string, string>]> = [
    [
      "BOM in main.bean",
      {
        "main.bean": [
          '\uFEFFpushmeta qa_bom: "pushed"',
          ...base,
          '2026-08-29 * "bom-own"',
          '  qa_bom: "own"',
          "  Expenses:Food:Coffee  1.00 USD",
          "  Assets:Bank:Checking",
          '2026-08-29 * "bom-inh"',
          "  Expenses:Food:Coffee  1.00 USD",
          "  Assets:Bank:Checking",
          '2026-08-29 note Assets:Bank:Checking "bom-note"',
          "popmeta qa_bom:",
          "",
        ].join("\n"),
      },
    ],
    [
      "BOM in included file",
      {
        "main.bean": [...base, 'include "sub.bean"', ""].join("\n"),
        "sub.bean": [
          '\uFEFFpushmeta qa_bom: "pushed"',
          '2026-08-29 * "bom-own"',
          '  qa_bom: "own"',
          "  Expenses:Food:Coffee  1.00 USD",
          "  Assets:Bank:Checking",
          '2026-08-29 * "bom-inh"',
          "  Expenses:Food:Coffee  1.00 USD",
          "  Assets:Bank:Checking",
          '2026-08-29 note Assets:Bank:Checking "bom-note"',
          "popmeta qa_bom:",
          "",
        ].join("\n"),
      },
    ],
    [
      "indented note right after pushmeta",
      {
        "main.bean": [
          ...base,
          'pushmeta qa_bom: "pushed"',
          '  2026-08-29 note Assets:Bank:Checking "bom-note"',
          '2026-08-29 * "bom-own"',
          '  qa_bom: "own"',
          "  Expenses:Food:Coffee  1.00 USD",
          "  Assets:Bank:Checking",
          '2026-08-29 * "bom-inh"',
          "  Expenses:Food:Coffee  1.00 USD",
          "  Assets:Bank:Checking",
          "popmeta qa_bom:",
          "",
        ].join("\n"),
      },
    ],
  ];
  for (const [label, files] of bomCases) {
    const snap = await parseLedgerFiles(files, "main.bean");
    const own = snap.directives.find(
      (directive) =>
        directive.type === "transaction" && directive.narration === "bom-own",
    );
    const inh = snap.directives.find(
      (directive) =>
        directive.type === "transaction" && directive.narration === "bom-inh",
    );
    const noteDir = snap.directives.find((directive) => directive.type === "note");
    if (
      own?.meta?.qa_bom !== "own" ||
      inh?.meta?.qa_bom !== "pushed" ||
      noteDir?.meta !== undefined
    ) {
      fail(
        `${label} parse reads ${JSON.stringify({ own: own?.meta, inh: inh?.meta, note: noteDir?.meta })}`,
      );
    }
    const bql = await queryLedgerFilesResult(
      files,
      "main.bean",
      "SELECT DISTINCT narration, entry_meta('qa_bom') WHERE narration ~ '^bom-' ORDER BY narration",
    );
    const bqlNote = await queryLedgerFilesResult(
      files,
      "main.bean",
      "SELECT meta('qa_bom') FROM #notes",
    );
    if (
      bql.errors.length > 0 ||
      JSON.stringify(bql.rows) !==
        JSON.stringify([
          ["bom-inh", "pushed"],
          ["bom-own", "own"],
        ]) ||
      bqlNote.errors.length > 0 ||
      JSON.stringify(bqlNote.rows) !== JSON.stringify([[null]])
    ) {
      fail(`${label} BQL reads ${JSON.stringify({ bql, bqlNote })}`);
    }
  }

  console.log(
    "✓ recovered, indented, and BOM-prefixed pushmeta keep own transaction keys and never leak onto non-transaction directives in parse or BQL (w31-routine/562)",
  );
}

/**
 * Moving entries into a new file that a loaded file's glob `include` already
 * covers (w31-routine/332). The move decided reach on the files the ledger loaded
 * before it, where a file it creates never is, so `include "txns/*.bean"`
 * did not count: `txns/2026.bean` was refused without `includeFrom`, and
 * with it gained a literal include beside the glob, which Beancount reads as
 * `Duplicate filename parsed`. On the live engine the move now previews and
 * commits clean with no new include, with or without `includeFrom`, and the
 * ledger's errors and balances are what they were. A file the glob does not
 * reach as Beancount's glob reads it (a subfolder, a hidden name) still needs
 * `includeFrom`, and gains its include with it.
 */
export async function verifyGlobCoveredEntryMove(): Promise<void> {
  const main = [
    'option "operating_currency" "USD"',
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "2026-01-01 open Equity:Opening USD",
    'include "txns/*.bean"',
    "",
    '2026-07-31 * "Opening"',
    "  Assets:Cash  100.00 USD",
    "  Equity:Opening",
    "",
    TEA,
    "",
    CAKE,
    "",
    "2026-09-01 balance Assets:Cash  77.25 USD",
    "",
  ].join("\n");
  const files: Record<string, string> = {
    "main.bean": main,
    "txns/2025.bean": `${LUNCH}\n`,
  };
  const { factory, commits } = committingRepo(files);
  // Read through a function: the checks below must see each new commit.
  const commitCount = () => commits.length;
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/glob-move", userId: "usr_1" };

  const before = await ledgerState(files);
  if (before.errors.length > 0)
    fail(`the glob fixture has errors: ${JSON.stringify(before.errors)}`);
  const { data } = await journal.getJournal({
    ...params,
    userId: undefined,
    query: { includeSource: true },
  });
  const rows = data as unknown as SourcedRow[];
  const pick = (narration: string) => {
    const row = rows.find((item) => item.narration === narration);
    if (!row?.source) fail(`no source for ${narration}`);
    return { entryHash: row.entry_hash, sha256sum: row.source.sha256sum };
  };
  const entries = [pick("Tea"), pick("Cake")];
  const move = { ...params, entries, toPath: "txns/2026.bean" };

  for (const input of [move, { ...move, includeFrom: "main.bean" }]) {
    const preview = await journal.moveSourceSlices({ ...input, dryRun: true });
    if (preview.includeAdded || preview.validation.newErrors.length !== 0)
      fail(
        `a glob-covered target previews ${JSON.stringify({ includeAdded: preview.includeAdded, validation: preview.validation })}`,
      );
  }
  if (commitCount() !== 0) fail("a preview committed");

  // Beancount's glob reads `*` within one path part and skips hidden names,
  // so these are not covered: refused bare, included with includeFrom.
  for (const toPath of ["txns/2026/q1.bean", "txns/.draft.bean", "other/c.bean"]) {
    const refused = await journal
      .moveSourceSlices({ ...move, toPath, dryRun: true })
      .then(
        () => null,
        (error: Error) => error.message,
      );
    if (!refused?.includes("pass includeFrom"))
      fail(`${toPath} without includeFrom reads ${refused}`);
    const included = await journal.moveSourceSlices({
      ...move,
      toPath,
      includeFrom: "main.bean",
      dryRun: true,
    });
    if (!included.includeAdded || included.validation.newErrors.length !== 0)
      fail(
        `${toPath} with includeFrom previews ${JSON.stringify({ includeAdded: included.includeAdded, validation: included.validation })}`,
      );
  }

  const result = await journal.moveSourceSlices(move);
  if (commitCount() !== 1 || result.includeAdded)
    fail(`expected one commit and no include, got ${JSON.stringify(commits)}`);
  if (
    JSON.stringify([...commits[0]].sort()) !==
    JSON.stringify(["main.bean", "txns/2026.bean"])
  )
    fail(`the commit wrote ${JSON.stringify(commits[0])}`);
  if (files["txns/2026.bean"] !== `${TEA}\n\n${CAKE}\n`)
    fail(`the target holds:\n${files["txns/2026.bean"]}`);
  if (
    files["main.bean"].match(/^include /gmu)?.length !== 1 ||
    ["Tea", "Cake"].some((name) => files["main.bean"].includes(name))
  )
    fail(`main.bean holds:\n${files["main.bean"]}`);
  const after = await ledgerState(files);
  if (JSON.stringify(after) !== JSON.stringify(before))
    fail(
      `the ledger changed: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`,
    );

  console.log(
    "✓ entries move into a new file a glob include already covers with no include added, with or without includeFrom (w31-routine/332)",
  );
}

/**
 * Moving entries into a target file that ends inside open `pushtag`/`pushmeta`
 * scopes (w31-routine/493, Repro A). Appending bare text gave moved entries the
 * target's unpopped tags and metadata, changed their hash and left
 * `movedHashes` dangling. On the live engine, the move pops open scopes before
 * the moved block and re-pushes them after it: moved entries keep their
 * original tags, metadata and hashes, `getContext(movedHashes[0])` resolves to
 * the moved line in `b.bean`, the target's existing scoped entry and pre-existing
 * `P0021`/`P0023` errors remain intact (not masked, none added), and a second
 * move into `b.bean` shares the gap without stacking pop/push pairs.
 */
export async function verifyMoveIntoOpenPushScopes(): Promise<void> {
  const lunch =
    '2026-01-02 * "qa-lunch"\n  Expenses:Food:Coffee 1.00 USD\n  Assets:Cash -1.00 USD';
  const snack =
    '2026-01-04 * "qa-snack"\n  Expenses:Food:Coffee 2.00 USD\n  Assets:Cash -2.00 USD';
  const dinner =
    '2026-01-03 * "qa-workdinner"\n  Expenses:Food:Coffee 3.00 USD\n  Assets:Cash -3.00 USD';
  const files: Record<string, string> = {
    "main.bean": [
      'option "operating_currency" "USD"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food:Coffee USD",
      'include "a.bean"',
      'include "b.bean"',
      "",
    ].join("\n"),
    "a.bean": `${lunch}\n\n${snack}\n`,
    "b.bean": [
      "pushtag #work",
      'pushmeta project: "alpha"',
      "",
      dinner,
      "",
    ].join("\n"),
  };
  const { factory } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/open-target-push", userId: "usr_1" };
  const rows = async () =>
    (
      await journal.getJournal({
        ...params,
        userId: undefined,
        query: { includeSource: true },
      })
    ).data as unknown as ScopedRow[];
  const find = (list: ScopedRow[], narration: string) => {
    const row = list.find((item) => item.narration === narration);
    if (!row?.source) fail(`no source for ${narration}`);
    return row;
  };
  const errorCodes = async () =>
    (await parseLedgerFiles({ ...files }, "main.bean")).errors
      .map((error) => `${error.code}:${error.message}`)
      .sort();

  const beforeErrors = await errorCodes();
  if (beforeErrors.length !== 2)
    fail(`expected 2 pre-existing unpopped errors, got ${JSON.stringify(beforeErrors)}`);
  const beforeRows = await rows();
  const lunchBefore = find(beforeRows, "qa-lunch");
  const snackBefore = find(beforeRows, "qa-snack");
  const moveLunch = {
    ...params,
    entries: [
      {
        entryHash: lunchBefore.entry_hash,
        sha256sum: lunchBefore.source!.sha256sum,
      },
    ],
    toPath: "b.bean",
  };

  const preview = await journal.moveSourceSlices({ ...moveLunch, dryRun: true });
  if (
    preview.validation.errorsBefore !== 2 ||
    preview.validation.errorsAfter !== 2 ||
    preview.validation.newErrors.length !== 0 ||
    JSON.stringify(preview.movedHashes) !== JSON.stringify([lunchBefore.entry_hash])
  )
    fail(`open-target preview reads ${JSON.stringify(preview)}`);

  const result = await journal.moveSourceSlices(moveLunch);
  if (
    result.validation.errorsBefore !== 2 ||
    result.validation.errorsAfter !== 2 ||
    result.validation.newErrors.length !== 0 ||
    JSON.stringify(result.movedHashes) !== JSON.stringify([lunchBefore.entry_hash])
  )
    fail(`open-target move reads ${JSON.stringify(result)}`);

  const afterRows = await rows();
  const lunchAfter = find(afterRows, "qa-lunch");
  const dinnerAfter = find(afterRows, "qa-workdinner");
  if (
    lunchAfter.entry_hash !== lunchBefore.entry_hash ||
    (lunchAfter.tags?.length ?? 0) !== 0 ||
    lunchAfter.meta !== null
  )
    fail(`qa-lunch mutated after move: ${JSON.stringify(lunchAfter)}`);
  if (
    JSON.stringify(dinnerAfter.tags) !== JSON.stringify(["work"]) ||
    dinnerAfter.meta?.project !== "alpha"
  )
    fail(`qa-workdinner lost its scope: ${JSON.stringify(dinnerAfter)}`);
  const ctx = await journal.getContext({
    ...params,
    userId: undefined,
    entryHash: result.movedHashes[0],
  });
  const ctxMeta = (ctx.entry as { meta?: { filename?: string; lineno?: number } })
    .meta;
  if (ctxMeta?.filename !== "b.bean" || ctx.slice !== lunch)
    fail(`movedHashes[0] resolves to ${JSON.stringify({ ctxMeta, slice: ctx.slice })}`);
  if (JSON.stringify(await errorCodes()) !== JSON.stringify(beforeErrors))
    fail(`unpopped push errors changed: ${JSON.stringify(await errorCodes())}`);

  // Moving a second entry shares the isolated gap rather than stacking pop/push pairs.
  const second = await journal.moveSourceSlices({
    ...params,
    entries: [
      {
        entryHash: snackBefore.entry_hash,
        sha256sum: snackBefore.source!.sha256sum,
      },
    ],
    toPath: "b.bean",
  });
  const popCount = (files["b.bean"].match(/^poptag #work$/gmu) ?? []).length;
  if (
    popCount !== 1 ||
    second.validation.newErrors.length !== 0 ||
    JSON.stringify(second.movedHashes) !== JSON.stringify([snackBefore.entry_hash])
  )
    fail(`second move into open-scope target failed: popCount=${popCount}, ${JSON.stringify(second)}`);
  const snackAfter = find(await rows(), "qa-snack");
  if ((snackAfter.tags?.length ?? 0) !== 0 || snackAfter.meta !== null)
    fail(`qa-snack mutated on second move: ${JSON.stringify(snackAfter)}`);

  console.log(
    "✓ moving entries into a target with open pushtag/pushmeta keeps moved entries unchanged and preserves the target's scope and errors (w31-routine/493)",
  );
}

/**
 * Moving one of two identical twins into the other twin's file (w31-routine/493,
 * Repro B). Appending `t1.bean`'s twin (`<hash>`) to `t2.bean` places it after
 * `t2.bean`'s existing twin (`<hash>:1`), swapping their occurrence suffixes
 * even though the moved entry's text did not change. On the live engine,
 * `movedHashes` resolves post-move hashes unconditionally on both preview and
 * commit, returning `<hash>:1` so `getContext(movedHashes[0])` lands on the
 * moved entry at `t2.bean:5` rather than the unmoved twin at `t2.bean:1`.
 */
export async function verifyDuplicateTwinEntryMove(): Promise<void> {
  const twin =
    '2026-01-02 * "qa-twin"\n  Expenses:Food:Coffee 1.00 USD\n  Assets:Bank:Checking -1.00 USD';
  const files: Record<string, string> = {
    "main.bean": [
      'option "operating_currency" "USD"',
      "2026-01-01 open Assets:Bank:Checking USD",
      "2026-01-01 open Expenses:Food:Coffee USD",
      'include "t1.bean"',
      'include "t2.bean"',
      'include "t3.bean"',
      "",
    ].join("\n"),
    "t1.bean": `${twin}\n`,
    "t2.bean": `${twin}\n`,
    "t3.bean": "; empty\n",
  };
  const { factory } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/twin-move", userId: "usr_1" };

  const before = await ledgerState(files);
  if (before.errors.length > 0)
    fail(`the twin fixture has errors: ${JSON.stringify(before.errors)}`);

  const { data } = await journal.getJournal({
    ...params,
    userId: undefined,
    query: { includeSource: true },
  });
  const twins = (data as unknown as SourcedRow[]).filter(
    (item) => item.narration === "qa-twin",
  );
  const first = twins.find((item) => !item.entry_hash.includes(":"));
  const second = twins.find((item) => item.entry_hash.endsWith(":1"));
  if (!first?.source || !second?.source)
    fail(`expected two twins, got ${JSON.stringify(twins)}`);

  // First check moving t1.bean's twin into empty t3.bean (after t2.bean in
  // include order): dryRun already reports the swapped `<hash>:1`.
  const dryToEmpty = await journal.moveSourceSlices({
    ...params,
    entries: [{ entryHash: first.entry_hash, sha256sum: first.source.sha256sum }],
    toPath: "t3.bean",
    dryRun: true,
  });
  if (JSON.stringify(dryToEmpty.movedHashes) !== JSON.stringify([second.entry_hash]))
    fail(`dryRun to t3.bean reported ${JSON.stringify(dryToEmpty.movedHashes)}`);

  // Now preview and commit moving t1.bean's twin into t2.bean (Repro B).
  const move = {
    ...params,
    entries: [{ entryHash: first.entry_hash, sha256sum: first.source.sha256sum }],
    toPath: "t2.bean",
  };
  const preview = await journal.moveSourceSlices({ ...move, dryRun: true });
  if (
    preview.validation.errorsAfter !== 0 ||
    JSON.stringify(preview.movedHashes) !== JSON.stringify([second.entry_hash])
  )
    fail(`twin preview reads ${JSON.stringify(preview)}`);

  const result = await journal.moveSourceSlices(move);
  if (
    result.validation.errorsAfter !== 0 ||
    JSON.stringify(result.movedHashes) !== JSON.stringify([second.entry_hash])
  )
    fail(`twin commit reads ${JSON.stringify(result)}`);

  const movedContext = await journal.getContext({
    ...params,
    userId: undefined,
    entryHash: result.movedHashes[0],
  });
  const movedMeta = (
    movedContext.entry as { meta?: { filename?: string; lineno?: number } }
  ).meta;
  if (movedMeta?.filename !== "t2.bean" || movedMeta?.lineno !== 5)
    fail(`movedHashes[0] resolves to ${JSON.stringify(movedMeta)}, expected t2.bean:5`);

  const unmovedContext = await journal.getContext({
    ...params,
    userId: undefined,
    entryHash: first.entry_hash,
  });
  const unmovedMeta = (
    unmovedContext.entry as { meta?: { filename?: string; lineno?: number } }
  ).meta;
  if (unmovedMeta?.filename !== "t2.bean" || unmovedMeta?.lineno !== 1)
    fail(`unmoved twin resolves to ${JSON.stringify(unmovedMeta)}, expected t2.bean:1`);

  const after = await ledgerState(files);
  if (JSON.stringify(after) !== JSON.stringify(before))
    fail(`twin move changed ledger state: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);

  console.log(
    "✓ moving a duplicate twin across files returns its post-move hash at its new line on both preview and commit (w31-routine/493)",
  );
}
