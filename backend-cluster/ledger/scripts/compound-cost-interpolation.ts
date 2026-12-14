/**
 * A compound cost with one number left out, on the live engine through the
 * real services (w31-routine/189). Beancount 3.2.3 fills the missing number from the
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
    "the raw engine fills a left-out compound number now; check it books {# 5 USD} as stock does, then drop the rewrite (w31-routine/189)",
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
    "a buy with a left-out compound number books the lot the balance gives, and a sale books its one lot, as stock does (w31-routine/189)",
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
    "a sale with a left-out compound number matching two lots is refused and counted nowhere, as stock refuses it (w31-routine/189)",
  );
  console.log(
    "✓ a compound cost with a number left out books the lot the balance gives, and a sale books its lot by currency, as stock (w31-routine/189)",
  );
}

/**
 * Units left out at a full compound cost (w31-routine/218): a broker fill with the
 * commission folded into the basis. Stock fills them as `(weight − total) /
 * per-unit` and books `5.00 QACU {11 USD}`; rustledger 0.24.0 refused the
 * buy and left the units empty, and that empty number failed every read of
 * the ledger. The parse writes stock's number in (`withStockCompoundUnits`).
 */
const UNITS_LEFT_OUT = [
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
  "  Assets:Broker  QACU {10 # 5 USD}",
  "  Assets:Cash  -55.00 USD",
  "",
  '2026-08-21 * "buy, labelled"',
  '  Assets:Broker  QACL {10 # 5.5 USD, "c1"}',
  "  Assets:Cash  -55.00 USD",
  "",
  '2026-08-22 * "sell"',
  "  Assets:Broker  -5 QACU {}",
  "  Assets:Cash  60.00 USD",
  "  Income:Gains",
  "",
].join("\n");

/**
 * Units left out at a total cost alone: stock reports "Cannot infer per-unit
 * cost only from total" on the posting's line (and then crashes in
 * validation), and books none of it.
 */
const TOTAL_ONLY = [
  "2026-08-20 open Assets:Broker",
  "2026-08-20 open Assets:Cash USD",
  "2026-08-20 open Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund"',
  "  Assets:Cash  3000 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-08-21 * "buy, total only"',
  "  Assets:Broker  QACT {{55 USD}}",
  "  Assets:Cash  -55.00 USD",
  "",
].join("\n");

export async function verifyCompoundCostUnits(): Promise<void> {
  // The raw engine still refuses units left out at a compound cost. Once it
  // fills them as Beancount does, drop withStockCompoundUnits.
  const mod = await loadRustledger();
  const buy = UNITS_LEFT_OUT.slice(0, UNITS_LEFT_OUT.indexOf('2026-08-21 * "buy, labelled"'));
  const raw = mod.Ledger.fromFiles({ "main.bean": buy }, "main.bean");
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  deepStrictEqual(
    rawErrors,
    [
      'interpolation failed: cannot interpolate the units number for the Assets:Broker posting: a compound cost `{a # b}` can balance at two different units numbers, one positive and one negative (2026-08-21, "buy")',
    ],
    "the raw engine fills units left out at a compound cost now; check it books {10 # 5 USD} as stock does, then drop the rewrite (w31-routine/218)",
  );

  // Stock 3.2.3's bean-query answers: 5.00 QACU at 11 USD, sold for a 5 USD
  // gain, and 4.95 QACL at 11.11111111111111111111111111 USD, whose book
  // value is 4.95 times that to 28 digits (bean-query prints it `55 USD` at
  // the ledger's display precision). The engine books the lot at stock's
  // figure, not its own 29-digit one, whose book value rounded to 55
  // (w31-routine/334).
  deepStrictEqual(
    await surfaces("compound-units", UNITS_LEFT_OUT),
    {
      errors: [],
      sales: { sell: { notBooked: false, cost: ["11 USD 2026-08-21"] } },
      trial: {
        "Assets:Broker": { QACL: "4.95" },
        "Assets:Cash": { USD: "2950.00" },
        "Income:Gains": { USD: "-5.00" },
      },
      lots: [
        [
          "Assets:Broker",
          "QACL",
          "11.11111111111111111111111111",
          units("4.95", "QACL"),
          units("54.99999999999999999999999999", "USD"),
        ],
        ["Assets:Broker", "QACU", "11", {}, {}],
      ],
      balances: [
        ["Assets:Cash", units("2950.00", "USD")],
        ["Income:Gains", units("-5.00", "USD")],
      ],
    },
    "units left out at a compound cost are filled from the balance and booked at per-unit + total / units, as stock books them (w31-routine/218)",
  );
  deepStrictEqual(
    await surfaces("compound-units-total-only", TOTAL_ONLY),
    {
      errors: [[10, "Cannot infer per-unit cost only from total"]],
      sales: {},
      trial: { "Assets:Cash": { USD: "3000" } },
      lots: [],
      balances: [["Assets:Cash", units("3000", "USD")]],
    },
    "units left out at a total cost alone are refused on the posting's line in stock's words, and every read still answers (w31-routine/218)",
  );

  // w31-routine/583: quoted lot labels containing `}`, `{`, or `\"` before `#`
  // still trigger compound units interpolation.
  for (const [slug, rawLabel] of [
    ["brace-close", "lot}1"],
    ["brace-open", "a{b"],
    ["escaped-quote", 'a\\"}b'],
  ] as const) {
    const labeled = [
      "2026-08-20 open Assets:Broker",
      "2026-08-20 open Assets:Cash USD",
      '2026-08-21 * "buy"',
      `  Assets:Broker  QAR {"${rawLabel}", 10 # 5 USD}`,
      "  Assets:Cash  -55.00 USD",
      "",
    ].join("\n");
    deepStrictEqual(
      await surfaces(`compound-units-label-${slug}`, labeled),
      {
        errors: [],
        sales: {},
        trial: {
          "Assets:Broker": { QAR: "5.00" },
          "Assets:Cash": { USD: "-55.00" },
        },
        lots: [
          [
            "Assets:Broker",
            "QAR",
            "11",
            units("5.00", "QAR"),
            units("55.00", "USD"),
          ],
        ],
        balances: [["Assets:Cash", units("-55.00", "USD")]],
      },
      `units left out at compound cost with quoted label "${rawLabel}" book 5.00 QAR {11 USD} (w31-routine/583)`,
    );
  }
  console.log(
    "✓ units left out at a compound cost book as stock books them (quoted brace/escape labels included, w31-routine/583), and at a total cost alone are refused in stock's words, without failing the ledger (w31-routine/218)",
  );
}
