/**
 * A `plugin` directive whose config runs over several lines, on the live
 * engine through the real services (w31-routine/237). Beancount's strings may span
 * lines, and a dict config is often written one key per line, as
 * `commodity_attr`'s own docstring does. The engine runs such a directive,
 * but every rule that settles a plugin read one line at a time and never
 * saw it: `rename_accounts` and a third-party `effective_date` ran where
 * stock cannot import them, an included one ran where stock ignores it, and
 * `check_commodity` and `commodity_attr` lost their errors or their places.
 * The expected errors and lines are `bean-check` 3.2.3's on the same text,
 * in the service's words for a plugin it refuses (w31-routine/172).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
  withLedger,
} from "@/foundation/rustledger";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { committingRepo } from "./entry-move";

function fail(message: string): never {
  throw new Error(`multi-line plugins: ${message}`);
}

function same(actual: unknown, expected: unknown, what: string): void {
  try {
    deepStrictEqual(actual, expected);
  } catch {
    fail(`${what}: got ${JSON.stringify(actual)}`);
  }
}

const RENAME = [
  'plugin "beancount.plugins.rename_accounts" "{',
  "  'Expenses:Food:Coffee': 'Expenses:Food:Restaurants',",
  '}"',
];
const unknown = (name: string) =>
  `Unknown plugin "${name}": Beancount.io can't run this plugin`;

const FOOD = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Coffee USD",
  "2026-01-01 open Expenses:Food:Restaurants USD",
  '2026-02-01 * "Cafe"',
  "  Expenses:Food:Coffee  6.75 USD",
  "  Assets:Cash",
  '2026-02-02 * "Diner"',
  "  Expenses:Food:Restaurants  48.00 USD",
  "  Assets:Cash",
];

/** Each error bean-check would print for `files`: `[line, message]`. */
async function placed(files: FileMap) {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  return snapshot.errors
    .filter((error) => error.severity === "error")
    .map((error) => [error.line, error.message]);
}

/** Each account's total under BQL, as `[account, text]`. */
async function totals(files: FileMap) {
  const result = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT account, sum(position) AS total WHERE account ~ 'Expenses' GROUP BY account ORDER BY account",
  );
  return result.rows.map((row) => [row[0], JSON.stringify(row[1])]);
}

/** The new errors of writing `after` over `before`, as a write gate reads them. */
async function preview(before: string, after: string) {
  const { factory } = committingRepo({ "main.bean": before });
  const data = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/multi-line-plugin", userId: undefined };
  const old = await data.getErrors(params);
  const projected = await data.checkProjectedErrors({
    ...params,
    overlays: [
      {
        path: "main.bean",
        content: Buffer.from(after).toString("base64"),
      },
    ],
  });
  const { newErrors } = await projectNewLedgerErrors(projected, async () => old);
  return newErrors.map((error) => [error.source?.lineno, error.message]);
}

const accounts = (directives: readonly DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type === "transaction"
      ? directive.postings.map((posting) => posting.account)
      : [],
  );

async function verifyRefusedAndIgnored(): Promise<void> {
  const main = [...RENAME, ...FOOD].join("\n");
  // Since 0.25 the raw engine refuses `beancount.plugins.rename_accounts`
  // itself, as stock cannot import it (w6/m14); the rule still settles the
  // plugins below and where each error stands. The cue: it runs it again.
  const raw = await withLedger({ "main.bean": main }, "main.bean", (ledger) =>
    ledger.getDirectives(),
  );
  if (!accounts(raw).includes("Expenses:Food:Coffee")) {
    fail("the raw engine runs a rename_accounts written over lines again");
  }

  same(
    await placed({ "main.bean": main }),
    [[1, unknown("beancount.plugins.rename_accounts")]],
    "a three-line rename_accounts reads unknown on its first line",
  );
  const kept = [
    ["Expenses:Food:Coffee", '{"positions":[{"units":{"number":"6.75","currency":"USD"}}]}'],
    ["Expenses:Food:Restaurants", '{"positions":[{"units":{"number":"48.00","currency":"USD"}}]}'],
  ];
  same(
    await totals({ "main.bean": main }),
    kept,
    "BQL keeps the accounts bean-query keeps under a three-line rename_accounts",
  );

  // The live repro: written after the last line, it previews one new error.
  const assertion = "2026-09-01 balance Expenses:Food:Restaurants  48.00 USD";
  const before = [...FOOD, assertion].join("\n");
  same(
    await preview(before, [before, ...RENAME].join("\n")),
    [[12, unknown("beancount.plugins.rename_accounts")]],
    "a preview adding a three-line rename_accounts",
  );

  const effective = [
    'option "operating_currency" "USD"',
    'plugin "beancount_reds_plugins.effective_date.effective_date" "{',
    "  'Expenses': {'earnings_account': 'Equity:Earnings:Current'},",
    '}"',
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Rent USD",
    "2026-01-01 open Equity:Earnings:Current USD",
    '2026-02-15 * "Rent"',
    "  Expenses:Rent  1000 USD",
    "    effective_date: 2026-03-01",
    "  Assets:Cash",
  ].join("\n");
  same(
    await placed({ "main.bean": effective }),
    [[2, unknown("beancount_reds_plugins.effective_date.effective_date")]],
    "a three-line reds effective_date reads unknown on its first line",
  );
  same(
    (await totals({ "main.bean": effective })).map(([account]) => account),
    ["Expenses:Rent"],
    "a three-line reds effective_date splits no posting",
  );

  const included = {
    "main.bean": ['include "sub.bean"', ...FOOD].join("\n"),
    "sub.bean": [...RENAME, 'option "title" "Sub', 'Ledger"'].join("\n"),
  };
  same(await placed(included), [], "an included three-line plugin and option");
  same(
    await totals(included),
    kept,
    "an included three-line rename_accounts renames nothing",
  );
}

async function verifyChecksRun(): Promise<void> {
  same(
    await placed({
      "main.bean": [
        'plugin "beancount.plugins.check_commodity" "{',
        "  'Assets:Broker:.*': 'VT.*',",
        '}"',
        "2026-01-01 open Assets:Broker:Main",
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Equity:Opening",
        '2026-02-01 * "Buy"',
        "  Assets:Broker:Main  2 VTI {100 USD}",
        "  Assets:Broker:Main  -200 USD",
        '2026-02-02 * "Cash"',
        "  Assets:Cash  10 EUR",
        "  Equity:Opening",
      ].join("\n"),
    }),
    [
      [null, "Missing Commodity directive for 'USD' in 'Assets:Broker:Main'"],
      [null, "Missing Commodity directive for 'EUR' in 'Assets:Cash'"],
    ],
    "a three-line check_commodity",
  );
  same(
    await placed({
      "main.bean": [
        'plugin "beancount.plugins.commodity_attr" "{',
        "  'sector': ['Technology', 'Financials', 'Energy'],",
        "  'name': None,",
        '}"',
        "2026-01-01 commodity BBB",
        '  sector: "Utilities"',
        '  name: "Bbb Corp"',
      ].join("\n"),
    }),
    [
      [
        5,
        "Invalid value 'Utilities' for attribute sector, Commodity directive BBB; valid options: Technology, Financials, Energy",
      ],
    ],
    "commodity_attr's docstring config",
  );
}

export async function verifyMultiLinePlugins(): Promise<void> {
  await verifyRefusedAndIgnored();
  await verifyChecksRun();
  console.log(
    "✓ a plugin whose config runs over several lines is refused, ignored when included, and checked, as bean-check reads it (w31-routine/237)",
  );
}
