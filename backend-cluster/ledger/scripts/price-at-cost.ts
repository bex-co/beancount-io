/**
 * A price that leaves its number out on a posting held at cost, on the live
 * engine (w31-routine/219). Beancount 3.2.3 fills one number a currency group leaves
 * out, but not that one: `-5 QAR {10.00 USD} @ USD` is refused "Cannot infer
 * price for postings with units held at cost" on the posting's line, and the
 * posting stays booked. rustledger 0.24.0 books it with no price and reports
 * nothing, so the ledger read clean on every surface and a write carrying it
 * passed every gate. `price-at-cost.ts` adds stock's error.
 *
 * The answers below are stock `bean-check` and `bean-query`'s on the same
 * text; a price left out without a cost is filled, as in stock.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import {
  parseLedgerFiles,
  queryLedgerFiles,
} from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";

const MESSAGE = "Cannot infer price for postings with units held at cost";

const OPENS = [
  "2026-08-30 open Assets:Bank USD",
  "2026-08-30 open Assets:Eur",
  "2026-08-30 open Assets:Inv",
  "2026-08-30 open Income:Gains USD",
  "",
];
const BUY = [
  '2026-08-30 * "Broker" "buy"',
  "  Assets:Inv  5 QAR {10.00 USD}",
  "  Assets:Bank  -50.00 USD",
  "",
];
const SALE = [
  '2026-08-31 * "Broker" "sell, price number left out"',
  "  Assets:Inv  -5 QAR {10.00 USD} @ USD",
  "  Assets:Bank  60.00 USD",
  "  Income:Gains  -10.00 USD",
  "",
];
const ledger = (...parts: string[][]) => [...OPENS, ...parts.flat()].join("\n");

const errorsOf = async (source: string) =>
  (await parseLedgerFiles({ "main.bean": source }, "main.bean")).errors.map(
    (error) => [error.line, error.code, error.message],
  );

export async function verifyPriceAtCost(): Promise<void> {
  // The raw engine still books the sale clean, with no price. Once it refuses
  // it as stock does, drop priceAtCostErrors.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": ledger(BUY, SALE) },
    "main.bean",
  );
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  deepStrictEqual(
    rawErrors,
    [],
    "the raw engine refuses a price left out at cost now; check it says what stock says, on the posting's line, then drop priceAtCostErrors (w31-routine/219)",
  );

  deepStrictEqual(
    await errorsOf(ledger(BUY, SALE)),
    [[11, "PRICE_AT_COST", MESSAGE]],
    "a sale at cost whose price leaves its number out is refused on its line, as stock refuses it (w31-routine/219)",
  );
  deepStrictEqual(
    await errorsOf(
      ledger([
        '2026-08-30 * "Broker" "buy, price number left out"',
        "  Assets:Inv  5 QAR {10.00 USD} @ USD",
        "  Assets:Bank  -50.00 USD",
        "",
      ]),
    ),
    [[7, "PRICE_AT_COST", MESSAGE]],
    "a buy at cost written the same way is refused on its line (w31-routine/219)",
  );

  // Control: without a cost, the price is filled from the balance.
  const control = await parseLedgerFiles(
    {
      "main.bean": ledger([
        '2026-08-31 * "fx"',
        "  Assets:Eur  100.00 EUR @ USD",
        "  Assets:Bank  -120.00 USD",
        "",
      ]),
    },
    "main.bean",
  );
  const fx = control.directives.find(
    (directive): directive is Extract<DirectiveJson, { type: "transaction" }> =>
      directive.type === "transaction",
  );
  deepStrictEqual(
    [control.errors, fx?.postings[0]?.price],
    // Stock's 1.2, which the engine writes since 0.25 (w6/m14).
    [[], { number: "1.2", currency: "USD" }],
    "a price left out without a cost reads clean, filled to 1.2 USD as stock fills it (w31-routine/219)",
  );

  // Stock keeps the sale booked: bean-query's balances.
  const balances = await queryLedgerFiles(
    { "main.bean": ledger(BUY, SALE) },
    "main.bean",
    "SELECT account, sum(position) AS balance GROUP BY account ORDER BY account",
  );
  const held = (balance: unknown) =>
    (balance as { positions: Array<{ units: { number: string; currency: string } }> })
      .positions.filter(({ units }) => Number(units.number) !== 0)
      .map(({ units }) => `${units.number} ${units.currency}`);
  deepStrictEqual(
    balances.rows.map((row) => [row.account, held(row.balance)]),
    [
      ["Assets:Bank", ["10.00 USD"]],
      ["Assets:Inv", []],
      ["Income:Gains", ["-10.00 USD"]],
    ],
    "the refused sale stays booked, as stock books it (w31-routine/219)",
  );

  // Every write preview and gate diffs this error list.
  const { factory } = committingRepo({ "main.bean": ledger(BUY) });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/price-at-cost", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(ledger(BUY, SALE)).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map((error) => [
        error.message,
        error.source?.lineno,
      ]),
    ],
    [0, [[MESSAGE, 11]]],
    "appending the sale previews one new error on its posting's line (w31-routine/219)",
  );
  let refusal: unknown;
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = error;
  }
  deepStrictEqual(
    refusal instanceof Error && refusal.message.includes(MESSAGE),
    true,
    `the write is refused without allowInvalid (got ${String(refusal)})`,
  );
  console.log(
    "✓ a price left out on a posting at cost is refused as bean-check refuses it; one without a cost is filled (w31-routine/219)",
  );
}
