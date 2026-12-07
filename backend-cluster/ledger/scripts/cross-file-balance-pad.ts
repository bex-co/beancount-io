/**
 * Two balances of one padded account on one day, in two files, on the live
 * engine (w31-routine/375). Stock sorts a day's entries by type and line number, with
 * no file in the key, and its pad plugin fills the pad for the first balance
 * it meets. The engine fills it for the balance it loads first: the entry
 * point's, then each include's, depth first. With `main.bean` asserting
 * `Assets:Cash` at 80.00 USD on line 14 and `stmt.bean` at 180.00 USD on
 * line 1, stock pads 200.00 USD and fails `main.bean:14`; hosted padded
 * 100.00 USD, read 80.00 USD after the lunch and failed `stmt.bean:1`. Such a
 * ledger is now booked from its entries written as one file in stock's order
 * (`cross-file-lots.ts`).
 *
 * The expected answers are stock `bean-check` and `bean-query` 3.2.3's
 * (beanquery 0.2.0) on the same files, with the include above or below the
 * entries. Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { parseLedgerFiles, withLedger } from "@/foundation/rustledger";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { fileMapRepoFactory } from "./single-file-repo";

const ENTRIES = [
  "",
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Equity:Opening",
  "2026-01-01 open Expenses:Food USD",
  "",
  "2026-01-10 pad Assets:Cash Equity:Opening",
  "",
  '2026-01-15 * "Cafe" "lunch"',
  "  Expenses:Food  20.00 USD",
  "  Assets:Cash",
  "",
  "2026-02-01 balance Assets:Cash 80.00 USD",
  "",
];
const OPTION = 'option "operating_currency" "USD"';
const INCLUDE = 'include "stmt.bean"';
const STMT = "2026-02-01 balance Assets:Cash 180.00 USD\n";

type Tree = {
  account: string;
  balance: Record<string, string>;
  children: Tree[];
};

const leaves = (tree: Tree): Record<string, Record<string, string>> =>
  Object.assign(
    Object.keys(tree.balance).length > 0
      ? { [tree.account]: tree.balance }
      : {},
    ...tree.children.map(leaves),
  );

/** What hosted answers for `files`, in each part stock's answer is written in. */
async function answers(name: string, files: Record<string, string>) {
  const { directives, errors } = await parseLedgerFiles(files, "main.bean");
  const repo = fileMapRepoFactory(files) as never;
  const params = {
    ledgerId: `synthetic/cross-file-balance-pad-${name}`,
    userId: undefined,
  };
  const trial = (await new LedgerFinanceService(
    repo,
    {} as never,
  ).getTrialBalance(params)) as unknown as Record<string, Tree>;
  return {
    errors: errors.map((error) => [error.file, error.line, error.message]),
    padding: directives.flatMap((directive) =>
      directive.type === "transaction" && directive.flag === "P"
        ? [directive.postings.map((posting) => posting.units?.number)]
        : [],
    ),
    bql: (
      await new LedgerShellService(repo, {} as never).queryShell({
        ...params,
        query:
          "SELECT account, sum(number) AS n WHERE account = 'Assets:Cash' GROUP BY account",
      })
    ).table?.rows,
    trial: leaves(trial.assets_hierarchy_data)["Assets:Cash"],
  };
}

export async function verifyCrossFileBalancePad(): Promise<void> {
  const above = {
    "main.bean": [OPTION, INCLUDE, ...ENTRIES].join("\n"),
    "stmt.bean": STMT,
  };
  // The engine alone still pads for the balance it loads first. Once a bump
  // pads for the first by line, drop the balance trigger in
  // `cross-file-lots.ts`.
  deepStrictEqual(
    await withLedger(above, "main.bean", (ledger) =>
      ledger
        .expandPads()
        .padding_transactions.flatMap((padding) =>
          padding.type === "transaction"
            ? [padding.postings[0]?.units?.number]
            : [],
        ),
    ),
    ["100.00"],
    "the raw engine still pads for the same-day balance it loads first (w31-routine/375)",
  );

  const layouts: Array<[string, Record<string, string>, number]> = [
    ["include-above", above, 14],
    [
      "include-below",
      {
        "main.bean": [OPTION, ...ENTRIES, INCLUDE, ""].join("\n"),
        "stmt.bean": STMT,
      },
      13,
    ],
    [
      "include-first-in-map",
      { "stmt.bean": STMT, "main.bean": above["main.bean"] },
      14,
    ],
  ];
  for (const [name, files, line] of layouts) {
    deepStrictEqual(
      await answers(name, files),
      {
        errors: [
          [
            "main.bean",
            line,
            "Balance failed for Assets:Cash: expected 80.00 USD, got 180.00 USD",
          ],
          ["main.bean", line, "Duplicate balance assertion with different amounts"],
        ],
        padding: [["200.00", "-200.00"]],
        bql: [["Assets:Cash", "180.00"]],
        trial: { USD: "180.00" },
      },
      `the pad fills for stmt.bean's balance, stock's first by line (w31-routine/375, ${name})`,
    );
  }

  // A tie on one line follows stock's breadth-first file order: `b.bean`,
  // included second from `main.bean`, before `c.bean`, which `a.bean` includes.
  const tie = await answers("tie", {
    "main.bean": [
      OPTION,
      'include "a.bean"',
      'include "b.bean"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Equity:Opening",
      "2026-01-10 pad Assets:Cash Equity:Opening",
      "",
    ].join("\n"),
    "a.bean": 'include "c.bean"\n',
    "b.bean": ";\n;\n2026-02-01 balance Assets:Cash 80.00 USD\n",
    "c.bean": ";\n;\n2026-02-01 balance Assets:Cash 180.00 USD\n",
  });
  deepStrictEqual(
    tie,
    {
      errors: [
        [
          "c.bean",
          3,
          "Balance failed for Assets:Cash: expected 180.00 USD, got 80.00 USD",
        ],
        ["c.bean", 3, "Duplicate balance assertion with different amounts"],
      ],
      padding: [["80.00", "-80.00"]],
      bql: [["Assets:Cash", "80.00"]],
      trial: { USD: "80.00" },
    },
    "of two balances on one line, the file stock's loader reads first fills the pad (w31-routine/375)",
  );
  console.log(
    "✓ of a padded account's same-day balances in two files, stock's first by line fills the pad (w31-routine/375)",
  );
}
