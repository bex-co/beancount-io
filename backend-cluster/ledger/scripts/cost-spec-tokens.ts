/**
 * A token stock's grammar refuses inside a cost, before its currency, on the
 * live engine through the real services (w31-routine/291). `2 QAR {10.00 | USD}`,
 * `{10.0)0 USD}`, `{~10.00 USD}` and `{10.00 USD, #lot}` are each Beancount
 * 3.2.3's `syntax error, unexpected PIPE, expecting RCURL or COMMA`
 * (`RPAREN`; `TILDE` or `TAG`, `expecting HASH or CAPITAL or CURRENCY`), and
 * `bean-check`, `bea check` and Fava drop the transaction, so the balance
 * after it fails. rustledger 0.24.0 skipped the token and booked the lot at
 * 10.00 USD, so a write previewed "No new bean-check errors" on MCP, REST and
 * GraphQL. The scan now reads the cost as stock's `cost_spec` does
 * (`costRefusal`, `posting-syntax-errors.ts`) and the transaction is handed
 * to the engine blank (`directivesStockDrops`).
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

/** The note's QA ledger, cut to what its repro reads: `Assets:Cash` is 49.75 USD. */
const FUNDED = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
].join("\n");

/** The note's live repro from line 8: a buy at `cost`, its posting on line 10, then the balance it leaves. */
const repro = (cost: string) =>
  [
    FUNDED,
    "2026-08-30 open Assets:Qa:Broker QAR",
    '2026-08-31 * "qa-20261203-r10 BROKER" "Buy"',
    `  Assets:Qa:Broker  2 QAR ${cost}`,
    "  Assets:Cash  -20.00 USD",
    "2026-09-01 balance Assets:Cash 29.75 USD",
    "",
  ].join("\n");

/** The note's four live previews: each cost, the token stock refuses, its column and what stock expected. */
const LIVE: ReadonlyArray<readonly [string, string, number, string]> = [
  ["{10.00 | USD}", "PIPE", 34, "RCURL or COMMA"],
  ["{10.0)0 USD}", "RPAREN", 32, "RCURL or COMMA"],
  ["{~10.00 USD}", "TILDE", 28, "HASH or CAPITAL or CURRENCY"],
  ["{10.00 USD, #lot}", "TAG", 39, "HASH or CAPITAL or CURRENCY"],
];

const BALANCE_FAILED =
  "Balance failed for Assets:Cash: expected 29.75 USD, got 49.75 USD";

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

