/**
 * Two pads of one account on one day, in two files, on the live engine
 * (w31-routine/331). Stock's pad plugin keeps the last pad it meets on an account
 * active, by date and then line number whatever the file, and pads from it.
 * The engine pads from the pad it loads last: the entry point's first, then
 * each include's. With `b.bean` padding `Assets:Cash` from `Equity:Other` on
 * line 1 and `main.bean` from `Equity:Open` on line 8, stock books the
 * padding to `Equity:Open` and reports the `b.bean` pad unused; hosted booked
 * it to `Equity:Other`, so that account's balance was wrong in every report.
 * Such a ledger is now booked from its entries written as one file in stock's
 * order (`cross-file-lots.ts`).
 *
 * The expected answers are stock `bean-check` and `bean-query` 3.2.3's
 * (beanquery 0.2.0) on the same files, in either file map order. Run by
 * `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import {
  buildEntryIdMap,
  parseLedgerFiles,
  withLedger,
} from "@/foundation/rustledger";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { fileMapRepoFactory } from "./single-file-repo";

const MAIN = [
  'option "operating_currency" "USD"',
  'include "b.bean"',
  "",
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Equity:Open",
  "2026-01-01 open Equity:Other",
  "",
  "2026-01-04 pad Assets:Cash Equity:Open",
  "",
  "2026-01-11 balance Assets:Cash  -3.80 USD",
  "",
].join("\n");
const PAD = "2026-01-04 pad Assets:Cash Equity:Other";
/** `b.bean` with its pad on line `line`. */
const padOn = (line: number) => `${"\n".repeat(line - 1)}${PAD}\n`;

/** What hosted answers for `files`, in each part stock's answer is written in. */
async function answers(name: string, files: Record<string, string>) {
  const { directives, errors } = await parseLedgerFiles(files, "main.bean");
  const ids = buildEntryIdMap(directives);
  const at = directives.findIndex(
    (directive) => directive.type === "transaction" && directive.flag === "P",
  );
  const padding = directives[at];
  const params = { ledgerId: `synthetic/cross-file-pads-${name}`, userId: undefined };
  const shell = new LedgerShellService(
    fileMapRepoFactory(files) as never,
    {} as never,
  );
  const journal = new LedgerJournalService(
    fileMapRepoFactory(files) as never,
    {} as never,
  );
  const context = await journal.getContext({
    ...params,
    entryHash: ids.get(padding!) as string,
  });
  const meta = context.entry.meta as { filename?: string; lineno?: number };
  return {
    errors: errors.map((error) => [error.file, error.line, error.message]),
    padding:
      padding?.type === "transaction"
        ? padding.postings.map((posting) => [
            posting.account,
            posting.units?.number,
          ])
        : undefined,
    follows: ids.get(directives[at - 1]!),
    generatedFrom: context.generated_from,
    meta: [meta.filename, meta.lineno],
    bql: (
      await shell.queryShell({
        ...params,
        query:
          "SELECT account, sum(number) AS n WHERE account ~ '^Equity' GROUP BY account ORDER BY account",
      })
    ).table?.rows,
    pads: Object.fromEntries(
      directives.flatMap((directive) =>
        directive.type === "pad"
          ? [[directive.source_account, ids.get(directive)]]
          : [],
      ),
    ),
  };
}

export async function verifyCrossFilePadSource(): Promise<void> {
  // The engine alone still pads from the pad it loads last. Once a bump pads
  // from the later line, drop the pad trigger in `cross-file-lots.ts`.
  deepStrictEqual(
    await withLedger(
      { "main.bean": MAIN, "b.bean": padOn(1) },
      "main.bean",
      (ledger) =>
        ledger
          .expandPads()
          .padding_transactions.flatMap((padding) =>
            padding.type === "transaction"
              ? [padding.postings[1]?.account]
              : [],
          ),
    ),
    ["Equity:Other"],
    "the raw engine still pads from the pad it loads last (w31-routine/331)",
  );

  const layouts: Array<[string, Record<string, string>]> = [
    ["main-first", { "main.bean": MAIN, "b.bean": padOn(1) }],
    ["include-first", { "b.bean": padOn(1), "main.bean": MAIN }],
  ];
  for (const [name, files] of layouts) {
    const answer = await answers(name, files);
    deepStrictEqual(
      {
        errors: answer.errors,
        padding: answer.padding,
        follows: answer.follows === answer.pads["Equity:Open"],
        generatedFrom: answer.generatedFrom === answer.pads["Equity:Open"],
        meta: answer.meta,
        bql: answer.bql,
      },
      {
        errors: [["b.bean", 1, "Unused Pad entry"]],
        padding: [
          ["Assets:Cash", "-3.80"],
          ["Equity:Open", "3.80"],
        ],
        follows: true,
        generatedFrom: true,
        meta: ["main.bean", 8],
        bql: [["Equity:Open", "3.80"]],
      },
      `the pad on the later line pads, from Equity:Open, as in stock (w31-routine/331, ${name})`,
    );
  }

  // Control: the included pad on the later line pads, as it already did.
  const later = await answers("later", { "main.bean": MAIN, "b.bean": padOn(11) });
  deepStrictEqual(
    {
      errors: later.errors,
      padding: later.padding,
      generatedFrom: later.generatedFrom === later.pads["Equity:Other"],
      bql: later.bql,
    },
    {
      errors: [["main.bean", 8, "Unused Pad entry"]],
      padding: [
        ["Assets:Cash", "-3.80"],
        ["Equity:Other", "3.80"],
      ],
      generatedFrom: true,
      bql: [["Equity:Other", "3.80"]],
    },
    "an included pad on a later line pads, from Equity:Other, as in stock (w31-routine/331)",
  );
  console.log(
    "✓ of two files' same-day pads of one account the later line pads, its source takes the padding (w31-routine/331)",
  );
}
