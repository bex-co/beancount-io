/**
 * An entry edited, under allowInvalid, to dated text the engine does not read
 * as an entry, on the live engine through the real journal service over an
 * in-memory repository that commits (w31-routine/636). `balance … 49.75 usd`
 * is an invalid token, so the line is dropped and the ledger holds no entry
 * there. The result named the request's hash as the new one, and that hash
 * answered NOT_FOUND to the next edit. MCP, REST and GraphQL all edit through
 * this service.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { committingRepo } from "./entry-move";

const BALANCE = "2026-08-29 balance Assets:Cash  49.75 USD";

function fail(message: string): never {
  throw new Error(`edit to no entry: ${message}`);
}

type SourcedRow = {
  entry_hash: string;
  source?: { text: string; sha256sum: string } | null;
};

export async function verifyEditToNoEntry(): Promise<void> {
  const files: Record<string, string> = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Income:Tips USD",
      "",
      '2026-08-01 * "tips"',
      "  Assets:Cash   49.75 USD",
      "  Income:Tips",
      "",
      BALANCE,
      "",
    ].join("\n"),
  };
  const { factory, commits } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/edit-to-no-entry", userId: "usr_1" };
  const balanceRow = async () =>
    (
      (
        await journal.getJournal({
          ...params,
          userId: undefined,
          query: { includeSource: true, limit: 100 },
        })
      ).data as unknown as SourcedRow[]
    ).find((row) => row.source?.text === BALANCE);

  // A failing balance is still an entry: its new hash resolves.
  const before = await balanceRow();
  if (!before?.source) fail("the journal lists no balance");
  const failing = await journal.updateSourceSlice({
    ...params,
    entryHash: before.entry_hash,
    sha256sum: before.source.sha256sum,
    newContent: BALANCE.replace("49.75", "48.75"),
    allowInvalid: true,
    dryRun: true,
  });
  if (
    failing.newEntryHash === null ||
    failing.newEntryHash === before.entry_hash ||
    failing.validation.newErrors.length !== 1
  ) {
    fail(`a failing balance answered ${JSON.stringify(failing)}`);
  }

  const unread = BALANCE.replace("USD", "usd");
  for (const dryRun of [true, false]) {
    const edited = await journal.updateSourceSlice({
      ...params,
      entryHash: before.entry_hash,
      sha256sum: before.source.sha256sum,
      newContent: unread,
      allowInvalid: true,
      dryRun,
    });
    if (
      edited.newEntryHash !== null ||
      edited.entryHash !== null ||
      edited.unchanged ||
      !edited.validation.newErrors.some((error) =>
        error.message.includes("usd"),
      ) ||
      commits.length !== (dryRun ? 0 : 1)
    ) {
      fail(`dry run ${dryRun} answered ${JSON.stringify(edited)}`);
    }
  }
  if (!files["main.bean"].includes(unread))
    fail(`the commit wrote ${JSON.stringify(files["main.bean"])}`);
  // What the null stands for: the ledger lists no balance, and the old hash
  // names nothing.
  if ((await balanceRow()) !== undefined) fail("a balance is still listed");
  await journal
    .getContext({ ...params, userId: undefined, entryHash: before.entry_hash })
    .then(
      () => fail(`${before.entry_hash} still resolves`),
      () => undefined,
    );
  console.log(
    "✓ an edit to text the engine reads as no entry answers newEntryHash null, on a preview and a commit, while a failing balance keeps a hash (w31-routine/636)",
  );
}
