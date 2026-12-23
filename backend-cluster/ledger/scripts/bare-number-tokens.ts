/**
 * A token after a posting's number that has no currency, on the live engine
 * through the real services (w31-routine/297). `Assets:Cash  -3.00 #food` is
 * Beancount 3.2.3's `syntax error, unexpected TAG, expecting end of file or
 * EOL or ATAT or AT` at the tag, as after a currency (w31-routine/157), and
 * `bean-check`, `bea check` and Fava drop the transaction, so the balance
 * after it fails. rustledger 0.24.0 skips the token and books the leg with its
 * currency inferred, and the scan stopped at a number with no currency, so
 * the leg booked and a write previewed "No new bean-check errors" on MCP,
 * REST and GraphQL. A price's number with no currency (`@ 1 #food`) went the
 * same way.
 *
 * The errors below are stock `bean-check` 3.2.3's on the same text, at its
 * lines; the service adds what to write after the colon.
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

const OPENS = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Assets:Bank USD",
  "2026-01-01 open Expenses:Food USD",
  "",
  '2026-01-02 * "Opening"',
  "  Assets:Cash   49.75 USD",
  "  Expenses:Food",
  "",
];

/** The note's repro: `leg` on line 12, then the balance on line 14. */
const repro = (leg: string) =>
  [
    ...OPENS,
    '2026-08-30 * "QA-20261203" "probe"',
    "  Expenses:Food   3.00 USD",
    `  Assets:Cash  ${leg}`,
    "",
    "2026-08-31 balance Assets:Cash  46.75 USD",
    "",
  ].join("\n");

const AFTER_UNITS = "end of file or EOL or ATAT or AT";
const AFTER_PRICE = "end of file or EOL";
const BALANCE_FAILED = "Balance failed for Assets:Cash";

/** Each leg, the token stock names and the tokens it expected there. */
const ROWS: ReadonlyArray<readonly [string, string, string]> = [
  ["-3.00 #food", "TAG", AFTER_UNITS],
  ["-3.00 ^r-1", "LINK", AFTER_UNITS],
  ['-3.00 "memo"', "STRING", AFTER_UNITS],
  ["-3.00 Assets:Bank", "ACCOUNT", AFTER_UNITS],
  ["-3.00 2026-08-30", "DATE", AFTER_UNITS],
  ["-3.00 ,", "COMMA", AFTER_UNITS],
  ["-3.00 :", "COLON", AFTER_UNITS],
  ["-3.00 |", "PIPE", AFTER_UNITS],
  ["-3.00 ~", "TILDE", AFTER_UNITS],
  ["-3.00 !", "FLAG", AFTER_UNITS],
  ["-3.00 )", "RPAREN", AFTER_UNITS],
  ["-3.00 }", "RCURL", AFTER_UNITS],
  ["-3.00,", "COMMA", AFTER_UNITS],
  ["-3.00 USD @ 1 #food", "TAG", AFTER_PRICE],
];

/** Each error's line and message up to its hint, and the transactions' narrations, that a load of `source` reads. */
async function load(source: string) {
  const snapshot = await parseLedgerFiles({ "main.bean": source }, "main.bean", {
    today: "2099-01-01",
  });
  return {
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => [
        error.line,
        error.message.startsWith("parse error")
          ? "parse error"
          : error.message.split(": ")[0],
      ])
      .sort((a, b) => Number(a[0]) - Number(b[0])),
    transactions: snapshot.directives.flatMap((directive) =>
      directive.type === "transaction" ? [directive.narration] : [],
    ),
  };
}

export async function verifyBareNumberTokens(): Promise<void> {
  // Since 0.25 the raw engine refuses each line itself and drops the
  // transaction, in its own words: the scan's rule still gives stock's
  // (w6/m14). Once the engine says what stock says, drop the rule.
  const mod = await loadRustledger();
  for (const [leg] of ROWS) {
    const raw = mod.Ledger.fromFiles({ "main.bean": repro(leg) }, "main.bean");
    const rawRead = [
      raw
        .getErrors()
        .some((error) => error.message.startsWith("parse error")),
      raw
        .getDirectives()
        .filter((directive) => directive.type === "transaction").length,
    ];
    raw.free();
    deepStrictEqual(
      rawRead,
      [true, 1],
      `the raw engine no longer refuses \`${leg}\` in its own words; check it says what stock says, then drop the scan's rule for it (w6/m14)`,
    );
  }

  // Each is stock's one syntax error at the token's line, the transaction
  // is dropped, and the balance after it fails, as in stock.
  for (const [leg, unexpected, expecting] of ROWS) {
    deepStrictEqual(
      await load(repro(leg)),
      {
        errors: [
          [12, `syntax error, unexpected ${unexpected}, expecting ${expecting}`],
          [14, BALANCE_FAILED],
        ],
        transactions: ["Opening"],
      },
      `\`${leg}\`: stock's syntax error at its line, and the transaction is dropped (w31-routine/297)`,
    );
  }
  // Where the engine refuses the line itself, stock's words stand in for
  // its own (w6/m14), and the transaction is dropped all the same.
  for (const [leg, unexpected] of [
    ["-3.00 7", "NUMBER"],
    ["-3.00 , USD", "COMMA"],
  ]) {
    deepStrictEqual(
      await load(repro(leg)),
      {
        errors: [
          [12, `syntax error, unexpected ${unexpected}, expecting ${AFTER_UNITS}`],
          [14, BALANCE_FAILED],
        ],
        transactions: ["Opening"],
      },
      `\`${leg}\`: stock's refusal stands in for the engine's (w31-routine/297, w6/m14)`,
    );
  }
  // The note's controls book as before, and the balance passes.
  for (const leg of ["-3.00", "-3.00 ; #food", "-3.00 USD"]) {
    deepStrictEqual(
      await load(repro(leg)),
      { errors: [], transactions: ["Opening", "probe"] },
      `\`${leg}\` books as before (w31-routine/297)`,
    );
  }

  // Every write preview and gate (updateLedgerFiles' dry run on MCP and
  // REST, GraphQL's updateLedgerFile, appendLedgerText) diffs this error
  // list: the note's repro previews stock's two errors, and is refused
  // without allowInvalid.
  const { factory } = committingRepo({ "main.bean": OPENS.join("\n") });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = {
    ledgerId: "synthetic/bare-number-tokens",
    userId: undefined,
  };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(repro("-3.00 #food")).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors
        .map((error) => [error.source?.lineno, error.message.split(": ")[0]])
        .sort((a, b) => Number(a[0]) - Number(b[0])),
    ],
    [
      0,
      [
        [12, `syntax error, unexpected TAG, expecting ${AFTER_UNITS}`],
        [14, BALANCE_FAILED],
      ],
    ],
    "the dry run previews stock's two errors (w31-routine/297)",
  );
  let refusal = "";
  try {
    refuseProjectedErrors(projected, "update");
  } catch (error) {
    refusal = (error as Error).message;
  }
  deepStrictEqual(
    refusal.includes("would introduce 2 new bean-check errors"),
    true,
    `the write is refused without allowInvalid (got ${refusal})`,
  );
  console.log(
    "✓ a token after a posting's number with no currency is stock's syntax error at its line, drops the transaction and fails a write's preview (w31-routine/297)",
  );
}
