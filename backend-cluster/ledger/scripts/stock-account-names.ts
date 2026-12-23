/**
 * Account names stock Beancount refuses, on the live engine through the real
 * services (w31-routine/251). Stock's grammar requires an account's first part after
 * its root to start with an uppercase letter or a digit, and its root to be
 * one the options name; it reports `Invalid account name` on every line that
 * writes `Expenses:食物` or `支出:Food`, and refuses `option "name_expenses"
 * "支出"` and `option "account_current_earnings" "收益"`. rustledger 0.24.0
 * reads `Expenses:食物` clean, applies `支出` as the expenses root and checks
 * only a leaf's first part, so each read clean. The parse reports what stock
 * reports (`stock-account-names.ts`) and hands the engine the root stock
 * keeps.
 *
 * Stock `bean-check` 3.2.3 reports each error listed below, on these lines.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";

const OPENS = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Equity:Opening",
  "2026-01-01 open Expenses:Food:食物",
  "",
];

/** The note's repro: a caseless first part, opened and posted to. */
const LUNCH = [
  "2026-08-30 open Expenses:食Qa20261202R12 USD",
  "",
  '2026-08-30 * "lunch"',
  "  Expenses:食Qa20261202R12  12.00 USD",
  "  Assets:Cash",
  "",
];

const LEDGER = [
  'option "name_expenses" "支出"',
  'option "account_current_earnings" "收益"',
  'option "account_previous_earnings" "Earnings:本期"',
  ...OPENS,
  "2026-01-01 open 支出:Food",
  "2026-01-01 open Expenses:Misc",
  ...LUNCH,
  '2026-08-31 * "dinner"',
  "  支出:Food  5.00 USD",
  "  Expenses:Food:食物  1.00 USD",
  "  Assets:Cash",
  "",
].join("\n");

const lines = (errors: { line: number | null; message: string }[]) =>
  errors.map((error) => `${error.line} ${error.message}`);

export async function verifyStockAccountNames(): Promise<void> {
  // The raw engine still reads each of these clean. Once it refuses a
  // caseless first part or an invalid root option itself, the parse reports
  // it twice: drop that half of stock-account-names.ts.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": LEDGER }, "main.bean");
  const rawErrors = raw
    .getErrors()
    .map((error) => `${error.line} ${error.message.split(": account must")[0]}`);
  raw.free();
  // Under the root 支出 every `Expenses:` open is the engine's E1005, and
  // `支出:Food` is not. Since 0.25 an `Expenses:` posting is too, and neither
  // leaf option is refused (w6/m14): the scan's errors stand for stock's.
  deepStrictEqual(
    rawErrors,
    [
      '7 Invalid account name "Expenses:Food:食物"',
      '10 Invalid account name "Expenses:Misc"',
      '11 Invalid account name "Expenses:食Qa20261202R12"',
      '14 Invalid account name "Expenses:食Qa20261202R12"',
      '19 Invalid account name "Expenses:Food:食物"',
    ],
    "the raw engine applies the root 支出, reads 支出:Food clean and refuses no leaf option, as 0.25 does (w31-routine/251, w6/m14)",
  );

  const snapshot = await parseLedgerFiles({ "main.bean": LEDGER }, "main.bean");
  deepStrictEqual(
    lines(snapshot.errors).sort(),
    [
      "1 Error for option 'name_expenses': Invalid root account name: '支出'",
      "2 Error for option 'account_current_earnings': Invalid leaf account name: '收益'",
      "3 Error for option 'account_previous_earnings': Invalid leaf account name: 'Earnings:本期'",
      '9 Invalid account name "支出:Food": account must start with one of: Assets, Liabilities, Equity, Income, Expenses. To use a different root name, rename a type via an option, e.g. `option "name_income" "Revenue"`',
      "11 Invalid account name: Expenses:食Qa20261202R12",
      "14 Invalid account name: Expenses:食Qa20261202R12",
      "18 Invalid account name: 支出:Food",
    ].sort(),
    "each line stock refuses is reported, Expenses:Misc reads under the root stock keeps, and Expenses:Food:食物 stays clean (w31-routine/251)",
  );

  // Every write preview and gate diffs this error list: appending the lunch
  // adds stock's errors, so it previews invalid and is refused unless forced.
  const before = OPENS.join("\n");
  const { factory } = committingRepo({ "main.bean": before });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/stock-account-names", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(`${before}\n${LUNCH.join("\n")}`).toString(
            "base64",
          ),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map(
        (error) => `${error.source?.lineno} ${error.message}`,
      ),
    ],
    [
      0,
      [
        `${OPENS.length + 1} Invalid account name: Expenses:食Qa20261202R12`,
        `${OPENS.length + 4} Invalid account name: Expenses:食Qa20261202R12`,
      ],
    ],
    "appending an open and a posting of Expenses:食… previews stock's error on each (w31-routine/251)",
  );
  console.log(
    "✓ an account or option value stock refuses is reported as stock reports it, in checks and write previews (w31-routine/251)",
  );
}
