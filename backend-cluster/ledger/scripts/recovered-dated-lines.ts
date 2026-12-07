/**
 * A dated line stock's parser refuses partway, on the live engine through the
 * real services (w31-routine/287). Beancount 3.2.3's parser, recovering from a syntax
 * error on a line, drops each token up to a date and the flag or keyword
 * after it, or a statement's keyword, and reads the directive or statement
 * that starts there, a dated line's included: a second date typed in front of
 * the real one (`2026-08-30 2026-08-31 * "Coffee"`), or two directives run
 * together on one line (`… balance Assets:Cash 49.75 USD 2026-08-30 *
 * "Coffee"`), book the coffee beside one syntax error. rustledger 0.24.0
 * refused the line and every posting under it, so the balance after the
 * coffee failed.
 *
 * The errors, entries and balances below are stock `bean-check` and
 * `bean-query`'s on the same text, at stock's lines; the service adds what to
 * write after the colon.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { surfaces, units } from "./bare-total-cost-sale";
import { committingRepo } from "./entry-move";

/** The note's QA ledger, cut to what its repros read: `Assets:Cash` is 49.75 USD. */
const FUNDED = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Coffee",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
  "2026-08-29 balance Assets:Cash  49.75 USD",
];
const COFFEE = [
  '2026-08-31 * "qa-20261203-r8 CAFE" "Coffee"',
  "  Expenses:Food:Coffee  5.00 USD",
  "  Assets:Cash",
];
const AFTER = ["2026-09-01 balance Assets:Cash 44.75 USD", ""];
/** The fixture with the coffee's header line written as `header`. */
const ledger = (...lines: string[]) =>
  [...FUNDED, ...lines, ...COFFEE.slice(1), ...AFTER].join("\n");

const DATED =
  "a date starts a transaction with its flag (* or !) or txn, or a directive with its keyword (open, balance, price, …)";
/** The note's live repros, each with stock's one error. */
const REPROS: ReadonlyArray<[string, string, [number, string]]> = [
  [
    "two-dates",
    ledger(`2026-08-30 ${COFFEE[0]}`),
    [10, `syntax error, unexpected DATE: ${DATED}`],
  ],
  [
    "joined",
    [
      ...FUNDED.slice(0, -1),
      `${FUNDED[FUNDED.length - 1]} ${COFFEE[0]!.replace("08-31", "08-30")}`,
      ...COFFEE.slice(1),
      ...AFTER,
    ].join("\n"),
    [
      9,
      "syntax error, unexpected DATE, expecting end of file or EOL: nothing may follow a balance directive's amount",
    ],
  ],
  [
    "note-then-transaction",
    ledger(`2026-08-30 note Assets:Cash "qa-20261203-r8 receipt" ${COFFEE[0]}`),
    [
      10,
      "syntax error, unexpected DATE, expecting end of file or EOL or TAG or LINK: only tags and links may follow a note directive's comment",
    ],
  ],
];

/** The errors, `Assets:Cash`'s balance, each transaction's tags and the accounts opened that a load of `files` reads. */
async function load(files: Record<string, string>) {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const transactions = snapshot.directives.filter(
    (directive): directive is DirectiveJson & { type: "transaction" } =>
      directive.type === "transaction",
  );
  return {
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => [error.line, error.message.split(":")[0]])
      .sort((a, b) => Number(a[0]) - Number(b[0])),
    cash: transactions
      .flatMap((directive) => directive.postings)
      .filter((posting) => posting.account === "Assets:Cash")
      .reduce((sum, posting) => sum + Number(posting.units?.number ?? 0), 0)
      .toFixed(2),
    tags: transactions.map((directive) => [...(directive.tags ?? [])]),
  };
}

