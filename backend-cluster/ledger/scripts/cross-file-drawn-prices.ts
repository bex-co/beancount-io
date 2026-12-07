/**
 * The prices `implicit_prices` draws on a day booked in stock's order, on the
 * live engine through the real services (w31-routine/369). A sale `@ 120.00 USD` in
 * `main.bean`, on a higher line than the same-day buy in `lots.bean` that it
 * sells from, comes after the buy in stock's line order. rustledger 0.24.0
 * loads `main.bean`'s entries first, so it booked the sale first: a sale
 * written `{}` failed and drew no price, and one written at the lot's cost
 * opened a short lot that the buy then reduced, which drew no cost. The
 * ledger is booked again from one file in stock's order (`cross-file-lots.ts`,
 * w31-routine/178), and the prices are now taken from that run too, so the
 * commodities, BQL's `prices` table (which the hosted holdings read),
 * `getprice` and the `at_value` balance sheet read the sale's 120.00, as
 * stock does, under every booking method and with the include above or below
 * the sale.
 *
 * The answers below are stock `bean-check` and `bean-query` 3.2.3's on the
 * same text: prices 100.00 and 120.00 on 2026-08-03, `getprice` 120.00, and
 * the one unit left worth 120.00 USD.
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

const LOTS = [
  '2026-08-03 * "Buy"',
  "  Assets:Broker  2 QAXDP {100.00 USD}",
  "  Assets:Cash",
  "",
].join("\n");

/** The sale in `main.bean`, below the buy's line in `lots.bean`. */
function ledger(booking: string, spec: string, includeOnTop: boolean) {
  const include = 'include "lots.bean"';
  return {
    "main.bean": [
      'option "operating_currency" "USD"',
      'plugin "beancount.plugins.implicit_prices"',
      ...(includeOnTop ? [include] : []),
      "",
      `2026-08-01 open Assets:Broker${booking}`,
      "2026-08-01 open Assets:Cash",
      "2026-08-01 open Income:Gains",
      "",
      '2026-08-03 * "Sell"',
      `  Assets:Broker  -1 QAXDP ${spec} @ 120.00 USD`,
      "  Assets:Cash  120.00 USD",
      "  Income:Gains",
      "",
      ...(includeOnTop ? [] : [include, ""]),
    ].join("\n"),
    "lots.bean": LOTS,
  };
}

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
    ledgerId: `synthetic/cross-file-drawn-prices-${name}`,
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
      "SELECT getprice('QAXDP', 'USD', 2026-08-04) AS quote FROM #prices LIMIT 1",
    ),
    broker: find(sheet.assets_hierarchy_data, "Assets:Broker")?.balance,
  };
}

const quote = (number: string) => [
  "2026-08-03",
  "QAXDP",
  units(number, "USD"),
  "USD",
];

const STOCK = {
  errors: [],
  commodities: [
    {
      base: "QAXDP",
      quote: "USD",
      prices: [{ date: "2026-08-03", value: "120.00" }],
    },
  ],
  prices: [quote("100.00"), quote("120.00")],
  getprice: [["120.00"]],
  broker: { USD: "120.00" },
};

export async function verifyCrossFileDrawnPrices(): Promise<void> {
  // The raw engine still books main.bean's sale before the included buy, so
  // the sale fails and draws no price. Once it books a day by line across
  // files, drop the second booking in cross-file-lots.ts with its prices.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(ledger(' "FIFO"', "{}", true), "main.bean");
  const rawPrices = raw
    .getDirectives()
    .flatMap((directive) =>
      directive.type === "price" ? [directive.amount.number] : [],
    );
  raw.free();
  deepStrictEqual(
    rawPrices,
    ["100.00"],
    `the raw engine draws the sale's price now; it may book a day across files by line (w31-routine/369; got ${JSON.stringify(rawPrices)})`,
  );

  const cases: Array<[string, string, string, boolean]> = [
    ["default", "", "{}", true],
    ["strict", ' "STRICT"', "{}", true],
    ["fifo", ' "FIFO"', "{}", true],
    ["fifo-below", ' "FIFO"', "{}", false],
    ["lifo", ' "LIFO"', "{}", false],
    ["hifo", ' "HIFO"', "{}", true],
    ["strict-with-size", ' "STRICT_WITH_SIZE"', "{}", false],
    // Written at the lot's cost, the sale booked first opened a short lot,
    // and the buy that reduced it drew no cost.
    ["cost", "", "{100.00 USD}", true],
    ["cost-none", ' "NONE"', "{100.00 USD}", false],
  ];
  for (const [name, booking, spec, includeOnTop] of cases) {
    deepStrictEqual(
      await surfaces(name, ledger(booking, spec, includeOnTop)),
      STOCK,
      `a sale in main.bean below the same-day buy it sells from in an included file draws its price, as stock (${name}; w31-routine/369)`,
    );
  }
  console.log(
    "✓ a day booked in stock's order across files draws stock's prices (w31-routine/369)",
  );
}
