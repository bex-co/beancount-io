/**
 * A lot dated after the entry that buys it (w1/549, hosted half), on the
 * live engine, through the check a write runs. Bean-check calls the entry
 * valid and keeps the date as typed, so the refusal is this service's own,
 * as `bea`'s is: a lot's date is the day its units were acquired, and one
 * later than its entry cannot happen.
 *
 * Each case is an entry as an agent sends it. The engine has to find nothing
 * wrong with it, the check has to refuse it, and the postings its message
 * spells out have to be accepted in its place.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LATE_LOT_CODE } from "@/features/ledger/utils/unnamed-lots";
import { committingRepo } from "./entry-move";

const MAIN = `2024-01-01 open Assets:Broker
2024-01-01 open Assets:Other
2024-01-01 open Assets:None "NONE"
2024-01-01 open Assets:Average "AVERAGE"
2024-01-01 open Assets:Cash
2024-01-01 open Income:Gains
include "moves.bean"

2024-03-01 * "buy"
  Assets:Broker   10 ACME {100 USD}
  Assets:Cash -1000 USD

2025-06-01 * "a hand-edited late lot"
  Assets:Broker    2 ACME {100 USD, 2026-06-01}
  Assets:Cash   -200 USD
`;
/** The file that the entries are added to, which the entry point includes. */
const MOVES = "; the late lots\n\n";

const entry = (date: string, ...postings: string[]) =>
  `${date} * "case"\n${postings.map((line) => `  ${line}\n`).join("")}`;

/** As sent, and the postings to send for each one that is refused. */
const REFUSED: [name: string, sent: string, told: string[][]][] = [
  [
    "a purchase that opens a lot dated after it",
    entry(
      "2025-06-01",
      "Assets:Broker 2 ACME {100 USD, 2026-06-01}",
      "Assets:Cash -200 USD",
    ),
    [["Assets:Broker 2 ACME {100 USD}"]],
  ],
  [
    "a purchase that adds to a lot dated after it",
    entry(
      "2025-08-01",
      "Assets:Broker 1 ACME {100 USD, 2026-06-01}",
      "Assets:Cash -100 USD",
    ),
    [["Assets:Broker 1 ACME {100 USD}"]],
  ],
  [
    "two lots dated after their entry",
    entry(
      "2025-06-01",
      "Assets:Broker 1 BETA {10 USD, 2026-06-01}",
      "Assets:Broker 1 ACME {100 USD, 2026-06-01}",
      "Assets:Cash -110 USD",
    ),
    [
      ["Assets:Broker 1 BETA {10 USD}"],
      ["Assets:Broker 1 ACME {100 USD}"],
    ],
  ],
  [
    "a move that mistypes the date of the lot it takes in",
    entry(
      "2025-07-01",
      "Assets:Broker -3 ACME {100 USD, 2024-03-01}",
      "Assets:Other 3 ACME {100 USD, 2034-03-01}",
    ),
    [["Assets:Other 3 ACME {100 USD, 2024-03-01}"]],
  ],
];

const WRITTEN: [name: string, sent: string][] = [
  [
    "a lot dated on the day of its entry",
    entry(
      "2025-06-01",
      "Assets:Broker 2 BETA {10 USD, 2025-06-01}",
      "Assets:Cash -20 USD",
    ),
  ],
  [
    "a transfer-in lot dated before its entry",
    entry(
      "2025-06-01",
      "Assets:Broker 2 BETA {10 USD, 2020-01-15}",
      "Assets:Cash -20 USD",
    ),
  ],
  [
    "a lot booking dates on the day of its entry",
    entry(
      "2025-06-01",
      "Assets:Broker 2 BETA {10 USD}",
      "Assets:Cash -20 USD",
    ),
  ],
  [
    "a sale that selects the hand-edited lot by its cost and date",
    entry(
      "2025-07-01",
      "Assets:Broker -1 ACME {100 USD, 2026-06-01} @ 120 USD",
      "Assets:Cash 120 USD",
      "Income:Gains",
    ),
  ],
  [
    "a sale that selects the hand-edited lot by its date alone",
    entry(
      "2025-07-01",
      "Assets:Broker -1 ACME {2026-06-01} @ 120 USD",
      "Assets:Cash 120 USD",
      "Income:Gains",
    ),
  ],
  [
    "a move of the hand-edited lot, which keeps its date",
    entry(
      "2025-07-01",
      "Assets:Broker -2 ACME {100 USD, 2026-06-01}",
      "Assets:Other 2 ACME {100 USD, 2026-06-01}",
    ),
  ],
  [
    "a split of the hand-edited lot, which keeps its date",
    entry(
      "2025-07-01",
      "Assets:Broker -2 ACME {100 USD, 2026-06-01}",
      "Assets:Broker 4 ACME {50 USD, 2026-06-01}",
    ),
  ],
  [
    "a late lot into an account booked NONE",
    entry(
      "2025-06-01",
      "Assets:None 2 BETA {10 USD, 2026-06-01}",
      "Assets:Cash -20 USD",
    ),
  ],
  [
    "a late lot into an account booked AVERAGE",
    entry(
      "2025-06-01",
      "Assets:Average 2 BETA {10 USD, 2026-06-01}",
      "Assets:Cash -20 USD",
    ),
  ],
];

export async function verifyLateLots(): Promise<void> {
  const data = new LedgerDataService(
    committingRepo({ "main.bean": MAIN, "moves.bean": MOVES })
      .factory as never,
    {} as never,
  );
  const startLine = MOVES.split("\n").length - 1;
  /** The errors of the ledger with `added`, its entries judged or not. */
  const errorsOf = (added: string, judged = true) =>
    data.checkProjectedErrors({
      ledgerId: "synthetic/late-lots",
      userId: undefined,
      overlays: [
        {
          path: "moves.bean",
          content: Buffer.from(MOVES + added).toString("base64"),
        },
      ],
      ...(judged && {
        written: [
          {
            file: "moves.bean",
            startLine,
            lineCount: added.split("\n").length,
          },
        ],
      }),
    });

  for (const [name, sent, told] of REFUSED) {
    deepStrictEqual(await errorsOf(sent, false), [], `bean-check: ${name}`);
    const errors = await errorsOf(sent);
    deepStrictEqual(
      errors.map(({ code }) => code),
      told.map(() => LATE_LOT_CODE),
      `refused: ${name}`,
    );
    const followed = sent.split("\n");
    const spelled = errors.map(({ message, source }) => {
      // What it quotes that has an amount.
      const forms = [...message.matchAll(/`([^`]*)`/gu)]
        .map(([, quoted]) => quoted!)
        .filter((quoted) => quoted.includes(" "));
      deepStrictEqual(source?.filename, "moves.bean", name);
      followed[source!.lineno - startLine - 1] = forms
        .map((form) => `  ${form}`)
        .join("\n");
      return forms;
    });
    deepStrictEqual(spelled, told, `the postings to send: ${name}`);
    deepStrictEqual(await errorsOf(followed.join("\n")), [], `as told: ${name}`);
  }
  for (const [name, sent] of WRITTEN) {
    deepStrictEqual(await errorsOf(sent), [], name);
  }
  console.log("✓ a lot dated after its entry is refused (w1/549)");
}
