/**
 * A token in place of a dated directive's field, on the live engine through
 * the real services (w31-routine/290). A doubled keyword (`open open Assets:Wallet
 * USD`, or `openopen`, which stock's lexer reads as two), a date typed twice,
 * a number, a bool or punctuation between a directive's keyword and its
 * first field is stock's `syntax error, unexpected OPEN, expecting ACCOUNT`,
 * and Beancount 3.2.3 drops the directive: `bean-check`, `bea check` and Fava
 * leave the account unopened, the balance unchecked and the price unkept.
 * rustledger 0.24.0 skips the token and reads the directive, so a write
 * previewed "No new bean-check errors" on MCP, REST and GraphQL.
 *
 * The errors below are stock `bean-check` 3.2.3's on the same text, at its
 * lines; the service adds what to write after the colon.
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

/** The note's live repro from line 8: an account opened with its keyword doubled, then topped up. */
const repro = (open: string) =>
  [
    FUNDED,
    `2026-08-30 ${open} Assets:Qa:Wallet USD`,
    '2026-08-31 * "qa-20261203-r10 TOPUP" "Wallet"',
    "  Assets:Qa:Wallet  10.00 USD",
    "  Assets:Cash",
    "2026-09-01 balance Assets:Cash 39.75 USD",
    "",
  ].join("\n");

const UNEXPECTED_OPEN =
  'syntax error, unexpected OPEN, expecting ACCOUNT: after "open" comes its account, then any currencies (2026-01-01 open Assets:Cash USD)';
const NEVER_OPENED = "Account Assets:Qa:Wallet was never opened";

/** Each error's line and message up to its hint, and each directive's type, that a load of `source` reads. */
async function load(source: string) {
  const snapshot = await parseLedgerFiles({ "main.bean": source }, "main.bean", {
    today: "2099-01-01",
  });
  return {
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => [error.line, error.message.split(": ")[0]])
      .sort((a, b) => Number(a[0]) - Number(b[0])),
    types: snapshot.directives.map((directive) => directive.type),
  };
}

