/**
 * BQL metadata keys in source order on the live engine (w5/1246). The engine's
 * meta is a hash map, so `SELECT date, meta FROM entries WHERE type =
 * 'commodity'` listed GLD's `export, name, price` in another order on every
 * run, and the postings `meta` text likewise, which `commodity_meta(currency)`
 * also reads (w31-routine/435). Stock beanquery and the Journal (w21/778) list
 * them as the file writes them, every time. The shell orders
 * every cell (`bql-meta-order.ts`) before GraphQL, REST and MCP render it.
 * Since 0.25 an entry's and a posting's cell carry `filename` and `lineno`,
 * which lead, as in stock's dict; the file name is the ledger's own path,
 * where stock's is absolute, and `commodity_meta()` still carries neither
 * (w6/m14).
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, notDeepStrictEqual } from "node:assert";
import { withLedger } from "@/foundation/rustledger";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { singleFileRepoFactory } from "./single-file-repo";

const SOURCE = [
  "2000-01-01 commodity USD",
  '  export: "CASH"',
  '  name: "US Dollar"',
  "2004-11-01 commodity GLD",
  '  export: "NYSEARCA:GLD"',
  '  name: "SPDR Gold Trust (ETF)"',
  '  price: "USD:google/NYSEARCA:GLD"',
  "2010-01-01 commodity ACME",
  '  name: "Acme Industrial Corp. (fictional)"',
  '  asset-class: "equity"',
  '  quote: "USD"',
  '  dividend-policy: "quarterly, paid in cash"',
  "2000-01-01 open Assets:Cash",
  "2000-01-01 open Expenses:Office",
  '2026-10-01 * "Supplier" "Paper"',
  '  po: "PO-7"',
  '  invoice: "INV-1"',
  '  due: 2026-11-01',
  "  Expenses:Office  42.00 USD",
  '    step3: "c"',
  '    step1: "a"',
  '    step2: "b"',
  "  Assets:Cash",
  '2026-10-02 * "Supplier" "Ink"',
  '  invoice: "INV-2"',
  '  due: 2026-11-02',
  '  po: "PO-8"',
  "  Expenses:Office  5.00 USD",
  "  Assets:Cash",
  "",
].join("\n");

const COMMODITIES =
  "SELECT date, meta FROM entries WHERE type = 'commodity' ORDER BY date";
const RUNS = 8;

export async function verifyMetaKeyOrder(): Promise<void> {
  // The raw engine still lists the keys in hash order: once every run reads
  // them as written, the shell's ordering may be removable. The invoices'
  // keys, unlike the commodities', are not written A to Z, so a sorting
  // engine does not pass for one that keeps source order.
  const raw = await withLedger({ "main.bean": SOURCE }, "main.bean", (ledger) =>
    Array.from({ length: RUNS }, () =>
      ledger
        .query("SELECT meta FROM entries WHERE type = 'transaction'")
        .rows.map((row) => Object.keys(row[0] as object)),
    ),
  );
  notDeepStrictEqual(
    raw,
    Array.from({ length: RUNS }, () => [
      ["po", "invoice", "due"],
      ["invoice", "due", "po"],
    ]),
    "the raw engine now lists metadata keys as written, so bql-meta-order may be removable (rustledger/rustledger#3232)",
  );

  const shell = new LedgerShellService(
    singleFileRepoFactory(SOURCE) as never,
    {} as never,
  );
  const params = (query: string) => ({
    ledgerId: "synthetic/meta-key-order",
    userId: undefined,
    query,
  });
  // A text table's rows, without its header and padding.
  const rows = (text: string) =>
    text
      .split("\n")
      .slice(2)
      .map((line) => line.trimEnd());
  const runs = [];
  for (let run = 0; run < RUNS; run++) {
    const structured = await shell.queryShell(params(COMMODITIES));
    const text = await shell.queryShellText(params(COMMODITIES));
    const entries = await shell.queryShell(
      params(
        "SELECT narration, meta FROM entries WHERE type = 'transaction' ORDER BY date",
      ),
    );
    const postings = await shell.queryShellText(
      params("SELECT meta AS m FROM postings WHERE number > 0 ORDER BY date LIMIT 1"),
    );
    const commodityMeta = await shell.queryShell(
      params(
        "SELECT name, commodity_meta(name) AS m FROM #commodities WHERE name = 'ACME'",
      ),
    );
    const currencyMeta = await shell.queryShellText(
      params("SELECT currency_meta(name) FROM #commodities WHERE name = 'ACME'"),
    );
    runs.push({
      structured: structured.table?.rows,
      text: rows(text.text),
      entries: entries.table?.rows,
      postings: rows(postings.text),
      commodityMeta: commodityMeta.table?.rows,
      currencyMeta: rows(currencyMeta.text),
    });
  }
  const acme =
    'name: "Acme Industrial Corp. (fictional)", asset-class: "equity", quote: "USD", dividend-policy: "quarterly, paid in cash"';
  deepStrictEqual(
    runs,
    Array.from({ length: RUNS }, () => ({
      structured: [
        ["2000-01-01", "filename=main.bean, lineno=1, export=CASH, name=US Dollar"],
        [
          "2004-11-01",
          "filename=main.bean, lineno=4, export=NYSEARCA:GLD, name=SPDR Gold Trust (ETF), price=USD:google/NYSEARCA:GLD",
        ],
        [
          "2010-01-01",
          "filename=main.bean, lineno=8, name=Acme Industrial Corp. (fictional), asset-class=equity, quote=USD, dividend-policy=quarterly, paid in cash",
        ],
      ],
      text: [
        "2000-01-01  filename=main.bean, lineno=1, export=CASH, name=US Dollar",
        "2004-11-01  filename=main.bean, lineno=4, export=NYSEARCA:GLD, name=SPDR Gold Trust (ETF), price=USD:google/NYSEARCA:GLD",
        "2010-01-01  filename=main.bean, lineno=8, name=Acme Industrial Corp. (fictional), asset-class=equity, quote=USD, dividend-policy=quarterly, paid in cash",
        "",
      ],
      entries: [
        ["Paper", "filename=main.bean, lineno=15, po=PO-7, invoice=INV-1, due=2026-11-01"],
        ["Ink", "filename=main.bean, lineno=24, invoice=INV-2, due=2026-11-02, po=PO-8"],
      ],
      postings: [
        'filename: "main.bean", lineno: 19, step3: "c", step1: "a", step2: "b"',
        "",
      ],
      commodityMeta: [["ACME", acme]],
      currencyMeta: [acme, ""],
    })),
    "every BQL meta cell lists its keys as the source writes them, on every run (w5/1246, w31-routine/435)",
  );
  console.log(
    "✓ BQL meta cells, commodity_meta(currency) included, list their keys as the source writes them, on every run (w5/1246, w31-routine/435)",
  );
}