export async function verifyCostSpecTokens(): Promise<void> {
  // Since 0.25 the raw engine refuses each cost itself and drops the buy, in
  // its own words: `costRefusal` still gives stock's (w6/m14). Once the
  // engine reads such a cost again, or says what stock says, revisit it.
  const mod = await loadRustledger();
  for (const [cost] of LIVE) {
    const raw = mod.Ledger.fromFiles({ "main.bean": repro(cost) }, "main.bean");
    const rawRead = [
      raw.getErrors().map((error) => error.message),
      raw
        .getDirectives()
        .filter((directive) => directive.type === "transaction").length,
    ];
    raw.free();
    deepStrictEqual(
      rawRead,
      [["parse errors in main.bean", BALANCE_FAILED], 1],
      `the raw engine no longer refuses \`${cost}\` as 0.25 did; check costRefusal still gives stock's words (w6/m14)`,
    );
  }

  for (const [cost, unexpected, column, expecting] of LIVE) {
    const snapshot = await parseLedgerFiles(
      { "main.bean": repro(cost) },
      "main.bean",
      { today: "2099-01-01" },
    );
    deepStrictEqual(
      [
        snapshot.errors
          .map((error) => [
            error.line,
            error.column,
            error.message.split(": ")[0],
          ])
          .sort((a, b) => Number(a[0]) - Number(b[0])),
        snapshot.directives.filter(
          (directive) => directive.type === "transaction",
        ).length,
      ],
      [
        [
          [
            10,
            column,
            `syntax error, unexpected ${unexpected}, expecting ${expecting}`,
          ],
          [12, 1, BALANCE_FAILED.split(": ")[0]],
        ],
        1,
      ],
      `\`${cost}\`: stock's syntax error at the token, and the buy is dropped, so the balance fails (w31-routine/291)`,
    );
  }
  deepStrictEqual(
    await load(repro("{10.00 USD}")),
    { errors: [], transactions: ["fund", "Buy"] },
    "the control books the buy, and the balance passes (w31-routine/291)",
  );

  // The note's table, on its own ledger: each refused cost is stock's one
  // syntax error, the buy is dropped, and the balance after it fails. A
  // token after the cost's currency the engine refuses itself, in its words.
  const table = (cost: string) =>
    [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Assets:Broker VTI",
      "",
      '2026-02-10 * "Broker" "Buy"',
      `  Assets:Broker   2 VTI ${cost}`,
      "  Assets:Cash   -400.00 USD",
      "",
      "2026-02-11 balance Assets:Cash -400.00 USD",
      "",
    ].join("\n");
  const COST = "RCURL or COMMA";
  const COMPONENT = "HASH or CAPITAL or CURRENCY";
  const ROWS: ReadonlyArray<readonly [string, string]> = [
    ["{200.00 | USD}", `PIPE, expecting ${COST}`],
    ["{200.00 : USD}", `COLON, expecting ${COST}`],
    ["{200.00 ~ USD}", `TILDE, expecting ${COST}`],
    ["{200.00 @ USD}", `AT, expecting ${COST}`],
    ["{200.00 ! USD}", `FLAG, expecting ${COST}`],
    ["{200.00 #x USD}", `TAG, expecting ${COST}`],
    ["{200.0)0 USD}", `RPAREN, expecting ${COST}`],
    ["{200.00) USD}", `RPAREN, expecting ${COST}`],
    ["{200.0(0 USD}", `LPAREN, expecting ${COST}`],
    [
      "{200.00 * USD}",
      "CURRENCY, expecting PLUS or MINUS or LPAREN or NUMBER",
    ],
    ["{~200.00 USD}", `TILDE, expecting ${COMPONENT}`],
    ["{200.00 USD, #x}", `TAG, expecting ${COMPONENT}`],
    ["{{400.0)0 USD}}", "RPAREN, expecting RCURLCURL or COMMA"],
    ["{2^00.00 USD}", `LINK, expecting ${COST}`],
    ["{#200.00 USD}", `TAG, expecting ${COMPONENT}`],
  ];
  const balanceFailed =
    "Balance failed for Assets:Cash: expected -400.00 USD, got 0 USD";
  for (const [cost, unexpected] of ROWS) {
    deepStrictEqual(
      await load(table(cost)),
      {
        errors: [
          [5, `syntax error, unexpected ${unexpected}`],
          [8, balanceFailed.split(": ")[0]],
        ],
        transactions: [],
      },
      `${cost}: stock's one syntax error, the buy is dropped and the balance fails (w31-routine/291)`,
    );
  }
  // A token after the cost's currency, which the engine refuses itself:
  // stock's words stand in for its own (w6/m14).
  for (const [cost, unexpected] of [
    ["{200.00 USD |}", "PIPE"],
    ['{200.00 USD "lot"}', "STRING"],
  ]) {
    deepStrictEqual(
      await load(table(cost!)),
      {
        errors: [
          [5, `syntax error, unexpected ${unexpected}, expecting ${COST}`],
          [8, balanceFailed.split(": ")[0]],
        ],
        transactions: [],
      },
      `${cost}: stock's refusal stands in for the engine's (w31-routine/291, w6/m14)`,
    );
  }

  // Every write preview and gate (updateLedgerFiles' dry run on MCP and
  // REST, GraphQL's updateLedgerFile, appendLedgerText) diffs this error
  // list: each live repro previews stock's two errors, and is refused
  // without allowInvalid.
  const { factory } = committingRepo({ "main.bean": FUNDED });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = {
    ledgerId: "synthetic/cost-spec-tokens",
    userId: undefined,
  };
  for (const [cost, unexpected, , expecting] of LIVE) {
    const projected = await projectNewLedgerErrors(
      await service.checkProjectedErrors({
        ...params,
        overlays: [
          {
            path: "main.bean",
            content: Buffer.from(repro(cost)).toString("base64"),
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
          [10, `syntax error, unexpected ${unexpected}, expecting ${expecting}`],
          [12, BALANCE_FAILED.split(": ")[0]],
        ],
      ],
      `\`${cost}\`: the dry run previews stock's two errors (w31-routine/291)`,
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
      `\`${cost}\`: the write is refused without allowInvalid (got ${refusal})`,
    );
  }
  console.log(
    "✓ a token stock refuses inside a cost is its syntax error, drops the transaction and fails a write's preview (w31-routine/291)",
  );
}
