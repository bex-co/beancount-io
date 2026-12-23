/**
 * Plain BQL `PRINT` through the shell the REST, GraphQL and MCP query tools
 * share, on the live engine and the worker (w31-routine/322). rustledger 0.24.0's own
 * `PRINT` writes a posting's account and units and a few header fields of
 * each other directive: lot costs, prices, metadata, posting flags, booking
 * methods, balance tolerances, custom values and `pad` lines were lost, and a
 * `"` in a payee was written as it stands, so the ledger it printed did not
 * reload. The shell prints the snapshot's entries instead (`stock-print.ts`).
 *
 * `STOCK` is stock beanquery 0.2.0's `PRINT` of `LEDGER` on Beancount 3.2.3,
 * verbatim, which reloads clean; rows and the text compare with the spaces
 * that align a column collapsed. The text is stock's layout, a blank line
 * before each transaction and commodity and between runs of one directive
 * type (w31-routine/418). Since 0.25 the engine's own `PRINT` keeps what stock
 * prints and applies `FROM`, aligning no column (w6/016, w6/m14): plain
 * `PRINT` stays on the snapshot for stock's alignment.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { withLedger } from "@/foundation/rustledger";
import { singleFileRepoFactory } from "./single-file-repo";

const LEDGER = String.raw`option "operating_currency" "USD"
2026-01-01 commodity VTI
  name: "Vanguard \"Total\" Market"
2026-01-01 open Assets:Cash USD
  institution: "Bank"
2026-01-01 open Assets:Broker VTI,USD "FIFO"
2026-01-01 open Expenses:Food USD
2026-01-01 open Income:Gains
2026-01-01 open Equity:Opening
2026-01-02 * "Cafe \"Q\"" "Latte \\ x" #t1 ^l1
  memo: "hi"
  Expenses:Food   4.50 USD
    pm: TRUE
  ! Assets:Cash
2026-01-03 * "Buy"
  Assets:Broker  10 VTI {150.00 USD, 2026-01-03, "lot1"} @ 151 USD
  Equity:Opening
2026-01-05 * "Sell"
  Assets:Broker  -4 VTI {} @@ 640.00 USD
  Assets:Cash   640.00 USD
  Income:Gains
2026-01-06 balance Assets:Cash  635.50 ~ 0.01 USD
2026-01-10 custom "budget" Expenses:Food "monthly" 40.00 USD
2026-01-12 pad Assets:Cash Equity:Opening
2026-01-13 balance Assets:Cash  700.00 USD
`;

const STOCK = String.raw`2026-01-01 open Assets:Cash                                     USD
  institution: "Bank"
2026-01-01 open Assets:Broker                                   VTI,USD "FIFO"
2026-01-01 open Expenses:Food                                   USD
2026-01-01 open Income:Gains
2026-01-01 open Equity:Opening

2026-01-01 commodity VTI
  name: "Vanguard \"Total\" Market"

2026-01-02 * "Cafe \"Q\"" "Latte \\ x" #t1 ^l1
  memo: "hi"
  Expenses:Food   4.50 USD
    pm: TRUE
  ! Assets:Cash  -4.50 USD

2026-01-03 * "Buy"
  Assets:Broker         10 VTI {150.00 USD, 2026-01-03, "lot1"} @ 151 USD
  Equity:Opening  -1500.00 USD

2026-01-05 * "Sell"
  Assets:Broker      -4 VTI {150.00 USD, 2026-01-03, "lot1"} @ 160.00 USD
  Assets:Cash    640.00 USD
  Income:Gains   -40.00 USD

2026-01-06 balance Assets:Cash                                     635.50 ~ 0.01 USD

2026-01-10 custom "budget" Expenses:Food "monthly" 40.00 USD

2026-01-12 pad Assets:Cash Equity:Opening

2026-01-12 P "(Padding inserted for Balance of 700.00 USD for difference 64.50 USD)"
  Assets:Cash      64.50 USD
  Equity:Opening  -64.50 USD

2026-01-13 balance Assets:Cash                                     700.00 USD
`;

/** Text's lines, with the spaces that align a column collapsed. */
const collapsed = (text: string): string[] =>
  text
    .replace(/\n+$/, "")
    .split("\n")
    .map((line) => line.replace(/(\S) {2,}/g, "$1 ").trimEnd());

