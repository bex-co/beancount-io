/**
 * A transaction with a line stock's parser refuses, on the live engine through
 * the real services (w31-routine/255). Beancount 3.2.3 drops the directive at its
 * first syntax error, so `bean-check`, `bea check` and Fava leave it out of
 * every balance and name the token (`Invalid token: 'bank'`). rustledger
 * 0.24.0 skipped the line or the token, said `parse error: unexpected input`,
 * and kept the rest: `10.00 usd` booked as `10.00 USD`, `10,00 USD` as
 * `10 USD`, and a `balance` after the entry passed where stock's failed.
 *
 * Each row's errors and cash balance below are stock `bean-check` and
 * `bean-query`'s on the same text, at stock's lines; the service keeps the
 * engine's words for the failed balance (stock: `Balance failed for
 * 'Assets:Cash': expected 90.00 USD != accumulated 100.00 USD (10.00 too
 * much)`), and its explanation after a syntax error's expected tokens.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { surfaces, units } from "./bare-total-cost-sale";
import { committingRepo } from "./entry-move";

/** The probe line goes in as metadata under the header, as a posting, or as a posting's metadata. */
type Place = "meta" | "posting" | "postmeta";

/** A transaction holding `line`, then a balance that holds only without it. */
function ledger(place: Place, line: string): string {
  return [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food",
    "2026-01-01 open Equity:Opening",
    "",
    '2026-01-02 * "fund"',
    "  Assets:Cash  100.00 USD",
    "  Equity:Opening",
    "",
    '2026-02-01 * "probe"',
    ...(place === "meta" ? [line] : []),
    place === "posting" ? line : "  Expenses:Food  10.00 USD",
    ...(place === "postmeta" ? [line] : []),
    "  Assets:Cash  -10.00 USD",
    "",
    "2026-02-02 balance Assets:Cash  90.00 USD",
    "",
  ].join("\n");
}

const invalid = (token: string) => `Invalid token: '${token}'`;
const OPENING = (token: string) =>
  `syntax error, unexpected ${token}, expecting end of file or EOL or TAG or LINK: a line in an entry starts with a flag, an account, a key and its colon, or a tag or a link`;
const FAILED = "Balance failed for Assets:Cash: expected 90.00 USD, got 100.00 USD";

/** The note's rows, and stock 3.2.3's errors on line 10 (11 for a posting's metadata). */
const ROWS: Array<[Place, string, string[]]> = [
  ["meta", "  source: bank", [invalid("bank")]],
  ["meta", "  note: two words", [invalid("two"), invalid("words")]],
  ["meta", "  inv: 123abc", [invalid("abc")]],
  ["meta", "  kk: null", [invalid("null")]],
  ["meta", "  kk: None", [invalid("None")]],
  ["meta", '  k: "x"', [invalid("k:")]],
  ["meta", '  Source: "x"', [invalid("Source:")]],
  ["meta", "  hello world", [invalid("hello"), invalid("world")]],
  ["meta", "  - note", [OPENING("MINUS")]],
  ["posting", "  Expenses:Food  10.00 USD extra", [invalid("extra")]],
  ["posting", "  Expenses:Food  10.00 usd", [invalid("usd")]],
  ["posting", "  Expenses:Food  $10.00", [invalid("$10.00")]],
  [
    "posting",
    "  Expenses:Food  10,00 USD",
    ["ValueError: Invalid number format: '10,00'"],
  ],
  ["posting", "  expenses:food  10.00 USD", [invalid("food")]],
  ["meta", '  source: "bank" extra', [invalid("extra")]],
  [
    "meta",
    "  url: https://x.y",
    [
      "syntax error, unexpected KEY, expecting end of file or EOL: nothing may follow a metadata value",
      invalid("x.y"),
    ],
  ],
  ["postmeta", "    ref: abc", [invalid("abc")]],
];

/** The note's QA ledger, cut to what its repro reads: `Assets:Cash` is 49.75 USD at the end. */
const BEFORE = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Coffee",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
].join("\n");
/** The note's append, from line 9, with the balance it asserts. */
const appended = (balance: string) =>
  [
    '2026-11-30 * "qa-20261202-r14" "malformed line probe"',
    "  source: bank",
    "  Expenses:Food:Coffee  5.00 USD",
    "  Assets:Cash",
    "",
    `2026-12-01 balance Assets:Cash  ${balance} USD`,
    "",
  ].join("\n");

