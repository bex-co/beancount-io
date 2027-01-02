/**
 * Units that an entry moves at a cost with no date (w31-routine/799), on the
 * live engine, through the check a write runs. Booking fills the date in and
 * calls the entry valid, so the error is this service's own: it reads the cost
 * as it is written, and what it tells the caller to send has to be what the
 * engine books.
 *
 * Each case is an entry as an agent sends it. The engine has to find nothing
 * wrong with it, the check has to refuse it, and the postings its message
 * spells out have to be accepted in its place.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { UNDATED_LOT_CODE } from "@/features/ledger/utils/undated-moves";
import { committingRepo } from "./entry-move";

const MAIN = `2024-01-01 open Assets:Broker
2024-01-01 open Assets:Fifo "FIFO"
2024-01-01 open Assets:None "NONE"
2024-01-01 open Assets:Average "AVERAGE"
2024-01-01 open Assets:Other
2024-01-01 open Assets:Cash
2024-01-01 open Income:Gains
include "moves.bean"

2024-03-01 * "buy"
  Assets:Broker   10 ACME {100 USD}
  Assets:None     10 ACME {100 USD}
  Assets:Average  10 ACME {100 USD}
  Assets:Cash  -3000 USD

2024-03-02 * "buy in total"
  Assets:Fifo      3 ACME {{100 USD}}
  Assets:Cash   -100 USD

2024-06-03 * "buy a marked lot"
  Assets:Fifo      3 ACME {40.10 USD, "a \\"b\\""}
  Assets:Cash

`;
/** The file that the entries are added to, which the entry point includes. */
const MOVES = "; the moves\n\n";

const DAY = "2026-08-01";
const entry = (...postings: string[]) =>
  `${DAY} * "case"\n${postings.map((line) => `  ${line}\n`).join("")}`;

/** As sent, and the postings to send for each one that is refused. */
const REFUSED: [name: string, sent: string, told: string[][]][] = [
  [
    "a transfer",
    entry("Assets:Broker -10 ACME {100 USD}", "Assets:Other 10 ACME {100 USD}"),
    [["Assets:Other 10 ACME {100 USD, 2024-03-01}"]],
  ],
  [
    "a transfer with no cost in either posting",
    entry("Assets:Broker -4 ACME {}", "Assets:Other 4 ACME {}"),
    [["Assets:Other 4 ACME {100 USD, 2024-03-01}"]],
  ],
  [
    "a transfer whose date is in a comment and a label",
    entry(
      "Assets:Broker -10 ACME {100 USD}",
      'Assets:Other 10 ACME {100 USD, "2024-03-01"} ; {2024-03-01}',
    ),
    [['Assets:Other 10 ACME {100 USD, 2024-03-01, "2024-03-01"}']],
  ],
  [
    "a split",
    entry("Assets:Broker -10 ACME {100 USD}", "Assets:Broker 20 ACME {50 USD}"),
    [["Assets:Broker 20 ACME {50 USD, 2024-03-01}"]],
  ],
  [
    "a split at a total that divides evenly nowhere",
    entry(
      "Assets:Broker -10 ACME {100 USD}",
      "Assets:Broker 30 ACME {{1000 USD}}",
    ),
    [["Assets:Broker 30 ACME {{1000 USD, 2024-03-01}}"]],
  ],
  [
    "a return of capital",
    entry(
      "Assets:Broker -10 ACME {100 USD}",
      "Assets:Broker 10 ACME {95 USD}",
      "Assets:Cash 50 USD",
    ),
    [["Assets:Broker 10 ACME {95 USD, 2024-03-01}"]],
  ],
  [
    "two lots that arrive as one",
    entry("Assets:Fifo -6 ACME {}", "Assets:Other 12 ACME {{220.30 USD}}"),
    [
      [
        "Assets:Other 6 ACME {{100 USD, 2024-03-02}}",
        'Assets:Other 6 ACME {20.05 USD, 2024-06-03, "a \\"b\\""}',
      ],
    ],
  ],
  [
    "a transfer that goes on",
    `${entry("Assets:Broker -10 ACME {100 USD}", "Assets:Other 10 ACME {100 USD}")}
2026-08-04 * "on"
  Assets:Other -10 ACME {100 USD}
  Assets:Fifo 10 ACME {100 USD}
`,
    [
      ["Assets:Other 10 ACME {100 USD, 2024-03-01}"],
      ["Assets:Fifo 10 ACME {100 USD, 2024-03-01}"],
    ],
  ],
];

const WRITTEN: [name: string, sent: string][] = [
  [
    "a cost that states the day of the entry",
    entry(
      "Assets:Broker -10 ACME {100 USD}",
      `Assets:Other 10 ACME {100 USD, ${DAY}}`,
    ),
  ],
  [
    "units sold and bought back at a price",
    entry(
      "Assets:Broker -10 ACME {100 USD} @ 130 USD",
      "Assets:Broker 10 ACME {130 USD}",
      "Income:Gains",
    ),
  ],
  [
    "units sold and bought back with the gain as income",
    entry(
      "Assets:Broker -10 ACME {100 USD}",
      "Assets:Broker 10 ACME {130 USD}",
      "Income:Gains",
    ),
  ],
  [
    "a purchase beside a move",
    entry(
      "Assets:Broker -10 ACME {100 USD}",
      "Assets:Other 10 ACME {100 USD, 2024-03-01}",
      "Assets:Other 5 ACME {120 USD}",
      "Assets:Cash -600 USD",
    ),
  ],
  [
    "a swap",
    entry("Assets:Broker -10 ACME {100 USD}", "Assets:Broker 20 BETA {50 USD}"),
  ],
  [
    "a move out of an account booked NONE",
    entry("Assets:None -10 ACME {100 USD}", "Assets:Other 10 ACME {100 USD}"),
  ],
  [
    "a move out of an account booked AVERAGE",
    entry("Assets:Average -10 ACME {}", "Assets:Other 10 ACME {100 USD}"),
  ],
];

export async function verifyUndatedMoves(): Promise<void> {
  const data = new LedgerDataService(
    committingRepo({ "main.bean": MAIN, "moves.bean": MOVES })
      .factory as never,
    {} as never,
  );
  const startLine = MOVES.split("\n").length - 1;
  /** The errors of the ledger with `added`, its entries judged or not. */
  const errorsOf = (added: string, judged = true) =>
    data.checkProjectedErrors({
      ledgerId: "synthetic/undated-moves",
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
      told.map(() => UNDATED_LOT_CODE),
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
  console.log("✓ units moved with no date are told the lot's (w31-routine/799)");
}