export async function verifyStockPrint(): Promise<void> {
  // Since 0.25 the engine's own PRINT keeps the lot cost, the price and
  // metadata and applies a window, as stock does (w6/016, w6/m14); it writes
  // one space where stock aligns a column, so plain PRINT stays here.
  const raw = await withLedger({ "main.bean": LEDGER }, "main.bean", (ledger) =>
    ledger.query("PRINT"),
  );
  deepStrictEqual(
    raw.rows.map(([cell]) => collapsed(String(cell)).filter(Boolean)),
    STOCK.split(/\n+(?=\d{4}-\d{2}-\d{2} )/).map(collapsed),
    "the engine's PRINT prints stock's directives, alignment aside (w6/m14)",
  );
  const window = await withLedger(
    { "main.bean": LEDGER },
    "main.bean",
    (ledger) => ledger.query("PRINT FROM CLOSE ON 2026-01-03"),
  );
  deepStrictEqual(
    window.rows.length,
    7,
    "the engine's PRINT applies CLOSE ON, as stock (w6/m14)",
  );

  const shell = new LedgerShellService(
    singleFileRepoFactory(LEDGER) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/stock-print", userId: undefined };
  const printed = await shell.queryShell({ ...params, query: "PRINT" });
  deepStrictEqual(printed.table?.types, [{ name: "directive", dtype: "str" }]);
  deepStrictEqual(
    printed.table?.rows.map(([cell]) => collapsed(String(cell))),
    // One row per directive: each starts at a dated line.
    STOCK.split(/\n+(?=\d{4}-\d{2}-\d{2} )/).map(collapsed),
  );
  const text = await shell.queryShellText({ ...params, query: "print;" });
  deepStrictEqual(text.rowCount, 14);
  // As text it is Beancount in stock's layout, blank lines included, with no
  // header, rule or padding (w31-routine/418).
  deepStrictEqual(collapsed(text.text), collapsed(STOCK));
  deepStrictEqual(
    text.text.split("\n").filter((line) => line.endsWith(" ")),
    [],
    "no PRINT text line ends in a space",
  );

  // The engine prints a window as stock does (w6/m14): the rows stock
  // prints, with OPEN ON's summarization entries, and the text laid out as
  // plain PRINT's. This ledger has a pad, so it is queried as written out
  // again, the `pad` line beside the padding transaction.
  for (const [query, rows] of [
    ["PRINT FROM CLOSE ON 2026-01-03", 7],
    ["PRINT FROM OPEN ON 2026-01-04", 15],
    ["PRINT FROM type = 'pad'", 1],
    ["PRINT FROM OPEN ON 2026-01-04 CLOSE ON 2026-01-10", 11],
  ] as const) {
    const windowed = await shell.queryShellText({ ...params, query });
    deepStrictEqual(
      [windowed.rowCount, windowed.text.includes('S "Opening balance for')],
      [rows, query.includes("OPEN ON")],
      `${query} prints ${rows} directives, as stock (w6/m14)`,
    );
    deepStrictEqual(
      windowed.text.split("\n").filter((line) => line.endsWith(" ")),
      [],
      `${query} as text pads no line (w6/m14)`,
    );
  }
  const dated = await shell.queryShell({
    ...params,
    query: "SELECT date, type FROM entries WHERE date < 2026-01-03",
  });
  deepStrictEqual(dated.table?.rows.length, 7);
  console.log(
    "✓ hosted PRINT prints the lot costs, prices, metadata, flags, booking, tolerance, custom values and pad stock prints, with its strings escaped (w31-routine/322), and OPEN ON/CLOSE ON windows as stock (w6/m14); as text it is Beancount in stock's layout, not a padded table (w31-routine/418)",
  );
}
