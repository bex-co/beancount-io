/**
 * A day's entries in two files on the live engine, through the real shell
 * service (w31-routine/318). Stock sorts a day's entries by type and then by line
 * number alone, with no file name in the key (`entry_sortkey`). The engine
 * lists them in load order: the entry point's first, then each include's,
 * depth first. BQL over the files as written therefore read a grocery on line
 * 10 of `main.bean` before a refund on line 1 of an included file, so its
 * rows, running `balance`, `JOURNAL`, `first()`/`last()`, a tie under
 * `ORDER BY date` and the `notes` table disagreed with `bean-query` and with
 * the hosted journal. Such a ledger is now queried over the materialized
 * stream, which is in stock's order (`cross-file-order.ts`).
 *
 * The expected rows are stock `bean-query` 3.2.3's (beanquery 0.2.0) on the
 * same files. Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { withLedger } from "@/foundation/rustledger";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { fileMapRepoFactory } from "./single-file-repo";

const OPENS = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Bank:Checking USD",
  "2026-01-01 open Expenses:Food USD",
  "2026-01-01 open Income:Salary USD",
];
const entry = (payee: string, narration: string, amount: string) => {
  const other = amount.startsWith("-") ? "Expenses:Food" : "Income:Salary";
  return [
    `2026-08-20 * "${payee}" "${narration}"`,
    `  Assets:Bank:Checking  ${amount} USD`,
    `  ${other}`,
  ];
};
const GROCERIES = entry("WHOLE FOODS", "Groceries", "-62.10");
const REFUND = entry("ACME", "Refund", "25.00");
const COFFEE = entry("CAFE", "Coffee", "-3.00");
const note = (comment: string) => [
  `2026-08-20 note Assets:Bank:Checking "${comment}"`,
];
/** `lines`, then comment lines up to `line`, where the next line goes. */
const upTo = (line: number, ...lines: string[]) => [
  ...lines,
  ...Array<string>(line - 1 - lines.length).fill(";"),
];
const text = (...lines: string[][]) => `${lines.flat().join("\n")}\n`;

const QUERIES = {
  register:
    "SELECT date, narration, position, balance WHERE account = 'Assets:Bank:Checking'",
  lastFirst: "SELECT last(narration), first(narration) WHERE date = 2026-08-20",
  latest:
    "SELECT narration WHERE account = 'Assets:Bank:Checking' ORDER BY date DESC LIMIT 1",
  journal: "JOURNAL 'Assets:Bank:Checking'",
  notes: "SELECT date, comment FROM #notes",
} as const;

async function rowsOf(name: string, files: Record<string, string>) {
  const service = new LedgerShellService(
    fileMapRepoFactory(files) as never,
    {} as never,
  );
  const rows: Record<string, unknown> = {};
  for (const [key, query] of Object.entries(QUERIES)) {
    rows[key] = (
      await service.queryShell({
        ledgerId: `synthetic/cross-file-day-order-${name}`,
        userId: undefined,
        query,
      })
    ).table?.rows;
  }
  return rows;
}

const row = (narration: string, amount: string, balance: string) => [
  "2026-08-20",
  narration,
  `${amount} USD`,
  { USD: balance },
];
const journalRow = (
  payee: string,
  narration: string,
  amount: string,
  balance: string,
) => [
  "2026-08-20",
  "*",
  payee,
  narration,
  "Assets:Bank:Checking",
  `${amount} USD`,
  { USD: balance },
];
/** Stock's answers with the refund (line 1) before the groceries (line 10). */
const REFUND_FIRST = {
  register: [row("Refund", "25.00", "25.00"), row("Groceries", "-62.10", "-37.10")],
  lastFirst: [["Groceries", "Refund"]],
  latest: [["Refund"]],
  journal: [
    journalRow("ACME", "Refund", "25.00", "25.00"),
    journalRow("WHOLE FOODS", "Groceries", "-62.10", "-37.10"),
  ],
  notes: [
    ["2026-08-20", "refund note"],
    ["2026-08-20", "main note"],
  ],
};

