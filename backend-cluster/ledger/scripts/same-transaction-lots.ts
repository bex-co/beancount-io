/**
 * A transaction that opens a long lot and a short lot of one commodity in one
 * account, on the live engine through the real parse and BQL (w31-routine/323).
 * Stock books each posting against the account as it stood before the
 * transaction (`booking_full.book_reductions`), so `5 VTI {501 USD}` and
 * `-1 VTI {502 USD}` on an account with no VTI are two new lots. rustledger
 * 0.24.0 asked again against the live inventory while it applied the
 * postings, read the second as a reduction that matched no lot, and refused
 * the transaction (`No matching lot`), so it was left out of every balance.
 * Since 0.25.0 the engine applies the decision booking recorded (rustledger
 * #2379, #2390), and the service needs no shim.
 *
 * `stock` is bean-check 3.2.3's lots and errors on the same text, at its
 * lines; a refusal both give is in the engine's words. `engine` records where
 * 0.25.0 answers otherwise, and why: while both lots are held, stock reads
 * every later posting at cost as a reduction, which upstream's #2391
 * deliberately does not. When an `engine` answer stops holding, compare the
 * engine with `stock` again before changing either.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { FileMap, PositionValue } from "@rustledger/wasm";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { formatCellValue } from "@/foundation/rustledger/mappers";

const ACCOUNT = "Assets:Qa20261204r7:Broker";
const BOTH = ["5 VTI {501 USD}", "-1 VTI {502 USD}"];
/** What the account holds after {@link BOTH}, sorted. */
const HELD = ["-1 VTI {502 USD, 2026-08-30}", "5 VTI {501 USD, 2026-08-30}"];

/** One transaction: its date and its postings in {@link ACCOUNT}. */
type Leg = [date: string, ...postings: string[]];
type Answer = { errors: string[]; lots: string[] };
type Row = {
  label: string;
  booking: string;
  legs: Leg[];
  stock: Answer;
  engine?: Answer & { why: string };
};

/**
 * The account opened with `booking`, each leg a transaction balanced against
 * equity, and a balance of the units as written the day after the last leg.
 */
function ledger(booking: string, legs: Leg[]): FileMap {
  const units = legs
    .flatMap(([, ...postings]) => postings)
    .reduce((sum, posting) => sum + Number(posting.split(" ")[0]), 0);
  const after = new Date(`${legs.at(-1)![0]}T00:00:00Z`);
  after.setUTCDate(after.getUTCDate() + 1);
  return {
    "main.bean": [
      "2026-01-01 open Equity:Opening-Balances",
      `2026-08-01 open ${ACCOUNT} VTI${booking}`,
      "",
      ...legs.flatMap(([date, ...postings], index) => [
        `${date} * "qa-20261204-r7 leg ${index + 1}"`,
        ...postings.map((posting) => `  ${ACCOUNT}  ${posting}`),
        "  Equity:Opening-Balances",
        "",
      ]),
      `${after.toISOString().slice(0, 10)} balance ${ACCOUNT}  ${units} VTI`,
      "",
    ].join("\n"),
  };
}

/** The parse's errors and the account's lots by BQL, as MCP, REST and GraphQL read them. */
async function answer(files: FileMap): Promise<Answer> {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const held = await queryLedgerFilesResult(
    files,
    "main.bean",
    `SELECT sum(position) WHERE account = '${ACCOUNT}'`,
  );
  // A sum(position) cell is an inventory: no row when no posting matches.
  const inventory = held.rows[0]?.[0] as
    | { positions: PositionValue[] }
    | undefined;
  return {
    errors: snapshot.errors.map((error) => `${error.line} ${error.message}`),
    lots: (inventory?.positions ?? [])
      .map((position) => formatCellValue(position))
      .sort(),
  };
}

/** The engine's refusal of leg `leg` on `date`, at line `line`. */
const refused = (line: number, date: string, leg: number, message: string) =>
  `${line} ${message} in ${ACCOUNT} (${date}, "qa-20261204-r7 leg ${leg}")`;
/** Stock's words for a failed balance on line 13, the day after leg 2. */
const stockBalance = (expected: number, off: string) =>
  `13 Balance failed for '${ACCOUNT}': expected ${expected} VTI != accumulated 4 VTI (${off})`;

/** {@link BOTH} on 2026-08-30, then one leg a day from 2026-09-01. */
const heldThen = (...postings: string[]): Leg[] => [
  ["2026-08-30", ...BOTH],
  ...postings.map((posting, index): Leg => [`2026-09-0${index + 1}`, posting]),
];
const bookedAs = (booking: string) => booking || " by default";

