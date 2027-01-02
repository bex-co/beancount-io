/**
 * A posting whose cost or price is in the currency of its own units
 * (w31-routine/810), on the live engine, through the check a write runs.
 * Beancount balances it by its weight, books its units and calls the entry
 * valid, so the error is this service's own.
 *
 * Each case is an entry as an agent sends it. The entry as its message has it,
 * with each of the amounts it gives, has to be accepted and to sum to zero in
 * units, as it did not when it was sent.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import BigNumber from "bignumber.js";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { SELF_PRICED_CODE } from "@/features/ledger/utils/self-prices";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";

const MAIN = `2024-01-01 open Assets:Bank
2024-01-01 open Assets:Broker
2024-01-01 open Assets:Savings
2024-01-01 open Expenses:Food  USD
2024-01-01 open Expenses:Tips
2024-01-01 open Income:Gains
2024-01-01 open Liabilities:Visa

2024-03-01 * "buy"
  Assets:Broker  3 ACME {100.33 USD}
  Assets:Bank

`;
const DAY = "2026-08-20";
const entry = (postings: readonly string[]) =>
  `${DAY} * "case"\n${postings.map((line) => `  ${line}\n`).join("")}`;

/**
 * As sent, what its units of the first currency leave, and what is given for
 * each posting that is told, if any.
 */
const CASES: {
  name: string;
  sent: string[];
  above?: string;
  quoted?: string;
  left: string;
  told?: string[][];
}[] = [
  {
    name: "a price",
    sent: ["Expenses:Food 100.00 USD @ 1.08 USD", "Liabilities:Visa -108 USD"],
    left: "-8",
    told: [["Expenses:Food 108.00 USD"]],
  },
  {
    name: "a price beside a posting with no amount",
    sent: ["Expenses:Food 100.00 USD @ 1.08 USD", "Liabilities:Visa"],
    left: "-8",
    told: [["Expenses:Food 108.00 USD", "Expenses:Food 100.00 USD"]],
  },
  {
    name: "a total price",
    sent: [
      "Expenses:Food 3.00 USD @@ 100.00 USD",
      "Liabilities:Visa -100.00 USD",
    ],
    left: "-97",
    told: [["Expenses:Food 100.00 USD"]],
  },
  {
    name: "a cost",
    sent: ["Assets:Savings 100.00 USD {1.08 USD}", "Liabilities:Visa -108.00 USD"],
    left: "-8",
    told: [["Assets:Savings 108.00 USD"]],
  },
  {
    name: "a cost that booking fills in",
    sent: ["Assets:Savings 100.00 USD {}", "Liabilities:Visa -108.00 USD"],
    left: "-8",
    told: [["Assets:Savings 108.00 USD"]],
  },
  {
    name: "a label, beside a flag and a comment",
    sent: [
      '! Assets:Savings   100.00 USD  {1.08 USD, "a;b"}  ; the card',
      "Liabilities:Visa -108.00 USD",
    ],
    quoted: 'Assets:Savings 100.00 USD {1.08 USD, "a;b"} is held at a cost',
    left: "-8",
    told: [["Assets:Savings 108.00 USD"]],
  },
  {
    name: "a price of one",
    sent: ["Expenses:Food 100.00 USD @ 1 USD", "Liabilities:Visa"],
    left: "0",
    told: [["Expenses:Food 100.00 USD"]],
  },
  {
    name: "three weights that are rounded a cent off together",
    sent: [
      "Expenses:Food 10.00 USD @ 1.0944 USD",
      "Expenses:Tips 10.00 USD @ 1.0944 USD",
      "Expenses:Tips 10.00 USD @ 1.0944 USD",
      "Liabilities:Visa -32.83 USD",
    ],
    left: "-2.83",
    told: [
      ["Expenses:Food 10.94 USD"],
      ["Expenses:Tips 10.94 USD"],
      ["Expenses:Tips 10.95 USD"],
    ],
  },
  {
    name: "a weight that takes cents beside one decimal",
    sent: [
      "Expenses:Food 100.5 USD @ 1.08 USD",
      "Expenses:Tips 3.25 USD",
      "Assets:Bank",
    ],
    left: "-8.05",
    told: [["Expenses:Food 108.54 USD", "Expenses:Food 100.50 USD"]],
  },
  {
    name: "a share priced in itself",
    sent: ["Assets:Broker 5 NEW @ 120 NEW", "Assets:Bank"],
    left: "-595",
    told: [[]],
  },
  {
    name: "dollars paid from an account that has some at a cost in dollars",
    above: entry(["Assets:Savings 100.00 USD {1.08 USD}", "Liabilities:Visa"]),
    sent: ["Expenses:Food 50.00 USD", "Assets:Savings -50.00 USD"],
    left: "0",
  },
  {
    name: "an exchange",
    sent: ["Expenses:Tips 100.00 EUR @ 1.08 USD", "Assets:Bank -108.00 USD"],
    left: "100",
  },
  {
    name: "a purchase",
    sent: ["Assets:Broker 5 NEW {100 USD}", "Assets:Bank"],
    left: "5",
  },
  {
    name: "a sale",
    sent: [
      "Assets:Broker -1 ACME {} @ 120.50 USD",
      "Assets:Bank 120.50 USD",
      "Income:Gains",
    ],
    left: "-1",
  },
];

/** The errors of the ledger `main` with `text` added, its entry judged or not. */
function errorsOf(main: string, text: string, judged = true) {
  const data = new LedgerDataService(
    committingRepo({ "main.bean": main }).factory as never,
    {} as never,
  );
  return data.checkProjectedErrors({
    ledgerId: "synthetic/self-prices",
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

/** What the units of the last entry of `text` leave, in its first currency. */
async function leftOf(text: string): Promise<string> {
  const { directives } = await parseLedgerFiles(
    { "main.bean": text },
    "main.bean",
  );
  const last = directives.findLast(({ type }) => type === "transaction");
  const postings = last?.type === "transaction" ? last.postings : [];
  const units = postings.map((posting) => posting.units!);
  const alike = units.filter(({ currency }) => currency === units[0]!.currency);
  return BigNumber.sum(...alike.map(({ number }) => number!)).toFixed();
}

export async function verifySelfPrices(): Promise<void> {
  for (const { name, sent, above = "", quoted = "", left, told } of CASES) {
    const main = MAIN + above;
    const text = entry(sent);
    deepStrictEqual(await errorsOf(main, text, false), [], name);
    deepStrictEqual(await leftOf(main + text), left, name);
    const errors = await errorsOf(main, text);
    deepStrictEqual(
      errors.map(({ code }) => code),
      (told ?? []).map(() => SELF_PRICED_CODE),
      `refused: ${name}`,
    );
    if (!told) continue;
    deepStrictEqual(errors[0]!.message.slice(0, quoted.length), quoted, name);
    const given = errors.map(({ message }) =>
      [...message.matchAll(/`([A-Z][^`]*)`/gu)].map(([, form]) => form!),
    );
    deepStrictEqual(given, told, `what to send: ${name}`);

    for (let way = 0; way < given[0]!.length; way += 1) {
      const followed = [...sent];
      given.forEach((forms, index) => {
        followed[index] = forms[way]!;
      });
      const now = entry(followed);
      deepStrictEqual(await errorsOf(main, now), [], `told: ${name}`);
      deepStrictEqual(await leftOf(main + now), "0", `as told: ${name}`);
    }
  }
  console.log(
    "✓ a posting priced in its own currency is told (w31-routine/810)",
  );
}