export async function verifyCrossFileDayOrder(): Promise<void> {
  const refundFile = text(REFUND, note("refund note"));
  const includeAfter = {
    "main.bean": text(
      upTo(10, ...OPENS),
      GROCERIES,
      note("main note"),
      ['include "refund.bean"'],
    ),
    "refund.bean": refundFile,
  };

  // The engine alone still lists the entry point's entry first. Once a bump
  // sorts a day as stock does, the trigger in `cross-file-order.ts` can go.
  deepStrictEqual(
    await withLedger(includeAfter, "main.bean", (ledger) =>
      ledger
        .getDirectives()
        .flatMap((directive) =>
          directive.type === "transaction" ? [directive.narration] : [],
        ),
    ),
    ["Groceries", "Refund"],
    "the raw engine still lists a day's transactions from two files in load order (w31-routine/318)",
  );

  deepStrictEqual(
    await rowsOf("include-after", includeAfter),
    REFUND_FIRST,
    "an included refund on line 1 reads before the entry point's groceries on line 10, as in stock (w31-routine/318)",
  );
  deepStrictEqual(
    await rowsOf("include-before", {
      "main.bean": text(
        [OPENS[0]!, 'include "refund.bean"'],
        upTo(8, ...OPENS.slice(1)),
        GROCERIES,
        note("main note"),
      ),
      "refund.bean": refundFile,
    }),
    REFUND_FIRST,
    "the include written above the entry point's entries reads the same, as in stock (w31-routine/318)",
  );
  // Loaded main, groceries, refund; stock reads by line: 1, 6, 13.
  deepStrictEqual(
    await rowsOf("three-files", {
      "main.bean": text(
        OPENS,
        ['include "groceries.bean"', 'include "refund.bean"'],
        upTo(7),
        COFFEE,
      ),
      "groceries.bean": text(upTo(6), GROCERIES),
      "refund.bean": text(REFUND),
    }),
    {
      register: [
        row("Refund", "25.00", "25.00"),
        row("Groceries", "-62.10", "-37.10"),
        row("Coffee", "-3.00", "-40.10"),
      ],
      lastFirst: [["Coffee", "Refund"]],
      latest: [["Refund"]],
      journal: [
        journalRow("ACME", "Refund", "25.00", "25.00"),
        journalRow("WHOLE FOODS", "Groceries", "-62.10", "-37.10"),
        journalRow("CAFE", "Coffee", "-3.00", "-40.10"),
      ],
      notes: [],
    },
    "a day's entries in three files read by line number, not load order, as in stock (w31-routine/318)",
  );
  // In load order already: the included entries on lines 22 and 25.
  deepStrictEqual(
    await rowsOf("in-order", {
      "main.bean": text(
        OPENS,
        GROCERIES,
        note("main note"),
        ['include "refund.bean"'],
      ),
      "refund.bean": text(upTo(22), REFUND, note("refund note")),
    }),
    {
      register: [
        row("Groceries", "-62.10", "-62.10"),
        row("Refund", "25.00", "-37.10"),
      ],
      lastFirst: [["Refund", "Groceries"]],
      latest: [["Groceries"]],
      journal: [
        journalRow("WHOLE FOODS", "Groceries", "-62.10", "-62.10"),
        journalRow("ACME", "Refund", "25.00", "-37.10"),
      ],
      notes: [
        ["2026-08-20", "main note"],
        ["2026-08-20", "refund note"],
      ],
    },
    "files that already load in stock's order read the same, as in stock (w31-routine/318)",
  );
  // w31-routine/564: date-glued, indented, and syntax-recovered cross-file same-day entries.
  const glue = (lines: string[]) =>
    lines.map((line) =>
      line
        .replace("2026-08-20 *", "2026-08-20*")
        .replace("2026-08-20 note", "2026-08-20note"),
    );
  deepStrictEqual(
    await rowsOf("date-glued", {
      "main.bean": text(
        upTo(10, ...OPENS),
        glue(GROCERIES),
        glue(note("main note")),
        ['include "refund.bean"'],
      ),
      "refund.bean": text(glue(REFUND), glue(note("refund note"))),
    }),
    REFUND_FIRST,
    "date-glued cross-file same-day entries (2026-08-20*, 2026-08-20note) read in stock line order in BQL (w31-routine/564)",
  );
  deepStrictEqual(
    await rowsOf("indented", {
      "main.bean": text(
        upTo(10, ...OPENS),
        GROCERIES,
        note("main note"),
        ['include "refund.bean"'],
      ),
      "refund.bean": text(
        REFUND.map((line, i) => (i === 0 ? `  ${line}` : line)),
        [""],
        note("refund note").map((line) => `  ${line}`),
      ),
    }),
    REFUND_FIRST,
    "indented cross-file same-day entries read in stock line order in BQL (w31-routine/564)",
  );
  deepStrictEqual(
    await rowsOf("recovered", {
      "main.bean": text(
        upTo(10, ...OPENS),
        GROCERIES,
        note("main note"),
        ['include "refund.bean"'],
      ),
      "refund.bean": text(
        REFUND.map((line, i) => (i === 0 ? `// ${line}` : line)),
        note("refund note").map((line) => `// ${line}`),
      ),
    }),
    REFUND_FIRST,
    "syntax-recovered cross-file same-day entries read in stock line order in BQL (w31-routine/564)",
  );
  console.log(
    "✓ BQL reads a day's entries from two or three files by line number, as stock does (w31-routine/318, w31-routine/564)",
  );
}
