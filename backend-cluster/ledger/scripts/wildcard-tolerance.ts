/**
 * A `*` in `inferred_tolerance_default` read as stock reads it, on the live
 * engine through the parse and a write preview (w31-routine/229). Stock takes `*`
 * only for a currency the transaction implies no tolerance for and that has
 * no default of its own; it never widens one it does. rustledger 0.24.0 takes
 * the largest of the implied tolerance, the currency's own default and `*`,
 * so under `*:0.01` a one-cent typo (`25.30 USD` against `-25.31 USD`) and
 * under the `*:0.001` every hosted ledger is created with a dinner split
 * `3 × 33.333 USD` against `-100 USD` read clean, where stock refuses both.
 * Since 0.25 the engine refuses them itself, as stock does, and the service
 * no longer weighs them again (w6/m14).
 *
 * The answers below are stock `bean-check` 3.2.3's on the same text, in the
 * engine's words (`residual …` where stock prints `(… USD)`).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { checkTransactionBalance } from "@/features/ledger/utils/transaction-balance";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { scanInferredToleranceDefaults } from "@/foundation/rustledger/tolerance-options";
import { UnbalancedTransactionError } from "@/shared/errors";
import { committingRepo } from "./entry-move";

const OPENS = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Assets:Euro EUR",
  "2026-01-01 open Assets:Broker QAS",
  "2026-01-01 open Expenses:Food USD",
];
const option = (value: string) =>
  `option "inferred_tolerance_default" "${value}"`;
/** A ledger of `options`, the opens and one transaction of `postings`. */
const ledger = (options: string[], postings: string[]) =>
  [
    ...options.map(option),
    ...OPENS,
    "",
    '2026-08-28 * "qa" "t"',
    ...postings.map((posting) => `  ${posting}`),
    "",
  ].join("\n");

const TYPO = ["Expenses:Food  25.30 USD", "Assets:Cash  -25.31 USD"];
const SPLIT = [
  "Expenses:Food  33.333 USD",
  "Expenses:Food  33.333 USD",
  "Expenses:Food  33.333 USD",
  "Assets:Cash  -100 USD",
];
const off = (residual: string) =>
  `Transaction does not balance: residual ${residual} USD`;

/** Each ledger, and stock's errors on it as `[line, message]`. */
const CASES: Array<[string, string, Array<[number, string]>]> = [
  [
    "a one-cent typo under `*:0.01`",
    ledger(["*:0.01"], TYPO),
    [[7, off("-0.01")]],
  ],
  [
    "a split three ways under `*:0.001`",
    ledger(["*:0.001"], SPLIT),
    [[7, off("-0.001")]],
  ],
  [
    "a whole-number leg against `-42.0008 USD` under `*:0.001`",
    ledger(["*:0.001"], ["Expenses:Food  42 USD", "Assets:Cash  -42.0008 USD"]),
    [[7, off("-0.0008")]],
  ],
  [
    "a price against a whole-number leg, under a smaller USD default",
    ledger(
      ["USD:0.001", "*:0.01"],
      ["Assets:Euro  10 EUR @ 1.0005 USD", "Assets:Cash  -10 USD"],
    ),
    // Stock's `(0.0050 USD)`, as the engine writes it since 0.25 (w6/m14).
    [[8, off("0.0050")]],
  ],
  ["the typo under `USD:0.01`", ledger(["USD:0.01"], TYPO), []],
  ["the split under `USD:0.001`", ledger(["USD:0.001"], SPLIT), []],
  [
    "the split with its card leg elided",
    ledger(["*:0.001"], [...SPLIT.slice(0, 3), "Assets:Cash"]),
    [],
  ],
  [
    "`12 QAS @ 33.3333 USD` against `-400 USD`, USD implied by nothing",
    ledger(
      ["*:0.001"],
      ["Assets:Broker  12 QAS @ 33.3333 USD", "Assets:Cash  -400 USD"],
    ),
    [],
  ],
  [
    "the typo with no default, the engine's own error",
    ledger([], TYPO),
    [[6, off("-0.01")]],
  ],
];

export async function verifyWildcardTolerance(): Promise<void> {
  // Since 0.25 the raw engine refuses the typo itself, as stock does, so
  // the service hands it over unchanged (w6/m14).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": ledger(["*:0.01"], TYPO) },
    "main.bean",
  );
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  deepStrictEqual(
    rawErrors,
    [off("-0.01")],
    `the raw engine refuses the typo under \`*:0.01\` as stock does (w31-routine/229; got ${JSON.stringify(rawErrors)})`,
  );

  for (const [what, text, stock] of CASES) {
    const snapshot = await parseLedgerFiles({ "main.bean": text }, "main.bean", {
      today: "2099-01-01",
    });
    deepStrictEqual(
      snapshot.errors.map((error) => [error.line, error.message]),
      stock,
      `${what} reads stock's errors (w31-routine/229)`,
    );
  }

  // A write appending the split to a hosted ledger: the preview a dry run on
  // MCP, REST or GraphQL answers with, then the gate a commit passes.
  const before = ledger(["*:0.001"], []);
  const after = ledger(["*:0.001"], SPLIT);
  const { factory } = committingRepo({ "main.bean": before });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/wildcard-tolerance", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        { path: "main.bean", content: Buffer.from(after).toString("base64") },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    projected.newErrors.map((error) => [error.source?.lineno, error.message]),
    [[7, off("-0.001")]],
    "a write appending the split previews stock's imbalance (w31-routine/229)",
  );
  let refusal: unknown;
  try {
    refuseProjectedErrors(projected, "update");
  } catch (error) {
    refusal = error;
  }
  deepStrictEqual(
    refusal instanceof UnbalancedTransactionError,
    true,
    `the write is refused UNBALANCED, as addLedgerEntries refuses it (got ${String(refusal)})`,
  );
  const structured = checkTransactionBalance(
    [
      ...[1, 2, 3].map(() => ({
        account: "Expenses:Food",
        units: { number: "33.333", currency: "USD" },
      })),
      { account: "Assets:Cash", units: { number: "-100", currency: "USD" } },
    ],
    scanInferredToleranceDefaults([before]),
  );
  deepStrictEqual(
    !structured.ok && structured.value.kind,
    "unbalanced",
    `the addLedgerEntries precheck refuses the split too (got ${JSON.stringify(structured)})`,
  );
  console.log(
    "✓ a `*` tolerance default never widens a tolerance the transaction implies (w31-routine/229)",
  );
}
