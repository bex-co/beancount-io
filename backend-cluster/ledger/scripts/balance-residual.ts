/**
 * A failed balance assertion's residual, on the live engine through the real
 * services (w31-routine/422). The `reconcile-account` prompt tells an agent
 * that a failing assertion shows in `validation.newErrors` with its residual,
 * and to report it, but the engine words the failure `Balance failed for
 * Assets:Cash: expected 50.00 USD, got 49.75 USD`, and one past an explicit
 * tolerance with an unsigned `(difference: 0.077)`. Stock's `bean-check` and
 * `bea check` end it `(0.25 too little)`. The residuals below are bean-check
 * 3.2.3's on the same text, at its lines.
 *
 * The journal's `diff_amount` and the write gate read the engine's words, so
 * neither changes: an edit above an assertion that is already off is still
 * not a new error (w21/618).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { committingRepo } from "./entry-move";

const LEDGER = [
  'option "operating_currency" "USD"',
  "",
  "2026-01-01 open Assets:Wallet",
  "2026-01-01 open Assets:Wallet:Sub",
  "2026-01-01 open Assets:Other",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Over",
  "2026-01-01 open Liabilities:Card",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Wallet:Sub  50.00 USD",
  "  Equity:Opening",
  "",
  '2026-01-02 * "chf"',
  "  Assets:Wallet:Sub  7 CHF",
  "  Equity:Opening",
  "",
  '2026-01-02 * "eur"',
  "  Assets:Wallet  100.123 EUR",
  "  Equity:Opening",
  "",
  '2026-01-02 * "cash"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
  '2026-01-02 * "over"',
  "  Assets:Over  100.00 USD",
  "  Equity:Opening",
  "",
  '2026-01-02 * "card"',
  "  Liabilities:Card  -30.10 USD",
  "  Equity:Opening",
  "",
  "2026-01-03 pad Assets:Bank Equity:Opening",
  "2026-01-04 balance Assets:Bank 140.005 USD",
  "2026-01-05 balance Assets:Bank 141.00 USD",
  "",
  "2026-01-05 balance Assets:Wallet:Sub 50.011 USD",
  "2026-01-05 balance Assets:Wallet 49.00 USD",
  "2026-01-05 balance Assets:Wallet:Sub 8 CHF",
  "2026-01-05 balance Assets:Other 1 JPY",
  "2026-01-05 balance Assets:Wallet 100.2 ~ 0.05 EUR",
  "2026-01-05 balance Assets:Cash 50.00 USD",
  "2026-01-05 balance Assets:Over 99.995 ~ 0.001 USD",
  "2026-01-05 balance Liabilities:Card -30 USD",
  "",
].join("\n");

/** Each failure's line, the hosted words, and bean-check 3.2.3's residual. */
const FAILURES: [number, string, string][] = [
  [38, "Balance failed for Assets:Bank: expected 141.00 USD, got 140.005 USD", "0.995 too little"],
  [40, "Balance failed for Assets:Wallet:Sub: expected 50.011 USD, got 50.00 USD", "0.011 too little"],
  [41, "Balance failed for Assets:Wallet: expected 49.00 USD, got 50.00 USD", "1.00 too much"],
  [42, "Balance failed for Assets:Wallet:Sub: expected 8 CHF, got 7 CHF", "1 too little"],
  [43, "Balance failed for Assets:Other: expected 1 JPY, got 0 JPY", "1 too little"],
  [44, "Balance exceeds explicit tolerance for Assets:Wallet: expected 100.2 EUR ~ 0.05, got 100.123 EUR", "0.077 too little"],
  [45, "Balance failed for Assets:Cash: expected 50.00 USD, got 49.75 USD", "0.25 too little"],
  [46, "Balance exceeds explicit tolerance for Assets:Over: expected 99.995 USD ~ 0.001, got 100.00 USD", "0.005 too much"],
  [47, "Balance failed for Liabilities:Card: expected -30 USD, got -30.10 USD", "0.10 too little"],
];

/** The issue's repro: the account holds 49.75 USD, the statement says 50.00. */
const HELD = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Equity:Opening USD",
  "",
  '2026-08-30 * "Groceries"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
].join("\n");
const ASSERTION = "2026-09-01 balance Assets:Cash 50.00 USD\n";
const SHORT =
  "Balance failed for Assets:Cash: expected 50.00 USD, got 49.75 USD (0.25 too little)";

function service(name: string, files: Record<string, string>) {
  const { factory } = committingRepo(files);
  return {
    data: new LedgerDataService(factory as never, {} as never),
    journal: new LedgerJournalService(factory as never, {} as never),
    params: { ledgerId: `synthetic/${name}`, userId: undefined },
  };
}

async function preview(before: string, after: string, name: string) {
  const { data, params } = service(name, { "main.bean": before });
  const projected = await data.checkProjectedErrors({
    ...params,
    overlays: [
      { path: "main.bean", content: Buffer.from(after).toString("base64") },
    ],
  });
  return projectNewLedgerErrors(projected, () => data.getErrors(params));
}

export async function verifyBalanceResiduals(): Promise<void> {
  const { data, journal, params } = service("residuals", {
    "main.bean": LEDGER,
  });
  deepStrictEqual(
    (await data.getErrors(params)).map((error) => [
      error.source?.lineno,
      error.message,
    ]),
    FAILURES.map(([line, words, residual]) => [line, `${words} (${residual})`]),
    "each failed balance ends with bean-check's residual (w31-routine/422)",
  );
  // The journal's difference is got − expected, as it was.
  const rows = (await journal.getJournal(params)).data.filter(
    (row) => row.directive_type === "Balance",
  ) as unknown as {
    account: string;
    amount: { number: string; currency: string };
    diff_amount: { number: string } | null;
  }[];
  deepStrictEqual(
    rows
      .filter((row) => row.diff_amount !== null)
      .map((row) => [
        row.account,
        row.amount.currency,
        row.diff_amount!.number,
      ])
      .sort(),
    [
      ["Assets:Bank", "USD", "-0.995"],
      ["Assets:Cash", "USD", "-0.25"],
      ["Assets:Other", "JPY", "-1"],
      ["Assets:Over", "USD", "0.005"],
      ["Assets:Wallet", "EUR", "-0.077"],
      ["Assets:Wallet", "USD", "1.00"],
      ["Assets:Wallet:Sub", "CHF", "-1"],
      ["Assets:Wallet:Sub", "USD", "-0.011"],
      ["Liabilities:Card", "USD", "-0.10"],
    ],
    "the journal's diff_amount is unchanged",
  );

  // The repro: the preview, and the refusal of the commit, name the residual.
  const projected = await preview(HELD, `${HELD}${ASSERTION}`, "short");
  deepStrictEqual(
    projected.newErrors.map((error) => error.message),
    [SHORT],
    "the statement's assertion previews its residual",
  );
  let refusal = "";
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = (error as Error).message;
  }
  deepStrictEqual(
    refusal.endsWith(`: ${SHORT} (main.bean:7)`),
    true,
    `the commit is refused with the residual (got ${refusal})`,
  );

  // An entry above an assertion already off, which changes its residual, is
  // no new error (w21/618).
  const off = `${HELD}${ASSERTION}`;
  const partial = await preview(off, off.replace("49.75", "49.95"), "partial");
  deepStrictEqual(
    [partial.errorsBefore, partial.errorsAfter, partial.newErrors],
    [1, 1, []],
    "a partial fix above a failing assertion is not a new error (w21/618)",
  );
  console.log(
    "✓ a failed balance assertion states bean-check's residual, the journal's difference and the write gate unchanged (w31-routine/422)",
  );
}
