/**
 * An entry of a file saved with Windows (CRLF) line endings, edited from the
 * text a read serves, on the live engine through the real journal service
 * over an in-memory repository that commits (w31-routine/346). A read serves the
 * block split on `\n`, so its last line keeps its `\r`. Sent back as served,
 * that text was stored `\r\r\n`: the entry's own text was not a no-op, the
 * engine read the stray `\r` as a parse error, and every edit an agent made of
 * it was refused. MCP, REST and GraphQL all edit through this service.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { sliceSha256 } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";

const COFFEE = [
  '2026-08-30 * "qa" "crlf coffee"',
  "  Expenses:Food:Coffee  4.50 USD",
  "  Assets:Cash",
].join("\r\n");

function fail(message: string): never {
  throw new Error(`served CRLF source: ${message}`);
}

type SourcedRow = {
  entry_hash: string;
  narration?: string;
  account?: string;
  source?: { text: string; sha256sum: string } | null;
};

/** Every line ends `\r\n`, and no `\r` stands anywhere else. */
function isCleanCrlf(text: string): boolean {
  return !/\r(?!\n)|(?<!\r)\n/u.test(text);
}

export async function verifyServedCrlfSource(): Promise<void> {
  // The transaction ends the file, with no newline after its last line.
  const original = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food:Coffee USD",
    "",
    "2026-08-01 open Assets:Bank",
    "",
    COFFEE,
  ].join("\r\n");
  const files: Record<string, string> = { "main.bean": original };
  const { factory, commits } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/crlf-source", userId: "usr_1" };
  const readRows = async () =>
    (
      await journal.getJournal({
        ...params,
        userId: undefined,
        query: { includeSource: true, limit: 100 },
      })
    ).data as unknown as SourcedRow[];

  const rows = await readRows();
  if (rows.length !== 4) fail(`the journal lists ${rows.length} entries`);
  for (const row of rows) {
    const { entry_hash: entryHash, source } = row;
    const name = row.narration ?? row.account;
    if (!source) fail(`${name} has no source`);
    // Each line but the file's last keeps the CR of its CRLF.
    if (name !== "crlf coffee" && !source.text.endsWith("\r"))
      fail(`${name} is served as ${JSON.stringify(source.text)}`);
    const context = await journal.getContext({
      ...params,
      userId: undefined,
      entryHash,
    });
    if (context.slice !== source.text) fail(`${name}'s context differs`);
    for (const dryRun of [true, false]) {
      const same = await journal.updateSourceSlice({
        ...params,
        entryHash,
        sha256sum: source.sha256sum,
        newContent: source.text,
        dryRun,
      });
      if (
        !same.unchanged ||
        same.newSha256sum !== source.sha256sum ||
        same.validation.newErrors.length !== 0 ||
        commits.length !== 0
      ) {
        fail(`${name} resent as served answered ${JSON.stringify(same)}`);
      }
    }
  }
  if (files["main.bean"] !== original) fail("a resend changed the file");
  console.log(
    "✓ every entry of a CRLF file, resent as a read serves it, is unchanged and writes nothing (w31-routine/346)",
  );

  // An edit of the served text, as an agent makes it.
  for (const [find, from, to] of [
    [(row: SourcedRow) => row.account === "Assets:Bank", "Bank", "Bank USD"],
    [(row: SourcedRow) => row.narration === "crlf coffee", "4.50", "4.75"],
  ] as const) {
    const row = (await readRows()).find(find);
    if (!row?.source) fail(`no source to edit ${from}`);
    const before = commits.length;
    const edited = await journal.updateSourceSlice({
      ...params,
      entryHash: row.entry_hash,
      sha256sum: row.source.sha256sum,
      newContent: row.source.text.replace(from, to),
    });
    const after = (await readRows()).find(
      (item) => item.entry_hash === edited.newEntryHash,
    );
    if (
      edited.unchanged ||
      commits.length !== before + 1 ||
      edited.validation.newErrors.length !== 0 ||
      after?.source?.sha256sum !== edited.newSha256sum ||
      after.source.sha256sum !== sliceSha256(after.source.text)
    ) {
      fail(`the edit of ${from} answered ${JSON.stringify(edited)}`);
    }
  }
  const expected = original
    .replace("Assets:Bank", "Assets:Bank USD")
    .replace("4.50", "4.75");
  if (files["main.bean"] !== expected || !isCleanCrlf(files["main.bean"]))
    fail(`the edits wrote ${JSON.stringify(files["main.bean"])}`);
  console.log(
    "✓ an edit of a CRLF entry's served text stores CRLF lines with no stray CR, under the checksum the next read serves (w31-routine/346)",
  );
}
