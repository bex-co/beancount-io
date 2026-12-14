/**
 * A sale written without its lot's cost currency, on the live engine through
 * the real services (w31-routine/198). Beancount 3.2.3 gives the cost spec the
 * currency of the posting's price (`-3 QACC {} @ 25 USD`), else the
 * transaction's one other currency, else the one cost currency the account
 * holds, and matches lots in that currency only: with a 10 EUR lot bought
 * before a 30 USD lot, the FIFO sale takes the USD lot and books 15 USD to
 * Income:Gains. rustledger 0.24.0 matched lots in every cost currency, so it
 * took the EUR lot and booked 30 EUR and -75 USD; a sale larger than the USD
 * lots took both, where stock refuses it. The parse writes the currency the
 * transaction gives into the braces (`withCostCurrencies`).
 *
 * Where neither the transaction nor the account's holdings tell the currency
 * (a USD and a EUR leg, lots in both), stock refuses the sale `Failed to
 * categorize posting 1` on the posting's line and leaves it out of every
 * balance, the pad after it included (`costCurrencyRefusals`). Where the
 * holdings tell it, two buys `{20}` and `{22}` against a USD leg into an
 * account of EUR lots are EUR lots; the engine took USD, and the sale for EUR
 * after them failed (`withHeldCostCurrencies`, w31-routine/202).
 *
 * The answers below are stock `bean-check` and `bean-query`'s on the same
 * text. Stock words the larger sale `Not enough lots to reduce "-7 QACC {}":
 * 5 QACC {30 USD, 2026-08-22}`; the engine says it in its own words.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { surfaces, units } from "./bare-total-cost-sale";

const BASE = [
  '2026-08-20 open Assets:Broker "FIFO"',
  "2026-08-20 open Assets:Cash USD",
  "2026-08-20 open Assets:CashEur EUR",
  "2026-08-20 open Income:Gains",
  "2026-08-20 open Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund"',
  "  Assets:Cash  1000 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund eur"',
  "  Assets:CashEur  1000 EUR",
  "  Equity:Opening-Balances",
  "",
  '2026-08-21 * "buy eur"',
  "  Assets:Broker  5 QACC {10 EUR}",
  "  Assets:CashEur  -50 EUR",
  "",
  '2026-08-22 * "buy usd"',
  "  Assets:Broker  5 QACC {30 USD}",
  "  Assets:Cash  -150 USD",
  "",
];

/** The sale for USD, and the gain stock books for it. */
const LEDGER = [
  ...BASE,
  '2026-08-23 * "sell"',
  "  Assets:Broker  -3 QACC {} @ 25 USD",
  "  Assets:Cash  75 USD",
  "  Income:Gains",
  "",
  "2026-08-24 balance Income:Gains  15 USD",
  "",
].join("\n");

/** A sale larger than the USD lots. */
const TOO_LARGE = [
  ...BASE,
  '2026-08-23 * "sell"',
  "  Assets:Broker  -7 QACC {} @ 25 USD",
  "  Assets:Cash  175 USD",
  "  Income:Gains",
  "",
].join("\n");

/** A sale against a USD and a EUR leg, then a pad the sale must not move. */
const UNCATEGORIZED = [
  ...BASE,
  '2026-08-23 * "sell"',
  "  Assets:Broker  -3 QACC {}",
  "  Assets:Cash  36 USD",
  "  Assets:CashEur  10 EUR",
  "  Income:Gains",
  "",
  "2026-08-24 pad Assets:CashEur Equity:Opening-Balances",
  "2026-08-25 balance Assets:CashEur  1000 EUR",
  "",
].join("\n");

/**
 * Two buys that leave their cost currency to the account's lots, all EUR:
 * stock books both as EUR lots and refuses the buy as unbalanced, so the
 * later sale for EUR takes all three lots (w31-routine/202). The engine took the USD
 * leg's currency and refused the sale `Not enough units`.
 */
