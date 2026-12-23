/**
 * A transaction that weighs in two currencies, on the live engine, through
 * the shell the REST, GraphQL and MCP query tools share and the journal
 * service that `listLedgerEntries` and `getEntryContext` read (w31-routine/324).
 * Stock books such a transaction one currency group at a time and lists its
 * postings that way; rustledger 0.24.0 keeps the written order, so a blank
 * equity leg filled in per currency read `Usd, Eur, Equity −USD, Equity −EUR`
 * where `bean-query`, `bea` and Fava read `Usd, Equity −USD, Eur, Equity −EUR`,
 * and the rows, `LIMIT`, `JOURNAL`, the running `balance` and `PRINT`
 * disagreed. The snapshot lists them in stock's order
 * (`stock-posting-order.ts`), and BQL reads its stream.
 *
 * The expected rows are stock `bean-query` 3.2.3's (beanquery 0.2.0) on the
 * same text. Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { withLedger } from "@/foundation/rustledger";
import { singleFileRepoFactory } from "./single-file-repo";

const LEDGER = `option "operating_currency" "USD"
2026-01-01 open Assets:Broker:Vti
2026-01-01 open Assets:Broker:Cash
2026-01-01 open Income:Gains
2026-08-30 open Assets:Qa:Usd
2026-08-30 open Assets:Qa:Eur
2026-08-30 open Equity:Qa

2026-08-30 * "fund"
  Assets:Qa:Usd  100.00 USD
  Assets:Qa:Eur   50.00 EUR
  Equity:Qa

2026-08-31 * "one currency"
  Assets:Qa:Usd  -10.00 USD
  Equity:Qa

2026-09-01 * "lot 1"
  Assets:Broker:Vti  1 VTI {10.00 USD}
  Assets:Broker:Cash
2026-09-02 * "lot 2"
  Assets:Broker:Vti  1 VTI {12.00 USD}
  Assets:Broker:Cash
2026-09-03 * "sale"
  Assets:Broker:Vti  -2 VTI {}
  Assets:Broker:Cash  30.00 USD
  Income:Gains
`;

/** The same exchange under `currency_accounts`, whose legs the engine appends. */
const CURRENCY_ACCOUNTS = `plugin "beancount.plugins.currency_accounts" "Equity:CurrencyAccounts"
2026-01-01 open Assets:Bank:Checking
2026-01-01 open Assets:Eur
2026-01-01 open Equity:Opening
2026-08-29 * "seed"
  Assets:Bank:Checking  500.00 USD
  Equity:Opening
2026-08-30 * "Fx exchange"
  Assets:Bank:Checking  -110.00 USD @ 0.90 EUR
  Assets:Eur   99.00 EUR
`;

const FUND = [
  "Assets:Qa:Usd 100.00 USD",
  "Equity:Qa -100.00 USD",
  "Assets:Qa:Eur 50.00 EUR",
  "Equity:Qa -50.00 EUR",
];

type Posting = {
  account: string;
  units?: { number: string; currency: string } | null;
};
const written = (postings: readonly Posting[]) =>
  postings.map(
    ({ account, units }) => `${account} ${units?.number} ${units?.currency}`,
  );

