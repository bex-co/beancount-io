/**
 * Where each Account Last Entries row leads, on the live engine
 * (w3-routine/684). Fava 1.31's Statistics links an account's last-entry date
 * to that entry's context; the read returned only the date, so the dashboard
 * had nothing to link. Its `entry_hash` is now the entry's ID, which the entry
 * page opens through `getContext`.
 *
 * The expected entries are Fava 1.31's `ledger.accounts[account].last_entry`
 * on the same text, resolved with `get_entry` to their source line: a
 * transaction after a balance written later on the same day, the second of two
 * identical coffees, a note, a balance after a pad, an account with nothing but
 * its Open, and no row for a closed account. MCP, REST and GraphQL read this
 * service. Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { singleFileRepoFactory } from "./single-file-repo";

const SOURCE = [
  'option "operating_currency" "USD"',
  "",
  "2024-01-01 open Assets:Cash USD",
  "2024-01-01 open Assets:Bank USD",
  "2024-01-01 open Assets:Old USD",
  "2024-01-01 open Assets:Padded USD",
  "2024-01-01 open Assets:Idle USD",
  "2024-01-01 open Liabilities:Card USD",
  "2024-01-01 open Expenses:Food USD",
  "2024-01-01 open Equity:Opening USD",
  "",
  '2024-01-05 * "Grocer" "Weekly shop"',
  "  Assets:Cash  -20.00 USD",
  "  Expenses:Food",
  "",
  '2024-01-10 * "Cafe" "Last cash purchase"',
  "  Expenses:Food  4.00 USD",
  "  Assets:Cash",
  "",
  "2024-01-10 balance Assets:Cash -20.00 USD",
  "",
  '2024-01-12 * "Coffee"',
  "  Expenses:Food  3.00 USD",
  "  Assets:Bank",
  "",
  '2024-01-12 * "Coffee"',
  "  Expenses:Food  3.00 USD",
  "  Assets:Bank",
  "",
  '2024-01-15 * "Lunch"',
  "  Expenses:Food  12.00 USD",
  "  Liabilities:Card",
  "",
  '2024-01-20 note Liabilities:Card "Called about a disputed charge"',
  "",
  '2024-01-15 * "Move"',
  "  Assets:Old  -1.00 USD",
  "  Expenses:Food",
  "2024-02-01 close Assets:Old",
  "",
  "2024-01-02 pad Assets:Padded Equity:Opening",
  "2024-01-03 balance Assets:Padded 100.00 USD",
  "",
].join("\n");

export async function verifyLastEntryLinks(): Promise<void> {
  const params = { ledgerId: "synthetic/last-entry-links", userId: undefined };
  const data = new LedgerDataService(
    singleFileRepoFactory(SOURCE) as never,
    {} as never,
  );
  const journal = new LedgerJournalService(
    singleFileRepoFactory(SOURCE) as never,
    {} as never,
  );

  const rows = await data.getAccountLastEntries(params);
  const opened = await Promise.all(
    rows.map(async (row) => {
      const { entry } = await journal.getContext({
        ...params,
        entryHash: row.entry_hash ?? "",
      });
      const meta = entry.meta as { lineno?: number };
      return [row.account, row.date, entry.directive_type, meta.lineno];
    }),
  );

  deepStrictEqual(
    opened.sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    [
      ["Assets:Bank", "2024-01-12", "Transaction", 26],
      ["Assets:Cash", "2024-01-10", "Transaction", 16],
      ["Assets:Idle", "2024-01-01", "Open", 7],
      ["Assets:Padded", "2024-01-03", "Balance", 42],
      ["Liabilities:Card", "2024-01-20", "Note", 34],
    ],
    "each last entry opens the entry Fava 1.31 names (w3-routine/684)",
  );
  console.log(
    "✓ each Account Last Entries row opens the entry Fava 1.31 names as the account's last (w3-routine/684)",
  );
}