export async function verifyParseRefusedDirectives(): Promise<void> {
  // Since 0.25 the raw engine drops the note's transaction itself, as stock
  // does, so the balance fails, but in its own words (w6/m14). Once it says
  // stock's, and drops each row below itself, delete
  // `withoutParseRefusedDirectives` and the blanking in ledgerFromFiles'
  // second load.
  const mod = await loadRustledger();
  const rawFiles = { "main.bean": `${BEFORE}\n${appended("44.75")}` };
  const raw = mod.Ledger.fromFiles(rawFiles, "main.bean");
  const rawErrors = raw.getErrors().map((error) => error.message);
  const rawProbe = raw
    .getDirectives()
    .filter(
      (directive: DirectiveJson) =>
        directive.type === "transaction" &&
        directive.narration === "malformed line probe",
    ).length;
  raw.free();
  const ownWords = mod
    .parseMultiFile(rawFiles, "main.bean")
    .errors.every((error) => error.message.startsWith("parse error"));
  deepStrictEqual(
    [rawErrors, rawProbe, ownWords],
    [
      [
        "parse errors in main.bean",
        "Balance failed for Assets:Cash: expected 44.75 USD, got 49.75 USD",
      ],
      0,
      true,
    ],
    "the raw engine says stock's words for a line it cannot parse now, or books its directive again; check it reads as stock does, then drop the w31-routine/255 workaround (w6/m14)",
  );

  for (const [place, line, expected] of ROWS) {
    const read = await surfaces("parse-refused", ledger(place, line));
    const at = place === "postmeta" ? 11 : 10;
    deepStrictEqual(
      {
        errors: [...read.errors].sort(
          (a, b) =>
            Number(a[0]) - Number(b[0]) ||
            String(a[1]).localeCompare(String(b[1])),
        ),
        balances: read.balances,
      },
      {
        errors: [
          ...expected.map((message) => [at, message]),
          [place === "posting" ? 13 : 14, FAILED],
        ].sort(
          (a, b) =>
            Number(a[0]) - Number(b[0]) ||
            String(a[1]).localeCompare(String(b[1])),
        ),
        balances: [["Assets:Cash", units("100.00", "USD")]],
      },
      `${line.trim()}: stock's error, and the transaction leaves every balance, as stock drops it (w31-routine/255)`,
    );
  }
  const control = await surfaces("parse-refused", ledger("meta", '  source: "bank"'));
  deepStrictEqual(
    [control.errors, control.balances],
    [[], [["Assets:Cash", units("90.00", "USD")]]],
    "a quoted metadata value stays clean and counts (w31-routine/255)",
  );

  const { directives } = await parseLedgerFiles(
    { "main.bean": ledger("posting", "  Expenses:Food  10,00 USD") },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    directives.flatMap((directive) =>
      directive.type === "transaction" ? [directive.narration] : [],
    ),
    ["fund"],
    "the journal holds none of a refused transaction: 10,00 USD books nothing (w31-routine/255)",
  );

  // Every write preview and gate (appendLedgerText, updateLedgerFiles, REST
  // and GraphQL) diffs this error list: the note's append previews stock's
  // invalid token and its failed balance, and is refused; with the balance
  // stock reads, only the invalid token.
  const { factory } = committingRepo({ "main.bean": BEFORE });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/parse-refused", userId: undefined };
  const preview = async (balance: string) =>
    projectNewLedgerErrors(
      await service.checkProjectedErrors({
        ...params,
        overlays: [
          {
            path: "main.bean",
            content: Buffer.from(`${BEFORE}\n${appended(balance)}`).toString(
              "base64",
            ),
          },
        ],
      }),
      () => service.getErrors(params),
    );
  const projected = await preview("44.75");
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map((error) => [
        error.source?.lineno,
        error.message,
      ]),
    ],
    [
      0,
      [
        [10, "Invalid token: 'bank'"],
        [14, "Balance failed for Assets:Cash: expected 44.75 USD, got 49.75 USD (5.00 too much)"],
      ],
    ],
    "the note's append previews stock's invalid token and its failed balance (w31-routine/255)",
  );
  deepStrictEqual(
    (await preview("49.75")).newErrors.map((error) => [
      error.source?.lineno,
      error.message,
    ]),
    [[10, "Invalid token: 'bank'"]],
    "with the balance stock reads, only the invalid token (w31-routine/255)",
  );
  let refusal = "";
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = (error as Error).message;
  }
  deepStrictEqual(
    refusal.includes("would introduce 2 new bean-check errors"),
    true,
    `the append is refused without allowInvalid (got ${refusal})`,
  );
  console.log(
    "✓ a transaction with a line stock's parser refuses reads stock's error and leaves every balance, BQL and the journal (w31-routine/255)",
  );
}
