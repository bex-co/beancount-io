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
import { deepStrictEqual, match, rejects } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import {
  CLOSING_DAY_CODE,
  UNSIGNED_CODE,
} from "@/features/ledger/utils/statement-balances";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { NewLedgerErrorsError } from "@/shared/errors";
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

const entry = (date: string, name: string, account: string, units: string) =>
  `${date} * "${name}"\n  ${account}  ${units} USD\n  Equity:Opening\n`;
const OPENING = entry("2026-08-01", "in", "Assets:Checking", "6764.11");
const food = (date: string, account = "Assets:Checking") =>
  entry(date, "food", account, "-62.10");
const PAID = [
  pad("Assets:Checking"),
  balance("Assets:Checking", "6702.01 USD"),
];
const SHOP = entry("2026-08-05", "shop", "Debts:Card", "-143.25");
const CREDIT = [
  pad("Debts:Card", "2026-08-31"),
  balance("Debts:Card", "150.00 USD", "2026-09-01"),
];

/**
 * Writes that leave the balance alone (w31-routine/804): the entries, the one
 * that is written, or deleted, the code, and what the account holds once the
 * balance is corrected as the message says, its pad's part included.
 */
const SPOILED: [
  name: string,
  entries: string[],
  write: [name: string, written?: string],
  code: string,
  holds: string,
][] = [
  [
    "spending is re-dated to its day",
    [OPENING, food("2026-08-19"), ...PAID],
    ["food", food("2026-08-20")],
    CLOSING_DAY_CODE,
    "6702.01",
  ],
  [
    "the day's spending gets the account, where the pad stood in for it",
    [OPENING, food("2026-08-20", "Assets:Savings"), ...PAID],
    ["food", food("2026-08-20")],
    CLOSING_DAY_CODE,
    "6702.01",
  ],
  [
    "the payment that put a card in credit is deleted",
    [SHOP, entry("2026-08-06", "pay", "Debts:Card", "293.25"), ...CREDIT],
    ["pay"],
    UNSIGNED_CODE,
    "-150.00",
  ],
];

const LEFT: [entries: string[], write: [name: string, written: string]][] = [
  // An opening balance that is corrected, under a day that counts twice already.
  [
    [OPENING.replace("6764.11", "6000.00"), food("2026-08-20"), ...PAID],
    ["in", OPENING],
  ],
  // The pad of an opening balance puts in another amount.
  [
    [
      food("2026-08-19"),
      pad("Assets:Checking"),
      balance("Assets:Checking", "1000.00 USD"),
    ],
    ["food", food("2026-08-20")],
  ],
  // The sign was left off before, and the card owes more.
  [
    [SHOP, ...CREDIT],
    ["shop", SHOP.replace("143.25", "153.25")],
  ],
];

/**
 * Entries that are added under the balance (w31-routine/806), as one of a
 * statement that is entered before its last day is.
 */
const COMPLETED: [
  name: string,
  entries: string[],
  added: string,
  code: string,
  holds: string,
][] = [
  [
    "the day's spending",
    [OPENING, ...PAID],
    food("2026-08-20"),
    CLOSING_DAY_CODE,
    "6702.01",
  ],
  [
    "what a card owes, where the books had nothing",
    CREDIT,
    entry("2026-08-05", "shop", "Debts:Card", "-150.00"),
    UNSIGNED_CODE,
    "-150.00",
  ],
];

const ADDED: [name: string, entries: string[], added: string][] = [
  [
    "a part of the day's spending",
    [OPENING, ...PAID],
    food("2026-08-20").replace("62.10", "40.00"),
  ],
  [
    "a part of what the pad stands for",
    [OPENING, ...PAID],
    food("2026-08-18").replace("62.10", "40.00"),
  ],
  [
    "a part of what a card owes",
    CREDIT,
    entry("2026-08-05", "shop", "Debts:Card", "-100.00"),
  ],
  [
    "spending on the day after one that counts twice",
    [OPENING, food("2026-08-20"), ...PAID],
    food("2026-08-21"),
  ],
];

