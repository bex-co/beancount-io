/**
 * A `NULL` among a `custom` directive's values, on the live engine through
 * the real services (w31-routine/288). Stock's grammar takes a custom value as a
 * string, a date, a bool, an account or an amount; `NULL` is its lexer's
 * `NONE`, which only a metadata value may be. So `bean-check`, `bea check`
 * and Fava refuse `custom "budget" Expenses:Food "monthly" NULL` with
 * `syntax error, unexpected NONE` and drop the directive. rustledger 0.24.0
 * reads the `NULL` as no value at all and raises nothing, and the syntax scan
 * left it to the engine, so a write previewed clean and committed.
 *
 * The errors below are stock `bean-check` 3.2.3's on the same text, at its
 * lines.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";

const OPENS = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "",
].join("\n");

/** The note's repro from line 4, then two custom directives stock keeps. */
const LEDGER = [
  OPENS,
  '2026-02-01 custom "x" NULL',
  '2026-02-01 custom "x" "a" NULL "b"',
  '2026-02-01 custom "x" 2026-03-01 NULL',
  '2026-02-01 custom "x" 5 USD NULL',
  '2026-02-01 custom "budget" Expenses:Food "monthly" NULL',
  '2026-02-02 custom "kept" "ok"',
  "  key: NULL",
  '2026-02-02 custom "budget" Expenses:Food "monthly" 40 + 10 USD',
  "",
].join("\n");

const NONE =
  "syntax error, unexpected NONE: a custom directive's values are strings, dates, bools, accounts and amounts";

const customs = (directives: readonly DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type === "custom"
      ? [
          [
            directive.custom_type,
            (directive.values ?? []).map((value) => value.value),
            directive.meta ?? {},
          ],
        ]
      : [],
  );

export async function verifyCustomNullValues(): Promise<void> {
  // Since 0.25 the raw engine refuses a NULL custom value itself and drops
  // the directive, as stock does, but in its own words; the scan's error
  // stands in for its (w6/m14). Once it says stock's, put "NONE" back in the
  // CUSTOM reading's `refused` list so the error is not reported twice.
  const mod = await loadRustledger();
  const rawFiles = {
    "main.bean": `${OPENS}\n2026-02-01 custom "x" "a" NULL "b"\n`,
  };
  const raw = mod.Ledger.fromFiles(rawFiles, "main.bean");
  const rawRead = [
    raw.getErrors().map((error) => error.message),
    customs(raw.getDirectives()),
    mod
      .parseMultiFile(rawFiles, "main.bean")
      .errors.every((error) => error.message.startsWith("parse error")),
  ];
  raw.free();
  deepStrictEqual(
    rawRead,
    [["parse errors in main.bean"], [], true],
    "the raw engine says stock's words for a NULL custom value now, or reads it as none again; check the scan's error is not doubled, then drop the w31-routine/288 report (w6/m14)",
  );

  const snapshot = await parseLedgerFiles({ "main.bean": LEDGER }, "main.bean");
  deepStrictEqual(
    [
      snapshot.errors.map((error) => [error.line, error.message]),
      customs(snapshot.directives),
    ],
    [
      [4, 5, 6, 7, 8].map((line) => [line, NONE]),
      [
        ["kept", ["ok"], { key: null }],
        [
          "budget",
          ["Expenses:Food", "monthly", { number: "50", currency: "USD" }],
          {},
        ],
      ],
    ],
    "each NULL custom value is stock's syntax error and its directive is dropped; a NULL metadata value and an expression value read as before (w31-routine/288)",
  );

  // Every write preview and gate (appendLedgerText, updateLedgerFiles, REST
  // and GraphQL) diffs this error list: the note's budget now previews
  // stock's error, and is refused without allowInvalid.
  const { factory } = committingRepo({ "main.bean": OPENS });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/custom-null-values", userId: undefined };
  const appended = `${OPENS}\n2026-08-30 custom "budget" Expenses:Food "monthly" NULL\n`;
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(appended).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map((error) => [
        error.source?.lineno,
        error.message,
      ]),
    ],
    [0, [[4, NONE]]],
    "the note's budget previews stock's syntax error (w31-routine/288)",
  );
  let refusal = "";
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = (error as Error).message;
  }
  deepStrictEqual(
    refusal.includes("would introduce 1 new bean-check error"),
    true,
    `the append is refused without allowInvalid (got ${refusal})`,
  );
  console.log(
    "✓ a NULL among a custom directive's values is stock's syntax error, drops the directive and fails a write's preview (w31-routine/288)",
  );
}
