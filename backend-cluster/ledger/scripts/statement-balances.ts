/**
 * A statement's closing balance that only a pad makes hold (w31-routine/802),
 * on the live engine, through the check a write runs. Beancount pads what a
 * figure dated on its closing day, or without the sign of a debt, is off by,
 * and calls the ledger valid, so the error is this service's own.
 *
 * Each case is a write as an agent sends it. The engine has to find nothing
 * wrong with it, the check has to refuse it, and the balance as the message has
 * it has to be accepted, and the account to hold that at the end of the day.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, match } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  CLOSING_DAY_CODE,
  UNSIGNED_CODE,
} from "@/features/ledger/utils/statement-balances";
import { committingRepo } from "./entry-move";

const MAIN = `option "name_liabilities" "Debts"
2024-01-01 open Assets:Checking
2024-01-01 open Assets:Checking:Pocket
2024-01-01 open Assets:Savings
2024-01-01 open Assets:Waiting
2024-01-01 open Debts:Card
2024-01-01 open Debts:New
2024-01-01 open Debts:Store
2024-01-01 open Equity:Opening
2024-01-01 open Income:Salary
2024-01-01 open Expenses:Food
include "statements.bean"

2024-02-01 * "opening"
  Assets:Checking        6764.11 USD
  Debts:Card             -143.25 USD
  Equity:Opening

2026-08-20 * "Groceries"
  Assets:Checking         -40.00 USD
  Assets:Checking:Pocket  -22.10 USD
  Expenses:Food

2026-08-20 * "Shop" "on account"
  Debts:Store             -80.00 USD
  Debts:Card              -20.00 USD
  Expenses:Food

2026-08-20 * "pay"
  Income:Salary         -3000.00 USD
  Assets:Savings         3000.00 USD
  Assets:Savings            5.00 EUR
  Equity:Opening           -5.00 EUR

2026-01-01 pad Assets:Waiting Equity:Opening
2026-08-20 * "first"
  Assets:Waiting           10.00 USD
  Expenses:Food
`;
/** The file that the entries are added to, which the entry point includes. */
const STATEMENTS = "; the statements\n\n";

const pad = (account: string, date = "2026-08-19") =>
  `${date} pad ${account} Equity:Opening\n`;
const balance = (account: string, amount: string, date = "2026-08-20") =>
  `${date} balance ${account} ${amount}\n`;

/** A write, the codes of its errors, and the same as they say to send it. */
const REFUSED: [name: string, sent: string, codes: string[], told: string][] = [
  [
    "a closing balance on its own day, with a subaccount's spending",
    pad("Assets:Checking") + balance("Assets:Checking", "6702.01 USD"),
    [CLOSING_DAY_CODE],
    balance("Assets:Checking", "6702.01 USD", "2026-08-21"),
  ],
  [
    "one in whole units, and with a tolerance",
    pad("Assets:Checking") + balance("Assets:Checking", "6702 ~ 0.02 USD"),
    [CLOSING_DAY_CODE],
    balance("Assets:Checking", "6702 ~ 0.02 USD", "2026-08-21"),
  ],
  [
    "one that a pad of the ledger waits for",
    balance("Assets:Waiting", "10.00 USD"),
    [CLOSING_DAY_CODE],
    balance("Assets:Waiting", "10.00 USD", "2026-08-21"),
  ],
  [
    "two currencies of one pad",
    pad("Assets:Savings") +
      balance("Assets:Savings", "3000.00 USD") +
      balance("Assets:Savings", "5.00 EUR"),
    [CLOSING_DAY_CODE, CLOSING_DAY_CODE],
    balance("Assets:Savings", "3000.00 USD", "2026-08-21") +
      balance("Assets:Savings", "5.00 EUR", "2026-08-21"),
  ],
  [
    "what a card owes as printed",
    pad("Debts:Card") + balance("Debts:Card", "143.25 USD"),
    [UNSIGNED_CODE],
    balance("Debts:Card", "-143.25 USD"),
  ],
  [
    "what a card owes as printed, and not what the books have",
    pad("Debts:Card") + balance("Debts:Card", "150.00 USD"),
    [UNSIGNED_CODE],
    pad("Debts:Card") + balance("Debts:Card", "-150.00 USD"),
  ],
  [
    "both slips at once, on a card that owed nothing in the morning",
    pad("Debts:Store") + balance("Debts:Store", "80.00 USD"),
    [UNSIGNED_CODE],
    balance("Debts:Store", "-80.00 USD", "2026-08-21"),
  ],
  [
    "two statements of one account",
    pad("Debts:Card") +
      balance("Debts:Card", "143.25 USD") +
      pad("Debts:Card", "2026-08-31") +
      balance("Debts:Card", "163.25 USD", "2026-09-01"),
    [UNSIGNED_CODE, UNSIGNED_CODE],
    balance("Debts:Card", "-143.25 USD") +
      balance("Debts:Card", "-163.25 USD", "2026-09-01"),
  ],
];

