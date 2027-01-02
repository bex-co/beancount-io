/**
 * A lot given up by an account that does not hold it (w31-routine/801), on the
 * live engine, through the check a write runs. Beancount opens a short there
 * and calls the entry valid, so the error is this service's own. What it tells
 * the caller to send has to take the lot from the account that has it.
 *
 * Each case is an entry as an agent sends it. The engine has to find nothing
 * wrong with it, the check has to refuse it, and the entry as its message has
 * it has to be accepted and to leave no account short.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, match } from "node:assert";
import BigNumber from "bignumber.js";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { UNHELD_LOT_CODE } from "@/features/ledger/utils/unheld-lots";
import { bookedCostPerUnit, parseLedgerFiles } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";

const MAIN = `2024-01-01 open Assets:Broker
2024-01-01 open Assets:Broker2
2024-01-01 open Assets:Third
2024-01-01 open Assets:Spare
2024-01-01 open Assets:None "NONE"
2024-01-01 open Assets:Average "AVERAGE"
2024-01-01 open Assets:Cash
2024-01-01 open Expenses:Fees
2024-01-01 open Income:Gains
2024-01-01 open Equity:Opening
include "trades.bean"

2024-03-01 * "buy"
  Assets:Broker   10 ACME {100 USD}
  Assets:Third    10 BOND {985.00 USD}
  Assets:Average   4 FUND {12 USD}
  Assets:Cash

2024-06-03 * "sell"
  Assets:Broker   -4 ACME {100 USD} @ 110 USD
  Assets:Cash    440 USD
  Income:Gains

2024-07-01 * "buy elsewhere"
  Assets:Spare     5 ACME {12 USD}
  Assets:Cash

2024-08-01 * "sell to open"
  Assets:Broker   -1 PUT {150 USD}
  Assets:Cash
`;
/** The file that the entries are added to, which the entry point includes. */
const TRADES = "; the trades\n\n";

const DAY = "2026-08-24";
const entry = (...postings: string[]) =>
  `${DAY} * "case"\n${postings.map((line) => `  ${line}\n`).join("")}`;

const LOT = "{100 USD, 2024-03-01}";
const SOLD = `-5 ACME ${LOT} @ 120 USD`;
const PAID = ["Assets:Cash 600 USD", "Income:Gains"];

