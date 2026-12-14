/**
 * The prices `implicit_prices` draws on a `"NONE"`-booked account, on the live
 * engine through the real services (w31-routine/365). Stock dates each costed posting
 * on its transaction's day and matches no lot, so after `2 QANONE {100.00
 * USD}` and a sale `-2 QANONE {100.00 USD} @ 120.00 USD`, a buy back at
 * `{100.00 USD}` augments and draws a 100.00 USD price. rustledger 0.24.0
 * left the sale and the buy back undated and read the buy back as a
 * reduction of the sale, so it drew nothing. The commodities, BQL's `prices`
 * table (which the hosted holdings read) and the `at_value` balance sheet
 * valued the two units at the sale's 120.00: 240 USD, where stock and `bea`
 * read 200. A sale written at a lot's very cost and date reduces that lot in
 * stock and draws nothing; the engine drew its cost again. The parse draws
 * stock's prices (`stock-implicit-prices.ts`).
 *
 * The answers below are stock `bean-check` and `bean-query` 3.2.3's and
 * `bea report balance-sheet -x at_value`'s on the same text. The FIFO and
 * STRICT controls read as the engine already drew them.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { fileMapRepoFactory } from "./single-file-repo";
import { units } from "./bare-total-cost-sale";

const ledger = (booking: string, trades: string[]) =>
  [
    'option "operating_currency" "USD"',
    'plugin "beancount.plugins.implicit_prices"',
    "",
    `2026-08-01 open Assets:Broker${booking}`,
    "2026-08-01 open Assets:Cash",
    "2026-08-01 open Income:Gains",
    "",
    ...trades,
    "",
  ].join("\n");

const trade = (date: string, narration: string, ...postings: string[]) => [
  `${date} * "${narration}"`,
  ...postings.map((posting) => `  ${posting}`),
  "",
];

const BUY = trade(
  "2026-08-03",
  "Buy",
  "Assets:Broker  2 QANONE {100.00 USD}",
  "Assets:Cash",
);
const SELL = trade(
  "2026-08-06",
  "Sell",
  "Assets:Broker  -2 QANONE {100.00 USD} @ 120.00 USD",
  "Assets:Cash  240.00 USD",
  "Income:Gains",
);
const BUY_BACK = trade(
  "2026-08-11",
  "Buy back",
  "Assets:Broker  2 QANONE {100.00 USD}",
  "Assets:Cash",
);

const FIXTURES = {
  // The note's repro.
  buyBack: ledger(' "NONE"', [...BUY, ...SELL, ...BUY_BACK]),
  // A sale at the lot's very cost and date reduces it, and draws nothing.
  exactLot: ledger(' "NONE"', [
    ...trade(
      "2026-08-03",
      "Buy",
      "Assets:Broker  3 QANONE {100.00 USD, 2026-08-06}",
      "Assets:Cash",
    ),
    ...trade(
      "2026-08-06",
      "Sell",
      "Assets:Broker  -1 QANONE {100.00 USD}",
      "Assets:Cash",
    ),
  ]),
  // The FIFO and STRICT sales take the lot, and the buy back draws as ever.
  fifo: ledger(' "FIFO"', [...BUY, ...SELL, ...BUY_BACK]),
  strict: ledger(' "STRICT"', [...BUY, ...SELL, ...BUY_BACK]),
  // w31-routine/579: global NONE booking with a same-day date-glued written price
  // must preserve the written price and place it last.
  dateGluedWrittenPrice: [
    'option "booking_method" "NONE"',
    ledger("", [
      ...BUY,
      ...SELL,
      ...trade(
        "2026-08-06",
        "Buy back",
        "Assets:Broker  2 QANONE {100.00 USD}",
        "Assets:Cash",
      ),
      "2026-08-06price QANONE 110.00 USD",
    ]),
  ].join("\n"),
};

type Tree = {
  account: string;
  balance: Record<string, string>;
  children: Tree[];
};

const find = (tree: Tree, account: string): Tree | undefined =>
  tree.account === account
    ? tree
    : tree.children
        .map((child) => find(child, account))
        .find((found) => found !== undefined);

async function surfaces(name: string, source: string) {
  const files = { "main.bean": source };
  const repo = fileMapRepoFactory(files) as never;
  const params = {
    ledgerId: `synthetic/none-implicit-prices-${name}`,
    userId: undefined,
  };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const commodities = await new LedgerDataService(
    repo,
    {} as never,
  ).getCommodities(params);
  const sheet = (await new LedgerFinanceService(
    repo,
    {} as never,
  ).getBalanceSheet({ ...params, conversion: "at_value" })) as unknown as {
    assets_hierarchy_data: Tree;
  };
  const shell = new LedgerShellService(repo, {} as never);
  const rows = async (query: string) =>
    (await shell.queryShell({ ...params, query })).table?.rows;
  return {
    errors: snapshot.errors.map((error) => [error.line, error.message]),
    commodities: commodities.map((pair) => ({
      base: pair.base,
      quote: pair.quote,
      prices: pair.prices,
    })),
    // What backend-v2's holdings read (`HOLDINGS_PRICES_QUERY`).
    prices: await rows(
      "SELECT date, currency, amount, currency(amount) AS quote FROM prices ORDER BY date",
    ),
    broker: find(sheet.assets_hierarchy_data, "Assets:Broker")?.balance,
  };
}

export async function verifyNoneImplicitPrices(): Promise<void> {
  // The raw engine still draws no price from the buy back. Once it draws
  // stock's prices itself, drop stock-implicit-prices.ts.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": FIXTURES.buyBack },
    "main.bean",
  );
  const rawPrices = raw
    .getDirectives()
    .flatMap((directive) =>
      directive.type === "price" ? [directive.date] : [],
    );
  raw.free();
  deepStrictEqual(
    rawPrices,
    ["2026-08-03", "2026-08-06"],
    `the raw engine draws the NONE buy back's price now; drop stock-implicit-prices.ts (w31-routine/365; got ${JSON.stringify(rawPrices)})`,
  );

  const quote = (date: string, number: string) => [
    date,
    "QANONE",
    units(number, "USD"),
    "USD",
  ];
  const drawn = [
    quote("2026-08-03", "100.00"),
    quote("2026-08-06", "120.00"),
    quote("2026-08-11", "100.00"),
  ];
  const pair = (...prices: [string, string][]) => [
    {
      base: "QANONE",
      quote: "USD",
      prices: prices.map(([date, value]) => ({ date, value })),
    },
  ];
  deepStrictEqual(
    await surfaces("buy-back", FIXTURES.buyBack),
    {
      errors: [],
      commodities: pair(
        ["2026-08-03", "100.00"],
        ["2026-08-06", "120.00"],
        ["2026-08-11", "100.00"],
      ),
      prices: drawn,
      broker: { USD: "200.00" },
    },
    "a NONE buy back at an earlier sale's cost draws its price, and the holding reads 200 USD, as stock (w31-routine/365)",
  );
  deepStrictEqual(
    await surfaces("exact-lot", FIXTURES.exactLot),
    {
      errors: [],
      commodities: pair(["2026-08-03", "100.00"]),
      prices: [quote("2026-08-03", "100.00")],
      broker: { USD: "200.00" },
    },
    "a NONE sale at a lot's very cost and date reduces it and draws no price, as stock (w31-routine/365)",
  );
  for (const name of ["fifo", "strict"] as const) {
    deepStrictEqual(
      await surfaces(name, FIXTURES[name]),
      {
        errors: [],
        commodities: pair(
          ["2026-08-03", "100.00"],
          ["2026-08-06", "120.00"],
          ["2026-08-11", "100.00"],
        ),
        prices: drawn,
        broker: { USD: "200.00" },
      },
      `a ${name.toUpperCase()} sale takes the lot and the buy back draws its price, as stock (w31-routine/365)`,
    );
  }
  deepStrictEqual(
    await surfaces("date-glued-written-price", FIXTURES.dateGluedWrittenPrice),
    {
      errors: [],
      commodities: pair(
        ["2026-08-03", "100.00"],
        ["2026-08-06", "110.00"],
      ),
      prices: [
        quote("2026-08-03", "100.00"),
        quote("2026-08-06", "120.00"),
        quote("2026-08-06", "110.00"),
      ],
      broker: { USD: "220.00" },
    },
    "a date-glued written price under booking_method NONE stays in the stream and is last on the day, as stock (w31-routine/579)",
  );
  console.log(
    "✓ implicit_prices draws stock's prices on a NONE account (w31-routine/365, w31-routine/579)",
  );
}
