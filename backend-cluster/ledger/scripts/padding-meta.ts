/**
 * A padding transaction's metadata on the live engine (w31-routine/350). Stock's pad
 * plugin builds each padding transaction with `active_pad.meta.copy()` and
 * gives its postings the meta of the balance that drew it; Fava 1.31 reads
 * and filters both. The engine's padding has none, so the journal row of the
 * padding read `meta: null`, a `memo:` filter found the pad but not its
 * padding, and BQL `entry_meta('memo')` was NULL on the padding postings.
 *
 * The expected answers are stock bean-query 3.2.3's (beanquery 0.2.0) and
 * Fava 1.31's on the same file. MCP, REST and GraphQL read these services.
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { buildEntryIdMap, parseLedgerFiles } from "@/foundation/rustledger";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { singleFileRepoFactory } from "./single-file-repo";

const SOURCE = [
  "2026-01-01 open Equity:Opening-Balances",
  "2026-08-30 open Assets:Padded USD",
  "2026-08-30 pad Assets:Padded Equity:Opening-Balances",
  '  memo: "opening from statement"',
  '  ref: "00123"',
  "  fee: 2.50 USD",
  "2026-08-31 balance Assets:Padded 10.00 USD",
  '  statement: "aug"',
  "",
].join("\n");

export async function verifyPaddingMeta(): Promise<void> {
  const params = { ledgerId: "synthetic/padding-meta", userId: undefined };
  const journal = new LedgerJournalService(
    singleFileRepoFactory(SOURCE) as never,
    {} as never,
  );
  const shell = new LedgerShellService(
    singleFileRepoFactory(SOURCE) as never,
    {} as never,
  );
  const { directives } = await parseLedgerFiles(
    { "main.bean": SOURCE },
    "main.bean",
  );
  const padding = directives.find(
    (directive) => directive.type === "transaction" && directive.flag === "P",
  );
  const context = await journal.getContext({
    ...params,
    entryHash: buildEntryIdMap(directives).get(padding!) as string,
  });
  const row = (
    await journal.getJournal({
      ...params,
      query: { account: "Assets:Padded", limit: 10 },
    })
  ).data.find((item) => item.flag === "P");
  const filtered = await journal.getJournal({
    ...params,
    query: { filter: 'memo:"opening from"', limit: 10 },
  });
  const bql = await shell.queryShell({
    ...params,
    query:
      "SELECT account, entry_meta('memo') AS memo, entry_meta('ref') AS ref, entry_meta('fee') AS fee, meta('statement') AS statement WHERE flag = 'P' ORDER BY account",
  });

  deepStrictEqual(
    {
      row: [
        row?.meta,
        (row?.postings as { meta: unknown }[]).map((posting) => posting.meta),
      ],
      filtered: filtered.data.map((item) => item.directive_type).sort(),
      context: context.entry.meta,
      bql: bql.table?.rows,
    },
    {
      row: [
        { memo: "opening from statement", ref: "00123", fee: "2.50 USD" },
        [{ statement: "aug" }, { statement: "aug" }],
      ],
      filtered: ["Pad", "Transaction"],
      context: {
        memo: "opening from statement",
        ref: "00123",
        fee: "2.50 USD",
        filename: "main.bean",
        lineno: 3,
      },
      bql: [
        [
          "Assets:Padded",
          "opening from statement",
          "00123",
          { USD: "2.50" },
          "aug",
        ],
        [
          "Equity:Opening-Balances",
          "opening from statement",
          "00123",
          { USD: "2.50" },
          "aug",
        ],
      ],
    },
    "a padding transaction carries its pad's and its balance's metadata, as in stock (w31-routine/350)",
  );
  console.log(
    "✓ a padding transaction carries its pad's metadata, its postings the balance's (w31-routine/350)",
  );
}
