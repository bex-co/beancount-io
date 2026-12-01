/**
 * A compound cost with one number left out, on the live engine through the
 * real services (w31/189). Beancount 3.2.3 fills the missing number from the
 * transaction's balance: `10 QACMP {# 5 USD}` paid with 1005 USD is a lot at
 * 100.50 USD a unit, as `{100 # USD}` is, and a sale written
 * `-10 QACMS {# 5 USD} @ 120 USD` books its one 100 USD lot by currency alone,
 * for a 195 USD gain. rustledger 0.24.0 read the missing number as zero: the
 * buy was refused `Transaction does not balance: residual -1000 USD` with a
 * 0.50 USD lot, and the sale found no lot. The parse hands the engine the
 * currency-only `{USD}` Beancount books it as (`withCurrencyOnlyCompoundCosts`).
 *
 * The answers below are stock `bean-check` and `bean-query`'s on the same
 * text. With two lots under STRICT, stock refuses the sale as ambiguous, since
 * it matches neither number, and leaves it out of every balance; the engine
 * refuses it too, in its own words.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { surfaces, units } from "./bare-total-cost-sale";

const LEDGER = [
  "2026-08-20 open Assets:Broker",
  "2026-08-20 open Assets:Cash USD",
  "2026-08-20 open Income:Gains USD",
  "2026-08-20 open Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund"',
  "  Assets:Cash  3000 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-08-21 * "buy"',
  "  Assets:Broker  10 QACMP {# 5 USD}",
  "  Assets:Cash  -1005 USD",
  "",
  '2026-08-21 * "buy, total left out"',
  '  Assets:Broker  10 QACMT {100 # USD, "t1"}',
  "  Assets:Cash  -1005 USD",
  "",
  '2026-08-21 * "buy to sell"',
  "  Assets:Broker  10 QACMS {100 USD}",
  "  Assets:Cash  -1000 USD",
  "",
  '2026-08-22 * "sell"',
  "  Assets:Broker  -10 QACMS {# 5 USD} @ 120 USD",
  "  Assets:Cash  1195 USD",
  "  Income:Gains",
  "",
].join("\n");

/** The same ledger holding a second QACMS lot, booked STRICT. */
const AMBIGUOUS = LEDGER.replace(
  "2026-08-20 open Assets:Broker",
  '2026-08-20 open Assets:Broker "STRICT"',
).replace(
  '2026-08-21 * "buy to sell"',
  [
    '2026-08-21 * "buy to sell"',
    "  Assets:Broker  10 QACMS {110 USD}",
    "  Assets:Cash  -1100 USD",
    "",
    '2026-08-21 * "buy to sell, second lot"',
  ].join("\n"),
);

export async function verifyCompoundCostInterpolation(): Promise<void> {
  // The raw engine still reads the left-out number as zero, a deviation
  // upstream keeps on purpose (rustledger#1943). Once it fills the number from
  // the balance, as Beancount does, drop withCurrencyOnlyCompoundCosts.
  const mod = await loadRustledger();
  const buy = LEDGER.slice(0, LEDGER.indexOf('2026-08-21 * "buy, total'));
  const raw = mod.Ledger.fromFiles({ "main.bean": buy }, "main.bean");
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  deepStrictEqual(
    rawErrors,
    ["Transaction does not balance: residual -1000 USD"],
    "the raw engine fills a left-out compound number now; check it books {# 5 USD} as stock does, then drop the rewrite (w31/189)",
  );

  const lot = (currency: string, cost: string, held: string, value: string) => [
    "Assets:Broker",
    currency,
    cost,
    units(held, currency),
    units(value, "USD"),
  ];
  deepStrictEqual(
    await surfaces("compound-booked", LEDGER),
    {
      errors: [],
      sales: { sell: { notBooked: false, cost: ["100 USD 2026-08-21"] } },
      trial: {
        "Assets:Broker": { QACMP: "10", QACMT: "10" },
        "Assets:Cash": { USD: "1185" },
        "Income:Gains": { USD: "-195" },
      },
      lots: [
        lot("QACMP", "100.5", "10", "1005.0"),
        ["Assets:Broker", "QACMS", "100", {}, {}],
        lot("QACMT", "100.5", "10", "1005.0"),
      ],
      balances: [
        ["Assets:Cash", units("1185", "USD")],
        ["Income:Gains", units("-195", "USD")],
      ],
    },
    "a buy with a left-out compound number books the lot the balance gives, and a sale books its one lot, as stock does (w31/189)",
  );
  deepStrictEqual(
    await surfaces("compound-ambiguous", AMBIGUOUS),
    {
      errors: [
        [
          26,
          'Ambiguous lot match for QACMS: 2 lots match in Assets:Broker (2026-08-22, "sell")',
        ],
      ],
      sales: { sell: { notBooked: true, cost: ["0 USD "] } },
      trial: {
        "Assets:Broker": { QACMP: "10", QACMS: "20", QACMT: "10" },
        "Assets:Cash": { USD: "-1110" },
      },
      lots: [
        lot("QACMP", "100.5", "10", "1005.0"),
        lot("QACMS", "100", "10", "1000"),
        lot("QACMS", "110", "10", "1100"),
        lot("QACMT", "100.5", "10", "1005.0"),
      ],
      balances: [["Assets:Cash", units("-1110", "USD")]],
    },
    "a sale with a left-out compound number matching two lots is refused and counted nowhere, as stock refuses it (w31/189)",
  );
  console.log(
    "✓ a compound cost with a number left out books the lot the balance gives, and a sale books its lot by currency, as stock (w31/189)",
  );
}
