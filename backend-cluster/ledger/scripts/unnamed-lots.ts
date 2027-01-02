/**
 * A posting that names no lot its account holds (w31-routine/797), on the live
 * engine, through the check a write runs. Beancount calls such a posting
 * valid, so the error is this service's own, and what it tells the caller to
 * send has to be what the engine books.
 *
 * Each case is an entry as an agent sends it. The engine has to find nothing
 * wrong with it, the check has to refuse it, and the postings its message
 * spells out have to be accepted in its place and book the lot. Then the next
 * purchase is written; beside the entry as first sent it is refused, and that
 * error has to name the entry.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, ok } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { UNNAMED_LOT_CODE } from "@/features/ledger/utils/unnamed-lots";
import { committingRepo } from "./entry-move";

const HELD = `2026-01-01 open Assets:Broker
2026-01-01 open Assets:Fifo "FIFO"
2026-01-01 open Assets:None "NONE"
2026-01-01 open Assets:Other
2026-01-01 open Assets:Cash
2026-01-01 open Expenses:Fees
2026-01-01 open Income:Gains

2026-08-03 * "buy"
  Assets:Broker   10 ACME {100 USD}
  Assets:None     10 ACME {100 USD}
  Assets:Cash  -2000 USD

2026-08-04 * "buy in total"
  Assets:Fifo      3 ACME {{100 USD}}
  Assets:Cash   -100 USD

2026-08-05 * "buy a marked lot"
  Assets:Fifo      3 ACME {40.10 USD, "a \\"b\\""}
  Assets:Cash

`;
const NEXT = (account: string) => `
2026-09-01 * "next"
  ${account}  3 ACME {130 USD}
  Assets:Cash  -390 USD
`;

/** An entry of `postings` on the day each case is dated. */
const entry = (...postings: string[]) =>
  `2026-08-20 * "case"\n${postings.map((line) => `  ${line}\n`).join("")}`;

/** As sent, and what the other postings are once the message is followed. */
const REFUSED: [name: string, sent: string, others: string[]][] = [
  [
    "a sale",
    entry("Assets:Broker -5 ACME @ 120 USD", "Assets:Cash 600 USD"),
    ["Assets:Cash 600 USD", "Income:Gains"],
  ],
  [
    "a sale with its total price",
    entry("Assets:Broker -5 ACME @@ 600 USD", "Assets:Cash 600 USD"),
    ["Assets:Cash 600 USD", "Income:Gains"],
  ],
  [
    "a sale whose gain has no amount, and no price",
    entry("Assets:Broker -5 ACME", "Assets:Cash 600 USD", "Income:Gains"),
    ["Assets:Cash 600 USD", "Income:Gains"],
  ],
  [
    "a sale of two lots, one bought at a total that divides evenly nowhere",
    entry("Assets:Fifo -5 ACME @ 120 USD", "Assets:Cash 600 USD"),
    ["Assets:Cash 600 USD", "Income:Gains"],
  ],
  [
    "a purchase",
    entry("Assets:Broker 3 ACME @ 130 USD", "Assets:Cash -390 USD"),
    ["Assets:Cash -390 USD"],
  ],
  ["a transfer", entry("Assets:Broker -3 ACME", "Assets:Other 3 ACME"), []],
  [
    "a transfer whose source has no amount",
    entry("Assets:Broker", "Assets:Other 3 ACME"),
    [],
  ],
  [
    "a fee paid in the units",
    entry("Assets:Broker -1 ACME", "Expenses:Fees 1 ACME"),
    ["Expenses:Fees"],
  ],
];

const WRITTEN: [name: string, sent: string][] = [
  [
    "a currency exchange",
    entry("Assets:Broker -10 EUR @ 1.10 USD", "Assets:Cash 11 USD"),
  ],
  [
    "a deliberate short",
    entry("Assets:Other -5 ACME @ 120 USD", "Assets:Cash 600 USD"),
  ],
  [
    "a sale from an account booked NONE",
    entry("Assets:None -5 ACME @ 120 USD", "Assets:Cash 600 USD"),
  ],
];

export async function verifyUnnamedLots(): Promise<void> {
  const files = { "main.bean": HELD };
  const data = new LedgerDataService(
    committingRepo(files).factory as never,
    {} as never,
  );
  /** The errors of the ledger with `added`, its first entry judged or not. */
  const errorsOf = (added: string, judged = true) =>
    data.checkProjectedErrors({
      ledgerId: "synthetic/unnamed-lots",
      userId: undefined,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(HELD + added).toString("base64"),
        },
      ],
      ...(judged && {
        written: [
          {
            file: "main.bean",
            startLine: HELD.split("\n").length - 1,
            lineCount: 1,
          },
        ],
      }),
    });

  deepStrictEqual(await errorsOf("", false), [], "the fixture has errors");
  for (const [name, sent, others] of REFUSED) {
    deepStrictEqual(await errorsOf(sent, false), [], `bean-check: ${name}`);
    const errors = await errorsOf(sent);
    deepStrictEqual(
      errors.map(({ code }) => code),
      [UNNAMED_LOT_CODE],
      `refused: ${name}`,
    );
    // The postings it spells out: what it quotes that has an amount.
    const told = [...errors[0]!.message.matchAll(/`([^`]*)`/gu)]
      .map(([, quoted]) => quoted!)
      .filter((quoted) => quoted.includes(" "));
    ok(told.length > 0, `no posting to send: ${name}`);
    const followed = entry(...told, ...others);
    deepStrictEqual(await errorsOf(followed), [], `as told: ${followed}`);
    const account = told[0]!.split(" ", 1)[0]!;
    deepStrictEqual(
      await errorsOf(followed + NEXT(account)),
      [],
      `the next purchase after ${name}`,
    );
    if (name === "a purchase") continue;
    const [next] = await errorsOf(sent + NEXT(account), false);
    deepStrictEqual(
      next?.message,
      `No matching lot for ACME in ${account} (2026-09-01, "next")`,
    );
    const named = (await errorsOf(sent + NEXT(account))).at(-1)!.message;
    ok(
      named.includes('since the entry of 2026-08-20 "case"') &&
        told.every((posting) => named.includes(posting)) &&
        named.endsWith(' (2026-09-01, "next")'),
      `the refused purchase after ${name}: ${named}`,
    );
  }
  for (const [name, sent] of WRITTEN) {
    deepStrictEqual(await errorsOf(sent), [], name);
  }
  console.log("✓ a posting that names no lot is told the lot (w31-routine/797)");
}
