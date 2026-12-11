/**
 * A failed balance assertion's figure at stock's places, on the live engine
 * through the real services (w31-routine/455).
 *
 * Stock's balance check sums an `Inventory` per account that removes a
 * position netting to zero and opens none for a zero amount, and prints the
 * sum as `Decimal` adds it: `accumulated 0 USD (108.4 too much)`. rustledger
 * 0.24.0 keeps the zero position at its places and leaves a zero amount's out,
 * so the hosted error said `got 0.000 USD (108.400 too much)`, and its hint,
 * the journal's `diff_amount` and BQL's `discrepancy` the same places. The
 * expected lines are bean-check 3.2.3's on the same text, the discrepancies
 * beanquery 0.2.0's, read as Python values.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { committingRepo } from "./entry-move";

/**
 * The note's three shapes, a fourth past an explicit tolerance and a fifth
 * in whole numbers: a pair that nets to zero across an account and its child
 * (Wallet), a `0.00` posting after a top-up (Card), and a pair that nets to
 * zero before one (Top, Purse, Box).
 */
const HELD = [
  "2026-09-01 open Assets:Qa:Wallet USD",
  "2026-09-01 open Assets:Qa:Wallet:Coins USD",
  "2026-09-01 open Assets:Qa:Card USD",
  "2026-09-01 open Assets:Qa:Top USD",
  "2026-09-01 open Assets:Qa:Purse USD",
  "2026-09-01 open Assets:Qa:Box USD",
  "2026-09-01 open Equity:Qa USD",
  "",
  '2026-09-04 * "lunch"',
  "  Assets:Qa:Top -21.750 USD",
  "  Assets:Qa:Purse -21.750 USD",
  "  Assets:Qa:Box -21.750 USD",
  "  Equity:Qa",
  "",
  '2026-09-05 * "coins"',
  "  Assets:Qa:Wallet -28.050 USD",
  "  Assets:Qa:Wallet:Coins 28.050 USD",
  "",
  '2026-09-05 * "refund"',
  "  Assets:Qa:Top 21.750 USD",
  "  Assets:Qa:Purse 21.750 USD",
  "  Assets:Qa:Box 21.750 USD",
  "  Equity:Qa",
  "",
  '2026-09-05 * "top-up"',
  "  Assets:Qa:Card 250.1 USD",
  "  Equity:Qa",
  "",
  '2026-09-06 * "nothing"',
  "  Assets:Qa:Card 0.00 USD",
  "  Equity:Qa",
  "",
  '2026-09-06 * "top-up"',
  "  Assets:Qa:Top 250.1 USD",
  "  Assets:Qa:Purse 250.1 USD",
  "  Assets:Qa:Box 250 USD",
  "  Equity:Qa",
  "",
].join("\n");

const ASSERTIONS = [
  "2026-09-10 balance Assets:Qa:Wallet -108.4 USD",
  "2026-09-10 balance Assets:Qa:Card -11.3 USD",
  "2026-09-10 balance Assets:Qa:Top -11.3 USD",
  "2026-09-10 balance Assets:Qa:Purse -11.3 ~ 0.05 USD",
  "2026-09-10 balance Assets:Qa:Box -11 USD",
  "",
].join("\n");

const LEDGER = `${HELD}${ASSERTIONS}`;

/** Each failure's line and hosted words, and bean-check 3.2.3's figure and residual. */
const FAILURES: [line: number, head: string, stock: string][] = [
  [38, "Balance failed for Assets:Qa:Wallet: expected -108.4 USD", "0 USD (108.4 too much)"],
  [39, "Balance failed for Assets:Qa:Card: expected -11.3 USD", "250.10 USD (261.40 too much)"],
  [40, "Balance failed for Assets:Qa:Top: expected -11.3 USD", "250.1 USD (261.4 too much)"],
  [41, "Balance exceeds explicit tolerance for Assets:Qa:Purse: expected -11.3 USD ~ 0.05", "250.1 USD (261.4 too much)"],
  [42, "Balance failed for Assets:Qa:Box: expected -11 USD", "250 USD (261 too much)"],
];
const MESSAGES = FAILURES.map(([, head, stock]) => `${head}, got ${stock}`);

/** beanquery 0.2.0's `discrepancy` for each assertion, in USD. */
const DISCREPANCIES = [
  ["Assets:Qa:Wallet", "108.4"],
  ["Assets:Qa:Card", "261.40"],
  ["Assets:Qa:Top", "261.4"],
  ["Assets:Qa:Purse", "261.4"],
  ["Assets:Qa:Box", "261"],
];

const params = (name: string) => ({
  ledgerId: `synthetic/balance-figures-${name}`,
  userId: undefined,
});

/** The engine's own words, without the service. */
async function verifyRawEngine(): Promise<void> {
  const mod = await loadRustledger();
  const ledger = mod.Ledger.fromFiles({ "main.bean": LEDGER }, "main.bean");
  try {
    deepStrictEqual(
      ledger
        .getErrors()
        .some((error) => error.message.endsWith(", got 0.000 USD")),
      true,
      "the raw engine still says got 0.000 USD, so stock-balance-figures.ts is load-bearing",
    );
  } finally {
    ledger.free();
  }
}

export async function verifyBalanceFigures(): Promise<void> {
  await verifyRawEngine();
  const { factory } = committingRepo({ "main.bean": LEDGER });
  const data = new LedgerDataService(factory as never, {} as never);
  const errors = await data.getErrors(params("errors"));
  deepStrictEqual(
    errors.map((error) => [error.source?.lineno, error.message]),
    FAILURES.map(([line], index) => [line, MESSAGES[index]]),
    "each failed balance states bean-check's figure and residual",
  );
  deepStrictEqual(
    errors[0]?.hint?.startsWith(
      "Assets:Qa:Wallet has 108.4 USD more than asserted",
    ),
    true,
    `the hint states stock's difference (got ${errors[0]?.hint})`,
  );

  const journal = new LedgerJournalService(factory as never, {} as never);
  const rows = (await journal.getJournal(params("journal"))).data.filter(
    (row) => row.directive_type === "Balance",
  ) as unknown as {
    account: string;
    diff_amount: { number: string; currency: string } | null;
  }[];
  deepStrictEqual(
    rows
      .map((row) => [
        row.account,
        row.diff_amount?.currency === "USD" ? row.diff_amount.number : null,
      ])
      .sort(),
    [...DISCREPANCIES].sort(),
    "the journal's diff_amount is stock's difference",
  );

  const shell = new LedgerShellService(factory as never, {} as never);
  const bql = await shell.queryShell({
    ...params("bql"),
    query: "SELECT account, discrepancy FROM #balances",
  });
  deepStrictEqual(
    bql.table?.rows,
    DISCREPANCIES.map(([account, number]) => [account, { USD: number }]),
    "BQL's discrepancy is beanquery's",
  );

  // A preview that adds the assertions names the same figures.
  const preview = committingRepo({ "main.bean": HELD });
  const previewData = new LedgerDataService(
    preview.factory as never,
    {} as never,
  );
  const projected = await previewData.checkProjectedErrors({
    ...params("preview"),
    overlays: [
      { path: "main.bean", content: Buffer.from(LEDGER).toString("base64") },
    ],
  });
  const previewed = await projectNewLedgerErrors(projected, () =>
    previewData.getErrors(params("preview")),
  );
  deepStrictEqual(
    previewed.newErrors.map((error) => error.message),
    MESSAGES,
    "a write preview states the same figures",
  );
  console.log(
    "✓ a failed balance assertion states bean-check's figure, residual, hint, diff_amount and discrepancy (w31-routine/455)",
  );
}
