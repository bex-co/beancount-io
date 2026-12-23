/**
 * What the reviews of w6/m14 found on the live engine through the real
 * services: a market value beside a newer trade, and the ledgers whose rows,
 * totals or errors read apart from stock's. The answers are stock `bean-check`
 * 3.2.3's and `bean-query` 0.2.0's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, rejects } from "node:assert";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles, withLedger } from "@/foundation/rustledger/engine";
import { singleFileRepoFactory } from "./single-file-repo";

const OPENS = [
  'option "operating_currency" "USD"',
  "2024-01-01 open Assets:Broker",
  "2024-01-01 open Assets:Cash",
  "2024-01-01 open Equity:Opening",
];
const FUND = ['2024-01-02 * "Fund"', "  Assets:Cash  2000 USD", "  Equity:Opening"];
const BUY = [
  '2024-01-10 * "Buy"',
  "  Assets:Broker  10 STOCK {150 USD}",
  "  Assets:Cash  -1500 USD",
];
const QUOTE = "2024-01-05 price STOCK 200 USD";

const text = (...lines: string[]) => [...OPENS, ...lines, ""].join("\n");

async function rowsOf(source: string, query: string): Promise<unknown> {
  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const { table } = await shell.queryShell({
    ledgerId: "synthetic/traded-prices",
    userId: undefined,
    query,
  });
  return table?.rows;
}

const errorsOf = async (source: string) =>
  (await parseLedgerFiles({ "main.bean": source }, "main.bean")).errors
    .filter(({ severity }) => severity === "error")
    .map(({ line, message }) => [line, message]);

export async function verifyTradedPrices(): Promise<void> {
  const quoted = text(...FUND, QUOTE, ...BUY);
  const raw = await withLedger(
    { "main.bean": quoted },
    "main.bean",
    (ledger) => ledger.query("SELECT DISTINCT getprice('STOCK', 'USD')").rows,
  );
  deepStrictEqual(
    raw,
    [["150"]],
    "the raw engine values at the price directives alone now: delete traded-prices.ts and its README section (w6/m14)",
  );
  deepStrictEqual(
    await rowsOf(quoted, "BALANCES AT value"),
    [
      ["Assets:Broker", { USD: "2000" }],
      ["Assets:Cash", { USD: "500" }],
      ["Equity:Opening", { USD: "-2000" }],
    ],
    "BALANCES AT value reads the last quote, not a later purchase's cost (w6/m14)",
  );
  deepStrictEqual(
    await rowsOf(
      quoted,
      "SELECT value(sum(position)), convert(sum(position), 'USD'), getprice('STOCK', 'USD') WHERE account = 'Assets:Broker' GROUP BY 3",
    ),
    [[{ USD: "2000" }, { USD: "2000" }, "200"]],
    "value(), convert() and getprice() read it too (w6/m14)",
  );
  deepStrictEqual(
    await rowsOf(quoted, "SELECT date, currency, amount FROM #prices"),
    [["2024-01-05", "STOCK", { USD: "200" }]],
    "#prices lists the ledger's own price alone (w6/m14)",
  );

  // The trade is priced the other way round from the quote: 0.9 stays exact.
  // The engine pads a rate it divides, as the one on the trade's day, with zeros.
  const inverse = text(
    ...FUND,
    "2024-01-05 price USD 0.9 EUR",
    '2024-03-01 * "Exchange"',
    "  Assets:Broker  100 EUR @ 1.2 USD",
    "  Assets:Cash  -120 USD",
  );
  deepStrictEqual(
    await rowsOf(
      inverse,
      "SELECT convert(sum(position), 'EUR'), getprice('USD', 'EUR', 2024-03-01), getprice('USD', 'EUR', 2024-06-01) WHERE account = 'Assets:Cash' GROUP BY 2, 3",
    ),
    [[{ EUR: "1692.0" }, "0.900000000000000000000", "0.9"]],
    "a trade priced opposite to the quote leaves the quote as written (w6/m14)",
  );

  const unquoted = text(...FUND, ...BUY);
  for (const statement of ["BALANCES", "JOURNAL 'Assets:Broker'"]) {
    await rejects(
      rowsOf(unquoted, `${statement} AT value`),
      /AT value needs a price for STOCK:/u,
      `${statement} AT value names the commodity without a price (w6/m14)`,
    );
  }
  deepStrictEqual(
    await rowsOf(unquoted, "BALANCES AT value WHERE account ~ 'Cash'"),
    [["Assets:Cash", { USD: "500" }]],
    "AT value answers accounts that hold none of it (w6/m14)",
  );
  // The commodity held without a cost is in units in stock and the engine.
  const gifted = text(
    ...FUND,
    ...BUY,
    "2024-01-01 open Assets:Vault",
    '2024-01-11 * "Gift"',
    "  Assets:Vault  3 STOCK",
    "  Equity:Opening",
  );
  deepStrictEqual(
    [
      await rowsOf(gifted, "BALANCES AT value WHERE account ~ 'Vault'"),
      await rowsOf(gifted, "JOURNAL 'Assets:Vault' AT value"),
    ],
    [
      [["Assets:Vault", { STOCK: "3" }]],
      [["2024-01-11", "*", "", "Gift", "Assets:Vault", { STOCK: "3" }, { STOCK: "3" }]],
    ],
    "AT value answers an account that holds the commodity without a cost, as stock (w6/m14)",
  );

  // Stock books the lot under its label and date, and warns.
  const lots = "SELECT cost_number, cost_date, cost_label WHERE currency = 'STOCK'";
  for (const [cost, date, label] of [
    ['{{"lot1", 100 # 5 USD}}', "2024-02-01", "lot1"],
    ["{{2023-12-31, 100 # 5 USD}}", "2023-12-31", null],
  ] as const) {
    deepStrictEqual(
      await rowsOf(
        text('2024-02-01 * "Buy"', `  Assets:Broker  10 STOCK ${cost}`, "  Assets:Cash"),
        lots,
      ),
      [["0.5", date, label]],
      `${cost} keeps its lot, date and label (w6/m14)`,
    );
  }

  // A failed sale books none of its postings, a `#`-flagged one neither.
  deepStrictEqual(
    await rowsOf(
      text(
        '2024-01-05 * "Buy"',
        "  Assets:Broker  5 STOCK {100 USD}",
        "  Assets:Cash  -500 USD",
        '2024-02-01 * "Sell"',
        "  # Assets:Cash  1000 USD",
        "  Assets:Broker  -10 STOCK {100 USD}",
      ),
      "SELECT sum(number) WHERE account = 'Assets:Cash'",
    ),
    [["-500"]],
    "a `#`-flagged posting of a refused sale moves no cash (w6/m14)",
  );

  // A pad beside each option line 0.25 files under the parse.
  const pad = [
    "2024-01-02 pad Assets:Cash Equity:Opening",
    "2024-01-03 balance Assets:Cash  100 USD",
  ];
  for (const option of [
    'option "inferred_tolerance_multiplier" "0.5"',
    'option "title" "a"\noption "title" "b"',
  ]) {
    deepStrictEqual(
      await rowsOf(
        `${option}\n${text(...pad)}`,
        "SELECT date, type FROM #entries WHERE type != 'open'",
      ),
      [
        ["2024-01-02", "pad"],
        ["2024-01-02", "transaction"],
        ["2024-01-03", "balance"],
      ],
      `a query beside a pad and ${option} answers, the pad listed (w6/m14)`,
    );
  }

  // The pad ledger is read as a rewritten copy: `*` lists no line of it.
  deepStrictEqual(
    (
      (await rowsOf(text(...pad), "SELECT * FROM #entries")) as unknown[][]
    ).map(([, type, filename, lineno]) => [type, filename, lineno]),
    [
      ["open", "main.bean", 2],
      ["open", "main.bean", 3],
      ["open", "main.bean", 4],
      ["pad", "main.bean", 5],
      ["transaction", "main.bean", 5],
      ["balance", "main.bean", 6],
    ],
    "SELECT * FROM #entries beside a pad gives each entry's own file and line (w6/m14)",
  );

  // One blank posting fills two currencies: both balances are check_closing's,
  // which stock reports at `<check_closing>:0`, in no file.
  deepStrictEqual(
    (
      await errorsOf(
        text(
          'plugin "beancount.plugins.check_closing"',
          'plugin "beancount.plugins.check_drained"',
          '2024-02-10 * "Refund"',
          "  Assets:Cash  3 USD",
          "  Assets:Cash  4 EUR",
          "  Assets:Broker",
          "    closing: TRUE",
          "2024-03-01 close Assets:Broker",
        ),
      )
    )
      .map(([line, message]) => [line, /0 [A-Z]{3}/u.exec(String(message))?.[0]])
      .sort(),
    [
      [null, "0 EUR"],
      [null, "0 USD"],
      [12, "0 EUR"],
      [12, "0 USD"],
    ].sort(),
    "a blank closing posting that fills two currencies is checked in both (w6/m14)",
  );

  deepStrictEqual(
    await rowsOf(
      text(
        '2024-01-02 * "The {USD} fee" ; {USD}',
        "  Assets:Cash  -1 USD",
        "  Equity:Opening",
      ),
      "SELECT filename, lineno",
    ),
    [
      ["main.bean", 6],
      ["main.bean", 7],
    ],
    "{USD} in a narration or a comment is no cost: filename and lineno answer (w6/m14)",
  );

  deepStrictEqual(
    (
      await errorsOf(
        text(
          '2024-01-05 * "Buy"',
          "  Assets:Broker  2 /6E {1.0850 USD}",
          "  Assets:Cash",
          "2024-01-10 balance Assets:Broker  2 /6E",
          "2024-01-10 balance Assets:Broker  3 /6E",
        ),
      )
    ).filter(([, message]) => String(message).startsWith("Duplicate")),
    [[9, "Duplicate balance assertion with different amounts"]],
    "two /6E figures for one day are refused, as stock refuses them (w6/m14)",
  );

  // A posting's own `filename` or `lineno`: an error, and the entry still books.
  const receipt = text(
    '2024-02-01 * "Lunch"',
    "  Assets:Cash  -10 USD",
    '    filename: "receipt.pdf"',
    "  Equity:Opening",
    "2024-02-02 balance Assets:Cash  -10 USD",
  );
  deepStrictEqual(
    [
      (await errorsOf(receipt)).map(([line]) => line),
      await rowsOf(receipt, "SELECT sum(number) WHERE account = 'Assets:Cash'"),
    ],
    [[5], [["-10"]]],
    "a posting with a filename key is reported and its transaction booked, as stock (w6/m14)",
  );

  const lunch = (tag: string) => [
    String.raw`2024-02-01 * "Cafe" "A \"set\" lunch"${tag}`,
    "  Assets:Cash  -10 USD",
    "  Equity:Opening",
  ];
  deepStrictEqual(
    (
      await errorsOf(
        text(
          'plugin "beancount.plugins.noduplicates"',
          "pushtag #trip",
          ...lunch(""),
          "poptag #trip",
          ...lunch(" #trip"),
        ),
      )
    ).map(([line]) => line),
    [11],
    "a copy with an escaped quote and a pushed tag is reported on its line (w6/m14)",
  );
  console.log(
    "✓ market values read the ledger's quotes, not a newer trade; labelled totals, refused sales, pads, options, futures and duplicates answer as stock (w6/m14)",
  );
}
