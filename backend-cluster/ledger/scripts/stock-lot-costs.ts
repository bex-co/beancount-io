/**
 * A sale written at the per-unit cost of a lot bought with a total or
 * compound cost, on the live engine through the real services (w31-routine/334).
 * Stock books `3 QAL {{100.00 USD}}` at `33.33333333333333333333333333`, the
 * figure `bean-check`, `bea`, BQL and the journal show, and matches a sale on
 * it. rustledger 0.24.0 books the lot at its own 29-digit quotient, so a sale
 * written at stock's figure was refused `No matching lot` and left out of
 * every balance, and one at the engine's 29 digits, which stock refuses,
 * booked. The parse writes such a cost as stock's per-unit figure
 * (`stock-lot-costs.ts`).
 *
 * The verdicts, lines and units below are stock `bean-check` and
 * `bean-query` 3.2.3's on the same text; the engine words a refusal its own
 * way. Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { singleFileRepoFactory } from "./single-file-repo";

/** A lot bought with `buy`, another at 50.00 USD, and `sale` on line 11. */
const ledger = (buy: string, sale: string) =>
  [
    'option "operating_currency" "USD"',
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Bank",
    "2026-01-01 open Income:Gains",
    '2026-01-02 * "buy"',
    `  Assets:Broker  ${buy}`,
    "  Assets:Bank",
    '2026-01-03 * "buy other"',
    "  Assets:Broker  5 QAL {50.00 USD}",
    "  Assets:Bank  -250.00 USD",
    '2026-02-01 * "sell"',
    `  Assets:Broker  ${sale} @ 40.00 USD`,
    "  Assets:Bank",
    "  Income:Gains  -1.00 USD",
    "",
  ].join("\n");

const THIRD = "33.33333333333333333333333333";
const REFUSED = 'No matching lot for QAL in Assets:Broker (2026-02-01, "sell")';

/** Each lot and sale, with stock's refusal (on line 11) and the QAL held. */
const ROWS: Array<[string, string, boolean, string]> = [
  ["3 QAL {{100.00 USD}}", `-3 QAL {${THIRD} USD}`, false, "5"],
  ["3 QAL {{100.00 USD}}", `-1 QAL {${THIRD} USD}`, false, "7"],
  ["3 QAL {{100.00 USD}}", `-3 QAL {${THIRD} USD, 2026-01-02}`, false, "5"],
  ['3 QAL {{100.00 USD, "lot"}}', `-3 QAL {${THIRD} USD, "lot"}`, false, "5"],
  ["3 QAL {{100.00 USD}}", `-3 QAL {${THIRD}3 USD}`, true, "8"],
  ["6 QAL {{10.00 USD}}", "-6 QAL {1.666666666666666666666666667 USD}", false, "5"],
  ["6 QAL {{10.00 USD}}", "-6 QAL {1.6666666666666666666666666667 USD}", true, "11"],
  ["7 QAL {10.00 # 5.00 USD}", "-7 QAL {10.71428571428571428571428571 USD}", false, "5"],
  ["7 QAL {10.00 # 5.00 USD}", "-7 QAL {10.714285714285714285714285714 USD}", true, "12"],
  ['3 QAL {"lot}1", 10 # 5 USD}', "-3 QAL {11.66666666666666666666666667 USD}", false, "5"],
  ['3 QAL {"a{b", 10 # 5 USD}', "-3 QAL {11.66666666666666666666666667 USD}", false, "5"],
  ['3 QAL {"a\\"}b", 10 # 5 USD}', "-3 QAL {11.66666666666666666666666667 USD}", false, "5"],
  ["3 QAL {{100.00 USD}}", "-3 QAL {{100.00 USD}}", false, "5"],
  ["3 QAL {{100.00 USD}}", "-3 QAL {2026-01-02}", false, "5"],
  ["30 QAL {{1.00 USD}}", "-30 QAL {0.03333333333333333333333333333 USD}", false, "5"],
];

/** A lot whose figure stock rounds where the engine keeps the whole product. */
const ROUNDED = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Income:Gains",
  '2026-01-02 * "buy"',
  "  Assets:Broker  13 QAW {{7 USD}}",
  "  Assets:Bank  -7 USD",
  '2026-01-03 * "buy"',
  "  Assets:Broker  0.03 QAT {0.5 # 1000 USD}",
  "  Assets:Bank  -1000.015 USD",
  '2026-02-01 * "sell at the tie"',
  "  Assets:Broker  -0.03 QAT {{1000.015 USD}} @ 40.00 USD",
  "  Assets:Bank  1.20 USD",
  "  Income:Gains",
  "",
].join("\n");

/** A sale written as a total beside an elided leg, under the cost option. */
const FROM_COST = [
  'option "operating_currency" "USD"',
  'option "infer_tolerance_from_cost" "TRUE"',
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Income:Gains",
  '2026-01-02 * "buy"',
  "  Assets:Broker  1.5 QAF {1 # 100 USD}",
  "  Assets:Bank  -101.5 USD",
  '2026-02-01 * "sell"',
  "  Assets:Broker  -1.5 QAF {{101.5 USD}} @ 40.00 USD",
  "  Assets:Bank  60.00 USD",
  "  Income:Gains",
  "",
].join("\n");

