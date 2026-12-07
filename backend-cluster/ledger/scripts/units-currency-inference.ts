/**
 * A posting written with a cost or a price and no units, on the live engine
 * through the real services (w31-routine/245). Beancount 3.2.3 takes the units
 * currency from the account's holdings before the transaction when they are
 * in exactly one currency (`categorize_by_currency`), and interpolates the
 * number in it: `Assets:CashEur  @ 1.10 USD` against `-110.00 USD` into an
 * account holding 50 EUR books 100 EUR, `Assets:Broker  {110.00 USD}` against
 * `-550.00 USD` beside 5 QAVTI books 5 QAVTI. rustledger 0.24.0 gives the
 * posting its price's currency (`110.00 USD @ 1.10 USD`, a residual of
 * 11 USD) and refuses the cost. The parse writes the holdings' currency in
 * front of the price or cost (`withHeldCostCurrencies`).
 *
 * Where the holdings do not settle it (an account holding nothing, or two
 * currencies), stock refuses the transaction `Could not resolve units
 * currency` on the posting's line and leaves it out of every balance, the pad
 * after it included (`costCurrencyRefusals`). The engine booked
 * `100.00 USD @ 1.00 USD` clean into an empty account.
 *
 * The answers below are stock `bean-check` and `bean-query`'s on the same
 * text.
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
  "2026-08-20 open Assets:CashEur",
  "2026-08-20 open Assets:CashGbp",
  "2026-08-20 open Assets:Short",
  "2026-08-20 open Income:Gains",
  "2026-08-20 open Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund"',
  "  Assets:Cash  2000 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-08-21 * "buy eur"',
  "  Assets:CashEur  50.00 EUR @ 1.10 USD",
  "  Assets:Cash",
  "",
  '2026-08-21 * "buy fund"',
  "  Assets:Broker  5 QAVTI {100.00 USD}",
  "  Assets:Cash",
  "",
];

/** A buy and a sale of each kind, into accounts holding one currency. */
const SETTLED = [
  ...BASE,
  '2026-08-22 * "buy more eur"',
  "  Assets:CashEur  @ 1.10 USD",
  "  Assets:Cash  -110.00 USD",
  "",
  '2026-08-23 * "sell eur"',
  "  Assets:CashEur  @ 1.20 USD",
  "  Assets:Cash  24.00 USD",
  "",
  '2026-08-24 * "cover"',
  "  Assets:Broker  {110.00 USD}",
  "  Assets:Cash  -550.00 USD",
  "",
  '2026-08-25 * "sell"',
  "  Assets:Broker  {100.00 USD} @ 120.00 USD",
  "  Assets:Cash  240.00 USD",
  "  Income:Gains  -40.00 USD",
  "",
  "2026-08-26 balance Assets:CashEur  130 EUR",
  "",
].join("\n");

/**
 * Into an account holding nothing, at a price and at a cost, and into one
 * holding two currencies; then a pad the first must not move.
 */
const REFUSED = [
  ...BASE,
  '2026-08-21 * "buy gbp"',
  "  Assets:CashEur  10.00 GBP @ 1.30 USD",
  "  Assets:Cash",
  "",
  '2026-08-22 * "cover"',
  "  Assets:CashGbp  @ 1.00 USD",
  "  Assets:Cash  -100.00 USD",
  "",
  '2026-08-23 * "sell"',
  "  Assets:Short  {10 USD}",
  "  Assets:Cash  -100.00 USD",
  "",
  '2026-08-24 * "two currencies"',
  "  Assets:CashEur  @ 1.10 USD",
  "  Assets:Cash  -110.00 USD",
  "",
  "2026-08-25 pad Assets:CashGbp Equity:Opening-Balances",
  "2026-08-26 balance Assets:CashGbp  5 GBP",
  "",
].join("\n");

export async function verifyUnitsCurrencyInference(): Promise<void> {
  // The raw engine still gives a posting with no units its price's currency.
  // Once it takes the account's, as Beancount does, drop the units rewrite in
  // withHeldCostCurrencies and check costCurrencyRefusals against it.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": SETTLED }, "main.bean");
  const buy = (raw.getDirectives() as DirectiveJson[]).find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "buy more eur",
  );
  raw.free();
  deepStrictEqual(
    buy?.type === "transaction" ? buy.postings[0]?.units?.currency : null,
    "USD",
    "the raw engine gives a posting with no units the account's currency now; check it matches stock, then drop the units rewrite (w31-routine/245)",
  );

  const lot = (cost: string, held: string, value: string) => [
    "Assets:Broker",
    "QAVTI",
    cost,
    units(held, "QAVTI"),
    units(value, "USD"),
  ];
  deepStrictEqual(
    await surfaces("units-currency-settled", SETTLED),
    {
      errors: [],
      sales: {
        cover: { notBooked: false, cost: ["110.00 USD "] },
        sell: { notBooked: false, cost: ["100.00 USD "] },
      },
      trial: {
        "Assets:Broker": { QAVTI: "8" },
        "Assets:Cash": { USD: "1049.0000" },
        "Assets:CashEur": { EUR: "130.00" },
        "Income:Gains": { USD: "-40.00" },
      },
      lots: [lot("100.00", "3", "300.00"), lot("110.00", "5", "550.00")],
      balances: [
        ["Assets:Cash", units("1049.0000", "USD")],
        ["Assets:CashEur", units("130.00", "EUR")],
        ["Income:Gains", units("-40.00", "USD")],
      ],
    },
    "a posting with a cost or a price and no units books in the one currency its account holds, as stock does (w31-routine/245)",
  );
  deepStrictEqual(
    await surfaces("units-currency-refused", REFUSED),
    {
      errors: [
        [26, "Could not resolve units currency"],
        [30, "Could not resolve units currency"],
        [34, "Could not resolve units currency"],
      ],
      sales: {
        cover: { notBooked: true, cost: [] },
        sell: { notBooked: true, cost: ["10 USD "] },
      },
      trial: {
        "Assets:Broker": { QAVTI: "5" },
        "Assets:Cash": { USD: "1432.0000" },
        "Assets:CashEur": { EUR: "50.00", GBP: "10.00" },
        "Assets:CashGbp": { GBP: "5" },
      },
      lots: [lot("100.00", "5", "500.00")],
      balances: [
        ["Assets:Cash", units("1432.0000", "USD")],
        ["Assets:CashEur", { EUR: "50.00", GBP: "10.00" }],
        ["Assets:CashGbp", units("5", "GBP")],
      ],
    },
    "a posting with no units whose account holds no currency or two is refused on its line and moves no balance or pad, as stock (w31-routine/245)",
  );
  console.log(
    "✓ a posting with a cost or a price and no units takes its account's one currency, and one whose holdings do not settle it is refused (w31-routine/245)",
  );
}
