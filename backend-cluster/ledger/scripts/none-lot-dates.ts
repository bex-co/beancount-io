/**
 * The lots a `"NONE"`-booked account takes, on the live engine through the
 * real services (w31-routine/260). Stock matches no lot under `NONE` and dates every
 * costed posting written without a date on its transaction's day, so
 * `bean-query`'s `cost_date` and `bea report capital-gains` read the sale of
 * the July lot below as acquired 2024-07-01. rustledger 0.24.0 left a posting
 * that runs against the account's holdings undated, so after the first sale
 * every later one, buys included, reached the journal as `cost.date: ""`, and
 * hosted capital gains filed the 20000 USD long-term gain under holding
 * unknown. The dates and balances below are stock 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { fileMapRepoFactory } from "./single-file-repo";

const TRADES = [
  "2024-01-01 open Assets:Cash USD",
  "2024-01-01 open Income:Gains USD",
  "2024-01-01 open Equity:Opening USD",
  '2024-01-01 * "fund"',
  "  Assets:Cash  100000 USD",
  "  Equity:Opening",
  '2024-01-10 * "Buy QABTC"',
  "  Assets:Crypto  1 QABTC {30000 USD}",
  "  Assets:Cash  -30000 USD",
  '2024-06-01 * "Sell half"',
  "  Assets:Crypto  -0.5 QABTC {30000 USD} @ 40000 USD",
  "  Assets:Cash  20000 USD",
  "  Income:Gains",
  '2024-07-01 * "Buy QABTC"',
  "  Assets:Crypto  1 QABTC {50000 USD}",
  "  Assets:Cash  -50000 USD",
  '2025-09-01 * "Sell the July lot"',
  "  Assets:Crypto  -1 QABTC {50000 USD} @ 70000 USD",
  "  Assets:Cash  70000 USD",
  "  Income:Gains",
  "",
];
const opened = (booking: string, ...head: string[]) =>
  [...head, `2024-01-01 open Assets:Crypto${booking}`, ...TRADES].join("\n");

/** Stock's lot dates for the four Assets:Crypto postings, by booking. */
const NONE_DATES = ["2024-01-10", "2024-06-01", "2024-07-01", "2025-09-01"];
const FIFO_DATES = ["2024-01-10", "2024-01-10", "2024-07-01", "2024-07-01"];

type JournalRow = {
  date: string;
  entry_hash: string;
  postings?: { account: string; cost: { date: string } | null }[];
};

async function read(name: string, source: string) {
  const repo = fileMapRepoFactory({ "main.bean": source }) as never;
  const params = { ledgerId: `synthetic/none-lot-${name}`, userId: undefined };
  const journal = new LedgerJournalService(repo, {} as never);
  const rows = ((await journal.getJournal(params)).data as unknown as JournalRow[])
    .filter((row) =>
      row.postings?.some((posting) => posting.account === "Assets:Crypto"),
    )
    .reverse();
  const contexts = await Promise.all(
    rows.map((row) =>
      journal.getContext({ ...params, entryHash: row.entry_hash }),
    ),
  );
  const query = await new LedgerShellService(repo, {} as never).queryShell({
    ...params,
    query:
      "SELECT date, cost_date WHERE account = 'Assets:Crypto' ORDER BY date",
  });
  return {
    journal: rows.flatMap((row) =>
      row.postings!.flatMap((posting) =>
        posting.account === "Assets:Crypto" ? [posting.cost?.date] : [],
      ),
    ),
    bql: query.table?.rows?.map((row) => row[1]),
    opened: contexts.map((context) => context.slice.split("\n")[0]),
    after: contexts.at(-1)?.balances_after?.["Assets:Crypto"],
  };
}

export async function verifyNoneLotDates(): Promise<void> {
  // The raw engine still leaves the lots after the first sale undated. Once
  // it dates them as stock does, delete none-lot-dates.ts and its call in
  // engine.ts.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": opened(' "NONE"') },
    "main.bean",
  );
  const rawDates = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction"
        ? directive.postings.flatMap((posting) =>
            posting.account === "Assets:Crypto" ? [posting.cost?.date] : [],
          )
        : [],
    );
  raw.free();
  deepStrictEqual(
    rawDates,
    ["2024-01-10", undefined, undefined, undefined],
    "the raw engine dates each lot a NONE account takes now; drop the w31-routine/260 workaround (none-lot-dates.ts)",
  );

  const none = await read("open", opened(' "NONE"'));
  deepStrictEqual(
    none,
    {
      journal: NONE_DATES,
      bql: NONE_DATES,
      opened: [
        '2024-01-10 * "Buy QABTC"',
        '2024-06-01 * "Sell half"',
        '2024-07-01 * "Buy QABTC"',
        '2025-09-01 * "Sell the July lot"',
      ],
      // Fava 1.31 lists the lots in the order the account took them (w31-routine/275).
      after: [
        "1 QABTC {30000 USD, 2024-01-10}",
        "-0.5 QABTC {30000 USD, 2024-06-01}",
        "1 QABTC {50000 USD, 2024-07-01}",
        "-1 QABTC {50000 USD, 2025-09-01}",
      ],
    },
    "the journal dates each lot of an account opened NONE as stock books it, its ID opens the entry, and its context holds stock's lots (w31-routine/260)",
  );
  deepStrictEqual(
    (await read("option", opened("", 'option "booking_method" "NONE"')))
      .journal,
    NONE_DATES,
    "the journal dates each lot of an account the booking_method option leaves NONE (w31-routine/260)",
  );
  deepStrictEqual(
    (
      await read(
        "written",
        opened(' "NONE"').replace(
          "-1 QABTC {50000 USD} @",
          "-1 QABTC {50000 USD, 2024-07-01} @",
        ),
      )
    ).journal,
    [...NONE_DATES.slice(0, 3), "2024-07-01"],
    "a NONE posting keeps the date written on it (w31-routine/260)",
  );
  deepStrictEqual(
    (await read("fifo", opened(' "FIFO"'))).journal,
    FIFO_DATES,
    "a FIFO sale still names the lot it took (w31-routine/260 control)",
  );
  console.log(
    "✓ each lot a NONE account takes is dated as stock books it, on the journal, BQL and the Entry Context (w31-routine/260)",
  );
}
