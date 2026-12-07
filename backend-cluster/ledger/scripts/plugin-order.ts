/**
 * A checking plugin declared before and after `close_tree` or
 * `check_drained`, on the live engine through the real services (w31-routine/205).
 * Stock runs its plugins in the order declared, each over the entries the
 * ones before it left, so the check reads close_tree's closes, the parent
 * close it drops, and check_drained's zero balances only in the run they
 * precede. The engine runs them all first, so both runs read the same stream:
 * `nounused` reported an idle child twice, `leafonly` both parents twice,
 * `onecommodity` placed its later error on the last transaction instead of
 * the close, and `noduplicates` missed a written zero balance repeating
 * check_drained's. Every write preview counted the difference as new
 * errors. The expected errors and lines are `bean-check` 3.2.3's on the same
 * text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";

const around = (check: string, plugin: string) =>
  [check, plugin, check].map((name) => `plugin "beancount.plugins.${name}"`);

/** A deposit and its withdrawal through `account`. */
const roundTrip = (account: string) => [
  '2026-11-02 * "deposit"',
  `  ${account}  5 USD`,
  "  Equity:Opening  -5 USD",
  "",
  '2026-11-03 * "withdraw"',
  `  ${account}  -5 USD`,
  "  Equity:Opening  5 USD",
  "",
];

function fail(message: string): never {
  throw new Error(`plugin order: ${message}`);
}

/** The ledger's errors over `text`, as `[line, message]`. */
export async function reported(text: string) {
  return (await parseLedgerFiles({ "main.bean": text }, "main.bean")).errors
    .filter((error) => error.severity === "error")
    .map((error) => [error.line, error.message] as const);
}

/** The new errors of writing `after` over `before`, as a write gate reads them, sorted. */
export async function preview(before: string, after: string, name: string) {
  const { factory } = committingRepo({ "main.bean": before });
  const data = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: `synthetic/${name}`, userId: undefined };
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
  return newErrors.map((error) => error.message).sort();
}

async function expect(
  what: string,
  lines: string[],
  /** The line the write adds, from `lines`. */
  added: string,
  errors: (readonly [number | null, string])[],
  fresh: string[],
) {
  const text = lines.join("\n");
  const found = await reported(text);
  try {
    deepStrictEqual(found, errors);
  } catch {
    fail(`${what} reports ${JSON.stringify(found)}`);
  }
  const before = lines.filter((line) => line !== added).join("\n");
  const introduced = await preview(before, text, what.replace(/\W+/gu, "-"));
  try {
    deepStrictEqual(introduced, fresh);
  } catch {
    fail(`${what}'s preview adds ${JSON.stringify(introduced)}`);
  }
}

export async function verifyPluginOrder(): Promise<void> {
  const idle = "2026-11-01 open Assets:Broker:Idle";
  await expect(
    "nounused around close_tree",
    [
      ...around("nounused", "close_tree"),
      "",
      "2026-11-01 open Assets:Broker",
      idle,
      "2026-11-01 open Equity:Opening",
      "",
      ...roundTrip("Assets:Broker"),
      "2026-11-30 close Assets:Broker",
    ],
    idle,
    [[6, "Unused account 'Assets:Broker:Idle'"]],
    ["Unused account 'Assets:Broker:Idle'"],
  );
  const parent = "2026-11-30 close Assets:Broker";
  await expect(
    "leafonly around close_tree",
    [
      ...around("leafonly", "close_tree"),
      "",
      "2026-11-01 open Assets:Broker:Sub",
      "2026-11-01 open Assets:Broker:Sub:Lot",
      "2026-11-01 open Equity:Opening",
      "",
      ...roundTrip("Assets:Broker:Sub:Lot"),
      parent,
    ],
    parent,
    [
      [null, "Non-leaf account 'Assets:Broker' has postings on it"],
      [5, "Non-leaf account 'Assets:Broker:Sub' has postings on it"],
    ],
    [
      "Non-leaf account 'Assets:Broker' has postings on it",
      "Non-leaf account 'Assets:Broker:Sub' has postings on it",
    ],
  );
  const zero = "2026-12-01 balance Assets:Cash  0 USD";
  await expect(
    "noduplicates around check_drained",
    [
      ...around("noduplicates", "check_drained"),
      "",
      "2026-11-01 open Assets:Cash",
      "2026-11-01 open Equity:Opening",
      "",
      ...roundTrip("Assets:Cash"),
      "2026-11-30 close Assets:Cash",
      zero,
    ],
    zero,
    [[17, "Duplicate entry: Balance: 2026-12-01 balance Assets:Cash 0 USD"]],
    ["Duplicate entry: Balance: 2026-12-01 balance Assets:Cash 0 USD"],
  );
  // The later run's last entry is check_drained's balance, on the close.
  const closed = "2026-11-30 close Assets:Cash";
  const MIXED = "More than one currency in account";
  const mixed = [
    ...around("onecommodity", "check_drained"),
    "",
    "2026-11-01 open Assets:Cash",
    "2026-11-01 open Equity:Opening",
    "",
    '2026-11-02 * "eur"',
    "  Assets:Cash  1 EUR",
    "  Equity:Opening  -1 EUR",
    "",
    '2026-11-03 * "usd"',
    "  Assets:Cash  1 USD",
    "  Equity:Opening  -1 USD",
    "",
    '2026-11-04 * "back"',
    "  Assets:Cash  -1 EUR",
    "  Assets:Cash  -1 USD",
    "  Equity:Opening  1 EUR",
    "  Equity:Opening  1 USD",
    "",
    closed,
  ];
  const placed = (await reported(mixed.join("\n"))).map(
    ([line, message]) => [line, message.replace(/: \S+$/u, "")] as const,
  );
  try {
    deepStrictEqual(placed, [
      [16, `${MIXED} 'Assets:Cash'`],
      [16, `${MIXED} 'Equity:Opening'`],
      [22, `${MIXED} 'Assets:Cash'`],
      [16, `${MIXED} 'Equity:Opening'`],
    ]);
  } catch {
    fail(`onecommodity around check_drained: ${JSON.stringify(placed)}`);
  }
  const moved = await preview(
    mixed.filter((line) => line !== closed).join("\n"),
    mixed.join("\n"),
    "onecommodity-around-check-drained",
  );
  if (moved.length > 0) {
    fail(`onecommodity's preview of the close adds ${JSON.stringify(moved)}`);
  }
  console.log(
    "✓ nounused, leafonly, onecommodity and noduplicates declared around close_tree or check_drained read each run's stream, and a preview adds only stock's errors (w31-routine/205)",
  );
}
