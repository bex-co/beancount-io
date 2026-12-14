/**
 * A cost rustledger 0.24.0 reads short, on the live engine through the real
 * services (w31-routine/242). A thousands group written with a space
 * (`2 QAR {1 500.00 USD}`) is two numbers to Beancount 3.2.3's grammar, which
 * takes one in a cost's amount (and one more after a `#`), so `bean-check`,
 * `bea check` and Fava refuse it `syntax error, unexpected NUMBER, expecting
 * RCURL or COMMA` and drop the transaction; a second cost, or one after the
 * price, is `unexpected LCURL`. The engine kept the first number, or the first
 * cost, and loaded the posting clean: the elided cash leg moved 2.00 USD where
 * 3,000.00 USD was written. The parse now hands the engine none of such a
 * transaction (`withoutCostsReadShort`) and reports stock's error at the
 * posting (`stockSyntaxErrors`).
 *
 * The errors, lots and balances below are stock `bean-check` and
 * `bean-query`'s on the same text: only the comma-grouped buy is booked, and
 * the balance that counts none of the others passes.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { surfaces, units } from "./bare-total-cost-sale";

/** Each spelling stock refuses, its narration, and stock's error on it. */
const REFUSED: ReadonlyArray<readonly [string, string, string]> = [
  [
    "buy, space-grouped",
    "2 QAR {1 500.00 USD}",
    'syntax error, unexpected NUMBER, expecting RCURL or COMMA: "1 500.00" is not one number; a number has no spaces in it (1500.00 or 1,500.00)',
  ],
  [
    "buy, two spaces",
    "2 QAR {1 234 567.89 USD}",
    'syntax error, unexpected NUMBER, expecting RCURL or COMMA: "1 234" is not one number; a number has no spaces in it (1500.00 or 1,500.00)',
  ],
  [
    "buy, dated",
    "2 QAR {1 500 USD, 2026-01-01}",
    'syntax error, unexpected NUMBER, expecting RCURL or COMMA: "1 500" is not one number; a number has no spaces in it (1500.00 or 1,500.00)',
  ],
  [
    "buy, total",
    "2 QAR {{3 000.00 USD}}",
    'syntax error, unexpected NUMBER, expecting RCURLCURL or COMMA: "3 000.00" is not one number; a number has no spaces in it (1500.00 or 1,500.00)',
  ],
  [
    "buy, compound",
    "2 QAR {1 500.00 # 9.95 USD}",
    'syntax error, unexpected NUMBER, expecting RCURL or COMMA: "1 500.00" is not one number; a number has no spaces in it (1500.00 or 1,500.00)',
  ],
  [
    "buy, compound total",
    "2 QAR {10 # 1 500 USD}",
    'syntax error, unexpected NUMBER, expecting CAPITAL or CURRENCY: "1 500" is not one number; a number has no spaces in it (1500.00 or 1,500.00)',
  ],
  [
    "sell",
    "-2 QAR {1 500 USD}",
    'syntax error, unexpected NUMBER, expecting RCURL or COMMA: "1 500" is not one number; a number has no spaces in it (1500.00 or 1,500.00)',
  ],
  [
    "buy, priced",
    "2 QAR {1 500 USD} @ 1600 USD",
    'syntax error, unexpected NUMBER, expecting RCURL or COMMA: "1 500" is not one number; a number has no spaces in it (1500.00 or 1,500.00)',
  ],
  [
    "buy, second cost",
    "2 QAR {1 USD} {1500 USD}",
    "syntax error, unexpected LCURL, expecting end of file or EOL or ATAT or AT: a posting has one cost, written before its price",
  ],
  [
    "buy, second total",
    "2 QAR {10 USD} {{20 USD}}",
    "syntax error, unexpected LCURLCURL, expecting end of file or EOL or ATAT or AT: a posting has one cost, written before its price",
  ],
  [
    "buy, cost after price",
    "2 QAR @ 2 USD {3 USD}",
    "syntax error, unexpected LCURL, expecting end of file or EOL: a posting has one cost, written before its price",
  ],
  [
    "buy, quoted brace label then space-grouped",
    '2 QAR {"LOT}1", 1 500.00 USD}',
    'syntax error, unexpected NUMBER, expecting RCURL or COMMA: "1 500.00" is not one number; a number has no spaces in it (1500.00 or 1,500.00)',
  ],
];

