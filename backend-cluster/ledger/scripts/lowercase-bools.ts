/**
 * A bool spelled `true`, `True`, `false` or `False`, on the live engine
 * through the real services (w31-routine/248). Beancount 3.2.3's lexer has two bool
 * words, `TRUE` and `FALSE`, so `bean-check`, `bea check` and Fava refuse the
 * others `Invalid token: 'true'` and drop the directive that holds one: a
 * transaction tagged `reviewed: true`, a posting's `ok: False`, a `custom`
 * value, an `open`, a `pushmeta` and a check_closing marker. rustledger 0.24.0
 * read each as a bool and the ledger clean, so the transaction counted in
 * every hosted balance and in no local one.
 *
 * The errors and balances below are stock `bean-check` and `bean-query`'s on
 * the same text, at stock's lines; the service keeps the engine's words for
 * the `popmeta` and the balance (stock: `Attempting to pop absent metadata
 * key`, `Balance failed for 'Assets:Cash': expected … != accumulated …`).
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

const LEDGER = [
  'plugin "beancount.plugins.check_closing"',
  "",
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
  '2026-08-30 * "qa-r10" "Lowercase boolean true"',
  "  qa-r10-reviewed: true",
  "  Assets:Cash  -9.75 USD",
  "  Expenses:Food  9.75 USD",
  "",
  "2026-08-31 balance Assets:Cash  40.00 USD",
  "",
  '2026-09-01 * "qa-r10" "posting"',
  "  Assets:Cash  -1.00 USD",
  "    qa-r10-ok: False",
  "  Expenses:Food  1.00 USD",
  "",
  '2026-09-01 custom "qa-r10" true',
  "",
  "2026-09-01 open Expenses:Tips USD",
  "  qa-r10-tracked: True",
  "",
  "pushmeta qa-r10-pushed: false",
  '2026-09-02 * "qa-r10" "pushed"',
  "  Assets:Cash  -3.00 USD",
  "  Expenses:Food  3.00 USD",
  "popmeta qa-r10-pushed:",
  "",
  '2026-09-03 * "qa-r10" "closing"',
  "  Assets:Cash  -4.00 USD",
  "    closing: true",
  "  Expenses:Food  4.00 USD",
  "",
  '2026-09-03 * "qa-r10" "controls"',
  "  qa-r10-a: TRUE",
  "  qa-r10-b: FALSE",
  '  qa-r10-c: "true"',
  "  Assets:Cash  -5.00 USD",
  "  Expenses:Food  5.00 USD",
  "",
  "2026-09-04 balance Assets:Cash  41.75 USD",
  "",
].join("\n");

/** The note's ledger before the append: it reads clean. */
const BEFORE = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Groceries",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
  "2026-08-29 balance Assets:Cash  49.75 USD",
  "",
].join("\n");
/** The note's append, from line 11. */
const APPENDED = [
  '2026-08-30 * "qa-20261202-r10" "Lowercase boolean true"',
  "  qa-r10-reviewed: true",
  "  Assets:Cash  -9.75 USD",
  "  Expenses:Food:Groceries  9.75 USD",
  "",
  "2026-08-31 balance Assets:Cash  40.00 USD",
  "",
].join("\n");

const invalid = (line: number, token: string) =>
  [line, `Invalid token: '${token}'`] as const;

