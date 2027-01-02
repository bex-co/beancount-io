/**
 * A `price` that cannot be right, or not beside another of its day
 * (w31-routine/811), on the live engine, through the check a write runs.
 * Beancount calls each of them valid, so the errors are this service's own.
 *
 * Each case is a ledger's prices and the one that an agent sends. Where the
 * message gives an entry to write, the ledger has to be valid with it: in place
 * of the line that the message names, or of the price that was sent.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { buildPriceMap, parseLedgerFiles } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";

const OPEN = `plugin "beancount.plugins.implicit_prices"
2024-01-01 open Assets:Bank
2024-01-01 open Assets:Euro
`;
const DAY = "2026-12-28";
const RIGHT = `${DAY} price EUR 1.17 USD\n`;
const TURNED = `${DAY} price USD 1.17 EUR\n`;

/**
 * What the euro is worth in dollars with the price as it was sent, the code it
 * is refused with, if any, and what it is worth once the message is followed.
 */
const CASES: {
  name: string;
  held: string;
  sent: string;
  worth: string;
  code?: string;
  told?: string;
}[] = [
  {
    name: "the wrong way round",
    held: `${DAY} price EUR 1.17 USD\n`,
    sent: TURNED,
    worth: "0.8547008547008547008547008547",
    code: "PRICE_CONFLICT",
    told: "0.8547008547008547008547008547",
  },
  {
    name: "the right way, beside a line that is the wrong way round",
    held: TURNED,
    sent: RIGHT,
    worth: "0.8547008547008547008547008547",
    code: "PRICE_CONFLICT",
    told: "1.17",
  },
  {
    name: "two digits changed places",
    held: RIGHT,
    sent: `${DAY} price EUR 1.71 USD\n`,
    worth: "1.71",
    code: "PRICE_CONFLICT",
    told: "1.71",
  },
  {
    name: "with too few decimals",
    held: `${DAY} price EUR 1.90 USD\n`,
    sent: `${DAY} price USD 1 EUR\n`,
    worth: "1",
    code: "PRICE_CONFLICT",
    told: "1.899999240000303999878400049",
  },
  {
    name: "below zero",
    held: "",
    sent: `2026/12/28 price EUR -(1.10 + 0.07) USD ; the sign\n`,
    worth: "-1.17",
    code: "NEGATIVE_PRICE",
    told: "1.17",
  },
  {
    name: "in itself",
    held: RIGHT,
    sent: `${DAY} price USD 1.17 USD\n`,
    worth: "1.17",
    code: "SELF_PRICED",
  },
  {
    name: "the same again",
    held: RIGHT,
    sent: `${DAY} price EUR 1.170 USD\n`,
    worth: "1.17",
  },
  {
    name: "the other direction",
    held: RIGHT,
    sent: `${DAY} price USD 0.8547 EUR\n`,
    worth: "1.17000117000117000117000117",
  },
  {
    name: "a reform, from one day to the next",
    held: RIGHT,
    sent: "2026-12-29 price EUR 1170000 USD\n",
    worth: "1170000",
  },
  {
    name: "beside a trade that implicit_prices makes a price of",
    held: `${DAY} * "fx"\n  Assets:Euro  100 EUR @ 1.19 USD\n  Assets:Bank\n`,
    sent: RIGHT,
    worth: "1.17",
  },
];

/** The errors of the ledger `main` with `text` added, its price judged or not. */
function errorsOf(main: string, text: string, judged = true) {
  const data = new LedgerDataService(
    committingRepo({ "main.bean": main }).factory as never,
    {} as never,
  );
  return data.checkProjectedErrors({
    ledgerId: "synthetic/stated-prices",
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
          lineCount: 1,
        },
      ],
    }),
  });
}

/** What the euro is worth in dollars at the end of `text`. */
async function worthOf(text: string): Promise<string | undefined> {
  const { directives } = await parseLedgerFiles(
    { "main.bean": text },
    "main.bean",
  );
  return buildPriceMap(directives).getRate("EUR", "USD")?.toFixed();
}

export async function verifyStatedPrices(): Promise<void> {
  for (const { name, held, sent, worth, code, told } of CASES) {
    const main = OPEN + held;
    deepStrictEqual(await errorsOf(main, sent, false), [], name);
    deepStrictEqual(await worthOf(main + sent), worth, name);
    const errors = await errorsOf(main, sent);
    deepStrictEqual(
      errors.map((error) => error.code),
      code ? [code] : [],
      `refused: ${name}`,
    );
    if (told === undefined) continue;
    const { message } = errors[0]!;
    const form = /`(\d{4}[^`]*)`/u.exec(message)![1]!;
    const line = /\(main\.bean:(\d+)\)/u.exec(message)?.[1];
    const correctsLine = /correct (?:that line|it) to/u.test(message);
    const lines = main.split("\n");
    if (correctsLine) lines[Number(line) - 1] = form;
    const now = lines.join("\n");
    const then = correctsLine ? "" : `${form}\n`;
    deepStrictEqual(await errorsOf(now, then), [], `told: ${name}`);
    deepStrictEqual(await worthOf(now + then), told, `as told: ${name}`);
  }
  console.log(
    "✓ a price that cannot be right beside its day's is told (w31-routine/811)",
  );
}
