/**
 * A `custom` value written as a number expression, on the live engine through
 * the real services (w31-routine/267). Beancount's grammar takes a number expression
 * wherever a `custom` value holds a number, so `custom "budget"
 * Expenses:Food:Coffee "monthly" 40 + 10 USD` is the one amount `50 USD` and
 * `(300) USD` is `300 USD`. rustledger 0.24.0's `custom` values take a number
 * with at most a sign: it read `40` and `10 USD` with no error, so the Budget
 * page dropped that budget, and refused `(300) USD`, losing the directive. The
 * parse hands the engine stock's number (`withStockCustomValues`).
 *
 * The values below are stock `bean-check` 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";
import { fileMapRepoFactory } from "./single-file-repo";

const OPENS = [
  "2026-01-01 open Expenses:Food:Coffee USD",
  "2026-01-01 open Expenses:Food:Groceries USD",
  "2026-01-01 open Expenses:Rent USD",
  "2026-01-01 open Assets:Cash USD",
  "",
];

const COFFEE =
  '2026-01-01 custom "budget" Expenses:Food:Coffee "monthly" 40 + 10 USD';

/** The note's repro, then its table, one custom type per row. */
const LEDGER = [
  ...OPENS,
  COFFEE,
  '2026-01-01 custom "budget" Expenses:Food:Groceries "monthly" (300) USD',
  '2026-01-01 custom "budget" Expenses:Rent "monthly" 1500 USD',
  '2026-01-02 custom "difference" 5 - 2 USD',
  '2026-01-02 custom "product" 3 * 2 USD',
  '2026-01-02 custom "spaced" 7 -5 USD',
  '2026-01-02 custom "precedence" 2 * 3 + 1 USD',
  '2026-01-02 custom "grouped" (2 + 3)',
  '2026-01-02 custom "bare" 5 - 2',
  '2026-01-02 custom "parenthesized" (5) USD',
  '2026-01-02 custom "negated" -(1) USD',
  '2026-01-02 custom "values" "a" 1 + 1 2026-02-01 Assets:Cash 3.7 (0 - 2)',
  '2026-01-02 custom "controls" 1500 USD 10/4 USD 1,000.50 USD +5 USD',
  "",
].join("\n");

const usd = (number: string) => ({ number, currency: "USD" });

/** Stock's values for each custom entry, in the journal's shape. */
const STOCK = [
  ["budget", ["Expenses:Food:Coffee", "monthly", usd("50")]],
  ["budget", ["Expenses:Food:Groceries", "monthly", usd("300")]],
  ["budget", ["Expenses:Rent", "monthly", usd("1500")]],
  ["difference", [usd("3")]],
  ["product", [usd("6")]],
  ["spaced", [usd("2")]],
  ["precedence", [usd("7")]],
  ["grouped", ["5"]],
  ["bare", ["3"]],
  ["parenthesized", [usd("5")]],
  ["negated", [usd("-1")]],
  ["values", ["a", "2", "2026-02-01", "Assets:Cash", "3.7", "-2"]],
  ["controls", [usd("1500"), usd("2.5"), usd("1000.50"), usd("5")]],
];

const customValues = (directives: readonly DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type === "custom"
      ? [
          [
            directive.custom_type,
            (directive.values ?? []).map((value) => value.value),
          ],
        ]
      : [],
  );

type JournalRow = {
  entry_hash: string;
  directive_type: string;
  type?: string;
  values?: unknown[];
};

