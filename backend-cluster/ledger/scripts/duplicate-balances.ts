/**
 * Two balances for one account, currency and day with different amounts, on
 * the live engine (w31-routine/193). Beancount's `validate_duplicate_balances`
 * refuses the later one, "Duplicate balance assertion with different
 * amounts", even when each passes on its own tolerance; rustledger 0.24.0
 * has no such rule, so the ledger read clean and a write that made the
 * conflict passed every gate. `duplicate-balances.ts` adds it.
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

const DUPLICATE = "Duplicate balance assertion with different amounts";

const fund = (amount: string) => [
  "2026-11-01 open Assets:Cash USD",
  "2026-11-01 open Equity:Opening USD",
  "",
  '2026-11-02 * "fund"',
  `  Assets:Cash  ${amount} USD`,
  "  Equity:Opening",
  "",
];

const TWO_FIGURES = [
  ...fund("100.04"),
  "2026-11-03 balance Assets:Cash  100.0 USD",
  "2026-11-03 balance Assets:Cash  100.04 USD",
  "",
].join("\n");

/** Each duplicate-balance error as `file:line`. */
async function duplicates(files: Record<string, string>): Promise<string[]> {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  return snapshot.errors
    .filter((error) => error.message === DUPLICATE)
    .map((error) => `${error.file}:${error.line}`);
}

export async function verifyDuplicateBalances(): Promise<void> {
  // The raw engine still has no such rule. Once it raises one, drop
  // duplicate-balances.ts (and keep these rows as the check).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": TWO_FIGURES }, "main.bean");
  const rawErrors = raw
    .getErrors()
    .map((error) => error.message)
    .filter((message) => /duplicate/iu.test(message));
  raw.free();
  deepStrictEqual(
    rawErrors,
    [],
    "the raw engine reports two balance figures for one day now; drop duplicate-balances.ts if it says what stock says (w31-routine/193)",
  );

  const drained = (...lines: string[]) => ({
    "main.bean": [
      'plugin "beancount.plugins.check_drained"',
      ...fund("0.004"),
      ...lines,
      "",
    ].join("\n"),
  });
  const rows: [string, Record<string, string>, string[]][] = [
    ["two figures for one day", { "main.bean": TWO_FIGURES }, ["main.bean:9"]],
    [
      "two figures, each within its own tolerance",
      {
        "main.bean": [
          ...fund("100"),
          "2026-11-03 balance Assets:Cash  100.00 ~ 0.05 USD",
          "2026-11-03 balance Assets:Cash  100.03 ~ 0.05 USD",
          "",
        ].join("\n"),
      },
      ["main.bean:9"],
    ],
    [
      "an included file's line 1 before the entry file's line 9",
      {
        "main.bean": [
          'include "inc.bean"',
          ...fund("100.04"),
          "2026-11-03 balance Assets:Cash  100.04 USD",
          "",
        ].join("\n"),
        "inc.bean": "2026-11-03 balance Assets:Cash  100.0 USD\n",
      },
      ["main.bean:9"],
    ],
    [
      "check_drained's zero balance and one written below the close",
      drained(
        "2026-11-05 close Assets:Cash",
        "2026-11-06 balance Assets:Cash  0.004 USD",
      ),
      ["main.bean:10"],
    ],
    [
      "check_drained's zero balance, on the close's line, below a written one",
      drained(
        "2026-11-06 balance Assets:Cash  0.004 USD",
        "2026-11-05 close Assets:Cash",
      ),
      ["main.bean:10"],
    ],
    [
      "check_drained's zero balance where the close date has a balance (w31-routine/158)",
      drained(
        "2026-11-05 balance Assets:Cash  0.004 USD",
        "2026-11-05 close Assets:Cash",
        "2026-11-06 balance Assets:Cash  0.004 USD",
      ),
      [],
    ],
    [
      "check_closing's zero balance",
      {
        "main.bean": [
          'plugin "beancount.plugins.check_closing"',
          ...fund("5"),
          '2026-11-05 * "repay"',
          "  Assets:Cash  -4.996 USD",
          '    closing: "yes"',
          "  Equity:Opening",
          "",
          "2026-11-06 balance Assets:Cash  0.004 USD",
          "",
        ].join("\n"),
      },
      ["main.bean:14"],
    ],
    [
      "raw plugin processing",
      {
        "main.bean": `option "plugin_processing_mode" "raw"\n${TWO_FIGURES}`,
      },
      ["main.bean:10"],
    ],
    [
      "one figure written twice",
      {
        "main.bean": [
          ...fund("100"),
          "2026-11-03 balance Assets:Cash  100 USD",
          "2026-11-03 balance Assets:Cash  100.00 USD",
          "",
        ].join("\n"),
      },
      [],
    ],
  ];
  for (const [name, files, expected] of rows) {
    deepStrictEqual(
      await duplicates(files),
      expected,
      `${name}: bean-check 3.2.3's duplicate-balance errors (w31-routine/193)`,
    );
  }

  // Every write preview and gate diffs this error list: appending the second
  // figure is a new error, and the write is refused.
  const before = [
    ...fund("100.04"),
    "2026-11-03 balance Assets:Cash  100.0 USD",
    "",
  ].join("\n");
  const { factory } = committingRepo({ "main.bean": before });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/duplicate-balances", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(TWO_FIGURES).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map((error) => [
        error.message,
        error.source?.lineno,
      ]),
    ],
    [0, [[DUPLICATE, 9]]],
    "the second figure previews one new duplicate-balance error on its line (w31-routine/193)",
  );
  let refusal: unknown;
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = error;
  }
  deepStrictEqual(
    refusal instanceof Error && refusal.message.includes(DUPLICATE),
    true,
    `the write is refused without allowInvalid (got ${String(refusal)})`,
  );
  console.log(
    "✓ two balance figures for one account, currency and day are refused as bean-check refuses them, plugins' zero balances included (w31-routine/193)",
  );
}
