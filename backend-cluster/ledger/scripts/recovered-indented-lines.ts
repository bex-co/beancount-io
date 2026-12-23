/**
 * A declaration run onto an indented line of a dated directive, on the live
 * engine through the real services (w31-routine/289). Losing the line break between
 * a transaction's last posting and the next header leaves the header on the
 * posting's line (`  Assets:Cash  -2.00 USD 2026-08-31 * "Coffee"`).
 * Beancount 3.2.3's parser refuses the date there, drops the transaction the
 * line is in, and reads the coffee with the postings under it, so one
 * `syntax error, unexpected DATE` stands and the balance after the coffee
 * passes. The ledger dropped both transactions, and the raw engine reads past
 * the header, booking the coffee's postings in the transaction above.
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
  "2026-01-01 open Expenses:Food:Groceries",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
];
const BREAD = [
  '2026-08-30 * "qa-20261203-r10 BAKERY" "Bread"',
  "  Expenses:Food:Groceries  2.00 USD",
];
const COFFEE = '2026-08-31 * "qa-20261203-r10 CAFE" "Coffee"';
const COFFEE_POSTINGS = ["  Expenses:Food:Coffee  5.00 USD", "  Assets:Cash"];
const AFTER = ["", "2026-09-01 balance Assets:Cash 44.75 USD", ""];

const AFTER_POSTING =
  "syntax error, unexpected DATE, expecting end of file or EOL or ATAT or AT: nothing may follow a posting's amount, cost and price";
/** The note's live repros, each with stock's one error. */
const REPROS: ReadonlyArray<[string, string, [number, string]]> = [
  [
    "joined",
    [
      ...FUNDED,
      ...BREAD,
      `  Assets:Cash  -2.00 USD ${COFFEE}`,
      ...COFFEE_POSTINGS,
      ...AFTER,
    ].join("\n"),
    [12, AFTER_POSTING],
  ],
  [
    "joined-no-amount",
    [
      ...FUNDED,
      ...BREAD,
      `  Assets:Cash ${COFFEE}`,
      ...COFFEE_POSTINGS,
      ...AFTER,
    ].join("\n"),
    [12, AFTER_POSTING],
  ],
  [
    "metadata",
    [
      ...FUNDED,
      COFFEE,
      `  receipt: "r-1" ${COFFEE.replace('"Coffee"', '"Coffee 2"')}`,
      ...COFFEE_POSTINGS,
      ...AFTER,
    ].join("\n"),
    [
      11,
      "syntax error, unexpected DATE, expecting end of file or EOL: nothing may follow a metadata value",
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

export async function verifyRecoveredIndentedLines(): Promise<void> {
  // Since 0.25 the raw engine refuses the header on the posting's line and
  // drops the bread, as stock does, but loses the coffee stock reads after
  // it (w6/m14). Once it reads the coffee, check it gives stock's errors,
  // then drop the w31-routine/289 reading from `indentedLineRecovery`
  // (`tag-lines.ts`).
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
    "the raw engine reads the coffee after a header run onto a posting's line now, or books the bread again; check it gives stock's errors, then drop the w31-routine/289 reading (w6/m14)",
  );

  const { factory } = committingRepo({
    "main.bean": [
      ...FUNDED,
      ...BREAD,
      "  Assets:Cash  -2.00 USD",
      "",
      COFFEE,
      ...COFFEE_POSTINGS,
      "",
      "2026-09-01 balance Assets:Cash 42.75 USD",
      "",
    ].join("\n"),
  });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/recovered-indented", userId: undefined };
  for (const [name, source, error] of REPROS) {
    const read = await surfaces(`recovered-indented-${name}`, source);
    deepStrictEqual(
      { errors: read.errors, balances: read.balances },
      {
        errors: [error],
        balances: [["Assets:Cash", units("44.75", "USD")]],
      },
      `${name}: the coffee books, beside stock's one error, and the balance after it passes (w31-routine/289)`,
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
      `${name}: the dry run previews stock's one error, and no failed balance or interpolation error (w31-routine/289)`,
    );
  }

  // A statement or another directive run onto a posting's line.
  const BELOW = ['2026-08-31 * "qa CAFE" "Coffee"', ...COFFEE_POSTINGS];
  const SUB = [
    '2026-08-31 * "sub" "Coffee"',
    ...COFFEE_POSTINGS,
    "",
  ].join("\n");
  const ran = (onto: string, ...below: string[]) => ({
    "main.bean": [
      ...FUNDED,
      ...BREAD,
      `  Assets:Cash  -2.00 USD ${onto}`,
      "",
      ...below,
      ...AFTER,
    ].join("\n"),
    "sub.bean": SUB,
  });
  const AT_STATEMENT = (keyword: string) =>
    `syntax error, unexpected ${keyword}, expecting end of file or EOL or ATAT or AT`;
  deepStrictEqual(
    await load(ran('include "sub.bean"')),
    { errors: [[12, AT_STATEMENT("INCLUDE")]], cash: "44.75", tags: [[], []] },
    "an include run onto a posting's line loads its file, as stock does (w31-routine/289)",
  );
  deepStrictEqual(
    await load(ran("pushtag #trip", ...BELOW, "", "poptag #trip")),
    { errors: [[12, AT_STATEMENT("PUSHTAG")]], cash: "44.75", tags: [[], ["trip"]] },
    "a pushtag run onto a posting's line tags the entry below it (w31-routine/289)",
  );
  const opened = await load(
    ran(
      "2026-08-30 open Expenses:Food:Tea",
      '2026-08-31 * "Tea"',
      "  Expenses:Food:Tea  5.00 USD",
      "  Assets:Cash",
    ),
  );
  deepStrictEqual(
    opened,
    { errors: [[12, "syntax error, unexpected DATE, expecting end of file or EOL or ATAT or AT"]], cash: "44.75", tags: [[], []] },
    "an open run onto a posting's line opens its account (w31-routine/289)",
  );
  const checked = await load(
    ran("2026-08-30 balance Assets:Cash 49.75 USD", ...BELOW),
  );
  deepStrictEqual(
    checked,
    { errors: [[12, "syntax error, unexpected DATE, expecting end of file or EOL or ATAT or AT"]], cash: "44.75", tags: [[], []] },
    "a balance run onto a posting's line is checked, and passes (w31-routine/289)",
  );
  console.log(
    "✓ a declaration run onto an indented line books, opens, checks, loads or tags as stock reads it (w31-routine/289)",
  );
}
