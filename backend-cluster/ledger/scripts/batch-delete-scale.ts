/**
 * A 1,000-entry batch delete on a 1,000-entry ledger (w1/237), on the live
 * engine through the real journal service. Each entry used to be located
 * with its own full-ledger parse (about 65 ms apiece) and the file hashed
 * twice more per entry, so the batch took 90 s, overran the write deadline,
 * committed, and told its caller to retry. The dry run runs every check the
 * commit does; it must name every entry, in time that grows with the batch.
 *
 * It is timed through `grown` against the dry run of a sixteenth of the
 * entries on a ledger of a sixteenth of them: work per entry grows about 16
 * times, a parse or a hash of the file per entry about 256 times. The batch
 * previews in about 0.2 s on a laptop, where locating each entry in turn took
 * 4.3 s on this fixture; a wall-clock budget did not hold, as CI takes about
 * three times as long as a laptop, and a loaded machine longer still.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { sliceSha256 } from "@/foundation/rustledger";
import { CALLS, grown, SCALE } from "@/foundation/rustledger/__tests__/growth";
import { singleFileRepoFactory } from "./single-file-repo";

const N = 1000;

const block = (i: number) =>
  [
    `2026-03-04 * "QA batch ${i}"`,
    "  Expenses:Food  1.00 USD",
    "  Assets:Cash",
  ].join("\n");

let ledgers = 0;

/**
 * A dry run deleting each of an `n`-entry ledger's entries, read and ready to
 * run. Each ledger ends in a comment of its own, so no run is answered from
 * the parses the service keeps of another.
 */
async function batchOf(n: number) {
  ledgers += 1;
  const source = [
    "2026-01-01 open Expenses:Food USD",
    "2026-01-01 open Assets:Cash USD",
    "",
    ...Array.from({ length: n }, (_, i) => `${block(i)}\n`),
    `; ledger ${ledgers}\n`,
  ].join("\n");
  const journal = new LedgerJournalService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const params = { ledgerId: `synthetic/batch-delete-${ledgers}`, userId: "usr_1" };
  type JournalRow = {
    directive_type: string;
    entry_hash: string;
    narration: string;
  };
  const firstPage = (await journal.getJournal({
    ...params,
    userId: undefined,
    query: { limit: n, offset: 0 },
  })) as unknown as { data: JournalRow[] };
  const secondPage = (await journal.getJournal({
    ...params,
    userId: undefined,
    query: { limit: 10, offset: n },
  })) as unknown as { data: JournalRow[] };
  const data = [...firstPage.data, ...secondPage.data];
  const entries = data
    .filter((row) => row.directive_type === "Transaction")
    .map((row) => ({
      entryHash: row.entry_hash,
      sha256sum: sliceSha256(block(Number(row.narration.split(" ").at(-1)))),
    }));
  if (entries.length !== n) {
    throw new Error(`expected ${n} transactions, got ${entries.length}`);
  }
  return () =>
    journal.deleteMultiSourceSlices({ ...params, entries, dryRun: true });
}

/** `count` batches of `n` entries, each run once, in turn. */
async function batches(n: number, count: number) {
  const runs: Awaited<ReturnType<typeof batchOf>>[] = [];
  for (let run = 0; run < count; run += 1) runs.push(await batchOf(n));
  return () => runs.shift()!();
}

export async function verifyBatchDeleteScale(): Promise<void> {
  // A batch for each call `grown` may make of each size.
  const { value: result, ms, limit } = await grown(
    await batches(Math.floor(N / SCALE), CALLS.small),
    await batches(N, CALLS.large),
  );
  if (result.deletedHashes.length !== N) {
    throw new Error(
      `a ${N}-entry batch delete named ${result.deletedHashes.length} entries`,
    );
  }
  if (ms >= limit) {
    throw new Error(
      `a ${N}-entry batch delete dry run took ${ms.toFixed(0)} ms (64 times a sixteenth of the batch: ${limit.toFixed(0)} ms)`,
    );
  }
  console.log(
    `✓ a ${N}-entry batch delete previews in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms (64 times a sixteenth of the batch), one parse for the batch (w1/237)`,
  );
}
