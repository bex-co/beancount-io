/**
 * A repeated custom (a budget too), query, pad or document under
 * `noduplicates`, on the live engine through the real services (w31-routine/373).
 * Beancount 3.2.3 refuses each later copy, `Duplicate entry`; rustledger
 * 0.24.0 compares transactions only, so the ledger read clean and a write that
 * repeated a budget line passed every gate. `noduplicates.ts` compares them.
 *
 * The answers below are stock `bean-check` 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";

const HEADER = [
  'option "operating_currency" "USD"',
  'plugin "beancount.plugins.noduplicates"',
  "",
  "2020-01-01 open Assets:Cash USD",
  "2020-01-01 open Expenses:Food USD",
  "2020-01-01 open Equity:Opening",
  "",
];
const BUDGET = '2026-01-01 custom "budget" Expenses:Food "monthly" 100.00 USD';

/** The note's repro: each type written twice, the pad's first copy unused. */
const REPEATED = [
  ...HEADER,
  BUDGET,
  BUDGET,
  "",
  "2026-01-02 query \"food\" \"SELECT account WHERE account ~ 'Food'\"",
  "2026-01-02 query \"food\" \"SELECT account WHERE account ~ 'Food'\"",
  "",
  '2026-01-04 * "seed"',
  "  Assets:Cash 10.00 USD",
  "  Equity:Opening -10.00 USD",
  "",
  "2026-01-05 pad Assets:Cash Equity:Opening",
  "2026-01-05 pad Assets:Cash Equity:Opening",
  "2026-01-06 balance Assets:Cash 20.00 USD",
  "",
  '2026-01-07 document Assets:Cash "main.bean"',
  '2026-01-07 document Assets:Cash "main.bean"',
  "",
].join("\n");

export async function verifyRepeatedEntries(): Promise<void> {
  // The raw engine still compares transactions only. Once it flags these,
  // compare its answers with stock's and drop what noduplicates.ts repeats.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": REPEATED }, "main.bean");
  const rawErrors = raw
    .getErrors()
    .map((error) => error.message)
    .filter((message) => /duplicate/iu.test(message));
  raw.free();
  deepStrictEqual(
    rawErrors,
    [],
    "the raw engine reports a repeated custom, query, pad or document now; check noduplicates.ts against it (w31-routine/373)",
  );

  const snapshot = await parseLedgerFiles(
    { "main.bean": REPEATED },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    snapshot.errors
      .map((error) => [error.line, error.message.replace(/: 2026.*$/u, "")])
      .sort((a, b) => Number(a[0]) - Number(b[0])),
    [
      [9, "Duplicate entry: Custom"],
      [12, "Duplicate entry: Query"],
      [18, "Unused Pad entry"],
      [19, "Duplicate entry: Pad"],
      [23, "Duplicate entry: Document"],
    ],
    "a repeated custom, query, pad and document read as bean-check 3.2.3 reads them (w31-routine/373)",
  );

  // Every write preview and gate diffs this error list: writing the budget
  // line again is a new error, and the write is refused.
  const before = [...HEADER, BUDGET, ""].join("\n");
  const after = [...HEADER, BUDGET, BUDGET, ""].join("\n");
  const { factory } = committingRepo({ "main.bean": before });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/repeated-entries", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        { path: "main.bean", content: Buffer.from(after).toString("base64") },
      ],
    }),
    () => service.getErrors(params),
  );
  const repeated = `Duplicate entry: Custom: ${BUDGET}`;
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map((error) => [
        error.message,
        error.source?.lineno,
      ]),
    ],
    [0, [[repeated, 9]]],
    "a second budget line previews one new duplicate-entry error on its line (w31-routine/373)",
  );
  let refusal: unknown;
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = error;
  }
  deepStrictEqual(
    refusal instanceof Error && refusal.message.includes(repeated),
    true,
    `the write is refused without allowInvalid (got ${String(refusal)})`,
  );
  console.log(
    "✓ a repeated custom, query, pad or document under noduplicates is refused as bean-check refuses it, a budget written twice included (w31-routine/373)",
  );
}