const HEAD = [
  "2026-08-20 open Assets:Broker",
  "2026-08-20 open Assets:Cash USD",
  "2026-08-20 open Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund"',
  "  Assets:Cash  6702.01 USD",
  "  Equity:Opening-Balances",
  "",
  '2026-08-21 * "buy, comma-grouped"',
  "  Assets:Broker  2 QAR {1,500.00 USD}",
  "  Assets:Cash",
  "",
];
/** Each refused spelling's transaction: its posting is on line 14, 18, 22, …. */
const TRANSACTIONS = REFUSED.flatMap(([narration, posting]) => [
  `2026-08-22 * "${narration}"`,
  `  Assets:Broker  ${posting}`,
  "  Assets:Cash",
  "",
]);
const LEDGER = [
  ...HEAD,
  ...TRANSACTIONS,
  // What the comma-grouped buy leaves, and nothing else.
  "2026-08-23 balance Assets:Cash  3702.01 USD",
  "",
].join("\n");

/**
 * Costs the engine refuses itself (`parse error: unexpected … in cost
 * spec`), each on line 5, 9, 13 and 17: stock's error is not added to its.
 */
const ENGINE_REFUSED = [
  "2026-08-20 open Assets:Broker",
  "2026-08-20 open Assets:Cash USD",
  "",
  ...["{10 USD 2026-01-01}", '{10 USD "lbl"}', "{1 USD 2}", "{1 USD EUR}"]
    .flatMap((cost) => [
      '2026-08-22 * "buy"',
      `  Assets:Broker  2 QAR ${cost}`,
      "  Assets:Cash  -2 USD",
      "",
    ])
    .slice(0, -1),
  "",
].join("\n");

export async function verifyCostReadShort(): Promise<void> {
  // The raw engine still reads every refused buy clean, at its first number
  // or first cost (the sale, read at 1 USD, matches the lots the buys left).
  // Once it refuses them as stock does, delete cost-read-short.ts and the
  // `readShort` stray it reads.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    {
      "main.bean": [
        ...HEAD,
        ...TRANSACTIONS.filter((_, at) => REFUSED[Math.floor(at / 4)]![0] !== "sell"),
      ].join("\n"),
    },
    "main.bean",
  );
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  deepStrictEqual(
    rawErrors,
    [],
    "the raw engine refuses a cost it read short now; check it gives stock's errors, then drop withoutCostsReadShort (w31-routine/242)",
  );

  deepStrictEqual(
    await surfaces("cost-read-short", LEDGER),
    {
      errors: REFUSED.map(([, , message], at) => [14 + 4 * at, message]),
      sales: {},
      trial: {
        "Assets:Broker": { QAR: "2" },
        "Assets:Cash": { USD: "3702.01" },
      },
      lots: [
        [
          "Assets:Broker",
          "QAR",
          "1500.00",
          units("2", "QAR"),
          units("3000.00", "USD"),
        ],
      ],
      balances: [["Assets:Cash", units("3702.01", "USD")]],
    },
    "a cost the engine reads short is stock's syntax error, and its transaction leaves the journal, the trial balance and BQL, as stock drops it (w31-routine/242)",
  );

  const refused = (await parseLedgerFiles({ "main.bean": ENGINE_REFUSED }, "main.bean"))
    .errors.filter((error) => [5, 9, 13, 17].includes(error.line ?? 0))
    .map((error) => [error.line, error.message.split(":")[0]]);
  deepStrictEqual(
    refused,
    [5, 9, 13, 17].map((line) => [line, "parse error"]),
    "a cost the engine refuses itself keeps the engine's own error, and only it (w31-routine/242)",
  );
  console.log(
    "✓ a cost the engine reads short is stock's syntax error and leaves every balance, as stock drops it (w31-routine/242)",
  );
}
