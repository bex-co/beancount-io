/**
 * A price in another currency than its posting's cost, on the live engine
 * (w6/m14). Stock 3.2.3 reports `10 HOOL {100 USD} @ 95 EUR` and books it as
 * written: the posting keeps `95 EUR`, `implicit_prices` draws it rather than
 * the cost, and the weight is the cost's. Since 0.25 the engine refuses the
 * line; the service hands it the posting without the price and puts the price
 * back. BQL's `price` column is null there, a documented difference.
 *
 * The answers below are stock's. Run by `verify-rustledger.ts` (live engine;
 * not a jest test).
 */
import { deepStrictEqual, ok } from "node:assert";
import {
  parseLedgerFiles,
  queryLedgerFiles,
} from "@/foundation/rustledger/engine";
import { loadRawRustledger } from "@/foundation/rustledger/loader";

const FILES = {
  "main.bean": [
    'plugin "beancount.plugins.implicit_prices"',
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash",
    "",
    // A twin without the price, which must not take the other's.
    '2026-01-02 * "buy"',
    "  Assets:Broker  10 HOOL {100 USD}",
    "  Assets:Cash  -1000 USD",
    "",
    '2026-01-02 * "buy, priced"',
    "  Assets:Broker  10 HOOL {100 USD} @ 95 EUR",
    "  Assets:Cash  -1000 USD",
    "",
    '2026-01-03 * "buy, total"',
    "  Assets:Broker  10 HOOL {101 USD} @@ 955.0 EUR",
    "  Assets:Cash  -1010 USD",
    "",
  ].join("\n"),
};

export async function verifyMismatchedPrices(): Promise<void> {
  const raw = (await loadRawRustledger()).Ledger.fromFiles(FILES, "main.bean");
  const refuses = raw
    .getErrors()
    .some((error) => error.message.includes("currencies must match"));
  raw.free();
  ok(
    refuses,
    "the raw engine reads a price in another currency than the cost now: delete mismatched-prices.ts (w6/m14)",
  );

  const parsed = await parseLedgerFiles(FILES, "main.bean");
  deepStrictEqual(
    parsed.directives.flatMap((directive) =>
      directive.type === "transaction"
        ? [[directive.narration, directive.postings[0]!.price ?? null]]
        : [],
    ),
    [
      ["buy", null],
      ["buy, priced", { number: "95", currency: "EUR" }],
      ["buy, total", { number: "95.5", currency: "EUR" }],
    ],
    "a posting keeps the price stock reports and books (w6/m14)",
  );
  const prices = [
    ["2026-01-02", { number: "100", currency: "USD" }],
    ["2026-01-02", { number: "95", currency: "EUR" }],
    ["2026-01-03", { number: "95.5", currency: "EUR" }],
  ];
  deepStrictEqual(
    parsed.directives.flatMap((directive) =>
      directive.type === "price" ? [[directive.date, directive.amount]] : [],
    ),
    prices,
    "implicit_prices draws that price, not the cost (w6/m14)",
  );
  deepStrictEqual(
    (
      await queryLedgerFiles(
        FILES,
        "main.bean",
        "SELECT date, amount FROM #prices",
      )
    ).rows.map(({ date, amount }) => [date, amount]),
    prices,
    "BQL lists the price stock draws (w6/m14)",
  );
  const detailed = await parseLedgerFiles(FILES, "main.bean", {
    includeSourceDetails: true,
  });
  deepStrictEqual(
    detailed.sourceIds,
    parsed.sourceIds,
    "an entry keeps one ID with and without its source details (w6/m14)",
  );
  ok(
    detailed.directives.every(
      (directive, at) =>
        directive.type !== "transaction" ||
        detailed.sourceDetails?.[detailed.sourceIds![at]!] !== undefined,
    ),
    "each transaction with such a price finds its source text by its ID (w6/m14)",
  );
  console.log(
    "✓ a price in another currency than its cost stays on the posting and is the one implicit_prices draws, as in stock (w6/m14)",
  );
}