const ROWS: Row[] = [
  // The note's repro under every method, in both posting orders.
  ...[' "STRICT"', ' "FIFO"', ' "LIFO"', ' "HIFO"', "", ' "NONE"'].flatMap(
    (booking) =>
      [BOTH, [...BOTH].reverse()].map(
        (postings): Row => ({
          label: `${postings.join(" then ")} in one transaction, booked${bookedAs(booking)}`,
          booking,
          legs: [["2026-08-30", ...postings]],
          stock: { errors: [], lots: HELD },
        }),
      ),
  ),
  // Controls: a posting that reduces a lot held before the transaction
  // still matches against that lot alone, whatever the transaction adds.
  ...[' "LIFO"', ' "HIFO"'].flatMap((booking) =>
    [
      ["5 VTI {110 USD}", "-3 VTI {}"],
      ["-3 VTI {}", "5 VTI {110 USD}"],
    ].map(
      (postings): Row => ({
        label: `${postings.join(" then ")} against an older lot, booked${booking}`,
        booking,
        legs: [
          ["2026-08-01", "10 VTI {100 USD}"],
          ["2026-08-30", ...postings],
        ],
        stock: {
          errors: [],
          lots: ["5 VTI {110 USD, 2026-08-30}", "7 VTI {100 USD, 2026-08-01}"],
        },
      }),
    ),
  ),
  ...(
    [
      [' "STRICT"', "-4 VTI {120 USD}", "100 USD, 2026-08-01", "120 USD, 2026-08-15"],
      [' "FIFO"', "-4 VTI {}", "120 USD, 2026-08-15", "100 USD, 2026-08-01"],
      [' "LIFO"', "-4 VTI {}", "100 USD, 2026-08-01", "120 USD, 2026-08-15"],
    ] as const
  ).map(
    ([booking, sale, kept, sold]): Row => ({
      label: `${sale} beside a buy against two older lots, booked${booking}`,
      booking,
      legs: [
        ["2026-08-01", "10 VTI {100 USD}"],
        ["2026-08-15", "10 VTI {120 USD}"],
        ["2026-08-30", sale, "3 VTI {130 USD}"],
      ],
      stock: {
        errors: [],
        lots: [`10 VTI {${kept}}`, "3 VTI {130 USD, 2026-08-30}", `6 VTI {${sold}}`],
      },
    }),
  ),
  {
    label: "a sale of the whole older lot beside a short sale",
    booking: ' "STRICT"',
    legs: [
      ["2026-08-01", "2 VTI {100 USD}"],
      ["2026-08-30", "-2 VTI {100 USD}", "-1 VTI {105 USD}"],
    ],
    stock: { errors: [], lots: ["-1 VTI {105 USD, 2026-08-30}"] },
  },
  // Later postings while both lots are held: where the engine agrees.
  {
    label: "both lots held, then -2 VTI {501 USD}",
    booking: ' "STRICT"',
    legs: heldThen("-2 VTI {501 USD}"),
    stock: {
      errors: [],
      lots: ["-1 VTI {502 USD, 2026-08-30}", "3 VTI {501 USD, 2026-08-30}"],
    },
  },
  {
    label: "both lots held, then 1 VTI {502 USD}",
    booking: ' "STRICT"',
    legs: heldThen("1 VTI {502 USD}"),
    stock: { errors: [], lots: ["5 VTI {501 USD, 2026-08-30}"] },
  },
  {
    label: "both lots held, then -2 VTI {}, booked FIFO",
    booking: ' "FIFO"',
    legs: heldThen("-2 VTI {}"),
    stock: {
      errors: [],
      lots: ["-1 VTI {502 USD, 2026-08-30}", "3 VTI {501 USD, 2026-08-30}"],
    },
  },
  {
    label: "both lots held, then 2 VTI {503 USD}",
    booking: ' "STRICT"',
    legs: heldThen("2 VTI {503 USD}"),
    stock: {
      errors: [
        refused(9, "2026-09-01", 2, "No matching lot for VTI"),
        `13 Balance failed for ${ACCOUNT}: expected 6 VTI, got 4 VTI`,
      ],
      lots: HELD,
    },
  },
  // Where it does not (#2391). The caution case: stock merges a buy at the
  // long lot's cost into that lot, under its older date.
  ...["", ' "STRICT"'].map(
    (booking): Row => ({
      label: `both lots held, then 2 VTI {501 USD}, booked${bookedAs(booking)}`,
      booking,
      legs: heldThen("2 VTI {501 USD}"),
      stock: {
        errors: [],
        lots: ["-1 VTI {502 USD, 2026-08-30}", "7 VTI {501 USD, 2026-08-30}"],
      },
      engine: {
        errors: [],
        lots: [
          "-1 VTI {502 USD, 2026-08-30}",
          "2 VTI {501 USD, 2026-09-01}",
          "5 VTI {501 USD, 2026-08-30}",
        ],
        why: "#2391 adds a buy at the long lot's cost to the long side as a new lot dated that day; units and cost basis agree, the lot's date does not",
      },
    }),
  ),
  {
    label: "both lots held, then 2 VTI {501 USD}, then -3 VTI {501 USD}",
    booking: ' "STRICT"',
    legs: heldThen("2 VTI {501 USD}", "-3 VTI {501 USD}"),
    stock: {
      errors: [],
      lots: ["-1 VTI {502 USD, 2026-08-30}", "4 VTI {501 USD, 2026-08-30}"],
    },
    engine: {
      errors: [
        refused(13, "2026-09-02", 3, "Ambiguous lot match for VTI: 2 lots match"),
        `17 Balance failed for ${ACCOUNT}: expected 3 VTI, got 6 VTI`,
      ],
      lots: [
        "-1 VTI {502 USD, 2026-08-30}",
        "2 VTI {501 USD, 2026-09-01}",
        "5 VTI {501 USD, 2026-08-30}",
      ],
      why: "after the caution case STRICT finds two lots at 501 USD where stock finds one, so it refuses a sale of part of them that stock books",
    },
  },
  {
    label: "both lots held, then 2 VTI {501 USD}, booked FIFO",
    booking: ' "FIFO"',
    legs: heldThen("2 VTI {501 USD}"),
    stock: {
      errors: [
        '9 Not enough lots to reduce "2 VTI {501 USD}": 5 VTI {501 USD, 2026-08-30}',
        stockBalance(6, "2 too little"),
      ],
      lots: HELD,
    },
    engine: {
      errors: [],
      lots: [
        "-1 VTI {502 USD, 2026-08-30}",
        "2 VTI {501 USD, 2026-09-01}",
        "5 VTI {501 USD, 2026-08-30}",
      ],
      why: "under FIFO stock refuses the caution case's buy, which #2391 books as a new lot",
    },
  },
  {
    label: "both lots held, then -2 VTI {502 USD}",
    booking: ' "STRICT"',
    legs: heldThen("-2 VTI {502 USD}"),
    stock: {
      errors: [
        '9 Not enough lots to reduce "-2 VTI {502 USD}": -1 VTI {502 USD, 2026-08-30}',
        stockBalance(2, "2 too much"),
      ],
      lots: HELD,
    },
    engine: {
      errors: [],
      lots: [
        "-1 VTI {502 USD, 2026-08-30}",
        "-2 VTI {502 USD, 2026-09-01}",
        "5 VTI {501 USD, 2026-08-30}",
      ],
      why: "stock reads a short sale at the short lot's cost as reducing that lot by more than it holds; #2391 adds it to the short side",
    },
  },
  {
    label: "both lots held, then -2 VTI {}",
    booking: ' "STRICT"',
    legs: heldThen("-2 VTI {}"),
    stock: {
      errors: [
        '9 Ambiguous matches for "-2 VTI {}": 5 VTI {501 USD, 2026-08-30}, -1 VTI {502 USD, 2026-08-30}',
        stockBalance(2, "2 too much"),
      ],
      lots: HELD,
    },
    engine: {
      errors: [],
      lots: ["-1 VTI {502 USD, 2026-08-30}", "3 VTI {501 USD, 2026-08-30}"],
      why: "stock matches {} against both lots and refuses it as ambiguous; the engine matches only the long lot, the one a sale reduces",
    },
  },
];

export async function verifySameTransactionLots(): Promise<void> {
  for (const { label, booking, legs, stock, engine } of ROWS) {
    deepStrictEqual(
      await answer(ledger(booking, legs)),
      engine ? { errors: engine.errors, lots: engine.lots } : stock,
      engine
        ? `${label}: the engine no longer answers as recorded (${engine.why}); compare it with stock's ${JSON.stringify(stock)} (w31-routine/323)`
        : `${label} books stock's lots with stock's errors (w31-routine/323)`,
    );
  }
  console.log(
    "✓ a transaction that opens a long and a short lot of one commodity in one account books both as stock does, the controls book as stock does, and the #2391 departures while both are held are pinned (w31-routine/323)",
  );
}
