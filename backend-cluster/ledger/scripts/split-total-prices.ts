/**
 * A `@@` total price on a sale booked against several lots, on the live
 * engine through the real services (w31-routine/206). Stock divides the total by the
 * posting's `|units|` before it books, so every lot the sale takes keeps that
 * one per-unit price. rustledger 0.24.0 divides it by each lot's own units:
 * `-4 QARXT {} @@ 60 USD` across two 2-unit lots read `@ 30 USD` on both,
 * so the journal and BQL's `price` read 30 where stock reads 15, the capital
 * gains built from them doubled the proceeds, `sellgains` refused the sale,
 * and `implicit_prices` drew a 30 USD price. The parse writes stock's
 * per-unit price over such a total and books the source again
 * (`split-total-prices.ts`).
 *
 * The answers below are stock `bean-check` and `bean-query` 3.2.3's on the
 * same text: clean under `sellgains`, 15 USD on both lots, 17.5 USD on both
 * lots of a 3 + 1 split of 70 USD, and one price a day. A sale of one lot, a
 * purchase at a total price and a per-unit price across two lots read as
 * written.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { fileMapRepoFactory } from "./single-file-repo";
import { units } from "./bare-total-cost-sale";

const LEDGER = [
  'option "operating_currency" "USD"',
  'plugin "beancount.plugins.implicit_prices"',
  'plugin "beancount.plugins.sellgains"',
  '2026-11-01 open Assets:Broker "FIFO"',
  "2026-11-01 open Assets:Cash",
  "2026-11-01 open Income:Gains",
  "",
  '2026-11-02 * "buy"',
  "  Assets:Broker  2 QARXT {10 USD}",
  "  Assets:Cash  -20 USD",
  "",
  '2026-11-03 * "buy"',
  "  Assets:Broker  6 QARXT {12 USD}",
  "  Assets:Cash  -72 USD",
  "",
  '2026-11-04 * "two lots for 60 USD"',
  "  Assets:Broker  -4 QARXT {} @@ 60 USD",
  "  Assets:Cash  60 USD",
  "  Income:Gains",
  "",
  '2026-11-05 * "one lot for 30 USD"',
  "  Assets:Broker  -1 QARXT {} @@ 30 USD",
  "  Assets:Cash  30 USD",
  "  Income:Gains",
  "",
  '2026-11-06 * "a buy at a total price"',
  "  Assets:Broker  4 QARXT {15 USD} @@ 60 USD",
  "  Assets:Cash  -60 USD",
  "",
  '2026-11-07 * "three and one for 70 USD"',
  "  Assets:Broker  -4 QARXT {} @@ 70 USD",
  "  Assets:Cash  70 USD",
  "  Income:Gains",
  "",
  '2026-11-08 * "buy"',
  "  Assets:Broker  2 QARXT {20 USD}",
  "  Assets:Cash  -40 USD",
  "",
  '2026-11-09 * "two lots at 18 USD each"',
  "  Assets:Broker  -4 QARXT {} @ 18 USD",
  "  Assets:Cash  72 USD",
  "  Income:Gains",
  "",
].join("\n");

type Transaction = { type: string; date: string; postings?: Posting[] };
type Posting = {
  units?: { number: string };
  cost?: unknown;
  price?: { number: string; currency: string };
};

/** Each priced posting at cost as `date units price`. */
const priced = (directives: readonly Transaction[]) =>
  directives.flatMap((directive) =>
    directive.type !== "transaction"
      ? []
      : (directive.postings ?? []).flatMap((posting) =>
          posting.price === undefined || posting.cost == null
            ? []
            : [
                `${directive.date} ${posting.units?.number} @ ${posting.price.number} ${posting.price.currency}`,
              ],
        ),
  );

type JournalRow = {
  date: string;
  postings?: Array<{
    units: { number: string };
    cost: unknown;
    price: { number: string; currency: string } | null;
  }>;
};

