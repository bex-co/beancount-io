/**
 * A date that is no calendar day, on the live engine through the real
 * services (w31-routine/259). Beancount 3.2.3's lexer builds each date with Python's
 * `datetime.date`, so `bean-check`, `bea check` and Fava refuse `due:
 * 2026-02-30`, `posted: 0000-00-00`, a `custom` value `2026-13-01`, a cost's
 * `{6 USD, 2026-13-05}` and a `pushmeta` of one with a `ValueError`, and drop
 * the directive or statement that holds it. rustledger 0.24.0 read the
 * metadata as `null` or a difference of numbers (`10000-01-01` read 9998)
 * and the cost's date as the transaction's, without an error, so each
 * transaction counted in every hosted balance and in no local one.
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
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Assets:Stock QAX",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  100.00 USD",
  "  Equity:Opening",
  "",
  '2026-02-01 * "meta"',
  "  due: 2026-02-30",
  "  Expenses:Food  10.00 USD",
  "  Assets:Cash  -10.00 USD",
  "",
  '2026-02-02 * "placeholder"',
  "  posted: 0000-00-00",
  "  Expenses:Food  1.00 USD",
  "  Assets:Cash  -1.00 USD",
  "",
  '2026-02-03 * "posting meta"',
  "  Expenses:Food  2.00 USD",
  "    due: 2026-04-31",
  "  Assets:Cash  -2.00 USD",
  "",
  '2026-02-04 custom "budget" 2026-13-01',
  "",
  '2026-02-05 * "lot"',
  "  Assets:Stock  1 QAX {6 USD, 2026-13-05}",
  "  Assets:Cash  -6 USD",
  "",
  '2026-02-06 * "year past 9999"',
  "  due: 10000-01-01",
  "  Expenses:Food  4.00 USD",
  "  Assets:Cash  -4.00 USD",
  "",
  '2026-02-30 * "header"',
  "  Expenses:Food  5.00 USD",
  "  Assets:Cash  -5.00 USD",
  "",
  "pushmeta due: 2026-02-29",
  '2026-02-07 * "pushed"',
  "  Expenses:Food  3.00 USD",
  "  Assets:Cash  -3.00 USD",
  "popmeta due:",
  "",
  '2026-02-08 * "controls"',
  "  leap: 2024-02-29",
  '  quoted: "2026-02-30"',
  "  padded: 2026-02-028",
  "  Expenses:Food  7.00 USD",
  "  Assets:Cash  -7.00 USD",
  "",
  "2026-03-01 balance Assets:Cash  90.00 USD",
  "",
].join("\n");

/** A ledger that reads clean before the append. */
const BEFORE = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
  "2026-08-29 balance Assets:Cash  49.75 USD",
  "",
].join("\n");
/** An append from line 11 whose metadata date is no calendar day. */
const APPENDED = [
  '2026-08-30 * "qa" "invoice due"',
  "  due: 2026-02-30",
  "  Assets:Cash  -9.75 USD",
  "  Expenses:Food  9.75 USD",
  "",
  "2026-08-31 balance Assets:Cash  40.00 USD",
  "",
].join("\n");

const DAY = "ValueError: day is out of range for month";
const MONTH = "ValueError: month must be in 1..12";

