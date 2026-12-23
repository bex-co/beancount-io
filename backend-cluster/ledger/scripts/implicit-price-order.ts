/**
 * A day's written and drawn prices in stock's order, on the live engine
 * through the real services (w31-routine/368). Stock sorts a day's entries by line
 * alone and lists each price `implicit_prices` draws at its transaction's
 * line, so a `price QAORD 110.00 USD` written below a same-day buy at
 * `{100.00 USD}` is the day's last quote: the holding of 2 reads 220 USD.
 * rustledger 0.24.0 lists the day's written prices first and the ones it draws
 * after them, so the commodities, BQL's `prices` table (which the hosted
 * holdings read), `getprice` and the `at_value` balance sheet read the buy's
 * 100.00 and 200 USD, under every booking method. Of two same-day buys in two
 * files, stock's last quote is the one on the higher line; the engine's was
 * the one in the file it loads last. The parse lists each day's prices in
 * stock's order (`stock-implicit-prices.ts`).
 *
 * The answers below are stock `bean-check` and `bean-query` 3.2.3's and
 * `bea report balance-sheet -x at_value`'s on the same text. A price written
 * on a lower line than the buy is the control: the buy's price is the last.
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

const HEAD = [
  'option "operating_currency" "USD"',
  'plugin "beancount.plugins.implicit_prices"',
];

const opens = (booking: string, ...accounts: string[]) => [
  "",
  ...accounts.map((account) => `2026-08-01 open ${account}${booking}`),
  "2026-08-01 open Assets:Cash",
];

const buy = (account: string, count: string, cost: string, narration = "Buy") => [
  "",
  `2026-08-03 * "${narration}"`,
  `  ${account}  ${count} QAORD {${cost} USD}`,
  "  Assets:Cash",
];

const PRICE = "2026-08-03 price QAORD 110.00 USD";

/** A price written below the buy, in one file. */
const below = (booking: string) => ({
  "main.bean": [
    ...HEAD,
    ...opens(booking, "Assets:Broker"),
    ...buy("Assets:Broker", "2", "100.00"),
    "",
    PRICE,
    "",
  ].join("\n"),
});