/** As sent, the postings it is told, and those that stay. */
const REFUSED: {
  name: string;
  sent: string[];
  told: string[];
  rest: string[];
}[] = [
  {
    name: "a sale sent from another broker",
    sent: [`Assets:Broker2 ${SOLD}`, ...PAID],
    told: [`Assets:Broker ${SOLD}`],
    rest: PAID,
  },
  {
    name: "its cost with no date, at a total price",
    sent: ["! Assets:Broker2 -3 ACME {{300 USD}} @@ 400 USD ; sold", ...PAID],
    told: [`Assets:Broker -3 ACME ${LOT} @@ 400 USD`],
    rest: PAID,
  },
  {
    name: "its cost left to be worked out",
    sent: [
      "Assets:Broker2 -5 ACME {} @ 120 USD",
      "Assets:Cash 600 USD",
      "Income:Gains -100 USD",
    ],
    told: [`Assets:Broker ${SOLD}`],
    rest: PAID,
  },
  {
    name: "its cash left to fill",
    sent: [
      "Assets:Broker2 -5 ACME {100 USD} @ 120 USD",
      "Expenses:Fees 5 USD",
      "Assets:Cash",
    ],
    told: [`Assets:Broker ${SOLD}`, "Assets:Cash 595 USD"],
    rest: ["Expenses:Fees 5 USD", "Income:Gains"],
  },
  {
    name: "a cost that no lot has",
    sent: [
      "Assets:Broker2 -5 ACME {90 USD, 2024-03-01} @ 120 USD",
      ...PAID,
    ],
    told: [`Assets:Broker ${SOLD}`],
    rest: PAID,
  },
  {
    name: "a mistyped ticker",
    sent: ["Assets:Broker -5 ACM {100 USD} @ 120 USD", ...PAID],
    told: [`Assets:Broker ${SOLD}`],
    rest: PAID,
  },
  {
    name: "two lots that two accounts hold",
    sent: [
      `Assets:Broker2 ${SOLD}`,
      "Assets:Broker2 -5 ACME {12 USD} @ 120 USD",
      "Assets:Cash 1200 USD",
      "Income:Gains",
    ],
    told: [`Assets:Broker ${SOLD}`, "Assets:Spare -5 ACME {12 USD, 2024-07-01} @ 120 USD"],
    rest: ["Assets:Cash 1200 USD", "Income:Gains"],
  },
  {
    name: "a transfer the wrong way round",
    sent: ["Assets:Broker2 -5 ACME {100 USD}", "Assets:Broker 5 ACME {100 USD}"],
    told: [`Assets:Broker -5 ACME ${LOT}`, `Assets:Broker2 5 ACME ${LOT}`],
    rest: [],
  },
  {
    name: "a transfer from an account that holds none, with a fee in units",
    sent: [
      "Assets:Broker2 -5 ACME {100 USD}",
      "Assets:Third 4.9 ACME {100 USD}",
      "Expenses:Fees 0.1 ACME {100 USD}",
    ],
    told: [
      `Assets:Broker -5 ACME ${LOT}`,
      `Assets:Third 4.9 ACME ${LOT}`,
      `Expenses:Fees 0.1 ACME ${LOT}`,
    ],
    rest: [],
  },
  {
    name: "a split entered at another broker",
    sent: [`Assets:Broker2 -6 ACME ${LOT}`, "Assets:Broker2 12 ACME {50 USD}"],
    told: [
      `Assets:Broker -6 ACME ${LOT}`,
      "Assets:Broker 12 ACME {50 USD, 2024-03-01}",
    ],
    rest: [],
  },
  {
    name: "units of an average",
    sent: ["Assets:Broker -4 FUND {12 USD} @ 15 USD", "Assets:Cash 60 USD", "Income:Gains"],
    told: ["Assets:Average -4 FUND {} @ 15 USD"],
    rest: ["Assets:Cash 60 USD", "Income:Gains"],
  },
];

const SHORT = ["Assets:Broker2 -5 ACME {120 USD} @ 120 USD", "Assets:Cash"];
const COVER = entry(
  "Assets:Broker2 5 ACME {120 USD} @ 90 USD",
  "Assets:Cash -450 USD",
  "Income:Gains",
);
const SALE = entry(`Assets:Broker2 ${SOLD}`, ...PAID);
const MOVE = entry(
  `Assets:Broker -5 ACME ${LOT}`,
  `Assets:Broker2 5 ACME ${LOT}`,
);
const WRITTEN: [name: string, sent: string][] = [
  ["a short", entry(...SHORT)],
  ["a short with a fee", entry(...SHORT, "Expenses:Fees 1 USD")],
  ["a short and its cover", `${entry(...SHORT)}\n${COVER}`],
  ["a short that is sold again", `${entry(...SHORT)}\n${COVER}\n${entry(...SHORT)}`],
  [
    "a short rolled into another, which names its trade day",
    entry(
      "Assets:Broker 1 PUT {150 USD} @ 40 USD",
      "Assets:Broker -1 PUT9 {190 USD, 2026-08-21}",
      "Assets:Cash 150 USD",
      "Income:Gains",
    ),
  ],
  ["a sale below the transfer of its lot", `${MOVE}\n${SALE}`],
  ["a sale above the transfer of its lot", `${SALE}\n${MOVE}`],
  [
    "a sale below its purchase",
    `${entry("Assets:Broker2 5 ACME {118 USD}", "Assets:Cash")}\n${entry(
      "Assets:Broker2 -5 ACME {118 USD} @ 120 USD",
      ...PAID,
    )}`,
  ],
  [
    "units that come and go in one entry",
    entry(
      `Assets:Broker -5 ACME ${LOT}`,
      `Assets:Broker2 5 ACME ${LOT}`,
      `Assets:Broker2 ${SOLD}`,
      ...PAID,
    ),
  ],
  ["a short brought in", entry(`Assets:Broker2 -5 ACME ${LOT}`, "Equity:Opening")],
  ["an account booked NONE", entry(`Assets:None ${SOLD}`, ...PAID)],
];