export async function verifyDirectiveFieldTokens(): Promise<void> {
  // Since 0.25 the raw engine refuses the doubled keyword itself and opens
  // no account, as stock does, but in its own words (w6/m14). Once it says
  // stock's, drop the w31-routine/290 note from `DIRECTIVE_READINGS`
  // (`stock-syntax-errors.ts`).
  const mod = await loadRustledger();
  for (const open of ["open open", "openopen"]) {
    const files = { "main.bean": repro(open) };
    const raw = mod.Ledger.fromFiles(files, "main.bean");
    const rawRead = [
      raw.getErrors().map((error) => error.message),
      raw
        .getDirectives()
        .flatMap((directive: DirectiveJson) =>
          directive.type === "open" ? [directive.account] : [],
        ),
      mod
        .parseMultiFile(files, "main.bean")
        .errors.every((error) => error.message.startsWith("parse error")),
    ];
    raw.free();
    deepStrictEqual(
      rawRead,
      [
        ["parse errors in main.bean", NEVER_OPENED],
        ["Assets:Cash", "Equity:Opening"],
        true,
      ],
      `the raw engine says stock's words for \`${open}\` now, or reads past it again; check its error matches stock, then drop the w31-routine/290 reading (w6/m14)`,
    );
  }

  for (const open of ["open open", "openopen"]) {
    const snapshot = await parseLedgerFiles(
      { "main.bean": repro(open) },
      "main.bean",
      { today: "2099-01-01" },
    );
    deepStrictEqual(
      [
        snapshot.errors
          .map((error) => [error.line, error.column, error.message])
          .sort((a, b) => Number(a[0]) - Number(b[0])),
        snapshot.directives.flatMap((directive) =>
          directive.type === "open" ? [directive.account] : [],
        ),
      ],
      [
        [
          [8, open === "openopen" ? 16 : 17, UNEXPECTED_OPEN],
          [9, 1, NEVER_OPENED],
        ],
        ["Assets:Cash", "Equity:Opening"],
      ],
      `\`${open}\`: stock's syntax error at the second keyword, and the wallet is never opened (w31-routine/290)`,
    );
  }

  // The note's other rows: each directive is dropped, as stock drops it, so
  // the account stays open, the balance unchecked, the pad unused and no
  // note, document, event, query, custom, price or commodity is kept.
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Equity:Opening",
    "",
  ].join("\n");
  const below = [
    "",
    '2026-04-01 * "after"',
    "  Assets:Cash  2.00 USD",
    "  Equity:Opening",
    "",
  ].join("\n");
  const ROWS: ReadonlyArray<[string, string]> = [
    ["2026-03-01 close close Assets:Cash", "CLOSE, expecting ACCOUNT"],
    ["2026-03-01 close 1 Assets:Cash", "NUMBER, expecting ACCOUNT"],
    ["2026-03-01 balance balance Assets:Cash 5 USD", "BALANCE, expecting ACCOUNT"],
    ["2026-03-01 balance TRUE Assets:Cash 5 USD", "BOOL, expecting ACCOUNT"],
    ['2026-03-01 note note Assets:Cash "x"', "NOTE, expecting ACCOUNT"],
    ['2026-03-01 note #x Assets:Cash "x"', "TAG, expecting ACCOUNT"],
    ['2026-03-01 document 1 Assets:Cash "x.pdf"', "NUMBER, expecting ACCOUNT"],
    ["2026-03-01 pad pad Assets:Cash Equity:Opening", "PAD, expecting ACCOUNT"],
    ["2026-03-01 pad Assets:Cash * Equity:Opening", "ASTERISK, expecting ACCOUNT"],
    ['2026-03-01 event event "a" "b"', "EVENT, expecting STRING"],
    ['2026-03-01 query * "a" "SELECT 1"', "ASTERISK, expecting STRING"],
    ['2026-03-01 custom custom "a" "b"', "CUSTOM, expecting STRING"],
    ["2026-03-01 price price EUR 1 USD", "PRICE, expecting CAPITAL or CURRENCY"],
    ["2026-03-01 price 1 EUR 1 USD", "NUMBER, expecting CAPITAL or CURRENCY"],
    ["2026-03-01 commodity commodity EUR", "COMMODITY, expecting CAPITAL or CURRENCY"],
    ["2026-03-01 commodity TRUE EUR", "BOOL, expecting CAPITAL or CURRENCY"],
  ];
  for (const [line, unexpected] of ROWS) {
    deepStrictEqual(
      await load(`${OPENS}\n${line}\n${below}`),
      {
        errors: [[4, `syntax error, unexpected ${unexpected}`]],
        types: ["open", "open", "transaction"],
      },
      `${line}: stock's one syntax error, and the directive is dropped (w31-routine/290)`,
    );
  }

  // Every write preview and gate (updateLedgerFiles' dry run on MCP and
  // REST, GraphQL's updateLedgerFile, appendLedgerText) diffs this error
  // list: the note's live repro previews stock's two errors, and is refused
  // without allowInvalid.
  const { factory } = committingRepo({ "main.bean": FUNDED });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = {
    ledgerId: "synthetic/directive-field-tokens",
    userId: undefined,
  };
  for (const open of ["open open", "openopen"]) {
    const projected = await projectNewLedgerErrors(
      await service.checkProjectedErrors({
        ...params,
        overlays: [
          {
            path: "main.bean",
            content: Buffer.from(repro(open)).toString("base64"),
          },
        ],
      }),
      () => service.getErrors(params),
    );
    deepStrictEqual(
      [
        projected.errorsBefore,
        projected.newErrors
          .map((error) => [error.source?.lineno, error.message])
          .sort((a, b) => Number(a[0]) - Number(b[0])),
      ],
      [
        0,
        [
          [8, UNEXPECTED_OPEN],
          [9, NEVER_OPENED],
        ],
      ],
      `\`${open}\`: the dry run previews stock's two errors (w31-routine/290)`,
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
      `\`${open}\`: the write is refused without allowInvalid (got ${refusal})`,
    );
  }
  console.log(
    "✓ a token in place of a directive's field is stock's syntax error, drops the directive and fails a write's preview (w31-routine/290)",
  );
}
