/**
 * A ledger whose every added line the parser refuses, on the live engine
 * through the request path (w31-routine/336). Each located parse error split its
 * whole file into lines again, so a load took errors × file size: 20,000
 * lines of `x usd` took 30 s to preview on production, and 3,000 imported
 * rows with a lowercase `usd` took 16 s to load on a 1.7 MB ledger.
 * Every read and write preview of such a ledger waits for the load, and a
 * parse may hold one of the service's two engine workers for up to 120 s.
 *
 * The errors are stock `bean-check` 3.2.3's on the same text: both tokens
 * of each `x usd` line, the `usd` on each imported header. Stock drops each
 * refused entry, so the balance after them holds.
 *
 * A bank export pasted below the ledger (w31-routine/337) is refused on every row by
 * the engine too, but stock reports one error for the whole run: its parser,
 * quiet after the header's invalid token or the first row's error, says
 * nothing of a row straight after another.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";

/**
 * Far inside the 30 s read deadline: the loads take 0.3 s and 0.8 s here,
 * where a split per error took 17 s and 35 s.
 */
const BUDGET_MS = 3_000;

const FUNDED = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
  "2026-08-29 balance Assets:Cash  49.75 USD",
];

/** Load `lines` as `main.bean`, refused if it overruns the budget. */
async function timedLoad(label: string, lines: string[]) {
  const started = Date.now();
  const snapshot = await parseLedgerFiles(
    { "main.bean": `${lines.join("\n")}\n` },
    "main.bean",
  );
  const elapsed = Date.now() - started;
  if (elapsed > BUDGET_MS) {
    throw new Error(`${label} took ${elapsed} ms (budget ${BUDGET_MS} ms)`);
  }
  console.log(`✓ ${label} loads in ${elapsed} ms`);
  return snapshot;
}

const located = (errors: readonly { line: number | null; message: string }[]) =>
  errors.map(({ line, message }) => [line, message]);

export async function verifyRefusedLineScale(): Promise<void> {
  // A worker that has not parsed yet starts its engine first, about 1 s.
  await parseLedgerFiles({ "main.bean": FUNDED.join("\n") }, "main.bean");
  // The note's production repro: lines appended below the balance.
  const N = 20_000;
  const xusd = await timedLoad(`${N} lines of \`x usd\` (w31-routine/336)`, [
    ...FUNDED,
    ...Array.from({ length: N }, () => "x usd"),
  ]);
  deepStrictEqual(
    located(xusd.errors),
    Array.from({ length: N }, (_, i) => [
      [FUNDED.length + i + 1, "Invalid token: 'x'"],
      [FUNDED.length + i + 1, "Invalid token: 'usd'"],
    ]).flat(),
  );

  // An import whose headers the lexer refuses, on a ledger of booked rows.
  const BOOKED = 10_000;
  const REFUSED = 5_000;
  const day = (i: number) =>
    new Date(Date.UTC(2026, 0, 3) + Math.floor(i / 8) * 86_400_000)
      .toISOString()
      .slice(0, 10);
  const row = (i: number, header: string) => [
    `${day(i)} * "Shop ${i % 97}" "row ${i}"${header}`,
    "  Expenses:Food  1.25 USD",
    "  Equity:Opening",
    "",
  ];
  const lines = [...FUNDED, ""];
  for (let i = 0; i < BOOKED; i++) lines.push(...row(i, ""));
  const first = lines.length + 1;
  for (let i = 0; i < REFUSED; i++) lines.push(...row(i, " usd"));
  const imported = await timedLoad(
    `${REFUSED} refused imports after ${BOOKED} booked rows (w31-routine/336)`,
    lines,
  );
  deepStrictEqual(
    located(imported.errors),
    Array.from({ length: REFUSED }, (_, i) => [
      first + 4 * i,
      "Invalid token: 'usd'",
    ]),
  );
  deepStrictEqual(
    imported.directives.filter((d) => d.type === "transaction").length,
    BOOKED + 1,
  );

  // w31-routine/337: an export pasted below the balance, header and all, is the
  // header's one error, and none of its rows books.
  const ROWS = 20_000;
  const rows = Array.from(
    { length: ROWS },
    (_, i) => `2026-08-30,COFFEE SHOP ${i},-${(i % 9) + 1}.50`,
  );
  const header = FUNDED.length + 2;
  const pasted = await timedLoad(`${ROWS} pasted CSV rows (w31-routine/337)`, [
    ...FUNDED,
    "",
    "Date,Description,Amount",
    ...rows,
  ]);
  deepStrictEqual(located(pasted.errors), [
    [header, "Invalid token: 'Date,Description,Amount'"],
  ]);
  deepStrictEqual(pasted.directives.length, 5);
  // Without the header, the first row's error, in stock's words.
  const COMMA =
    "syntax error, unexpected COMMA: a date starts a transaction with its flag (* or !) or txn, or a directive with its keyword (open, balance, price, …)";
  const headless = await timedLoad(`${ROWS} pasted CSV rows, no header (w31-routine/337)`, [
    ...FUNDED,
    "",
    ...rows,
  ]);
  deepStrictEqual(located(headless.errors), [[header, COMMA]]);
  // A blank line between rows ends the quiet: each row is reported.
  const spaced = await parseLedgerFiles(
    {
      "main.bean": `${[...FUNDED, "", rows[0], "", rows[1], "", rows[2]].join("\n")}\n`,
    },
    "main.bean",
  );
  deepStrictEqual(located(spaced.errors), [
    [header, COMMA],
    [header + 2, COMMA],
    [header + 4, COMMA],
  ]);
  console.log("✓ a run of pasted CSV rows is one error, as in stock (w31-routine/337)");
}
