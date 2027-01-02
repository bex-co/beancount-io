/**
 * A sale with its cash left to fill, and no posting for its gain
 * (w31-routine/800), on the live engine, through the check a write runs.
 * Beancount fills the cash with the cost of the lot and calls the entry valid,
 * so the error is this service's own: it reads the price, and which posting
 * states no amount, as they are written. What it tells the caller to send has
 * to put in the bank what the sale brought.
 *
 * Each case is an entry as an agent sends it. The engine has to find nothing
 * wrong with it, the check has to refuse it, and the entry as its message has
 * it has to be accepted and to book the gain.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { UNNAMED_LOT_CODE } from "@/features/ledger/utils/unnamed-lots";
import { UNTAKEN_GAIN_CODE } from "@/features/ledger/utils/untaken-gains";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";

const MAIN = `2024-01-01 open Assets:Broker
2024-01-01 open Assets:Fifo "FIFO"
2024-01-01 open Assets:Other
2024-01-01 open Assets:Cash
2024-01-01 open Assets:Company
2024-01-01 open Expenses:Fees
2024-01-01 open Income:Gains
include "trades.bean"

2024-03-01 * "buy"
  Assets:Broker   10 ACME {100 USD}
  Assets:Fifo      3 ACME {100 USD}
  Assets:Broker  100 FUND {12.3456 USD}
  Assets:Cash

2024-06-03 * "buy"
  Assets:Fifo      3 ACME {110.25 USD}
  Assets:Cash

2024-06-04 * "sell to open"
  Assets:Broker   -1 PUT {150 USD}
  Assets:Cash
`;
/** The file that the entries are added to, which the entry point includes. */
const TRADES = "; the trades\n\n";

const DAY = "2026-08-20";
const entry = (...postings: string[]) =>
  `${DAY} * "case"\n${postings.map((line) => `  ${line}\n`).join("")}`;

const LOT = "{100 USD, 2024-03-01}";
/** As sent, the postings it is told, the entry with them, and the gain booked. */
const REFUSED: {
  name: string;
  sent: string[];
  code?: string;
  told: string[];
  follow: (told: string[]) => string[];
  gain: number;
}[] = [
  {
    name: "a sale",
    sent: [`Assets:Broker -4 ACME ${LOT} @ 120 USD`, "Assets:Cash"],
    told: ["Assets:Cash 480 USD"],
    follow: (told) => [`Assets:Broker -4 ACME ${LOT} @ 120 USD`, ...told],
    gain: -80,
  },
  {
    name: "a loss at a total price, a fee, and lines that are no posting",
    sent: [
      'ref: "Assets:Cash 5 USD"',
      "! Assets:Cash ; 480 USD",
      `Assets:Broker -3 ACME ${LOT} @@ 250 USD`,
      "Expenses:Fees 4.35 USD",
    ],
    told: ["Assets:Cash 245.65 USD"],
    follow: (told) => [
      `Assets:Broker -3 ACME ${LOT} @@ 250 USD`,
      "Expenses:Fees 4.35 USD",
      ...told,
    ],
    gain: 50,
  },
  {
    name: "a total price near the cost",
    sent: ["Assets:Broker -100 FUND {12.3456 USD} @@ 1235 USD", "Assets:Cash"],
    told: ["Assets:Cash 1235 USD"],
    follow: (told) => [
      "Assets:Broker -100 FUND {12.3456 USD} @@ 1235 USD",
      ...told,
    ],
    gain: -0.44,
  },
  {
    name: "a sale of two lots",
    sent: ["Assets:Fifo -5 ACME {} @ 120.50 USD", "Assets:Cash"],
    told: ["Assets:Cash 602.50 USD"],
    follow: (told) => ["Assets:Fifo -5 ACME {} @ 120.50 USD", ...told],
    gain: -82,
  },
  {
    name: "a short bought back",
    sent: ["Assets:Broker 1 PUT {150 USD} @ 40 USD", "Assets:Cash"],
    told: ["Assets:Cash -40 USD"],
    follow: (told) => ["Assets:Broker 1 PUT {150 USD} @ 40 USD", ...told],
    gain: -110,
  },
  {
    name: "a switch that leaves nothing for the cash",
    sent: [
      `Assets:Broker -4 ACME ${LOT} @ 120 USD`,
      "Assets:Broker 6 NEW {80 USD}",
      "Assets:Cash",
    ],
    told: [],
    follow: () => [
      `Assets:Broker -4 ACME ${LOT} @ 120 USD`,
      "Assets:Broker 6 NEW {80 USD}",
    ],
    gain: -80,
  },
  {
    name: "a part of the units that only moves",
    sent: [
      `Assets:Broker -4 ACME ${LOT} @ 120 USD`,
      `Assets:Other 1 ACME ${LOT}`,
      "Assets:Cash",
    ],
    told: [
      "Assets:Cash 360 USD",
      `Assets:Broker -3 ACME ${LOT} @ 120 USD`,
      `Assets:Broker -1 ACME ${LOT}`,
    ],
    follow: (told) => [`Assets:Other 1 ACME ${LOT}`, ...told],
    gain: -60,
  },
  {
    name: "a sale that names no lot either",
    sent: [
      "Assets:Broker -4 ACME @ 120 USD",
      "Expenses:Fees 5 USD",
      "Assets:Cash",
    ],
    code: UNNAMED_LOT_CODE,
    told: [`Assets:Broker -4 ACME ${LOT} @ 120 USD`, "Assets:Cash 475 USD"],
    follow: (told) => ["Expenses:Fees 5 USD", ...told],
    gain: -80,
  },
];