export async function verifyLowercaseBools(): Promise<void> {
  // Since 0.25 the raw engine refuses every spelling and drops its
  // directive or statement, as stock does, but in its own words (`parse
  // error: invalid token 'true' (booleans are written TRUE or FALSE)`,
  // w6/m14). Once it says stock's, delete lowercase-bools.ts,
  // withoutLowercaseBoolDirectives and the check in stockRefusesStatement.
  const mod = await loadRustledger();
  const rawFiles = {
      "main.bean": [
        "2026-01-01 open Assets:Cash USD",
        "  qa-r10-tracked: True",
        "pushmeta qa-r10-pushed: false",
        '2026-01-02 * "x"',
        "  qa-r10-reviewed: true",
        "  Assets:Cash  -1.00 USD",
        "    qa-r10-ok: False",
        "  Assets:Cash  1.00 USD",
        "popmeta qa-r10-pushed:",
        '2026-01-02 custom "x" true',
        "",
      ].join("\n"),
    };
  const raw = mod.Ledger.fromFiles(rawFiles, "main.bean");
  const rawErrors = raw.getErrors().map((error) => error.message);
  const rawMeta = raw
    .getDirectives()
    .map((directive: DirectiveJson) =>
      directive.type === "custom"
        ? directive.values
        : directive.type === "transaction"
          ? [directive.meta, directive.postings[0]?.meta]
          : directive.meta,
    );
  raw.free();
  const stockWords = mod
    .parseMultiFile(rawFiles, "main.bean")
    .errors.some((error) => error.message.startsWith("Invalid token"));
  deepStrictEqual(
    [rawErrors, rawMeta, stockWords],
    [["parse errors in main.bean"], [], false],
    "the raw engine says stock's words for a lowercase bool now, or reads it again; check it gives stock's errors, then drop the w31-routine/248 workaround (w6/m14)",
  );

  const read = await surfaces("lowercase-bools", LEDGER);
  deepStrictEqual(
    {
      errors: [...read.errors].sort(
        (a, b) =>
          Number(a[0]) - Number(b[0]) || String(a[1]).localeCompare(String(b[1])),
      ),
      balances: read.balances,
    },
    {
      errors: [
        invalid(12, "true"),
        [16, "Balance failed for Assets:Cash: expected 40.00 USD, got 49.75 USD"],
        invalid(20, "False"),
        invalid(23, "true"),
        invalid(26, "True"),
        invalid(28, "false"),
        [32, "popmeta attempted on key 'qa-r10-pushed' which was never pushed"],
        invalid(36, "true"),
      ],
      balances: [["Assets:Cash", units("41.75", "USD")]],
    },
    "a lowercase bool is stock's invalid token, and its directive leaves every balance, as stock drops it (w31-routine/248)",
  );

  const { directives } = await parseLedgerFiles(
    { "main.bean": LEDGER },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    directives.flatMap((directive) =>
      directive.type === "transaction"
        ? [[directive.narration, directive.meta ?? {}]]
        : directive.type === "custom" ||
            (directive.type === "open" && directive.account.endsWith(":Tips"))
          ? [[directive.type, {}]]
          : [],
    ),
    [
      ["fund", {}],
      ["pushed", {}],
      [
        "controls",
        { "qa-r10-a": true, "qa-r10-b": false, "qa-r10-c": "true" },
      ],
    ],
    "the engine keeps none of the dropped directives, pushes nothing, and reads TRUE, FALSE and a quoted word as before (w31-routine/248)",
  );

  // Every write preview and gate (appendLedgerText, updateLedgerFiles, REST
  // and GraphQL) diffs this error list: the note's append now previews
  // stock's two new errors, and is refused.
  const { factory } = committingRepo({ "main.bean": BEFORE });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/lowercase-bools", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(`${BEFORE}\n${APPENDED}`).toString("base64"),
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
    [
      0,
      [
        [12, "Invalid token: 'true'"],
        [16, "Balance failed for Assets:Cash: expected 40.00 USD, got 49.75 USD (9.75 too much)"],
      ],
    ],
    "the note's append previews stock's invalid token and its failed balance (w31-routine/248)",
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

  // w31-routine/593: colon-glued metadata values (`reviewed:true`,
  // `pushmeta reviewed:true`) must fail validation with Invalid token rather
  // than silently dropping the transaction with `valid: true, errors: []`;
  // Unicode account roots starting with True/False (`Trueé:Cash`,
  // `False日本:Sub`) must stay clean and keep every directive.
  for (const [label, text, expected] of [
    [
      "colon-glued transaction reviewed:true",
      [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        '2026-01-02 * "Coffee"',
        "  reviewed:true",
        "  Assets:Cash  -5 USD",
        "  Expenses:Food  5 USD",
        "",
      ].join("\n"),
      [[4, "Invalid token: 'true'"]],
    ],
    [
      "colon-glued transaction reviewed:True",
      [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        '2026-01-02 * "Coffee"',
        "  reviewed:True",
        "  Assets:Cash  -5 USD",
        "  Expenses:Food  5 USD",
        "",
      ].join("\n"),
      [[4, "Invalid token: 'True'"]],
    ],
    [
      "colon-glued transaction reviewed:false",
      [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        '2026-01-02 * "Coffee"',
        "  reviewed:false",
        "  Assets:Cash  -5 USD",
        "  Expenses:Food  5 USD",
        "",
      ].join("\n"),
      [[4, "Invalid token: 'false'"]],
    ],
    [
      "colon-glued posting reviewed:False",
      [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        '2026-01-02 * "Coffee"',
        "  Assets:Cash  -5 USD",
        "    reviewed:False",
        "  Expenses:Food  5 USD",
        "",
      ].join("\n"),
      [[5, "Invalid token: 'False'"]],
    ],
    [
      "colon-glued pushmeta reviewed:true",
      [
        "pushmeta reviewed:true",
        "2026-01-01 open Assets:Cash USD",
        "popmeta reviewed:",
        "",
      ].join("\n"),
      [
        [1, "Invalid token: 'true'"],
        [3, "popmeta attempted on key 'reviewed' which was never pushed"],
      ],
    ],
    [
      "silent-drop guard on engine-missed invalid token",
      [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        '2026-01-02 * "Coffee"',
        "  reviewed: Foo:",
        "  Assets:Cash  -5 USD",
        "  Expenses:Food  5 USD",
        "",
      ].join("\n"),
      [[4, "Invalid token: 'Foo:'"]],
    ],
  ] as const) {
    const parsed = await parseLedgerFiles({ "main.bean": text }, "main.bean");
    deepStrictEqual(
      [
        parsed.valid,
        parsed.errors
          .map((error) => [error.line, error.message] as const)
          .sort((a, b) => Number(a[0]) - Number(b[0])),
      ],
      [false, expected],
      `${label} fails validation with stock's error (w31-routine/593)`,
    );
  }

  // Write preview on colon-glued `reviewed:true` must reject with the new error.
  const gluedProjected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(
            [
              "2026-01-01 open Assets:Cash USD",
              "2026-01-01 open Expenses:Food USD",
              '2026-01-02 * "Coffee"',
              "  reviewed:true",
              "  Assets:Cash  -5 USD",
              "  Expenses:Food  5 USD",
              "",
            ].join("\n"),
          ).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    gluedProjected.newErrors.map((error) => [
      error.source?.lineno,
      error.message,
    ]),
    [[4, "Invalid token: 'true'"]],
    "colon-glued reviewed:true previews Invalid token rather than valid: true (w31-routine/593)",
  );

  // Valid Unicode account roots starting with True/False stay clean and keep
  // all directives and balances intact.
  const unicodeRoot = [
    'option "name_assets" "Trueé"',
    'option "name_expenses" "False日本"',
    "2026-01-01 open Trueé:Cash USD",
    "2026-01-01 open False日本:Food USD",
    '2026-01-02 * "Coffee"',
    "  reviewed:TRUE",
    '  note: "reviewed:true"',
    "  ; reviewed:true",
    "  Trueé:Cash  -5 USD",
    "  False日本:Food  5 USD",
    "",
  ].join("\n");
  const unicodeParsed = await parseLedgerFiles(
    { "main.bean": unicodeRoot },
    "main.bean",
  );
  deepStrictEqual(
    [
      unicodeParsed.valid,
      unicodeParsed.errors,
      unicodeParsed.directives.map((directive) => directive.type),
    ],
    [true, [], ["open", "open", "transaction"]],
    "Unicode roots starting with True/False load clean and keep every directive (w31-routine/593)",
  );

  console.log(
    "✓ a bool spelled true, True, false or False (spaced or colon-glued) is stock's invalid token, its directive leaves every balance and fails a write's preview, and Unicode True/False roots stay clean (w31-routine/248, w31-routine/593)",
  );
}
