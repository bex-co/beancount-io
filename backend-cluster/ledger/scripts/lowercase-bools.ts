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
  // The raw engine still reads every spelling as a bool, clean. Once it
  // refuses them as stock does, delete lowercase-bools.ts,
  // withoutLowercaseBoolDirectives and the check in stockRefusesStatement.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    {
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
    },
    "main.bean",
  );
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
  deepStrictEqual(
    [rawErrors, rawMeta],
    [
      [],
      [
        { "qa-r10-tracked": true },
        [
          { "qa-r10-reviewed": true, "qa-r10-pushed": false },
          { "qa-r10-ok": false },
        ],
        [{ type: "bool", value: true }],
      ],
    ],
    "the raw engine refuses a lowercase bool now; check it gives stock's errors, then drop the w31-routine/248 workaround",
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
  console.log(
    "✓ a bool spelled true, True, false or False is stock's invalid token, and its directive leaves every balance and fails a write's preview (w31-routine/248)",
  );
}