const WRITTEN: [name: string, postings: string[]][] = [
  ["its price is its cost", [`Assets:Broker -4 ACME ${LOT} @ 100 USD`]],
  [
    "its price is its cost, rounded",
    ["Assets:Broker -100 FUND {12.3456 USD} @ 12.35 USD"],
  ],
  [
    "its gain is typed",
    [`Assets:Broker -4 ACME ${LOT} @ 120 USD`, "Income:Gains -80 USD"],
  ],
  ["it has no price", [`Assets:Broker -4 ACME ${LOT}`]],
  [
    "it opens a short",
    ["Assets:Other -4 ACME {120 USD} @ 120 USD", "Expenses:Fees 1 USD"],
  ],
];

export async function verifyUntakenGains(): Promise<void> {
  const files = { "main.bean": MAIN, "trades.bean": TRADES };
  const data = new LedgerDataService(
    committingRepo(files).factory as never,
    {} as never,
  );
  const startLine = TRADES.split("\n").length - 1;
  /** The errors of the ledger with `added`, its entry judged or not. */
  const errorsOf = (added: string, judged = true) =>
    data.checkProjectedErrors({
      ledgerId: "synthetic/untaken-gains",
      userId: undefined,
      overlays: [
        {
          path: "trades.bean",
          content: Buffer.from(TRADES + added).toString("base64"),
        },
      ],
      ...(judged && {
        written: [{ file: "trades.bean", startLine, lineCount: 1 }],
      }),
    });
  /** What the added entry books to income. */
  const gainOf = async (added: string) => {
    const { directives } = await parseLedgerFiles(
      { ...files, "trades.bean": TRADES + added },
      "main.bean",
    );
    const posting = directives
      .filter((directive) => directive.type === "transaction")
      .filter(({ date }) => date === DAY)
      .flatMap(({ postings }) => postings)
      .find(({ account }) => account === "Income:Gains");
    return Number(posting?.units?.number);
  };

  for (const { name, sent, code, told, follow, gain } of REFUSED) {
    deepStrictEqual(
      await errorsOf(entry(...sent), false),
      [],
      `bean-check: ${name}`,
    );
    const errors = await errorsOf(entry(...sent));
    deepStrictEqual(
      errors.map((error) => error.code),
      [code ?? UNTAKEN_GAIN_CODE],
      `refused: ${name}`,
    );
    const spelled = [...errors[0]!.message.matchAll(/`([^`]*)`/gu)]
      .map(([, quoted]) => quoted!)
      .filter((quoted) => quoted.includes(" "));
    deepStrictEqual(spelled, told, `the postings to send: ${name}`);
    const followed = entry(...follow(spelled), "Income:Gains");
    deepStrictEqual(await errorsOf(followed), [], `as told: ${name}`);
    deepStrictEqual(await gainOf(followed), gain, `the gain of ${name}`);
  }
  for (const [name, postings] of WRITTEN) {
    for (const cash of ["Assets:Cash", "Assets:Company"]) {
      deepStrictEqual(await errorsOf(entry(...postings, cash)), [], name);
    }
  }
  deepStrictEqual(
    await errorsOf(
      entry(`Assets:Broker -4 ACME ${LOT} @ 120 USD`, "Assets:Company"),
    ),
    [],
    "units that go to an account of no money",
  );
  console.log("✓ a sale with no posting for its gain is told (w31-routine/800)");
}
