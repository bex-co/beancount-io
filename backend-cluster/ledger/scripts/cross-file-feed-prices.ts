/**
 * A managed price feed survives the second booking in stock's order, on the
 * live engine (w5/1477). The managed-price overlay writes a validated feed
 * under its include's resolved key (`https:/beancount.io/prices/BTC-USD`, or
 * `prices/https:/…` when `prices/live.bean` includes it), and the engine loads
 * it as a file. A ledger whose same-day lots, pads or balances sit in two
 * files is booked again from one file in stock's order (`cross-file-lots.ts`,
 * w31-routine/178), and since w31-routine/369 the snapshot keeps that run's prices. The
 * source helpers skipped every URL include, so that file left the feed out
 * and the snapshot lost every feed price: `getprice`, `value()`, hosted
 * holdings and Holdings read BTC at its purchase, 50000, instead of the
 * feed's 46610.17.
 *
 * Each case below is read three ways: the snapshot's prices, BQL's `prices`
 * table (which backend-v2's holdings read), and `getprice` with `value()`.
 * `bea` 0.5.0 answers the same text, with the include pointed at a local copy
 * of the feed, with the feed's two prices, 46610.17 and 4661.017 USD.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { FileMap } from "@rustledger/wasm";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";

const FEED = "2026-12-05 price BTC 46000.00 USD\n2026-12-06 price BTC 46610.17 USD\n";

/** The ledger; `bDate` is the day of `b.bean`'s buy, `plugin` adds implicit_prices. */
function ledger(options: {
  bDate: string;
  feed: "main" | "nested" | "missing";
  plugin?: boolean;
}): FileMap {
  const include =
    options.feed === "nested"
      ? 'include "prices/live.bean"'
      : 'include "https://beancount.io/prices/BTC-USD"';
  const files: FileMap = {
    "main.bean": [
      'option "operating_currency" "USD"',
      ...(options.plugin ? ['plugin "beancount.plugins.implicit_prices"'] : []),
      include,
      'include "b.bean"',
      "",
      "2024-01-01 open Assets:Broker",
      "2024-01-01 open Assets:Cash",
      "",
      '2024-03-01 * "buy in main.bean"',
      "  Assets:Broker   1 QAX {10 USD}",
      "  Assets:Cash   -10 USD",
      "",
      '2024-03-02 * "buy BTC"',
      "  Assets:Broker   0.1 BTC {50000 USD}",
      "  Assets:Cash   -5000 USD",
      "",
    ].join("\n"),
    "b.bean": [
      `${options.bDate} * "buy in b.bean"`,
      "  Assets:Broker   1 QAX {11 USD}",
      "  Assets:Cash   -11 USD",
      "",
    ].join("\n"),
  };
  if (options.feed === "main") {
    files["https:/beancount.io/prices/BTC-USD"] = FEED;
  } else if (options.feed === "nested") {
    files["prices/live.bean"] = 'include "https://beancount.io/prices/BTC-USD"\n';
    files["prices/https:/beancount.io/prices/BTC-USD"] = FEED;
  }
  return files;
}

async function read(files: FileMap) {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2026-12-06",
  });
  const valued = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT getprice('BTC', 'USD', 2026-12-06) AS quote, value(sum(position), 2026-12-06) AS worth WHERE currency = 'BTC'",
  );
  const table = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT date, currency, number(amount) FROM prices WHERE currency = 'BTC' ORDER BY date",
  );
  const [quote, worth] = (valued.rows[0] ?? []) as [
    string,
    { positions: { units: { number: string } }[] },
  ];
  return {
    errors: snapshot.errors.map((error) => [error.file, error.line]),
    prices: snapshot.directives.flatMap((directive) =>
      directive.type === "price" && directive.currency === "BTC"
        ? [`${directive.date} ${directive.amount.number}`]
        : [],
    ),
    table: table.rows.map((row) => `${row[0]} ${row[2]}`),
    quote,
    worth: worth?.positions.map((position) => position.units.number),
  };
}

const FED = {
  errors: [],
  prices: ["2026-12-05 46000.00", "2026-12-06 46610.17"],
  table: ["2026-12-05 46000.00", "2026-12-06 46610.17"],
  quote: "46610.17",
  worth: ["4661.017"],
};

export async function verifyCrossFileFeedPrices(): Promise<void> {
  for (const [name, options] of [
    ["same-day lots in two files", { bDate: "2024-03-01", feed: "main" }],
    [
      "the feed included from prices/live.bean",
      { bDate: "2024-03-01", feed: "nested" },
    ],
    ["control: the lots on two days", { bDate: "2024-03-04", feed: "main" }],
  ] as const) {
    deepStrictEqual(
      await read(ledger(options)),
      FED,
      `a managed feed's prices reach the books: ${name} (w5/1477)`,
    );
  }
  // implicit_prices draws the buy's cost too; the feed's later prices still
  // win, and each is listed once: written, not drawn.
  const drawn = ["2024-03-02 50000", ...FED.prices];
  deepStrictEqual(
    await read(ledger({ bDate: "2024-03-01", feed: "main", plugin: true })),
    { ...FED, prices: drawn, table: drawn },
    "a managed feed's prices reach the books beside implicit_prices (w5/1477)",
  );
  deepStrictEqual(
    await read(ledger({ bDate: "2024-03-01", feed: "missing" })),
    {
      errors: [["main.bean", 2]],
      prices: [],
      table: [],
      quote: "50000",
      worth: ["5000.0"],
    },
    "a feed the overlay could not validate is still reported at its include, and prices nothing (w5/1477)",
  );
  console.log(
    "✓ a managed feed's prices survive a ledger booked again in stock's order (w5/1477)",
  );
}
