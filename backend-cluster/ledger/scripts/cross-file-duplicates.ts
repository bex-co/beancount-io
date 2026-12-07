/**
 * A same-day duplicate whose two copies sit in two files, on the live engine
 * through the real services (w31-routine/374). Beancount 3.2.3 flags the copy with the
 * higher line, whatever its file (`entry_sortkey`); the engine flagged the
 * copy it loads later, so a second `open`, `close` or transaction pointed at a
 * different copy than bean-check. And lines written above the earlier copy
 * moved the error into the other file, where the write gate read it as new:
 * ten comment lines were refused with VALIDATION_FAILED.
 *
 * The answers below are stock `bean-check` 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";

/** The note's layout: the probe file included above main.bean's copies. */
const MAIN = [
  "; w31-routine/374 synthetic ledger",
  'option "title" "Cross-file duplicates"',
  "",
  "2020-01-01 open Assets:Cash USD",
  "",
  'option "operating_currency" "USD"',
  'include "dup.bean"',
  "",
  "2026-01-01 commodity QAR8DUP",
  "2026-01-01 open Assets:Qa20261205R8:Dup",
  "",
].join("\n");
const DUP = [
  "; the probe file",
  "",
  "2026-01-01 commodity QAR8DUP",
  "2026-01-01 open Assets:Qa20261205R8:Dup",
  "",
];

/** A second close and a repeated transaction, the first copies included. */
const CLOSES = [
  'option "operating_currency" "USD"',
  'plugin "beancount.plugins.noduplicates"',
  'include "dup.bean"',
  "",
  "2020-01-01 open Assets:Cash USD",
  "2020-01-01 open Expenses:Food USD",
  "2020-01-01 open Assets:Old USD",
  "",
  "2026-01-01 close Assets:Old",
  "",
  '2026-01-02 * "Groceries"',
  "  Assets:Cash -10.00 USD",
  "  Expenses:Food 10.00 USD",
  "",
].join("\n");
const CLOSES_DUP = [
  "; the probe file",
  "2026-01-01 close Assets:Old",
  '2026-01-02 * "Groceries"',
  "  Assets:Cash -10.00 USD",
  "  Expenses:Food 10.00 USD",
  "",
];

const COMMENTS = Array.from({ length: 10 }, (_, at) => `; comment ${at + 1}`);
/** Ten comment lines under the probe file's first line. */
const commented = (lines: string[]) =>
  [lines[0]!, ...COMMENTS, ...lines.slice(1)].join("\n");

const DUPLICATE = /Duplicate|already (?:open|closed)/u;

async function placed(
  main: string,
  dup: string,
): Promise<[string, number | null, string][]> {
  const snapshot = await parseLedgerFiles(
    { "main.bean": main, "dup.bean": dup },
    "main.bean",
    { today: "2099-01-01" },
  );
  return snapshot.errors
    .filter((error) => DUPLICATE.test(error.message))
    .map((error): [string, number | null, string] => [
      error.file ?? "",
      error.line,
      error.message,
    ])
    .sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0));
}

export async function verifyCrossFileDuplicates(): Promise<void> {
  // The raw engine still flags the copy it loads later. Once it flags the one
  // stock does, drop `repeated-opens-closes.ts`.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": MAIN, "dup.bean": DUP.join("\n") },
    "main.bean",
  );
  const rawOpen = raw
    .getErrors()
    .filter((error) => error.message.includes("is already open"))
    .map((error) => `${error.file}:${error.line}`);
  raw.free();
  deepStrictEqual(
    rawOpen,
    ["dup.bean:4"],
    "the raw engine flags stock's copy of a second open now; check repeated-opens-closes.ts against it (w31-routine/374)",
  );

  const OPEN =
    "Account Assets:Qa20261205R8:Dup is already open (opened on 2026-01-01)";
  const COMMODITY = "Duplicate commodity directives for 'QAR8DUP'";
  deepStrictEqual(
    await placed(MAIN, DUP.join("\n")),
    [
      ["main.bean", 9, COMMODITY],
      ["main.bean", 10, OPEN],
    ],
    "a second commodity and open, in two files, sit where bean-check 3.2.3 puts them (w31-routine/374)",
  );
  deepStrictEqual(
    await placed(MAIN, commented(DUP)),
    [
      ["dup.bean", 13, COMMODITY],
      ["dup.bean", 14, OPEN],
    ],
    "ten lines above the earlier copies move both errors to it, as in bean-check 3.2.3 (w31-routine/374)",
  );
  const CLOSED = "Account Assets:Old already closed";
  const REPEATED = 'Duplicate transaction: 2026-01-02 "Groceries"';
  deepStrictEqual(
    await placed(CLOSES, CLOSES_DUP.join("\n")),
    [
      ["main.bean", 9, CLOSED],
      ["main.bean", 11, REPEATED],
    ],
    "a second close and a repeated transaction, in two files, sit where bean-check 3.2.3 puts them (w31-routine/374)",
  );
  deepStrictEqual(
    await placed(CLOSES, commented(CLOSES_DUP)),
    [
      ["dup.bean", 12, CLOSED],
      ["dup.bean", 13, REPEATED],
    ],
    "ten lines above the earlier copies move both errors to them, as in bean-check 3.2.3 (w31-routine/374)",
  );

  // Every write preview and gate diffs these error lists: a write that adds
  // no error, though it moves one into the other file, adds none.
  const opens = Array.from(
    { length: 5 },
    (_, at) => `2025-12-${26 + at} open Assets:Qa20261205R8:New${26 + at}`,
  );
  const writes: [string, Record<string, string>, Record<string, string>][] = [
    [
      "ten comment lines",
      { "main.bean": MAIN, "dup.bean": DUP.join("\n") },
      { "dup.bean": commented(DUP) },
    ],
    [
      "five opens above the earlier copies",
      { "main.bean": MAIN, "dup.bean": DUP.join("\n") },
      { "dup.bean": [...DUP.slice(0, 2), ...opens, "", ...DUP.slice(2)].join("\n") },
    ],
    [
      "ten comment lines over a close and a transaction",
      { "main.bean": CLOSES, "dup.bean": CLOSES_DUP.join("\n") },
      { "dup.bean": commented(CLOSES_DUP) },
    ],
  ];
  for (const [write, files, written] of writes) {
    const { factory } = committingRepo(files);
    const service = new LedgerDataService(factory as never, {} as never);
    const params = {
      ledgerId: "synthetic/cross-file-duplicates",
      userId: undefined,
    };
    const projected = await projectNewLedgerErrors(
      await service.checkProjectedErrors({
        ...params,
        overlays: Object.entries(written).map(([path, text]) => ({
          path,
          content: Buffer.from(text).toString("base64"),
        })),
      }),
      () => service.getErrors(params),
    );
    deepStrictEqual(
      [projected.errorsBefore, projected.errorsAfter, projected.newErrors],
      [2, 2, []],
      `${write} add no error, though the duplicates' errors move to the other file (w31-routine/374)`,
    );
  }
  console.log(
    "✓ a same-day duplicate in two files sits on bean-check's copy, and a write that moves it adds no error (w31-routine/374)",
  );
}