const FIXTURES = {
  // The price on line 11 of an included file, the buy on line 8 of main.bean.
  twoFiles: {
    "main.bean": [
      ...HEAD,
      'include "prices.bean"',
      ...opens(' "FIFO"', "Assets:Broker"),
      ...buy("Assets:Broker", "2", "100.00"),
      "",
    ].join("\n"),
    "prices.bean": `${"\n".repeat(10)}${PRICE}\n`,
  },
  // The control: the price written above the buy.
  above: {
    "main.bean": [
      ...HEAD,
      ...opens(' "FIFO"', "Assets:Broker"),
      "",
      PRICE,
      ...buy("Assets:Broker", "2", "100.00"),
      "",
    ].join("\n"),
  },
  // Two buys, the one in the file loaded last on the lower line.
  drawnInTwoFiles: {
    "main.bean": [
      ...HEAD,
      'include "other.bean"',
      ...opens(' "FIFO"', "Assets:Broker", "Assets:Other"),
      ...buy("Assets:Broker", "2", "100.00", "Buy here"),
      "",
    ].join("\n"),
    "other.bean": `${buy("Assets:Other", "1", "120.00", "Buy there")
      .slice(1)
      .join("\n")}\n`,
  },
  // w31-routine/579: date-glued price, glued amount, all-glued price, and
  // date-glued transaction with a spaced price below it.
  dateGluedPrice: {
    "main.bean": [
      ...HEAD,
      ...opens("", "Assets:Broker"),
      ...buy("Assets:Broker", "2", "100.00"),
      "",
      "2026-08-03price QAORD 110.00 USD",
      "",
    ].join("\n"),
  },
  gluedAmount: {
    "main.bean": [
      ...HEAD,
      ...opens("", "Assets:Broker"),
      ...buy("Assets:Broker", "2", "100.00"),
      "",
      "2026-08-03 price QAORD 110.00USD",
      "",
    ].join("\n"),
  },
  allGluedPrice: {
    "main.bean": [
      ...HEAD,
      ...opens("", "Assets:Broker"),
      ...buy("Assets:Broker", "2", "100.00"),
      "",
      "2026-08-03priceQAORD 110.00USD",
      "",
    ].join("\n"),
  },
  dateGluedTxn: {
    "main.bean": [
      ...HEAD,
      ...opens("", "Assets:Broker"),
      "",
      '2026-08-03*"Buy"',
      "  Assets:Broker  2 QAORD {100.00 USD}",
      "  Assets:Cash",
      "",
      PRICE,
      "",
    ].join("\n"),
  },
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

async function surfaces(name: string, files: Record<string, string>) {
  const repo = fileMapRepoFactory(files) as never;
  const params = {
    ledgerId: `synthetic/implicit-price-order-${name}`,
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
    getprice: await rows(
      "SELECT getprice('QAORD', 'USD', 2026-08-04) AS quote FROM #prices LIMIT 1",
    ),
    broker: find(sheet.assets_hierarchy_data, "Assets:Broker")?.balance,
  };
}

const quote = (number: string) => [
  "2026-08-03",
  "QAORD",
  units(number, "USD"),
  "USD",
];

const day = (value: string) => [
  {
    base: "QAORD",
    quote: "USD",
    prices: [{ date: "2026-08-03", value }],
  },
];

export async function verifyImplicitPriceOrder(): Promise<void> {
  // Since 0.25 the raw engine lists a day's prices by line, as stock does
  // (w6/m14). The reordering stays: without it a written price and a drawn
  // one of the same day and pair still come in the other order elsewhere
  // (w6/m14 t009).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(below(' "FIFO"'), "main.bean");
  const rawPrices = raw
    .getDirectives()
    .flatMap((directive) =>
      directive.type === "price" ? [directive.amount.number] : [],
    );
  raw.free();
  deepStrictEqual(
    rawPrices,
    ["100.00", "110.00"],
    `the raw engine lists a day's prices by line, as stock (w31-routine/368; got ${JSON.stringify(rawPrices)})`,
  );

  const later = {
    errors: [],
    commodities: day("110.00"),
    prices: [quote("100.00"), quote("110.00")],
    getprice: [["110.00"]],
    broker: { USD: "220.00" },
  };
  for (const booking of [
    "",
    ' "STRICT"',
    ' "FIFO"',
    ' "LIFO"',
    ' "HIFO"',
    ' "NONE"',
    ' "STRICT_WITH_SIZE"',
  ]) {
    deepStrictEqual(
      await surfaces(
        `below-${booking.replace(/\W/gu, "").toLowerCase() || "default"}`,
        below(booking),
      ),
      later,
      `a price written below a same-day buy is the day's last quote, as stock (${booking.trim() || "default booking"}; w31-routine/368)`,
    );
  }
  deepStrictEqual(
    await surfaces("two-files", FIXTURES.twoFiles),
    later,
    "a price on a higher line of another file is the day's last quote, as stock (w31-routine/368)",
  );
  deepStrictEqual(
    await surfaces("above", FIXTURES.above),
    {
      errors: [],
      commodities: day("100.00"),
      prices: [quote("110.00"), quote("100.00")],
      getprice: [["100.00"]],
      broker: { USD: "200.00" },
    },
    "a price written above a same-day buy gives way to the buy's, as stock (w31-routine/368)",
  );
  deepStrictEqual(
    await surfaces("drawn-in-two-files", FIXTURES.drawnInTwoFiles),
    {
      errors: [],
      commodities: day("100.00"),
      prices: [quote("120.00"), quote("100.00")],
      getprice: [["100.00"]],
      broker: { USD: "200.00" },
    },
    "of two same-day buys in two files, the one on the higher line draws the day's last quote, as stock (w31-routine/368)",
  );
  for (const [name, fixture] of [
    ["date-glued-price", FIXTURES.dateGluedPrice],
    ["glued-amount", FIXTURES.gluedAmount],
    ["all-glued-price", FIXTURES.allGluedPrice],
    ["date-glued-txn", FIXTURES.dateGluedTxn],
  ] as const) {
    deepStrictEqual(
      await surfaces(name, fixture),
      later,
      `${name} reads in stock's line order across snapshot, commodities, BQL getprice, and at_value balance sheet (w31-routine/579)`,
    );
  }
  console.log(
    "✓ a day's written and drawn prices read in stock's line order (w31-routine/368, w31-routine/579)",
  );
}
