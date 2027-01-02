/**
 * A posting with no amount beside one that is written with fewer decimals than
 * the rest (w31-routine/809), on the live engine, through the check a write
 * runs. Beancount rounds the posting to those decimals and calls the entry
 * valid, so the error is this service's own.
 *
 * Each case is an entry as an agent sends it. The engine has to find nothing
 * wrong with it and to book the amount that the message names, and the entry
 * as its message has it, in both ways, has to be accepted and to sum to zero.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import BigNumber from "bignumber.js";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { ROUNDED_AMOUNT_CODE } from "@/features/ledger/utils/rounded-amounts";
import { bookedCostPerUnit, parseLedgerFiles } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";

const MAIN = `2024-01-01 open Assets:Bank
2024-01-01 open Assets:Broker
2024-01-01 open Assets:Fifo "FIFO"
2024-01-01 open Assets:Coins
2024-01-01 open Expenses:Food
2024-01-01 open Expenses:Tips
2024-01-01 open Expenses:Tax
2024-01-01 open Income:Salary
2024-01-01 open Income:Gains
2024-01-01 open Liabilities:Visa

2024-03-01 * "buy"
  Assets:Fifo  3 ACME {100.33 USD}
  Assets:Bank

2024-04-01 * "buy"
  Assets:Fifo  3 ACME {110.21 USD}
  Assets:Bank

`;
const DAY = "2026-08-20";
const entry = (postings: readonly string[]) =>
  `${DAY} * "case"\n${postings.map((line) => `  ${line}\n`).join("")}`;

const FROM_COST = 'option "infer_tolerance_from_cost" "TRUE"\n';
/** As sent, what the posting left open gets, and what it is told, if anything. */
const CASES: {
  name: string;
  sent: string[];
  options?: string;
  booked: string;
  told?: string[];
}[] = [
  {
    name: "a dinner and its tip",
    sent: [
      "Expenses:Food 12.34 USD",
      "Expenses:Tips 2.5 USD",
      "Liabilities:Visa",
    ],
    booked: "-14.8",
    told: ["2.50 USD", "Liabilities:Visa -14.84 USD"],
  },
  {
    name: "a receipt",
    sent: [
      ...["3.99", "4.49", "1.29", "2.5"].map((n) => `Expenses:Food ${n} USD`),
      "Liabilities:Visa",
    ],
    booked: "-12.3",
    told: ["2.50 USD", "Liabilities:Visa -12.27 USD"],
  },
  {
    name: "a payslip",
    sent: [
      "Income:Salary -4350.75 USD",
      "Expenses:Tax 870.5 USD",
      "Expenses:Tax 62.33 USD",
      "Assets:Bank",
    ],
    booked: "3417.9",
    told: ["870.50 USD", "Assets:Bank 3417.92 USD"],
  },
  {
    name: "a total price",
    sent: [
      "Expenses:Food 595.26 EUR @@ 824.25 USD",
      "Expenses:Tips 2.5 USD",
      "Assets:Bank",
    ],
    booked: "-826.8",
    told: ["2.50 USD", "Assets:Bank -826.75 USD"],
  },
  {
    name: "the gain of a sale of two lots",
    sent: [
      "Assets:Fifo -5 ACME {} @ 120.5 USD",
      "Assets:Bank 602.5 USD",
      "Income:Gains",
    ],
    booked: "-81.1",
    told: ["602.50 USD", "Income:Gains -81.09 USD"],
  },
  {
    name: "a fee in coins",
    sent: [
      "Assets:Coins 0.12345678 BTC",
      "Expenses:Tips 0.0001 BTC",
      "Assets:Bank",
    ],
    booked: "-0.1236",
    told: ["0.00010000 BTC", "Assets:Bank -0.12355678 BTC"],
  },
  {
    name: "the tolerance of a cost",
    sent: ["Assets:Broker 10.5 NEW {100.34 USD}", "Assets:Bank"],
    options: FROM_COST,
    booked: "-1054",
    told: ["Assets:Bank -1053.57 USD"],
  },
  {
    name: "the multiplier of a tolerance",
    sent: ["Expenses:Food 12.34 USD", "Expenses:Tips 2.50 USD", "Assets:Bank"],
    options: 'option "tolerance_multiplier" "5"\n',
    booked: "-14.8",
    told: ["Assets:Bank -14.84 USD"],
  },
  {
    name: "a whole number",
    sent: ["Expenses:Food 12.34 USD", "Expenses:Tips 2 USD", "Assets:Bank"],
    booked: "-14.34",
  },
  {
    name: "a rate rounded to the cent",
    sent: [
      "Expenses:Food 80.00 EUR @ 1.0937 USD",
      "Expenses:Tips 3.50 USD",
      "Assets:Bank",
    ],
    booked: "-91.00",
  },
  {
    // Stock books a cent more here (w31-routine/660). Neither is refused.
    name: "a total price at a tie",
    sent: [
      "Expenses:Food 222.49 EUR @@ 44.235 USD",
      "Expenses:Tips 0.45 USD",
      "Assets:Bank",
    ],
    booked: "-44.68",
  },
  {
    name: "the residue of a total cost",
    sent: [
      "Assets:Broker 3 NEW {{1000.00 USD}}",
      "Expenses:Tips 2.5 USD",
      "Assets:Bank",
    ],
    booked: "-1002.5",
  },
  {
    name: "a default tolerance of the ledger",
    sent: ["Expenses:Food 12.34 USD", "Expenses:Tips 2.50 USD", "Assets:Bank"],
    options: 'option "inferred_tolerance_default" "USD:0.05"\n',
    booked: "-14.8",
  },
  {
    name: "a default for a currency with no decimals typed",
    sent: ["Assets:Broker 10 NEW {12.346 USD}", "Assets:Bank"],
    options: 'option "inferred_tolerance_default" "*:0.05"\n',
    booked: "-123.5",
  },
];