const shell = (source: string, name: string) => {
  const service = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  return async (query: string) =>
    (
      await service.queryShell({
        ledgerId: `synthetic/stock-lot-costs-${name}`,
        userId: undefined,
        query,
      })
    ).table?.rows;
};

export async function verifyStockLotCosts(): Promise<void> {
  // Since 0.25 the raw engine matches a sale at stock's figure to the lot
  // (w6/m14). withStockLotCosts stays: without it the engine still weighs a
  // `{{100 USD}}` lot of 3 at `100` where stock weighs
  // `99.99999999999999999999999999` (w6/m14 t009).
  const mod = await loadRustledger();
  const repro = ledger(ROWS[0]![0], ROWS[0]![1]);
  const raw = mod.Ledger.fromFiles({ "main.bean": repro }, "main.bean");
  try {
    deepStrictEqual(
      raw.getErrors().map((error) => error.message),
      [],
      "the raw engine matches a sale at stock's figure to a lot bought with a total",
    );
  } finally {
    raw.free();
  }

  for (const [index, [buy, sale, refused, held]] of ROWS.entries()) {
    const source = ledger(buy, sale);
    const snapshot = await parseLedgerFiles(
      { "main.bean": source },
      "main.bean",
    );
    const rows = await shell(source, `row-${index}`)(
      "SELECT units(sum(position)) AS units WHERE account = 'Assets:Broker'",
    );
    deepStrictEqual(
      {
        errors: snapshot.errors.map((error) => [error.line, error.message]),
        units: rows,
      },
      {
        errors: refused ? [[11, REFUSED]] : [],
        units: [[{ QAL: held }]],
      },
      `${buy} then ${sale}: stock's verdict and units (w31-routine/334)`,
    );
  }

  // Every reader shows the lot at stock's figure, and the plaintext export
  // writes it there too, so the text reloads in stock.
  const query = shell(repro, "repro");
  deepStrictEqual(
    await query(
      "SELECT cost_number, position WHERE account = 'Assets:Broker' AND currency = 'QAL' AND date = 2026-01-02",
    ),
    [[THIRD, `3 QAL {${THIRD} USD, 2026-01-02}`]],
    "BQL reads the lot at stock's figure (w31-routine/334)",
  );
  const journal = new LedgerJournalService(
    singleFileRepoFactory(repro) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/stock-lot-costs", userId: undefined };
  const entries = (await journal.getJournal(params)).data as unknown as Array<{
    narration: string;
    postings?: Array<{ cost: { number: string } | null }>;
  }>;
  deepStrictEqual(
    entries.flatMap(({ narration, postings }) =>
      postings === undefined || narration === "buy other"
        ? []
        : [[narration, postings[0]!.cost?.number]],
    ),
    [
      ["sell", THIRD],
      ["buy", THIRD],
    ],
    "the journal reads the lot and the sale at stock's figure (w31-routine/334)",
  );
  const exported = (await journal.plaintextJournal(params)).content;
  deepStrictEqual(
    exported
      .split("\n")
      .filter((line) => line.includes(" QAL {"))
      .map((line) => line.trim().replace(/\s+/gu, " ")),
    [
      `Assets:Broker 3 QAL {${THIRD} USD, 2026-01-02}`,
      "Assets:Broker 5 QAL {50.00 USD, 2026-01-03}",
      `Assets:Broker -3 QAL {${THIRD} USD, 2026-01-02} @ 40.00 USD`,
    ],
    "the plaintext export writes the lot at stock's figure (w31-routine/334)",
  );

  // Stock weighs units × its 28-digit figure rounded to 28 digits: 13 ×
  // 0.5384615384615384615384615385 is 7, where the whole product is 5E-28
  // over, and -0.03 × 33333.83333333333333333333333 is -1000.015, so the
  // elided gains leg rounds the tie at 998.815 to 998.82.
  deepStrictEqual(
    {
      errors: (
        await parseLedgerFiles({ "main.bean": ROUNDED }, "main.bean")
      ).errors.map((error) => error.message),
      gains: await shell(ROUNDED, "rounded")(
        "SELECT sum(position) WHERE account = 'Income:Gains'",
      ),
    },
    { errors: [], gains: [[{ USD: "998.82" }]] },
    "a lot at stock's figure is weighed as stock weighs it (w31-routine/334)",
  );
  // Under infer_tolerance_from_cost stock rounds the elided leg by the sale's
  // lines as written: the total's share is none, the price's 0.5.
  deepStrictEqual(
    await shell(FROM_COST, "from-cost")(
      "SELECT sum(position) WHERE account = 'Income:Gains'",
    ),
    [[{ USD: "42" }]],
    "an elided leg beside a sale written as a total rounds as stock rounds it (w31-routine/334)",
  );
  console.log(
    "✓ a sale written at the per-unit cost of a lot bought with a total books it, one at the engine's 29 digits is refused, and readers show stock's figure, as stock (w31-routine/334)",
  );
}