export async function verifyUnheldLots(): Promise<void> {
  const files = { "main.bean": MAIN, "trades.bean": TRADES };
  const data = new LedgerDataService(
    committingRepo(files).factory as never,
    {} as never,
  );
  const startLine = TRADES.split("\n").length - 1;
  /** The errors of the ledger with `added`, its entries judged or not. */
  const errorsOf = (added: string, judged = true) =>
    data.checkProjectedErrors({
      ledgerId: "synthetic/unheld-lots",
      userId: undefined,
      overlays: [
        {
          path: "trades.bean",
          content: Buffer.from(TRADES + added).toString("base64"),
        },
      ],
      ...(judged && {
        written: [
          {
            file: "trades.bean",
            startLine,
            lineCount: added.split("\n").length,
          },
        ],
      }),
    });
  /** The accounts that the ledger with `added` leaves short of a commodity. */
  const shortIn = async (added: string) => {
    const { directives } = await parseLedgerFiles(
      { ...files, "trades.bean": TRADES + added },
      "main.bean",
    );
    const units = new Map<string, BigNumber>();
    for (const directive of directives) {
      if (directive.type !== "transaction") continue;
      for (const posting of directive.postings) {
        if (!bookedCostPerUnit(posting)) continue;
        const held = `${posting.account} ${posting.units!.currency}`;
        units.set(
          held,
          (units.get(held) ?? new BigNumber(0)).plus(posting.units!.number!),
        );
      }
    }
    units.delete("Assets:Broker PUT");
    return [...units].filter(([, held]) => held.lt(0)).map(([held]) => held);
  };
  const formsOf = (message: string) =>
    [...message.matchAll(/`([^`]*)`/gu)].map(([, quoted]) => quoted!);

  for (const { name, sent, told, rest } of REFUSED) {
    deepStrictEqual(
      await errorsOf(entry(...sent), false),
      [],
      `bean-check: ${name}`,
    );
    const errors = await errorsOf(entry(...sent));
    deepStrictEqual(
      errors.map(({ code }) => code),
      [UNHELD_LOT_CODE],
      `refused: ${name}`,
    );
    const [advice, short] = errors[0]!.message.split(" To open a short on purpose");
    deepStrictEqual(formsOf(advice!), told, `the postings to send: ${name}`);
    const followed = entry(...told, ...rest);
    deepStrictEqual(await errorsOf(followed), [], `as told: ${name}`);
    deepStrictEqual(await shortIn(followed), [], `no short: ${name}`);
    for (const form of formsOf(short ?? "")) {
      const opened = entry(form, "Assets:Cash");
      deepStrictEqual(await errorsOf(opened), [], `a short: ${name}`);
    }
  }
  for (const [name, sent] of WRITTEN) {
    deepStrictEqual(await errorsOf(sent), [], name);
  }

  const nowhere = await errorsOf(
    entry("Assets:Broker2 -5 GONE {100 USD, 2024-03-01} @ 120 USD", ...PAID),
  );
  match(nowhere[0]!.message, /No account holds GONE at cost/);
  const bought = `${DAY} * "bought"
  Assets:Broker2 5 ACME {130 USD}
  Assets:Cash
`;
  const [, refused] = await errorsOf(`${SALE}\n${bought}`);
  match(
    refused!.message,
    /^No matching lot for ACME in Assets:Broker2: the account is short of ACME since the entry of 2026-08-24 "case"/,
  );
  console.log("✓ a lot that its account does not hold is told where it is (w31-routine/801)");
}