/** Stock's answer for each posting at cost with a price, in order. */
const STOCK_PRICED = [
  "2026-11-04 -2 @ 15 USD",
  "2026-11-04 -2 @ 15 USD",
  "2026-11-05 -1 @ 30 USD",
  "2026-11-06 4 @ 15 USD",
  "2026-11-07 -3 @ 17.5 USD",
  "2026-11-07 -1 @ 17.5 USD",
  "2026-11-09 -3 @ 18 USD",
  "2026-11-09 -1 @ 18 USD",
];

export async function verifySplitTotalPrices(): Promise<void> {
  // The raw engine still divides the total by each lot's units. Once it
  // divides it by the posting's, drop split-total-prices.ts.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": LEDGER }, "main.bean");
  try {
    deepStrictEqual(
      priced(raw.getDirectives() as Transaction[]).filter(
        (line) => line.startsWith("2026-11-04") || line.startsWith("2026-11-07"),
      ),
      [
        "2026-11-04 -2 @ 30 USD",
        "2026-11-04 -2 @ 30 USD",
        "2026-11-07 -3 @ 23.333333333333333333333333333 USD",
        "2026-11-07 -1 @ 70 USD",
      ],
      "the raw engine still prices each lot of a split `@@` sale at the total over its own units, so split-total-prices.ts is load-bearing",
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
    "the ledger is clean under sellgains, as in stock (w31-routine/206)",
  );
  deepStrictEqual(
    priced(snapshot.directives as Transaction[]),
    STOCK_PRICED,
    "every lot of a split `@@` sale carries stock's per-unit price, and the controls read as written (w31-routine/206)",
  );

  const repo = fileMapRepoFactory(files) as never;
  const params = { ledgerId: "synthetic/split-total-prices", userId: undefined };
  const journal = (
    await new LedgerJournalService(repo, {} as never).getJournal(params)
  ).data as unknown as JournalRow[];
  deepStrictEqual(
    // Newest first.
    [...journal].reverse().flatMap((row) =>
      (row.postings ?? []).flatMap((posting) =>
        posting.price === null || posting.cost === null
          ? []
          : [
              `${row.date} ${posting.units.number} @ ${posting.price.number} ${posting.price.currency}`,
            ],
      ),
    ),
    STOCK_PRICED,
    "the journal reads stock's per-unit price on each lot (w31-routine/206)",
  );

  const shell = new LedgerShellService(repo, {} as never);
  const rows = async (query: string) =>
    (await shell.queryShell({ ...params, query })).table?.rows;
  deepStrictEqual(
    await rows(
      "SELECT date, number, cost_number, price WHERE account = 'Assets:Broker' AND number < 0 ORDER BY date",
    ),
    [
      ["2026-11-04", "-2", "10", units("15", "USD")],
      ["2026-11-04", "-2", "12", units("15", "USD")],
      ["2026-11-05", "-1", "12", units("30", "USD")],
      ["2026-11-07", "-3", "12", units("17.5", "USD")],
      ["2026-11-07", "-1", "15", units("17.5", "USD")],
      ["2026-11-09", "-3", "15", units("18", "USD")],
      ["2026-11-09", "-1", "20", units("18", "USD")],
    ],
    "BQL's price column reads stock's per-unit price on each lot (w31-routine/206)",
  );
  deepStrictEqual(
    await rows("SELECT date, amount FROM #prices ORDER BY date"),
    [
      ["2026-11-02", units("10", "USD")],
      ["2026-11-03", units("12", "USD")],
      ["2026-11-04", units("15", "USD")],
      ["2026-11-05", units("30", "USD")],
      ["2026-11-06", units("15", "USD")],
      ["2026-11-07", units("17.5", "USD")],
      ["2026-11-08", units("20", "USD")],
      ["2026-11-09", units("18", "USD")],
    ],
    "implicit_prices draws stock's one price from a split `@@` sale (w31-routine/206)",
  );
  deepStrictEqual(
    await rows(
      "SELECT account, sum(position) AS total WHERE account ~ 'Cash|Gains' GROUP BY account ORDER BY account",
    ),
    [
      ["Assets:Cash", units("40", "USD")],
      ["Income:Gains", units("-60", "USD")],
    ],
    "the balances are stock's, as they were (w31-routine/206)",
  );
  console.log(
    "✓ a `@@` sale booked against several lots carries stock's per-unit price on each (w31-routine/206)",
  );
}
