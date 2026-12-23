/**
 * An elided posting rounded as Beancount rounds it, on the live engine through
 * the real services (w31-routine/199). Stock rounds the residual it fills in to twice
 * the currency's tolerance, where `*` in `inferred_tolerance_default` is only
 * the fallback for a currency the transaction implies none for: three hotel
 * nights at `80.00 EUR @ 1.0937 USD` with the bank leg elided book
 * `-87.50 USD` each under `*:0.005`, so the statement's `-262.50 USD` balance
 * passes. rustledger 0.24.0 books `-87.496 USD`, and rounds `-20.057 USD` to
 * `-20.06 USD` where stock keeps it; it ignores `use_precise_interpolation`
 * and `infer_tolerance_from_cost`. The parse writes stock's number into the
 * elided line (`withStockInterpolation`).
 *
 * Without those options the engine rounds with stock's tolerance, but weighs
 * a `@@` total at face value where stock divides it to 28 digits, so at a tie
 * it rounds the other way: `222.49 EUR @@ 44.235 USD` and `0.45 USD` leave
 * an elided bank leg `-44.68 USD` where stock books `-44.69 USD`
 * (w31-routine/660). The parse writes stock's number there too.
 *
 * The answers below are stock `bean-check` and `bean-query`'s on the same
 * text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { fileMapRepoFactory } from "./single-file-repo";

const OPENS = [
  "2026-11-20 open Assets:Bank USD",
  "2026-11-20 open Assets:Eur",
  "2026-11-20 open Expenses:Travel",
  "2026-11-20 open Equity:Opening",
  "",
];

const night = (day: number) => [
  `2026-11-2${day} * "hotel" "night ${day}"`,
  "  Expenses:Travel  80.00 EUR @ 1.0937 USD",
  "  Assets:Bank",
  "",
];

/** The bank statement's three nights and its month-end balance. */
const HOTEL = [
  'option "inferred_tolerance_default" "*:0.005"',
  "",
  ...OPENS,
  ...night(1),
  ...night(2),
  ...night(3),
  "2026-11-24 balance Assets:Bank  -262.50 USD",
  "",
].join("\n");

/** A ledger with `options` and one transaction of `postings`. */
const ledger = (options: string[], postings: string[]): string =>
  [...options, "", ...OPENS, '2026-11-21 * "t"', ...postings, ""].join("\n");

/** The parse's errors and BQL's numbers for the elided postings' accounts. */
async function surfaces(name: string, source: string) {
  const files = { "main.bean": source };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const repo = fileMapRepoFactory(files) as never;
  const { table } = await new LedgerShellService(repo, {} as never).queryShell(
    {
      ledgerId: `synthetic/interpolation-${name}`,
      userId: undefined,
      query:
        "SELECT account, number, currency " +
        "WHERE account ~ 'Bank|Opening' ORDER BY date, account",
    },
  );
  return {
    errors: snapshot.errors.map((error) => [error.line, error.message]),
    rows: table?.rows,
  };
}

