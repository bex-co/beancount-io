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
 * type (w31-routine/418). The engine also ignored `FROM OPEN ON` and `FROM CLOSE ON` and
 * printed the whole ledger, so the shell refuses them.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, rejects } from "node:assert";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { withLedger } from "@/foundation/rustledger";
import { BadUserInputError } from "@/shared/errors";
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
  // The engine's own PRINT still drops the lot cost, the price, metadata and
  // the custom values. Once it keeps them, retire stock-print.ts (w6/016).
  const raw = await withLedger({ "main.bean": LEDGER }, "main.bean", (ledger) =>
    ledger.query("PRINT"),
  );
  deepStrictEqual(
    raw.rows.find(([cell]) => String(cell).includes('"Buy"')),
    ['2026-01-03 * "Buy"\n  Assets:Broker  10 VTI\n  Equity:Opening  -1500.00 USD\n'],
    "the engine's PRINT still drops a lot cost, so stock-print.ts is load-bearing",
  );
  const window = await withLedger(
    { "main.bean": LEDGER },
    "main.bean",
    (ledger) => ledger.query("PRINT FROM CLOSE ON 2026-01-03"),
  );
  deepStrictEqual(
    window.rows.length,
    raw.rows.length,
    "the engine's PRINT still ignores CLOSE ON, so print-from-guard.ts refuses it",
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

  for (const [query, clause] of [
    ["PRINT FROM CLOSE ON 2026-01-03", "CLOSE ON"],
    ["PRINT FROM OPEN ON 2026-01-04", "OPEN ON"],
    ["PRINT FROM OPEN ON 2026-01-04 CLOSE ON 2026-01-10", "OPEN ON … CLOSE ON"],
  ] as const) {
    const refused = {
      name: BadUserInputError.name,
      message: new RegExp(
        `does not apply PRINT FROM ${clause}: .*plain PRINT .*SELECT … FROM entries WHERE date`,
      ),
    };
    await rejects(() => shell.queryShell({ ...params, query }), refused);
    await rejects(() => shell.queryShellText({ ...params, query }), refused);
  }
  // The alternative the refusal names runs.
  const dated = await shell.queryShell({
    ...params,
    query: "SELECT date, type FROM entries WHERE date < 2026-01-03",
  });
  deepStrictEqual(dated.table?.rows.length, 7);
  console.log(
    "✓ hosted PRINT prints the lot costs, prices, metadata, flags, booking, tolerance, custom values and pad stock prints, with its strings escaped, and refuses OPEN ON/CLOSE ON windows (w31-routine/322); as text it is Beancount in stock's layout, not a padded table (w31-routine/418)",
  );
}