export async function verifyCustomExpressions(): Promise<void> {
  // The raw engine still reads `40 + 10 USD` as two values. Once it reads the
  // one amount, drop withStockCustomValues.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": [...OPENS, COFFEE].join("\n") },
    "main.bean",
  );
  const rawValues = customValues(raw.getDirectives());
  raw.free();
  deepStrictEqual(
    rawValues,
    [["budget", ["Expenses:Food:Coffee", "monthly", "40", usd("10")]]],
    "the raw engine reads a custom value's expression now; drop withStockCustomValues (w31-routine/267)",
  );

  const files = { "main.bean": LEDGER };
  const snapshot = await parseLedgerFiles(files, "main.bean");
  deepStrictEqual(
    [
      snapshot.errors.map((error) => `${error.line} ${error.message}`),
      customValues(snapshot.directives),
    ],
    [[], STOCK],
    "each custom value reads as bean-check reads it, with no error (w31-routine/267)",
  );

  // The journal MCP, REST and GraphQL serve, and the budget's Entry Context
  // on its text as written.
  const repo = fileMapRepoFactory(files) as never;
  const params = { ledgerId: "synthetic/custom-expressions", userId: undefined };
  const journal = new LedgerJournalService(repo, {} as never);
  const rows = (await journal.getJournal(params))
    .data as unknown as JournalRow[];
  // Newest first, as the journal lists them.
  const customs = rows
    .filter((row) => row.directive_type === "Custom")
    .reverse();
  deepStrictEqual(
    customs.map((row) => [row.type, row.values]),
    STOCK,
    "the journal reads each custom value as stock does (w31-routine/267)",
  );
  const context = await journal.getContext({
    ...params,
    entryHash: customs[0]!.entry_hash,
  });
  deepStrictEqual(
    [context.entry.values, context.slice.split("\n")[0]],
    [STOCK[0]![1], COFFEE],
    "the budget's ID opens it in the Entry Context, as written (w31-routine/267)",
  );

  // Every write preview and gate diffs this error list: appending a budget
  // written `(50) USD` adds no error, so it previews valid and commits.
  const before = OPENS.join("\n");
  const { factory } = committingRepo({ "main.bean": before });
  const service = new LedgerDataService(factory as never, {} as never);
  const appended = `${before}\n2026-02-01 custom "budget" Expenses:Food:Coffee "monthly" (50) USD\n`;
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(appended).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [projected.errorsBefore, projected.newErrors],
    [0, []],
    "appending a budget of (50) USD previews no new error (w31-routine/267)",
  );

  // w31-routine/605: multiline strings containing `<date> custom <expr>` stay
  // byte-identical through the full parse and journal, while date-glued custom
  // directives still evaluate their arithmetic expressions.
  const multilineAndGlued = [
    ...OPENS,
    '2026-01-02 note Assets:Cash "See:',
    '2026-01-01 custom 40 + 10 USD"',
    '2026-01-03 * "See:',
    "2026-01-01 custom (2 + 3) USD",
    'done"',
    '  memo: "Line 1',
    '2026-01-01 custom 10 + 20 USD"',
    "  Expenses:Food:Coffee  10 USD",
    "  Assets:Cash",
    '2026-01-04custom "budget" Expenses:Food:Coffee "monthly" (40 + 10) USD',
    '2026-01-05custom"budget" Expenses:Food:Groceries "monthly" 40 + 10 USD',
    "",
  ].join("\n");
  const w605Files = { "main.bean": multilineAndGlued };
  const w605Snapshot = await parseLedgerFiles(w605Files, "main.bean");
  const w605Note = w605Snapshot.directives.find(
    (directive) => directive.type === "note",
  );
  const w605Txn = w605Snapshot.directives.find(
    (directive) => directive.type === "transaction",
  );
  deepStrictEqual(
    [
      w605Snapshot.errors,
      w605Note?.type === "note" ? w605Note.comment : undefined,
      w605Txn?.type === "transaction" ? w605Txn.narration : undefined,
      w605Txn?.type === "transaction" ? w605Txn.meta?.memo : undefined,
      customValues(w605Snapshot.directives),
    ],
    [
      [],
      "See:\n2026-01-01 custom 40 + 10 USD",
      "See:\n2026-01-01 custom (2 + 3) USD\ndone",
      "Line 1\n2026-01-01 custom 10 + 20 USD",
      [
        ["budget", ["Expenses:Food:Coffee", "monthly", usd("50")]],
        ["budget", ["Expenses:Food:Groceries", "monthly", usd("50")]],
      ],
    ],
    "multiline strings stay untouched while date-glued custom expressions evaluate (w31-routine/605)",
  );

  const w605Journal = new LedgerJournalService(
    fileMapRepoFactory(w605Files) as never,
    {} as never,
  );
  const w605Rows = (
    await w605Journal.getJournal({
      ledgerId: "synthetic/custom-expressions-multiline",
      userId: undefined,
    })
  ).data as unknown as Array<
    JournalRow & { comment?: string; narration?: string }
  >;
  deepStrictEqual(
    [
      w605Rows.find((row) => row.directive_type === "Note")?.comment,
      w605Rows.find((row) => row.directive_type === "Transaction")?.narration,
    ],
    [
      "See:\n2026-01-01 custom 40 + 10 USD",
      "See:\n2026-01-01 custom (2 + 3) USD\ndone",
    ],
    "journal preserves multiline note and narration text containing custom lines (w31-routine/605)",
  );

  console.log(
    "✓ a custom value written as an expression reads as stock reads it, in checks, the journal, the Entry Context and write previews (w31-routine/267, w31-routine/605)",
  );
}