export async function verifyInterpolationRounding(): Promise<void> {
  // Since 0.25 the raw engine rounds the elided leg as Beancount does
  // (w6/m14). withStockInterpolation stays: under use_precise_interpolation
  // the engine still fills `-401.87 + 368.51 - 466.8 USD`'s elided leg
  // `500.2` where stock fills `500.16` (w6/m14 t009).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": HOTEL }, "main.bean");
  const first = (raw.getDirectives() as DirectiveJson[]).find(
    (directive) => directive.type === "transaction",
  );
  raw.free();
  deepStrictEqual(
    first?.type === "transaction" ? first.postings[1]?.units?.number : null,
    "-87.50",
    "the raw engine rounds an elided leg under `*:0.005`, as stock (w31-routine/199)",
  );

  deepStrictEqual(
    await surfaces("hotel", HOTEL),
    {
      errors: [],
      rows: [
        ["Assets:Bank", "-87.50", "USD"],
        ["Assets:Bank", "-87.50", "USD"],
        ["Assets:Bank", "-87.50", "USD"],
      ],
    },
    "three elided nights book -87.50 USD each and the statement's balance passes, as stock (w31-routine/199)",
  );
  deepStrictEqual(
    await surfaces(
      "decimals",
      ledger(
        ['option "inferred_tolerance_default" "*:0.005"'],
        ["  Assets:Bank  20.057 USD", "  Equity:Opening"],
      ),
    ),
    {
      errors: [],
      rows: [
        ["Assets:Bank", "20.057", "USD"],
        ["Equity:Opening", "-20.057", "USD"],
      ],
    },
    "`*` does not round a leg the transaction writes with more decimals, as stock (w31-routine/199)",
  );
  deepStrictEqual(
    await surfaces(
      "precise",
      ledger(
        ['option "use_precise_interpolation" "TRUE"'],
        [
          "  Assets:Bank  -401.87 USD",
          "  Assets:Bank  368.51 USD",
          "  Equity:Opening",
          "  Assets:Bank  -466.8 USD",
        ],
      ),
    ),
    {
      errors: [],
      rows: [
        ["Assets:Bank", "-401.87", "USD"],
        ["Assets:Bank", "368.51", "USD"],
        ["Assets:Bank", "-466.8", "USD"],
        ["Equity:Opening", "500.16", "USD"],
      ],
    },
    "use_precise_interpolation rounds with the smallest tolerance, as stock (w31-routine/199)",
  );
  deepStrictEqual(
    await surfaces(
      "from-cost",
      ledger(
        ['option "infer_tolerance_from_cost" "TRUE"'],
        ["  Equity:Opening", "  Assets:Eur  70.70 EUR @ 574.0 USD"],
      ),
    ),
    {
      errors: [],
      rows: [["Equity:Opening", "-40582", "USD"]],
    },
    "infer_tolerance_from_cost widens the rounding with the price, as stock (w31-routine/199)",
  );

  // The engine weighs `44.235 USD` at face value and rounds the tie
  // half-even; stock's 44.23500000000000000000000001 rounds up. When the raw
  // engine books -44.69, the `@@` half of the rewrite can go (w31-routine/660).
  const fx = (options: string[], total: string, fee: string, balance: string) =>
    `${ledger(options, [
      `  Assets:Eur  ${total}`,
      `  Expenses:Travel  ${fee}`,
      "  Assets:Bank",
    ])}2026-11-22 balance Assets:Bank  ${balance} ~ 0.001 USD\n`;
  const TIE = fx([], "222.49 EUR @@ 44.235 USD", "0.45 USD", "-44.69");
  const tie = mod.Ledger.fromFiles({ "main.bean": TIE }, "main.bean");
  const fill = (tie.getDirectives() as DirectiveJson[]).find(
    (directive) => directive.type === "transaction",
  );
  tie.free();
  deepStrictEqual(
    fill?.type === "transaction" ? fill.postings[2]?.units?.number : null,
    "-44.68",
    "the raw engine rounds an elided leg beside a `@@` total at a tie off stock's (w31-routine/660)",
  );
  deepStrictEqual(
    await surfaces("total-tie", TIE),
    { errors: [], rows: [["Assets:Bank", "-44.69", "USD"]] },
    "an elided leg beside a `@@` total at a tie books stock's -44.69 USD (w31-routine/660)",
  );
  deepStrictEqual(
    await surfaces(
      "total-tie-default",
      fx(
        ['option "inferred_tolerance_default" "USD:0.01"'],
        "52.61 EUR @@ 56.00 USD",
        "2.155 USD",
        "-58.15",
      ),
    ),
    { errors: [], rows: [["Assets:Bank", "-58.15", "USD"]] },
    "under USD:0.01 an elided leg beside a `@@` total at a tie books stock's -58.15 USD (w31-routine/660)",
  );
  console.log(
    "✓ an elided posting books the number stock rounds it to, under `*`, use_precise_interpolation and infer_tolerance_from_cost, and beside a `@@` total at a tie (w31-routine/199, w31-routine/660)",
  );
}
