/**
 * A posting whose units or price end in an operator, on the live engine
 * through the real services (w31-routine/292). `Assets:Cash  -5.00 +` is Beancount
 * 3.2.3's `syntax error, unexpected EOL, expecting PLUS or MINUS or LPAREN or
 * NUMBER`, on the line after it (stock's lexer is past the line break when it
 * reads the end of the line), and `bean-check`, `bea check` and Fava drop the
 * transaction, so the balance after it fails. rustledger 0.24.0 reads past the
 * operator with no parse error, and the scan called the error the engine's
 * (`silent`) while handing it the transaction blank (`directivesStockDrops`),
 * so the transaction was neither booked nor reported, on MCP, REST and
 * GraphQL. The error is now reported unlessEngineRefuses, at stock's line, and
 * so is an operator stock's grammar finds no operand after (`5 - @ 1 USD`).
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
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Assets:Eur EUR",
  "2026-01-01 open Assets:Broker VTI",
  "2026-01-01 open Expenses:Food USD",
  "",
];

/** The note's repro: `posting` on line 7, the food on line 8, then the balance on line 10. */
const repro = (posting: string, balance = "-5.00 USD") =>
  [
    ...OPENS,
    '2026-03-01 * "Groceries"',
    `  ${posting}`,
    "  Expenses:Food",
    "",
    `2026-03-02 balance Assets:Cash ${balance}`,
    "",
  ].join("\n");

const OPERAND = "PLUS or MINUS or LPAREN or NUMBER";
const BALANCE_FAILED = "Balance failed for Assets:Cash";

/** Each posting, stock's line for its error and the token stock names there. */
const ROWS: ReadonlyArray<readonly [string, number, string]> = [
  ["Assets:Cash  -5.00 +", 8, "EOL"],
  ["Assets:Cash  -5.00 -", 8, "EOL"],
  ["Assets:Cash  -5.00 *", 8, "EOL"],
  ["Assets:Cash  -5.00 /", 8, "EOL"],
  ["Assets:Cash  -5.00 + ; was -5.00 USD", 8, "EOL"],
  ["Assets:Eur  10 EUR @ 1.10 +", 8, "EOL"],
  ["Assets:Eur  10 EUR @@ 11 *", 8, "EOL"],
  ["Assets:Broker  2 VTI {200.00 USD} @ 210 /", 8, "EOL"],
  ["Assets:Cash  5 - @ 1 USD", 7, "AT"],
];

/** Each error's line and message up to its hint, and the transactions' narrations, that a load of `source` reads. */
async function load(source: string) {
  const snapshot = await parseLedgerFiles({ "main.bean": source }, "main.bean", {
    today: "2099-01-01",
  });
  return {
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => [error.line, error.message.split(": ")[0]])
      .sort((a, b) => Number(a[0]) - Number(b[0])),
    transactions: snapshot.directives.flatMap((directive) =>
      directive.type === "transaction" ? [directive.narration] : [],
    ),
  };
}

export async function verifyPostingOperatorEnds(): Promise<void> {
  // Since 0.25 the raw engine refuses each line itself and drops the
  // transaction, in its own words and on the posting's line: the scan's
  // rule still gives stock's, a line lower (w6/m14). Once the engine says
  // what stock says, drop the rule.
  const mod = await loadRustledger();
  for (const [posting] of ROWS) {
    const raw = mod.Ledger.fromFiles(
      { "main.bean": repro(posting) },
      "main.bean",
    );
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
      [true, 0],
      `the raw engine no longer refuses \`${posting}\` in its own words; check it says what stock says, then drop the scan's rule for it (w6/m14)`,
    );
  }

  // Each is stock's one syntax error at stock's line, the transaction is
  // dropped, and the balance after it fails, as in stock.
  for (const [posting, line, unexpected] of ROWS) {
    deepStrictEqual(
      await load(repro(posting)),
      {
        errors: [
          [line, `syntax error, unexpected ${unexpected}, expecting ${OPERAND}`],
          [10, BALANCE_FAILED],
        ],
        transactions: [],
      },
      `\`${posting}\`: stock's syntax error at its line, and the transaction is dropped (w31-routine/292)`,
    );
  }
  // On a file's last line, stock names the end of the file, on that line.
  deepStrictEqual(
    await load(
      [
        ...OPENS,
        '2026-03-01 * "Groceries"',
        "  Expenses:Food",
        "  Assets:Cash  -5.00 +",
      ].join("\n"),
    ),
    {
      errors: [[8, `syntax error, unexpected end of file, expecting ${OPERAND}`]],
      transactions: [],
    },
    "an operator ending the file is stock's error on its own line (w31-routine/292)",
  );
  // An operand left open is stock's error a line lower too, in place of the
  // engine's own on the posting's line (w6/m14).
  const refused = await load(repro("Assets:Cash  - ("));
  deepStrictEqual(
    [refused.errors, refused.transactions],
    [
      [
        [8, `syntax error, unexpected EOL, expecting ${OPERAND}`],
        [10, BALANCE_FAILED],
      ],
      [],
    ],
    "`- (`: stock's refusal stands in for the engine's (w31-routine/292, w6/m14)",
  );
  deepStrictEqual(
    await load(repro("Assets:Cash  -5.00 + 1 USD", "-4.00 USD")),
    { errors: [], transactions: ["Groceries"] },
    "a complete expression books as before, and the balance passes (w31-routine/292)",
  );

  // Every write preview and gate (updateLedgerFiles' dry run on MCP and
  // REST, GraphQL's updateLedgerFile, appendLedgerText) diffs this error
  // list: the note's repro previews stock's two errors, and is refused
  // without allowInvalid.
  const ledger = OPENS.join("\n");
  const { factory } = committingRepo({ "main.bean": ledger });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = {
    ledgerId: "synthetic/posting-operator-ends",
    userId: undefined,
  };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(repro("Assets:Cash  -5.00 +")).toString(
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
      projected.newErrors
        .map((error) => [error.source?.lineno, error.message.split(": ")[0]])
        .sort((a, b) => Number(a[0]) - Number(b[0])),
    ],
    [
      0,
      [
        [8, `syntax error, unexpected EOL, expecting ${OPERAND}`],
        [10, BALANCE_FAILED],
      ],
    ],
    "the dry run previews stock's two errors (w31-routine/292)",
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
    "✓ a posting ending in an operator is stock's syntax error at its line, drops the transaction and fails a write's preview (w31-routine/292)",
  );
}