/** The errors of the ledger with `text` added, its entry judged or not. */
function errorsOf(text: string, options = "", judged = true) {
  const main = options + MAIN;
  const data = new LedgerDataService(
    committingRepo({ "main.bean": main }).factory as never,
    {} as never,
  );
  return data.checkProjectedErrors({
    ledgerId: "synthetic/rounded-amounts",
    userId: undefined,
    overlays: [
      {
        path: "main.bean",
        content: Buffer.from(main + text).toString("base64"),
      },
    ],
    ...(judged && {
      written: [
        {
          file: "main.bean",
          startLine: main.split("\n").length - 1,
          lineCount: text.split("\n").length,
        },
      ],
    }),
  });
}

/** What the last posting of `text` is booked at, and what all of them leave. */
async function bookingOf(text: string, options = "") {
  const { directives } = await parseLedgerFiles(
    { "main.bean": options + MAIN + text },
    "main.bean",
  );
  const postings = directives
    .filter((directive) => directive.type === "transaction")
    .filter(({ date }) => date === DAY)
    .flatMap((directive) => directive.postings);
  const weights = postings.map((posting) => {
    const per =
      bookedCostPerUnit(posting)?.number ?? posting.price?.number ?? 1;
    return new BigNumber(posting.units!.number!).times(per);
  });
  return {
    booked: postings.at(-1)!.units!.number,
    left: BigNumber.sum(...weights).dp(12),
  };
}

export async function verifyRoundedAmounts(): Promise<void> {
  for (const { name, sent, options, booked, told } of CASES) {
    const text = entry(sent);
    deepStrictEqual(await errorsOf(text, options, false), [], name);
    deepStrictEqual((await bookingOf(text, options)).booked, booked, name);
    const errors = await errorsOf(text, options);
    deepStrictEqual(
      errors.map(({ code }) => code),
      told ? [ROUNDED_AMOUNT_CODE] : [],
      `refused: ${name}`,
    );
    if (!told) continue;
    const quoted = [...errors[0]!.message.matchAll(/`([^`]*)`/gu)];
    const spelled = quoted.map(([, amount]) => amount!);
    deepStrictEqual(spelled, told, `what to send: ${name}`);

    const amount = spelled.at(-1)!;
    const ways = [[...sent.slice(0, -1), amount]];
    if (spelled.length > 1) {
      const [number, currency] = spelled[0]!.split(" ");
      const typed = `${new BigNumber(number!).toFixed()} ${currency}`;
      ways.push(
        sent.map((line) =>
          line.endsWith(` ${typed}`) && !line.includes("{")
            ? line.replace(typed, spelled[0]!)
            : line,
        ),
      );
    }
    for (const way of ways) {
      const followed = entry(way);
      deepStrictEqual(await errorsOf(followed, options), [], `told: ${name}`);
      const { booked: exact, left } = await bookingOf(followed, options);
      deepStrictEqual(`${exact}`, amount.split(" ")[1], `as told: ${name}`);
      deepStrictEqual(left.toFixed(), "0", `sums to zero: ${name}`);
    }
  }
  console.log(
    "✓ a posting with no amount that is rounded cents off is told (w31-routine/809)",
  );
}
