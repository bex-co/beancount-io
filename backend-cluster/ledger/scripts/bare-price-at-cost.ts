/**
 * A price written without its currency on a posting held at cost, on the
 * live engine through the real services (w31-routine/300). Beancount 3.2.3 gives such
 * a price the cost's currency before it books (`booking_full.py:361-362`), so
 * `-3 QAR {100.00 USD} @ 120.00` sells at 120.00 USD; where the cost leaves
 * its currency out too, both take the one the transaction or the account's
 * lots give. rustledger 0.24.0 read the ledger clean and dropped the price:
 * BQL's `price` was NULL on MCP, REST and GraphQL, the journal showed no
 * price, and the capital gains listed the sale only as an unpriced
 * reduction. The parse writes the cost's currency after the price's number
 * (`withCostCurrencies`, `withHeldCostCurrencies`); since 0.25 the engine
 * prices a split `@@` sale as stock does (w6/m14).
 *
 * The answers below are stock `bean-check` and `bean-query` 3.2.3's on the
 * same text: clean under `implicit_prices` and `sellgains`, a price on every
 * sale and buy at cost, and one price a day. A price without a cost reads
 * as the engine interpolates it, which matches stock; beside a leg left out,
 * stock refuses it `Failed to categorize posting 1` and the engine in its
 * own words.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { units } from "./bare-total-cost-sale";
import { fileMapRepoFactory } from "./single-file-repo";

const LEDGER = [
  'option "operating_currency" "USD"',
  'plugin "beancount.plugins.implicit_prices"',
  'plugin "beancount.plugins.sellgains"',
  '2026-08-29 open Assets:Broker "FIFO"',
  '2026-08-29 open Assets:Fund "FIFO"',
  "2026-08-29 open Assets:Cash",
  "2026-08-29 open Assets:Euro",
  "2026-08-29 open Income:Gains",
  "2026-08-29 open Equity:Opening-Balances",
  "",
  '2026-08-29 * "fund"',
  "  Assets:Cash  5000.00 USD",
  "  Assets:Euro  1000.00 EUR",
  "  Equity:Opening-Balances",
  "",
  '2026-08-30 * "buy"',
  "  Assets:Broker  10 QAR {100.00 USD}",
  "  Assets:Cash  -1000.00 USD",
  "",
  '2026-08-30 * "buy fund"',
  "  Assets:Fund  2 QAF {10.00 USD}",
  "  Assets:Fund  6 QAF {12.00 USD}",
  "  Assets:Cash  -92.00 USD",
  "",
  '2026-08-31 * "sell"',
  "  Assets:Broker  -3 QAR {100.00 USD} @ 120.00",
  "  Assets:Cash  360.00 USD",
  "  Income:Gains  -60.00 USD",
  "",
  '2026-09-01 * "sell at a total"',
  "  Assets:Broker  -2 QAR {100.00 USD} @@ 250.00",
  "  Assets:Cash  250.00 USD",
  "  Income:Gains",
  "",
  '2026-09-02 * "sell from no written lot currency"',
  "  Assets:Broker  -1 QAR {} @ 130.00",
  "  Assets:Cash  130.00 USD",
  "  Income:Gains",
  "",
  '2026-09-03 * "buy at a price"',
  "  Assets:Broker  2 QAR {110.00 USD} @ 110.00",
  "  Assets:Cash  -220.00 USD",
  "",
  '2026-09-04 * "sell beside a euro leg"',
  "  Assets:Broker  -1 QAR {} @ 140.00  ; the lots are all USD",
  "  Assets:Cash  140.00 USD",
  "  Assets:Euro  -10.00 EUR",
  "  Equity:Opening-Balances  10.00 EUR",
  "  Income:Gains  -40.00 USD",
  "",
  '2026-09-05 * "two lots at a total"',
  "  Assets:Fund  -4 QAF {} @@ 60",
  "  Assets:Cash  60.00 USD",
  "  Income:Gains",
  "",
  '2026-09-06 * "euros at a price"',
  "  Assets:Euro  100.00 EUR @ 1.10",
  "  Assets:Cash  -110.00 USD",
  "",
].join("\n");

/** A price without a cost beside a leg left out, which stock refuses. */
const UNCATEGORIZED = [
  "2026-08-29 open Assets:Cash",
  "2026-08-29 open Assets:Euro",
  "",
  '2026-09-06 * "euros at a price"',
  "  Assets:Euro  100.00 EUR @ 1.10",
  "  Assets:Cash",
  "",
].join("\n");

type Posting = Extract<DirectiveJson, { type: "transaction" }>["postings"][number];

/** Each priced posting as `date account units @ price`. */
const priced = (directives: readonly DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type !== "transaction"
      ? []
      : directive.postings.flatMap((posting: Posting) =>
          posting.price == null
            ? []
            : [
                `${directive.date} ${posting.account} ${posting.units?.number} @ ${posting.price.number} ${posting.price.currency}`,
              ],
        ),
  );

type JournalRow = {
  date: string;
  postings?: Array<{
    account: string;
    units: { number: string };
    price: { number: string; currency: string } | null;
  }>;
};

