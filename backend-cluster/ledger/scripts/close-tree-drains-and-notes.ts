/**
 * Two close_tree leftovers of w31-routine/310, on the live engine through the real
 * services (w31-routine/311). Stock's `check_drained` runs over the entries the
 * plugins before it left: declared after `close_tree`, it never sees a
 * parent's close close_tree dropped, so it writes no zero balance there. And
 * declared after `auto_accounts`, close_tree closes a child only a note
 * names along with its parent. The engine drained the dropped close, and
 * closed no such child, so the journal, entry counts, account lists and
 * BQL differed. The expected entries and errors are `bean-check` 3.2.3's
 * (and `bean-query`'s) on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { queryLedgerFilesResult } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";
import { reported } from "./plugin-order";

const plugins = (...names: string[]) =>
  names.map((name) => `plugin "beancount.plugins.${name}"`);

/** A deposit into a parent nothing opens, left in at its close. */
const DEPOSIT = [
  "2025-01-01 open Assets:Bank:Checking",
  "2025-01-01 open Equity:Opening",
  '2025-02-01 * "Deposit"',
  "  Assets:Bank  10 USD",
  "  Equity:Opening",
  "2025-06-30 close Assets:Bank",
];

function fail(message: string): never {
  throw new Error(`close_tree drains and notes: ${message}`);
}

function same(what: string, found: unknown, expected: unknown) {
  try {
    deepStrictEqual(found, expected);
  } catch {
    fail(`${what}: ${JSON.stringify(found)}, not ${JSON.stringify(expected)}`);
  }
}

/** What each read shows of the balances and closes over `lines`. */
async function reads(name: string, lines: string[]) {
  const text = ['option "operating_currency" "USD"', ...lines].join("\n");
  const files = { "main.bean": text };
  const { factory } = committingRepo(files);
  const params = { ledgerId: `synthetic/${name}`, userId: undefined };
  const data = new LedgerDataService(factory as never, {} as never);
  const accounts = new LedgerAccountService(factory as never, {} as never);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const counts = await data.getEntriesCountPerType(params as never);
  const rows = (await journal.getJournal(params)).data;
  const query = async (bql: string) =>
    (await queryLedgerFilesResult(files, "main.bean", bql)).rows.map((row) =>
      row.map(String).join(" "),
    );
  const shown = (type: string) =>
    rows
      .filter((row) => row.directive_type === type)
      .map((row) => row.account)
      .sort();
  return {
    errors: await reported(text),
    closed: (await accounts.getAccounts("synthetic", name, "closed")).sort(),
    balances: counts.find((count) => count.type === "Balance")?.number ?? 0,
    closes: counts.find((count) => count.type === "Close")?.number ?? 0,
    journalBalances: shown("Balance"),
    journalCloses: shown("Close"),
    bqlBalances: await query(
      "SELECT date, type FROM #entries WHERE type = 'balance'",
    ),
    bqlClosed: (
      await query("SELECT account FROM #accounts WHERE close IS NOT NULL")
    ).sort(),
  };
}

export async function verifyCloseTreeDrainsAndNotes(): Promise<void> {
  // check_drained after close_tree never sees the parent's close.
  for (const order of [
    ["close_tree", "auto_accounts", "check_drained"],
    ["close_tree", "check_drained", "auto_accounts"],
  ]) {
    const after = await reads(`drains-${order.join("-")}`, [
      ...plugins(...order),
      ...DEPOSIT,
    ]);
    same(`check_drained after close_tree (${order.join(", ")})`, after, {
      errors: [],
      closed: ["Assets:Bank:Checking"],
      balances: 0,
      closes: 1,
      journalBalances: [],
      journalCloses: ["Assets:Bank:Checking"],
      bqlBalances: [],
      bqlClosed: ["Assets:Bank:Checking"],
    });
  }

  // Declared before close_tree, it drains the parent's close, and the
  // money left in it is stock's error on that close's line.
  const before = await reads("drains-before", [
    ...plugins("check_drained", "close_tree", "auto_accounts"),
    ...DEPOSIT,
  ]);
  same(
    "check_drained before close_tree",
    [before.errors, before.journalBalances, before.bqlBalances],
    [
      [
        [
          10,
          "Balance failed for 'Assets:Bank': expected 0 USD != accumulated 10 USD (10 too much)",
        ],
      ],
      ["Assets:Bank"],
      ["2025-07-01 balance"],
    ],
  );

  // A child only a note names, closed with its parent.
  const children = ["Assets:Bank", "Assets:Bank:Checking"];
  const noted = await reads("note-only-child", [
    ...plugins("auto_accounts", "close_tree"),
    "2025-01-01 open Assets:Bank",
    '2025-02-01 note Assets:Bank:Checking "Statement"',
    "2025-06-30 close Assets:Bank",
  ]);
  same("a child only a note names", noted, {
    errors: [],
    closed: children,
    balances: 0,
    closes: 2,
    journalBalances: [],
    journalCloses: children,
    bqlBalances: [],
    bqlClosed: children,
  });
  console.log(
    "✓ close_tree: no zero balance on a close it dropped, and a child only a note names closed with its parent (w31-routine/311)",
  );
}