/** Writes that bring neither the balance nor its pad. */
export async function verifySpoiledBalances(): Promise<void> {
  const OPENS = MAIN.split("include")[0]!;
  const preview = { dryRun: true, allowInvalid: true };
  const open = (entries: string[]) => {
    const files = { "main.bean": [OPENS, ...entries].join("\n") };
    const { factory, commits } = committingRepo(files);
    const journal = new LedgerJournalService(factory as never, {} as never);
    const data = new LedgerDataService(factory as never, {} as never);
    const params = { ledgerId: "synthetic/spoiled", userId: "usr_1" };
    const named = async (isIt: (row: Record<string, unknown>) => boolean) => {
      const { data } = await journal.getJournal({
        ...params,
        userId: undefined,
        query: { includeSource: true },
      });
      const row = (data as unknown as Record<string, unknown>[]).find(
        (one) => one.source && isIt(one),
      )!;
      const { sha256sum } = row.source as { sha256sum: string };
      return { entryHash: row.entry_hash as string, sha256sum };
    };
    const isA = (type: string) => (row: Record<string, unknown>) =>
      row.directive_type === type;
    return {
      files,
      commits,
      write: async ([name, newContent]: [string, string?], how = {}) => {
        const at = await named(({ narration }) => narration === name);
        const slice = { ...params, ...at, ...how };
        return newContent === undefined
          ? journal.deleteSourceSlice(slice)
          : journal.updateSourceSlice({ ...slice, newContent });
      },
      /** As told: the balance alone, or with a pad that has nothing left to do. */
      correct: async (told: string, isPadGone: boolean) => {
        const asserted = await named(isA("Balance"));
        if (!isPadGone) {
          await journal.updateSourceSlice({
            ...params,
            ...asserted,
            newContent: told,
          });
          return;
        }
        const entries = [asserted, await named(isA("Pad"))];
        await journal.deleteMultiSourceSlices({ ...params, entries });
      },
      add: (told: string) => {
        files["main.bean"] += `\n${told}\n`;
      },
      /** The errors with `added` at the end, which an import does not ask about. */
      errorsWith: (added: string, isImport = false) => {
        const main = files["main.bean"];
        const startLine = main.split("\n").length;
        const lineCount = added.split("\n").length;
        const content = Buffer.from(`${main}\n${added}\n`).toString("base64");
        return data.checkProjectedErrors({
          ...params,
          userId: undefined,
          overlays: [{ path: "main.bean", content }],
          ...(!isImport && {
            written: [{ file: "main.bean", startLine, lineCount }],
          }),
        });
      },
    };
  };
  /** The ledger's errors, and what the account of a balance holds. */
  const standing = async (files: Record<string, string>, told: string) => {
    const { directives, errors } = await parseLedgerFiles(files, "main.bean");
    const held = directives
      .flatMap((one) => (one.type === "transaction" ? one.postings : []))
      .filter(({ account }) => told.includes(` ${account} `))
      .reduce((sum, { units }) => sum + Number(units!.number), 0);
    return [errors, held.toFixed(2)];
  };

  for (const [name, entries, write, code, holds] of SPOILED) {
    const ledger = open(entries);
    const main = ledger.files["main.bean"];
    await rejects(ledger.write(write), NewLedgerErrorsError, name);
    const { validation } = await ledger.write(write, preview);
    deepStrictEqual(ledger.commits.length, 0, `not committed: ${name}`);
    deepStrictEqual(
      validation.newErrors.map((error) => [error.code, error.source?.lineno]),
      [[code, main.split(entries.at(-1)!)[0]!.split("\n").length]],
      `the error and its line: ${name}`,
    );
    const { message } = validation.newErrors[0]!;
    const [, told] = /`([^`]*)`/u.exec(message)!;
    const isPadGone = message.includes("delete it and the pad first");
    for (const isBalanceFirst of [true, false]) {
      const kept = open(entries);
      if (!isBalanceFirst) await kept.write(write, { allowInvalid: true });
      await kept.correct(told!, isPadGone);
      if (isBalanceFirst) await kept.write(write);
      if (isPadGone) kept.add(told!);
      deepStrictEqual(
        await standing(kept.files, told!),
        [[], holds],
        `${isBalanceFirst ? "the balance" : "the write"} first: ${name}`,
      );
    }
  }
  for (const [entries, write] of LEFT) {
    const { validation } = await open(entries).write(write, preview);
    deepStrictEqual(validation.newErrors, [], `left alone: ${String(write)}`);
  }
  console.log(
    "✓ a write that leaves a balance to its pad is refused, and both ways to correct it hold (w31-routine/804)",
  );

  for (const [name, entries, added, code, holds] of COMPLETED) {
    const ledger = open(entries);
    const line = ledger.files["main.bean"].split("\n").length - 1;
    const errors = await ledger.errorsWith(added);
    deepStrictEqual(
      errors.map((error) => [error.code, error.source?.lineno]),
      [[code, line]],
      `the error and its line: ${name}`,
    );
    deepStrictEqual(await ledger.errorsWith(added, true), [], `imported: ${name}`);
    const [, told] = /`([^`]*)`/u.exec(errors[0]!.message)!;
    match(errors[0]!.message, /delete it and the pad first/u);
    for (const isBalanceFirst of [true, false]) {
      const kept = open(entries);
      if (!isBalanceFirst) kept.add(added);
      await kept.correct(told!, true);
      if (isBalanceFirst) {
        deepStrictEqual(await kept.errorsWith(added), [], `as told: ${name}`);
        kept.add(added);
      }
      deepStrictEqual(await kept.errorsWith(told!), [], `and again: ${name}`);
      kept.add(told!);
      deepStrictEqual(
        await standing(kept.files, told!),
        [[], holds],
        `${isBalanceFirst ? "the balance" : "the entry"} first: ${name}`,
      );
    }
  }
  for (const [name, entries, added] of ADDED) {
    deepStrictEqual(await open(entries).errorsWith(added), [], name);
  }
  console.log(
    "✓ so is an entry that is added and completes the day of a balance, or a card's debt (w31-routine/806)",
  );
}
