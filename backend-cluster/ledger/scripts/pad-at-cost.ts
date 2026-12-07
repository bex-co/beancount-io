/**
 * A `pad` into a currency the account holds at cost, on the live engine
 * (w31-routine/194). Beancount's pad plugin still pads, without a cost, and reports
 * "Attempt to pad an entry with cost for balance: <inventory>" on the
 * balance once per lot in that currency; rustledger 0.24.0 pads silently, so
 * the ledger read clean and a write that added the pad passed every gate.
 * `pad-at-cost.ts` adds it.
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

const MESSAGE = "Attempt to pad an entry with cost for balance: ";

const OPENS = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Income:Gains",
  "2026-01-01 open Equity:Opening",
  "2026-01-01 open Assets:Broker",
];
const buy = (date: string, units: string, cost: string) => [
  `${date} * "buy"`,
  `  Assets:Broker  ${units} QAV {${cost}}`,
  "  Assets:Cash",
];

const TWO_LOTS = [
  ...OPENS,
  ...buy("2026-02-01", "5", "10 USD"),
  ...buy("2026-02-02", "5", "20 USD"),
  "2026-02-03 balance Assets:Broker  10 QAV",
  "2026-02-03 pad Assets:Broker Equity:Opening",
  "2026-02-05 balance Assets:Broker  12 QAV",
  "",
].join("\n");

/** Each pad-at-cost error as `file:line inventory`. */
async function padAtCost(files: Record<string, string>): Promise<string[]> {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  return snapshot.errors
    .filter((error) => error.message.startsWith(MESSAGE))
    .map(
      (error) =>
        `${error.file}:${error.line} ${error.message.slice(MESSAGE.length)}`,
    );
}

export async function verifyPadAtCost(): Promise<void> {
  // The raw engine still pads silently. Once it reports the lots, drop
  // pad-at-cost.ts (and keep these rows as the check).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": TWO_LOTS }, "main.bean");
  const rawErrors = raw
    .getErrors()
    .map((error) => error.message)
    .filter((message) => /with cost|at cost/iu.test(message));
  const padded = raw.expandPads().padding_transactions.length;
  raw.free();
  deepStrictEqual(
    [rawErrors, padded],
    [[], 1],
    "the raw engine reports a pad into lots held at cost now; drop pad-at-cost.ts if it says what stock says (w31-routine/194)",
  );

  const lots = "(5 QAV {10 USD, 2026-02-01}, 5 QAV {20 USD, 2026-02-02})";
  const rows: [string, Record<string, string>, string[]][] = [
    [
      "two lots, once per lot",
      { "main.bean": TWO_LOTS },
      [`main.bean:13 ${lots}`, `main.bean:13 ${lots}`],
    ],
    [
      "a balance in a currency held without cost",
      { "main.bean": TWO_LOTS.replace("12 QAV", "12 USD") },
      [],
    ],
    [
      "a child account's lot and the account's earlier padding",
      {
        "main.bean": [
          ...OPENS,
          "2026-01-01 open Assets:Broker:Sub",
          "2026-01-02 pad Assets:Broker Equity:Opening",
          "2026-01-03 balance Assets:Broker  5 QAV",
          '2026-02-01 * "buy"',
          "  Assets:Broker:Sub  5 QAV {10 USD}",
          "  Assets:Cash",
          "2026-02-03 pad Assets:Broker Equity:Opening",
          "2026-02-05 balance Assets:Broker  12 QAV",
          "",
        ].join("\n"),
      },
      ["main.bean:12 (5 QAV, 5 QAV {10 USD, 2026-02-01})"],
    ],
    [
      "a total cost's lot and two spellings of one cost",
      {
        "main.bean": [
          ...OPENS,
          ...buy("2026-02-01", "3", "{100 USD}"),
          ...buy("2026-02-02", "1.00", '10.00 USD, "a"'),
          ...buy("2026-02-02", "2", '10 USD, "a"'),
          "2026-02-03 pad Assets:Broker Equity:Opening",
          "2026-02-05 balance Assets:Broker  12 QAV",
          "",
        ].join("\n"),
      },
      Array<string>(2).fill(
        'main.bean:15 (3.00 QAV {10 USD, 2026-02-02, "a"}, 3 QAV {33.33333333333333333333333333 USD, 2026-02-01})',
      ),
    ],
    [
      "the balance in an included file",
      {
        "main.bean": [
          'include "inc.bean"',
          ...OPENS,
          ...buy("2026-02-01", "5", "10 USD"),
          "2026-02-03 pad Assets:Broker Equity:Opening",
          "",
        ].join("\n"),
        "inc.bean": "\n2026-02-05 balance Assets:Broker  7 QAV\n",
      },
      ["inc.bean:2 (5 QAV {10 USD, 2026-02-01})"],
    ],
    [
      "raw plugin processing, which pads nothing",
      {
        "main.bean": `option "plugin_processing_mode" "raw"\n${TWO_LOTS}`,
      },
      [],
    ],
  ];
  for (const [name, files, expected] of rows) {
    deepStrictEqual(
      await padAtCost(files),
      expected,
      `${name}: bean-check 3.2.3's pad-at-cost errors (w31-routine/194)`,
    );
  }

  // Every write preview and gate diffs this error list: appending the pad is
  // a new error, and the write is refused.
  const bought = [
    "2026-11-01 open Assets:Broker",
    "2026-11-01 open Equity:Opening",
    "",
    '2026-11-02 * "buy"',
    "  Assets:Broker  5 QAPADC {10 USD}",
    "  Equity:Opening  -50 USD",
    "",
  ];
  const withPad = [
    ...bought,
    "2026-11-03 pad Assets:Broker Equity:Opening",
    "2026-11-04 balance Assets:Broker  7 QAPADC",
    "",
  ];
  const project = async (before: string[], after: string[]) => {
    const { factory } = committingRepo({ "main.bean": before.join("\n") });
    const service = new LedgerDataService(factory as never, {} as never);
    const params = { ledgerId: "synthetic/pad-at-cost", userId: undefined };
    return projectNewLedgerErrors(
      await service.checkProjectedErrors({
        ...params,
        overlays: [
          {
            path: "main.bean",
            content: Buffer.from(after.join("\n")).toString("base64"),
          },
        ],
      }),
      () => service.getErrors(params),
    );
  };
  const projected = await project(bought, withPad);
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map((error) => [
        error.message,
        error.source?.lineno,
      ]),
    ],
    [0, [[`${MESSAGE}(5 QAPADC {10 USD, 2026-11-02})`, 9]]],
    "the pad previews one new pad-at-cost error on the balance's line (w31-routine/194)",
  );
  let refusal: unknown;
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = error;
  }
  deepStrictEqual(
    refusal instanceof Error && refusal.message.includes(MESSAGE),
    true,
    `the write is refused without allowInvalid (got ${String(refusal)})`,
  );

  // An entry above the balance changes the inventory the error quotes; the
  // error the ledger already had is not a new one.
  const edited = await project(withPad, [
    ...withPad.slice(0, 6),
    "  Assets:Broker  2.50 USD",
    "  Equity:Opening  -2.50 USD",
    ...withPad.slice(6),
  ]);
  deepStrictEqual(
    [edited.errorsBefore, edited.errorsAfter, edited.newErrors],
    [1, 1, []],
    "an edit above the balance keeps the error the ledger already had (w31-routine/194)",
  );
  console.log(
    "✓ a pad into a currency held at cost is refused as bean-check refuses it, once per lot, on the balance (w31-routine/194)",
  );
}
