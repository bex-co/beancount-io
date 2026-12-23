/**
 * The per-unit figure of a `@@` total price and a `{{…}}` total cost in the
 * journal, on the live engine through the real services and the worker
 * (w31-routine/265). Stock divides a total in Python's 28-significant-digit context.
 * rustledger 0.24.0 keeps up to 29 digits and at most 28 places, so the
 * journal read `15.015015015015015015015015015` for `-0.333 AAA {} @@ 5.00
 * USD` and `0.0333333333333333333333333333` for `-3 AAA {} @@ 0.10 USD`,
 * where stock reads `15.01501501501501501501501502` and
 * `0.03333333333333333333333333333`. The parse marks stock's figure for the
 * journal to show (`stock-per-unit.ts`).
 *
 * The answers below are stock `loader.load_file` 3.2.3's on the same text: a
 * sale from a lot bought with a total reads the lot's cost, and a total that
 * divides exactly and a `@` price read as written.
 *
 * The price `implicit_prices` draws from a `@@` total is stock's per-unit
 * figure too (w31-routine/377): after `257.43 QAFXR @@ 356.91 USD` stock's
 * commodities, journal and BQL read `1.386435147418715767393077730`, where
 * the engine draws its own `1.3864351474187157673930777299`.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { singleFileRepoFactory } from "./single-file-repo";

const LEDGER = [
  'option "operating_currency" "USD"',
  '2024-01-01 open Assets:Broker "FIFO"',
  "2024-01-01 open Assets:Cash",
  "2024-01-01 open Assets:Fx",
  "2024-01-01 open Income:Gains",
  "",
  '2024-01-02 * "buy"',
  "  Assets:Broker  0.333 AAA {100 USD}",
  "  Assets:Broker  3 BBB {1 USD}",
  "  Assets:Cash  -36.3 USD",
  "",
  '2024-01-03 * "buy at a total cost"',
  "  Assets:Broker  6 CCC {{10.00 USD}}",
  "  Assets:Cash  -10.00 USD",
  "",
  '2024-01-04 * "a total cost and a total price"',
  "  Assets:Broker  0.7 DDD {{33.33 USD}} @@ 33.33 USD",
  "  Assets:Cash  -33.33 USD",
  "",
  '2024-01-05 * "a total price without a cost"',
  "  Assets:Fx  11 EUR @@ 1.01 USD",
  "  Assets:Fx  4 EUR @@ 10.00 USD",
  "  Assets:Fx  3 EUR @ 0.0333333333333333333333333333 USD",
  "  Assets:Cash  -11.11 USD",
  "",
  '2024-06-01 * "sell"',
  "  Assets:Broker  -0.333 AAA {} @@ 5.00 USD",
  "  Assets:Broker  -3 BBB {} @@ 0.10 USD",
  "  Assets:Broker  -6 CCC {} @ 2 USD",
  "  Assets:Cash  17.10 USD",
  "  Income:Gains",
  "",
].join("\n");

/** The repro of w31-routine/377: a `@@` total whose quotient does not end. */
const DRAWN = [
  'option "operating_currency" "USD"',
  'plugin "beancount.plugins.implicit_prices"',
  "",
  "2026-08-20 open Assets:Fx",
  "2026-08-20 open Assets:Bank:Checking",
  '2026-08-20 * "FX" "total price"',
  "  Assets:Fx   257.43 QAFXR @@ 356.91 USD",
  "  Assets:Bank:Checking     -356.91 USD",
  "",
].join("\n");
/** Stock's `implicit_prices` and Fava 1.31's `prices("QAFXR", "USD")`. */
const STOCK_DRAWN = "1.386435147418715767393077730";

/** Stock's `[units, cost, price]` for each posting with a cost or a price. */
const STOCK = [
  ["0.333", "100", null],
  ["3", "1", null],
  ["6", "1.666666666666666666666666667", null],
  ["0.7", "47.61428571428571428571428571", "47.61428571428571428571428571"],
  ["11", null, "0.09181818181818181818181818182"],
  ["4", null, "2.50"],
  ["3", null, "0.0333333333333333333333333333"],
  ["-0.333", "100", "15.01501501501501501501501502"],
  ["-3", "1", "0.03333333333333333333333333333"],
  ["-6", "1.666666666666666666666666667", "2"],
];

