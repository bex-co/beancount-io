/**
 * The account journal's default `with_children`, on the live engine through
 * the real service (w31-routine/426). Omitted, it ignored the ledger's
 * `account-journal-include-children` Fava option and listed every
 * sub-account's entries. The counts are Fava 1.31's
 * (`FavaLedger.account_journal`, which `get_account_report` calls with that
 * option) for the same text: 6 with children (three opens, three
 * transactions), 0 without.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { singleFileRepoFactory } from "./single-file-repo";

/** `Expenses:Food` is never opened: every entry is a sub-account's. */
const repro = (option: string) =>
  [
    'option "operating_currency" "USD"',
    option,
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food:Groceries USD",
    "2026-01-01 open Expenses:Food:Restaurants USD",
    "2026-01-01 open Expenses:Food:Coffee USD",
    "",
    '2026-01-05 * "Market"',
    "  Expenses:Food:Groceries  40.00 USD",
    "  Assets:Cash",
    "",
    '2026-01-06 * "Diner"',
    "  Expenses:Food:Restaurants  25.00 USD",
    "  Assets:Cash",
    "",
    '2026-01-07 * "Cafe"',
    "  Expenses:Food:Coffee  4.50 USD",
    "  Assets:Cash",
    "",
  ].join("\n");
const option = (value: string) =>
  `2026-01-01 custom "fava-option" "account-journal-include-children" "${value}"`;

export async function verifyAccountJournalIncludeChildren(): Promise<void> {
  const cases: Array<[string, string, boolean | undefined, number, boolean]> = [
    // [name, option line, with_children, Fava's count, applied value]
    ["false", option("false"), undefined, 0, false],
    ["true", option("true"), undefined, 6, true],
    ["absent", "", undefined, 6, true],
    ["false-overridden", option("false"), true, 6, true],
    ["true-overridden", option("true"), false, 0, false],
  ];
  for (const [name, line, withChildren, total, applied] of cases) {
    const journal = new LedgerJournalService(
      singleFileRepoFactory(repro(line)) as never,
      {} as never,
    );
    const result = await journal.getAccountJournal({
      ledgerId: `synthetic/include-children-${name}`,
      userId: undefined,
      query: {
        account: "Expenses:Food",
        ...(withChildren === undefined ? {} : { with_children: withChildren }),
      },
    });
    deepStrictEqual(
      { total: result.total, with_children: result.with_children },
      { total, with_children: applied },
      `account journal with_children (w31-routine/426): ${name} answers Fava 1.31's ${total} entries`,
    );
  }
  console.log(
    "✓ an omitted account-journal with_children follows the ledger's account-journal-include-children option; an explicit one wins (w31-routine/426)",
  );
}