export async function verifyRecoveredDatedLines(): Promise<void> {
  // The raw engine refuses the line and the postings below it, so the coffee
  // is not booked. Once it books it as stock does, drop the w31-routine/287 reading
  // from `datedLineStop` (`tag-lines.ts`).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": REPROS[0]![1] },
    "main.bean",
  );
  const rawNarrations = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.narration] : [],
    );
  raw.free();
  deepStrictEqual(
    rawNarrations,
    ["fund"],
    "the raw engine books a directive later on a dated line stock refuses now; check it gives stock's errors, then drop the w31-routine/287 reading",
  );

  const { factory } = committingRepo({ "main.bean": ledger(COFFEE[0]!) });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/recovered-dated", userId: undefined };
  for (const [name, source, error] of REPROS) {
    const read = await surfaces(`recovered-dated-${name}`, source);
    deepStrictEqual(
      { errors: read.errors, balances: read.balances },
      {
        errors: [error],
        balances: [["Assets:Cash", units("44.75", "USD")]],
      },
      `${name}: the coffee books, beside stock's one error, and the balance after it passes (w31-routine/287)`,
    );
    // Every write preview (updateLedgerFiles' dry run on MCP and REST,
    // GraphQL's updateLedgerFile) diffs this error list.
    const projected = await projectNewLedgerErrors(
      await service.checkProjectedErrors({
        ...params,
        overlays: [
          {
            path: "main.bean",
            content: Buffer.from(source).toString("base64"),
          },
        ],
      }),
      () => service.getErrors(params),
    );
    deepStrictEqual(
      projected.newErrors.map((found) => [found.source?.lineno, found.message]),
      [error],
      `${name}: the dry run previews stock's one error, and no failed balance (w31-routine/287)`,
    );
  }

  const SUB = [
    '2026-08-30 * "sub" "Coffee"',
    "  Expenses:Food:Coffee  5.00 USD",
    "  Assets:Cash",
    "",
  ].join("\n");
  const withSub = (line: string) => ({
    "main.bean": [...FUNDED, line, ...AFTER].join("\n"),
    "sub.bean": SUB,
  });
  for (const [line, error] of [
    ['2026-08-29 include "sub.bean"', "syntax error, unexpected INCLUDE"],
    [
      '2026-08-29 * "a" include "sub.bean"',
      "syntax error, unexpected INCLUDE, expecting end of file or EOL or TAG or LINK",
    ],
    [
      '2026-08-29 balance Assets:Cash 49.75 USD include "sub.bean"',
      "syntax error, unexpected INCLUDE, expecting end of file or EOL",
    ],
  ] as const) {
    deepStrictEqual(
      await load(withSub(line)),
      { errors: [[10, error]], cash: "44.75", tags: [[], []] },
      `\`${line}\` loads its file, as stock does (w31-routine/287)`,
    );
  }

  const tagged = await load({
    "main.bean": [
      ...FUNDED,
      "2026-08-29 pushtag #trip",
      ...COFFEE,
      "poptag #trip",
      "",
    ].join("\n"),
  });
  deepStrictEqual(
    tagged,
    {
      errors: [[10, "syntax error, unexpected PUSHTAG"]],
      cash: "44.75",
      tags: [[], ["trip"]],
    },
    "`2026-08-29 pushtag #trip` tags the entry below it (w31-routine/287)",
  );

  const opened = await load({
    "main.bean": [
      ...FUNDED,
      "2026-08-29 2026-08-30 open Expenses:Food:Tea",
      '2026-08-31 * "Tea"',
      "  Expenses:Food:Tea  5.00 USD",
      "  Assets:Cash",
      "2026-08-30 balance Assets:Cash 0 USD 2026-09-01 balance Assets:Cash 44.75 USD",
      "",
    ].join("\n"),
  });
  deepStrictEqual(
    opened.errors,
    [
      [10, "syntax error, unexpected DATE"],
      [14, "syntax error, unexpected DATE, expecting end of file or EOL"],
    ],
    "the second date's open opens its account, and the second balance is checked and passes (w31-routine/287)",
  );
  console.log(
    "✓ a dated line stock refuses partway books, opens, checks, loads or tags the declaration later on it (w31-routine/287)",
  );
}