export async function verifyStockPostingOrder(): Promise<void> {
  // The engine still books the transaction whole and keeps the written order,
  // its blank leg's currencies at its place. Once it lists the groups as stock
  // does, retire stock-posting-order.ts.
  const raw = await withLedger({ "main.bean": LEDGER }, "main.bean", (ledger) =>
    ledger.getDirectives(),
  );
  const fund = raw.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "fund",
  ) as Extract<DirectiveJson, { type: "transaction" }>;
  deepStrictEqual(
    written(fund.postings),
    [
      "Assets:Qa:Usd 100.00 USD",
      "Assets:Qa:Eur 50.00 EUR",
      "Equity:Qa -100.00 USD",
      "Equity:Qa -50.00 EUR",
    ],
    "the engine still lists a two-currency transaction as written, so stock-posting-order.ts is load-bearing",
  );

  const shell = new LedgerShellService(
    singleFileRepoFactory(LEDGER) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/stock-posting-order", userId: undefined };
  const rows = async (query: string) =>
    (await shell.queryShell({ ...params, query })).table?.rows;
  deepStrictEqual(
    await rows(
      "SELECT date, account, position, balance WHERE narration = 'fund'",
    ),
    [
      ["2026-08-30", "Assets:Qa:Usd", "100.00 USD", { USD: "100.00" }],
      ["2026-08-30", "Equity:Qa", "-100.00 USD", {}],
      ["2026-08-30", "Assets:Qa:Eur", "50.00 EUR", { EUR: "50.00" }],
      ["2026-08-30", "Equity:Qa", "-50.00 EUR", {}],
    ],
    "BQL lists the postings and their running balance as bean-query does (w31-routine/324)",
  );
  deepStrictEqual(
    await rows("SELECT account, position WHERE narration = 'fund' LIMIT 2"),
    [
      ["Assets:Qa:Usd", "100.00 USD"],
      ["Equity:Qa", "-100.00 USD"],
    ],
    "LIMIT 2 takes stock's first two postings (w31-routine/324)",
  );
  deepStrictEqual(
    (await rows("JOURNAL 'Qa'"))?.map((row) => [row[4], row[5], row[6]]),
    [
      ["Assets:Qa:Usd", "100.00 USD", { USD: "100.00" }],
      ["Equity:Qa", "-100.00 USD", {}],
      ["Assets:Qa:Eur", "50.00 EUR", { EUR: "50.00" }],
      ["Equity:Qa", "-50.00 EUR", {}],
      ["Assets:Qa:Usd", "-10.00 USD", { USD: "-10.00" }],
      ["Equity:Qa", "10.00 USD", {}],
    ],
    "JOURNAL lists the postings as bean-query does (w31-routine/324)",
  );
  const text = await shell.queryShellText({
    ...params,
    query: "SELECT account, position WHERE narration = 'fund'",
  });
  deepStrictEqual(
    text.text
      .split("\n")
      .flatMap((line) => line.match(/(?:Assets|Equity):Qa\S*/u) ?? []),
    ["Assets:Qa:Usd", "Equity:Qa", "Assets:Qa:Eur", "Equity:Qa"],
    "the text answer GraphQL serves lists stock's order (w31-routine/324)",
  );
  const printed = (await rows("PRINT"))?.find(([cell]) =>
    String(cell).includes('"fund"'),
  );
  deepStrictEqual(
    String(printed?.[0])
      .split("\n")
      .slice(1, 5)
      .map((line) => line.trim().replace(/\s+/gu, " ")),
    FUND,
    "PRINT writes stock's order (w31-routine/324)",
  );
  // A one-currency transaction and a sale across two lots read as written.
  deepStrictEqual(
    await rows(
      "SELECT narration, account, position WHERE narration = 'one currency' OR narration = 'sale'",
    ),
    [
      ["one currency", "Assets:Qa:Usd", "-10.00 USD"],
      ["one currency", "Equity:Qa", "10.00 USD"],
      ["sale", "Assets:Broker:Vti", "-1 VTI {10.00 USD, 2026-09-01}"],
      ["sale", "Assets:Broker:Vti", "-1 VTI {12.00 USD, 2026-09-02}"],
      ["sale", "Assets:Broker:Cash", "30.00 USD"],
      ["sale", "Income:Gains", "-8.00 USD"],
    ],
    "a one-currency transaction and a FIFO sale read as before (w31-routine/324)",
  );

  // The journal `listLedgerEntries` reads and the Entry Context.
  const journal = new LedgerJournalService(
    singleFileRepoFactory(LEDGER) as never,
    {} as never,
  );
  const entry = (
    (await journal.getJournal({ ...params, query: { limit: 100 } as never }))
      .data as unknown as Array<{
      narration?: string;
      entry_hash: string;
      postings?: Posting[];
    }>
  ).find((row) => row.narration === "fund");
  deepStrictEqual(
    written(entry?.postings ?? []),
    FUND,
    "the journal lists stock's order (w31-routine/324)",
  );
  const context = await journal.getContext({
    ...params,
    entryHash: entry!.entry_hash,
  });
  deepStrictEqual(
    written((context.entry as { postings: Posting[] }).postings),
    FUND,
    "the Entry Context lists stock's order (w31-routine/324)",
  );
  deepStrictEqual(
    context.slice.split("\n").slice(1),
    ["  Assets:Qa:Usd  100.00 USD", "  Assets:Qa:Eur   50.00 EUR", "  Equity:Qa"],
    "the Entry Context opens the text as written (w31-routine/324)",
  );

  // Under currency_accounts, the exchange the plugin rewrites reads as before.
  const exchange = await new LedgerShellService(
    singleFileRepoFactory(CURRENCY_ACCOUNTS) as never,
    {} as never,
  ).queryShell({
    ...params,
    ledgerId: "synthetic/stock-posting-order-currency-accounts",
    query: "SELECT account, position WHERE narration = 'Fx exchange'",
  });
  // The engine's order, legs last in the order of their currencies since
  // 0.25 (w6/m14); stock lists each leg after its group (Checking, USD leg,
  // Eur, EUR leg), which withStockPostingOrder leaves to a later change.
  deepStrictEqual(
    exchange.table?.rows,
    [
      ["Assets:Bank:Checking", "-110.00 USD"],
      ["Assets:Eur", "99.00 EUR"],
      ["Equity:CurrencyAccounts:USD", "110.00 USD"],
      ["Equity:CurrencyAccounts:EUR", "-99.00 EUR"],
    ],
    "a transaction currency_accounts rewrites reads as before (w31-routine/313)",
  );
  console.log(
    "✓ a transaction in two currencies lists its postings one currency group at a time, as stock does, in BQL, JOURNAL, PRINT, the journal and Entry Context (w31-routine/324)",
  );
}