/** Stock's priced postings, in order. */
const STOCK_PRICED = [
  "2026-08-31 Assets:Broker -3 @ 120.00 USD",
  "2026-09-01 Assets:Broker -2 @ 125.00 USD",
  "2026-09-02 Assets:Broker -1 @ 130.00 USD",
  "2026-09-03 Assets:Broker 2 @ 110.00 USD",
  "2026-09-04 Assets:Broker -1 @ 140.00 USD",
  "2026-09-05 Assets:Fund -2 @ 15 USD",
  "2026-09-05 Assets:Fund -2 @ 15 USD",
  "2026-09-06 Assets:Euro 100.00 @ 1.10 USD",
];

export async function verifyBarePriceAtCost(): Promise<void> {
  // Since 0.25 the raw engine gives a price with no currency at a cost the
  // cost's currency (w6/m14), but still divides such a `@@` total by each
  // lot's units. Once it reads every row as stock does, drop the price
  // inserts in cost-currency.ts.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": LEDGER }, "main.bean");
  try {
    deepStrictEqual(
      priced(raw.getDirectives() as DirectiveJson[]),
      STOCK_PRICED.map((line) =>
        line.startsWith("2026-09-05") ? line.replace("@ 15", "@ 30") : line,
      ),
      "the raw engine still prices each lot of a split `@@` total with no currency at the total over its own units (w31-routine/300)",
    );
  } finally {
    raw.free();
  }

  const files = { "main.bean": LEDGER };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  deepStrictEqual(
    snapshot.errors.map((error) => [error.line, error.message]),
    [],
    "the ledger is clean under sellgains, as in stock (w31-routine/300)",
  );
  deepStrictEqual(
    priced(snapshot.directives),
    STOCK_PRICED,
    "every sale and buy at cost carries the price stock gives it (w31-routine/300)",
  );

  const repo = fileMapRepoFactory(files) as never;
  const params = { ledgerId: "synthetic/bare-price-at-cost", userId: undefined };
  const journal = (
    await new LedgerJournalService(repo, {} as never).getJournal(params)
  ).data as unknown as JournalRow[];
  deepStrictEqual(
    // Newest first.
    [...journal].reverse().flatMap((row) =>
      (row.postings ?? []).flatMap((posting) =>
        posting.price === null
          ? []
          : [
              `${row.date} ${posting.account} ${posting.units.number} @ ${posting.price.number} ${posting.price.currency}`,
            ],
      ),
    ),
    STOCK_PRICED,
    "the journal shows each price stock gives (w31-routine/300)",
  );

  const shell = new LedgerShellService(repo, {} as never);
  const rows = async (query: string) =>
    (await shell.queryShell({ ...params, query })).table?.rows;
  deepStrictEqual(
    await rows(
      "SELECT date, account, number, cost_number, price WHERE account ~ 'Broker|Fund|Euro' AND date >= 2026-08-31 ORDER BY date, account",
    ),
    [
      ["2026-08-31", "Assets:Broker", "-3", "100.00", units("120.00", "USD")],
      ["2026-09-01", "Assets:Broker", "-2", "100.00", units("125.00", "USD")],
      ["2026-09-02", "Assets:Broker", "-1", "100.00", units("130.00", "USD")],
      ["2026-09-03", "Assets:Broker", "2", "110.00", units("110.00", "USD")],
      ["2026-09-04", "Assets:Broker", "-1", "100.00", units("140.00", "USD")],
      ["2026-09-04", "Assets:Euro", "-10.00", null, null],
      ["2026-09-05", "Assets:Fund", "-2", "10.00", units("15", "USD")],
      ["2026-09-05", "Assets:Fund", "-2", "12.00", units("15", "USD")],
      ["2026-09-06", "Assets:Euro", "100.00", null, units("1.10", "USD")],
    ],
    "BQL's price column reads each price stock gives (w31-routine/300)",
  );
  deepStrictEqual(
    await rows("SELECT date, amount FROM #prices ORDER BY date, amount"),
    [
      ["2026-08-30", units("10.00", "USD")],
      ["2026-08-30", units("12.00", "USD")],
      ["2026-08-30", units("100.00", "USD")],
      ["2026-08-31", units("120.00", "USD")],
      ["2026-09-01", units("125.00", "USD")],
      ["2026-09-02", units("130.00", "USD")],
      ["2026-09-03", units("110.00", "USD")],
      ["2026-09-04", units("140.00", "USD")],
      ["2026-09-05", units("15", "USD")],
      ["2026-09-06", units("1.10", "USD")],
    ],
    "implicit_prices draws stock's prices from the sales (w31-routine/300)",
  );
  deepStrictEqual(
    await rows(
      "SELECT account, sum(position) AS total WHERE account ~ 'Cash|Gains|Euro' GROUP BY account ORDER BY account",
    ),
    [
      ["Assets:Cash", units("4518.00", "USD")],
      ["Assets:Euro", units("1090.00", "EUR")],
      ["Income:Gains", units("-196.00", "USD")],
    ],
    "the balances are stock's, as they were (w31-routine/300)",
  );

  const refused = await parseLedgerFiles(
    { "main.bean": UNCATEGORIZED },
    "main.bean",
    { today: "2099-01-01" },
  );
  // Stock places its error on the posting's line, 5; the engine's
  // interpolation error stands on the transaction's.
  deepStrictEqual(
    [refused.valid, refused.errors.map((error) => error.line)],
    [false, [4]],
    "a price without a cost beside a leg left out is still refused, as stock refuses it (w31-routine/300)",
  );
  console.log(
    "✓ a price with no currency on a posting at cost takes the cost's, as stock gives it (w31-routine/300)",
  );
}
