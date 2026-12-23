/**
 * Booking methods stock reads only by their exact `Booking` name, on the live
 * engine through the real parse (w31-routine/246). Stock 3.2.3's `bean-check`, `bea
 * check` and Fava refuse `option "booking_method" "fifo"` (any spelling but
 * the name) and keep STRICT, so an ambiguous `{}` sale is refused. They open
 * `open Assets:Broker "fifo"` with the options' method after an error, and
 * `open Assets:Broker ""` with none and no error. rustledger 0.24 applies the
 * option in any case, and refuses such an `open` (`P0025`) and drops it, so
 * every use of the account read `was never opened`. `parseableFiles` hands
 * the engine each method as stock applies it, and the parse reports stock's
 * errors.
 *
 * The errors and balances below are stock's on the same text, at stock's
 * lines; the refused sale's and the currency's errors are the engine's
 * wording of stock's `Ambiguous matches` and `Invalid currency`.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { FileMap } from "@rustledger/wasm";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";

const SALE = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Income:Gains",
  "",
  '2026-01-02 * "buy1"',
  "  Assets:Broker  2 QAX {10 USD}",
  "  Assets:Cash",
  "",
  '2026-01-03 * "buy2"',
  "  Assets:Broker  2 QAX {12 USD}",
  "  Assets:Cash",
  "",
  '2026-01-04 * "sell"',
  "  Assets:Broker  -2 QAX {} @ 15 USD",
  "  Assets:Cash  30 USD",
  "  Income:Gains",
  "",
];
const sale = (...options: string[]): FileMap => ({
  "main.bean": [...options, ...SALE].join("\n"),
});

/** An `open` after a blank and a comment line, a buy into it and its balance. */
const bought = (open: string, units = "2 QAX {10 USD}"): FileMap => ({
  "main.bean": [
    "2026-01-01 open Assets:Cash",
    "",
    "; the broker",
    open,
    "",
    '2026-01-02 * "buy"',
    `  Assets:Broker  ${units}`,
    "  Assets:Cash",
    "",
    `2026-01-05 balance Assets:Broker  ${units.split(" {")[0]}`,
    "",
  ].join("\n"),
});

/** The errors of `files`, and what Assets:Broker and Income:Gains hold. */
async function checked(files: FileMap) {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const held = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT account, currency, sum(number) WHERE account ~ '^(Assets:Broker|Income)' GROUP BY account, currency ORDER BY account, currency",
  );
  return {
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => `${error.line} ${error.message}`)
      .sort(),
    held: held.rows.map((row) => row.map(String).join(" ")),
  };
}

const AMBIGUOUS =
  '14 Ambiguous lot match for QAX: 2 lots match in Assets:Broker (2026-01-04, "sell")';
const UNSOLD = ["Assets:Broker QAX 4"];

export async function verifyBookingMethods(): Promise<void> {
  // The raw engine drops an `open` naming a method it does not know. Since
  // 0.25 it refuses an ambiguous sale under `option "booking_method" "fifo"`
  // as stock does, in its own words (w6/m14). Once it opens the second too,
  // check its errors against stock's and drop withStockBookingMethods.
  const mod = await loadRustledger();
  const option = mod.Ledger.fromFiles(
    sale('option "booking_method" "fifo"'),
    "main.bean",
  );
  const optionErrors = option.getErrors().map((error) => error.message);
  option.free();
  deepStrictEqual(
    optionErrors,
    [
      'Ambiguous lot match for QAX: 2 lots match in Assets:Broker (2026-01-04, "sell")',
      'Invalid value "fifo" for option "booking_method": expected one of STRICT, STRICT_WITH_SIZE, FIFO, LIFO, HIFO, AVERAGE, NONE',
    ],
    'the raw engine refuses an ambiguous sale under option "booking_method" "fifo", in its own words (w31-routine/246)',
  );
  const open = mod.Ledger.fromFiles(
    bought('2026-01-01 open Assets:Broker "fifo"'),
    "main.bean",
  );
  const openErrors = open.getErrors().map((error) => error.message);
  open.free();
  deepStrictEqual(
    openErrors.some((message) => message.includes("was never opened")),
    true,
    `the raw engine opens an account named with an unknown booking method (got ${JSON.stringify(openErrors)}); check its error against stock's, then drop the w31-routine/246 open rule`,
  );

  const expected: Array<
    [string, FileMap, { errors: string[]; held: string[] }]
  > = [
    ...["fifo", "Fifo", "Lifo", "hifo", "average", "none", "BOGUS"].map(
      (value): [string, FileMap, { errors: string[]; held: string[] }] => [
        `option "booking_method" "${value}"`,
        sale(`option "booking_method" "${value}"`),
        {
          errors: [
            `1 Error for option 'booking_method': '${value}'`,
            AMBIGUOUS,
          ],
          held: UNSOLD,
        },
      ],
    ),
    [
      'option "booking_method" "FIFO" (control)',
      sale('option "booking_method" "FIFO"'),
      {
        errors: [],
        held: ["Assets:Broker QAX 2", "Income:Gains USD -10"],
      },
    ],
    [
      "no option (control)",
      sale(),
      { errors: [AMBIGUOUS.replace(/^14/u, "13")], held: UNSOLD },
    ],
    ...["fifo", "FIFIO", "Fifo", " FIFO"].map(
      (method): [string, FileMap, { errors: string[]; held: string[] }] => [
        `open Assets:Broker "${method}"`,
        bought(`2026-01-01 open Assets:Broker "${method}"`),
        {
          errors: [`4 Invalid booking method: ${method}`],
          held: ["Assets:Broker QAX 2"],
        },
      ],
    ),
    [
      'open Assets:Broker USD "fifo" and a EUR buy',
      bought('2026-01-01 open Assets:Broker USD "fifo"', "5 EUR"),
      {
        errors: [
          "4 Invalid booking method: fifo",
          "6 Invalid currency EUR not allowed in account Assets:Broker",
          "10 Invalid currency EUR for Balance directive on Assets:Broker (account holds USD)",
        ],
        held: ["Assets:Broker EUR 5"],
      },
    ],
    [
      'open Assets:Broker ""',
      bought('2026-01-01 open Assets:Broker ""'),
      { errors: [], held: ["Assets:Broker QAX 2"] },
    ],
    [
      'an included open "fifo" under its file\'s own option "LIFO"',
      {
        "main.bean": [
          'option "booking_method" "FIFO"',
          'include "accounts.bean"',
          ...SALE.filter((line) => line !== "2026-01-01 open Assets:Broker"),
        ].join("\n"),
        "accounts.bean": [
          'option "booking_method" "LIFO"',
          '2026-01-01 open Assets:Broker "fifo"',
          "",
        ].join("\n"),
      },
      {
        errors: ["2 Invalid booking method: fifo"],
        held: ["Assets:Broker QAX 2", "Income:Gains USD -6"],
      },
    ],
    [
      'open Assets:Broker "FIFO" (control)',
      bought('2026-01-01 open Assets:Broker "FIFO"'),
      { errors: [], held: ["Assets:Broker QAX 2"] },
    ],
  ];
  for (const [label, files, stock] of expected) {
    const found = await checked(files);
    deepStrictEqual(
      found,
      { errors: [...stock.errors].sort(), held: stock.held },
      `${label} reads as stock reads it (got ${JSON.stringify(found)})`,
    );
  }
  console.log(
    "✓ a booking method stock does not read is refused where stock refuses it, and applied as stock applies it (w31-routine/246)",
  );
}