export async function verifyRefusedDates(): Promise<void> {
  // Since 0.25 the raw engine refuses each value and drops its directive, as
  // stock does, but in its own words (`invalid date: …`, w6/m14). Once it
  // says stock's, delete refused-dates.ts, withoutRefusedDateDirectives and
  // the check in stockRefusesStatement.
  const mod = await loadRustledger();
  const rawFiles = {
    "main.bean": [
      "2026-01-01 open Assets:Cash",
      "  since: 10000-01-01",
      '2026-01-02 * "x"',
      "  due: 2026-02-30",
      "  Assets:Cash  1 QAX {6 USD, 2026-13-05}",
      "  Assets:Cash  -6 USD",
      "",
    ].join("\n"),
  };
  const raw = mod.Ledger.fromFiles(rawFiles, "main.bean");
  const rawErrors = raw.getErrors().map((error) => error.message);
  const rawRead = raw
    .getDirectives()
    .map((directive: DirectiveJson) =>
      directive.type === "transaction"
        ? [directive.meta, directive.postings[0]?.cost?.date]
        : directive.meta,
    );
  raw.free();
  const stockWords = mod
    .parseMultiFile(rawFiles, "main.bean")
    .errors.some((error) => error.message.startsWith("ValueError"));
  deepStrictEqual(
    [rawErrors, rawRead, stockWords],
    [["parse errors in main.bean"], [], false],
    "the raw engine says stock's words for a date that is no calendar day now, or reads it again; check it gives stock's errors, then drop the w31-routine/259 workaround (w6/m14)",
  );

  const read = await surfaces("refused-dates", LEDGER);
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
        [11, DAY],
        [16, "ValueError: year 0 is out of range"],
        [22, DAY],
        [25, MONTH],
        [28, MONTH],
        [32, "ValueError: year 10000 is out of range"],
        [36, DAY],
        [40, DAY],
        [44, "popmeta attempted on key 'due' which was never pushed"],
      ],
      balances: [["Assets:Cash", units("90.00", "USD")]],
    },
    "a date that is no calendar day is stock's ValueError, and its directive leaves every balance, as stock drops it (w31-routine/259)",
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
        : directive.type === "custom"
          ? [[directive.type, {}]]
          : [],
    ),
    [
      ["fund", {}],
      ["pushed", {}],
      [
        "controls",
        { leap: "2024-02-29", quoted: "2026-02-30", padded: "2026-02-28" },
      ],
    ],
    "the engine keeps none of the dropped directives, pushes nothing, and reads a leap day, a quoted value and an extra zero as before (w31-routine/259)",
  );

  // Every write preview and gate (appendLedgerText, updateLedgerFiles, REST
  // and GraphQL) diffs this error list: the append previews stock's two new
  // errors, and is refused.
  const { factory } = committingRepo({ "main.bean": BEFORE });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/refused-dates", userId: undefined };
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
        [12, DAY],
        [16, "Balance failed for Assets:Cash: expected 40.00 USD, got 49.75 USD (9.75 too much)"],
      ],
    ],
    "the append previews stock's ValueError and its failed balance (w31-routine/259)",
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

  // w31-routine/609: colon-glued metadata dates (`  due:2026-02-30`, posting
  // `    due:2026-02-30`, `pushmeta due:2026-02-30`, `  due:-2026-02-30`) emit
  // stock's ValueError and drop their directives/statements, while account
  // colons, strings, comments and single-char invalid keys behave as in stock.
  const colonGlued = await parseLedgerFiles(
    {
      "main.bean": [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Assets:2026-02-30 USD",
        "2026-01-01 open Expenses:Food USD",
        "2026-01-01 open Equity:Opening",
        "",
        '2026-01-02 * "fund"',
        "  Assets:Cash  100.00 USD",
        "  Equity:Opening",
        "",
        '2026-02-01 * "txn colon-glued"',
        "  due:2026-02-30",
        "  Expenses:Food  10.00 USD",
        "  Assets:Cash  -10.00 USD",
        "",
        '2026-02-02 * "posting colon-glued"',
        "  Expenses:Food  5.00 USD",
        "    due:2026-02-30",
        "  Assets:Cash  -5.00 USD",
        "",
        "pushmeta due:2026-02-30",
        '2026-02-03 * "pushed colon-glued"',
        "  Expenses:Food  3.00 USD",
        "  Assets:Cash  -3.00 USD",
        "popmeta due:",
        "",
        '2026-02-04 * "minus colon-glued"',
        "  due:-2026-02-30",
        "  Expenses:Food  4.00 USD",
        "  Assets:Cash  -4.00 USD",
        "",
        '2026-02-05 * "single-char key"',
        "  a:2026-02-30",
        "  Expenses:Food  6.00 USD",
        "  Assets:Cash  -6.00 USD",
        "",
        '2026-02-06 * "controls"',
        "  due:Assets:2026-02-30",
        '  memo: "due:2026-02-30"',
        "  ; due:2026-02-30",
        "  Expenses:Food  7.00 USD",
        "  Assets:Cash  -7.00 USD",
        "",
        "2026-03-01 balance Assets:Cash  90.00 USD",
        "",
      ].join("\n"),
    },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    [
      colonGlued.errors
        .map((error) => [error.line, error.message])
        .sort(
          (a, b) =>
            Number(a[0]) - Number(b[0]) ||
            String(a[1]).localeCompare(String(b[1])),
        ),
      colonGlued.directives.flatMap((directive) =>
        directive.type === "transaction"
          ? [[directive.narration, directive.meta ?? {}]]
          : [],
      ),
    ],
    [
      [
        [11, DAY],
        [17, DAY],
        [20, DAY],
        [24, "popmeta attempted on key 'due' which was never pushed"],
        [27, DAY],
        [32, "Invalid token: 'a:2026-02-30'"],
      ],
      [
        ["fund", {}],
        ["pushed colon-glued", {}],
        [
          "controls",
          { due: "Assets:2026-02-30", memo: "due:2026-02-30" },
        ],
      ],
    ],
    "colon-glued refused metadata dates fail with stock's ValueError and drop their directives/statements, leaving controls intact (w31-routine/609)",
  );
  console.log(
    "✓ a date that is no calendar day is stock's ValueError, and its directive leaves every balance and fails a write's preview (w31-routine/259, w31-routine/609)",
  );
}