const WRITTEN: [name: string, sent: string][] = [
  [
    "a pad on an account whose day has no postings",
    pad("Assets:Checking", "2026-08-09") +
      balance("Assets:Checking", "6700.00 USD", "2026-08-10"),
  ],
  [
    "a gap that the day's postings do not explain",
    pad("Assets:Checking") + balance("Assets:Checking", "6700.00 USD"),
  ],
  [
    "an opening balance, on the day before the first entry",
    pad("Assets:Savings") + balance("Assets:Savings", "500.00 USD"),
  ],
  [
    "the balance of the morning",
    balance("Assets:Checking", "6764.11 USD"),
  ],
  [
    "a debt that is asserted with its sign",
    pad("Debts:Card") + balance("Debts:Card", "-150.00 USD"),
  ],
  [
    "a card that is paid off",
    pad("Debts:Card") + balance("Debts:Card", "0.00 USD"),
  ],
  [
    "a card with nothing on it",
    pad("Debts:New") + balance("Debts:New", "500.00 USD"),
  ],
  [
    "income on the day that it is paid",
    pad("Income:Salary") + balance("Income:Salary", "-3000.00 USD"),
  ],
];

export async function verifyStatementBalances(): Promise<void> {
  const files = { "main.bean": MAIN, "statements.bean": STATEMENTS };
  const data = new LedgerDataService(
    committingRepo(files).factory as never,
    {} as never,
  );
  const startLine = STATEMENTS.split("\n").length - 1;
  /** The errors that `added` brings, its entries judged or not. */
  const errorsOf = async (added: string, judged = true) => {
    const errors = await data.checkProjectedErrors({
      ledgerId: "synthetic/statement-balances",
      userId: undefined,
      overlays: [
        {
          path: "statements.bean",
          content: Buffer.from(STATEMENTS + added).toString("base64"),
        },
      ],
      ...(judged && {
        written: [
          {
            file: "statements.bean",
            startLine,
            lineCount: added.split("\n").length,
          },
        ],
      }),
    });
    // The ledger's own pad waits for a balance, which is an error it has.
    return errors.filter(({ message }) => message !== "Unused Pad entry");
  };
  const formsOf = (text: string) =>
    [...text.matchAll(/`([^`]*)`/gu)].map(([, quoted]) => `${quoted}\n`);

  for (const [name, sent, codes, told] of REFUSED) {
    deepStrictEqual(await errorsOf(sent, false), [], `bean-check: ${name}`);
    const errors = await errorsOf(sent);
    deepStrictEqual(errors.map(({ code }) => code), codes, `refused: ${name}`);
    deepStrictEqual(
      errors.flatMap(({ message }) => formsOf(message)),
      told.split(/^/mu).filter((line) => line.includes("balance")),
      `what to send: ${name}`,
    );
    deepStrictEqual(await errorsOf(told), [], `as told: ${name}`);

    // With no pad the balance fails as it did, and its hint says the same.
    const bare = sent.replace(/^.* pad .*\n/gmu, "");
    if (sent === bare) continue;
    const failed = await errorsOf(bare);
    deepStrictEqual(
      failed.map(({ message, source }) => ({ message, source })),
      (await errorsOf(bare, false)).map(({ message, source }) => ({
        message,
        source,
      })),
      `the errors with no pad: ${name}`,
    );
    deepStrictEqual(
      failed.flatMap(({ hint }) => formsOf(hint ?? "")),
      errors.flatMap(({ message }) => formsOf(message)),
      `the hints with no pad: ${name}`,
    );
  }
  for (const [name, sent] of WRITTEN) {
    deepStrictEqual(await errorsOf(sent), [], name);
  }

  const [slip, moved] = await errorsOf(
    pad("Debts:Card") +
      balance("Debts:Card", "143.25 USD") +
      balance("Debts:Card", "-163.25 USD", "2026-09-01"),
  );
  match(slip!.message, /make the debt an asset of 143\.25 USD/u);
  match(moved!.message, /^Balance failed for Debts:Card/u);
  match(moved!.hint!, /holds once the one of 2026-08-20 for Debts:Card is/u);
  console.log(
    "✓ a statement's balance that only a pad makes hold is told its day and its sign (w31-routine/802)",
  );
}