type Posting = {
  units: { number: string };
  cost?: { number?: unknown } | null;
  price?: { number: string } | null;
};

const figures = (postings: readonly Posting[]) =>
  postings
    .filter((posting) => posting.cost != null || posting.price != null)
    .map((posting) => [
      posting.units.number,
      posting.cost == null ? null : posting.cost.number,
      posting.price == null ? null : posting.price.number,
    ]);

export async function verifyStockPerUnit(): Promise<void> {
  // The raw engine still divides some totals at its own precision: since
  // 0.25 (w6/m14) the first quotient is stock's, the second still one digit
  // short. Once it reads stock's figures, drop stock-per-unit.ts.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": LEDGER }, "main.bean");
  try {
    const sale = (raw.getDirectives() as DirectiveJson[]).find(
      (directive) =>
        directive.type === "transaction" && directive.narration === "sell",
    ) as Extract<DirectiveJson, { type: "transaction" }>;
    deepStrictEqual(
      sale.postings.slice(0, 2).map((posting) => posting.price?.number),
      ["15.01501501501501501501501502", "0.0333333333333333333333333333"],
      "the raw engine still divides a `@@` total at its own precision, so stock-per-unit.ts is load-bearing",
    );
  } finally {
    raw.free();
  }

  const journal = (
    await new LedgerJournalService(
      singleFileRepoFactory(LEDGER) as never,
      {} as never,
    ).getJournal({
      ledgerId: "synthetic/stock-per-unit",
      userId: undefined,
      query: { limit: 100 } as never,
    })
  ).data as unknown as Array<{ postings?: Posting[] }>;
  deepStrictEqual(
    // Newest first.
    [...journal].reverse().flatMap((row) => figures(row.postings ?? [])),
    STOCK,
    "the journal reads stock's per-unit figure of each total (w31-routine/265)",
  );
  console.log(
    "✓ the journal reads stock's per-unit figure of a `@@` total price and a `{{…}}` total cost (w31-routine/265)",
  );
  await verifyDrawnTotalPrice();
}

async function verifyDrawnTotalPrice(): Promise<void> {
  // Since 0.25 the raw engine draws stock's quotient here (w6/m14), but not
  // every one (`10 USD / 257.43` is a digit short), so withStockDrawnFigures
  // stays (w6/m14 t009).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": DRAWN }, "main.bean");
  try {
    deepStrictEqual(
      (raw.getDirectives() as DirectiveJson[]).flatMap((directive) =>
        directive.type === "price" ? [directive.amount.number] : [],
      ),
      [STOCK_DRAWN],
      "the raw engine draws stock's quotient of a `@@` total",
    );
  } finally {
    raw.free();
  }

  const repo = singleFileRepoFactory(DRAWN) as never;
  const params = { ledgerId: "synthetic/drawn-total-price", userId: undefined };
  const commodities = await new LedgerDataService(
    repo,
    {} as never,
  ).getCommodities(params);
  const journal = (
    await new LedgerJournalService(repo, {} as never).getJournal({
      ...params,
      query: { limit: 100 } as never,
    })
  ).data as unknown as Array<{
    directive_type?: string;
    amount?: { number: string };
  }>;
  const shell = new LedgerShellService(repo, {} as never);
  const bql = await shell.queryShell({
    ...params,
    query:
      "SELECT amount, getprice('QAFXR', 'USD', 2026-08-20) AS quote FROM #prices",
  });
  deepStrictEqual(
    {
      commodities: commodities.map((pair) => pair.prices),
      journal: journal
        .filter((row) => row.directive_type?.toLowerCase() === "price")
        .map((row) => row.amount?.number),
      bql: bql.table?.rows,
    },
    {
      commodities: [[{ date: "2026-08-20", value: STOCK_DRAWN }]],
      journal: [STOCK_DRAWN],
      bql: [[{ USD: STOCK_DRAWN }, STOCK_DRAWN]],
    },
    "the price implicit_prices draws from a `@@` total is stock's per-unit figure (w31-routine/377)",
  );
  console.log(
    "✓ the commodities, the journal and BQL read stock's figure of a price drawn from a `@@` total (w31-routine/377)",
  );
}