const HELD = [
  '2026-08-20 open Assets:Broker "FIFO"',
  "2026-08-20 open Assets:Cash USD",
  "2026-08-20 open Assets:CashEur EUR",
  "2026-08-20 open Income:Gains",
  "2026-08-20 open Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund"',
  "  Assets:Cash  1000 USD",
  "  Assets:CashEur  1000 EUR",
  "  Equity:Opening-Balances",
  "",
  '2026-08-21 * "buy eur"',
  "  Assets:Broker  1 QACC {10 EUR}",
  "  Assets:CashEur  -10 EUR",
  "",
  '2026-08-22 * "buy"',
  "  Assets:Broker  1 QACC {20}",
  "  Assets:Broker  1 QACC {22}",
  "  Assets:Cash  -42 USD",
  "",
  '2026-08-23 * "sell"',
  "  Assets:Broker  -3 QACC {}",
  "  Assets:CashEur  60 EUR",
  "  Income:Gains",
  "",
].join("\n");

export async function verifyCostCurrencyInference(): Promise<void> {
  // The raw engine still takes the EUR lot for a sale priced in USD. Once it
  // gives `{}` the price's currency, as Beancount does, drop
  // withCostCurrencies and check costCurrencyRefusals against the engine.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": LEDGER }, "main.bean");
  const sale = (raw.getDirectives() as DirectiveJson[]).find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "sell",
  );
  raw.free();
  deepStrictEqual(
    sale?.type === "transaction" ? sale.postings[0]?.cost?.currency : null,
    "EUR",
    "the raw engine gives a sale's {} its price's currency now; check it matches stock, then drop the rewrite (w31-routine/198)",
  );
  // And takes the USD leg's currency for two buys the account's lots give
  // EUR. Once it takes theirs, drop withHeldCostCurrencies.
  const rawHeld = mod.Ledger.fromFiles({ "main.bean": HELD }, "main.bean");
  const buy = (rawHeld.getDirectives() as DirectiveJson[]).find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "buy",
  );
  rawHeld.free();
  deepStrictEqual(
    buy?.type === "transaction"
      ? buy.postings.map((posting) => posting.cost?.currency)
      : null,
    ["USD", "USD", undefined],
    "the raw engine gives a buy's cost the currency of the account's lots now; check it matches stock, then drop withHeldCostCurrencies (w31-routine/202)",
  );

  const lot = (cost: string, held: string, value: string, currency: string) => [
    "Assets:Broker",
    "QACC",
    cost,
    units(held, "QACC"),
    units(value, currency),
  ];
  deepStrictEqual(
    await surfaces("cost-currency-price", LEDGER),
    {
      errors: [],
      sales: { sell: { notBooked: false, cost: ["30 USD 2026-08-22"] } },
      trial: {
        "Assets:Broker": { QACC: "7" },
        "Assets:Cash": { USD: "925" },
        "Assets:CashEur": { EUR: "950" },
        "Income:Gains": { USD: "15" },
      },
      lots: [lot("10", "5", "50", "EUR"), lot("30", "2", "60", "USD")],
      balances: [
        ["Assets:Cash", units("925", "USD")],
        ["Assets:CashEur", units("950", "EUR")],
        ["Income:Gains", units("15", "USD")],
      ],
    },
    "a sale priced in USD takes the USD lot, as stock does (w31-routine/198)",
  );
  deepStrictEqual(
    await surfaces("cost-currency-too-large", TOO_LARGE),
    {
      errors: [
        [
          23,
          'Not enough units in Assets:Broker: requested 7, available 5; not enough to reduce (2026-08-23, "sell")',
        ],
      ],
      sales: { sell: { notBooked: true, cost: ["0 USD "] } },
      trial: {
        "Assets:Broker": { QACC: "10" },
        "Assets:Cash": { USD: "850" },
        "Assets:CashEur": { EUR: "950" },
      },
      lots: [lot("10", "5", "50", "EUR"), lot("30", "5", "150", "USD")],
      balances: [
        ["Assets:Cash", units("850", "USD")],
        ["Assets:CashEur", units("950", "EUR")],
      ],
    },
    "a sale priced in USD larger than the USD lots is refused, as stock refuses it (w31-routine/198)",
  );
  deepStrictEqual(
    await surfaces("cost-currency-uncategorized", UNCATEGORIZED),
    {
      errors: [[24, "Failed to categorize posting 1"]],
      sales: { sell: { notBooked: true, cost: ["10 EUR 2026-08-21"] } },
      trial: {
        "Assets:Broker": { QACC: "10" },
        "Assets:Cash": { USD: "850" },
        "Assets:CashEur": { EUR: "1000" },
      },
      lots: [lot("10", "5", "50", "EUR"), lot("30", "5", "150", "USD")],
      balances: [
        ["Assets:Cash", units("850", "USD")],
        ["Assets:CashEur", units("1000", "EUR")],
      ],
    },
    "a sale whose cost currency neither its legs nor the lots tell is refused on the posting and moves no balance or pad, as stock (w31-routine/198)",
  );
  // Stock lists one error for the buy, `Transaction does not balance:
  // (-42 USD, 42 EUR)`; the engine one for each currency, in its words.
  const soldOut = (cost: string) => [
    "Assets:Broker",
    "QACC",
    cost,
    {},
    {},
  ];
  deepStrictEqual(
    await surfaces("cost-currency-held", HELD),
    {
      errors: [
        [16, "Transaction does not balance: residual 42 EUR"],
        [16, "Transaction does not balance: residual -42 USD"],
      ],
      sales: {
        sell: {
          notBooked: false,
          cost: ["10 EUR 2026-08-21", "20 EUR 2026-08-22", "22 EUR 2026-08-22"],
        },
      },
      trial: {
        "Assets:Cash": { USD: "958" },
        "Assets:CashEur": { EUR: "1050" },
        "Income:Gains": { EUR: "-8" },
      },
      lots: [soldOut("10"), soldOut("20"), soldOut("22")],
      balances: [
        ["Assets:Cash", units("958", "USD")],
        ["Assets:CashEur", units("1050", "EUR")],
        ["Income:Gains", units("-8", "EUR")],
      ],
    },
    "two buys that leave their cost currency to the account's EUR lots are EUR lots, and the sale for EUR takes all three, as stock books them (w31-routine/202)",
  );

  // w31-routine/583: quoted lot labels containing `}`, `{`, `\"`, `#`, or `,`
  // must not cut BRACED short and skip cost-currency inference.
  for (const [slug, rawLabel] of [
    ["brace-close", "LOT}1"],
    ["brace-open", "a{LOT"],
    ["escaped-quote", 'LOT\\"}1'],
    ["hash-comma", "LOT}1#x,y"],
  ] as const) {
    const braceLedger = [
      '2026-08-20 open Assets:Broker "FIFO"',
      "2026-08-20 open Assets:Cash",
      "2026-08-20 open Income:Gains",
      '2026-08-21 * "buy eur"',
      `  Assets:Broker  1 QACC {100 EUR, "${rawLabel}"}`,
      "  Assets:Cash  -100 EUR",
      '2026-08-22 * "buy usd"',
      `  Assets:Broker  1 QACC {100 USD, "${rawLabel}"}`,
      "  Assets:Cash  -100 USD",
      '2026-08-23 * "sell"',
      `  Assets:Broker  -1 QACC {"${rawLabel}"} @ 110 USD`,
      "  Assets:Cash  110 USD",
      "  Income:Gains",
      "",
    ].join("\n");
    deepStrictEqual(
      await surfaces(`cost-currency-label-${slug}`, braceLedger),
      {
        errors: [],
        sales: { sell: { notBooked: false, cost: ["100 USD 2026-08-22"] } },
        trial: {
          "Assets:Broker": { QACC: "1" },
          "Assets:Cash": { EUR: "-100", USD: "10" },
          "Income:Gains": { USD: "-10" },
        },
        lots: [lot("100", "1", "100", "EUR")],
        balances: [
          ["Assets:Cash", { EUR: "-100", USD: "10" }],
          ["Income:Gains", units("-10", "USD")],
        ],
      },
      `sale with quoted label "${rawLabel}" takes the USD lot and books -10 USD gain (w31-routine/583)`,
    );
  }
  console.log(
    "✓ a sale without its lot's currency takes the lot of the currency stock gives it, one stock cannot tell is refused (w31-routine/198), a buy takes the currency of the account's lots (w31-routine/202), and quoted brace/escape lot labels keep cost-currency inference (w31-routine/583)",
  );
}
