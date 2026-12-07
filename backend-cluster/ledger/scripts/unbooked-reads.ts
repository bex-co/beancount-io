/**
 * The account and statistics reads over a sale that failed booking, on the
 * live engine through the worker pool (w31-routine/312). Stock keeps such a sale with
 * no postings, and leaves out a lunch it refuses before booking. The account
 * page, interval totals, last entries, postings per account and the Accounts
 * page still counted every posting the sale was written with: cash read
 * 649.75 USD where the trial balance, BQL and Fava read 49.75.
 *
 * The expected values are Fava 1.31's on the same text (BQL `count(account)`
 * for the Accounts page's posting counts, which Fava does not serve). With a
 * `time` window the account journal opened on cash and broker balances that
 * counted the sale (w31-routine/376).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { singleFileRepoFactory } from "./single-file-repo";

const IDS = { ledgerId: "synthetic/unbooked-reads", userId: undefined };

const LEDGER = [
  'option "operating_currency" "USD"',
  "",
  "2026-08-01 open Assets:Cash",
  "2026-08-01 open Assets:Broker",
  "2026-08-01 open Equity:Opening-Balances",
  "2026-08-01 open Income:Gains",
  "2026-08-01 open Expenses:Fees",
  "2026-08-01 open Expenses:Food",
  "",
  '2026-08-02 * "Fund"',
  "  Assets:Cash  139.75 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-08-29 * "Lunch"',
  "  Expenses:Food  90.00 USD",
  "  Assets:Cash",
  "",
  '2026-08-30 * "Buy"',
  "  Assets:Broker  10 QAVTIR {100.00 USD}",
  "  Equity:Opening-Balances  -1000.00 USD",
  "",
  '2026-09-02 * "Unbooked sale"',
  "  Assets:Broker  -5 QAVTIR {101.00 USD} @ 120.00 USD",
  "  Assets:Cash  600.00 USD",
  "  Expenses:Fees  10.00 USD",
  "  Income:Gains",
  "",
  '2026-09-03 * "Refused lunch"',
  "  Expenses:Food",
  "  Assets:Cash",
  "",
].join("\n");

const usd = (number: string) => ({ USD: number });
const dated = (rows: { date: string; balance: Record<string, string> }[]) =>
  rows.map(({ date, balance }) => [date, balance]);

export async function verifyUnbookedReads(): Promise<void> {
  const factory = singleFileRepoFactory(LEDGER) as never;
  const data = new LedgerDataService(factory, {} as never);
  const finance = new LedgerFinanceService(factory, {} as never);
  const accounts = new LedgerAccountService(factory, {} as never);
  const fava = (read: string) =>
    `${read} reads the sale as stock keeps it, as Fava 1.31 does (w31-routine/312)`;

  const report = await data.getAccountReport({
    ...IDS,
    accountName: "Assets:Cash",
    interval: "month",
  });
  deepStrictEqual(
    dated(report.linechart_data),
    [
      ["2026-08-02", usd("139.75")],
      ["2026-08-29", usd("49.75")],
    ],
    fava("the account page's line chart"),
  );
  deepStrictEqual(
    dated(report.interval_totals_data),
    [
      ["2026-08-31", usd("49.75")],
      ["2026-09-30", {}],
    ],
    fava("the account page's interval changes"),
  );
  deepStrictEqual(
    report.account_balance_data.at(-1),
    { date: "2026-09-30", balance: usd("49.75") },
    fava("the account page's interval balances"),
  );

  const expenses = [
    ["2026-08-31", usd("90.00")],
    ["2026-09-30", {}],
  ];
  deepStrictEqual(
    dated(
      await data.getIntervalTotals({
        ...IDS,
        accountName: "Expenses",
        interval: "month",
      }),
    ),
    expenses,
    fava("interval-totals"),
  );
  deepStrictEqual(
    dated(
      (await finance.getIncomeStatement({ ...IDS, interval: "month" }))
        .expenses_data,
    ),
    expenses,
    fava("the income statement's expenses"),
  );

  deepStrictEqual(
    // Fava's last-entry hash is its own (meta-inclusive), so only the rows
    // are compared; `last-entry-links.ts` checks where `entry_hash` leads.
    (await data.getAccountLastEntries(IDS))
      .map(({ account, date, balance }) => ({ account, date, balance }))
      .sort((a, b) => a.account.localeCompare(b.account)),
    [
      { account: "Assets:Broker", date: "2026-08-30", balance: { QAVTIR: "10" } },
      { account: "Assets:Cash", date: "2026-08-29", balance: usd("49.75") },
    ],
    fava("account-last-entries"),
  );
  deepStrictEqual(
    await data.getPostingsPerAccount(IDS),
    [
      { account: "Assets:Broker", count: 1 },
      { account: "Assets:Cash", count: 2 },
      { account: "Equity:Opening-Balances", count: 2 },
      { account: "Expenses:Food", count: 1 },
    ],
    fava("postings-per-account"),
  );
  deepStrictEqual(
    (await data.getEntriesCountPerType(IDS)).find(
      (row) => row.type === "Transaction",
    )?.number,
    4,
    fava("entries-count-per-type"),
  );

  const directives = await accounts.getAccountDirectives(
    "synthetic",
    "unbooked-reads",
  );
  deepStrictEqual(
    ["Assets:Broker", "Assets:Cash"].map((account) => {
      const item = directives.find((row) => row.account === account);
      return [account, item?.balance, item?.entryCount];
    }),
    [
      ["Assets:Broker", { QAVTIR: "10" }, 1],
      ["Assets:Cash", usd("49.75"), 2],
    ],
    fava("account-directives"),
  );

  // A window opens on the balances without the sale. Inside its month the
  // hosted journal also lists it and the refused lunch, on purpose, at the
  // balance as it stood; Fava lists neither (w31-routine/376).
  const journal = new LedgerJournalService(factory, {} as never);
  const balances = async (account: string, conversion: string, time: string) =>
    (
      await journal.getAccountJournal({
        ...IDS,
        query: { account, conversion, time },
      })
    ).items
      .map((row) => [
        (row.entry as { not_booked?: boolean }).not_booked === true,
        row.balance,
      ])
      .reverse();
  const windowed = (read: string) =>
    `${read} opens on the balance without the sale, as Fava 1.31 does (w31-routine/376)`;
  deepStrictEqual(
    await balances("Assets:Cash", "units", "2026-10"),
    [
      [false, {}],
      [false, usd("49.75")],
    ],
    windowed("the cash journal after the sale's month"),
  );
  deepStrictEqual(
    await balances("Assets:Cash", "units", "2026-09"),
    [
      [false, {}],
      [false, usd("49.75")],
      [true, usd("49.75")],
      [true, usd("49.75")],
    ],
    windowed("the cash journal of the sale's month"),
  );
  deepStrictEqual(
    [
      await balances("Assets:Broker", "units", "2026-10"),
      await balances("Assets:Broker", "at_cost", "2026-10"),
    ],
    [
      [
        [false, {}],
        [false, { QAVTIR: "10" }],
      ],
      [
        [false, {}],
        [false, usd("1000.00")],
      ],
    ],
    windowed("the broker journal after the sale's month"),
  );

  console.log(
    "✓ the account page, interval totals, last entries, posting counts and a windowed account journal read a sale that failed booking as stock keeps it (w31-routine/312, w31-routine/376)",
  );
}
