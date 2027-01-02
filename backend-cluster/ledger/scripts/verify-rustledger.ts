/**
 * Live verification of the `@rustledger/wasm` engine through the real runtime
 * loader (the same path production uses). Run with:
 *
 *   yarn ts-node -r tsconfig-paths/register --transpile-only scripts/verify-rustledger.ts
 *
 * Runs every check in `CHECKS`, in order. A failed assertion ends only its own
 * check; the failed checks are named, with their errors, at the end, and the
 * script exits 1. After a WASM trap or a stack overflow the run stops and says
 * how many checks did not run, because a trapped engine instance fails every
 * later one. Checks must not depend on each other, and each covers one
 * subject: a failure hides the assertions after it in the same check. This is
 * NOT a jest test — the live WASM path needs `--experimental-vm-modules` under
 * jest, so the fast unit tests cover only the pure mappers and this script
 * covers the end-to-end engine.
 */
import { deepStrictEqual, rejects } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  BeancountError,
  CellValue,
  FileMap,
} from "@rustledger/wasm";
import {
  buildEntryIdMap,
  collectAttributes,
  closeRustledgerWorkerPool,
  collectDocuments,
  countDirectives,
  countLedgerDirectives,
  countLedgerDirectivesInProcess,
  createBookedBlockParser,
  entriesCountPerType,
  entrySliceScan,
  findEntrySliceWithFullLedger,
  formatSource,
  getDirectiveSourceId,
  getRustledgerVersion,
  hashEntry,
  parseLedgerFiles,
  parseLedgerFilesInProcess,
  queryLedgerFiles,
  queryLedgerFilesResult,
  RustledgerWorkerPool,
  serializeDirective,
  withLedger,
} from "@/foundation/rustledger";
import {
  queryResultToShellResult,
  queryResultToText,
} from "@/features/ledger/service/ledger-shell-mappers";
import { stripBqlBlockComments } from "@/features/ledger/service/bql-comments";
import {
  bqlComplexityRefusal,
  MAX_NESTED_SELECTS,
} from "@/features/ledger/service/bql-complexity";
import { foldBqlWhitespace } from "@/features/ledger/service/bql-whitespace";
import { nestedSelects } from "@/foundation/rustledger/__tests__/long-queries";
import {
  extractSelectAliasHeads,
  extractSelectAliases,
} from "@/features/ledger/service/bql-select-aliases";
import { stripBqlStatementTerminator } from "@/features/ledger/service/bql-terminator";
import { unquoteBqlFromTables } from "@/features/ledger/service/bql-from-quotes";
import {
  LedgerShellService,
  normalizeBqlQueryForEngine,
} from "@/features/ledger/service/ledger-shell-service";
import { UNDECODABLE_SOURCE } from "@/foundation/rustledger/file-map-loader";
import { filterDirectives } from "@/foundation/rustledger/directive-filter";
import {
  loadRustledger,
} from "@/foundation/rustledger/loader";
import { engineInstanceHealthy } from "@/foundation/rustledger/engine-health";
import { type Check, runChecks } from "./run-checks";
import { verifyKeptBehaviour } from "./kept-behaviour";
import { fileMapRepoFactory, singleFileRepoFactory } from "./single-file-repo";
import { verifyReportOracle } from "./bql-oracle/replay-report-oracle";
import { verifyServedBql } from "./served-bql/replay-served-bql";
import { verifyJournalRoundTrip } from "./journal-round-trip";
import { checkTransactionBalance } from "@/features/ledger/utils/transaction-balance";
import {
  scanInferredToleranceDefaults,
  scanInferToleranceFromCost,
  scanToleranceMultiplier,
} from "@/foundation/rustledger/tolerance-options";
import { formatCellValue } from "@/foundation/rustledger/mappers";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { verifyBatchDeleteScale } from "./batch-delete-scale";
import { verifyRefusedLineScale } from "./refused-line-scale";
import {
  verifyRepeatedDocumentsRoots,
  verifyRepeatedPluginLines,
} from "./repeated-declarations";
import { verifyWorkerHeapLimit } from "./worker-heap-limit";
import {
  committingRepo,
  verifyDocumentEntryMove,
  verifyDuplicateTwinEntryMove,
  verifyEntryMove,
  verifyEntryMoveWithKnownError,
  verifyGlobCoveredEntryMove,
  verifyMoveIntoOpenPushScopes,
  verifyOwnKeyUnderPushmeta,
  verifyPushmetaOnTransactionsAlone,
  verifyScopedEntryMove,
} from "./entry-move";
import { verifyBulkEntriesOpenPushScopes } from "./bulk-entries-push-scopes";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { verifyBalanceResiduals } from "./balance-residual";
import { verifyKnownLotErrors } from "./known-lot-errors";
import { verifyCurrencyAccountDirectives } from "./currency-account-directives";
import {
  verifyEditErrorLines,
  verifyProjectedEditLines,
} from "./edit-error-lines";
import { verifyProjectedDocuments } from "./projected-documents";
import { verifyDiscoveredDocumentContext } from "./discovered-document-context";
import { verifyPluginEntryContext } from "./plugin-entry-context";
import { verifyIncludeDepth } from "./include-depth";
import { verifyObjectMemberFileNames } from "./object-member-file-names";
import { verifyByteOrderMark } from "./byte-order-mark";
import { verifySlashDatedEntries } from "./slash-dated-entries";
import { verifyServedCrlfSource } from "./served-crlf-source";
import { verifyEditToNoEntry } from "./edit-to-no-entry";
import { verifyStrayCarriageReturns } from "./stray-carriage-returns";
import {
  verifyTrailingCommentSeparators,
} from "./commented-line-separators";
import { verifyPostingComments } from "./posting-comments";
import { verifyCrossFileTwinSources } from "./cross-file-twin-sources";
import { verifyMetaKeyOrder } from "./meta-key-order";
import { verifyOrphanedBudget } from "./orphaned-budget";
import { verifyTradingOrder } from "./trading-order";
import { verifyUnnamedLots } from "./unnamed-lots";
import { verifyUndatedMoves } from "./undated-moves";
import { verifyUntakenGains } from "./untaken-gains";
import { verifyUnheldLots } from "./unheld-lots";
import { verifyLateLots } from "./late-lots";
import { verifyStrandedLots } from "./stranded-lots";
import { verifyRoundedAmounts } from "./rounded-amounts";
import { verifySelfPrices } from "./self-prices";
import { verifyStatedPrices } from "./stated-prices";
import {
  verifySpoiledBalances,
  verifyStatementBalances,
} from "./statement-balances";
import { verifyStockDates } from "./stock-dates";
import { verifyNoneLotDates } from "./none-lot-dates";
import { verifyNoneImplicitPrices } from "./none-implicit-prices";
import { verifyCrossFileFeedPrices } from "./cross-file-feed-prices";
import { verifyCustomStringEscapes } from "./custom-string-escapes";
import { verifyFuturesCurrencies } from "./futures-currencies";
import { verifyStackedSigns } from "./stacked-signs";
import { verifyStockQuotients } from "./stock-quotients";
import { verifyCustomExpressions } from "./custom-expressions";
import { verifyStarColumns } from "./star-columns";
import { verifyRowWork } from "./row-work";
import { verifyStringOutput } from "./string-output";
import {
  verifyPadToleranceMultiplier,
} from "./pad-tolerance-multiplier";
import { verifyPadVerdicts } from "./pad-verdicts";
import { verifyFiscalYearEndUnreadable } from "./fiscal-year-end-unreadable";
import { verifyAccountJournalIncludeChildren } from "./account-journal-include-children";
import { verifyAccountJournalRegister } from "./account-journal-register";
import { verifyLookupCostAndPrice } from "./lookup-cost-price";
import { verifyFavaOptionValueTypes } from "./fava-option-value-types";
import { verifyCloseTreeDroppedCloses } from "./close-tree-dropped-closes";
import { verifySplitTotalPrices } from "./split-total-prices";
import { verifySellGainsRoots } from "./sell-gains-roots";
import { verifyWildcardTolerance } from "./wildcard-tolerance";
import { verifyLastEntryLinks } from "./last-entry-links";
import { BadUserInputError, } from "@/shared/errors";
import {
  DirectiveType,
  type SerializableTreeNodePublic,
} from "@/foundation/ledger-api-types";
import {
  accountBalanceSeries,
  accountHierarchy,
  bookedCostPerUnit,
  buildPriceMap,
  entryInputToText,
} from "@/foundation/rustledger";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
  console.log(`✓ ${message}`);
}

/**
 * w31-routine/494: `balances.discrepancy` through wildcard, DISTINCT, and
 * subquery shapes on the live engine. The raw engine leaves `discrepancy` NULL
 * on failing balance assertions; the shell must either fill every discrepancy
 * column accurately or refuse with `BAD_USER_INPUT` naming the supported form,
 * while leaving non-discrepancy `#balances` subqueries alone.
 */
async function verifyBalancesDiscrepancy(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Bank:Checking USD",
    "2026-01-01 open Equity:Opening USD",
    '2026-01-02 * "Opening"',
    "  Assets:Bank:Checking 2970.00 USD",
    "  Equity:Opening -2970.00 USD",
    "2026-01-07 balance Assets:Bank:Checking 99999.00 USD",
    "2026-01-08 balance Assets:Bank:Checking 2970.00 USD",
    "",
  ].join("\n");
  const raw = await withLedger({ "main.bean": source }, "main.bean", (ledger) =>
    ledger.query("SELECT * FROM #balances ORDER BY date"),
  );
  // Since 0.25 the engine fills discrepancy as stock does, in every shape
  // below, so the service's fill and refusals may be removable (w6/m14).
  deepStrictEqual(
    raw.rows.map((row) => row[4]),
    [{ number: "-97029.00", currency: "USD" }, null],
    "the raw engine fills balances.discrepancy on a failing assertion as stock does",
  );

  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/balances-discrepancy", userId: undefined };
  const rowsOf = async (query: string) =>
    (await shell.queryShell({ ...params, query })).table?.rows;
  const diff = { USD: "-97029.00" };
  const failing = [
    "2026-01-07",
    "Assets:Bank:Checking",
    { USD: "99999.00" },
    null,
    diff,
  ];
  const passing = [
    "2026-01-08",
    "Assets:Bank:Checking",
    { USD: "2970.00" },
    null,
    null,
  ];

  // Control and multi-item wildcard projections fill every discrepancy column.
  deepStrictEqual(
    await rowsOf("SELECT * FROM #balances ORDER BY date"),
    [failing, passing],
    "SELECT * FROM #balances fills discrepancy",
  );
  deepStrictEqual(
    await rowsOf("SELECT *, date FROM #balances ORDER BY date"),
    [
      [...failing, "2026-01-07"],
      [...passing, "2026-01-08"],
    ],
    "SELECT *, date FROM #balances fills discrepancy",
  );
  deepStrictEqual(
    await rowsOf("SELECT date, * FROM #balances ORDER BY date"),
    [
      ["2026-01-07", ...failing],
      ["2026-01-08", ...passing],
    ],
    "SELECT date, * FROM #balances fills discrepancy",
  );
  deepStrictEqual(
    await rowsOf("SELECT *, discrepancy FROM #balances ORDER BY date"),
    [
      [...failing, diff],
      [...passing, null],
    ],
    "SELECT *, discrepancy FROM #balances fills both discrepancy columns without touching account",
  );
  deepStrictEqual(
    await rowsOf("SELECT 1 AS date, * FROM #balances ORDER BY date"),
    [
      [1, ...failing],
      [1, ...passing],
    ],
    "SELECT 1 AS date, * FROM #balances looks up keys from hidden columns, not the aliased literal",
  );

  // Refused shapes: never silently return discrepancy: null.
  const refused = {
    name: BadUserInputError.name,
    message:
      /balances\.discrepancy cannot be used here.*SELECT date, account, amount, discrepancy FROM balances/,
  };
  for (const query of [
    "SELECT DISTINCT * FROM #balances ORDER BY date",
    "SELECT DISTINCT *, date FROM #balances ORDER BY date",
    "SELECT * FROM #balances ORDER BY 5",
    "SELECT *, date FROM #balances ORDER BY 5",
    "SELECT *, date FROM #balances ORDER BY 7",
    "SELECT * FROM (SELECT * FROM #balances) ORDER BY date",
    "SELECT date, discrepancy FROM (SELECT * FROM #balances) ORDER BY date",
    "SELECT date, d FROM (SELECT date, discrepancy AS d FROM #balances) ORDER BY date",
    "SELECT * FROM (SELECT * FROM (SELECT * FROM #balances)) ORDER BY date",
    "SELECT date FROM (SELECT date, account FROM #balances WHERE discrepancy IS NULL)",
    "SELECT discrepancy.number FROM #balances",
  ]) {
    await rejects(() => shell.queryShell({ ...params, query }), refused);
    await rejects(() => shell.queryShellText({ ...params, query }), refused);
  }

  // Passing controls: non-discrepancy #balances queries and subqueries stay green.
  const expectedDates = [
    ["2026-01-07", "Assets:Bank:Checking"],
    ["2026-01-08", "Assets:Bank:Checking"],
  ];
  for (const query of [
    "SELECT date, account FROM (SELECT date, account FROM #balances) ORDER BY date",
    "SELECT date, account FROM (SELECT * FROM #balances) ORDER BY date",
    "SELECT * FROM (SELECT date, account FROM #balances) ORDER BY date",
    "SELECT DISTINCT date, account FROM #balances ORDER BY date",
  ]) {
    deepStrictEqual(await rowsOf(query), expectedDates, query);
  }
  deepStrictEqual(
    await rowsOf("SELECT count(*) FROM (SELECT * FROM #balances)"),
    [[2]],
    "SELECT count(*) FROM (SELECT * FROM #balances) never reads discrepancy",
  );
  console.log(
    "✓ balances.discrepancy fills multi-item wildcards and refuses DISTINCT * and #balances subqueries reading discrepancy (w31-routine/494)",
  );
}

/**
 * Every directive kind a `PRINT` predicate has to judge, and a transfer that
 * carries two lots (w6/016). `PRINT_KINDS` is stock beanquery 0.2.0's `PRINT`
 * of it, one item per directive.
 */
const PRINT_KINDS_LEDGER = `option "operating_currency" "USD"

2026-01-01 commodity BTC
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Exchange BTC
2026-01-01 open Assets:Wallet BTC
2026-01-01 open Equity:Opening
2026-01-02 * "Fund the bank"
  Assets:Bank     20000.00 USD
  Equity:Opening
2026-02-10 * "Buy BTC"
  Assets:Exchange       0.08 BTC {94384.59 USD}
  Assets:Bank
2026-03-10 * "Buy more BTC"
  Assets:Exchange       0.02 BTC {105000.00 USD}
  Assets:Bank
2026-03-31 event "location" "Oakland"
2026-04-05 * "Withdraw BTC to wallet"
  Assets:Exchange      -0.08 BTC {94384.59 USD, 2026-02-10}
  Assets:Exchange      -0.02 BTC {105000.00 USD, 2026-03-10}
  Assets:Wallet         0.08 BTC {94384.59 USD, 2026-02-10}
  Assets:Wallet         0.02 BTC {105000.00 USD, 2026-03-10}
2026-04-30 price BTC 110000.00 USD
2026-05-01 balance Assets:Wallet  0.10 BTC
`;
const PRINT_KINDS = {
  opens: [
    "2026-01-01 open Assets:Bank USD",
    "2026-01-01 open Assets:Exchange BTC",
    "2026-01-01 open Assets:Wallet BTC",
    "2026-01-01 open Equity:Opening",
  ],
  commodity: "2026-01-01 commodity BTC",
  funding:
    '2026-01-02 * "Fund the bank"\n  Assets:Bank 20000.00 USD\n  Equity:Opening -20000.00 USD',
  buys: [
    '2026-02-10 * "Buy BTC"\n  Assets:Exchange 0.08 BTC {94384.59 USD, 2026-02-10}\n  Assets:Bank -7550.7672 USD',
    '2026-03-10 * "Buy more BTC"\n  Assets:Exchange 0.02 BTC {105000.00 USD, 2026-03-10}\n  Assets:Bank -2100.0000 USD',
  ],
  event: '2026-03-31 event "location" "Oakland"',
  transfer:
    '2026-04-05 * "Withdraw BTC to wallet"\n  Assets:Exchange -0.08 BTC {94384.59 USD, 2026-02-10}\n  Assets:Exchange -0.02 BTC {105000.00 USD, 2026-03-10}\n  Assets:Wallet 0.08 BTC {94384.59 USD, 2026-02-10}\n  Assets:Wallet 0.02 BTC {105000.00 USD, 2026-03-10}',
  price: "2026-04-30 price BTC 110000.00 USD",
  balance: "2026-05-01 balance Assets:Wallet 0.10 BTC",
};

/** `yarn compare:bql-oracle` compares this fixture with stock's answers. */
async function verifyFilteredPrint(): Promise<void> {
  const source = readFileSync(
    join(__dirname, "bql-oracle/fixtures/print-from.bean"),
    "utf8",
  );
  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/print-from", userId: undefined };
  // 0.24 applied a PRINT filter to transactions only (w5/1201) and no window
  // at all (w31-routine/322), so the shell refused both. Since 0.25 the engine
  // prints what stock prints (w6/016, w6/m14). `STOCK` is stock beanquery
  // 0.2.0's text; the engine writes one space where stock aligns a column.
  const collapse = (text: string) =>
    text.replace(/(\S) {2,}/g, "$1 ").replace(/^\n+/, "");
  for (const [query, stock] of [
    [
      "PRINT FROM payee ~ 'BLUE'",
      '\n2026-07-20 * "BLUE BOTTLE" "July coffee"\n  Expenses:Travel   4.00 USD\n  Assets:Cash      -4.00 USD\n',
    ],
    [
      "PRINT FROM year = 2026 AND month = 8",
      '\n2026-08-20 * "CITY BUS" "August fare"\n  Expenses:Travel   2.50 USD\n  Assets:Cash      -2.50 USD\n\n2026-08-29 balance Assets:Cash                                     -6.50 USD\n',
    ],
    [
      "PRINT FROM CLOSE ON 2026-08-01",
      '2026-01-01 open Assets:Cash                                     USD\n2026-01-01 open Expenses:Travel                                 USD\n\n2026-07-10 price CAD                                  0.73 USD\n\n2026-07-20 * "BLUE BOTTLE" "July coffee"\n  Expenses:Travel   4.00 USD\n  Assets:Cash      -4.00 USD\n',
    ],
  ] as const) {
    const printed = await shell.queryShellText({ ...params, query });
    deepStrictEqual(
      collapse(printed.text),
      collapse(stock),
      `${query} prints stock's directives (w6/m14)`,
    );
  }
  const raw = await withLedger({ "main.bean": source }, "main.bean", (ledger) =>
    ledger.query("PRINT"),
  );
  const hosted = await shell.queryShellText({ ...params, query: "PRINT" });
  deepStrictEqual(hosted.rowCount, raw.rows.length);
  deepStrictEqual(raw.errors, []);

  // 0.24 judged transactions only, so `FROM FALSE` printed every other
  // directive, and wrote a posting without its lot cost (w6/016).
  const kinds = new LedgerShellService(
    singleFileRepoFactory(PRINT_KINDS_LEDGER) as never,
    {} as never,
  );
  const { opens, commodity, funding, buys, event, transfer, price, balance } =
    PRINT_KINDS;
  for (const [query, stock] of [
    ["PRINT FROM FALSE", []],
    ["PRINT FROM type = 'balance'", [balance]],
    ["PRINT FROM date >= 2026-04-30", [price, balance]],
    ["PRINT FROM has_account('Wallet')", [opens[2], transfer, balance]],
    ["PRINT FROM narration = 'Withdraw BTC to wallet'", [transfer]],
    [
      "PRINT",
      [...opens, commodity, funding, ...buys, event, transfer, price, balance],
    ],
  ] as const) {
    const printed = await kinds.queryShell({ ...params, query });
    deepStrictEqual(
      printed.table?.rows.map(([cell]) => collapse(String(cell)).trimEnd()),
      stock,
      `${query} prints stock's directives, lot costs included (w6/016)`,
    );
    const text = await kinds.queryShellText({ ...params, query });
    deepStrictEqual(text.rowCount, stock.length);
  }
  console.log(
    "✓ hosted PRINT FROM prints stock's directives for a predicate and a window (w6/m14), judging every directive kind and keeping lot costs (w6/016)",
  );
}

/**
 * BQL arithmetic prints Python `Decimal`'s 28 significant digits in the text
 * table as well, the digits `yarn compare:bql-oracle` compares in the
 * structured result: the engine's own quotient carries 29 (w31-routine/117).
 */
async function verifyDecimalContextText(): Promise<void> {
  const source = readFileSync(
    join(__dirname, "bql-oracle/fixtures/main.bean"),
    "utf8",
  );
  const query =
    "SELECT number / 3 AS third WHERE account = 'Assets:Bank:Checking' LIMIT 2";
  const raw = await withLedger({ "main.bean": source }, "main.bean", (ledger) =>
    ledger.query(query),
  );
  deepStrictEqual(raw.rows[0], ["333.33333333333333333333333333"]);
  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const { text } = await shell.queryShellText({
    ledgerId: "synthetic/bql-oracle",
    userId: undefined,
    query,
  });
  deepStrictEqual(
    text.split("\n").slice(2, 4).map((line) => line.trim()),
    ["333.3333333333333333333333333", "-266.6666666666666666666666667"],
  );
  console.log(
    "✓ a BQL quotient prints 28 significant digits in the text table, not the engine's 29",
  );
}

async function verifyStoredQueries(): Promise<void> {
  const query = "SELECT ACCOUNT AS cash WHERE account ~ 'Cash';";
  const source = `2026-01-01 open Assets:Cash USD
2026-01-01 open Equity:Opening-Balances USD
2026-01-02 * "Opening"
  Assets:Cash 12.00 USD
  Equity:Opening-Balances -12.00 USD
include "stored.bean"
`;
  const storedName = String.raw`cash "on hand" \ USD`;
  const stored = `2026-01-03 query "qa-cash" ${JSON.stringify(query)}
2026-01-04 query ${JSON.stringify(storedName)} ${JSON.stringify(query)}
2026-01-05 query "qa-cash" "SELECT 0"
2026-01-05 query "print ledger" "PRINT"
2026-01-05 query "invalid" "SELECT account WHERE )"
`;
  const shell = new LedgerShellService(
    fileMapRepoFactory({ "main.bean": source, "stored.bean": stored }) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/stored-queries", userId: undefined };
  const direct = await shell.queryShell({ ...params, query });
  deepStrictEqual(direct.table?.rows, [["Assets:Cash"]]);
  for (const command of ["run qa-cash", ".run qa-cash", `RUN ${JSON.stringify(storedName)}`]) {
    deepStrictEqual(await shell.queryShell({ ...params, query: command }), direct);
  }
  deepStrictEqual(
    await shell.queryShellText({ ...params, query: 'run "print ledger"' }),
    await shell.queryShellText({ ...params, query: "PRINT" }),
  );
  await rejects(() => shell.queryShell({ ...params, query: "run invalid" }), {
    name: BadUserInputError.name,
    message: /Invalid BQL query:.*syntax error/,
  });
  console.log("✓ named queries from an included Beancount file use the ordinary BQL and PRINT paths");
}

/**
 * w31-routine/143: the engine answers `getprice`, and `convert` of an amount or of
 * units without cost, through one hop via a third currency, where stock
 * beanquery 0.2.0 reads only the pair or its inverse (NULL, and `11 VTI`
 * unconverted). The README's "BQL
 * `getprice()` and `convert()` chain through a third currency" and the
 * `runBqlQuery` description state the difference. The chained checks fail
 * once an engine bump stops chaining: then pin the stock answers here and drop
 * the documented difference.
 */
async function verifyChainedPriceLookup(): Promise<void> {
  const source = `option "operating_currency" "USD"

2026-01-01 open Assets:Broker VTI
2026-01-01 open Assets:Cash USD

2026-08-01 * "Buy"
  Assets:Broker  10 VTI {100.00 USD}
  Assets:Cash  -1000.00 USD

2026-08-10 * "Buy"
  Assets:Broker  1 VTI {110.00 USD}
  Assets:Cash  -110.00 USD

2026-08-15 price VTI 125.00 USD
2026-08-20 price EUR 1.20 USD
`;
  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const rows = async (query: string) =>
    (
      await shell.queryShell({
        ledgerId: "synthetic/chained-price",
        userId: undefined,
        query,
      })
    ).table?.rows;
  const eur = (number: string) => ({ EUR: number });

  deepStrictEqual(
    await rows(
      "SELECT getprice('VTI', 'EUR') AS p, getprice('EUR', 'VTI') AS q LIMIT 1",
    ),
    [["104.1666666666666666666666667", "0.00960"]],
    "getprice still chains VTI→USD→EUR (stock: NULL, NULL)",
  );
  deepStrictEqual(
    await rows(
      "SELECT account, convert(units(sum(position)), 'EUR') AS e WHERE account ~ 'Broker' GROUP BY account",
    ),
    [["Assets:Broker", eur("1145.833333333333333333333333")]],
    "convert of an inventory without cost still chains (stock: 11 VTI)",
  );
  deepStrictEqual(
    await rows(
      "SELECT convert(units(position), 'EUR', 2026-08-25) AS e WHERE account ~ 'Broker'",
    ),
    [
      [eur("1041.666666666666666666666667")],
      [eur("104.1666666666666666666666667")],
    ],
    "convert of an amount still chains (stock: 10 VTI, 1 VTI)",
  );
  console.log(
    "✓ hosted getprice and convert still chain through a third currency (w31-routine/143)",
  );

  deepStrictEqual(
    await rows(
      "SELECT getprice('USD', 'EUR') AS a, getprice('EUR', 'EUR') AS b, getprice('GBP', 'EUR') AS c LIMIT 1",
    ),
    [["0.8333333333333333333333333333", "1", null]],
    "an inverted pair, the same currency and an unpriced one agree with stock",
  );
  deepStrictEqual(
    await rows("SELECT convert(position, 'EUR') AS e WHERE account ~ 'Broker'"),
    [
      [eur("1041.666666666666666666666667")],
      [eur("104.1666666666666666666666667")],
    ],
    "a lot at cost whose cost currency is the only route agrees with stock",
  );
  deepStrictEqual(
    await rows("SELECT currency, amount FROM #prices"),
    [
      ["VTI", { USD: "125.00" }],
      ["EUR", { USD: "1.20" }],
    ],
    "#prices lists only the recorded pairs, the check the README names",
  );
  console.log(
    "✓ getprice and convert agree with stock where the pair or its inverse answers",
  );
}

async function verifyPostingCostFilters(): Promise<void> {
  const source = `2026-01-01 open Assets:Broker ITOT
2026-01-01 open Assets:Cash USD

2026-03-19 * "Per-unit lot"
  Assets:Broker  10 ITOT {74.93 USD}
  Assets:Cash  -749.30 USD

2026-03-20 * "Total-cost lot"
  Assets:Broker  10 ITOT {{749.30 USD}}
  Assets:Cash  -749.30 USD

2026-03-21 * "Compound cost lot"
  Assets:Broker  10 ITOT {69.93 # 50 USD}
  Assets:Cash  -749.30 USD
`;
  const files = { "main.bean": source };
  const snapshot = await parseLedgerFiles(files, "main.bean");
  deepStrictEqual(snapshot.errors, []);
  const journal = new LedgerJournalService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  for (const [filter, total] of [
    ["any(cost>70)", 3],
    ["any(cost=74.93)", 3],
    ["any(units>5 cost>60)", 3],
    ['any(cost:"USD")', 3],
    ["any(cost>80)", 0],
  ] as const) {
    const result = await journal.getJournal({
      ledgerId: "synthetic/posting-cost",
      userId: undefined,
      query: { filter },
    });
    deepStrictEqual(result.total, total, filter);
  }
  console.log(
    "✓ Journal cost comparisons use the booked per-unit cost for all lot forms",
  );

  // A text search reads the lot: the sale the engine books from a labelled
  // lot carries its label, as Fava 1.31 finds it (w31-routine/277).
  const labelled = `2026-01-01 open Assets:Broker:Stocks AAPL "FIFO"
2026-01-01 open Assets:Broker:Cash USD
2026-01-01 open Assets:Bank:Checking USD
2026-01-01 open Income:Gains USD

2026-01-08 * "Broker" "Buy AAPL"
  Assets:Broker:Stocks   10 AAPL {150.00 USD, "lot-a"}
  Assets:Bank:Checking  -1500.00 USD

2026-01-12 * "Broker" "Sell AAPL"
  Assets:Broker:Stocks   -4 AAPL {150.00 USD} @ 170.00 USD
  Assets:Broker:Cash   680.00 USD
  Income:Gains   -80.00 USD
`;
  const lots = new LedgerJournalService(
    singleFileRepoFactory(labelled) as never,
    {} as never,
  );
  for (const [filter, total] of [
    ['any(cost:"lot-a")', 2],
    ["any(cost:lot-a)", 2],
    ['any(cost:"150")', 2],
    ['postings:"lot-a"', 2],
    ['any(cost:"object")', 0],
    ['postings:"object"', 0],
    ["-any(cost:lot-a)", 4],
    ['any(cost:"USD")', 2],
    ["any(cost>100)", 2],
  ] as const) {
    const result = await lots.getJournal({
      ledgerId: "synthetic/cost-label",
      userId: undefined,
      query: { filter },
    });
    deepStrictEqual(result.total, total, filter);
  }
  console.log(
    "✓ A cost: search reads the booked lot's number, date and label (w31-routine/277)",
  );
}

async function verifySourceLocationFilters(): Promise<void> {
  const files = {
    "main.bean": `plugin "fava.plugins.forecast"
include "transactions/*.bean"
2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening USD
2026-01-02 pad Assets:Cash Equity:Opening
2026-01-03 balance Assets:Cash 100 USD
2026-01-04 * "Main"
  Expenses:Food 1 USD
  Assets:Cash
`,
    "transactions/forecast.bean": `2026-02-05 # "Projected rent [MONTHLY REPEAT 3 TIMES]"
  Expenses:Food 20 USD
  Assets:Cash -20 USD
`,
    "transactions/payments.bean": `; Imported payments

2026-01-05 * "Payment"
  Expenses:Food 10 USD
    invoice: "one"
  Assets:Cash
`,
  };
  const journal = new LedgerJournalService(
    fileMapRepoFactory(files) as never,
    {} as never,
  );
  const count = async (filter: string) =>
    (await journal.getJournal({
      ledgerId: "synthetic/source-locations",
      userId: undefined,
      query: { filter, directiveTypes: [DirectiveType.Transaction] },
    })).total;
  for (const [filter, expected] of [
    ['filename:"^transactions/payments\\.bean$"', 1],
    ['lineno:"^3$"', 1],
    ['all(filename:"^transactions/") any(lineno:"^4$" invoice:one)', 1],
    ['any(lineno:"^6$" account:Cash)', 1],
    ['any(lineno:"^3$")', 0],
    ["filename:main", 1],
    ["any(filename:main)", 1],
    ["narration:Projected", 3],
    ["filename:forecast", 0],
    ["any(filename:forecast)", 0],
    ['filename:"^/"', 0],
    ["any(meta:filename)", 0],
    ["lineno>5", 0],
  ] as const) {
    deepStrictEqual(await count(filter), expected, filter);
  }
  console.log(
    "✓ Filename and line filters match written entries and postings through the worker, including glob includes",
  );
}

/**
 * A filter pattern reads as Python's `re` reads it, as Fava compiles it
 * (w31-routine/278): through the journal read behind MCP, REST and GraphQL, on the
 * engine's own directives. The totals are Fava 1.31's on the same ledger.
 */
async function verifyPythonFilterPatterns(): Promise<void> {
  const source = `2026-01-01 open Assets:Cash
2026-01-01 open Expenses:Food
2026-01-01 open Income:Job

2026-01-02 * "Café Ünïcode" "flat white"
  Expenses:Food  4.50 USD
  Assets:Cash

2026-01-03 * "Mamá" "family dinner"
  Expenses:Food  30.00 USD
  Assets:Cash

2026-01-04 * "星巴克" "Latte"
  Expenses:Food  5.00 USD
  Assets:Cash

2026-01-07 * "Employer" "Salary December"
  Assets:Cash  1000.00 USD
  Income:Job

2026-01-08 * "Bakery" "almond croissant"
  Expenses:Food  3.00 USD
  Assets:Cash
`;
  const journal = new LedgerJournalService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const read = (query: { filter?: string; account?: string }) =>
    journal.getJournal({
      ledgerId: "synthetic/python-patterns",
      userId: undefined,
      query,
    });
  for (const [filter, total] of [
    ['"\\bcafé\\b"', 1],
    ['"\\bcaf\\b"', 0],
    ['"\\bmamá\\b"', 1],
    ['"\\b星巴克\\b"', 1],
    ['"^\\w+$"', 4],
    ['"\\ASalary"', 1],
    ['"croissant\\Z"', 1],
    ['"(?#note)Latte"', 1],
    ['"^Salary"', 1],
  ] as const) {
    deepStrictEqual((await read({ filter })).total, total, filter);
  }
  deepStrictEqual(
    (await read({ account: "^Income:\\w+\\Z" })).total,
    2,
    "account ^Income:\\w+\\Z",
  );
  await rejects(
    read({ filter: '"(?a)\\w"' }),
    (error: Error) =>
      error instanceof BadUserInputError &&
      error.message.startsWith("Filter pattern uses (?a)"),
    "the journal refuses (?a) by name",
  );
  console.log(
    "✓ A filter pattern reads \\b, \\w, \\A and \\Z as Python's re does (w31-routine/278)",
  );
}

/**
 * Fava's re.IGNORECASE reads i, I, ı and İ as one letter (w31-routine/279), in a
 * filter and in a plain account name alike: through the journal read behind
 * MCP, REST and GraphQL, on the engine's own directives. The totals are Fava
 * 1.31's on the same ledger.
 */
async function verifyTurkishDotlessI(): Promise<void> {
  const source = `option "operating_currency" "TRY"
2026-01-01 open Assets:Banka:İzmir TRY
2026-01-01 open Expenses:Akaryakıt TRY
2026-01-01 open Equity:Acilis TRY

2026-01-02 * "Yapı Kredi" "Maaş yatırma"
  Assets:Banka:İzmir  1000.00 TRY
  Equity:Acilis

2026-01-05 * "ISPARTA GIDA" "Akaryakıt"
  Expenses:Akaryakıt  500.00 TRY
  Assets:Banka:İzmir
`;
  const journal = new LedgerJournalService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const total = async (query: { filter?: string; account?: string }) =>
    (
      await journal.getJournal({
        ledgerId: "synthetic/turkish-i",
        userId: undefined,
        query,
      })
    ).total;
  for (const filter of [
    '"yapi kredi"',
    '"akaryakit"',
    '"ısparta"',
    '"yapı kredi"',
  ]) {
    deepStrictEqual(await total({ filter }), 1, filter);
  }
  for (const [account, expected] of [
    ["Expenses:Akaryakit", 2],
    ["izmir", 3],
    ["İzmir", 3],
  ] as const) {
    deepStrictEqual(await total({ account }), expected, `account ${account}`);
  }
  console.log("✓ A filter and an account read ı and İ as i (w31-routine/279)");
}

/** Signed amounts in USD, lots of one stock, and prices on two postings only. */
const AMOUNT_EXTREMA_LEDGER = `2026-01-01 open Assets:Bank
2026-01-01 open Assets:Broker
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening
2026-01-02 * "Opening"
  Assets:Bank      1000.00 USD
  Equity:Opening  -1000.00 USD
2026-01-05 * "Lunch"
  Expenses:Food      9.50 USD
  Assets:Bank       -9.50 USD
2026-01-06 * "Rent"
  Expenses:Food    110.25 USD
  Assets:Bank     -110.25 USD
2026-02-01 * "Buy ten"
  Assets:Broker      10 ACME {40.00 USD}
  Assets:Bank      -400.00 USD
2026-02-02 * "Buy five"
  Assets:Broker       5 ACME {60.00 USD}
  Assets:Bank      -300.00 USD
2026-02-03 * "Exchange"
  Assets:Bank        50.00 EUR @ 1.10 USD
  Assets:Bank       -55.00 USD
2026-02-04 * "Exchange"
  Assets:Bank        20.00 EUR @ 1.25 USD
  Assets:Bank       -25.00 USD
`;

/**
 * `MIN()` and `MAX()` of amounts, positions and inventories (w6/018), which
 * 0.24 refused with `cannot compare values`. The answers are stock beanquery
 * 0.2.0's but for the two the README documents: `MAX(position)`, and the NULL
 * row of an aggregate over no postings, where stock returns no row.
 */
async function verifyAmountExtrema(): Promise<void> {
  const shell = new LedgerShellService(
    singleFileRepoFactory(AMOUNT_EXTREMA_LEDGER) as never,
    {} as never,
  );
  const table = async (query: string) => {
    const { table: answer } = await shell.queryShell({
      ledgerId: "synthetic/amount-extrema",
      userId: undefined,
      query,
    });
    assert(answer !== undefined, `${query} answers a table`);
    return answer;
  };
  const usd = (number: string) => ({ USD: number });
  const extrema = (value: string) => `SELECT MIN(${value}), MAX(${value})`;
  const units = extrema("units(position)");
  const bank = "WHERE account = 'Assets:Bank' AND currency = 'USD'";
  for (const [query, dtype, rows] of [
    [`${units} ${bank}`, "Amount", [[usd("-400.00"), usd("1000.00")]]],
    [
      `${units} ${bank} AND number < 0`,
      "Amount",
      [[usd("-400.00"), usd("-9.50")]],
    ],
    [
      `${extrema("neg(units(position))")} ${bank}`,
      "Amount",
      [[usd("-1000.00"), usd("400.00")]],
    ],
    [
      `${units} WHERE currency = 'USD' GROUP BY account ORDER BY account`,
      "Amount",
      [
        [usd("-400.00"), usd("1000.00")],
        [usd("-1000.00"), usd("-1000.00")],
        [usd("9.50"), usd("110.25")],
      ],
    ],
    [extrema("weight"), "Amount", [[usd("-1000.00"), usd("1000.00")]]],
    [
      `${extrema("cost(position)")} WHERE account = 'Assets:Broker'`,
      "Amount",
      [[usd("300.00"), usd("400.00")]],
    ],
    // A posting without a price is skipped; no price at all reads NULL.
    [extrema("price"), "Amount", [[usd("1.10"), usd("1.25")]]],
    [`${extrema("price")} WHERE price IS NULL`, "Amount", [[null, null]]],
    // Currencies rank as `ORDER BY` ranks them.
    [units, "Amount", [[{ ACME: "5" }, usd("1000.00")]]],
    [
      `${extrema("balance")} WHERE account = 'Expenses:Food'`,
      "Inventory",
      [[usd("9.50"), usd("119.75")]],
    ],
    [
      `${extrema("position")} WHERE account = 'Assets:Broker'`,
      "Position",
      [["10 ACME {40.00 USD, 2026-02-01}", "5 ACME {60.00 USD, 2026-02-02}"]],
    ],
    [`${extrema("number")} ${bank}`, "Decimal", [["-400.00", "1000.00"]]],
    [extrema("date"), "date", [["2026-01-02", "2026-02-04"]]],
    [extrema("narration"), "str", [["Buy five", "Rent"]]],
  ] as const) {
    const answer = await table(query);
    deepStrictEqual(answer.rows, rows, `${query} (w6/018)`);
    deepStrictEqual(
      answer.types.map((column) => column.dtype),
      [dtype, dtype],
      `${query} dtypes`,
    );
  }
  deepStrictEqual((await table(`${units} WHERE FALSE`)).rows, [[null, null]]);

  // The sorted endpoints, which 0.24 already answered, are the same amounts.
  const [ends] = (await table(`${units} ${bank}`)).rows;
  for (const [index, direction] of ["ASC", "DESC"].entries()) {
    const sorted = await table(
      `SELECT units(position) ${bank} ORDER BY units(position) ${direction} LIMIT 1`,
    );
    deepStrictEqual(sorted.rows, [[ends?.[index]]], `${direction} endpoint`);
  }
  console.log(
    "✓ MIN() and MAX() of amounts match the sorted endpoints, skip NULL and rank as ORDER BY (w6/018)",
  );
}

/**
 * 0.24 filled `accounts` on `#entries` for a transaction only (w31-routine/249),
 * where stock also lists the account of an open, close, balance, note and
 * document, and the query path read those from the parsed ledger. Since 0.25
 * the engine fills the column itself and the rewrite is gone (w6/m14).
 * `yarn compare:bql-oracle` compares the answers with stock's; this checks
 * two files written out of date order.
 */
async function verifyStockEntryAccounts(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-03-01 close Assets:Bank",
      'include "early.bean"',
      "2026-01-05 balance Assets:Cash  5.00 USD",
      '2026-01-04 * "Move"',
      "  Assets:Bank  -5.00 USD",
      "  Assets:Cash   5.00 USD",
      "",
    ].join("\n"),
    "early.bean": [
      '2026-01-03 note Assets:Bank "Statement"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Assets:Bank USD",
      "2026-01-01 open Equity:Opening USD",
      '2026-01-02 * "Fund"',
      "  Equity:Opening  -5.00 USD",
      "  Assets:Bank      5.00 USD",
      "",
    ].join("\n"),
  };
  const rawClose = await withLedger(files, "main.bean", (ledger) =>
    ledger.query("SELECT type, accounts FROM #entries WHERE type = 'close'"),
  );
  deepStrictEqual(
    rawClose.rows,
    [["close", ["Assets:Bank"]]],
    "the raw engine reads a close's account on #entries, as stock (w6/m14)",
  );
  const piped = {
    member: (
      await queryLedgerFilesResult(
        files,
        "main.bean",
        "SELECT date, type FROM #entries WHERE 'Assets:Bank' IN accounts ORDER BY date",
      )
    ).rows,
    column: (
      await queryLedgerFilesResult(
        files,
        "main.bean",
        "SELECT type, accounts FROM #entries WHERE type != 'transaction' ORDER BY date, type",
      )
    ).rows,
  };
  deepStrictEqual(
    JSON.parse(JSON.stringify(piped)),
    {
      member: [
        ["2026-01-01", "open"],
        ["2026-01-02", "transaction"],
        ["2026-01-03", "note"],
        ["2026-01-04", "transaction"],
        ["2026-03-01", "close"],
      ],
      column: [
        ["open", ["Assets:Cash"]],
        ["open", ["Assets:Bank"]],
        ["open", ["Equity:Opening"]],
        ["note", ["Assets:Bank"]],
        ["balance", ["Assets:Cash"]],
        ["close", ["Assets:Bank"]],
      ],
    },
    "the query path reads the account of an open, note, balance and close on #entries, as stock",
  );
  console.log(
    "✓ accounts on #entries lists the account of an open, close, balance and note, as stock (w31-routine/249)",
  );
}

/**
 * 0.24 built a posting's `other_accounts` from the postings whose account
 * differs from its own, and on the default table kept one member per posting
 * (w31-routine/304), where stock leaves out this posting only and lists each
 * account once; the query path rewrote it. Since 0.25 the engine reads the
 * column as stock does and the rewrite is gone (w6/m14).
 * `yarn compare:bql-oracle` compares the answers with stock's.
 */
async function verifyStockOtherAccounts(): Promise<void> {
  const files = {
    "main.bean": [
      '2026-01-01 open Assets:Broker "FIFO"',
      "2026-01-01 open Assets:Bank USD",
      "2026-01-01 open Expenses:Fees USD",
      "2026-01-01 open Income:Gains USD",
      '2026-01-02 * "Buy lot 1"',
      "  Assets:Broker  5 VTI {100.00 USD}",
      "  Assets:Broker  -500.00 USD",
      '2026-01-03 * "Buy lot 2 with fee"',
      "  Assets:Broker  5 VTI {110.00 USD}",
      "  Expenses:Fees  1.00 USD",
      "  Assets:Bank  -551.00 USD",
      '2026-01-04 * "Sell across both lots"',
      "  Assets:Broker  -8 VTI {}",
      "  Assets:Bank  1000.00 USD",
      "  Income:Gains",
      "",
    ].join("\n"),
  };
  const rawColumn = await withLedger(files, "main.bean", (ledger) =>
    ledger.query(
      "SELECT date, account, other_accounts WHERE date != 2026-01-03",
    ),
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify(rawColumn.rows)),
    [
      ["2026-01-02", "Assets:Broker", ["Assets:Broker"]],
      ["2026-01-02", "Assets:Broker", ["Assets:Broker"]],
      ["2026-01-04", "Assets:Broker", ["Assets:Bank", "Assets:Broker", "Income:Gains"]],
      ["2026-01-04", "Assets:Broker", ["Assets:Bank", "Assets:Broker", "Income:Gains"]],
      ["2026-01-04", "Assets:Bank", ["Assets:Broker", "Income:Gains"]],
      ["2026-01-04", "Income:Gains", ["Assets:Bank", "Assets:Broker"]],
    ],
    "the raw engine keeps a repeated account in other_accounts and lists each other account once, as stock (w6/m14)",
  );
  const piped = {
    column: (
      await queryLedgerFilesResult(
        files,
        "main.bean",
        "SELECT date, account, other_accounts WHERE date != 2026-01-03",
      )
    ).rows,
    member: (
      await queryLedgerFilesResult(
        files,
        "main.bean",
        "SELECT date, account, length(other_accounts) WHERE 'Assets:Broker' IN other_accounts",
      )
    ).rows,
  };
  deepStrictEqual(
    JSON.parse(JSON.stringify(piped)),
    {
      column: [
        ["2026-01-02", "Assets:Broker", ["Assets:Broker"]],
        ["2026-01-02", "Assets:Broker", ["Assets:Broker"]],
        ["2026-01-04", "Assets:Broker", ["Assets:Bank", "Assets:Broker", "Income:Gains"]],
        ["2026-01-04", "Assets:Broker", ["Assets:Bank", "Assets:Broker", "Income:Gains"]],
        ["2026-01-04", "Assets:Bank", ["Assets:Broker", "Income:Gains"]],
        ["2026-01-04", "Income:Gains", ["Assets:Bank", "Assets:Broker"]],
      ],
      member: [
        ["2026-01-02", "Assets:Broker", 1],
        ["2026-01-02", "Assets:Broker", 1],
        ["2026-01-03", "Expenses:Fees", 2],
        ["2026-01-03", "Assets:Bank", 2],
        ["2026-01-04", "Assets:Broker", 3],
        ["2026-01-04", "Assets:Broker", 3],
        ["2026-01-04", "Assets:Bank", 2],
        ["2026-01-04", "Income:Gains", 2],
      ],
    },
    "the query path reads other_accounts of a transaction that names an account twice as stock",
  );
  const shell = new LedgerShellService(
    singleFileRepoFactory(files["main.bean"]) as never,
    {} as never,
  );
  const { text } = await shell.queryShellText({
    ledgerId: "synthetic/other-accounts",
    userId: undefined,
    query: "SELECT account, other_accounts WHERE date = 2026-01-04",
  });
  deepStrictEqual(
    text
      .split("\n")
      .slice(2, 6)
      .map((line) => line.trimEnd()),
    [
      "Assets:Broker  Assets:Bank  Assets:Broker  Income:Gains",
      "Assets:Broker  Assets:Bank  Assets:Broker  Income:Gains",
      "Assets:Bank    Assets:Broker  Income:Gains",
      "Income:Gains   Assets:Bank  Assets:Broker",
    ],
    "the text table prints stock's other_accounts of a transaction that names an account twice",
  );
  console.log(
    "✓ other_accounts keeps a repeated account and lists each other account once, as stock (w31-routine/304)",
  );
}

/**
 * 0.24's default table listed a posting's `accounts` once per posting of its
 * transaction (w31-routine/352), where stock and the engine's own `#postings`
 * list each account once; the query path dropped the repeats. Since 0.25 the
 * engine lists each account once on both tables and the rewrite is gone
 * (w6/m14). `yarn compare:bql-oracle` compares the answers with stock's.
 */
async function verifyStockPostingAccounts(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Assets:Bank USD",
      "2026-01-01 open Expenses:Travel USD",
      '2026-01-02 * "Broker" "Fee split"',
      "  Expenses:Travel  5.00 USD",
      "  Assets:Cash  -2.00 USD",
      "  Assets:Cash  -3.00 USD",
      '2026-01-03 * "Taxi"',
      "  Expenses:Travel  4.00 USD",
      "  Assets:Cash",
      '2026-01-04 * "Card"',
      "  Expenses:Travel  6.00 USD",
      "  Assets:Bank",
      "",
    ].join("\n"),
  };
  const raw = await withLedger(files, "main.bean", (ledger) => ({
    column: ledger.query("SELECT accounts, length(accounts) WHERE date = 2026-01-02")
      .rows,
    postings: ledger.query(
      "SELECT accounts, length(accounts) FROM #postings WHERE date = 2026-01-02",
    ).rows,
  }));
  const once = [
    [["Assets:Cash", "Expenses:Travel"], 2],
    [["Assets:Cash", "Expenses:Travel"], 2],
    [["Assets:Cash", "Expenses:Travel"], 2],
  ];
  deepStrictEqual(
    JSON.parse(JSON.stringify([raw.column, raw.postings])),
    [once, once],
    "the raw engine lists each account once in accounts on the default table and #postings, as stock (w6/m14)",
  );
  const piped = async (query: string) =>
    JSON.parse(
      JSON.stringify(
        (await queryLedgerFilesResult(files, "main.bean", query)).rows,
      ),
    ) as unknown;
  deepStrictEqual(
    {
      column: await piped(
        "SELECT date, account, accounts, length(accounts) AS n",
      ),
      distinct: await piped("SELECT DISTINCT accounts LIMIT 2"),
    },
    {
      column: [
        ["2026-01-02", "Expenses:Travel", ["Assets:Cash", "Expenses:Travel"], 2],
        ["2026-01-02", "Assets:Cash", ["Assets:Cash", "Expenses:Travel"], 2],
        ["2026-01-02", "Assets:Cash", ["Assets:Cash", "Expenses:Travel"], 2],
        ["2026-01-03", "Expenses:Travel", ["Assets:Cash", "Expenses:Travel"], 2],
        ["2026-01-03", "Assets:Cash", ["Assets:Cash", "Expenses:Travel"], 2],
        ["2026-01-04", "Expenses:Travel", ["Assets:Bank", "Expenses:Travel"], 2],
        ["2026-01-04", "Assets:Bank", ["Assets:Bank", "Expenses:Travel"], 2],
      ],
      distinct: [
        [["Assets:Cash", "Expenses:Travel"]],
        [["Assets:Bank", "Expenses:Travel"]],
      ],
    },
    "the query path reads accounts of a transaction that names an account twice as stock",
  );
  const shell = new LedgerShellService(
    singleFileRepoFactory(files["main.bean"]) as never,
    {} as never,
  );
  const { text } = await shell.queryShellText({
    ledgerId: "synthetic/posting-accounts",
    userId: undefined,
    query: "SELECT account, accounts WHERE date = 2026-01-02",
  });
  deepStrictEqual(
    text
      .split("\n")
      .slice(2, 5)
      .map((line) => line.trimEnd()),
    [
      "Expenses:Travel  Assets:Cash  Expenses:Travel",
      "Assets:Cash      Assets:Cash  Expenses:Travel",
      "Assets:Cash      Assets:Cash  Expenses:Travel",
    ],
    "the text table prints stock's accounts of a transaction that names an account twice",
  );
  console.log(
    "✓ accounts on the default table lists each account of the transaction once, as stock (w31-routine/352)",
  );
}

/**
 * Since 0.25 the engine reads a posting's `entry.accounts` as stock does and
 * refuses a name stock's transaction lacks, where it read both as NULL
 * (w31-routine/631, w6/m14). `yarn compare:bql-oracle` compares both with
 * stock's answers.
 */
async function verifyStockEntryAttributes(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Coffee USD",
      '2026-01-02 * "Cafe" "Coffee"',
      "  Expenses:Coffee  4.50 USD",
      "  Assets:Cash  -4.50 USD",
      "",
    ].join("\n"),
  };
  const piped = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT account, entry.accounts WHERE 'Assets:Cash' IN entry.accounts",
  );
  // A set's members keep the engine's order; stock's set has none.
  const cells = piped.rows.map(([account, accounts]) => [
    account,
    [...(accounts as string[])].sort(),
  ]);
  deepStrictEqual(
    JSON.parse(JSON.stringify([piped.columns, cells])),
    [
      ["account", "entry.accounts"],
      [
        ["Expenses:Coffee", ["Assets:Cash", "Expenses:Coffee"]],
        ["Assets:Cash", ["Assets:Cash", "Expenses:Coffee"]],
      ],
    ],
    "the query path reads entry.accounts as the posting's accounts, under the name the query wrote",
  );
  const refused = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT date WHERE entry.bogus IS NULL",
  );
  assert(
    refused.rows.length === 0 &&
      refused.errors.some(
        (error) =>
          error.severity === "error" &&
          error.message.includes("has no attribute 'bogus'"),
      ),
    `entry.bogus is refused, as stock refuses it: ${JSON.stringify(refused)}`,
  );
  console.log(
    "✓ entry.accounts reads the posting's accounts and an unknown entry attribute is refused, as stock (w31-routine/631)",
  );
}

/**
 * 0.24's `findfirst()` matched anywhere in a value and ignored case (w6/034),
 * where stock's `re.match` starts at the beginning and keeps case, so the
 * query path anchored a literal pattern (w31-routine/253). Since 0.25 the engine
 * matches as stock does and the rewrite is gone (w6/m14).
 * `yarn compare:bql-oracle` compares the answers with stock's.
 */
async function verifyStockFindfirst(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Bank:Checking USD",
      "2026-01-01 open Expenses:Taxes:Income USD",
      "2026-01-01 open Income:Salary USD",
      '2026-01-15 * "Employer" "pay" #trip-boston-2017',
      "  Assets:Bank:Checking   700 USD",
      "  Expenses:Taxes:Income  300 USD",
      "  Income:Salary        -1000 USD",
      "",
    ].join("\n"),
  };
  const query = [
    "SELECT account, findfirst('Bank', other_accounts) AS middle,",
    "findfirst('income', other_accounts) AS lower,",
    "findfirst('Income', other_accounts) AS prefix,",
    "findfirst('^TRIP-', tags) AS upper_tag,",
    "findfirst('.*boston', tags) AS wildcard_tag",
    "WHERE account != 'Expenses:Taxes:Income' ORDER BY account",
  ].join(" ");
  const raw = await withLedger(files, "main.bean", (ledger) =>
    ledger.query(query),
  );
  const tag = "trip-boston-2017";
  deepStrictEqual(
    JSON.stringify(raw.rows),
    JSON.stringify([
      ["Assets:Bank:Checking", null, null, "Income:Salary", null, tag],
      ["Income:Salary", null, null, null, null, tag],
    ]),
    "the raw engine matches findfirst() at the start and in case, as stock (w6/m14)",
  );
  const piped = await queryLedgerFilesResult(files, "main.bean", query);
  deepStrictEqual(
    JSON.stringify({ columns: piped.columns, rows: piped.rows }),
    JSON.stringify({
      columns: [
        "account",
        "middle",
        "lower",
        "prefix",
        "upper_tag",
        "wildcard_tag",
      ],
      rows: [
        ["Assets:Bank:Checking", null, null, "Income:Salary", null, tag],
        ["Income:Salary", null, null, null, null, tag],
      ],
    }),
    "the query path matches findfirst() at the start and in case, as stock",
  );
  await verifyFindfirstSets();
  console.log(
    "✓ findfirst() matches at the start of a value and keeps case, as stock (w31-routine/253)",
  );
}

/** Tags and links written out of name order, a pattern in metadata, and neither. */
const FINDFIRST_LEDGER = `2026-01-01 open Assets:Test USD
2026-01-01 open Equity:Opening USD
2026-01-02 * "One" #trip-boston-2017
  pat: ".*boston"
  Assets:Test  10 USD
  Equity:Opening  -10 USD
2026-01-03 * "Many" #zeta #trip-chicago #Trip-austin #alpha ^inv-2 ^INV-1 ^inv-1
  Assets:Test  5 USD
  Equity:Opening  -5 USD
2026-01-04 * "None"
  Assets:Test  1 USD
  Equity:Opening  -1 USD
`;

/**
 * `findfirst()` over tags and links: the first match in name order, flags,
 * missing answers and refused patterns, beside the operators that ignore case
 * (w6/034). The answers are stock beanquery 0.2.0's.
 */
async function verifyFindfirstSets(): Promise<void> {
  const shell = new LedgerShellService(
    singleFileRepoFactory(FINDFIRST_LEDGER) as never,
    {} as never,
  );
  const rowsOf = async (query: string) => {
    const { table } = await shell.queryShell({
      ledgerId: "synthetic/findfirst",
      userId: undefined,
      query,
    });
    assert(table !== undefined, `${query} answers a table`);
    return table.rows;
  };
  const on = "WHERE account = 'Assets:Test' ORDER BY date";
  const boston = "trip-boston-2017";
  // [pattern, values, the answer on each of the three entries]
  for (const [pattern, values, answers] of [
    ["'boston'", "tags", [null, null, null]],
    ["'^TRIP-'", "tags", [null, null, null]],
    ["'^trip-'", "tags", [boston, "trip-chicago", null]],
    ["'.*boston'", "tags", [boston, null, null]],
    // The first in name order, capitals before small letters.
    ["'.*'", "tags", [boston, "Trip-austin", null]],
    ["'zeta|alpha'", "tags", [null, "alpha", null]],
    ["'(?i)TRIP-'", "tags", [boston, "Trip-austin", null]],
    ["'(?i:TRIP)-c'", "tags", [null, "trip-chicago", null]],
    ["'trip-chic$'", "tags", [null, null, null]],
    ["'inv'", "links", [null, "inv-1", null]],
    ["'INV'", "links", [null, "INV-1", null]],
    ["'2'", "links", [null, null, null]],
    ["'.*2'", "links", [null, "inv-2", null]],
    // A pattern the row holds, and none on the other rows.
    ["str(entry_meta('pat'))", "tags", [boston, null, null]],
  ] as const) {
    const query = `SELECT findfirst(${pattern}, ${values}) AS f ${on}`;
    deepStrictEqual(
      await rowsOf(query),
      answers.map((answer) => [answer]),
      `${query} (w6/034)`,
    );
  }
  for (const [query, rows] of [
    [
      "SELECT findfirst('trip', tags) AS f, count(*) AS n GROUP BY f ORDER BY f",
      [
        [null, 2],
        [boston, 2],
        ["trip-chicago", 2],
      ],
    ],
    // `~` searches anywhere in any case; grep() searches anywhere in case.
    [
      "SELECT date WHERE joinstr(tags) ~ 'BOSTON' AND account ~ 'test'",
      [["2026-01-02"]],
    ],
    [
      "SELECT grep('est', account) AS a, grep('test', account) AS b WHERE account = 'Assets:Test' LIMIT 1",
      [["est", null]],
    ],
  ] as const) {
    deepStrictEqual(await rowsOf(query), rows, `${query} (w6/034)`);
  }
  for (const [pattern, refusal] of [
    ["[", /unterminated character set/],
    ["a)|(b", /unbalanced parenthesis/],
    // Stock answers these; the engine has no lookaround or backreference.
    ["trip(?=-c)", /it uses a lookahead/],
    [String.raw`(t)rip-.*\1`, /it uses a backreference/],
  ] as const) {
    const query = `SELECT findfirst('${pattern}', tags) AS f`;
    await rejects(() => rowsOf(query), refusal, `${query} is refused (w6/034)`);
  }
}

/**
 * Stock's `BALANCES` lists accounts by the type the ledger's `name_*` options
 * give their roots, then by name (`ORDER BY account_sortkey(account)`). 0.24
 * listed them by name, and the query path sorted its rows (w31-routine/268); since
 * 0.25 the engine orders them as stock, and the sort is gone (w6/m14).
 * `yarn compare:bql-oracle` compares the order with stock's.
 */
async function verifyStockBalancesOrder(): Promise<void> {
  const files = {
    "main.bean": [
      'option "name_income" "Revenue"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Liabilities:Card USD",
      "2026-01-01 open Equity:Opening USD",
      "2026-01-01 open Revenue:Job USD",
      "2026-01-01 open Expenses:Food USD",
      '2026-01-02 * "Opening"',
      "  Assets:Cash       100 USD",
      "  Equity:Opening",
      '2026-01-03 * "Invoice"',
      "  Assets:Cash        50 USD",
      "  Revenue:Job",
      '2026-01-04 * "Lunch"',
      "  Expenses:Food       5 USD",
      "  Liabilities:Card",
      "",
    ].join("\n"),
  };
  const accounts = (result: { rows: CellValue[][] }) =>
    result.rows.map((row) => row[0]);
  const raw = await withLedger(files, "main.bean", (ledger) =>
    ledger.query("BALANCES"),
  );
  const stock = [
    "Assets:Cash",
    "Liabilities:Card",
    "Equity:Opening",
    "Revenue:Job",
    "Expenses:Food",
  ];
  deepStrictEqual(
    accounts(raw),
    stock,
    "the raw engine lists BALANCES by account type, renamed roots included, as stock (w6/m14)",
  );
  for (const query of ["BALANCES", "BALANCES AT cost WHERE account ~ ':'"]) {
    const piped = await queryLedgerFilesResult(files, "main.bean", query);
    deepStrictEqual(
      { columns: piped.columns, accounts: accounts(piped) },
      { columns: ["account", "balance"], accounts: stock },
      `the query path lists ${query} by account type, as stock`,
    );
  }
  console.log(
    "✓ BALANCES lists the accounts by type, then by name, as stock (w31-routine/268)",
  );
}

const FILES = {
  "main.beancount": `option "operating_currency" "USD"
include "accounts.beancount"

2024-01-15 * "Employer" "Salary" #income ^ref-1
  Assets:Checking   3000.00 USD
  Income:Salary    -3000.00 USD

2024-01-20 * "Store" "Groceries"
  Assets:Checking    -50.00 USD
  Expenses:Food       50.00 USD
`,
  "accounts.beancount": `2024-01-01 open Assets:Checking USD
2024-01-01 open Income:Salary USD
2024-01-01 open Expenses:Food USD
`,
};

const PAD_FILES = {
  "main.beancount": `option "operating_currency" "USD"

2024-01-01 open Assets:Cash USD
2024-01-01 open Equity:Opening USD
2024-01-02 pad Assets:Cash Equity:Opening
2024-01-03 balance Assets:Cash 100 USD
`,
};

const PAD_PLUGIN_FILES = {
  "main.beancount": `${PAD_FILES["main.beancount"]}
plugin "fava.plugins.forecast"
`,
};

async function verifyTransactionLookups(): Promise<void> {
  const source = `option "operating_currency" "USD"
2024-01-01 open Assets:Cash USD
2024-01-01 open Assets:Shares HOOL
2024-01-01 open Expenses:Fees USD
2024-01-01 open Expenses:Food USD
2024-02-01 * "Earlier blank" ""
  Assets:Cash -5 USD
  Expenses:Fees 5 USD
2024-03-01 * "Cable" ""
  Assets:Cash -80.08 USD
  Expenses:Fees 80.08 USD
2024-03-01 * "Broker" ""
  Assets:Shares 2 HOOL @ 30 USD
  Assets:Cash -60 USD
2024-04-01 * "Store" "Buying groceries"
  Assets:Cash -10 USD
  Expenses:Food 10 USD
2024-04-01 * "Store" "Buying groceries" #shopping ^invoice-1
  Assets:Cash -12 USD
  Expenses:Food 12 USD
2024-05-01 * "Narration only"
  Assets:Cash -1 USD
  Expenses:Fees 1 USD
`;
  const native = await withLedger(
    { "main.bean": source },
    "main.bean",
    (ledger) => ({
      valid: ledger.isValid(),
      errors: ledger.getErrors(),
      directives: ledger.getDirectives(),
    }),
  );
  assert(
    native.valid && native.errors.length === 0,
    "transaction lookup fixture is valid in the installed WASM",
  );
  const omitted = native.directives.find(
    (directive) =>
      directive.type === "transaction" && directive.payee === "Broker",
  );
  assert(
    omitted !== undefined && !Object.hasOwn(omitted, "narration"),
    "installed WASM omits the explicit empty narration property",
  );

  // Only repository reads are synthetic: loadSnapshot, parsing, latest-match
  // selection and serialization all run through the actual service.
  const service = new LedgerDataService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/lookup", userId: undefined };
  const plain = { price: null, priceCurrency: null, cost: null };
  const expectedBlank = {
    date: "2024-03-01",
    payee: "Broker",
    narration: "",
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Shares",
        amount: "2",
        commodity: "HOOL",
        price: "30",
        priceCurrency: "USD",
        cost: null,
      },
      { account: "Assets:Cash", amount: "-60", commodity: "USD", ...plain },
    ],
  };
  const blank = await service.getNarrationTransactions({
    ...params,
    narration: "",
  });
  deepStrictEqual(blank, expectedBlank);
  assert(
    blank?.narration === "",
    "empty narration lookup keeps latest-date/source order and signed amounts, commodities and prices",
  );
  const payee = await service.getPayeeTransactions({
    ...params,
    payee: "Broker",
  });
  deepStrictEqual(payee, expectedBlank);
  assert(
    payee?.narration === "",
    "payee lookup returns canonical empty narration from the real WASM parse",
  );
  const groceries = await service.getNarrationTransactions({
    ...params,
    narration: "Buying groceries",
  });
  deepStrictEqual(groceries, {
    date: "2024-04-01",
    payee: "Store",
    narration: "Buying groceries",
    tags: ["shopping"],
    links: ["invoice-1"],
    postings: [
      { account: "Assets:Cash", amount: "-12", commodity: "USD", ...plain },
      { account: "Expenses:Food", amount: "12", commodity: "USD", ...plain },
    ],
  });
  assert(
    groceries?.narration === "Buying groceries",
    "nonempty narration lookup retains same-date later-source ordering",
  );
  deepStrictEqual(
    await service.getPayeeTransactions({ ...params, payee: "Store" }),
    groceries,
  );
  const noPayee = await service.getNarrationTransactions({
    ...params,
    narration: "Narration only",
  });
  assert(
    noPayee !== null && noPayee.payee === null,
    "narration lookup preserves an absent payee as null",
  );
  assert(
    (await service.getPayeeTransactions({ ...params, payee: "" })) === null,
    "empty payee lookup does not match an absent payee",
  );
  assert(
    (await service.getNarrationTransactions({
      ...params,
      narration: "No such narration",
    })) === null,
    "unknown narration stays null despite existing empty narrations",
  );
  assert(
    (await service.getPayeeTransactions({
      ...params,
      payee: "No such payee",
    })) === null,
    "unknown payee stays null",
  );
}

async function verifyBalanceSheetCurrentEarnings(): Promise<void> {
  const companySource = (expenses = "17000", custom = false): string => {
    const equity = custom ? "Capital" : "Equity";
    const income = custom ? "Revenue" : "Income";
    const costs = custom ? "Costs" : "Expenses";
    return `option "operating_currency" "MUSD"
${custom ? 'option "name_equity" "Capital"\noption "name_income" "Revenue"\noption "name_expenses" "Costs"\noption "account_current_earnings" "Retained:Now"\n' : ""}2024-01-01 open Assets:Cash MUSD
2024-01-01 open Liabilities:Debt MUSD
2024-01-01 open ${equity}:Capital MUSD
2024-01-01 open ${income}:Sales MUSD
2024-01-01 open ${costs}:Operations MUSD
2024-12-31 * "Opening"
  Assets:Cash 20000 MUSD
  Liabilities:Debt -10000 MUSD
  ${equity}:Capital -10000 MUSD
2025-02-01 * "Operations"
  Assets:Cash ${20000 - Number(expenses)} MUSD
  ${income}:Sales -20000 MUSD
  ${costs}:Operations ${expenses} MUSD
`;
  };
  const services = (source: string) => {
    const factory = singleFileRepoFactory(source);
    return {
      finance: new LedgerFinanceService(factory as never, {} as never),
      journal: new LedgerJournalService(factory as never, {} as never),
    };
  };
  const find = (
    node: SerializableTreeNodePublic,
    account: string,
  ): SerializableTreeNodePublic | undefined => {
    if (node.account === account) return node;
    for (const child of node.children) {
      const found = find(child, account);
      if (found) return found;
    }
    return undefined;
  };
  const value = (node: SerializableTreeNodePublic | undefined): number =>
    Number(node?.balance_children.MUSD ?? "0");
  const params = {
    ledgerId: "synthetic/earnings",
    userId: undefined,
    conversion: "at_cost",
  };
  const source = companySource();
  const files = { "main.bean": source };
  const native = await parseLedgerFiles(files, "main.bean", {
    repoPaths: ["main.bean"],
  });
  assert(
    native.valid && native.errors.length === 0,
    "current-earnings company fixture is valid in the installed WASM",
  );
  const original = JSON.stringify(native);
  const { finance, journal } = services(source);
  const incomeBefore = await finance.getIncomeStatement({
    ...params,
    time: "2025",
  });
  const trialBefore = await finance.getTrialBalance({
    ...params,
    time: "2025",
  });
  const journalBefore = await journal.getJournal({
    ...params,
    query: { time: "2025", limit: 100 },
  });
  const current = await finance.getBalanceSheet({ ...params, time: "2025" });
  deepStrictEqual(current.equity_data.slice(0, 2), [
    { date: "2025-01-31", balance: { MUSD: "-10000" } },
    { date: "2025-02-28", balance: { MUSD: "-13000" } },
  ]);
  assert(
    Number(current.equity_data.at(-1)?.balance.MUSD) ===
      value(current.equity_hierarchy_data),
    "active-year equity points close earnings as earned and end at the hierarchy total",
  );
  assert(
    value(current.assets_hierarchy_data) === 23000 &&
      value(current.liabilities_hierarchy_data) === -10000 &&
      value(current.equity_hierarchy_data) === -13000,
    "active-year company hierarchy reconciles 23000/-10000/-13000 MUSD",
  );
  assert(
    value(find(current.equity_hierarchy_data, "Equity:Earnings:Current")) ===
      -3000,
    "active-year equity includes -3000 MUSD current earnings",
  );
  const previous = await finance.getBalanceSheet({ ...params, time: "2026" });
  assert(
    previous.equity_data.length === 12 &&
      previous.equity_data.every((point) => point.balance.MUSD === "-13000"),
    "following-year equity points retain previous earnings once throughout the year",
  );
  assert(
    value(previous.equity_hierarchy_data) === -13000 &&
      value(
        find(previous.equity_hierarchy_data, "Equity:Earnings:Previous"),
      ) === -3000 &&
      value(find(previous.equity_hierarchy_data, "Equity:Earnings:Current")) ===
        0,
    "following year retains previous earnings once without duplicate current earnings",
  );
  const allTime = await finance.getBalanceSheet(params);
  assert(
    value(allTime.equity_hierarchy_data) === -13000,
    "balance-sheet hierarchy closes current earnings without a time filter",
  );
  deepStrictEqual(
    await finance.getIncomeStatement({ ...params, time: "2025" }),
    incomeBefore,
  );
  deepStrictEqual(
    await finance.getTrialBalance({ ...params, time: "2025" }),
    trialBefore,
  );
  deepStrictEqual(
    await journal.getJournal({
      ...params,
      query: { time: "2025", limit: 100 },
    }),
    journalBefore,
  );
  assert(
    value(incomeBefore.income_hierarchy_data) === -20000 &&
      value(incomeBefore.expenses_hierarchy_data) === 17000 &&
      value(trialBefore.equity_hierarchy_data) === -10000 &&
      journalBefore.data.filter(
        (entry) => entry.directive_type === "Transaction",
      ).length === 1,
    "income, trial balance and journal retain their original unclosed semantics",
  );
  assert(
    JSON.stringify(
      await parseLedgerFiles(files, "main.bean", { repoPaths: ["main.bean"] }),
    ) === original && files["main.bean"] === source,
    "report reads leave the original source and parsed directives unchanged",
  );

  const customSource = companySource("17000", true);
  const customNative = await parseLedgerFiles(
    { "main.bean": customSource },
    "main.bean",
  );
  assert(
    customNative.valid && customNative.errors.length === 0,
    "custom-root current-earnings fixture is valid in the installed WASM",
  );
  const custom = await services(customSource).finance.getBalanceSheet({
    ...params,
    time: "2025",
  });
  assert(
    custom.equity_data[0]?.balance.MUSD === "-10000" &&
      Number(custom.equity_data.at(-1)?.balance.MUSD) ===
        value(custom.equity_hierarchy_data),
    "custom-root equity points close into the configured current-earnings account",
  );
  assert(
    custom.equity_hierarchy_data.account === "Capital" &&
      value(custom.equity_hierarchy_data) === -13000 &&
      value(find(custom.equity_hierarchy_data, "Capital:Retained:Now")) ===
        -3000,
    "actual service honors custom equity, income, expense and current-earnings names",
  );
  for (const [label, expenses, assets, equity, earnings] of [
    ["loss", "23000", 17000, -7000, 3000],
    ["zero profit", "20000", 20000, -10000, 0],
  ] as const) {
    const caseSource = companySource(expenses);
    const parsed = await parseLedgerFiles(
      { "main.bean": caseSource },
      "main.bean",
    );
    assert(
      parsed.valid && parsed.errors.length === 0,
      `${label} company fixture is valid in the installed WASM`,
    );
    const report = await services(caseSource).finance.getBalanceSheet({
      ...params,
      time: "2025",
    });
    assert(
      value(report.assets_hierarchy_data) === assets &&
        value(report.liabilities_hierarchy_data) === -10000 &&
        value(report.equity_hierarchy_data) === equity &&
        value(find(report.equity_hierarchy_data, "Equity:Earnings:Current")) ===
          earnings,
      `${label} closes the actual income and expense amounts into signed equity`,
    );
    deepStrictEqual(report.equity_data.slice(0, 2), [
      { date: "2025-01-31", balance: { MUSD: "-10000" } },
      { date: "2025-02-28", balance: { MUSD: String(equity) } },
    ]);
    assert(
      Number(report.equity_data.at(-1)?.balance.MUSD) ===
        value(report.equity_hierarchy_data),
      `${label} equity series changes when earned and ends at the hierarchy total`,
    );
  }

  const costSource = `option "operating_currency" "MUSD"
2024-01-01 open Assets:Shares HOOL
2024-01-01 open Equity:Capital MUSD
2024-01-01 open Expenses:Bonus HOOL
2024-12-31 * "Opening stock"
  Assets:Shares 10 HOOL {3 MUSD}
  Equity:Capital -30 MUSD
2025-02-01 ! "Stock bonus" #bonus ^lot
  Assets:Shares -2 HOOL {3 MUSD} @ 7 MUSD
  Expenses:Bonus 2 HOOL {3 MUSD} @ 7 MUSD
`;
  const costNative = await parseLedgerFiles(
    { "main.bean": costSource },
    "main.bean",
  );
  assert(
    costNative.valid && costNative.errors.length === 0,
    "held-at-cost earnings fixture is valid in the installed WASM",
  );
  const costOriginal = JSON.stringify(costNative);
  const costServices = services(costSource);
  const costJournalBefore = await costServices.journal.getJournal({
    ...params,
    query: { time: "2025" },
  });
  const costReport = await costServices.finance.getBalanceSheet({
    ...params,
    time: "2025",
  });
  deepStrictEqual(costReport.equity_data.slice(0, 2), [
    { date: "2025-01-31", balance: { MUSD: "-30" } },
    { date: "2025-02-28", balance: { MUSD: "-24" } },
  ]);
  assert(
    Number(costReport.equity_data.at(-1)?.balance.MUSD) ===
      value(costReport.equity_hierarchy_data),
    "held-at-cost equity points retain lot costs and match the closing hierarchy",
  );
  assert(
    value(costReport.assets_hierarchy_data) === 24 &&
      value(costReport.equity_hierarchy_data) === -24 &&
      value(
        find(costReport.equity_hierarchy_data, "Equity:Earnings:Current"),
      ) === 6,
    "held-at-cost current earnings retain lot value rather than flattening to units or price",
  );
  deepStrictEqual(
    await costServices.journal.getJournal({
      ...params,
      query: { time: "2025" },
    }),
    costJournalBefore,
  );
  assert(
    JSON.stringify(costNative) === costOriginal,
    "held-at-cost report reads preserve raw units, costs, prices, flags and dates",
  );
}

/**
 * w1/291: a valued trial balance nets through its `valuation_adjustment` line,
 * which takes the time clamp's conversion booking, as `bea`'s does (w1/287).
 * w1/287's repro, through the real engine: a lot quoted above its cost and a
 * currency bought with an `@` price.
 */
async function verifyTrialBalanceAdjustment(): Promise<void> {
  const source = `option "operating_currency" "USD"
2024-01-01 open Assets:Wallet USD
2024-01-01 open Assets:Euro EUR
2024-01-01 open Assets:Broker
2024-01-01 open Equity:Opening-Balances
2024-01-02 * "Opening"
  Assets:Wallet 1000.00 USD
  Equity:Opening-Balances
2024-01-10 * "Buy"
  Assets:Broker 5 AAPL {100.00 USD}
  Assets:Wallet -500.00 USD
2024-01-20 * "Exchange"
  Assets:Euro 90.00 EUR @ 1.10 USD
  Assets:Wallet -99.00 USD
2024-01-31 price AAPL 120.00 USD
2024-01-31 price EUR 1.20 USD
`;
  const finance = new LedgerFinanceService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/trial", userId: undefined };
  const forms: Array<[string | undefined, Record<string, string>]> = [
    [undefined, { USD: "-109.0000" }],
    ["at_cost", { USD: "99.00", EUR: "-90.00" }],
  ];
  for (const [conversion, line] of forms) {
    for (const time of [undefined, "2024-01"]) {
      const report = await finance.getTrialBalance({
        ...params,
        conversion,
        time,
      });
      const net = new Map<string, number>();
      for (const balance of [
        report.assets_hierarchy_data.balance_children,
        report.liabilities_hierarchy_data.balance_children,
        report.equity_hierarchy_data.balance_children,
        report.income_hierarchy_data.balance_children,
        report.expenses_hierarchy_data.balance_children,
        report.valuation_adjustment ?? {},
        report.rounding_residual ?? {},
      ]) {
        for (const [currency, number] of Object.entries(balance)) {
          net.set(currency, (net.get(currency) ?? 0) + Number(number));
        }
      }
      deepStrictEqual(report.valuation_adjustment, line);
      deepStrictEqual(report.rounding_residual, {});
      deepStrictEqual(report.equity_hierarchy_data.balance_children, {
        USD: "-1000.00",
      });
      assert(
        [...net.values()].every((value) => Math.abs(value) < 1e-9),
        `trial balance (${conversion ?? "market"}, time ${time ?? "none"}) nets through its valuation adjustment`,
      );
    }
  }
  const units = await finance.getTrialBalance({
    ...params,
    conversion: "units",
    time: "2024-01",
  });
  assert(
    units.valuation_adjustment === null &&
      units.rounding_residual === null &&
      units.equity_hierarchy_data.children.some(
        (child) => child.account === "Equity:Conversions",
      ),
    "a units trial balance derives no adjustment and keeps the conversions row",
  );
}

/**
 * w1/305: the engine accepts a split that leaves 0.004 USD inside the 0.005
 * tolerance `-6.67 USD` implies, and the trial balance reports it as its own
 * `rounding_residual` beside a zero valuation adjustment, as `bea` does
 * (w1/304). w1/304's repro, through the real engine.
 */
async function verifyTrialBalanceRounding(): Promise<void> {
  const source = `option "operating_currency" "USD"
2024-01-01 open Assets:Cash USD
2024-01-01 open Expenses:Food USD
2024-01-01 open Expenses:Rent USD
2024-01-01 open Equity:Opening USD
2024-01-01 * "Opening"
  Assets:Cash  100.00 USD
  Equity:Opening
2024-01-02 * "Split bill"
  Expenses:Food  3.333 USD
  Expenses:Rent  3.333 USD
  Assets:Cash   -6.67 USD
`;
  const finance = new LedgerFinanceService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/rounding", userId: undefined };
  for (const conversion of [undefined, "at_cost", "at_value"]) {
    for (const time of [undefined, "2024-01"]) {
      const report = await finance.getTrialBalance({
        ...params,
        conversion,
        time,
      });
      assert(
        JSON.stringify(report.valuation_adjustment) === "{}" &&
          JSON.stringify(report.rounding_residual) === '{"USD":"0.004"}',
        `the split's 0.004 USD is rounding, not valuation (${conversion ?? "market"}, time ${time ?? "none"}; got ${JSON.stringify(report.valuation_adjustment)} and ${JSON.stringify(report.rounding_residual)})`,
      );
    }
  }
}

/**
 * w31-routine/647: a period opens at the ledger's own equity. The clamp's
 * opening summaries plugged EUR bought with `@` on `Equity:Opening-Balances`
 * in its own units, so December's trial balance read -13,210.00 USD there
 * and a `{}` adjustment though EUR rose. The QA repro, through the real
 * engine; the figures are `bea report trial-balance`'s on the same text.
 */
async function verifyPeriodOpeningEquity(): Promise<void> {
  const source = `option "operating_currency" "USD"
2026-11-01 open Assets:Bank USD
2026-11-01 open Assets:Wallet USD
2026-11-01 open Assets:Euro EUR
2026-11-01 open Equity:Opening-Balances USD
2026-11-01 open Equity:Opening USD
2026-11-01 * "Seed"
  Assets:Bank 13200.00 USD
  Equity:Opening-Balances
2026-11-02 * "opening"
  Assets:Wallet 1000.00 USD
  Equity:Opening
2026-11-10 * "exchange"
  Assets:Euro 100.00 EUR @ 1.10 USD
  Assets:Wallet -110.00 USD
2026-11-10 price EUR 1.10 USD
2026-12-15 price EUR 1.20 USD
`;
  const finance = new LedgerFinanceService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/period-opening", userId: undefined };
  const forms: Array<[string, Record<string, string>]> = [
    ["USD", { USD: "-10.0000" }],
    ["at_cost", { USD: "110.00", EUR: "-100.00" }],
  ];
  for (const [conversion, line] of forms) {
    for (const time of [undefined, "2026-12"]) {
      const report = await finance.getTrialBalance({
        ...params,
        conversion,
        time,
      });
      const opening = report.equity_hierarchy_data.children.find(
        (child) => child.account === "Equity:Opening-Balances",
      );
      deepStrictEqual(report.valuation_adjustment, line);
      assert(
        JSON.stringify(opening?.balance) === '{"USD":"-13200.00"}',
        `a period opens at the ledger's own equity and translates in the adjustment (${conversion}, time ${time ?? "none"})`,
      );
    }
  }
}

/**
 * A date-windowed plaintext export must load on its own: the window's opening
 * summaries carry a pre-window cost lot that an in-window sale reduces, and
 * the pad directives back the assertions that follow them. A pad whose
 * assertion falls after the window is written as the padding it generated,
 * not as an unused pad, so its account keeps the amount (w31-routine/213).
 */
async function verifyWindowedPlaintextExport(): Promise<void> {
  const source = `option "operating_currency" "USD"
2015-01-01 open Assets:Cash USD
2015-01-01 open Assets:Brokerage
2015-01-01 open Equity:Opening
2015-01-01 open Income:Gains USD
2015-01-01 open Assets:Savings USD
2015-06-01 * "Buy pre-window lot"
  Assets:Brokerage   10 VHT {100 USD}
  Assets:Cash      -1000 USD
2015-12-01 pad Assets:Cash Equity:Opening
2016-01-02 balance Assets:Cash 500 USD
2016-03-01 pad Assets:Cash Equity:Opening
2016-03-02 balance Assets:Cash 800 USD
2016-04-01 * "Sell part of the pre-window lot"
  Assets:Brokerage   -4 VHT {100 USD} @ 120 USD
  Assets:Cash        480 USD
  Income:Gains       -80 USD
2016-05-02 balance Assets:Cash 1280 USD
2016-05-02 balance Assets:Brokerage 6 VHT
2016-12-20 pad Assets:Savings Equity:Opening
2017-01-02 balance Assets:Savings 250 USD
`;
  const journal = new LedgerJournalService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const { content } = await journal.plaintextJournal({
    ledgerId: "synthetic/export",
    userId: undefined,
    query: { time: "2016" },
  });
  const reloaded = await parseLedgerFiles(
    { "main.beancount": content },
    "main.beancount",
  );
  assert(
    reloaded.valid && reloaded.errors.length === 0,
    `a time-windowed journal export reloads without errors (got ${JSON.stringify(
      reloaded.errors.map((error) => error.message),
    )})`,
  );
  assert(
    content.includes(' S "Opening balance for \'Assets:Brokerage\'') &&
      content.includes("2016-03-01 pad Assets:Cash Equity:Opening"),
    "the export carries the window's opening lots and its pad directives",
  );
  const savings = reloaded.directives
    .flatMap((directive) =>
      directive.type === "transaction" ? directive.postings : [],
    )
    .filter((posting) => posting.account === "Assets:Savings")
    .reduce((sum, posting) => sum + Number(posting.units?.number ?? 0), 0);
  assert(
    !content.includes("pad Assets:Savings") &&
      content.includes(
        '2016-12-20 P "(Padding inserted for Balance of 250 USD',
      ) &&
      savings === 250,
    `a pad whose assertion falls after the window is exported as its padding, and the account holds 250 USD (got ${savings})`,
  );
}

/**
 * w31-routine/175: the export re-states the options that decide whether its
 * transactions balance and book, and the `open` of an account that names a
 * booking method. Each fixture checks clean as written, and its export
 * (whole, and a `time` window that summarizes the lots before it) re-checks
 * clean; without the header's options and opens each one is refused.
 */
async function verifyPlaintextExportValidityOptions(): Promise<void> {
  const sale = (date: string, account: string, cost: string) =>
    [
      `${date} * "sell"`,
      `  ${account}  -1 QAFX {${cost} USD}`,
      `  Assets:Cash  ${cost} USD`,
    ].join("\n");
  const fixtures: Record<string, string> = {
    "tolerance default": [
      'option "inferred_tolerance_default" "USD:0.05"',
      "2026-01-01 open Assets:Cash",
      '2026-03-05 * "fx"',
      "  Assets:Fx     3 QAEU @ 1.01 USD",
      "  Assets:Cash  -3 USD",
    ].join("\n"),
    "product default *:0.001": [
      'option "inferred_tolerance_default" "*:0.001"',
      '2026-03-02 * "buy"',
      "  Assets:Stock  12 QAS @ 33.3333 USD",
      "  Assets:Cash  -400 USD",
    ].join("\n"),
    "tolerance multiplier": [
      'option "tolerance_multiplier" "1.2"',
      '2026-03-02 * "fx"',
      "  Assets:Fx  1 QAEU @ 1.011 USD",
      "  Assets:Cash  -1.00 USD",
    ].join("\n"),
    "renamed multiplier": [
      'option "inferred_tolerance_multiplier" "1.2"',
      '2026-03-02 * "fx"',
      "  Assets:Fx  1 QAEU @ 1.011 USD",
      "  Assets:Cash  -1.00 USD",
    ].join("\n"),
    "tolerance from cost": [
      'option "infer_tolerance_from_cost" "TRUE"',
      '2026-03-02 * "buy"',
      "  Assets:Stock  1.5 QAS {33.3333 USD}",
      "  Assets:Cash  -50 USD",
    ].join("\n"),
    "ledger-wide NONE": [
      'option "booking_method" "NONE"',
      '2026-01-02 * "buy"',
      "  Assets:Broker  2 QAFX {100 USD}",
      "  Assets:Cash  -200 USD",
      sale("2026-01-04", "Assets:Broker", "120"),
      sale("2026-03-04", "Assets:Broker", "130"),
    ].join("\n"),
    "open-level NONE": [
      '2026-01-01 open Assets:Broker QAFX "NONE"',
      '2026-01-02 * "buy"',
      "  Assets:Broker  2 QAFX {100 USD}",
      "  Assets:Cash  -200 USD",
      sale("2026-01-04", "Assets:Broker", "120"),
      sale("2026-03-04", "Assets:Broker", "130"),
    ].join("\n"),
  };
  const errorsOf = async (text: string) =>
    (
      await parseLedgerFilesInProcess({ "main.bean": text }, "main.bean")
    ).errors
      .filter((error) => error.severity !== "warning")
      .map((error) => error.message);
  for (const [name, body] of Object.entries(fixtures)) {
    const source = `plugin "beancount.plugins.auto_accounts"\n${body}\n`;
    // The old spelling draws stock's notice, which the export (written under
    // the new one) does not repeat.
    deepStrictEqual(
      await errorsOf(source),
      name === "renamed multiplier" ? ["Renamed to 'tolerance_multiplier'."] : [],
      `${name}: the source checks clean`,
    );
    const journal = new LedgerJournalService(
      singleFileRepoFactory(source) as never,
      {} as never,
    );
    for (const time of [undefined, "2026-03"]) {
      const { content } = await journal.plaintextJournal({
        ledgerId: "synthetic/options",
        userId: undefined,
        query: time ? { time } : undefined,
      });
      const errors = await errorsOf(content);
      assert(
        errors.length === 0,
        `${name}: the export (time ${time ?? "none"}) re-checks clean (got ${JSON.stringify(errors)}):\n${content}`,
      );
    }
  }
  console.log(
    "✓ the plaintext export keeps the tolerance and booking options (w31-routine/175)",
  );
}

/**
 * w31-routine/257: the engine's parse turns a number or a date in metadata into
 * text, and the export wrote every number- or date-shaped value bare. A
 * quoted `invoice: "00123"` came back as the number 123, and a quoted
 * `posted: "0000-00-00"` as a date stock refuses. The export reads the
 * source for which values it quoted, through the real file load and parse.
 * A value written as a tag (`ref: #20261206`) is text too, and the engine
 * gives it without its `#` (w31-routine/414).
 */
async function verifyPlaintextExportMetadataQuoting(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Cash USD",
    '2026-11-30 * "qa" "metadata export probe"',
    '  invoice: "00123"',
    '  due: "2026-03-01"',
    '  posted: "0000-00-00"',
    "  months: 3",
    "  effective: 2025-03-01",
    "  ref: #20261206",
    "  day: #2026-12-03",
    "  Expenses:Food:Coffee  5.00 USD",
    '    po: "0007"',
    "    lot: #0042",
    "  Assets:Cash",
    "",
  ].join("\n");
  const { content } = await new LedgerJournalService(
    singleFileRepoFactory(source) as never,
    {} as never,
  ).plaintextJournal({ ledgerId: "synthetic/meta", userId: undefined });
  for (const line of [
    '  invoice: "00123"',
    '  due: "2026-03-01"',
    '  posted: "0000-00-00"',
    "  months: 3",
    "  effective: 2025-03-01",
    '  ref: "20261206"',
    '  day: "2026-12-03"',
    '    po: "0007"',
    '    lot: "0042"',
  ]) {
    assert(
      content.includes(`${line}\n`),
      `the export writes metadata as the ledger does (${line.trim()}):\n${content}`,
    );
  }
  const reloaded = await parseLedgerFiles(
    { "main.beancount": content },
    "main.beancount",
  );
  assert(
    reloaded.valid && reloaded.errors.length === 0,
    `the export reloads without errors (got ${JSON.stringify(reloaded.errors.map((error) => error.message))})`,
  );
  console.log(
    "✓ the plaintext export keeps quoted metadata quoted (w31-routine/257), and quotes a value written as a tag (w31-routine/414)",
  );
}

/**
 * w31-routine/191, with stock Beancount 3.2.3 and beanquery 0.2.0's answers for the
 * same text. Stock's `check_closing` adds a zero balance the day after a
 * posting whose `closing` value Python reads as true, and takes the key off
 * the posting. rustledger 0.24 honoured only `TRUE`, and kept the key; 0.25
 * reads each as stock does.
 */
async function verifyCheckClosingMarkers(): Promise<void> {
  const main = "main.bean";
  const ledger = (value: string, repaid = "60.00", plugin = true) =>
    [
      ...(plugin ? ['plugin "beancount.plugins.check_closing"'] : []),
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Equity:Opening USD",
      '2026-01-02 * "fund"',
      "  Assets:Cash   500.00 USD",
      "  Equity:Opening",
      "2026-08-30 open Liabilities:QA20261201R8:Loan USD",
      "",
      '2026-08-30 * "qa-20261201-r8 borrow"',
      "  Assets:Cash                     100.00 USD",
      "  Liabilities:QA20261201R8:Loan  -100.00 USD",
      "",
      '2026-08-31 * "qa-20261201-r8 repay part, marked closing"',
      `  Liabilities:QA20261201R8:Loan    ${repaid} USD`,
      `    closing: ${value}`,
      `  Assets:Cash                     -${repaid} USD`,
      "",
    ].join("\n");
  const marker = async (text: string) =>
    (
      await queryLedgerFilesResult(
        { [main]: text },
        main,
        "SELECT date, meta('closing') WHERE account ~ 'Loan' ORDER BY date",
      )
    ).rows.map((row) => row[1]);
  const failures = (errors: readonly BeancountError[]) =>
    errors
      .filter((error) => error.severity === "error")
      .map((error) => error.message.split("\n")[0]);
  const failed =
    "Balance failed for Liabilities:QA20261201R8:Loan: expected 0 USD, got -40.00 USD";

  // Since 0.25 the raw engine reads a string marker with Python's truthiness
  // (rustledger#2642), so the service hands it each marker as written (w6/m14);
  // rustledger 0.24's honoured only `TRUE`.
  const raw = await withLedger(
    { [main]: ledger('"TRUE"') },
    main,
    (l) => ({ errors: l.getErrors(), directives: l.getDirectives() }),
  );
  assert(
    raw.directives.some((d) => d.type === "balance"),
    `the raw engine adds the balance for closing: "TRUE" (got ${JSON.stringify(failures(raw.errors))})`,
  );

  // Each value stock's truthiness marks, the TRUE control first.
  for (const value of [
    "TRUE",
    '"TRUE"',
    '"yes"',
    '"FALSE"',
    "1",
    "1/3",
    "2026-01-01",
    "5 USD",
    "Assets:Cash",
    "USD",
    "#paid",
    '"paid\noff"',
  ]) {
    const text = ledger(value);
    const checked = await parseLedgerFiles({ [main]: text }, main);
    const label = `closing: ${value.replace(/\n/gu, "\\n")}`;
    deepStrictEqual(
      failures(checked.errors),
      [failed],
      `${label} fails the partly repaid loan, as bean-check does`,
    );
    deepStrictEqual(
      await marker(text),
      [null, null],
      `BQL meta('closing') reads NULL on the posting ${label} marked, as bean-query does`,
    );
    const repaid = ledger(value, "100.00");
    const clean = await parseLedgerFiles({ [main]: repaid }, main);
    assert(
      clean.valid && failures(clean.errors).length === 0,
      `${label} passes a loan repaid in full (got ${JSON.stringify(failures(clean.errors))})`,
    );
    deepStrictEqual(
      await marker(repaid),
      [null, null],
      `BQL meta('closing') reads NULL on a fully repaid loan marked ${label}`,
    );
  }

  // What stock reads as false adds no balance and keeps the key; without
  // the plugin, no marker does anything.
  for (const [value, plugin, kept] of [
    ["FALSE", true, false],
    ["0", true, 0],
    ['""', true, ""],
    ["0.00", true, 0],
    ["0 USD", true, "0 USD"],
    ["NULL", true, null],
    ['"yes"', false, "yes"],
  ] as const) {
    const text = ledger(value, "60.00", plugin);
    const label = `closing: ${value}${plugin ? "" : " without check_closing"}`;
    const checked = await parseLedgerFiles({ [main]: text }, main);
    assert(
      checked.valid && failures(checked.errors).length === 0,
      `${label} checks clean, as bean-check does (got ${JSON.stringify(failures(checked.errors))})`,
    );
    const [, read] = await marker(text);
    assert(
      read === kept ||
        (typeof kept === "number" && Number(read) === kept) ||
        (typeof read === "object" &&
          read !== null &&
          formatCellValue(read) === kept),
      `BQL meta('closing') keeps ${label} as written, as bean-query does (got ${JSON.stringify(read)})`,
    );
  }

  // Every write preview and gate diffs this error list.
  const { factory } = committingRepo({ [main]: ledger("FALSE") });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/check-closing", userId: undefined };
  for (const value of ['"TRUE"', '"yes"']) {
    const projected = await projectNewLedgerErrors(
      await service.checkProjectedErrors({
        ...params,
        overlays: [
          {
            path: main,
            content: Buffer.from(ledger(value)).toString("base64"),
          },
        ],
      }),
      () => service.getErrors(params),
    );
    assert(
      projected.errorsBefore === 0 &&
        projected.newErrors.length === 1 &&
        projected.newErrors[0]?.message.startsWith(failed),
      `marking the partly repaid loan closing: ${value} previews one new Balance failed error (got ${JSON.stringify(projected)})`,
    );
    let refusal: unknown;
    try {
      refuseProjectedErrors(projected, "update");
    } catch (error) {
      refusal = error;
    }
    assert(
      refusal instanceof Error && refusal.message.includes(failed),
      `the write marked closing: ${value} is refused without allowInvalid (got ${String(refusal)})`,
    );
  }

  // w31-routine/606: any [A-Z] transaction or posting flag and date-glued
  // transaction headers trigger check_closing's zero-balance assertion and
  // strip the closing metadata key, matching stock Beancount 3.2.3.
  const variantLedger = (
    header: string,
    posting: string,
    value: string,
    repaid = "-50",
  ) =>
    [
      'plugin "beancount.plugins.check_closing"',
      "2026-01-01 open Assets:Loan USD",
      "2026-01-01 open Assets:Cash USD",
      '2026-01-02 * "Lend"',
      "  Assets:Loan  100 USD",
      "  Assets:Cash  -100 USD",
      header,
      posting.replace("AMOUNT", repaid),
      `    closing: ${value}`,
      `  Assets:Cash  ${repaid.startsWith("-") ? repaid.slice(1) : `-${repaid}`} USD`,
      "",
    ].join("\n");
  const variantFailed =
    "Balance failed for Assets:Loan: expected 0 USD, got 50 USD";
  for (const [label, header, posting] of [
    [
      "transaction flag A",
      '2026-01-03 A "Partial repay"',
      "  Assets:Loan  AMOUNT USD",
    ],
    [
      "transaction flag Z",
      '2026-01-03 Z "Partial repay"',
      "  Assets:Loan  AMOUNT USD",
    ],
    [
      "posting flag A",
      '2026-01-03 * "Partial repay"',
      "  A Assets:Loan  AMOUNT USD",
    ],
    [
      "date-glued star",
      '2026-01-03* "Partial repay"',
      "  Assets:Loan  AMOUNT USD",
    ],
    [
      "date-glued txn",
      '2026-01-03txn "Partial repay"',
      "  Assets:Loan  AMOUNT USD",
    ],
    [
      "date-glued letter A",
      '2026-01-03A "Partial repay"',
      "  Assets:Loan  AMOUNT USD",
    ],
    ["date-glued star+tag", "2026-01-03*#tag", "  Assets:Loan  AMOUNT USD"],
  ] as const) {
    const partial = variantLedger(header, posting, '"yes"');
    const checked = await parseLedgerFiles({ [main]: partial }, main);
    assert(
      !checked.valid,
      `${label} with closing: "yes" marks the partly repaid loan invalid`,
    );
    deepStrictEqual(
      failures(checked.errors),
      [variantFailed],
      `${label} with closing: "yes" emits the next-day zero-balance failure`,
    );
    deepStrictEqual(
      await marker(partial),
      [null, null],
      `${label} with closing: "yes" strips meta('closing') in BQL`,
    );

    const full = variantLedger(header, posting, '"yes"', "-100");
    const cleanFull = await parseLedgerFiles({ [main]: full }, main);
    assert(
      cleanFull.valid && failures(cleanFull.errors).length === 0,
      `${label} with closing: "yes" passes when fully repaid (got ${JSON.stringify(failures(cleanFull.errors))})`,
    );

    for (const [falsy, kept] of [
      ["FALSE", false],
      ['""', ""],
    ] as const) {
      const control = variantLedger(header, posting, falsy);
      const cleanControl = await parseLedgerFiles({ [main]: control }, main);
      assert(
        cleanControl.valid && failures(cleanControl.errors).length === 0,
        `${label} with closing: ${falsy} stays clean (got ${JSON.stringify(failures(cleanControl.errors))})`,
      );
      const [, read] = await marker(control);
      assert(
        read === kept,
        `${label} with closing: ${falsy} preserves meta('closing') in BQL (got ${JSON.stringify(read)})`,
      );
    }
  }
}

/**
 * A quoted string may span physical lines — unindented, blank and date-like
 * lines inside it are content (w4/m34). Each such entry must resolve its
 * complete source block, and the source-details marker probe must not land
 * inside the literal.
 */
/**
 * w4/301 and w5/1184: the Documents report and Journal both resolve paths from
 * the declaring file through the production worker clone and snapshot cache.
 */
async function verifyDocumentSourcePaths(): Promise<void> {
  const files: FileMap = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      'include "books/documents.bean"',
      'include "other/documents.bean"',
      '2026-10-19 document Assets:Cash "books/receipt.txt"',
      "",
    ].join("\n"),
    "books/documents.bean": '2026-10-21 document Assets:Cash "receipt.txt"\n',
    "other/documents.bean": '2026-10-22 document Assets:Cash "receipt.txt"\n',
    "books/receipt.txt": "qa root and included\n",
    "other/receipt.txt": "qa other include\n",
  };
  const repoPaths = Object.keys(files);
  for (const round of ["parsed", "cached"]) {
    const snapshot = await parseLedgerFiles(files, "main.bean", { repoPaths });
    assert(
      snapshot.valid && snapshot.errors.length === 0,
      `document source fixture is valid (${round})`,
    );
    const byDate = Object.fromEntries(
      collectDocuments(snapshot.directives).map((doc) => [doc.date, doc.path]),
    );
    deepStrictEqual(byDate, {
      "2026-10-19": "books/receipt.txt",
      "2026-10-21": "books/receipt.txt",
      "2026-10-22": "other/receipt.txt",
    });
    const journalByDate = Object.fromEntries(
      snapshot.directives
        .filter((directive) => directive.type === "document")
        .map((directive) => {
          const item = serializeDirective(directive);
          return [item.date, "filename" in item ? item.filename : null];
        }),
    );
    deepStrictEqual(journalByDate, byDate);
    assert(
      Object.values(byDate).every((path) => path in files),
      `every reported document path names a committed file (${round})`,
    );
  }
}

/**
 * w31-routine/629: a `time` window listed the clamp's carried price, the
 * last one of each pair from before the window, as a journal row.
 */
async function verifyWindowedJournalPrices(): Promise<void> {
  const journal = new LedgerJournalService(
    singleFileRepoFactory(
      [
        'option "operating_currency" "USD"',
        "2026-01-01 commodity VTI",
        "2026-05-29 price VTI 250.00 USD",
        "2026-06-05 price VTI 252.00 USD",
        "",
      ].join("\n"),
    ) as never,
    {} as never,
  );
  const listed = async (time: string) =>
    (
      await journal.getJournal({
        ledgerId: "synthetic/prices",
        userId: undefined,
        query: { time, directiveTypes: [DirectiveType.Price] },
      })
    ).data.map((item) => item.date);
  const month = await listed("2026-06");
  const day = await listed("2026-06-15");
  assert(
    JSON.stringify(month) === '["2026-06-05"]' && day.length === 0,
    `a window lists only its own prices (got ${JSON.stringify({ month, day })})`,
  );
  console.log(
    "✓ a time-windowed journal lists no price from before the window (w31-routine/629)",
  );
}

/**
 * w21/745: an entry written with flag S was missing from the journal, and R
 * or S ones from the export: both told synthetic entries by their flag.
 */
async function verifyWrittenReservedFlags(): Promise<void> {
  const journal = new LedgerJournalService(
    singleFileRepoFactory(
      [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Misc USD",
        "2026-01-01 open Equity:Opening USD",
        "2026-10-01 pad Assets:Cash Equity:Opening",
        "2026-10-02 balance Assets:Cash 100 USD",
        '2026-10-20 R "Refund flag R"',
        "  Expenses:Misc  -7.00 USD",
        "  Assets:Cash",
        '2026-10-20 S "Settled flag S"',
        "  Expenses:Misc  9.00 USD",
        "  Assets:Cash",
        "",
      ].join("\n"),
    ) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/flags", userId: undefined };
  const listed = (await journal.getJournal(params)).data.map(
    (item) => `${item.flag} ${item.narration}`,
  );
  assert(
    listed.includes("S Settled flag S") && listed.includes("R Refund flag R"),
    `the journal lists entries written with flags S and R (got ${JSON.stringify(listed)})`,
  );
  const windowed = (
    await journal.getJournal({ ...params, query: { time: "2026-10-15 - 2026-11-01" } })
  ).data.map((item) => `${item.flag} ${item.narration}`);
  assert(
    windowed.includes("S Settled flag S") &&
      !windowed.some((row) => row.includes("Summarization")),
    `a time window still hides the clamp's own summaries (got ${JSON.stringify(windowed)})`,
  );
  const { content } = await journal.plaintextJournal(params);
  assert(
    content.includes('2026-10-20 R "Refund flag R"') &&
      content.includes('2026-10-20 S "Settled flag S"') &&
      content.includes("2026-10-01 pad Assets:Cash Equity:Opening") &&
      !content.includes("Padding inserted"),
    `the export writes the R and S entries and the pad, not its padding:\n${content}`,
  );
  const reloaded = await parseLedgerFiles(
    { "main.beancount": content },
    "main.beancount",
  );
  assert(
    reloaded.valid,
    `the export reloads without errors (got ${JSON.stringify(reloaded.errors.map((e) => e.message))})`,
  );
  console.log(
    "✓ entries written with reserved flags are listed and exported (w21/745)",
  );
}

/**
 * w31-routine/145: the journal lists a stored query as a `Query` with its name and
 * BQL, as Fava 1.31's journal does and as the entries count counts it. It was
 * a `Custom` named after the query, and `directiveTypes: ["Query"]` matched
 * nothing.
 */
async function verifyQueryDirectiveJournal(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Cash USD",
    `2026-01-05 query "qa-q" "SELECT account WHERE account ~ 'Cash'"`,
    "",
  ].join("\n");
  const factory = singleFileRepoFactory(source);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/query", userId: undefined };
  const listed = await journal.getJournal({
    ...params,
    query: { time: "2026-01-05" },
  });
  const row = (listed.data as Array<Record<string, unknown>>).find(
    (item) => item.date === "2026-01-05",
  );
  const { entry_hash: entryHash, ...fields } = row ?? {};
  deepStrictEqual(fields, {
    directive_type: "Query",
    date: "2026-01-05",
    meta: null,
    name: "qa-q",
    query_string: "SELECT account WHERE account ~ 'Cash'",
  });
  assert(
    typeof entryHash === "string",
    "the journal lists a query directive as a Query with its name and query_string",
  );
  const totalOf = async (directiveType: DirectiveType) =>
    (
      await journal.getJournal({
        ...params,
        query: { directiveTypes: [directiveType] },
      })
    ).total;
  const queries = await totalOf(DirectiveType.Query);
  const customs = await totalOf(DirectiveType.Custom);
  assert(
    queries === 1 && customs === 0,
    `directiveTypes Query selects it and Custom does not (got Query ${queries}, Custom ${customs})`,
  );
  const counts = await new LedgerDataService(
    factory as never,
    {} as never,
  ).getEntriesCountPerType(params);
  const countOf = (type: string) =>
    counts.find((count) => count.type === type)?.number;
  assert(
    countOf("Query") === queries && countOf("Custom") === customs,
    `the entries count agrees with the journal (got Query ${countOf("Query")}, Custom ${countOf("Custom")})`,
  );
  const context = await journal.getContext({
    ...params,
    entryHash: entryHash as string,
  });
  assert(
    context.entry.directive_type === "Query" &&
      context.entry.name === "qa-q" &&
      context.slice.startsWith('2026-01-05 query "qa-q"'),
    `Entry Context reads the same Query entry (got ${JSON.stringify(context.entry)})`,
  );
}

/**
 * w31-routine/341: a journal Note row carries the tags and links the parse restores,
 * and `[]` for none, on the journal, the account journal and Entry Context,
 * as Fava 1.31 serialises them. With `link_documents`, a note that names a
 * document takes its `dok-` link as the transaction does, so the `^dok-`
 * filter and BQL `#notes` find it. Values from Fava 1.31's `FavaLedger`.
 */
async function verifyNoteTagsAndLinks(): Promise<void> {
  const tagged = [
    'option "operating_currency" "USD"',
    "2026-01-01 open Assets:Cash USD",
    '2026-08-30 note Assets:Cash "qa tagged note" #qa-r21 ^qa-r21-call',
    '2026-08-31 note Assets:Cash "plain note"',
    "",
  ].join("\n");
  const journal = new LedgerJournalService(
    singleFileRepoFactory(tagged) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/note-tags", userId: undefined };
  const marks = (row: Record<string, unknown> | undefined) => ({
    tags: row?.tags,
    links: row?.links,
  });
  const listed = (
    await journal.getJournal({ ...params, query: { filter: "#qa-r21" } })
  ).data as Array<Record<string, unknown>>;
  deepStrictEqual(
    listed.map((row) => [row.comment, marks(row)]),
    [["qa tagged note", { tags: ["qa-r21"], links: ["qa-r21-call"] }]],
    "the journal's note row carries its tags and links",
  );
  const { items } = (await journal.getAccountJournal({
    ...params,
    query: { account: "Assets:Cash" },
  })) as unknown as { items: { entry: Record<string, unknown> }[] };
  deepStrictEqual(
    items
      .filter((item) => item.entry.directive_type === "Note")
      .map((item) => [item.entry.comment, marks(item.entry)]),
    [
      ["plain note", { tags: [], links: [] }],
      ["qa tagged note", { tags: ["qa-r21"], links: ["qa-r21-call"] }],
    ],
    "the account journal's note rows carry their tags and links, [] for none",
  );
  const context = await journal.getContext({
    ...params,
    entryHash: listed[0].entry_hash as string,
  });
  deepStrictEqual(
    marks(context.entry as unknown as Record<string, unknown>),
    { tags: ["qa-r21"], links: ["qa-r21-call"] },
    "Entry Context's note carries its tags and links",
  );

  const linkedFiles = {
    "main.bean": [
      'option "operating_currency" "USD"',
      'plugin "fava.plugins.link_documents"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      '2026-08-30 document Assets:Cash "qa/docs/receipt.pdf"',
      '2026-08-30 note Assets:Cash "note with receipt" #qa-r21',
      '  document: "receipt.pdf"',
      '2026-08-30 * "txn with receipt"',
      '  document: "receipt.pdf"',
      "  Assets:Cash   -1.00 USD",
      "  Expenses:Food  1.00 USD",
      "",
    ].join("\n"),
    "qa/docs/receipt.pdf": "",
  };
  const linkedJournal = new LedgerJournalService(
    fileMapRepoFactory(linkedFiles) as never,
    {} as never,
  );
  const byLink = await linkedJournal.getJournal({
    ledgerId: "synthetic/note-dok",
    userId: undefined,
    query: { filter: "^dok-2026-08-30" },
  });
  deepStrictEqual(
    (byLink.data as Array<Record<string, unknown>>)
      .map((row) => [row.directive_type, marks(row)])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    [
      ["Document", { tags: ["linked"], links: ["dok-2026-08-30"] }],
      ["Note", { tags: ["qa-r21"], links: ["dok-2026-08-30"] }],
      ["Transaction", { tags: [], links: ["dok-2026-08-30"] }],
    ],
    "link_documents links a note that names a document, as Fava 1.31 does",
  );
  const notes = await queryLedgerFilesResult(
    linkedFiles,
    "main.bean",
    "SELECT comment, tags, links FROM #notes",
  );
  deepStrictEqual(
    notes.rows,
    [["note with receipt", ["qa-r21"], ["dok-2026-08-30"]]],
    "BQL #notes reads the note's dok- link",
  );
  console.log(
    "✓ a note's tags and links reach its journal row, and link_documents links it (w31-routine/341)",
  );
}

/**
 * w31-routine/389: a journal row names the file each `document*` value links to, as
 * Fava 1.31's `statement_path` finds it, with and without
 * `fava.plugins.link_documents`, on the journal, the account journal and
 * Entry Context. The answers are Fava's for the same files on 2026-12-05;
 * each "names nothing" was its StatementNotFoundError, or for the bare date
 * StatementMetadataInvalidError.
 */
async function verifyDocumentFiles(): Promise<void> {
  const ledger = (plugin: boolean) => ({
    "main.bean": [
      'option "operating_currency" "USD"',
      ...(plugin ? ['plugin "fava.plugins.link_documents"'] : []),
      'include "books/2024.bean"',
      "2024-01-01 open Assets:Cash USD",
      "2024-01-01 open Expenses:Food USD",
      "2024-01-01 open Expenses:Rent USD",
      '2024-01-05 document Expenses:Food "receipts/2024-01-05.pdf"',
      '2024-01-06 * "main path"',
      '  document: "receipts/2024-01-05.pdf"',
      "  Assets:Cash   -1.00 USD",
      "  Expenses:Food  1.00 USD",
      '2024-01-07 * "basename on food"',
      '  document: "2024-01-05.pdf"',
      "  Assets:Cash   -2.00 USD",
      "  Expenses:Food  2.00 USD",
      '2024-01-08 * "basename off food"',
      '  document: "2024-01-05.pdf"',
      "  Assets:Cash   -3.00 USD",
      "  Expenses:Rent  3.00 USD",
      '2024-01-09 * "bare date"',
      "  document: 2024-01-05",
      "  Assets:Cash   -4.00 USD",
      "  Expenses:Food  4.00 USD",
      '2024-01-11 * "posting receipt"',
      "  Assets:Cash   -6.00 USD",
      "  Expenses:Food  6.00 USD",
      '    document: "2024-01-05.pdf"',
      '2024-01-12 document Expenses:Food "scans/1001"',
      '2024-01-13 * "bare number"',
      "  document: 1001",
      "  Assets:Cash   -7.00 USD",
      "  Expenses:Food  7.00 USD",
      '2024-01-14 * "quoted number"',
      '  document: "1001"',
      "  Assets:Cash   -8.00 USD",
      "  Expenses:Food  8.00 USD",
      "",
    ].join("\n"),
    "books/2024.bean": [
      '2024-01-10 * "books path"',
      '  document: "receipts/2024-01-05.pdf"',
      "  Assets:Cash   -5.00 USD",
      "  Expenses:Food  5.00 USD",
      "",
    ].join("\n"),
    "receipts/2024-01-05.pdf": "",
    "scans/1001": "",
  });
  const receipt = { document: "receipts/2024-01-05.pdf" };
  const expected = {
    "main path": [receipt, []],
    "basename on food": [receipt, []],
    "basename off food": [undefined, []],
    "bare date": [undefined, []],
    "books path": [undefined, []],
    "posting receipt": [undefined, [1, receipt]],
    "bare number": [undefined, []],
    "quoted number": [{ document: "scans/1001" }, []],
  };
  type Row = {
    narration?: string;
    document_files?: Record<string, string>;
    postings?: { document_files?: Record<string, string> }[];
    entry_hash?: string;
  };
  const named = (rows: Row[]) =>
    Object.fromEntries(
      rows
        .filter((row) => row.narration !== undefined)
        .map((row) => [
          row.narration,
          [
            row.document_files,
            (row.postings ?? []).flatMap((posting, position) =>
              posting.document_files ? [position, posting.document_files] : [],
            ),
          ],
        ]),
    );
  for (const plugin of [false, true]) {
    const journal = new LedgerJournalService(
      fileMapRepoFactory(ledger(plugin)) as never,
      {} as never,
    );
    const params = {
      ledgerId: `synthetic/document-files-${plugin}`,
      userId: undefined,
    };
    const label = plugin ? "with link_documents" : "without a plugin";
    const rows = (
      await journal.getJournal({
        ...params,
        query: { limit: 100, directiveTypes: ["Transaction" as never] },
      })
    ).data as Row[];
    deepStrictEqual(
      named(rows),
      expected,
      `the journal names each document* value's file as Fava does, ${label}`,
    );
    const accountRows = async (account: string) =>
      named(
        (
          (await journal.getAccountJournal({
            ...params,
            query: { account, limit: 100 },
          })) as unknown as { items: { entry: Row }[] }
        ).items.map((item) => item.entry),
      );
    deepStrictEqual(
      { ...(await accountRows("Expenses:Food")), ...(await accountRows("Expenses:Rent")) },
      expected,
      `the account journal names the same files, ${label}`,
    );
    const contexts: Row[] = [];
    for (const row of rows) {
      const context = await journal.getContext({
        ...params,
        entryHash: row.entry_hash!,
      });
      contexts.push(context.entry as Row);
    }
    deepStrictEqual(
      named(contexts),
      expected,
      `Entry Context names the same files, ${label}`,
    );
  }
  console.log(
    "✓ journal rows name the file each document* value links to, as Fava's statement_path (w31-routine/389)",
  );
}

/**
 * w31-routine/146: a typed `open` booked HIFO or STRICT_WITH_SIZE renders text the
 * engine parses and books as stock does: HIFO sells the 300 and 200 USD lots,
 * and STRICT_WITH_SIZE takes the one lot whose size matches the sale.
 */
async function verifyTypedOpenBooking(): Promise<void> {
  const open = (account: string, booking: "HIFO" | "STRICT_WITH_SIZE") =>
    entryInputToText({
      type: "open",
      entry: { date: "2026-01-02", account, currencies: ["VTI"], booking },
    });
  const source = [
    open("Assets:Hifo", "HIFO"),
    open("Assets:Sized", "STRICT_WITH_SIZE"),
    "2026-01-02 open Equity:Opening",
    "2026-01-02 open Income:Gains USD",
    '2026-01-03 * "buys"',
    "  Assets:Hifo   1 VTI {100 USD}",
    "  Assets:Hifo   1 VTI {300 USD}",
    "  Assets:Hifo   1 VTI {200 USD}",
    "  Assets:Sized  2 VTI {100 USD}",
    "  Assets:Sized  1 VTI {200 USD}",
    "  Equity:Opening",
    '2026-01-04 * "sells"',
    "  Assets:Hifo  -2 VTI {}",
    "  Assets:Sized -1 VTI {}",
    "  Equity:Opening  800 USD",
    "  Income:Gains",
    "",
  ].join("\n");
  const snapshot = await parseLedgerFiles(
    { "main.beancount": source },
    "main.beancount",
  );
  deepStrictEqual(snapshot.errors, []);
  const sells = snapshot.directives.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "sells",
  );
  const lots =
    sells?.type === "transaction"
      ? sells.postings
          .filter((posting) => posting.units?.currency === "VTI")
          .map((posting) => [
            posting.account,
            posting.units?.number,
            bookedCostPerUnit(posting)?.number.toFixed(),
          ])
      : [];
  lots.sort((a, b) => String(a).localeCompare(String(b)));
  deepStrictEqual(lots, [
    ["Assets:Hifo", "-1", "200"],
    ["Assets:Hifo", "-1", "300"],
    ["Assets:Sized", "-1", "200"],
  ]);
  console.log(
    "✓ a typed open booked HIFO or STRICT_WITH_SIZE parses and books as stock does",
  );
}

/**
 * w31-routine/182: stock Beancount 3.2.3's loader adds each included file's
 * `operating_currency` to the entry file's, files in its breadth-first load
 * order, without duplicates (`aggregate_options_map`). Each `stock` list is
 * `loader.load_file("main.bean")[2]["operating_currency"]` on the same files.
 * The engine reads no option from an included file, so the parse adds them.
 */
async function verifyIncludedOperatingCurrencies(): Promise<void> {
  const household = {
    "main.bean": [
      'option "title" "EUR household"',
      'include "settings.bean"',
      "",
      "2026-01-01 open Assets:Bank EUR",
      "2026-01-01 open Assets:Broker VTI",
      "2026-01-01 open Assets:Broker:Cash USD",
      "2026-01-01 open Equity:Opening",
      '2026-01-02 * "Opening"',
      "  Assets:Bank  1000.00 EUR",
      "  Assets:Broker:Cash  1000.00 USD",
      "  Equity:Opening",
      '2026-01-03 * "Buy VTI"',
      "  Assets:Broker  5 VTI {100.00 USD}",
      "  Assets:Broker:Cash  -500.00 USD",
      "2026-06-30 price VTI 120.00 USD",
      "2026-06-30 price USD 0.90 EUR",
      "",
    ].join("\n"),
    "settings.bean": 'option "operating_currency" "EUR"\n',
  };
  const cases: Array<[string, FileMap, string[]]> = [
    [
      "an entry file's USD and an included file's EUR",
      {
        "main.bean": [
          'option "operating_currency" "USD"',
          'include "settings.bean"',
          "2026-01-01 open Assets:Bank USD",
          "",
        ].join("\n"),
        "settings.bean": 'option "operating_currency" "EUR"\n',
      },
      ["USD", "EUR"],
    ],
    ["a currency declared only in an included file", household, ["EUR"]],
    [
      "nested includes, breadth first, a repeat dropped",
      {
        "main.bean": [
          'option "operating_currency" "USD"',
          'include "a.bean"',
          'include "b.bean"',
          'option "operating_currency" "GBP"',
          "2026-01-01 open Assets:Bank USD",
          "",
        ].join("\n"),
        "a.bean": 'option "operating_currency" "EUR"\ninclude "c.bean"\n',
        "b.bean": 'option "operating_currency" "CHF"\n',
        "c.bean":
          'option "operating_currency" "JPY"\noption "operating_currency" "USD"\n',
      },
      ["USD", "GBP", "EUR", "CHF", "JPY"],
    ],
  ];
  for (const [label, files, stock] of cases) {
    const snapshot = await parseLedgerFiles(files, "main.bean");
    deepStrictEqual(
      snapshot.options.operating_currencies,
      stock,
      `${label}: ${JSON.stringify(snapshot.options.operating_currencies)}`,
    );
    assert(
      snapshot.valid,
      `${label} reads ${JSON.stringify(stock)}, as stock's loader does`,
    );
  }
  // With no `conversion`, a report values in that currency, as `bea report
  // holdings` does: the 5 VTI at 120.00 USD, at 0.90 EUR, are 540.00 EUR.
  const finance = new LedgerFinanceService(
    fileMapRepoFactory(household) as never,
    {} as never,
  );
  const sheet = await finance.getBalanceSheet({
    ledgerId: "synthetic/included-operating-currency",
    userId: undefined,
  });
  const broker = sheet.assets_hierarchy_data.children.find(
    (node) => node.account === "Assets:Broker",
  )?.balance;
  assert(
    Object.keys(broker ?? {}).join() === "EUR" && Number(broker?.EUR) === 540,
    `a ledger whose currency is declared only in an included file reports in it, not USD (got ${JSON.stringify(broker)})`,
  );
}

async function verifyMultilineSources(): Promise<void> {
  const notes = [
    'qa "quoted" C:\\qa\\receipts\nsecond line\nthird line',
    "first\n\nafter a blank line",
    "first\n2024-03-02 open Assets:Phantom",
    "indented\n  second line",
  ];
  const noteBlocks = notes.map(
    (comment, index) =>
      `2024-03-0${index + 1} note Assets:Cash "${comment.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`,
  );
  const txnBlock = [
    '2024-03-09 * "Payee" "two-line',
    'narration"',
    "  Expenses:Food   1.25 USD",
    "  Assets:Cash",
  ].join("\n");
  const tail = "2024-03-10 note Assets:Cash \"after\"";
  const source = [
    "2024-01-01 open Assets:Cash",
    "2024-01-01 open Expenses:Food",
    "",
    ...noteBlocks.flatMap((block) => [block, ""]),
    txnBlock,
    "",
    tail,
    "",
  ].join("\n");
  const files: FileMap = { "main.beancount": source };

  const plain = await parseLedgerFiles(files, "main.beancount");
  assert(plain.valid, "multiline-string ledger is valid");
  const probed = await parseLedgerFilesInProcess(files, "main.beancount", {
    includeSourceDetails: true,
  });
  const comments = probed.directives
    .filter((directive) => directive.type === "note")
    .map((directive) => (directive as { comment: string }).comment);
  deepStrictEqual(comments, [...notes, "after"]);
  console.log("✓ multiline literals parse exactly as written");
  assert(
    probed.directives.length === plain.directives.length,
    "source-details probe adds no phantom directive",
  );

  const ids = buildEntryIdMap(plain.directives);
  const expected = [...noteBlocks, txnBlock, tail];
  const resolvable = plain.directives.filter(
    (directive) => directive.type === "note" || directive.type === "transaction",
  );
  for (const [index, directive] of resolvable.entries()) {
    const id = ids.get(directive);
    assert(id !== undefined, `multiline entry ${index} has an entry ID`);
    // The probe's marker must follow the whole header, outside the literal,
    // or the entry gets no source details at all.
    const startLine = source.split("\n").indexOf(expected[index].split("\n")[0]);
    assert(
      probed.sourceDetails?.[id]?.lineno === startLine + 1,
      `multiline entry ${index} carries probe source details at its line`,
    );
    const found = await findEntrySliceWithFullLedger(
      files,
      "main.beancount",
      id,
    );
    assert(
      found?.slice === expected[index] &&
        source.split("\n")[found.startLine] === expected[index].split("\n")[0],
      `multiline entry ${index} resolves its complete source block`,
    );
  }
}

/**
 * w31-routine/212: Beancount starts an account part with any decimal digit,
 * and a later part with any character its lexer takes. rustledger 0.24.0
 * started one only with a letter it read (`Lu`, `Lt`, `Lo`) or 0-9 and read
 * `Assets:Qa:Bank:۱۲۳۴` as `Assets:Qa:Bank`, so the parse refused each such
 * line. Since 0.25 the engine reads every part as written, as stock 3.2.3
 * does, and the ledger service reads it so too (w6/m14). The raw-engine
 * assertion says when an engine bump cuts the account again.
 */
async function verifyUnreadableAccountParts(): Promise<void> {
  const account = "Assets:Qa:Bank:۱۲۳۴";
  const files: FileMap = {
    "main.bean": [
      "2026-01-01 open Assets:Qa:Cash USD",
      `2026-08-30 open ${account} USD`,
      '  qa: "qa-1"',
      `2026-08-30 note ${account} "statement received"`,
      '2026-08-30 * "deposit"',
      `  ${account}  5.00 USD`,
      "  Assets:Qa:Cash  -5.00 USD",
      `2026-08-31 close ${account}`,
      "2026-08-31 open Assets:Qa:Bank:X١ USD",
      "2026-08-31 open Assets:Qa:Bank:12 USD",
      "2026-08-31 open Assets:१२ USD",
      "2026-08-31 open Assets:Qa:Wallet:€x USD",
      "",
    ].join("\n"),
  };
  // Stock bean-check 3.2.3 reads the ledger clean, and its accounts so.
  const stockAccounts = [
    "Assets:Qa:Bank:12",
    "Assets:Qa:Bank:X١",
    `${account}`,
    "Assets:Qa:Cash",
    "Assets:Qa:Wallet:€x",
    "Assets:१२",
  ];
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(files, "main.bean");
  const rawOpens = raw
    .getDirectives()
    .flatMap((directive) =>
      directive.type === "open" ? [directive.account] : [],
    );
  raw.free();
  assert(
    rawOpens.includes(account) &&
      rawOpens.includes("Assets:Qa:Wallet:€x") &&
      !rawOpens.includes("Assets:Qa:Bank"),
    `the raw engine reads ${account} and Assets:Qa:Wallet:€x as written, not as their parents (got ${JSON.stringify(rawOpens)})`,
  );
  const snapshot = await parseLedgerFiles(files, "main.bean");
  deepStrictEqual(
    snapshot.errors.map(
      (error) => `${error.line}:${error.column} ${error.code} ${error.message}`,
    ),
    [],
    "a part in another script's digits or starting with any other character reads clean, as in stock",
  );
  const accounts = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT account FROM #accounts ORDER BY account",
  );
  deepStrictEqual(
    accounts.rows,
    stockAccounts.map((name) => [name]),
    "BQL lists each account as written, as stock does",
  );
  const journal = await queryLedgerFilesResult(
    files,
    "main.bean",
    `SELECT date, narration, str(position) WHERE account = '${account}'`,
  );
  deepStrictEqual(
    journal.rows,
    [["2026-08-30", "deposit", "5.00 USD"]],
    "the deposit is booked to the account it names",
  );
  console.log(
    "✓ an account part in another script's digits, or starting with any other character, reads as written, as in stock (w31-routine/212)",
  );
}

/**
 * A worker whose engine instance traps must not poison the requests after it.
 *
 * An engine instance that traps is unusable from then on, and every later
 * task on that thread — parses for unrelated ledgers included — fails with
 * `memory access out of bounds` until the thread is replaced. 0.24 trapped on
 * a long BQL expression chain; 0.25 refuses one past its nesting bound
 * itself (w6/m14), and still traps on an include chain 4096 files deep
 * (`include-depth.ts`). This check pins both: the API-thread guard and the
 * engine refuse the chain, and a trap forced past the include guard costs
 * exactly one request.
 *
 * Runs with a single worker so a replacement cannot be mistaken for a second
 * healthy thread that happened to pick up the work.
 */
async function verifyPoisonedWorkerRecovery(): Promise<void> {
  const files: FileMap = {
    "main.beancount": `2024-01-01 open Assets:Cash USD
2024-01-01 open Equity:Opening USD

2024-01-02 * "seed"
  Assets:Cash  100.00 USD
  Equity:Opening
`,
  };
  const normal = "SELECT account, sum(position) GROUP BY account";
  const overScale = `SELECT 1 WHERE ${Array.from({ length: 4001 }, () => "1").join(" AND ")}`;

  // The guard is the actual protection: this never reaches a worker in prod.
  assert(
    bqlComplexityRefusal(overScale) !== undefined,
    "the complexity guard refuses an over-scale chain",
  );
  assert(
    bqlComplexityRefusal(normal) === undefined,
    "the complexity guard accepts an ordinary query",
  );

  const pool = new RustledgerWorkerPool({ workerCount: 1 });
  try {
    assert(
      (await pool.query(files, "main.beancount", normal)).rows.length === 2,
      "baseline query runs on a fresh worker",
    );

    const forced = await pool.query(files, "main.beancount", overScale).then(
      (result) => result.columns.length === 0 && result.errors.length > 0,
      () => true,
    );
    assert(forced, "the engine rejects a chain forced past the guard");

    // The pool skips the request thread's include guard, so this traps.
    const deep: FileMap = { "main.bean": 'include "c/f0.txt"\n' };
    for (let n = 0; n < 4096; n += 1) {
      deep[`c/f${n}.txt`] = n + 1 < 4096 ? `include "f${n + 1}.txt"\n` : "";
    }
    const trapped = await pool.parse(deep, "main.bean", { applyTsPlugins: false }).then(
      () => false,
      () => true,
    );
    assert(trapped, "an include chain 4096 deep forced past the guard traps its worker");

    // Before the fix every one of these failed, permanently.
    assert(
      (await pool.query(files, "main.beancount", normal)).rows.length === 2,
      "the query right after the trap succeeds on a replacement worker",
    );
    const after = await pool.parse(files, "main.beancount", {
      applyTsPlugins: false,
    });
    assert(
      after.valid && after.directiveCount === 3,
      "an unrelated parse after the trap succeeds (the reported 500s were parses)",
    );
  } finally {
    await pool.close();
  }
}

/**
 * `MAX_NESTED_SELECTS` refuses no nesting the engine answers. An engine that
 * reads SELECTs nested deeper fails here, and the limit can rise with it.
 */
async function verifyNestedSelects(): Promise<void> {
  const files: FileMap = {
    "main.bean": `2026-01-01 open Assets:Cash USD
2026-01-01 open Income:Salary USD
2026-01-02 * "Pay"
  Assets:Cash  10 USD
  Income:Salary
`,
  };
  for (const select of ["SELECT *", "SELECT date"]) {
    const query = nestedSelects(20, select);
    assert(
      bqlComplexityRefusal(query) === undefined,
      `20 nested ${select} are admitted`,
    );
    const answered = await queryLedgerFilesResult(
      files,
      "main.bean",
      normalizeBqlQueryForEngine(query),
    );
    deepStrictEqual(
      answered.rows,
      [["2026-01-02"], ["2026-01-02"]],
      `20 nested ${select} are answered`,
    );
    const deepest = await queryLedgerFilesResult(
      files,
      "main.bean",
      nestedSelects(MAX_NESTED_SELECTS, select),
    );
    assert(
      deepest.errors.some(({ message }) => /nesting too deep/.test(message)),
      `the engine refuses ${MAX_NESTED_SELECTS} nested ${select} itself`,
    );
  }
}

/**
 * w31-routine/545: `bql-select-aliases.ts` (`sourceSelectHeaders` and
 * `extractSelectAliasInfo`) must not cut the SELECT list at bare
 * `AS <clause-keyword>` aliases or mistake `AS pivot` for `PIVOT BY`. Pins
 * live `LedgerShellService.queryShell` and `queryShellText` headers, empty-row
 * `dtype` attribution, metadata key ordering, and genuine `PIVOT BY` controls.
 */
async function verifySelectAliasKeywordHeaders(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Bank:Checking USD",
    "2026-01-01 open Expenses:Food USD",
    '2026-01-02 * "Cafe" "coffee"',
    "  Expenses:Food          10.00 USD",
    '    zeta: "last"',
    '    alpha: "first"',
    "  Assets:Bank:Checking  -10.00 USD",
    '2026-02-02 * "Market" "groceries"',
    "  Expenses:Food          25.00 USD",
    "  Assets:Bank:Checking  -25.00 USD",
    "",
  ].join("\n");

  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const base = {
    ledgerId: "synthetic/select-alias-keyword-headers",
    userId: undefined,
  };

  for (const kw of [
    "from",
    "where",
    "group",
    "order",
    "limit",
    "having",
    "pivot",
    "select",
    "as",
  ]) {
    const single = await shell.queryShell({
      ...base,
      query: `SELECT account AS ${kw} LIMIT 1`,
    });
    deepStrictEqual(
      single.table?.types,
      [{ name: kw, dtype: "str" }],
      `SELECT account AS ${kw} LIMIT 1 keeps column name "${kw}" (w31-routine/545)`,
    );
    const singleText = await shell.queryShellText({
      ...base,
      query: `SELECT account AS ${kw} LIMIT 1`,
    });
    assert(
      singleText.text.split("\n")[0]?.trim() === kw,
      `queryShellText header for AS ${kw} is "${kw}" (got ${JSON.stringify(singleText.text.split("\n")[0])})`,
    );
  }

  const withOpenFrom = await shell.queryShell({
    ...base,
    query: "SELECT account AS where FROM open ON 2026-01-01 LIMIT 1",
  });
  deepStrictEqual(
    withOpenFrom.table?.types,
    [{ name: "where", dtype: "str" }],
    "AS where before FROM open ON keeps column name 'where' (w31-routine/545)",
  );

  for (const kw of ["from", "where", "pivot"] as const) {
    const empty = await shell.queryShell({
      ...base,
      query: `SELECT date AS ${kw}, payee AS number, 1+1 WHERE FALSE`,
    });
    deepStrictEqual(
      empty.table?.types,
      [
        { name: kw, dtype: "unknown" },
        { name: "number", dtype: "unknown" },
        { name: "1+1", dtype: "Decimal" },
      ],
      `SELECT date AS ${kw}, payee AS number, 1+1 WHERE FALSE preserves dtype and verbatim '1+1' (w31-routine/545)`,
    );
    const emptyText = await shell.queryShellText({
      ...base,
      query: `SELECT date AS ${kw}, payee AS number, 1+1 WHERE FALSE`,
    });
    deepStrictEqual(
      emptyText.rowCount,
      0,
      `queryShellText rowCount for WHERE FALSE past AS ${kw} is 0`,
    );
    const nonEmptyText = await shell.queryShellText({
      ...base,
      query: `SELECT date AS ${kw}, payee AS number, 1+1 LIMIT 1`,
    });
    const headerLine = nonEmptyText.text.split("\n")[0] ?? "";
    assert(
      headerLine.includes(kw) &&
        headerLine.includes("number") &&
        headerLine.includes("1+1") &&
        !headerLine.includes("1 + 1"),
      `queryShellText preserves verbatim '1+1' past AS ${kw} (got ${JSON.stringify(headerLine)})`,
    );
  }

  const pivotAlias = await shell.queryShell({
    ...base,
    query: "SELECT 1+1, date AS pivot LIMIT 1",
  });
  deepStrictEqual(
    pivotAlias.table?.types,
    [
      { name: "1+1", dtype: "Decimal" },
      { name: "pivot", dtype: "date" },
    ],
    "SELECT 1+1, date AS pivot LIMIT 1 preserves verbatim '1+1' header (w31-routine/545)",
  );
  const pivotAliasText = await shell.queryShellText({
    ...base,
    query: "SELECT 1+1, date AS pivot LIMIT 1",
  });
  const pivotHeaderLine = pivotAliasText.text.split("\n")[0] ?? "";
  assert(
    pivotHeaderLine.includes("1+1") &&
      !pivotHeaderLine.includes("1 + 1") &&
      pivotHeaderLine.includes("pivot"),
    `queryShellText preserves verbatim '1+1' with AS pivot (got ${JSON.stringify(pivotHeaderLine)})`,
  );
  const pivotAliasGrouped = await shell.queryShell({
    ...base,
    query: "SELECT 1+1, date AS pivot GROUP BY 1, pivot ORDER BY pivot LIMIT 1",
  });
  deepStrictEqual(
    pivotAliasGrouped.table?.types,
    [
      { name: "1+1", dtype: "Decimal" },
      { name: "pivot", dtype: "date" },
    ],
    "AS pivot referenced in GROUP BY / ORDER BY preserves verbatim '1+1' header (w31-routine/545)",
  );

  const metaPastFrom = await shell.queryShell({
    ...base,
    query:
      "SELECT date AS from, meta AS m WHERE account = 'Expenses:Food' LIMIT 1",
  });
  deepStrictEqual(
    metaPastFrom.table?.types,
    [
      { name: "from", dtype: "date" },
      { name: "m", dtype: "object" },
    ],
    "meta AS m past AS from keeps object dtype (w31-routine/545)",
  );
  deepStrictEqual(
    metaPastFrom.table?.rows,
    // Since 0.25 a posting's meta carries its location first, as stock's does (w6/m14).
    [["2026-01-02", 'filename: "main.bean", lineno: 4, zeta: "last", alpha: "first"']],
    "meta AS m past AS from keeps written metadata key order (w31-routine/545)",
  );

  const realPivot = await shell.queryShell({
    ...base,
    query:
      "SELECT account, month(date), sum(number) GROUP BY 1, 2 PIVOT BY 1, 2",
  });
  deepStrictEqual(
    realPivot.table?.types.map((t) => t.name),
    ["account/month(date)", "1", "2"],
    "real PIVOT BY still abstains from sourceSelectHeaders (w31-routine/545)",
  );
  const aliasWithRealPivot = await shell.queryShell({
    ...base,
    query:
      "SELECT account AS pivot, month(date), sum(number) GROUP BY pivot, 2 PIVOT BY 1, 2",
  });
  deepStrictEqual(
    aliasWithRealPivot.table?.types.map((t) => t.name),
    ["pivot/month(date)", "1", "2"],
    "AS pivot combined with real PIVOT BY still abstains from sourceSelectHeaders (w31-routine/545)",
  );

  console.log(
    "✓ bql-select-aliases preserves headers, dtypes, and meta ordering across bare keyword aliases (w31-routine/545)",
  );
}

async function verifyQueryWithBalanceDiagnostic(): Promise<void> {
  const files = {
    "main.bean": [
      "2024-01-01 open Assets:Cash USD",
      "2024-01-01 open Equity:Opening USD",
      '2024-01-02 * "Opening"',
      "  Assets:Cash 10 USD",
      "  Equity:Opening -10 USD",
      "2024-01-03 balance Assets:Cash 20 USD",
      "",
    ].join("\n"),
  };
  const snapshot = await parseLedgerFiles(files, "main.bean");
  assert(
    snapshot.errors.some((error) => error.code === "E2001"),
    "the failed balance is still reported by ledger validation",
  );
  const result = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT account WHERE account = 'Assets:Cash'",
  );
  assert(
    result.errors.length === 0 &&
      result.rows.length === 1 &&
      result.rows[0]?.[0] === "Assets:Cash",
    "a recoverable balance diagnostic does not refuse a valid query",
  );
  const invalid = await queryLedgerFilesResult(files, "main.bean", "SELECT (");
  assert(
    invalid.columns.length === 0 && invalid.errors.length > 0,
    "an invalid query still refuses on a ledger with a balance diagnostic",
  );
}

async function verifyEngineVersion(): Promise<void> {
  const version = await getRustledgerVersion();
  const pinned = JSON.parse(
    readFileSync(join(__dirname, "../package.json"), "utf8"),
  ).dependencies["@rustledger/wasm"];
  assert(
    version === pinned,
    version === pinned
      ? `the engine is the pinned @rustledger/wasm ${pinned}`
      : `the installed @rustledger/wasm is ${version}, package.json pins ${pinned}: run \`yarn install\``,
  );
}

async function verifyIncludedFileParse(): Promise<void> {
  const snapshot = await parseLedgerFiles(FILES, "main.beancount");
  assert(snapshot.valid, "multi-file ledger with include is valid");
  assert(
    snapshot.directiveCount === 5,
    `directiveCount is 5 (got ${snapshot.directiveCount})`,
  );
  assert(
    snapshot.options.operating_currencies.includes("USD"),
    "operating currency USD parsed from options",
  );
  const types = snapshot.directives.map((directive) => directive.type);
  assert(
    types.filter((type) => type === "transaction").length === 2,
    "two transactions parsed",
  );
}

async function verifyPadExpansion(): Promise<void> {
  const paddedSnapshot = await parseLedgerFiles(
    PAD_FILES,
    "main.beancount",
  );
  const paddingTransactions = paddedSnapshot.directives.filter(
    (directive) =>
      directive.type === "transaction" && directive.flag === "P",
  );
  assert(
    paddingTransactions.length === 1,
    "pad expansion adds one synthetic transaction to the report stream",
  );
  const paddedPrices = buildPriceMap(paddedSnapshot.directives);
  const assets = accountHierarchy(
    paddedSnapshot.directives,
    "Assets",
    "USD",
    paddedPrices,
  );
  assert(
    assets.balance_children.USD === "100",
    "pad-generated postings populate the asset hierarchy",
  );
  const netWorth = accountBalanceSeries(
    paddedSnapshot.directives,
    "month",
    ["Assets", "Liabilities"],
    "USD",
    paddedPrices,
  );
  assert(
    netWorth.at(-1)?.balance.USD === "100",
    "pad-generated postings populate the net-worth series",
  );
  const paddedPluginQuery = await queryLedgerFilesResult(
    PAD_PLUGIN_FILES,
    "main.beancount",
    "BALANCES",
  );
  const paddedCashRow = paddedPluginQuery.rows.find(
    (row) => row[0] === "Assets:Cash",
  );
  const paddedCashBalance = paddedCashRow?.[1] as
    | { positions?: Array<{ units?: { number?: string } }> }
    | undefined;
  assert(
    paddedCashBalance?.positions?.[0]?.units?.number === "100",
    "BQL materializes a transformed pad stream exactly once",
  );
}

async function verifyIncludeForms(): Promise<void> {
  // Non-.bean include: beancount permits `include "accounts.txt"`. The loader
  // fetches such files into the FileMap; confirm the WASM actually resolves the
  // include from a non-.bean key (relative to the including file) end-to-end.
  const nonBeanInclude = await parseLedgerFiles(
    {
      "main.beancount":
        'include "accounts.txt"\n\n2024-02-01 * "x"\n  Assets:Checking 1 USD\n  Income:Salary -1 USD\n',
      "accounts.txt":
        "2024-01-01 open Assets:Checking USD\n2024-01-01 open Income:Salary USD\n",
    },
    "main.beancount",
  );
  assert(nonBeanInclude.valid, "ledger with a non-.bean include is valid");
  assert(
    nonBeanInclude.directives.some(
      (d) => d.type === "open" && d.account === "Assets:Checking",
    ),
    "open directive from the included accounts.txt is present",
  );

  // Glob include (#7): the engine expands `include "accounts/*.txt"` against the
  // FileMap, so the loader loading the matching blobs is sufficient.
  const globInclude = await parseLedgerFiles(
    {
      "main.beancount":
        'include "accounts/*.txt"\n\n2024-02-01 * "x"\n  Assets:A 1 USD\n  Assets:B -1 USD\n',
      "accounts/a.txt": "2024-01-01 open Assets:A USD\n",
      "accounts/b.txt": "2024-01-01 open Assets:B USD\n",
    },
    "main.beancount",
  );
  assert(
    globInclude.valid &&
      globInclude.directives.filter((d) => d.type === "open").length === 2,
    "glob include expands to all matching files in the FileMap",
  );
}

async function verifyDuplicateEntryIds(): Promise<void> {
  // Duplicate-entry disambiguation: two byte-identical transactions share one
  // content hash, so buildEntryIdMap must give them distinct IDs (base, base:1).
  const dupLedger = await parseLedgerFiles(
    {
      "main.beancount":
        '2024-01-01 open Assets:Cash USD\n2024-01-01 open Expenses:Coffee USD\n\n2024-02-01 * "coffee"\n  Expenses:Coffee   5.00 USD\n  Assets:Cash      -5.00 USD\n\n2024-02-01 * "coffee"\n  Expenses:Coffee   5.00 USD\n  Assets:Cash      -5.00 USD\n',
    },
    "main.beancount",
  );
  const dupTxns = dupLedger.directives.filter((d) => d.type === "transaction");
  assert(dupTxns.length === 2, "two identical transactions parsed");
  assert(
    hashEntry(dupTxns[0]) === hashEntry(dupTxns[1]),
    "identical transactions share one content hash",
  );
  const dupIds = buildEntryIdMap(dupLedger.directives);
  const idA = dupIds.get(dupTxns[0]);
  const idB = dupIds.get(dupTxns[1]);
  assert(
    idA !== idB && idB === `${idA}:1`,
    `duplicate entries get distinct IDs (${idA} vs ${idB})`,
  );
}

async function verifyIsolatedBlockBooking(): Promise<void> {
  // Source edits locate a transaction by hashing isolated source blocks. The
  // isolated parser must run booking too: raw CostSpecs for total/compound
  // costs hash differently from the full ledger's booked per-unit cost.
  const parseBookedBlock = await createBookedBlockParser();
  for (const [label, cost] of [
    ["total", "{{1000.00 USD}}"],
    ["compound", "{10 # 900.00 USD}"],
  ] as const) {
    const source = [
      "2024-01-01 open Assets:Broker HOOL,USD",
      "2024-01-01 open Assets:Cash USD",
      "",
      `2024-02-01 * "${label} cost"`,
      `  Assets:Broker 10 HOOL ${cost}`,
      "  Assets:Cash -1000.00 USD",
      "",
    ].join("\n");
    const costFiles = { "main.beancount": source };
    const costLedger = await parseLedgerFiles(costFiles, "main.beancount");
    const costTxn = costLedger.directives.find(
      (directive) => directive.type === "transaction",
    );
    assert(costTxn !== undefined, `${label}-cost transaction parsed`);
    const found = entrySliceScan(
      costFiles,
      "main.beancount",
      parseBookedBlock,
    )(hashEntry(costTxn));
    assert(
      found?.slice.includes(cost) === true,
      `${label}-cost transaction source slice is recoverable`,
    );
  }

  // A lot reduction's booked cost date comes from inventory accumulated in a
  // different included file. An isolated block/file parse substitutes the sell
  // date and hashes differently; the marker-annotated full-ledger resolver must
  // still recover the exact source slice used by context/edit/delete.
  const reductionSlice = [
    '2024-02-01 * "Sell"',
    "  Assets:Broker  -5 HOOL {}",
    "  Assets:Cash    600 USD",
    "  Income:Gains",
  ].join("\n");
  const reductionFiles: FileMap = {
    "main.beancount": [
      'option "operating_currency" "USD"',
      'include "accounts.beancount"',
      'include "buy.beancount"',
      'include "sell.beancount"',
    ].join("\n"),
    "accounts.beancount": [
      "2024-01-01 open Assets:Broker",
      "2024-01-01 open Assets:Cash USD",
      "2024-01-01 open Income:Gains USD",
    ].join("\n"),
    "buy.beancount": [
      '2024-01-02 * "Buy"',
      "  Assets:Broker  10 HOOL {100 USD}",
      "  Assets:Cash  -1000 USD",
    ].join("\n"),
    "sell.beancount": reductionSlice,
  };
  const reductionSnapshot = await parseLedgerFiles(
    reductionFiles,
    "main.beancount",
  );
  assert(reductionSnapshot.valid, "cross-file lot-reduction ledger is valid");
  const reductionTxn = reductionSnapshot.directives.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "Sell",
  );
  assert(reductionTxn !== undefined, "lot-reduction transaction parsed");
  const reductionId = buildEntryIdMap(reductionSnapshot.directives).get(
    reductionTxn,
  );
  assert(reductionId !== undefined, "lot-reduction transaction has an entry ID");
  const reductionFound = await findEntrySliceWithFullLedger(
    reductionFiles,
    "main.beancount",
    reductionId,
  );
  assert(
    reductionFound?.file === "sell.beancount" &&
      reductionFound.slice === reductionSlice,
    "lot-reduction source slice resolves with full-ledger inventory",
  );
}

async function verifyNumberOnlyPostings(): Promise<void> {
  // Number-only postings must keep the authored amount (upstream interpolate
  // fix in @rustledger/wasm >= 0.24). 0.21 replaced -4 with the residual -10.
  const partialCurrencySnapshot = await parseLedgerFiles(
    {
      "partial.beancount": [
        'option "operating_currency" "MUSD"',
        "2024-01-01 open Expenses:Cost MUSD",
        "2024-01-01 open Assets:Cash MUSD",
        '2024-01-15 * "Partial currency"',
        "  Expenses:Cost  10 MUSD",
        "  Assets:Cash    -4",
      ].join("\n"),
    },
    "partial.beancount",
  );
  assert(
    !partialCurrencySnapshot.valid,
    "number-only cash posting leaves a 6 MUSD imbalance",
  );
  const partialTxn = partialCurrencySnapshot.directives.find(
    (directive) =>
      directive.type === "transaction" &&
      directive.narration === "Partial currency",
  );
  assert(
    partialTxn !== undefined && partialTxn.type === "transaction",
    "partial-currency transaction parsed",
  );
  const cashPosting = partialTxn.postings.find(
    (posting) => posting.account === "Assets:Cash",
  );
  assert(cashPosting !== undefined, "Assets:Cash posting present");
  assert(
    cashPosting.units !== undefined &&
      cashPosting.units.number === "-4" &&
      cashPosting.units.currency === "MUSD",
    "number-only posting retains authored -4 MUSD",
  );

  const partialZeroSnapshot = await parseLedgerFiles(
    {
      "partial-zero.beancount": [
        'option "operating_currency" "MUSD"',
        "2024-01-01 open Expenses:Cost MUSD",
        "2024-01-01 open Assets:Cash MUSD",
        '2024-01-15 * "Partial zero"',
        "  Expenses:Cost  10 MUSD",
        "  Assets:Cash    0",
      ].join("\n"),
    },
    "partial-zero.beancount",
  );
  assert(
    !partialZeroSnapshot.valid,
    "explicit zero number-only posting leaves a 10 MUSD imbalance",
  );
  const zeroTxn = partialZeroSnapshot.directives.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "Partial zero",
  );
  assert(
    zeroTxn !== undefined && zeroTxn.type === "transaction",
    "partial-zero transaction parsed",
  );
  const zeroCash = zeroTxn.postings.find(
    (posting) => posting.account === "Assets:Cash",
  );
  assert(zeroCash !== undefined, "Assets:Cash zero posting present");
  assert(
    zeroCash.units !== undefined &&
      (zeroCash.units.number === "0" || zeroCash.units.number === "0.0") &&
      zeroCash.units.currency === "MUSD",
    "explicit zero number-only posting retains 0 MUSD",
  );

  const balancedNumberOnly = await parseLedgerFiles(
    {
      "balanced-number-only.beancount": [
        'option "operating_currency" "MUSD"',
        "2024-01-01 open Expenses:Cost MUSD",
        "2024-01-01 open Assets:Cash MUSD",
        '2024-01-15 * "Balanced number only"',
        "  Expenses:Cost  10 MUSD",
        "  Assets:Cash    -10",
      ].join("\n"),
    },
    "balanced-number-only.beancount",
  );
  assert(
    balancedNumberOnly.valid,
    "balanced number-only cash posting remains valid",
  );
}

async function verifyBqlBlockComments(): Promise<void> {
  const query = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT account, sum(position) AS total WHERE account ~ 'Expenses' GROUP BY account",
  );
  assert(query.rows.length === 1, "expenses query returns one grouped row");
  assert(
    query.rows[0].account === "Expenses:Food",
    "grouped account is Expenses:Food",
  );

  // Block comments: 0.24's parser only skipped whitespace, so the shell
  // service normalizes them away first. Since 0.25 the engine skips them
  // itself (w6/m14); the stage stays, as the guards read the engine text.
  // Verify against the LIVE engine that (a) the raw annotated query answers
  // as the uncommented one, and (b) so does the normalized query.
  const COMMENTED_QUERY =
    "/* qa */ SELECT account, sum(position) AS total /* pick */ WHERE account ~ 'Expenses' GROUP BY account";
  const rawCommented = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    COMMENTED_QUERY,
  );
  assert(
    rawCommented.errors.length === 0 &&
      JSON.stringify(rawCommented.rows) ===
        JSON.stringify([["Expenses:Food", query.rows[0].total]]),
    `raw engine answers a block-commented query as the uncommented one (w6/m14; got ${JSON.stringify(rawCommented)})`,
  );
  const normalizedCommented = await queryLedgerFiles(
    FILES,
    "main.beancount",
    stripBqlBlockComments(COMMENTED_QUERY),
  );
  assert(
    normalizedCommented.rows.length === query.rows.length &&
      normalizedCommented.rows[0].account === query.rows[0].account,
    "normalized block-commented query returns the uncommented query's rows",
  );
  const quotedComment = await queryLedgerFiles(
    FILES,
    "main.beancount",
    stripBqlBlockComments("SELECT '/* literal */' AS kept LIMIT 1"),
  );
  assert(
    quotedComment.rows[0].kept === "/* literal */",
    "comment syntax inside a string literal survives normalization byte-for-byte",
  );
}

async function verifyBqlTerminators(): Promise<void> {
  // Statement terminator (w23-routine/109): 0.24 resolved `FROM <table>;` —
  // a bare table name with no further clause, `;`-terminated — as a column
  // reference while the unterminated form resolved the table, so the shell
  // service neutralizes a trailing `;` first. Since 0.25 the engine resolves
  // the table in both (w6/m14). Verify against the LIVE engine that the raw
  // terminated query and the normalized one both return the unterminated
  // query's rows.
  const rawTerminated = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM postings;",
  );
  const unterminatedCount = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM postings",
  );
  assert(
    rawTerminated.errors.length === 0 &&
      JSON.stringify(rawTerminated.rows) ===
        JSON.stringify(unterminatedCount.rows.map((row) => Object.values(row))),
    `raw engine resolves a bare ;-terminated FROM as the table (w6/m14; got ${JSON.stringify(rawTerminated)})`,
  );
  const normalizedTerminated = await queryLedgerFiles(
    FILES,
    "main.beancount",
    stripBqlStatementTerminator("SELECT count(*) FROM postings;"),
  );
  assert(
    JSON.stringify(normalizedTerminated.rows) ===
      JSON.stringify(unterminatedCount.rows),
    "normalized ;-terminated query returns the unterminated query's rows",
  );

  // Trailing comments (w23-routine/151): the normalizer accepts whitespace plus
  // comments past the final `;`, so verify against the LIVE engine that
  // the normalized comment-tailed query returns the unterminated rows.
  const normalizedCommentTail = await queryLedgerFiles(
    FILES,
    "main.beancount",
    stripBqlStatementTerminator("SELECT count(*) FROM postings; -- total"),
  );
  assert(
    JSON.stringify(normalizedCommentTail.rows) ===
      JSON.stringify(unterminatedCount.rows),
    "normalized ;-terminated query with a trailing comment returns the unterminated query's rows",
  );
}

async function verifyBqlUnicodeWhitespace(): Promise<void> {
  // Unicode whitespace (w23-routine/162): stock beanquery separates tokens on Python
  // `\s` while the engine only skips ASCII space/tab/CR/LF, so the shell
  // service folds the rest to spaces first. Verify against the LIVE engine
  // that (a) the raw NBSP/VTAB/EM SP queries really do still fail there, and
  // (b) the folded queries return exactly the ASCII query's rows.
  const SPACED_COUNT = "SELECT count(*) AS n FROM postings";
  const spacedCount = await queryLedgerFiles(FILES, "main.beancount", SPACED_COUNT);
  for (const [name, ch] of [
    ["NBSP", "\xa0"],
    ["VTAB", "\x0b"],
    ["EM SP", "\u2003"],
  ] as Array<[string, string]>) {
    const raw = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      `SELECT${ch}count(*)${ch}AS${ch}n${ch}FROM${ch}postings`,
    );
    assert(
      raw.errors.some((e) => e.severity === "error"),
      `engine still rejects a raw ${name}-separated query (normalization is load-bearing)`,
    );
    const folded = await queryLedgerFiles(
      FILES,
      "main.beancount",
      foldBqlWhitespace(`SELECT${ch}count(*)${ch}AS${ch}n${ch}FROM${ch}postings`),
    );
    assert(
      JSON.stringify(folded.rows) === JSON.stringify(spacedCount.rows),
      `folded ${name}-separated query returns the ASCII query's rows`,
    );
  }
  const foldedKept = await queryLedgerFiles(
    FILES,
    "main.beancount",
    foldBqlWhitespace('SELECT "a\xa0b" AS kept LIMIT 1'),
  );
  assert(
    (foldedKept.rows[0] as { kept: string }).kept === "a\xa0b",
    "NBSP inside a string literal survives folding byte-for-byte",
  );
}

async function verifyQuotedFromNames(): Promise<void> {
  // Quoted FROM (w23-routine/115): the engine silently ignores a quoted FROM name and
  // runs in default postings scope, so the shell service unquotes
  // valid-identifier FROM names first. Verify against the LIVE engine that (a)
  // the raw quoted query really does still return postings rows (the entries
  // count differs, so the confusion is observable), and (b) the normalized
  // query returns exactly the unquoted query's rows.
  const rawQuoted = await queryLedgerFiles(
    FILES,
    "main.beancount",
    'SELECT count(*) FROM "entries" LIMIT 1',
  );
  const postingsCount = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM postings LIMIT 1",
  );
  assert(
    JSON.stringify(rawQuoted.rows) === JSON.stringify(postingsCount.rows),
    "engine still runs a raw quoted FROM in postings scope (normalization is load-bearing)",
  );
  const unquotedEntries = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM entries LIMIT 1",
  );
  assert(
    JSON.stringify(rawQuoted.rows) !== JSON.stringify(unquotedEntries.rows),
    "entries and postings counts differ, so the quoted/unquoted confusion is observable",
  );
  const normalizedQuoted = await queryLedgerFiles(
    FILES,
    "main.beancount",
    unquoteBqlFromTables('SELECT count(*) FROM "entries" LIMIT 1'),
  );
  assert(
    JSON.stringify(normalizedQuoted.rows) ===
      JSON.stringify(unquotedEntries.rows),
    "normalized quoted FROM returns the unquoted query's rows",
  );
}

async function verifyColumnFolds(): Promise<void> {
  // Column fold (w23-routine/116): 0.24 folded a column FROM only in the bare-`;`
  // and `)`-terminated forms, while stock folds it in every form and tables
  // the dual `accounts` in every form — so the shell pipeline re-earns the
  // fold for bare-EOF columns, wraps with-clause columns in a folding
  // subquery, and leaves duals and non-columns on the table/error path. Since
  // 0.25 the engine folds the with-clause form itself (w6/m14). Verify against
  // the LIVE engine that the raw form and the pipeline both answer the
  // native-fold rows.
  const rawFoldWithClause = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM payee LIMIT 1",
  );
  const nativeFold = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM payee;",
  );
  assert(
    rawFoldWithClause.errors.length === 0 &&
      JSON.stringify(rawFoldWithClause.rows) ===
        JSON.stringify(nativeFold.rows.map((row) => Object.values(row))),
    `raw engine folds a with-clause column FROM as stock (w6/m14; got ${JSON.stringify(rawFoldWithClause)})`,
  );
  const pipelineFold = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT count(*) FROM payee LIMIT 1;"),
  );
  assert(
    JSON.stringify(pipelineFold.rows) === JSON.stringify(nativeFold.rows),
    "pipelined with-clause column FROM returns the native-fold rows",
  );
}

async function verifyMixedCaseColumns(): Promise<void> {
  // w23-routine/176: stock resolves identifiers case-insensitively; the engine only
  // tables and functions, so the pipeline folds column names to lowercase.
  const upperColumn = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT count(*) WHERE PAYEE IS NOT NULL"),
  );
  const lowerColumn = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) WHERE payee IS NOT NULL",
  );
  assert(
    JSON.stringify(upperColumn.rows) === JSON.stringify(lowerColumn.rows),
    "pipelined upper-case column names return the lowercase query's rows",
  );
  // w31-routine/487: alias-shadowed column references in SELECT/WHERE/expressions
  // must still fold to lowercase, while bare ORDER BY alias references must take
  // the alias's declared spelling even when written lowercase.
  // 0.24 refused each of these raw; since 0.25 the engine resolves them as
  // stock does, so the fold is no longer load-bearing for them (w6/m14).
  await withLedger(FILES, "main.beancount", (ledger) => {
    for (const [raw, expected] of [
      ["SELECT Account AS Account LIMIT 2", [["Assets:Checking"], ["Income:Salary"]]],
      ["SELECT payee AS P ORDER BY p LIMIT 2", [["Employer"], ["Employer"]]],
      [
        "SELECT payee AS P FROM postings ORDER BY p LIMIT 2",
        [["Employer"], ["Employer"]],
      ],
    ] as const) {
      const result = ledger.query(raw);
      assert(
        result.errors.length === 0 &&
          JSON.stringify(result.rows) === JSON.stringify(expected),
        `raw engine answers "${raw}" as stock since 0.25 (got ${JSON.stringify(result.rows)})`,
      );
    }
  });
}

const caseShell = new LedgerShellService(
  fileMapRepoFactory({
    "main.bean": FILES["main.beancount"],
    "accounts.beancount": FILES["accounts.beancount"],
  }) as never,
  {} as never,
);

async function verifyShellMixedCaseColumns(): Promise<void> {
  const caseRows = async (query: string) =>
    (
      await caseShell.queryShell({
        ledgerId: "synthetic/bql-identifier-case",
        userId: undefined,
        query,
      })
    ).table?.rows;
  for (const [foldedQuery, canonicalQuery] of [
    ["SELECT Account AS Account LIMIT 2", "SELECT account AS Account LIMIT 2"],
    [
      'SELECT Account AS "Account" LIMIT 2',
      "SELECT account AS Account LIMIT 2",
    ],
    [
      "SELECT upper(Payee) AS Payee LIMIT 2",
      "SELECT upper(payee) AS Payee LIMIT 2",
    ],
    [
      "SELECT year(Date) AS Date LIMIT 2",
      "SELECT year(date) AS Date LIMIT 2",
    ],
    [
      "SELECT sum(Number) AS Number LIMIT 2",
      "SELECT sum(number) AS Number LIMIT 2",
    ],
    [
      "SELECT account AS Account WHERE Account ~ 'Assets' LIMIT 2",
      "SELECT account AS Account WHERE account ~ 'Assets' LIMIT 2",
    ],
    [
      "SELECT payee AS P ORDER BY p DESC LIMIT 2",
      "SELECT payee AS P ORDER BY P DESC LIMIT 2",
    ],
    [
      "SELECT payee AS P FROM postings ORDER BY p DESC LIMIT 2",
      "SELECT payee AS P FROM postings ORDER BY P DESC LIMIT 2",
    ],
    [
      "SELECT payee AS MyPayee ORDER BY mypayee DESC LIMIT 2",
      "SELECT payee AS MyPayee ORDER BY MyPayee DESC LIMIT 2",
    ],
    [
      "SELECT account AS Account ORDER BY account LIMIT 2",
      "SELECT account AS Account ORDER BY Account LIMIT 2",
    ],
    [
      "SELECT payee AS Account, count(*) GROUP BY account ORDER BY account",
      "SELECT payee AS Account, count(*) GROUP BY Account ORDER BY Account",
    ],
    [
      "SELECT MyCol FROM (SELECT account AS MyCol FROM postings) LIMIT 2",
      "SELECT account LIMIT 2",
    ],
    [
      "SELECT mycol FROM (SELECT account AS MyCol FROM postings) LIMIT 2",
      "SELECT account LIMIT 2",
    ],
    [
      "SELECT MYCOL FROM (SELECT account AS MyCol FROM postings) LIMIT 2",
      "SELECT account LIMIT 2",
    ],
    [
      "SELECT * FROM (SELECT payee AS P FROM postings ORDER BY p DESC) ORDER BY p DESC LIMIT 2",
      "SELECT payee AS P ORDER BY P DESC LIMIT 2",
    ],
    [
      "SELECT year(date) AS Date, count(*) GROUP BY year(Date)",
      "SELECT year(date) AS Date, count(*) GROUP BY year(date)",
    ],
    [
      "SELECT payee AS Number, sum(number) AS Total GROUP BY payee HAVING sum(Number) = 0 ORDER BY sum(Number)",
      "SELECT payee AS Number, sum(number) AS Total GROUP BY payee HAVING sum(number) = 0 ORDER BY sum(number)",
    ],
    [
      "SELECT payee AS P, number AS Number ORDER BY p DESC, -Number LIMIT 2",
      "SELECT payee AS P, number AS Number ORDER BY P DESC, -number LIMIT 2",
    ],
    [
      "SELECT payee AS Account, row_number() OVER (ORDER BY Account) LIMIT 2",
      "SELECT payee AS Account, row_number() OVER (ORDER BY account) LIMIT 2",
    ],
  ] as const) {
    deepStrictEqual(
      await caseRows(foldedQuery),
      await caseRows(canonicalQuery),
      `LedgerShellService matches canonical rows for "${foldedQuery}"`,
    );
  }
  // Ordering by an alias that shadows `account` sorts by the alias (`payee`),
  // matching stock bean-query (`Employer` before `Store`), not by `account`.
  deepStrictEqual(
    await caseRows("SELECT payee AS Account ORDER BY account"),
    [["Employer"], ["Employer"], ["Store"], ["Store"]],
    "SELECT payee AS Account ORDER BY account sorts by the Account alias (payee)",
  );
  deepStrictEqual(
    await caseRows("SELECT payee AS Account ORDER BY account"),
    await caseRows("SELECT payee AS Account ORDER BY Account"),
    "ORDER BY account matches ORDER BY Account when aliased AS Account",
  );
  console.log(
    "✓ alias-shadowed columns, lowercase ORDER BY aliases, subqueries, and window scopes match stock (w31-routine/487)",
  );
  // w31-routine/527: dotted attribute access (`entry.DATE`, `entry.PAYEE`, …)
  // must fold the attribute identifier after `.` to lowercase instead of
  // swallowing `.DATE` into a numeric token. Raw rustledger 0.24.0 evaluated
  // unknown attribute casing to NULL / 0 rows; since 0.25 it answers as stock
  // (w6/m14).
  await withLedger(FILES, "main.beancount", (ledger) => {
    const rawEntryDate = ledger.query(
      "SELECT entry.DATE FROM postings LIMIT 2",
    );
    assert(
      rawEntryDate.errors.length === 0 &&
        JSON.stringify(rawEntryDate.rows) ===
          JSON.stringify([["2024-01-15"], ["2024-01-15"]]),
      `raw engine answers un-folded entry.DATE as stock since 0.25 (got ${JSON.stringify(rawEntryDate.rows)})`,
    );
    const rawEntryPayeeFilter = ledger.query(
      "SELECT entry.PAYEE FROM postings WHERE entry.PAYEE IS NOT NULL LIMIT 2",
    );
    assert(
      rawEntryPayeeFilter.errors.length === 0 &&
        JSON.stringify(rawEntryPayeeFilter.rows) ===
          JSON.stringify([["Employer"], ["Employer"]]),
      `raw engine answers un-folded WHERE entry.PAYEE IS NOT NULL as stock since 0.25 (got ${JSON.stringify(rawEntryPayeeFilter.rows)})`,
    );
  });
  for (const [foldedQuery, canonicalQuery, expectedRows] of [
    [
      "SELECT entry.DATE FROM postings LIMIT 2",
      "SELECT entry.date FROM postings LIMIT 2",
      [["2024-01-15"], ["2024-01-15"]],
    ],
    [
      "SELECT ENTRY.DATE FROM postings LIMIT 2",
      "SELECT entry.date FROM postings LIMIT 2",
      [["2024-01-15"], ["2024-01-15"]],
    ],
    [
      "SELECT ENTRY.DATE FROM postings WHERE entry.DATE >= 2024-01-15 LIMIT 2",
      "SELECT entry.date FROM postings WHERE entry.date >= 2024-01-15 LIMIT 2",
      [["2024-01-15"], ["2024-01-15"]],
    ],
    [
      "SELECT ENTRY.DATE FROM postings WHERE entry.DATE >= 2024-01-20 LIMIT 2",
      "SELECT entry.date FROM postings WHERE entry.date >= 2024-01-20 LIMIT 2",
      [["2024-01-20"], ["2024-01-20"]],
    ],
    [
      "SELECT entry.PAYEE FROM postings WHERE entry.PAYEE IS NOT NULL LIMIT 2",
      "SELECT entry.payee FROM postings WHERE entry.payee IS NOT NULL LIMIT 2",
      [["Employer"], ["Employer"]],
    ],
    [
      "SELECT entry.date AS DATE FROM postings ORDER BY entry.DATE DESC LIMIT 2",
      "SELECT entry.date AS DATE FROM postings ORDER BY entry.date DESC LIMIT 2",
      [["2024-01-20"], ["2024-01-20"]],
    ],
  ] as const) {
    const actual = await caseRows(foldedQuery);
    deepStrictEqual(
      actual,
      await caseRows(canonicalQuery),
      `LedgerShellService matches lowercase dotted attribute rows for "${foldedQuery}"`,
    );
    deepStrictEqual(
      actual,
      expectedRows,
      `LedgerShellService returns non-null dotted attribute values for "${foldedQuery}"`,
    );
  }
  const dottedAttrsActual = await caseRows(
    "SELECT entry.NARRATION, entry.FLAG, entry.TAGS, entry.LINKS, entry.META FROM postings LIMIT 2",
  );
  const dottedAttrsExpected = await caseRows(
    "SELECT entry.narration, entry.flag, entry.tags, entry.links, entry.meta FROM postings LIMIT 2",
  );
  deepStrictEqual(
    dottedAttrsActual,
    dottedAttrsExpected,
    "LedgerShellService matches lowercase entry.narration/flag/tags/links/meta",
  );
  assert(
    dottedAttrsActual !== undefined &&
      dottedAttrsActual.length === 2 &&
      dottedAttrsActual[0]?.[0] === "Salary" &&
      dottedAttrsActual[0]?.[1] === "*" &&
      dottedAttrsActual[0]?.[2] === "income" &&
      dottedAttrsActual[0]?.[3] === "ref-1" &&
      dottedAttrsActual[0]?.[4] !== null,
    `dotted entry attributes return real non-null values (got ${JSON.stringify(dottedAttrsActual)})`,
  );
  console.log(
    "✓ mixed-case dotted entry attributes fold to lowercase and return stock values (w31-routine/527)",
  );
}

async function verifyQuotedAliases(): Promise<void> {
  // w23-routine/188: stock takes a quoted alias, 0.24's alias rule only a bare
  // name, so the pipeline unquotes `AS "p"` and the column answers as `p`.
  // Since 0.25 the engine takes the quoted alias too (w6/m14).
  const rawQuotedAlias = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query('SELECT payee AS "p" FROM postings LIMIT 1'),
  );
  assert(
    rawQuotedAlias.errors.length === 0 &&
      JSON.stringify(rawQuotedAlias.rows) === JSON.stringify([["Employer"]]),
    `raw engine takes a quoted alias, as stock (w6/m14; got ${JSON.stringify(rawQuotedAlias)})`,
  );
  const pipelinedQuotedAlias = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine('SELECT payee AS "p" FROM postings LIMIT 1'),
  );
  assert(
    pipelinedQuotedAlias.columns[0] === "p" &&
      pipelinedQuotedAlias.rows.length === 1,
    "pipelined quoted alias answers under the bare alias name",
  );
  // w31-routine/533: zero-whitespace boundaries around quoted aliases (`AS"p"`,
  // `AS "p"FROM`, `AS"p"FROM`) must preserve token separation instead of fusing
  // into `ASp` / `pFROM` / `ASpFROM` syntax errors.
  const quotedAliasControl = await caseShell.queryShell({
    ledgerId: "synthetic/bql-alias-quotes",
    userId: undefined,
    query: 'SELECT account AS "p" FROM postings LIMIT 2',
  });
  assert(
    quotedAliasControl.table?.types[0]?.name === "p" &&
      quotedAliasControl.table.rows.length === 2,
    "control spaced quoted alias returns 2 rows with column p",
  );
  for (const query of [
    'SELECT account AS"p" FROM postings LIMIT 2',
    'SELECT account AS "p"FROM postings LIMIT 2',
    'SELECT account AS"p"FROM postings LIMIT 2',
  ]) {
    const result = await caseShell.queryShell({
      ledgerId: "synthetic/bql-alias-quotes",
      userId: undefined,
      query,
    });
    assert(
      result.table?.types[0]?.name === "p" && result.table.rows.length === 2,
      `LedgerShellService.queryShell returns 2 rows with column p for "${query}"`,
    );
    deepStrictEqual(
      result.table,
      quotedAliasControl.table,
      `LedgerShellService.queryShell matches spaced control for "${query}"`,
    );
  }
  console.log(
    "✓ adjacent double-quoted aliases preserve token boundaries (w31-routine/533)",
  );
}

async function verifyNullBetween(): Promise<void> {
  // w23-routine/191: the engine refuses string BETWEEN once a NULL meets the bounds
  // (a payee-less transaction) but evaluates the ordering pair, so the
  // pipeline rewrites it and both spellings return the same rows.
  const betweenFiles = {
    "main.beancount": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Equity:O",
      '2026-01-02 * "Apple" "x"',
      "  Assets:Cash 100 USD",
      "  Equity:O",
      '2026-01-03 * "no payee"',
      "  Assets:Cash 5 USD",
      "  Equity:O",
      "",
    ].join("\n"),
  };
  const betweenQuery =
    "SELECT count(*) FROM postings WHERE payee BETWEEN 'A' AND 'M'";
  const rawStringBetween = await withLedger(
    betweenFiles,
    "main.beancount",
    (ledger) => ledger.query(betweenQuery),
  );
  assert(
    rawStringBetween.errors.some((e) => e.severity === "error"),
    "raw engine still refuses string BETWEEN (normalization is load-bearing)",
  );
  const pipelinedBetween = await queryLedgerFiles(
    betweenFiles,
    "main.beancount",
    normalizeBqlQueryForEngine(betweenQuery),
  );
  const orderingPair = await queryLedgerFiles(
    betweenFiles,
    "main.beancount",
    "SELECT count(*) FROM postings WHERE (payee >= 'A' AND payee <= 'M')",
  );
  assert(
    JSON.stringify(pipelinedBetween.rows) === JSON.stringify(orderingPair.rows) &&
      pipelinedBetween.rows.length === 1,
    "pipelined string BETWEEN returns the ordering pair's rows",
  );
  // w31-routine/298: number and date bounds too, over a column that reads NULL on a
  // posting held without a cost. Stock answers no row; the raw engine
  // refuses the whole query. Once it answers, the rewrite can go.
  for (const nullBetween of [
    "SELECT count(*) FROM postings WHERE cost_number BETWEEN 1 AND 1000000",
    "SELECT count(*) FROM postings WHERE cost_date BETWEEN 2020-01-01 AND 2030-12-31",
  ]) {
    const raw = await withLedger(betweenFiles, "main.beancount", (ledger) =>
      ledger.query(nullBetween),
    );
    assert(
      raw.errors.some((e) => e.severity === "error"),
      `raw engine still refuses BETWEEN over a NULL (normalization is load-bearing): ${nullBetween}`,
    );
    const pipelined = await queryLedgerFiles(
      betweenFiles,
      "main.beancount",
      normalizeBqlQueryForEngine(nullBetween),
    );
    assert(
      JSON.stringify(pipelined.rows) === JSON.stringify([{ "count(*)": 0 }]),
      `pipelined BETWEEN over a NULL counts no row: ${nullBetween} read ${JSON.stringify(pipelined.rows)}`,
    );
  }
}

async function verifyParenthesizedBetween(): Promise<void> {
  // w31-routine/532: parenthesized operands and parenthesized literal bounds
  // must also rewrite and answer stock beanquery's rows through LedgerShellService
  // over a ledger containing NULL payee and NULL cost_number rows.
  const parenthesizedBetweenSource = readFileSync(
    join(__dirname, "bql-oracle/fixtures/between.bean"),
    "utf8",
  );
  const parenthesizedBetweenShell = new LedgerShellService(
    singleFileRepoFactory(parenthesizedBetweenSource) as never,
    {} as never,
  );
  const parenthesizedBetweenParams = {
    ledgerId: "synthetic/between-parenthesized",
    userId: undefined,
  };
  for (const rawBlocked of [
    "SELECT account FROM postings WHERE (payee) BETWEEN 'A' AND 'Z'",
    "SELECT account FROM postings WHERE payee BETWEEN ('A') AND ('Z')",
    "SELECT account FROM postings WHERE (cost_number) BETWEEN (1) AND (100)",
    "SELECT account FROM postings WHERE cost_number BETWEEN (1) AND (100)",
  ]) {
    const raw = await withLedger(
      { "main.bean": parenthesizedBetweenSource },
      "main.bean",
      (ledger) => ledger.query(rawBlocked),
    );
    assert(
      raw.errors.some((e) => e.severity === "error"),
      `raw engine still refuses parenthesized BETWEEN over a NULL (normalization is load-bearing): ${rawBlocked}`,
    );
  }
  const payeeMatchRows = [
    ["Assets:Bank:Checking"],
    ["Equity:Opening"],
    ["Assets:Broker:QVTI"],
    ["Assets:Bank:Checking"],
    ["Assets:Bank:EUR"],
    ["Assets:Bank:Checking"],
    ["Assets:Broker:QVTI"],
    ["Assets:Bank:Checking"],
  ];
  for (const [query, expectedRows] of [
    [
      "SELECT account FROM postings WHERE (payee) BETWEEN 'A' AND 'Z'",
      payeeMatchRows,
    ],
    [
      "SELECT account FROM postings WHERE ((payee)) BETWEEN 'A' AND 'Z'",
      payeeMatchRows,
    ],
    [
      "SELECT account FROM postings WHERE payee BETWEEN ('A') AND ('Z')",
      payeeMatchRows,
    ],
    [
      "SELECT account FROM postings WHERE payee BETWEEN (('A')) AND (('Z'))",
      payeeMatchRows,
    ],
    [
      "SELECT account FROM postings WHERE (entry.payee) BETWEEN 'A' AND 'Z'",
      payeeMatchRows,
    ],
    [
      "SELECT account FROM postings WHERE (lower(payee)) BETWEEN 'a' AND 'z'",
      payeeMatchRows,
    ],
    [
      "SELECT account FROM postings WHERE (cost_number) BETWEEN (1) AND (100)",
      [["Assets:Broker:QVTI"]],
    ],
    [
      "SELECT account FROM postings WHERE cost_number BETWEEN (1) AND (100)",
      [["Assets:Broker:QVTI"]],
    ],
    [
      "SELECT account FROM postings WHERE (cost_date) BETWEEN (2025-01-01) AND (2025-12-31)",
      [["Assets:Broker:QVTI"]],
    ],
    [
      "SELECT account FROM postings WHERE (payee) NOT BETWEEN ('A') AND ('Z')",
      [["Expenses:Fees"], ["Assets:Bank:Checking"]],
    ],
    [
      "SELECT count(*) FROM postings WHERE NOT (cost_number) BETWEEN (100) AND (105)",
      [[9]],
    ],
    [
      "SELECT count(*) FROM (payee) BETWEEN ('A') AND ('Z')",
      [[8]],
    ],
    [
      "SELECT count(*) FROM (year) BETWEEN (2025) AND (2025)",
      [[8]],
    ],
  ] as const) {
    const result = await parenthesizedBetweenShell.queryShell({
      ...parenthesizedBetweenParams,
      query,
    });
    deepStrictEqual(
      result.table?.rows,
      expectedRows,
      `shell answers parenthesized BETWEEN over NULL rows: ${query}`,
    );
  }
  console.log(
    "✓ LedgerShellService answers parenthesized BETWEEN operands and literal bounds over NULL rows (w31-routine/532)",
  );
}

async function verifyRepeatedTerminators(): Promise<void> {
  // w23-routine/199: a run of trailing terminators is empty statements stock
  // tolerates; every `;` has to go or the bare `FROM postings` tail resolves
  // as a column.
  for (const query of [
    "SELECT payee FROM postings;;",
    "SELECT payee FROM postings; ;",
  ]) {
    const runTerminators = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      runTerminators.rows.length > 0 &&
        !runTerminators.errors.some((e) => e.severity === "error"),
      `a trailing run of terminators answers: ${query}`,
    );
  }
}

async function verifyZeroBalanceText(): Promise<void> {
  // w23-routine/200: a running balance that nets to zero is blank in the text table,
  // matching the empty structured cell, not an invented `0 USD`.
  const zeroBalanceFiles = {
    "main.beancount": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Equity:O",
      '2026-01-02 * "in"',
      "  Assets:Cash 5 USD",
      "  Equity:O -5 USD",
      '2026-01-03 * "out"',
      "  Assets:Cash -5 USD",
      "  Equity:O 5 USD",
      "",
    ].join("\n"),
  };
  const zeroBalance = await queryLedgerFilesResult(
    zeroBalanceFiles,
    "main.beancount",
    "SELECT account, balance FROM postings",
  );
  const zeroBalanceText = queryResultToText(zeroBalance);
  assert(
    zeroBalanceText.includes("5 USD") && !zeroBalanceText.includes("0 USD"),
    "a zero-net running balance is blank in the text table",
  );
}

async function verifyMultiLotText(): Promise<void> {
  // w31-routine/434: a commodity held in two lots reads as its units summed in
  // the text table, as the structured cell and stock's units() read it, not as
  // a bare number per lot. Stock lists each lot with its cost; the engine
  // merges the cash held without one (7.5 USD and 2.50 USD), as stock does.
  const lotsFiles = {
    "main.beancount": [
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Equity:O",
      '2026-01-02 * "buy"',
      "  Assets:Broker 3.141592 QAF {10.00 USD}",
      "  Equity:O",
      '2026-01-03 * "buy"',
      "  Assets:Broker 2 QAF {12.00 USD}",
      "  Equity:O",
      '2026-01-04 * "cash"',
      "  Assets:Broker 7.5 USD",
      "  Equity:O",
      '2026-01-05 * "cash"',
      "  Assets:Broker 2.50 USD",
      "  Equity:O",
      "",
    ].join("\n"),
  };
  const lots = await queryLedgerFilesResult(
    lotsFiles,
    "main.beancount",
    "SELECT account, sum(position) AS p WHERE account = 'Assets:Broker' GROUP BY account",
  );
  const lotsRow = queryResultToText(lots).split("\n")[2]?.trimEnd();
  assert(
    lotsRow === "Assets:Broker  5.141592 QAF, 10.00 USD",
    `two lots of one commodity read as their sum in the text table (got ${JSON.stringify(lotsRow)})`,
  );
  // Since 0.25 the engine's inventory cell carries each lot's cost
  // (w6/m14), the cue to print each lot with its cost as stock does
  // (`3.141592 QAF {10.00 USD}  2 QAF {12.00 USD}`); the text still sums
  // them, as the structured cell's units map does.
  const lotsCell = lots.rows[0]?.[1] as { positions?: object[] } | undefined;
  assert(
    lotsCell?.positions?.length === 3 &&
      lotsCell.positions.filter((position) => "cost" in position).length === 2,
    `the raw engine's inventory cell carries each lot's cost (w6/m14; got ${JSON.stringify(lotsCell)})`,
  );
}

async function verifyNullCells(): Promise<void> {
  // w23-routine/m14/t007: through the real engine and mapper, a payee-less posting is
  // a null cell (not ""), a null GROUP BY key stays null beside real keys, and
  // an aggregate over no matches is null with its numeric dtype.
  const nullEdgeFiles = {
    "main.beancount": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Equity:O",
      '2026-01-02 * "Cafe" "x"',
      "  Assets:Cash 5 USD",
      "  Equity:O",
      '2026-01-03 * "no payee"',
      "  Assets:Cash 1 USD",
      "  Equity:O",
      "",
    ].join("\n"),
  };
  const nullShell = async (query: string) =>
    queryResultToShellResult(
      await queryLedgerFilesResult(
        nullEdgeFiles,
        "main.beancount",
        normalizeBqlQueryForEngine(query),
      ),
      extractSelectAliases(query),
      extractSelectAliasHeads(query),
    ).table!;
  const payees = await nullShell(
    "SELECT payee, count(*) AS n FROM postings GROUP BY payee ORDER BY n",
  );
  assert(
    payees.rows.some((row) => row[0] === null) &&
      payees.rows.some((row) => row[0] === "Cafe") &&
      !payees.rows.some((row) => row[0] === ""),
    "a NULL payee is a null cell and a null GROUP BY key, never an empty string",
  );
  const noMatch = await nullShell(
    "SELECT sum(number) AS total FROM postings WHERE payee = 'nobody'",
  );
  assert(
    noMatch.types[0]?.dtype === "Decimal" && noMatch.rows[0]?.[0] === null,
    "an aggregate over no matches is null with its numeric dtype",
  );
}

async function verifyNativeFolds(): Promise<void> {
  const nativeFold = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM payee;",
  );
  const pipelineBareEof = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT count(*) FROM payee"),
  );
  assert(
    JSON.stringify(pipelineBareEof.rows) === JSON.stringify(nativeFold.rows),
    "pipelined bare-EOF column FROM returns the native-fold rows",
  );
  // A hidden-column projection resolves directly in postings scope.
  const nativeHidden = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT balance FROM narration;",
  );
  const pipelineHidden = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT balance FROM narration LIMIT 5"),
  );
  assert(
    JSON.stringify(pipelineHidden.rows) === JSON.stringify(nativeHidden.rows),
    "pipelined hidden-column projection returns the native-fold rows",
  );
  // A star outer keeps the native star shape.
  const nativeStar = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT * FROM narration;",
  );
  const pipelineStar = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT * FROM narration LIMIT 5"),
  );
  assert(
    JSON.stringify(pipelineStar.rows) === JSON.stringify(nativeStar.rows),
    "pipelined star over a column FROM returns the native-fold rows",
  );
}

async function verifyDistinctStarFolds(): Promise<void> {
  // w31-routine/496: lowercase/mixed-case `SELECT distinct * FROM <column>` must
  // match uppercase `SELECT DISTINCT *` through LedgerShellService without
  // tripping idColumnError.
  const distinctStarControl = await caseShell.queryShell({
    ledgerId: "synthetic/bql-from-fold-distinct-star",
    userId: undefined,
    query: "SELECT DISTINCT * FROM payee LIMIT 1",
  });
  const distinctStarControlText = await caseShell.queryShellText({
    ledgerId: "synthetic/bql-from-fold-distinct-star",
    userId: undefined,
    query: "SELECT DISTINCT * FROM payee LIMIT 1",
  });
  assert(
    (distinctStarControl.table?.rows.length ?? 0) === 1,
    "SELECT DISTINCT * FROM payee LIMIT 1 returns 1 row through LedgerShellService",
  );
  for (const query of [
    "SELECT distinct * FROM payee LIMIT 1",
    "SELECT Distinct * FROM payee LIMIT 1",
    "select distinct * from payee limit 1",
    "SELECT distinct* FROM payee LIMIT 1",
  ]) {
    const result = await caseShell.queryShell({
      ledgerId: "synthetic/bql-from-fold-distinct-star",
      userId: undefined,
      query,
    });
    deepStrictEqual(
      result.table,
      distinctStarControl.table,
      `${query} matches SELECT DISTINCT * FROM payee LIMIT 1 via queryShell`,
    );
    const textResult = await caseShell.queryShellText({
      ledgerId: "synthetic/bql-from-fold-distinct-star",
      userId: undefined,
      query,
    });
    deepStrictEqual(
      textResult,
      distinctStarControlText,
      `${query} matches SELECT DISTINCT * FROM payee LIMIT 1 via queryShellText`,
    );
  }
  console.log(
    "✓ lowercase/mixed-case SELECT distinct * FROM <column> matches SELECT DISTINCT * through LedgerShellService (w31-routine/496)",
  );
}

/** Invoices due in a leap month, 30 days on, before their date, and never. */
const INVOICE_TERMS_LEDGER = `2024-01-01 open Assets:Receivable USD
2024-01-01 open Income:Consulting USD
2024-02-28 * "Leap"
  due: 2024-03-01
  Assets:Receivable    100.00 USD
  Income:Consulting
2026-01-09 * "Net 30"
  due: 2026-02-08
  Assets:Receivable    200.00 USD
  Income:Consulting
2026-03-10 * "Prepaid"
  due: 2026-03-01
  Assets:Receivable    300.00 USD
  Income:Consulting
2026-04-01 * "No terms"
  Assets:Receivable    400.00 USD
  Income:Consulting
`;

/**
 * Days between two dates, literal or read from metadata (w6/017). The
 * subtractions' answers are stock beanquery 0.2.0's; stock has no `date_diff()`
 * of a metadata value, which the engine answers alike.
 */
async function verifyDateSubtraction(): Promise<void> {
  const query = (source: string, bql: string) =>
    new LedgerShellService(
      singleFileRepoFactory(source) as never,
      {} as never,
    ).queryShell({
      ledgerId: "synthetic/invoice-terms",
      userId: undefined,
      query: bql,
    });
  const terms = [["Leap", 2], ["Net 30", 30], ["Prepaid", -9], ["No terms", null]];
  const reversed = [["Leap", -2], ["Net 30", -30], ["Prepaid", 9], ["No terms", null]];
  const perInvoice = (days: string) =>
    `SELECT narration, ${days} AS days WHERE account ~ 'Receivable' ORDER BY date`;
  for (const [bql, rows] of [
    ["SELECT 2026-02-08 - 2026-01-09 AS days LIMIT 1", [[30]]],
    ["SELECT 2026-01-09 - 2026-02-08 AS days LIMIT 1", [[-30]]],
    ["SELECT 2026-01-09 - 2026-01-09 AS days LIMIT 1", [[0]]],
    ["SELECT 2024-03-01 - 2024-02-28 AS days LIMIT 1", [[2]]],
    ["SELECT 2023-03-01 - 2023-02-28 AS days LIMIT 1", [[1]]],
    ["SELECT date_diff(2026-02-08, 2026-01-09) AS days LIMIT 1", [[30]]],
    [perInvoice("entry_meta('due') - date"), terms],
    [perInvoice("date - entry_meta('due')"), reversed],
    [perInvoice("date_diff(entry_meta('due'), date)"), terms],
  ] as const) {
    const { table } = await query(INVOICE_TERMS_LEDGER, bql);
    deepStrictEqual(table?.rows, rows, `${bql} counts days (w6/017)`);
    deepStrictEqual(table?.types.at(-1), { name: "days", dtype: "int" }, bql);
  }

  // No row to read a type from: the label comes from the expression.
  for (const days of ["2026-02-08 - 2026-01-09", "date - 2026-01-09"]) {
    const { table } = await query(
      INVOICE_TERMS_LEDGER,
      `SELECT ${days} AS days WHERE FALSE`,
    );
    deepStrictEqual(table?.rows, []);
    deepStrictEqual(table?.types, [{ name: "days", dtype: "int" }], days);
  }

  const refused = {
    name: BadUserInputError.name,
    message: /arithmetic requires numeric values|whole number of days/,
  };
  for (const days of [
    "2026-02-08 - '2026-01-09'",
    "'2026-02-08' - 2026-01-09",
    "2026-02-08 - TRUE",
    "2026-02-08 - position",
    "30 - 2026-02-08",
    "2026-02-08 + 2026-01-09",
    "2026-02-08 * 2",
    "2026-02-08 - 1.5",
    "date_add(2026-02-08, 1.5)",
  ]) {
    await rejects(
      () => query(INVOICE_TERMS_LEDGER, `SELECT ${days} AS days LIMIT 1`),
      refused,
      `${days} is refused, as in stock (w6/017)`,
    );
  }
  // Stock reads NULL for the invoice whose `due` is text.
  await rejects(
    () =>
      query(
        INVOICE_TERMS_LEDGER.replace("due: 2026-03-01", 'due: "net 30"'),
        perInvoice("entry_meta('due') - date"),
      ),
    refused,
    "a text `due` still fails the query (README, BQL date arithmetic)",
  );
  console.log(
    "✓ subtracting dates, metadata dates too, counts days and refuses other operands (w6/017)",
  );
}

async function verifyDateArithmetic(): Promise<void> {
  // Date arithmetic (w23-routine/165): 0.24 refused every date pair, and the
  // query path named date_add/date_diff. Since 0.25 the engine shifts a date
  // by days and counts the days between two, as stock, and the refusal is
  // gone (w6/m14); `-date` is still refused, as stock refuses neg(date).
  for (const [query, expected] of [
    ["SELECT date + 7 AS d LIMIT 1", "2024-01-22"],
    ["SELECT 7 + date AS d LIMIT 1", "2024-01-22"],
    ["SELECT +date + 7 AS d LIMIT 1", "2024-01-22"],
    ["SELECT date - 7 AS d LIMIT 1", "2024-01-08"],
    ["SELECT date - date AS d LIMIT 1", 0],
  ] as const) {
    const shifted = await queryLedgerFilesResult(FILES, "main.beancount", query);
    assert(
      shifted.errors.length === 0 &&
        JSON.stringify(shifted.rows) === JSON.stringify([[expected]]),
      `${query} answers as stock (w6/m14; got ${JSON.stringify(shifted)})`,
    );
  }
  const negDateKept = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT -date + 7 LIMIT 1",
  );
  assert(
    negDateKept.rows.length === 0 &&
      negDateKept.errors.some((e) => e.severity === "error"),
    "neg(date) is still refused, as stock refuses it",
  );
}

async function verifyOpenScopeSummaries(): Promise<void> {
  // OPEN-scope summarization (w23-routine/166): stock's `FROM OPEN ON <date>`
  // leads with a synthetic opening-balances entry dated `<date>−1`, where
  // 0.24 filtered a plain suffix. Since 0.25 the engine synthesizes the
  // entry too (w6/022, w6/m14): on this fixture `OPEN ON 2024-01-18` reads
  // stock's 6 rows, 4 of them summary postings dated 2024-01-17.
  for (const [query, expected] of [
    ["SELECT count(*) AS n FROM OPEN ON 2024-01-18", [[6]]],
    ["SELECT date FROM OPEN ON 2024-01-18 ORDER BY date LIMIT 1", [["2024-01-17"]]],
    ["SELECT count(*) AS n FROM OPEN ON 2024-01-01", [[4]]],
    ["SELECT count(*) AS n FROM CLOSE ON 2024-01-18", [[2]]],
    [
      "SELECT account, sum(position) AS s FROM OPEN ON 2024-01-18 GROUP BY account ORDER BY account",
      [
        ["Assets:Checking", { positions: [{ units: { number: "2950.00", currency: "USD" } }] }],
        ["Equity:Earnings:Previous", { positions: [{ units: { number: "-3000.00", currency: "USD" } }] }],
        ["Equity:Opening-Balances", { positions: [] }],
        ["Expenses:Food", { positions: [{ units: { number: "50.00", currency: "USD" } }] }],
      ],
    ],
  ] as const) {
    const opened = await queryLedgerFilesResult(FILES, "main.beancount", query);
    assert(
      opened.errors.length === 0 &&
        JSON.stringify(opened.rows) === JSON.stringify(expected),
      `${query} answers stock's rows, the summary entry included (w6/m14; got ${JSON.stringify(opened)})`,
    );
  }
}

/** Two years, two currencies, two lots, and postings on both window dates. */
const WINDOW_LEDGER = `2024-01-01 open Assets:Bank
2024-01-01 open Assets:Broker
2024-01-01 open Assets:Receivable
2024-01-01 open Expenses:Food
2024-01-01 open Income:Salary
2024-01-01 open Equity:Opening
2024-01-02 * "Opening"
  Assets:Bank       1000.00 USD
  Equity:Opening   -1000.00 USD
2024-06-01 * "Salary 2024"
  Assets:Bank       3000.00 USD
  Income:Salary    -3000.00 USD
2024-07-01 * "Exchange"
  Assets:Bank        100.00 EUR @ 1.10 USD
  Assets:Bank       -110.00 USD
2024-08-01 * "Buy ten"
  Assets:Broker      10 ACME {40.00 USD}
  Assets:Bank      -400.00 USD
2024-09-01 * "Buy five at a total cost"
  Assets:Broker       5 ACME {{300.00 USD}}
  Assets:Bank      -300.00 USD
2025-01-01 * "Lunch on the open date"
  Expenses:Food       7.00 USD
  Assets:Bank        -7.00 USD
2025-01-10 * "Invoice"
  Assets:Receivable  100.00 USD
  Income:Salary     -100.00 USD
2025-02-10 * "Part payment"
  Assets:Receivable  -40.00 USD
  Assets:Bank         40.00 USD
2025-02-20 * "Exchange"
  Assets:Bank         50.00 EUR @ 1.20 USD
  Assets:Bank        -60.00 USD
2025-03-01 * "Invoice on the close date"
  Assets:Receivable    5.00 USD
  Income:Salary       -5.00 USD
2025-04-10 * "Rest"
  Assets:Receivable  -60.00 USD
  Assets:Bank         60.00 USD
2025-06-01 * "Salary 2025"
  Assets:Bank       3200.00 USD
  Income:Salary    -3200.00 USD
`;

/**
 * `OPEN ON` and `CLOSE ON` windows of `JOURNAL`, `SELECT` and `BALANCES`
 * (w6/022): opening summaries, `[open, close)`, the conversions entry and the
 * earnings before the window. 0.24 ignored both dates in `JOURNAL` and
 * summarized nothing. The answers are stock beanquery 0.2.0's.
 */
async function verifyDateWindows(): Promise<void> {
  const shell = new LedgerShellService(
    singleFileRepoFactory(WINDOW_LEDGER) as never,
    {} as never,
  );
  const rowsOf = async (query: string) => {
    const { table } = await shell.queryShell({
      ledgerId: "synthetic/date-windows",
      userId: undefined,
      query,
    });
    assert(table !== undefined, `${query} answers a table`);
    return table.rows;
  };
  const usd = (number: string) => ({ USD: number });
  const entry = (
    date: string,
    flag: string,
    narration: string,
    account: string,
    change: unknown,
    balance: unknown,
  ) => [date, flag, "", narration, account, change, balance];
  const summary = (account: string, change: unknown, balance: unknown) =>
    entry(
      "2025-01-31",
      "S",
      `Opening balance for '${account}' (Summarization)`,
      account,
      change,
      balance,
    );
  const [receivable, broker] = ["Assets:Receivable", "Assets:Broker"];
  const february = "FROM OPEN ON 2025-02-01 CLOSE ON 2025-03-01";
  const opening = summary(receivable, "100.00 USD", usd("100.00"));
  const invoice = entry(
    "2025-01-10",
    "*",
    "Invoice",
    receivable,
    "100.00 USD",
    usd("100.00"),
  );
  const payment = entry(
    "2025-02-10",
    "*",
    "Part payment",
    receivable,
    "-40.00 USD",
    usd("60.00"),
  );
  const later = [
    entry(
      "2025-03-01",
      "*",
      "Invoice on the close date",
      receivable,
      "5.00 USD",
      usd("65.00"),
    ),
    entry("2025-04-10", "*", "Rest", receivable, "-60.00 USD", usd("5.00")),
  ];
  const earlierYear = [
    ["Assets:Bank", { EUR: "100.00", USD: "3190.00" }],
    [broker, usd("700.00")],
    ["Equity:Conversions:Current", { EUR: "-100.00", USD: "110.00" }],
    ["Equity:Opening", usd("-1000.00")],
    ["Income:Salary", usd("-3000.00")],
  ];
  for (const [query, rows] of [
    [`JOURNAL '${receivable}' ${february}`, [opening, payment]],
    [`JOURNAL '${receivable}'`, [invoice, payment, ...later]],
    [
      `JOURNAL '${receivable}' FROM OPEN ON 2025-02-01`,
      [opening, payment, ...later],
    ],
    [`JOURNAL '${receivable}' FROM CLOSE ON 2025-03-01`, [invoice, payment]],
    // An empty window still opens; one before the ledger holds nothing.
    [
      `JOURNAL '${receivable}' FROM OPEN ON 2025-02-01 CLOSE ON 2025-02-01`,
      [opening],
    ],
    [
      `JOURNAL '${receivable}' FROM OPEN ON 2023-01-01 CLOSE ON 2024-01-01`,
      [],
    ],
    // Each lot opens with its own cost and date.
    [
      `JOURNAL '${broker}' ${february}`,
      [
        summary(broker, "10 ACME {40.00 USD, 2024-08-01}", { ACME: "10" }),
        summary(broker, "5 ACME {60.00 USD, 2024-09-01}", { ACME: "15" }),
      ],
    ],
    [
      `JOURNAL '${broker}' AT cost ${february}`,
      [
        summary(broker, usd("400.00"), usd("400.00")),
        summary(broker, usd("300.00"), usd("700.00")),
      ],
    ],
    [
      `SELECT date, flag, position ${february} WHERE account = 'Assets:Bank'`,
      [
        ["2025-01-31", "S", "3183.00 USD"],
        ["2025-01-31", "S", "100.00 EUR"],
        ["2025-02-10", "*", "40.00 USD"],
        ["2025-02-20", "*", "50.00 EUR"],
        ["2025-02-20", "*", "-60.00 USD"],
      ],
    ],
    // The conversions entry nets the closed trial balance to zero.
    ["BALANCES AT cost FROM CLOSE ON 2025-01-01", earlierYear],
    [
      "SELECT account, sum(cost(position)) FROM CLOSE ON 2025-01-01 GROUP BY account ORDER BY account",
      earlierYear,
    ],
    ["SELECT sum(cost(position)) FROM CLOSE ON 2025-01-01", [[{}]]],
    // 2024's salary is earnings before the window, not income in it.
    [
      "BALANCES AT cost FROM OPEN ON 2025-01-01 CLOSE ON 2026-01-01",
      [
        ["Assets:Bank", { EUR: "150.00", USD: "6423.00" }],
        [broker, usd("700.00")],
        [receivable, usd("5.00")],
        ["Equity:Conversions:Current", { EUR: "-50.00", USD: "60.00" }],
        ["Equity:Conversions:Previous", { EUR: "-100.00", USD: "110.00" }],
        ["Equity:Earnings:Previous", usd("-3000.00")],
        ["Equity:Opening", usd("-1000.00")],
        ["Equity:Opening-Balances", {}],
        ["Income:Salary", usd("-3305.00")],
        ["Expenses:Food", usd("7.00")],
      ],
    ],
  ] as const) {
    deepStrictEqual(await rowsOf(query), rows, `${query} (w6/022)`);
  }
  const reversed = "FROM OPEN ON 2025-03-01 CLOSE ON 2025-02-01";
  for (const query of [
    `JOURNAL '${receivable}' ${reversed}`,
    `SELECT date ${reversed}`,
    `BALANCES ${reversed}`,
  ]) {
    await rejects(
      () => rowsOf(query),
      /CLOSE date must follow OPEN date/,
      `${query} is refused, as in stock (w6/022)`,
    );
  }
  console.log(
    "✓ JOURNAL, SELECT and BALANCES open, close and refuse OPEN ON/CLOSE ON windows as stock (w6/022)",
  );
}

/** Predicates match second and later postings, on dates in three years. */
const FROM_LEDGER = `2024-01-01 open Assets:Bank
2024-01-01 open Assets:Broker
2024-01-01 open Expenses:Food
2024-01-01 open Income:Salary
2024-01-01 open Equity:Opening
2024-12-31 * "Opening"
  Assets:Bank        100.00 USD
  Equity:Opening    -100.00 USD
2025-01-15 * "January salary"
  Assets:Bank        500.00 USD
  Income:Salary     -500.00 USD
2025-02-10 * "Dinner"
  Expenses:Food       30.00 USD
  Assets:Bank        -30.00 USD
2025-02-20 * "Buy"
  Assets:Bank       -400.00 USD
  Assets:Broker       10 ACME {40.00 USD}
2025-03-05 * "March salary"
  Income:Salary     -600.00 USD
  Assets:Bank        590.00 USD
  Expenses:Food       10.00 USD
2026-02-01 * "Lunch"
  Expenses:Food        5.00 USD
  Assets:Bank         -5.00 USD
`;

/**
 * `FROM <predicate>` selects the postings `WHERE <predicate>` does (w6/023).
 * 0.24 tested a posting column on each transaction's first posting and kept or
 * dropped the whole transaction, and read every `year` and `month` comparison
 * but `=` as `!=`. The answers are stock beanquery 0.2.0's, but for a count of
 * no postings, which stock leaves without a row.
 */
async function verifyFromPredicates(): Promise<void> {
  const shell = new LedgerShellService(
    singleFileRepoFactory(FROM_LEDGER) as never,
    {} as never,
  );
  const rowsOf = async (query: string) => {
    const { table } = await shell.queryShell({
      ledgerId: "synthetic/from-predicates",
      userId: undefined,
      query,
    });
    assert(table !== undefined, `${query} answers a table`);
    return table.rows;
  };
  const [bank, broker] = ["Assets:Bank", "Assets:Broker"];
  const [food, income] = ["Expenses:Food", "Income:Salary"];
  const january = ["2025-01-15", income, "-500.00"];
  const march = ["2025-03-05", income, "-600.00"];
  const select = "SELECT date, account, number";
  const order = "ORDER BY date, account";
  const bothSalaries = [
    ["2025-01-15", bank, "500.00"],
    january,
    ["2025-03-05", bank, "590.00"],
    ["2025-03-05", food, "10.00"],
    march,
  ];
  for (const [predicate, rows] of [
    ["account ~ '^Income:'", [january, march]],
    [
      "account = 'Equity:Opening'",
      [["2024-12-31", "Equity:Opening", "-100.00"]],
    ],
    ["currency = 'ACME'", [["2025-02-20", broker, "10"]]],
    [
      `account = '${food}' AND number < 20`,
      [
        ["2025-03-05", food, "10.00"],
        ["2026-02-01", food, "5.00"],
      ],
    ],
    ["number < -450", [january, march]],
    // An entry predicate still keeps the whole transaction.
    ["has_account('Income')", bothSalaries],
    [
      "has_account('Income') AND account ~ 'Food'",
      [["2025-03-05", food, "10.00"]],
    ],
    ["narration ~ 'salary'", bothSalaries],
  ] as const) {
    for (const clause of ["FROM", "WHERE"]) {
      const query = `${select} ${clause} ${predicate} ${order}`;
      deepStrictEqual(await rowsOf(query), rows, `${query} (w6/023)`);
    }
  }
  for (const [query, rows] of [
    // FROM and WHERE intersect.
    [
      `${select} FROM account ~ 'Assets' WHERE number < -100 ${order}`,
      [["2025-02-20", bank, "-400.00"]],
    ],
    [
      `${select} FROM number < -100 WHERE account ~ 'Assets' ${order}`,
      [["2025-02-20", bank, "-400.00"]],
    ],
    [`${select} FROM account ~ 'Income' WHERE account ~ 'Assets'`, []],
    [
      `${select} FROM has_account('Income') WHERE account ~ 'Food'`,
      [["2025-03-05", food, "10.00"]],
    ],
    ["BALANCES FROM account ~ 'Income'", [[income, { USD: "-1100.00" }]]],
    [
      "BALANCES FROM account ~ 'Assets' WHERE number < 0",
      [[bank, { USD: "-435.00" }]],
    ],
    [
      "BALANCES FROM year > 2025",
      [
        [bank, { USD: "-5.00" }],
        [food, { USD: "5.00" }],
      ],
    ],
    [
      `JOURNAL 'Income' FROM number < -550`,
      [
        [
          "2025-03-05",
          "*",
          "",
          "March salary",
          income,
          "-600.00 USD",
          {
            USD: "-600.00",
          },
        ],
      ],
    ],
    [
      `JOURNAL '${bank}' FROM month < 2`,
      [
        [
          "2025-01-15",
          "*",
          "",
          "January salary",
          bank,
          "500.00 USD",
          {
            USD: "500.00",
          },
        ],
      ],
    ],
  ] as const) {
    deepStrictEqual(await rowsOf(query), rows, `${query} (w6/023)`);
  }
  // Postings by date: 2 on 2024-12-31, 9 in 2025 (2 January, 4 February,
  // 3 March) and 2 in February 2026.
  for (const [operand, counts] of [
    ["year # 2025", [2, 11, 9, 4, 11, 2]],
    ["year # 2026", [11, 13, 2, 11, 2, 0]],
    ["month # 2", [2, 8, 6, 7, 11, 5]],
    ["month # 12", [11, 13, 2, 11, 2, 0]],
    ["date # 2025-02-10", [4, 6, 2, 11, 9, 7]],
  ] as const) {
    for (const [at, operator] of ["<", "<=", "=", "!=", ">=", ">"].entries()) {
      for (const clause of ["FROM", "WHERE"]) {
        const query = `SELECT count(*) ${clause} ${operand.replace("#", operator)}`;
        deepStrictEqual(
          await rowsOf(query),
          [[counts[at]]],
          `${query} (w6/023)`,
        );
      }
    }
  }
  await rejects(
    () => rowsOf("PRINT FROM account ~ 'Income'"),
    /"account" is a posting column, and PRINT prints entries/,
    "PRINT refuses a posting column, as in stock (w6/023)",
  );
  console.log(
    "✓ FROM predicates select the postings WHERE does in SELECT, BALANCES and JOURNAL, as stock (w6/023)",
  );
}

/** Accounts whose balance, posting count and name each rank differently. */
const HIDDEN_KEYS_LEDGER = `2024-01-01 open Assets:Bank
2024-01-01 open Assets:Broker
2024-01-01 open Assets:Due:Ada
2024-01-01 open Assets:Due:Bob
2024-01-01 open Assets:Due:Cy
2024-01-01 open Expenses:Food
2024-01-01 open Income:Sales
2024-01-01 open Equity:Opening
2024-12-31 * "Opening"
  Assets:Bank          100.00 USD
  Equity:Opening      -100.00 USD
2025-01-10 * "Ada" "Invoice"
  Assets:Due:Ada       300.00 USD
  Income:Sales        -300.00 USD
2025-01-20 * "Bob" "Invoice"
  Assets:Due:Bob       900.00 USD
  Income:Sales        -900.00 USD
2025-02-05 * "Cy" "Invoice"
  Assets:Due:Cy        500.00 USD
  Income:Sales        -500.00 USD
2025-02-10 * "Ada" "Paid"
  Assets:Bank          200.00 USD
  Assets:Due:Ada      -200.00 USD
2025-02-20 * "Buy"
  Assets:Bank          -80.00 USD
  Assets:Broker          2 ACME {40.00 USD}
2025-03-05 * "Cafe" "Dinner"
  Expenses:Food         30.00 USD
  Assets:Bank          -30.00 USD
2026-02-01 * "Cafe" "Lunch"
  Expenses:Food          5.00 USD
  Assets:Bank           -5.00 USD
`;

/**
 * `ORDER BY` reads a key the SELECT leaves out, and the answer holds the
 * requested columns only (w6/024). 0.24 refused such a key over a
 * `FROM (SELECT …)` and in a grouped query over a named table. The answers are
 * stock beanquery 0.2.0's.
 */
async function verifyHiddenOrderKeys(): Promise<void> {
  const shell = new LedgerShellService(
    singleFileRepoFactory(HIDDEN_KEYS_LEDGER) as never,
    {} as never,
  );
  const tableOf = async (query: string) => {
    const { table } = await shell.queryShell({
      ledgerId: "synthetic/hidden-order-keys",
      userId: undefined,
      query,
    });
    assert(table !== undefined, `${query} answers a table`);
    return table;
  };
  const [bank, broker] = ["Assets:Bank", "Assets:Broker"];
  const [ada, bob, cy] = ["Assets:Due:Ada", "Assets:Due:Bob", "Assets:Due:Cy"];
  const [food, sales] = ["Expenses:Food", "Income:Sales"];
  const opening = "Equity:Opening";
  const due =
    "FROM (SELECT account, SUM(number) AS outstanding WHERE account ~ '^Assets:Due' GROUP BY account)";
  const nested = "FROM (SELECT date, account, number, payee FROM postings)";
  const check = async (
    query: string,
    columns: readonly string[],
    rows: readonly (readonly unknown[])[],
  ) => {
    const table = await tableOf(query);
    deepStrictEqual(
      { columns: table.types.map(({ name }) => name), rows: table.rows },
      { columns, rows },
      `${query} (w6/024)`,
    );
  };
  // Over a subquery. Balances: Bob 900, Cy 500, Ada 100.
  for (const [query, accounts] of [
    [`SELECT account ${due} ORDER BY outstanding DESC LIMIT 2`, [bob, cy]],
    [`SELECT account ${due} ORDER BY outstanding LIMIT 2`, [ada, cy]],
    [`SELECT account ${due} ORDER BY -outstanding`, [bob, cy, ada]],
    [`SELECT account ${due} ORDER BY abs(outstanding - 450)`, [cy, ada, bob]],
    [
      `SELECT account ${due} WHERE outstanding < 900 ORDER BY outstanding DESC`,
      [cy, ada],
    ],
    [`SELECT DISTINCT account ${due} ORDER BY outstanding DESC`, [bob, cy, ada]],
    [
      `SELECT account ${nested} ORDER BY date DESC, number LIMIT 3`,
      [bank, food, bank],
    ],
  ] as const) {
    await check(
      query,
      ["account"],
      accounts.map((account) => [account]),
    );
  }
  await check(
    `SELECT account, outstanding ${due} ORDER BY outstanding DESC LIMIT 2`,
    ["account", "outstanding"],
    [
      [bob, "900.00"],
      [cy, "500.00"],
    ],
  );
  // An alias of the outer SELECT wins over the subquery's column.
  await check(
    `SELECT account AS outstanding ${due} ORDER BY outstanding DESC`,
    ["outstanding"],
    [[cy], [bob], [ada]],
  );
  // Grouped, over a table, a subquery and the default postings. Counts:
  // bank 5, sales 3, Ada and food 2, the other four 1.
  for (const from of ["FROM #postings", "FROM postings", nested, ""]) {
    for (const [tail, accounts] of [
      ["ORDER BY COUNT(*) DESC, account LIMIT 3", [bank, sales, ada]],
      [
        "ORDER BY COUNT(*), account",
        [broker, bob, cy, opening, ada, food, sales, bank],
      ],
      [
        "ORDER BY COUNT(*) DESC, account DESC",
        [bank, sales, food, ada, opening, cy, bob, broker],
      ],
      ["ORDER BY sum(number) DESC, account LIMIT 3", [bob, cy, bank]],
      ["ORDER BY max(date) DESC, account LIMIT 3", [bank, food, broker]],
      [
        "HAVING count(*) > 1 ORDER BY sum(number) DESC",
        [bank, ada, food, sales],
      ],
    ] as const) {
      await check(
        `SELECT account ${from} GROUP BY account ${tail}`,
        ["account"],
        accounts.map((account) => [account]),
      );
    }
    for (const key of ["n", "COUNT(*)"]) {
      await check(
        `SELECT account, COUNT(*) AS n ${from} GROUP BY account ORDER BY ${key} DESC, account LIMIT 3`,
        ["account", "n"],
        [
          [bank, 5],
          [sales, 3],
          [ada, 2],
        ],
      );
    }
    // Controls: no group, and DISTINCT on a selected key.
    await check(
      `SELECT account ${from} ORDER BY number DESC LIMIT 2`,
      ["account"],
      [[bob], [cy]],
    );
    await check(
      `SELECT DISTINCT payee ${from} WHERE payee != '' ORDER BY payee DESC LIMIT 2`,
      ["payee"],
      [["Cy"], ["Cafe"]],
    );
  }
  await rejects(
    () => tableOf(`SELECT account ${due} ORDER BY missing`),
    /column 'missing' not found/,
    "a key the subquery does not have is still refused (w6/024)",
  );
  console.log(
    "✓ ORDER BY reads keys left out of the SELECT, over subqueries and grouped tables, as stock (w6/024)",
  );
}

/**
 * A double-quoted name reads as the column when the rows have one of that
 * name, in every clause (w6/025). 0.24 read every one as its own text. The
 * answers are stock beanquery 0.2.0's, on {@link HIDDEN_KEYS_LEDGER}, except
 * where noted.
 */
async function verifyQuotedColumns(): Promise<void> {
  const shell = new LedgerShellService(
    singleFileRepoFactory(HIDDEN_KEYS_LEDGER) as never,
    {} as never,
  );
  const tableOf = async (query: string) => {
    const { table } = await shell.queryShell({
      ledgerId: "synthetic/quoted-columns",
      userId: undefined,
      query,
    });
    assert(table !== undefined, `${query} answers a table`);
    return table;
  };
  const [bank, food] = ["Assets:Bank", "Expenses:Food"];
  const [ada, bob, cy] = ["Assets:Due:Ada", "Assets:Due:Bob", "Assets:Due:Cy"];
  const opening = "Equity:Opening";
  for (const [query, columns, rows] of [
    [
      'SELECT "account" AS qa, account AS pa, "number" AS qn, number AS pn LIMIT 3',
      ["qa:str", "pa:str", "qn:Decimal", "pn:Decimal"],
      [
        [bank, bank, "100.00", "100.00"],
        [opening, opening, "-100.00", "-100.00"],
        [ada, ada, "300.00", "300.00"],
      ],
    ],
    [
      'SELECT "account", "number" * 2, abs("number"), year("date") AS y LIMIT 2',
      [
        '"account":str',
        '"number" * 2:Decimal',
        'abs("number"):Decimal',
        "y:int",
      ],
      [
        [bank, "200.00", "100.00", 2024],
        [opening, "-200.00", "100.00", 2024],
      ],
    ],
    // Strings: single quotes, another case, and names the rows do not have.
    [
      "SELECT 'account' AS a, 'number' AS n LIMIT 1",
      ["a:str", "n:str"],
      [["account", "number"]],
    ],
    [
      'SELECT "hello" AS h, "Account" AS a, "NUMBER" AS n LIMIT 1',
      ["h:str", "a:str", "n:str"],
      [["hello", "Account", "NUMBER"]],
    ],
    [
      'SELECT "number" AS n, "date" AS d FROM #entries LIMIT 1',
      ["n:str", "d:date"],
      [["number", "2024-01-01"]],
    ],
    [
      'SELECT "account" FROM (SELECT "account") LIMIT 1',
      ['"account":str'],
      [["account"]],
    ],
    // Only `unquoteBqlColumns` drops these headers' quotes, which stock keeps.
    [
      'SELECT * FROM (SELECT "account", "number") LIMIT 1',
      ["account:str", "number:Decimal"],
      [[bank, "100.00"]],
    ],
    // The other clauses.
    [
      `SELECT account, number WHERE "account" = '${bank}' ORDER BY "number" DESC LIMIT 2`,
      ["account:str", "number:Decimal"],
      [
        [bank, "200.00"],
        [bank, "100.00"],
      ],
    ],
    [
      'SELECT account WHERE "number" BETWEEN 300 AND 900 ORDER BY "number" DESC',
      ["account:str"],
      [[bob], [cy], [ada]],
    ],
    [
      'SELECT account, sum(number) AS s GROUP BY "account" ORDER BY s DESC LIMIT 2',
      ["account:str", "s:Decimal"],
      [
        [bob, "900.00"],
        [cy, "500.00"],
      ],
    ],
    [
      'SELECT "payee", count(*) AS n WHERE "payee" IS NOT NULL GROUP BY "payee" ORDER BY "payee"',
      ['"payee":str', "n:int"],
      [
        ["Ada", 4],
        ["Bob", 2],
        ["Cafe", 4],
        ["Cy", 2],
      ],
    ],
    [
      'SELECT q FROM (SELECT "account" AS q, "number" AS n) ORDER BY "n" DESC LIMIT 2',
      ["q:str"],
      [[bob], [cy]],
    ],
    [
      'SELECT account FROM ("year" = 2026)',
      ["account:str"],
      [[food], [bank]],
    ],
  ] as const) {
    const table = await tableOf(query);
    deepStrictEqual(
      {
        columns: table.types.map(({ name, dtype }) => `${name}:${dtype}`),
        rows: table.rows,
      },
      { columns, rows },
      `${query} (w6/025)`,
    );
  }
  // BALANCES and JOURNAL read the quoted column in FROM and WHERE, and
  // JOURNAL's quoted account stays a pattern.
  for (const query of [
    'BALANCES FROM "year" = 2026',
    `BALANCES WHERE "account" ~ 'Food'`,
    'JOURNAL "Food" FROM "year" = 2025',
  ]) {
    const { rows } = await tableOf(query);
    assert(rows.length > 0, `${query} answers rows (w6/025)`);
    deepStrictEqual(
      rows,
      (await tableOf(query.replace(/"(year|account)"/, "$1"))).rows,
      `${query} answers as the bare column (w6/025)`,
    );
  }
  deepStrictEqual(
    (await tableOf('JOURNAL "account"')).rows,
    [],
    'JOURNAL "account" matches the text, not the column (w6/025)',
  );
  console.log(
    "✓ double-quoted columns read as the columns in every clause, as stock (w6/025)",
  );
}

/** Two entries with a due date, one without, and a lot with a cost. */
const LOGICAL_GUARD_LEDGER = `2026-01-01 open Assets:Test
2026-01-01 open Equity:Opening
2026-01-02 * "Tagged opening" #trip-boston-2017
  due: 2026-02-01
  Assets:Test  10 USD
  Equity:Opening  -10 USD
2026-01-03 * "Untagged addition"
  Assets:Test  5 USD
  Equity:Opening  -5 USD
2026-01-04 * "Shop" "Lots"
  due: 2026-01-20
  Assets:Test  2 ETH {100 USD}
  Equity:Opening  -200 USD
`;

/**
 * `AND` and `OR` run the right side only when the left does not decide, in
 * every clause, and keep stock's NULLs (w6/037). `date_bin()` of a zero stride
 * fails wherever it runs. The answers are stock beanquery 0.2.0's.
 */
async function verifyLogicalGuards(): Promise<void> {
  const shell = new LedgerShellService(
    singleFileRepoFactory(LOGICAL_GUARD_LEDGER) as never,
    {} as never,
  );
  const rowsOf = async (query: string) => {
    const { table } = await shell.queryShell({
      ledgerId: "synthetic/logical-guards",
      userId: undefined,
      query,
    });
    assert(table !== undefined, `${query} answers a table`);
    return table.rows;
  };
  const fails = "date_bin('0 days', date, 2026-01-01) = date";
  const groupFails = "date_bin('0 days', min(date), 2026-01-01) = min(date)";
  const due = "entry_meta('due') IS NOT NULL";
  const noDue = "entry_meta('due') IS NULL";
  const in30 = "date_diff(date(entry_meta('due')), date) = 30";
  // [predicate, the postings it keeps]
  for (const [predicate, count] of [
    [`TRUE OR ${fails}`, 6],
    [`FALSE AND ${fails}`, 0],
    [`FALSE OR TRUE OR ${fails}`, 6],
    [`FALSE AND ${fails} OR TRUE`, 6],
    [`TRUE AND (TRUE OR ${fails})`, 6],
    [`NOT (FALSE AND ${fails})`, 6],
    [`NULL AND ${fails}`, 0],
    [`date > 2020-01-01 OR ${fails}`, 6],
    [`number BETWEEN 1000 AND 2000 AND ${fails}`, 0],
    [`${due} AND ${in30}`, 2],
    [`${noDue} OR ${in30}`, 4],
    [`NOT (${due} AND ${in30})`, 4],
    [`${due} AND NOT ${in30}`, 2],
    [`number > 0 AND (${noDue} OR ${in30})`, 2],
  ] as const) {
    deepStrictEqual(
      await rowsOf(`SELECT count(*) AS n WHERE ${predicate}`),
      [[count]],
      `WHERE ${predicate} (w6/037)`,
    );
  }
  // The NULLs, with each side a value and then one the row computes.
  for (const missing of ["NULL", "(payee = 'x')"]) {
    deepStrictEqual(
      await rowsOf(
        `SELECT ${missing} AND TRUE AS a, ${missing} AND FALSE AS b, TRUE AND ${missing} AS c, FALSE AND ${missing} AS d, ${missing} OR TRUE AS e, ${missing} OR FALSE AS f, TRUE OR ${missing} AS g, FALSE OR ${missing} AS h WHERE number = 10`,
      ),
      [[null, null, null, false, true, null, true, null]],
      `AND and OR with ${missing} read as stock (w6/037)`,
    );
  }
  const both = [["Assets:Test"], ["Equity:Opening"]];
  for (const [query, rows] of [
    [`SELECT TRUE OR ${fails} AS a, FALSE AND ${fails} AS b WHERE number = 10`, [[true, false]]],
    [`SELECT account GROUP BY account HAVING count(*) > 1 OR ${groupFails} ORDER BY account`, both],
    [`SELECT account GROUP BY account HAVING count(*) > 9 AND ${groupFails}`, []],
    [`SELECT account FROM year = 2026 OR ${fails} WHERE number = 10`, [["Assets:Test"]]],
    [`SELECT account FROM year = 2020 AND ${fails}`, []],
    [
      "SELECT n FROM (SELECT number AS n, date AS d) WHERE n < 10 OR date_bin('0 days', d, 2026-01-01) = d AND n > 0",
      undefined,
    ],
    [
      "SELECT n FROM (SELECT number AS n, date AS d WHERE number = 5) WHERE n = 5 OR date_bin('0 days', d, 2026-01-01) = d",
      [["5"]],
    ],
    [`SELECT date FROM #entries WHERE type = 'open' OR date < 2026-01-03 OR ${fails}`, undefined],
    [`SELECT DISTINCT date FROM #entries WHERE date > 2020-01-01 AND date < 2026-01-02 OR date < 2020-01-01 AND ${fails}`, [["2026-01-01"]]],
  ] as const) {
    if (rows === undefined) {
      await rejects(() => rowsOf(query), /stride amount must be positive/, `${query} (w6/037)`);
    } else {
      deepStrictEqual(await rowsOf(query), rows, `${query} (w6/037)`);
    }
  }
  // A side that is needed fails the query.
  for (const predicate of [
    `TRUE AND ${fails}`,
    `FALSE OR ${fails}`,
    `NULL OR ${fails}`,
    `${fails} OR TRUE`,
    `(TRUE OR ${fails}) AND (FALSE OR ${fails})`,
  ]) {
    await rejects(
      () => rowsOf(`SELECT count(*) AS n WHERE ${predicate}`),
      /stride amount must be positive/,
      `WHERE ${predicate} runs its right side (w6/037)`,
    );
  }
  // A name the query needs is refused; the engine does not look up a skipped one.
  for (const predicate of ["TRUE AND nosuchcol = 1", "FALSE OR nosuchcol = 1"]) {
    await rejects(
      () => rowsOf(`SELECT account WHERE ${predicate}`),
      { name: BadUserInputError.name, message: /column 'nosuchcol' not found/ },
      `WHERE ${predicate} names what it cannot find (w6/037)`,
    );
  }
  console.log("✓ AND and OR stop at the side that decides them, as stock (w6/037)");
}

/** Two included files, one nested; both entry headers sit above metadata. */
const SOURCE_PLACES: Record<string, string> = {
  "main.bean": `2025-01-01 open Assets:Bank
2025-01-01 open Assets:Due
2025-01-01 open Income:Sales
2025-01-01 open Expenses:Food
include "transactions/invoicing.bean"
`,
  "transactions/invoicing.bean": `; Invoices
2026-01-23 * "Contoso" "Invoice 7"
  invoice: "INV-7"
  due: 2026-02-22
  Assets:Due  9500.00 USD
    pm: "posting key"
  ; a comment between the postings
  Income:Sales  -9500.00 USD
2026-02-21 note Assets:Bank "chased"
include "../more/spending.bean"
`,
  "more/spending.bean": `
2026-03-01 * "Cafe" "Dinner"
  Expenses:Food  30.00 USD
  Assets:Bank
`,
};

/**
 * `filename` and `lineno` name the file and line each posting was written on,
 * in included files too, and select by them (w6/026). 0.24 read both as NULL,
 * so a filter on either matched no row. The answers are stock beanquery
 * 0.2.0's, with paths relative to the ledger.
 */
async function verifySourceLocations(): Promise<void> {
  const shell = new LedgerShellService(
    fileMapRepoFactory(SOURCE_PLACES) as never,
    {} as never,
  );
  const tableOf = async (query: string) => {
    const { table } = await shell.queryShell({
      ledgerId: "synthetic/source-locations",
      userId: undefined,
      query,
    });
    assert(table !== undefined, `${query} answers a table`);
    return table;
  };
  const [invoicing, spending] = [
    "transactions/invoicing.bean",
    "more/spending.bean",
  ];
  const due = ["Assets:Due", invoicing, 5];
  const sales = ["Income:Sales", invoicing, 8];
  const food = ["Expenses:Food", spending, 3];
  const bank = ["Assets:Bank", spending, 4];
  const select = "SELECT account, filename, lineno";
  for (const from of ["", " FROM postings", " FROM #postings"]) {
    for (const [tail, rows] of [
      ["", [due, sales, food, bank]],
      [" WHERE date = 2026-01-23 AND account = 'Assets:Due'", [due]],
      [" WHERE account = 'Assets:Due' AND filename ~ 'invoicing'", [due]],
      [" WHERE filename ~ '^more/'", [food, bank]],
      [" WHERE NOT filename ~ 'invoicing' AND lineno > 3", [bank]],
      // The transaction's header line is no posting's.
      [" WHERE filename ~ 'invoicing' AND lineno = 2", []],
      [" WHERE filename IS NULL OR lineno IS NULL", []],
      [" ORDER BY filename, lineno DESC", [bank, food, sales, due]],
    ] as const) {
      const query = `${select}${from}${tail}`;
      // Twice: the second reads the cached parse.
      for (const run of ["fresh", "cached"]) {
        const table = await tableOf(query);
        deepStrictEqual(
          { dtypes: table.types.map(({ dtype }) => dtype), rows: table.rows },
          { dtypes: ["str", "str", "int"], rows },
          `${query}, ${run} (w6/026)`,
        );
      }
    }
  }
  for (const [query, rows] of [
    [
      "SELECT filename, count(*) AS n, max(lineno) AS last GROUP BY filename ORDER BY filename",
      [
        [spending, 2, 4],
        [invoicing, 2, 8],
      ],
    ],
    // An entry's own line is its header's.
    [
      "SELECT entry_meta('filename'), entry_meta('lineno'), meta('lineno') WHERE account = 'Assets:Due'",
      [[invoicing, 2, 5]],
    ],
    [
      "SELECT type, filename, lineno FROM #entries WHERE date > 2026-01-01",
      [
        ["transaction", invoicing, 2],
        ["note", invoicing, 9],
        ["transaction", spending, 2],
      ],
    ],
    [
      "SELECT entry.meta['lineno'], meta['lineno'] FROM #postings WHERE entry.meta['filename'] ~ 'invoicing'",
      [
        [2, 5],
        [2, 8],
      ],
    ],
  ] as const) {
    deepStrictEqual((await tableOf(query)).rows, rows, `${query} (w6/026)`);
  }
  // Tripwire: stock answers 2 and 2. When this fails, drop the README's note
  // on `entry_meta('lineno')` over a named postings table.
  deepStrictEqual(
    (await tableOf("SELECT entry_meta('lineno') FROM #postings LIMIT 2")).rows,
    [[null], [null]],
    "the engine reads no location key through entry_meta() over a named postings table (w6/026)",
  );
  console.log(
    "✓ filename and lineno name and select each posting's own place, in included files too, as stock (w6/026)",
  );
}

/** A tagged entry with an invoice, and one with neither payee nor invoice. */
const SUBST_LEDGER = `2026-01-01 open Assets:Bank:Business USD
2026-01-01 open Equity:Opening USD
2026-01-02 * "Café" "Tagged opening" #trip-boston-2017
  invoice: "2026-001"
  blank: ""
  Assets:Bank:Business  10 USD
  Equity:Opening  -10 USD
2026-01-03 * "Untagged addition"
  Assets:Bank:Business  5 USD
  Equity:Opening  -5 USD
`;

/**
 * `subst()` writes its replacement as Python's `re.sub` does and passes a
 * NULL subject through (w6/029). 0.24 read `$1` as a group and `\1` as text,
 * and refused the whole query over one NULL. The answers are stock beanquery
 * 0.2.0's.
 */
async function verifySubst(): Promise<void> {
  const shell = new LedgerShellService(
    singleFileRepoFactory(SUBST_LEDGER) as never,
    {} as never,
  );
  const tableOf = async (query: string) => {
    const { table } = await shell.queryShell({
      ledgerId: "synthetic/subst",
      userId: undefined,
      query,
    });
    assert(table !== undefined, `${query} answers a table`);
    return table;
  };
  const invoice = "str(entry_meta('invoice'))";
  for (const [query, rows] of [
    [
      String.raw`SELECT account, SUBST('([^:]+)$', '\1-copy', account) AS copied_leaf, SUBST(':', '$1', account) AS literal_dollar, SUBST(':', '/', account) AS slash_control LIMIT 2`,
      [
        [
          "Assets:Bank:Business",
          "Assets:Bank:Business-copy",
          "Assets$1Bank$1Business",
          "Assets/Bank/Business",
        ],
        [
          "Equity:Opening",
          "Equity:Opening-copy",
          "Equity$1Opening",
          "Equity/Opening",
        ],
      ],
    ],
    [
      `SELECT date, SUBST('^2026-', '', ${invoice}) AS suffix ORDER BY date, account`,
      [
        ["2026-01-02", "001"],
        ["2026-01-02", "001"],
        ["2026-01-03", null],
        ["2026-01-03", null],
      ],
    ],
    // An empty string is not a missing one.
    [
      "SELECT DISTINCT date, subst('x', 'y', str(entry_meta('blank'))) AS s, subst('é', 'e', payee) AS p",
      [
        ["2026-01-02", "", "Cafe"],
        ["2026-01-03", null, null],
      ],
    ],
    [
      `SELECT subst('^2026-', '', ${invoice}) AS s, count(*) AS n WHERE subst('x', 'y', payee) IS NULL GROUP BY s`,
      [[null, 2]],
    ],
    [
      String.raw`SELECT subst('^(\w+):.*', '\1', account) AS root, sum(number) AS n GROUP BY root ORDER BY root`,
      [
        ["Assets", "15"],
        ["Equity", "-15"],
      ],
    ],
  ] as const) {
    const table = await tableOf(query);
    deepStrictEqual(table.rows, rows, `${query} (w6/029)`);
  }
  // [pattern, replacement, text, answer]
  for (const [pattern, replacement, text, answer] of [
    ["zzz", "x", "banana", "banana"],
    ["a", "aa", "banana", "baanaanaa"],
    ["aa", "x", "aaaaa", "xxa"],
    ["a", "", "banana", "bnn"],
    // Groups: by number, by name, the whole match, one that took no part.
    [String.raw`(\w+) (\w+)`, String.raw`\2 \1`, "a b c d", "b a d c"],
    ["(?P<w>a+)", String.raw`<\g<w>>\g<1>0`, "baab", "b<aa>aa0b"],
    ["a+", String.raw`\g<0>\g<0>`, "baab", "baaaab"],
    ["(a)(b)?", String.raw`[\1\2]`, "aba", "[ab][a]"],
    // Escapes: a backslash, an octal character, one kept as written.
    ["(a)", String.raw`\\1\\\1`, "bab", String.raw`b\1\ab`],
    ["a", String.raw`\101\.`, "bab", String.raw`bA\.b`],
    ["(?P<n>a)", "$n ${n} $$ $0 &", "bab", "b$n ${n} $$ $0 &b"],
  ] as const) {
    const query = `SELECT subst('${pattern}', '${replacement}', '${text}') AS s LIMIT 1`;
    deepStrictEqual((await tableOf(query)).rows, [[answer]], `${query} (w6/029)`);
  }
  // Stock refuses these too, whether or not the pattern matches.
  for (const [pattern, replacement, refusal] of [
    ["a", String.raw`\1`, /invalid group reference 1/],
    ["zzz", String.raw`\1`, /invalid group reference 1/],
    ["(a)", String.raw`\10`, /invalid group reference 10/],
    ["(a)", String.raw`\g<x>`, /unknown group name 'x'/],
    ["a", String.raw`\q`, /bad escape \\q/],
    ["a", "\\", /bad escape \(end of pattern\)/],
    ["[", "x", /unterminated character set/],
    // Stock answers these; the engine has no lookaround or backreference.
    ["a(?=b)", "x", /it uses a lookahead/],
    [String.raw`(a)\1`, "x", /it uses a backreference/],
  ] as const) {
    const query = `SELECT subst('${pattern}', '${replacement}', 'bab') AS s`;
    await rejects(() => tableOf(query), refusal, `${query} is refused (w6/029)`);
  }
  console.log(
    "✓ subst() copies groups, keeps dollar text and passes a NULL subject through, as stock (w6/029)",
  );
}

async function verifyStrArguments(): Promise<void> {
  // str() input domain (w23-routine/155): 0.24 refused positions,
  // inventories and sets. Since 0.25 the engine reads a position and an
  // inventory as stock, and a set as its members where stock prints
  // Python's frozenset text (w6/m14; str-tags in `yarn compare:bql-oracle`).
  for (const [query, expected] of [
    ["SELECT str(position) AS s LIMIT 1", "3000.00 USD"],
    ["SELECT str(balance) AS s LIMIT 1", "(3000.00 USD)"],
    ["SELECT str(tags) AS s LIMIT 1", "income"],
  ] as const) {
    const answered = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      query,
    );
    assert(
      answered.errors.length === 0 &&
        JSON.stringify(answered.rows) === JSON.stringify([[expected]]),
      `the engine answers composite str() input: ${query} (w6/m14; got ${JSON.stringify(answered)})`,
    );
  }
  const strScalar = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT str(number) AS s LIMIT 1",
  );
  assert(
    JSON.stringify(strScalar.rows) === `[{"s":"3000.00"}]`,
    "scalar str() still stringifies",
  );
}

async function verifyQuotedIdentifiers(): Promise<void> {
  // Quoted identifiers (w23-routine/157): 0.24 read `"name"` as a string
  // literal where stock reads the column, and the query path refused it.
  // Since 0.25 the engine reads the column too, and the refusal is gone
  // (w6/m14); unknown quoted names still read as literals on both sides.
  for (const [query, expected] of [
    ['SELECT "narration" LIMIT 1', "Salary"],
    ['SELECT "date" FROM entries LIMIT 1', "2024-01-01"],
    ['SELECT count(*) AS n WHERE "account" = \'Assets:Checking\'', 2],
  ] as const) {
    const quoted = await queryLedgerFilesResult(FILES, "main.beancount", query);
    assert(
      quoted.errors.length === 0 &&
        JSON.stringify(quoted.rows) === JSON.stringify([[expected]]),
      `${query} reads the column, as stock (w6/m14; got ${JSON.stringify(quoted)})`,
    );
  }
  const quotedFallback = await queryLedgerFiles(
    FILES,
    "main.beancount",
    'SELECT "nonexistent" LIMIT 1',
  );
  assert(
    JSON.stringify(quotedFallback.rows) === `[{"\\"nonexistent\\"":"nonexistent"}]`,
    "unknown quoted names still fall back to literals through the guard",
  );
}

async function verifyOrdinalRange(): Promise<void> {
  // Key-list ordinals (w23-routine/187): past i64::MAX the raw engine constant-folds
  // GROUP/ORDER BY ordinals into silent answers and reads PIVOT BY 0 as
  // column 1, so the query path refuses them while real ordinals answer.
  const rawOrdinal = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT flag ORDER BY 9223372036854775808 LIMIT 1"),
  );
  assert(
    rawOrdinal.rows.length === 1 &&
      !rawOrdinal.errors.some((e) => e.severity === "error"),
    "raw engine still answers a past-i64 ORDER BY ordinal (the guard is load-bearing)",
  );
  for (const query of [
    "SELECT flag ORDER BY 9223372036854775808 LIMIT 1",
    "SELECT COUNT(*) GROUP BY 99999999999999999999999",
    "SELECT flag, payee, COUNT(*) GROUP BY 1, 2 PIVOT BY 0, 2",
    // At or past 2^32 the raw engine traps (GROUP BY 4294967296 is
    // `unreachable`) or silently mis-answers, so the guard refuses while
    // real ordinals answer — including a directed ordinal, which the
    // integer router leaves bare for the guard instead of constant-folding.
    "SELECT COUNT(*) GROUP BY 4294967296",
    "SELECT flag ORDER BY 9007199254740992 DESC",
  ]) {
    const refusedOrdinal = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      query,
    );
    assert(
      refusedOrdinal.rows.length === 0 &&
        refusedOrdinal.errors.some(
          (e) => e.severity === "error" && e.message.includes("column index"),
        ),
      `the query path refuses ${query.slice(query.search(/GROUP|ORDER/))}`,
    );
  }
  const realOrdinal = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT payee, COUNT(*) GROUP BY 1 ORDER BY 2 DESC",
  );
  assert(
    realOrdinal.rows.length > 0 &&
      !realOrdinal.errors.some((e) => e.severity === "error"),
    "in-range ordinals still answer through the guard",
  );
}

async function verifyShellOrdinals(): Promise<void> {
  // w31-routine/528: `routeIntegerLiterals` must track parenthesis depth when
  // exempting GROUP BY / ORDER BY / PIVOT BY ordinals so inner `)` never ends
  // the exemption list (turning a dead-zone ordinal into `decimal()` and
  // bypassing `ordinalRangeError`), and nested call arguments still rewrite.
  const ordinalShell = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": FILES["main.beancount"],
      "accounts.beancount": FILES["accounts.beancount"],
    }) as never,
    {} as never,
  );
  for (const [query, clause] of [
    [
      "SELECT account FROM postings ORDER BY lower(account), 9007199254740993",
      "ORDER BY",
    ],
    [
      "SELECT account FROM postings ORDER BY lower(account), 9007199254740993 DESC",
      "ORDER BY",
    ],
    [
      "SELECT account FROM postings ORDER BY (account), 9007199254740993",
      "ORDER BY",
    ],
    [
      "SELECT lower(account), count(*) FROM postings GROUP BY lower(account), 9007199254740993",
      "GROUP BY",
    ],
    [
      "SELECT flag, month(date), COUNT(*) FROM postings GROUP BY 1, 2 PIVOT BY lower(account), 9007199254740993",
      "PIVOT BY",
    ],
  ] as const) {
    await rejects(
      () =>
        ordinalShell.queryShell({
          ledgerId: "synthetic/bql-ordinal-paren",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes(`Invalid ${clause} column index 9007199254740993`),
    );
  }
  const orderByCallArg = await ordinalShell.queryShell({
    ledgerId: "synthetic/bql-ordinal-paren",
    userId: undefined,
    query:
      "SELECT account FROM postings ORDER BY coalesce(number, 9007199254740993) LIMIT 1",
  });
  assert(
    orderByCallArg.table?.rows.length === 1,
    "ORDER BY function-call dead-zone argument still rewrites to decimal() and runs cleanly",
  );
  console.log(
    "✓ LedgerShellService refuses dead-zone ordinals after function/parenthesized keys and rewrites call arguments (w31-routine/528)",
  );
  // w31-routine/548: `limit` / `having` aliases and dotted attributes inside
  // GROUP BY / ORDER BY / PIVOT BY must not close `keyLists` early and bypass
  // `ordinalRangeError` or `routeIntegerLiterals`'s ordinal exemption.
  for (const rawBypass of [
    "SELECT account AS limit, count(*) GROUP BY limit, 99999999999999999999999",
    "SELECT account AS limit ORDER BY limit, 9223372036854775808 LIMIT 2",
    "SELECT year, account AS limit, sum(number) GROUP BY year, limit PIVOT BY limit, 0",
  ]) {
    const rawResult = await withLedger(FILES, "main.beancount", (ledger) =>
      ledger.query(rawBypass),
    );
    assert(
      rawResult.rows.length > 0 &&
        !rawResult.errors.some((e) => e.severity === "error"),
      `raw engine still silently answers ${rawBypass} (the guard is load-bearing, w31-routine/548)`,
    );
  }
  for (const [query, clause, ordinal] of [
    [
      "SELECT account AS limit, count(*) GROUP BY limit, 9007199254740993",
      "GROUP BY",
      "9007199254740993",
    ],
    [
      "SELECT account AS having, count(*) GROUP BY having, 9007199254740993",
      "GROUP BY",
      "9007199254740993",
    ],
    [
      "SELECT account AS limit, count(*) GROUP BY limit, 99999999999999999999999",
      "GROUP BY",
      "99999999999999999999999",
    ],
    [
      "SELECT account AS limit, count(*) GROUP BY limit, 4294967296",
      "GROUP BY",
      "4294967296",
    ],
    [
      "SELECT account, count(*) GROUP BY account, entry.limit, 9007199254740993",
      "GROUP BY",
      "9007199254740993",
    ],
    [
      "SELECT account AS limit ORDER BY limit, 9223372036854775808 LIMIT 2",
      "ORDER BY",
      "9223372036854775808",
    ],
    [
      "SELECT account AS having ORDER BY having, 9223372036854775808 LIMIT 2",
      "ORDER BY",
      "9223372036854775808",
    ],
    [
      "SELECT account AS limit ORDER BY limit DESC, 9007199254740993 LIMIT 2",
      "ORDER BY",
      "9007199254740993",
    ],
    [
      "SELECT year, account AS limit, sum(number) GROUP BY year, limit PIVOT BY limit, 0",
      "PIVOT BY",
      "0",
    ],
    [
      "SELECT year, account AS having, sum(number) GROUP BY year, having PIVOT BY having, 0",
      "PIVOT BY",
      "0",
    ],
  ] as const) {
    await rejects(
      () =>
        ordinalShell.queryShell({
          ledgerId: "synthetic/bql-ordinal-limit-having",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes(`Invalid ${clause} column index ${ordinal}`),
    );
    await rejects(
      () =>
        ordinalShell.queryShellText({
          ledgerId: "synthetic/bql-ordinal-limit-having",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes(`Invalid ${clause} column index ${ordinal}`),
    );
  }
  for (const validLimitHaving of [
    "SELECT account AS limit, count(*) GROUP BY limit HAVING count(*) > 0 LIMIT 9007199254740993",
    "SELECT account AS having, count(*) GROUP BY having HAVING having != '' LIMIT 2",
    "SELECT account AS limit ORDER BY limit DESC LIMIT 9007199254740993",
    "SELECT year, account AS limit, sum(number) GROUP BY year, limit PIVOT BY year, limit LIMIT 2",
  ]) {
    const ok = await ordinalShell.queryShell({
      ledgerId: "synthetic/bql-ordinal-limit-having",
      userId: undefined,
      query: validLimitHaving,
    });
    assert(
      (ok.table?.rows.length ?? 0) > 0,
      `genuine HAVING/LIMIT after limit/having key still answers: ${validLimitHaving}`,
    );
  }
  console.log(
    "✓ LedgerShellService refuses out-of-range ordinals and PIVOT BY 0 after limit/having keys while preserving genuine HAVING/LIMIT clauses (w31-routine/548)",
  );
}

async function verifyPivotGroupCoverage(): Promise<void> {
  // GROUP-BY coverage on PIVOT BY and function keys (w23-routine/189): the key list
  // ends at the clause word and keeps a function key's parens, so a grouped
  // column after `month(date)` or before `PIVOT BY` is never called bare.
  for (const query of [
    "SELECT month(date), narration, COUNT(*) FROM postings GROUP BY month(date), narration LIMIT 1",
    "SELECT payee, flag, COUNT(*) FROM postings GROUP BY payee, flag PIVOT BY flag, payee",
  ]) {
    const covered = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      query,
    );
    assert(
      !covered.errors.some(
        (e) => e.severity === "error" && e.message.includes("Bare column"),
      ),
      `a grouped column is not called bare: ${query.slice(query.indexOf("GROUP"))}`,
    );
  }
}

async function verifyCompoundOverflow(): Promise<void> {
  // w31-routine/616: raw engine still NULLs compound constant overflow and
  // rejects overflowing BETWEEN bounds as type errors, while safe controls pass.
  const rawCompoundOverflow = await withLedger(
    FILES,
    "main.beancount",
    (ledger) =>
      ledger.query(
        "SELECT number + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      ),
  );
  assert(
    JSON.stringify(rawCompoundOverflow.rows) === "[[null]]" &&
      !rawCompoundOverflow.errors.some((e) => e.severity === "error"),
    "raw engine still NULLs compound constant overflow (w31-routine/616 refusal is load-bearing)",
  );
  const rawBetweenOverflow = await withLedger(
    FILES,
    "main.beancount",
    (ledger) =>
      ledger.query(
        "SELECT date FROM postings WHERE year BETWEEN 79228162514264337593543950335 + 1 AND 2030",
      ),
  );
  assert(
    rawBetweenOverflow.errors.some((e) =>
      e.message.includes("cannot compare values"),
    ),
    "raw engine still reports opaque cannot compare values on overflowing BETWEEN bound (w31-routine/616)",
  );
  for (const safeQuery of [
    "SELECT number + 1 * 2 FROM postings LIMIT 1",
    "SELECT number * 100 + 1 FROM postings LIMIT 1",
    "SELECT date FROM postings WHERE year BETWEEN 2020 AND 2030",
  ]) {
    const safeRes = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(safeQuery),
    );
    assert(
      !safeRes.errors.some((e) => e.severity === "error"),
      `safe compound/BETWEEN control still runs cleanly: ${safeQuery}`,
    );
  }
}

async function verifyAliasedNullDtypes(): Promise<void> {
  // Aliased all-NULL dtypes (w23-routine/134): the name fallback reports the
  // alias's lookalike type, so the shell attributes dtypes with the
  // query's own SELECT aliases and reports `unknown` for an alias over
  // another expression. Bare columns keep the name rule.
  for (const [query, name, expected] of [
    ["SELECT payee AS number FROM postings WHERE FALSE", "number", "unknown"],
    ["SELECT cost_currency AS number FROM postings LIMIT 1", "number", "unknown"],
    [
      "SELECT upper(payee) AS number FROM postings WHERE FALSE",
      "number",
      "unknown",
    ],
    ["SELECT NULL AS number LIMIT 1", "number", "unknown"],
    ["SELECT payee AS xyz FROM postings WHERE FALSE", "xyz", "unknown"],
    ["SELECT number FROM postings WHERE FALSE", "number", "Decimal"],
    ["SELECT payee AS payee FROM postings WHERE FALSE", "payee", "str"],
  ]) {
    const shell = queryResultToShellResult(
      await queryLedgerFilesResult(
        FILES,
        "main.beancount",
        normalizeBqlQueryForEngine(query),
      ),
      extractSelectAliases(query),
    );
    assert(
      JSON.stringify(shell.table?.types) ===
        JSON.stringify([{ name, dtype: expected }]),
      `${query} reports dtype ${expected}`,
    );
  }
}

async function verifyDerivedColumnDtypes(): Promise<void> {
  // Derived-column dtypes on empty results (w23-routine/136 core): the
  // account-set columns keep their schema dtype with zero rows, like
  // stored columns — while aliases shadowing those names stay `unknown`
  // through the w23-routine/134 layer. Bare `id` left these pins in w23-routine/153:
  // the column now refuses before it runs (ordinals vs stock hashes),
  // so it can no longer carry an empty-result dtype affidavit; the
  // shadowed-`id` pin stays, doubling as the 153 shadow carve-out.
  for (const [query, expected] of [
    [
      "SELECT other_accounts, number FROM postings WHERE FALSE",
      ["set", "Decimal"],
    ],
    ["SELECT accounts FROM entries WHERE FALSE", ["set"]],
    ["SELECT payee AS id FROM postings WHERE FALSE", ["unknown"]],
  ] as Array<[string, string[]]>) {
    const shell = queryResultToShellResult(
      await queryLedgerFilesResult(
        FILES,
        "main.beancount",
        normalizeBqlQueryForEngine(query),
      ),
      extractSelectAliases(query),
      extractSelectAliasHeads(query),
    );
    assert(
      JSON.stringify(shell.table?.types.map((type) => type.dtype)) ===
        JSON.stringify(expected),
      `${query} keeps dtypes ${expected}`,
    );
  }
}

async function verifyAmountColumnDtypes(): Promise<void> {
  // Amount-column dtypes without values (w23-routine/167): `price`
  // (postings), `amount` (prices/balances), and `discrepancy`
  // (balances) report `Amount` on zero rows and all-NULL cells, and
  // `tolerance` (balances) reports `Decimal` — per stock's registry.
  // This fixture carries no @ prices, so bare `price` is all-NULL.
  for (const [query, expected] of [
    ["SELECT price FROM postings WHERE FALSE", ["Amount"]],
    ["SELECT price, cost_number FROM postings LIMIT 1", ["Amount", "Decimal"]],
    ["SELECT amount FROM prices WHERE FALSE", ["Amount"]],
    [
      "SELECT amount, tolerance, discrepancy FROM balances WHERE FALSE",
      ["Amount", "Decimal", "Amount"],
    ],
    // w23-routine/169: `weight` was Decimal-ruled against Amount values;
    // MCP-only `account_balance` had no rule. (The MCP-only `cost` column
    // had none either; it is refused now, w31-routine/163.)
    [
      "SELECT weight, account_balance FROM postings WHERE FALSE",
      ["Amount", "Inventory"],
    ],
    // w23-routine/170: `meta` is object-typed on both tables at every endpoint —
    // postings serves it pre-stringified, entries as the dict. This
    // fixture carries no custom metadata, so LIMIT 1 pins the blank
    // cells ("" string vs {} dict).
    ["SELECT meta FROM postings LIMIT 1", ["object"]],
    ["SELECT meta FROM postings WHERE FALSE", ["object"]],
    ["SELECT meta FROM entries LIMIT 1", ["object"]],
    ["SELECT meta FROM entries WHERE FALSE", ["object"]],
    // w23-routine/195: `entry` is the postings Transaction object; `open`/`close`
    // are the accounts table's dates (MCP serves dates, not structures).
    // w23-routine/m14/t003: an aliased computed head keeps its static type.
    ["SELECT sum(number) AS total FROM postings WHERE FALSE", ["Decimal"]],
    ["SELECT year(date) AS y, count(*) AS n FROM postings WHERE FALSE", ["int", "int"]],
    ["SELECT entry FROM postings LIMIT 1", ["object"]],
    ["SELECT entry FROM postings WHERE FALSE", ["object"]],
    ["SELECT open, close FROM accounts LIMIT 1", ["date", "date"]],
    ["SELECT open, close FROM accounts WHERE FALSE", ["date", "date"]],
  ] as Array<[string, string[]]>) {
    const shell = queryResultToShellResult(
      await queryLedgerFilesResult(
        FILES,
        "main.beancount",
        normalizeBqlQueryForEngine(query),
      ),
      extractSelectAliases(query),
      extractSelectAliasHeads(query),
    );
    assert(
      JSON.stringify(shell.table?.types.map((type) => type.dtype)) ===
        JSON.stringify(expected),
      `${query} keeps dtypes ${expected}`,
    );
  }
}

async function verifyAccountDates(): Promise<void> {
  // 0.25 reads the accounts table's open and close as the directives, where
  // the service serves their dates (account-dates.ts, w6/m14). Red once the
  // engine reads a date again: the rewrite can go then.
  const rawOpen = await withLedger(FILES, "main.beancount", (ledger) => [
    ledger.query("SELECT open FROM accounts LIMIT 1").rows[0]?.[0],
    ledger.query("SELECT account FROM accounts WHERE open >= 2024-01-01")
      .errors[0]?.message,
  ]);
  assert(
    typeof rawOpen[0] === "object" &&
      rawOpen[0] !== null &&
      "date" in rawOpen[0] &&
      /cannot compare values/.test(String(rawOpen[1])),
    `the raw engine reads the accounts table's open as the Open directive, so account-dates.ts is load-bearing (got ${JSON.stringify(rawOpen)})`,
  );
  const openDates = async (query: string) => {
    const { rows, errors } = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      query,
    );
    return JSON.stringify([rows, errors.map((error) => error.message)]);
  };
  assert(
    (await openDates(
      "SELECT account, open FROM (SELECT account, open FROM #accounts WHERE open >= 2000-01-01) WHERE year(open) >= 2000 ORDER BY account",
    )) ===
      (await openDates(
        "SELECT account, open FROM #accounts WHERE open >= 2000-01-01 ORDER BY account",
      )),
    "a subquery over the accounts table reads its open dates too (w6/m14)",
  );
}

async function verifyNullFromBalance(): Promise<void> {
  // The engine's FROM reads the running balance as NULL, where stock and its
  // own WHERE read an inventory. Red once it agrees: from-column-guard.ts can
  // let `FROM balance IS [NOT] NULL` run then.
  const nullBalances = await withLedger(FILES, "main.beancount", (ledger) =>
    ["FROM", "WHERE"].map(
      (clause) =>
        ledger.query(`SELECT account ${clause} balance IS NOT NULL`).rows
          .length > 0,
    ),
  );
  assert(
    JSON.stringify(nullBalances) === "[false,true]",
    `the raw engine's FROM has no running balance, its WHERE does (got ${JSON.stringify(nullBalances)})`,
  );
}

async function verifyStringDtypes(): Promise<void> {
  // Expression-typed string dtypes (w23-routine/146): a string literal or
  // string-function call reports `str` whatever the values look like —
  // value sniffing mistyped `'3000.00'` and `str(number)` as Decimal and
  // `str(date)` as date. Bare engine columns keep sniffing.
  for (const [query, expected] of [
    ["SELECT '3000.00', 'abc' LIMIT 1", ["str", "str"]],
    ["SELECT str(number) LIMIT 1", ["str"]],
    ["SELECT upper(str(number)) LIMIT 1", ["str"]],
    ["SELECT str(date) LIMIT 1", ["str"]],
    ["SELECT str(number) AS s LIMIT 1", ["str"]],
    ["SELECT number, date LIMIT 1", ["Decimal", "date"]],
  ] as Array<[string, string[]]>) {
    const shell = queryResultToShellResult(
      await queryLedgerFilesResult(
        FILES,
        "main.beancount",
        normalizeBqlQueryForEngine(query),
      ),
      extractSelectAliases(query),
    );
    assert(
      JSON.stringify(shell.table?.types.map((type) => type.dtype)) ===
        JSON.stringify(expected),
      `${query} reports dtypes ${expected}`,
    );
  }
}

async function verifyTextHeaderWidths(): Promise<void> {
  // Text header widths (w23-routine/138): columns size to the wider of header
  // and values, so a long name over narrow values renders in full.
  const narrowText = queryResultToText(
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(
        "SELECT cost_currency, number FROM postings LIMIT 1",
      ),
    ),
  );
  assert(
    narrowText.split("\n")[0]?.includes("cost_currency") === true,
    "text keeps the full cost_currency header over empty values",
  );
  const emptyText = queryResultToText(
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "SELECT payee FROM postings WHERE FALSE",
    ),
  );
  assert(
    emptyText === "",
    "text still renders zero rows as the empty string",
  );
}

async function verifyNamedWindows(): Promise<void> {
  // Windows over named FROM (w23-routine/139, w31-routine/508): the raw engine
  // numbers windows only in its default postings scope, failing named tables
  // (bare and `#`-sigilled) with a bogus subquery error — so the pipeline drops
  // `FROM postings` and `FROM #postings` under top-level windows (bare and
  // postings agree row-for-row), and the query path refuses the rest with the
  // actual cause.
  const rawNamedWindow = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT row_number() OVER () FROM postings LIMIT 3"),
  );
  const rawSigilledWindow = await withLedger(
    FILES,
    "main.beancount",
    (ledger) =>
      ledger.query("SELECT row_number() OVER () FROM #postings LIMIT 3"),
  );
  const rawBareWindow = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT row_number() OVER () LIMIT 3"),
  );
  assert(
    rawNamedWindow.rows.length === 0 &&
      rawNamedWindow.errors.some(
        (e) =>
          e.severity === "error" &&
          e.message.includes("not supported in subquery expressions"),
      ) &&
      rawSigilledWindow.rows.length === 0 &&
      rawSigilledWindow.errors.some(
        (e) =>
          e.severity === "error" &&
          e.message.includes("not supported in subquery expressions"),
      ) &&
      JSON.stringify(rawBareWindow.rows) === "[[1],[2],[3]]",
    "raw engine still fails named and #postings windows as subqueries while bare numbers (the rescue is load-bearing)",
  );
  const rawBareScope = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT payee FROM postings LIMIT 5"),
  );
  const rawNamedScope = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT payee LIMIT 5"),
  );
  assert(
    JSON.stringify(rawBareScope.rows) === JSON.stringify(rawNamedScope.rows),
    "raw bare and postings scopes still agree row-for-row (the rescue's identity)",
  );
  const rawUnimplemented = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT sum(number) OVER () LIMIT 1"),
  );
  assert(
    rawUnimplemented.errors.some(
      (e) =>
        e.severity === "error" &&
        e.message.includes("Window function 'sum' not yet implemented"),
    ),
    "raw engine still reports unimplemented windows by name (the guard's set is current)",
  );
  const rescuedWindow = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine(
      "SELECT row_number() OVER () FROM postings LIMIT 3",
    ),
  );
  const rescuedOrdered = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine(
      "SELECT payee, row_number() OVER (ORDER BY payee) FROM postings LIMIT 3",
    ),
  );
  const rescuedQuoted = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine(
      'SELECT row_number() OVER () FROM "postings" LIMIT 2',
    ),
  );
  assert(
    JSON.stringify(rescuedWindow.rows) ===
      `[{"row_number":1},{"row_number":2},{"row_number":3}]` &&
      JSON.stringify(rescuedOrdered.rows) ===
        `[{"payee":"Employer","row_number":1},{"payee":"Employer","row_number":2},{"payee":"Store","row_number":3}]` &&
      rescuedQuoted.rows.length === 2,
    "pipelined postings windows number like the bare form",
  );
}

async function verifyDirectiveCounts(): Promise<void> {
  const count = await countDirectives(
    "2024-01-01 open Assets:Cash USD\n2024-01-02 open Income:Z USD\n",
  );
  assert(
    count === 2,
    `countDirectives on a leaf file returns 2 (got ${count})`,
  );

  // The free-tier precheck and the push gate count through the worker pool
  // (w0/m5); it must agree with the in-process count, include graph and all.
  const countFiles: FileMap = {
    "main.bean":
      'include "2024.bean"\n2024-01-01 open Assets:Cash USD\n2024-01-01 open Expenses:Food USD\n',
    "2024.bean":
      '2024-01-05 * "Lunch"\n  Expenses:Food 10 USD\n  Assets:Cash\n2024-01-06 balance Assets:Cash -10 USD\n',
  };
  const workerCount = await countLedgerDirectives(countFiles, "main.bean");
  const inProcessCount = await countLedgerDirectivesInProcess(
    countFiles,
    "main.bean",
  );
  assert(
    workerCount === 4 && inProcessCount === 4,
    `the worker-pool directive count matches the in-process count across an include (worker ${workerCount}, in-process ${inProcessCount})`,
  );
}

async function verifySourceFormatting(): Promise<void> {
  const formatted = await formatSource(
    '2024-01-15 * "x" "y"\n  Assets:Cash 100 USD\n  Income:Z -100 USD\n',
  );
  assert(
    formatted.formatted !== null && formatted.formatted.includes("Assets:Cash"),
    "format() returns aligned source",
  );
}

async function verifyDirectiveReports(): Promise<void> {
  // Tier-2 directive-walk reports against REAL parsed WASM directives.
  const directives = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.getDirectives(),
  );
  const counts = entriesCountPerType(directives);
  assert(
    counts.transaction === 2 && counts.open === 3,
    "entriesCountPerType on real parse",
  );
  const attrs = collectAttributes(directives);
  assert(
    attrs.payees.includes("Employer") && attrs.payees.includes("Store"),
    "collectAttributes extracts payees from real directives",
  );
  assert(
    attrs.accounts.includes("Assets:Checking") &&
      attrs.accounts.includes("Expenses:Food"),
    "collectAttributes extracts accounts from real directives",
  );
  assert(
    attrs.currencies.includes("USD"),
    "collectAttributes extracts currencies",
  );
  assert(attrs.tags.includes("income"), "collectAttributes extracts tags");

  // queryShell endpoint mapping against a REAL BQL result (the wired endpoint).
  const rawResult = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("BALANCES"),
  );
  const shell = queryResultToShellResult(rawResult);
  assert(
    shell.resultType === "table" && (shell.table?.types.length ?? 0) >= 2,
    "queryResultToShellResult produces a typed table from a real query",
  );
  assert(
    (shell.table?.rows.length ?? 0) >= 3,
    "shell table has the expected account rows",
  );
  const shellText = queryResultToText(rawResult);
  assert(
    shellText.includes("Assets:Checking"),
    "queryResultToText renders the real query as text",
  );

  // Static expression dtypes on empty input (w23-routine/164): with no values to
  // sniff, the typer reports the static type from the engine's own column
  // names — end to end against the LIVE engine, not mocked columns.
  for (const [query, dtypes] of [
    [
      "SELECT upper(payee), number + 1, year(date) WHERE FALSE",
      ["str", "Decimal", "int"],
    ],
    [
      "SELECT 1, 'a', 1.5, TRUE, NULL WHERE FALSE",
      ["int", "str", "Decimal", "bool", "str"],
    ],
    ["SELECT row_number() OVER () LIMIT 0", ["int"]],
  ] as Array<[string, string[]]>) {
    const empty = await withLedger(FILES, "main.beancount", (ledger) =>
      ledger.query(query),
    );
    const emptyShell = queryResultToShellResult(
      empty,
      extractSelectAliases(query),
    );
    assert(
      JSON.stringify(emptyShell.table?.types.map((type) => type.dtype)) ===
        JSON.stringify(dtypes),
      `empty ${query} reports [${dtypes.join(", ")}]`,
    );
  }

  // Trial-balance account hierarchy (units mode, single-currency USD).
  const assetsTree = accountHierarchy(
    directives,
    "Assets",
    "units",
    buildPriceMap(directives),
  );
  assert(assetsTree.account === "Assets", "accountHierarchy roots at Assets");
  const checking = assetsTree.children.find(
    (c) => c.account === "Assets:Checking",
  );
  assert(
    checking?.balance.USD === "2950.00" || checking?.balance.USD === "2950",
    `Assets:Checking balance is 2950 USD (got ${JSON.stringify(checking?.balance)})`,
  );
  assert(
    assetsTree.balance_children.USD === "2950.00" ||
      assetsTree.balance_children.USD === "2950",
    "Assets subtree rolls up to 2950 USD",
  );
}

async function verifyCostLotValuation(): Promise<void> {
  // Cost-lot valuation (issue #5): a held-at-cost position with NO market price
  // must value at_value to its COST (fava get_market_value fallback), not units.
  const heldSnapshot = await parseLedgerFiles(
    {
      "main.beancount":
        '2024-01-01 open Assets:Investments\n2024-01-01 open Assets:Cash\n\n2024-02-01 * "buy"\n  Assets:Investments  10 HOOL {10.00 USD}\n  Assets:Cash        -100.00 USD\n',
    },
    "main.beancount",
  );
  const heldTree = accountHierarchy(
    heldSnapshot.directives,
    "Assets:Investments",
    "at_value",
    buildPriceMap(heldSnapshot.directives),
  );
  assert(
    heldTree.balance.USD === "100.00" || heldTree.balance.USD === "100",
    `at_value falls back to cost 100 USD (got ${JSON.stringify(heldTree.balance)})`,
  );
  assert(
    heldTree.balance.HOOL === undefined,
    "at_value does not leave the position in raw HOOL units",
  );
}

// fava plugin parity: `fava.plugins.*` directives are stripped before parse
// (so the WASM does not emit E8005 / mark the ledger invalid) and reapplied in
// the TS post-parse layer.
const amortizeSource = [
  'plugin "fava.plugins.amortize_over"',
  "2017-01-01 open Assets:Prepaid-Expenses",
  "2017-01-01 open Expenses:Insurance:Auto",
  '2017-06-01 * "Amortize car insurance"',
  "  amortize_months: 3",
  "  Assets:Prepaid-Expenses  -600.00 USD",
  "  Expenses:Insurance:Auto",
  "2017-06-15 balance Assets:Prepaid-Expenses -200.00 USD",
].join("\n");

async function verifyAmortizeOver(): Promise<void> {
  const amortizeSnap = await parseLedgerFiles(
    { "main.beancount": amortizeSource },
    "main.beancount",
    { today: "2099-01-01" },
  );
  assert(
    amortizeSnap.valid,
    "amortize_over ledger is valid (fava plugin stripped, no E8005)",
  );
  assert(
    !amortizeSnap.errors.some((e) => e.code === "E8005"),
    "no E8005 error surfaces for a handled fava plugin",
  );
  const amortized = amortizeSnap.directives.filter(
    (d) =>
      d.type === "transaction" &&
      (d.narration ?? "").startsWith("Amortize car insurance ("),
  );
  assert(
    amortized.length === 3,
    `amortize_over splits into 3 monthly transactions (got ${amortized.length})`,
  );
  assert(
    amortized.every(
      (directive) => getDirectiveSourceId(directive) !== undefined,
    ),
    "plugin source provenance survives the production worker boundary",
  );
  const amortizeWithSources = await parseLedgerFiles(
    { "main.beancount": amortizeSource },
    "main.beancount",
    { today: "2099-01-01", includeSourceDetails: true },
  );
  const transformedWithSource = amortizeWithSources.directives.find(
    (directive) =>
      directive.type === "transaction" &&
      (directive.narration ?? "").startsWith("Amortize car insurance ("),
  );
  const transformedSourceId =
    transformedWithSource === undefined
      ? undefined
      : getDirectiveSourceId(transformedWithSource);
  assert(
    transformedSourceId !== undefined &&
      amortizeWithSources.sourceDetails?.[transformedSourceId]?.filename ===
        "main.beancount",
    "worker-cached source details resolve a plugin-transformed directive",
  );
  assert(
    !amortizeSnap.errors.some((e) => e.severity === "error"),
    "balance assertions validate against the post-plugin stream",
  );
}

async function verifyUnusedPadRechecks(): Promise<void> {
  // w21/704: an unused pad re-checks the ledger without it (w21/675); that
  // re-check skipped the plugins, so the amortized balance failed at -600.00.
  const unusedPadSource = [
    amortizeSource,
    "2017-01-01 open Assets:Cash",
    "2017-01-01 open Equity:Open",
    '2017-01-02 * "Deposit"',
    "  Assets:Cash  100.00 USD",
    "  Equity:Open",
    "2017-03-01 pad Assets:Cash Equity:Open",
    "2017-03-02 balance Assets:Cash  100.00 USD",
  ].join("\n");
  const unusedPadCodes = (
    await parseLedgerFiles(
      { "main.beancount": unusedPadSource },
      "main.beancount",
      { today: "2099-01-01" },
    )
  ).errors.map((e) => e.code);
  assert(
    JSON.stringify(unusedPadCodes) === JSON.stringify(["E2003"]),
    `an unused pad beside amortize_over reports only itself (got ${unusedPadCodes})`,
  );
  const hiddenUnderPad = await parseLedgerFiles(
    {
      "main.beancount": `${unusedPadSource}\n2017-03-03 balance Assets:Cash  90.00 USD`,
    },
    "main.beancount",
    { today: "2099-01-01" },
  );
  assert(
    hiddenUnderPad.errors.some(
      (e) =>
        e.code === "E2001" &&
        e.line === 16 &&
        e.message.includes("Assets:Cash"),
    ) &&
      !hiddenUnderPad.errors.some((e) =>
        e.message.includes("Assets:Prepaid-Expenses"),
      ),
    "the re-check still finds the balance an unused pad hid, with amortize_over",
  );
  // w21/705: a pad that filled USD still covered the account's later EUR
  // balance. Beancount gives a pad only each currency's first balance.
  const otherCurrency = await parseLedgerFiles(
    {
      "main.beancount": [
        "2026-01-01 open Assets:A",
        "2026-01-01 open Equity:Open",
        "2026-01-01 open Expenses:F",
        '2026-01-02 * "dep"',
        "  Assets:A  50.00 EUR",
        "  Equity:Open  -50.00 EUR",
        "2026-02-01 pad Assets:A Equity:Open",
        "2026-02-02 balance Assets:A  100.00 USD",
        "2026-02-02 balance Assets:A  50.00 EUR",
        '2026-02-03 * "spend"',
        "  Assets:A  -10.00 EUR",
        "  Expenses:F  10.00 EUR",
        "2026-02-04 balance Assets:A  50.00 EUR",
      ].join("\n"),
    },
    "main.beancount",
    { today: "2099-01-01" },
  );
  assert(
    JSON.stringify(otherCurrency.errors.map((e) => [e.code, e.line])) ===
      JSON.stringify([["E2001", 13]]) &&
      otherCurrency.errors[0].message.includes("got 40.00 EUR"),
    `a pad that filled USD leaves a later EUR balance to its own check (got ${otherCurrency.errors.map((e) => `${e.code}@${e.line}`)})`,
  );
  // w21/720: the first pad filled USD and the second was unused; blanking the
  // first for the re-check dropped its padding, and the 04-02 failure the
  // second hid was dropped with what that caused. bean-check: E2003, then
  // "expected 100 USD != accumulated 70 USD".
  const twoPads = await parseLedgerFiles(
    {
      "main.beancount": [
        "2024-01-01 open Assets:Wallet",
        "2024-01-01 open Equity:Opening",
        "2024-01-01 open Expenses:Food",
        '2024-01-01 * "EUR in"',
        "  Assets:Wallet  50 EUR",
        "  Equity:Opening",
        "2024-01-02 pad Assets:Wallet Equity:Opening",
        "2024-01-03 balance Assets:Wallet 100 USD",
        "2024-01-04 balance Assets:Wallet 50 EUR",
        "2024-03-01 pad Assets:Wallet Equity:Opening",
        "2024-03-02 balance Assets:Wallet 100 USD",
        '2024-04-01 * "Groceries"',
        "  Assets:Wallet  -30 USD",
        "  Expenses:Food  30 USD",
        "2024-04-02 balance Assets:Wallet 100 USD",
      ].join("\n"),
    },
    "main.beancount",
    { today: "2099-01-01" },
  );
  assert(
    JSON.stringify(twoPads.errors.map((e) => [e.code, e.line])) ===
      JSON.stringify([
        ["E2003", 10],
        ["E2001", 15],
      ]) && twoPads.errors[1].message.includes("got 70 USD"),
    `a failure an unused pad hid is found beside a pad that filled its currency (got ${twoPads.errors.map((e) => `${e.code}@${e.line}`)})`,
  );
  // w21/706: rustledger reported "Multiple pad directives" on the pad after an
  // unused one; bean-check reports only the unused pad.
  const padAfterUnused = await parseLedgerFiles(
    {
      "main.beancount": [
        "2026-01-01 open Assets:A",
        "2026-01-01 open Equity:Open",
        '2026-01-02 * "dep"',
        "  Assets:A  100.00 USD",
        "  Equity:Open",
        "2026-02-01 pad Assets:A Equity:Open",
        "2026-02-02 balance Assets:A  100.00 USD",
        "2026-03-01 pad Assets:A Equity:Open",
        "2026-03-02 balance Assets:A  120.00 USD",
      ].join("\n"),
    },
    "main.beancount",
    { today: "2099-01-01" },
  );
  assert(
    JSON.stringify(padAfterUnused.errors.map((e) => [e.code, e.line])) ===
      JSON.stringify([["E2003", 6]]),
    `the pad after an unused one raises no Multiple pad directives (got ${padAfterUnused.errors.map((e) => `${e.code}@${e.line}`)})`,
  );
}

async function verifyUniquePrices(): Promise<void> {
  // w21/735: rustledger's unique_prices flagged every same-day repeat, equal
  // ones too; Beancount refuses only prices that disagree, once per day.
  const priceErrors = (
    await parseLedgerFiles(
      {
        "main.beancount": [
          'plugin "beancount.plugins.unique_prices"',
          "2024-01-01 commodity VTI",
          "2024-01-08 price VTI 100 USD",
          "2024-01-08 price VTI 100.00 USD",
          "2024-01-09 price VTI 100 USD",
          "2024-01-09 price VTI 101 USD",
          "2024-01-09 price VTI 100 USD",
        ].join("\n"),
      },
      "main.beancount",
      { today: "2099-01-01" },
    )
  ).errors.map((e) => `${e.file}:${e.line} ${e.message}`);
  assert(
    JSON.stringify(priceErrors) ===
      JSON.stringify(["main.beancount:7 Disagreeing price entries"]),
    `unique_prices refuses only disagreeing prices, on bean-check's line (got ${JSON.stringify(priceErrors)})`,
  );
}

async function verifyPromotedPluginErrors(): Promise<void> {
  // w21/739: nounused and check_commodity came back as warnings, which the
  // server drops, and the engine's pedantic ran no nounused.
  for (const plugin of ["nounused", "check_commodity", "pedantic"]) {
    const strict = (
      await parseLedgerFiles(
        {
          "main.beancount": [
            `plugin "beancount.plugins.${plugin}"`,
            "2024-01-01 open Assets:Cash USD",
            "2024-01-01 open Assets:Unused USD",
            "2024-01-01 open Equity:Opening USD",
            '2024-01-02 * "Open"',
            "  Assets:Cash  10 USD",
            "  Equity:Opening",
          ].join("\n"),
        },
        "main.beancount",
        { today: "2099-01-01" },
      )
    ).errors
      .map((e) => `${e.severity} ${e.line} ${e.message}`)
      .sort();
    const expected = {
      nounused: ["error 3 Unused account 'Assets:Unused'"],
      check_commodity: [
        "error null Missing Commodity directive for 'USD' in 'Assets:Cash'",
      ],
      pedantic: [
        "error 3 Unused account 'Assets:Unused'",
        "error null Missing Commodity directive for 'USD' in 'Assets:Cash'",
      ],
    }[plugin]!;
    assert(
      JSON.stringify(strict) === JSON.stringify(expected.sort()),
      `${plugin} reports what bean-check does (got ${JSON.stringify(strict)})`,
    );
  }
}

async function verifyCheckAverageCost(): Promise<void> {
  // w31-routine/020: 0.24's check_average_cost warned with no line, which
  // the server drops, and averaged an inventory of its own: lots in another
  // cost currency counted, a sale removed at the average, short positions
  // skipped, the average rounded, any config read as the default. Since 0.25
  // the engine refuses in stock's words, on the transaction's line, from
  // stock's lots per account, currency and cost currency (w6/m14). The
  // errors are bean-check 3.2.3's on the same text; for a config that is no
  // float, stock's `Error applying plugin …` ends in the engine's message.
  const averageCostSale = [
    '2026-08-30 * "qa" "lot a"',
    "  Assets:QA:Avg      5 QAST {1.00 USD}",
    "  Assets:Bank:Checking     -5.00 USD",
    "",
    '2026-08-30 * "qa" "lot b"',
    "  Assets:QA:Avg      5 QAST {3.00 USD}",
    "  Assets:Bank:Checking    -15.00 USD",
    "",
    '2026-08-31 * "qa" "sell below average"',
    "  Assets:QA:Avg     -5 QAST {1.00 USD}",
    "  Assets:Bank:Checking      5.00 USD",
  ];
  const averageCostOpens = [
    "2026-01-01 open Assets:Bank:Checking USD",
    '2026-01-01 open Assets:QA:Avg "NONE"',
  ];
  const averageCostPlugin = 'plugin "beancount.plugins.check_average_cost"';
  const averageCostErrors = async (files: FileMap) =>
    (
      await parseLedgerFiles(files, "main.beancount", { today: "2099-01-01" })
    ).errors.map(
      (e) => `${e.severity} ${e.code} ${e.file}:${e.line} ${e.message}`,
    );
  const tooFar = (at: string, sale: string, average: string) =>
    `error PLUGIN ${at} Cost basis on reducing posting is too far from the average cost (${sale} vs. ${average})`;
  deepStrictEqual(
    await averageCostErrors({
      "main.beancount": [
        averageCostPlugin,
        "",
        ...averageCostOpens,
        "",
        ...averageCostSale,
      ].join("\n"),
    }),
    [tooFar("main.beancount:14", "1.00", "2.00")],
    "check_average_cost refuses a sale below the average on its line, in bean-check's words",
  );
  deepStrictEqual(
    await averageCostErrors({
      "main.beancount": [
        averageCostPlugin,
        'include "trades.beancount"',
        ...averageCostOpens,
      ].join("\n"),
      "trades.beancount": averageCostSale.join("\n"),
    }),
    [tooFar("trades.beancount:9", "1.00", "2.00")],
    "check_average_cost refuses a sale in an included file on that file's line",
  );
  // Each leg is a transaction of its own, the first on line 4 (3 without
  // the header), three lines apart.
  const averageCostLegs = (
    legs: string[],
    { header = averageCostPlugin, booking = ' "NONE"' } = {},
  ) =>
    averageCostErrors({
      "main.beancount": [
        ...(header === "" ? [] : [header]),
        "2026-01-01 open Assets:Bank:Checking",
        `2026-01-01 open Assets:QA:Avg${booking}`,
        ...legs.flatMap((leg, index) => [
          `2026-08-${10 + index} * "leg ${index + 1}"`,
          `  Assets:QA:Avg  ${leg}`,
          "  Assets:Bank:Checking",
        ]),
      ].join("\n"),
    });
  const belowAverage = [
    "5 QAST {1.00 USD}",
    "5 QAST {3.00 USD}",
    "-5 QAST {1.00 USD}",
  ];
  const notAFloat =
    "error PLUGIN null:null Invalid configuration for check_average_cost: must be a float";
  for (const [label, legs, options, expected] of [
    [
      "a lot in another cost currency",
      ["5 QAST {1.00 USD}", "5 QAST {3.00 EUR}", "-5 QAST {1.00 USD}"],
      {},
      [],
    ],
    [
      "a short position first",
      ["-5 QAST {1.00 USD}", "10 QAST {3.00 USD}", "-5 QAST {5.00 USD}"],
      {},
      [],
    ],
    [
      "a sale kept at its own cost",
      ["100 QAST {100 USD}", "-90 QAST {101 USD}", "-10 QAST {91 USD}"],
      {},
      [],
    ],
    [
      "a sale at the average after one below it",
      [...belowAverage, "-5 QAST {3.00 USD}"],
      {},
      [tooFar("main.beancount:10", "1.00", "2.00")],
    ],
    [
      "an average with more digits than the costs",
      ["1 QAST {1.00 USD}", "2 QAST {2.00 USD}", "-1 QAST {1.00 USD}"],
      {},
      [tooFar("main.beancount:10", "1.00", "1.666666666666666666666666667")],
    ],
    [
      "a sale after the average moved",
      [
        "10 QAST {100.00 USD}",
        "10 QAST {120.00 USD}",
        "-5 QAST {100.00 USD}",
        "-5 QAST {111 USD}",
      ],
      {},
      [
        tooFar("main.beancount:10", "100.00", "110.00"),
        tooFar("main.beancount:13", "111", "113.3333333333333333333333333"),
      ],
    ],
    [
      "a sale costed in another currency",
      ["10 QAST {100.00 USD}", "10 QAST {120.00 USD}", "-5 QAST {110.00 EUR}"],
      {},
      [],
    ],
    [
      "a second short sale",
      ["-5 QAST {100.00 USD}", "-5 QAST {150.00 USD}"],
      {},
      [tooFar("main.beancount:7", "150.00", "100.00")],
    ],
    ...(['"1"', '"0"', `"''"`] as const).map(
      (config) =>
        [
          `config ${config}`,
          belowAverage,
          { header: `${averageCostPlugin} ${config}` },
          [notAFloat],
        ] as const,
    ),
    // Controls: stock reports none of these.
    ["an account not booked NONE", belowAverage, { booking: "" }, []],
    [
      "a sale within 1% of the average",
      ["5 QAST {1.00 USD}", "5 QAST {3.00 USD}", "-5 QAST {1.99 USD}"],
      {},
      [],
    ],
    [
      'config "0.6"',
      belowAverage,
      { header: `${averageCostPlugin} "0.6"` },
      [],
    ],
    ["no plugin", belowAverage, { header: "" }, []],
    [
      "pedantic, which runs no check_average_cost",
      belowAverage,
      { header: 'plugin "beancount.plugins.pedantic"' },
      [
        "error PLUGIN null:null Missing Commodity directive for 'USD' in 'Assets:Bank:Checking'",
        "error PLUGIN null:null Missing Commodity directive for 'QAST' in 'Assets:QA:Avg'",
      ],
    ],
  ] as const) {
    deepStrictEqual(
      await averageCostLegs([...legs], options),
      [...expected],
      `check_average_cost on ${label} answers as bean-check does`,
    );
  }
}

async function verifyNounusedOrder(): Promise<void> {
  // w21/757: nounused counted close_tree's closes as uses whatever the order.
  for (const [first, second, unused] of [
    ["nounused", "close_tree", true],
    ["close_tree", "nounused", false],
  ] as const) {
    const idle = (
      await parseLedgerFiles(
        {
          "main.beancount": [
            `plugin "beancount.plugins.${first}"`,
            `plugin "beancount.plugins.${second}"`,
            "2024-01-01 open Assets:Broker",
            "2024-01-01 open Assets:Broker:Idle",
            "2024-01-01 open Assets:Cash",
            '2024-01-02 * "Move"',
            "  Assets:Broker  1 USD",
            "  Assets:Cash",
            "2024-04-01 close Assets:Broker",
          ].join("\n"),
        },
        "main.beancount",
        { today: "2099-01-01" },
      )
    ).errors
      .filter((e) => e.message.startsWith("Unused account"))
      .map((e) => `${e.line} ${e.message}`);
    assert(
      JSON.stringify(idle) ===
        JSON.stringify(
          unused ? ["4 Unused account 'Assets:Broker:Idle'"] : [],
        ),
      `${first} then ${second} matches bean-check (got ${JSON.stringify(idle)})`,
    );
  }
}

async function verifyAmortizedStreams(): Promise<void> {
  const firstElidedAmortizeSource = [
    'plugin "fava.plugins.amortize_over"',
    "2017-01-01 open Assets:Prepaid-Expenses",
    "2017-01-01 open Expenses:Insurance:Auto",
    '2017-06-01 * "Amortize with second-leg amount"',
    "  amortize_months: 3.00",
    "  Assets:Prepaid-Expenses",
    "  Expenses:Insurance:Auto  600.00 USD",
  ].join("\n");
  const firstElidedAmortize = await parseLedgerFiles(
    { "main.beancount": firstElidedAmortizeSource },
    "main.beancount",
    { today: "2099-01-01" },
  );
  const firstElidedTransactions = firstElidedAmortize.directives.filter(
    (directive) => directive.type === "transaction",
  );
  assert(
    firstElidedAmortize.valid && firstElidedTransactions.length === 3,
    "amortize_over derives an elided first leg and accepts integral decimals",
  );
  assert(
    firstElidedTransactions.every(
      (directive) =>
        directive.type === "transaction" &&
        directive.postings[0].units?.number === "-200.00" &&
        directive.postings[1].units?.number === "200.00",
    ),
    "amortize_over keeps both derived legs balanced",
  );

  const failingAmortize = await parseLedgerFiles(
    {
      "main.beancount": amortizeSource.replace(
        "-200.00 USD",
        "-999.00 USD",
      ),
    },
    "main.beancount",
    { today: "2099-01-01" },
  );
  const postPluginValidationError = failingAmortize.errors.find(
    (error) => error.phase === "validate" && error.severity === "error",
  );
  assert(
    postPluginValidationError !== undefined &&
      postPluginValidationError.file !== "__plugin_transformed__.bean",
    "post-plugin validation never exposes a phantom materialized filename",
  );

  // BQL path parity: querying the SAME fava-plugin ledger must run over the
  // materialized post-plugin stream (raw parse would E8005 and a merely stripped
  // stream would expose only the original unsplit transaction).
  const amortizeQuery = await queryLedgerFilesResult(
    { "main.beancount": amortizeSource },
    "main.beancount",
    "SELECT narration WHERE account ~ 'Expenses'",
  );
  assert(
    !amortizeQuery.errors.some((e) => e.severity === "error"),
    "BQL over a fava-plugin ledger sanitizes the source (no E8005 on the query path)",
  );
  const queriedNarrations = new Set(
    amortizeQuery.rows.map((row) => String(row[0])),
  );
  assert(
    queriedNarrations.size === 3 &&
      queriedNarrations.has("Amortize car insurance (1/3)") &&
      queriedNarrations.has("Amortize car insurance (3/3)"),
    `BQL observes all 3 amortized transactions (got ${queriedNarrations.size})`,
  );
}

async function verifyForecastPlugin(): Promise<void> {
  // forecast parity: keep the existing `fava.plugins.forecast` declaration and
  // reproduce the old Fava/dateutil month-end behavior. Rustledger's native
  // forecast clamps Jan 31 to Feb 28 then Mar 28, so this fixture deliberately
  // distinguishes the compatibility port (Jan/Mar/May 31).
  const forecastSource = [
    'plugin "fava.plugins.forecast"',
    "2010-01-01 open Assets:Checking USD",
    "2010-01-01 open Expenses:Electricity USD",
    '2014-01-31 # "Electricity bill [MONTHLY REPEAT 3 TIMES]"',
    "  Expenses:Electricity   50.10 USD",
    "  Assets:Checking       -50.10 USD",
    "2014-06-01 balance Assets:Checking -150.30 USD",
  ].join("\n");
  const forecastSnapshot = await parseLedgerFiles(
    { "main.beancount": forecastSource },
    "main.beancount",
  );
  const forecastTransactions = forecastSnapshot.directives.filter(
    (directive) => directive.type === "transaction",
  );
  assert(forecastSnapshot.valid, "fava forecast ledger is valid");
  assert(
    !forecastSnapshot.errors.some(
      (error) => error.code === "TS_PLUGIN_SKIPPED",
    ),
    "fava forecast is handled instead of skipped",
  );
  assert(
    JSON.stringify(forecastTransactions.map((directive) => directive.date)) ===
      JSON.stringify(["2014-01-31", "2014-03-31", "2014-05-31"]),
    "forecast preserves Fava month-end recurrence semantics",
  );
  assert(
    forecastTransactions.every(
      (directive) => directive.narration === "Electricity bill",
    ),
    "forecast strips the recurrence marker from generated narrations",
  );
  const forecastQuery = await queryLedgerFilesResult(
    { "main.beancount": forecastSource },
    "main.beancount",
    "SELECT date, narration WHERE account ~ 'Expenses'",
  );
  assert(
    forecastQuery.rows.length === 3 &&
      forecastQuery.rows.map((row) => String(row[0])).join(",") ===
        "2014-01-31,2014-03-31,2014-05-31",
    `BQL observes all forecast transactions (got ${forecastQuery.rows.length})`,
  );

  const invalidForecast = await parseLedgerFiles(
    {
      "main.beancount": forecastSource.replace(
        "[MONTHLY REPEAT 3 TIMES]",
        "[MONTHLY UNTIL 2014-99-99]",
      ),
    },
    "main.beancount",
  );
  assert(
    !invalidForecast.valid &&
      invalidForecast.errors.some(
        (error) => error.code === "TS_FORECAST_TEMPLATE_FAILED",
      ),
    "invalid forecast input fails the ledger closed",
  );
}

async function verifyRefusedPluginEntries(): Promise<void> {
  // A refused forecast template or amortize_months value is placed at its own
  // entry, as `bea check` reads this ledger: f1.bean:20, :24 and :29. It had
  // no file or line, so the two amortize errors could not be told apart
  // (w31-routine/319). Two refusals in two files read at their own two lines.
  const refusedPluginEntries = await parseLedgerFiles(
    {
      "f1.bean": [
        'option "operating_currency" "USD"',
        'plugin "fava.plugins.forecast"',
        'plugin "fava.plugins.amortize_over"',
        "",
        "2026-01-01 open Assets:Checking USD",
        "2026-01-01 open Assets:Prepaid USD",
        "2026-01-01 open Expenses:Rent USD",
        "2026-01-01 open Expenses:Phone USD",
        "2026-01-01 open Expenses:Insurance USD",
        "2026-01-01 open Equity:Opening USD",
        "",
        '2026-01-01 * "Opening"',
        "  Assets:Checking  10000.00 USD",
        "  Equity:Opening",
        "",
        '2026-01-01 # "Rent [MONTHLY REPEAT 3 TIMES]"',
        "  Expenses:Rent  1000.00 USD",
        "  Assets:Checking",
        "",
        '2026-01-15 # "Phone [MONTHLY UNTIL 2026-06-31]"',
        "  Expenses:Phone  50.00 USD",
        "  Assets:Checking",
        "",
        '2026-01-01 * "Car insurance"',
        "  amortize_months: 0",
        "  Assets:Prepaid  -600.00 USD",
        "  Expenses:Insurance",
        "",
        '2026-02-01 * "Home insurance"',
        "  amortize_months: 2.5",
        "  Assets:Prepaid  -300.00 USD",
        "  Expenses:Insurance",
      ].join("\n"),
    },
    "f1.bean",
    { today: "2026-12-04" },
  );
  const refusedPlugin = (errors: readonly BeancountError[]) =>
    errors
      .filter(
        (error) =>
          error.code === "TS_FORECAST_TEMPLATE_FAILED" ||
          error.code === "TS_AMORTIZE_TRANSACTION_FAILED",
      )
      .map((error) => `${error.file}:${error.line} ${error.message}`)
      .sort();
  assert(
    !refusedPluginEntries.valid &&
      JSON.stringify(refusedPlugin(refusedPluginEntries.errors)) ===
        JSON.stringify([
          "f1.bean:20 Forecast template was not expanded: Invalid forecast UNTIL date: 2026-06-31",
          "f1.bean:24 amortize_months must be a positive integer.",
          "f1.bean:29 amortize_months must be a positive integer.",
        ]),
    `a refused forecast template and amortize_months are errors at their own lines (got ${JSON.stringify(refusedPlugin(refusedPluginEntries.errors))})`,
  );
  const refusedAcrossFiles = await parseLedgerFiles(
    {
      "main.bean": [
        'option "operating_currency" "USD"',
        'plugin "fava.plugins.amortize_over"',
        'include "a.bean"',
        'include "b.bean"',
        "2026-01-01 open Assets:Prepaid USD",
        "2026-01-01 open Expenses:Insurance USD",
      ].join("\n"),
      "a.bean": [
        "",
        '2026-01-01 * "A"',
        "  amortize_months: 0",
        "  Assets:Prepaid  -600.00 USD",
        "  Expenses:Insurance",
      ].join("\n"),
      "b.bean": [
        '2026-01-01 * "B"',
        "  amortize_months: 0",
        "  Assets:Prepaid  -60.00 USD",
        "  Expenses:Insurance",
      ].join("\n"),
    },
    "main.bean",
    { today: "2026-12-04" },
  );
  assert(
    JSON.stringify(refusedPlugin(refusedAcrossFiles.errors)) ===
      JSON.stringify([
        "a.bean:2 amortize_months must be a positive integer.",
        "b.bean:1 amortize_months must be a positive integer.",
      ]),
    `two refused amortize_months in two files read at their own lines (got ${JSON.stringify(refusedPlugin(refusedAcrossFiles.errors))})`,
  );
  // The write preview every surface shows (MCP `dry_run`, REST, GraphQL)
  // diffs this list, so its new row names the transaction's line too.
  const amortizeBase = [
    'option "operating_currency" "USD"',
    "",
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food:Groceries USD",
  ].join("\n");
  const amortizeEdited = [
    'option "operating_currency" "USD"',
    'plugin "fava.plugins.amortize_over"',
    "",
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food:Groceries USD",
    "",
    '2026-08-29 * "QA" "amortize zero"',
    "  amortize_months: 0",
    "  Assets:Cash  -6.00 USD",
    "  Expenses:Food:Groceries",
  ].join("\n");
  const amortizeRepo = committingRepo({ "main.bean": amortizeBase });
  const amortizeService = new LedgerDataService(
    amortizeRepo.factory as never,
    {} as never,
  );
  const amortizeParams = {
    ledgerId: "synthetic/amortize-refused",
    userId: undefined,
  };
  const amortizePreview = await projectNewLedgerErrors(
    await amortizeService.checkProjectedErrors({
      ...amortizeParams,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(amortizeEdited).toString("base64"),
        },
      ],
    }),
    () => amortizeService.getErrors(amortizeParams),
  );
  assert(
    amortizePreview.errorsBefore === 0 &&
      amortizePreview.newErrors.length === 1 &&
      amortizePreview.newErrors[0]?.message ===
        "amortize_months must be a positive integer." &&
      amortizePreview.newErrors[0]?.code === "TS_AMORTIZE_TRANSACTION_FAILED" &&
      amortizePreview.newErrors[0]?.source?.filename === "main.bean" &&
      amortizePreview.newErrors[0]?.source?.lineno === 7,
    `a write adding a refused amortize_months previews it at main.bean:7 (got ${JSON.stringify(amortizePreview.newErrors)})`,
  );

  // amortize_months and forecast markers read the values `bea` reads
  // (w31-routine/320): an Amount (`3 USD`) and non-ASCII digits are refused, and
  // Python's whitespace (U+0085 here) counts, as it does under stock Beancount.
  const amortizeValues = await parseLedgerFiles(
    {
      "main.bean": [
        'option "operating_currency" "USD"',
        'plugin "fava.plugins.forecast"',
        'plugin "fava.plugins.amortize_over"',
        "2026-01-01 open Assets:Prepaid USD",
        "2026-01-01 open Expenses:Insurance USD",
        '2026-02-15 * "Amount"',
        "  amortize_months: 3 USD",
        "  Assets:Prepaid  -600.00 USD",
        "  Expenses:Insurance",
        '2026-02-15 * "Arabic"',
        '  amortize_months: "\u0663"',
        "  Assets:Prepaid  -600.00 USD",
        "  Expenses:Insurance",
        '2026-02-15 * "Spaced"',
        '  amortize_months: "\x853"',
        "  Assets:Prepaid  -600.00 USD",
        "  Expenses:Insurance",
        '2026-02-15 # "Ten [MONTHLY REPEAT 1\u0660 TIMES]"',
        "  Expenses:Insurance  10.00 USD",
        "  Assets:Prepaid",
        '2026-02-15 # "Two [MONTHLY\x85REPEAT 2 TIMES]"',
        "  Expenses:Insurance  10.00 USD",
        "  Assets:Prepaid",
      ].join("\n"),
    },
    "main.bean",
    { today: "2026-12-04" },
  );
  const valueNarrations = amortizeValues.directives
    .flatMap((directive) =>
      directive.type === "transaction" ? [directive.narration ?? ""] : [],
    )
    .sort();
  assert(
    JSON.stringify(refusedPlugin(amortizeValues.errors)) ===
      JSON.stringify([
        "main.bean:10 amortize_months must be a positive integer.",
        "main.bean:6 amortize_months must be a positive integer.",
      ]) &&
      JSON.stringify(valueNarrations) ===
        JSON.stringify([
          "Amount",
          "Arabic",
          "Spaced (1/3)",
          "Spaced (2/3)",
          "Spaced (3/3)",
          "Ten [MONTHLY REPEAT 1\u0660 TIMES]",
          "Two",
          "Two",
        ]),
    `amortize_months and forecast markers read what bea reads (got ${JSON.stringify(refusedPlugin(amortizeValues.errors))}, ${JSON.stringify(valueNarrations)})`,
  );
  const amountPreview = await projectNewLedgerErrors(
    await amortizeService.checkProjectedErrors({
      ...amortizeParams,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(
            amortizeEdited.replace("amortize_months: 0", "amortize_months: 3 USD"),
          ).toString("base64"),
        },
      ],
    }),
    () => amortizeService.getErrors(amortizeParams),
  );
  assert(
    amountPreview.errorsBefore === 0 &&
      amountPreview.errorsAfter === 1 &&
      amountPreview.newErrors.length === 1 &&
      amountPreview.newErrors[0]?.message ===
        "amortize_months must be a positive integer." &&
      amountPreview.newErrors[0]?.source?.lineno === 7,
    `a write adding amortize_months: 3 USD previews it refused at main.bean:7, as bea check does (got ${JSON.stringify(amountPreview)})`,
  );
}

async function verifyLinkedDocuments(): Promise<void> {
  // link_documents path parity: path-valued metadata must resolve relative to
  // the referencing entry's source file, not broaden to every same-basename,
  // same-account Document in the ledger.
  const linkedDocumentsSnapshot = await parseLedgerFiles(
    {
      "main.beancount": [
        'plugin "fava.plugins.link_documents"',
        'include "a/documents.beancount"',
        'include "b/documents.beancount"',
        'include "a/transactions.beancount"',
        "2020-01-01 open Assets:Bank USD",
      ].join("\n"),
      "a/documents.beancount":
        '2020-01-05 document Assets:Bank "receipts/receipt.pdf"',
      "b/documents.beancount":
        '2020-01-05 document Assets:Bank "receipts/receipt.pdf"',
      "a/transactions.beancount": [
        '2020-01-10 * "payment"',
        '  document: "receipts/receipt.pdf"',
        "  Assets:Bank  0 USD",
      ].join("\n"),
    },
    "main.beancount",
    {
      repoPaths: ["a/receipts/receipt.pdf", "b/receipts/receipt.pdf"],
    },
  );
  const linkedDocuments = linkedDocumentsSnapshot.directives.filter(
    (directive) =>
      directive.type === "document" &&
      (directive.links ?? []).includes("dok-2020-01-10"),
  );
  assert(
    linkedDocuments.length === 1,
    `link_documents resolves one source-relative document (got ${linkedDocuments.length})`,
  );
}

// A `document:` that matches nothing is fava's DocumentError at the entry:
// stock bean-check exits 1 with `main.bean:7: Document not found: …`. It
// was an unlocated warning, so every check surface read the ledger as clean
// (w31-routine/134).
const placed = (errors: readonly BeancountError[]) =>
  JSON.stringify(
    errors.map((error) => `${error.file}:${error.line} ${error.severity}`),
  );

const missingDocumentSource = [
  'option "operating_currency" "USD"',
  'plugin "fava.plugins.link_documents"',
  "",
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "",
  '2026-08-30 * "qa" "with a missing document"',
  '  document: "qa-missing.pdf"',
  "  Assets:Cash   -1.00 USD",
  "  Expenses:Food  1.00 USD",
].join("\n");

async function verifyMissingLinkedDocuments(): Promise<void> {
  const missingDocument = await parseLedgerFiles(
    { "main.bean": missingDocumentSource },
    "main.bean",
  );
  const missingDocumentErrors = missingDocument.errors.filter((error) =>
    error.message.startsWith("Document not found"),
  );
  assert(
    !missingDocument.valid &&
      missingDocumentErrors.length === 1 &&
      missingDocumentErrors[0].message ===
        "Document not found: 'qa-missing.pdf'" &&
      missingDocumentErrors[0].severity === "error" &&
      missingDocumentErrors[0].file === "main.bean" &&
      missingDocumentErrors[0].line === 7,
    `a missing linked document is an error at its entry (got ${placed(missingDocumentErrors)})`,
  );

  // A found document stays clean and linked, by basename and by path.
  const foundDocument = await parseLedgerFiles(
    {
      "main.bean": [
        'option "operating_currency" "USD"',
        'option "documents" "documents"',
        'plugin "fava.plugins.link_documents"',
        "",
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        "",
        '2026-09-01 * "qa" "by basename"',
        '  document: "2026-08-31.found.pdf"',
        "  Assets:Cash   -1.00 USD",
        "  Expenses:Food  1.00 USD",
        "",
        '2026-09-02 * "qa" "by path"',
        '  document: "documents/Assets/Cash/2026-08-31.found.pdf"',
        "  Assets:Cash   -1.00 USD",
        "  Expenses:Food  1.00 USD",
      ].join("\n"),
    },
    "main.bean",
    {
      repoPaths: ["main.bean", "documents/Assets/Cash/2026-08-31.found.pdf"],
    },
  );
  const foundLinks = foundDocument.directives.find(
    (directive) => directive.type === "document",
  )?.links;
  assert(
    foundDocument.valid &&
      foundDocument.errors.length === 0 &&
      JSON.stringify(foundLinks) ===
        JSON.stringify(["dok-2026-09-01", "dok-2026-09-02"]),
    `a found linked document stays clean and linked (got ${placed(foundDocument.errors)}; links ${JSON.stringify(foundLinks)})`,
  );

  // A reference is filed under Fava's `get_entry_accounts` (a pad's source
  // account, a custom's account values), and Fava 1.31 also reads each
  // posting's `document*` under that posting's account. Stock bean-check with
  // Fava 1.31 accepts the pad and the custom, and refuses the two posting
  // references with no document under their posting's account (w31-routine/226).
  const linkHeader = [
    'option "operating_currency" "USD"',
    'option "documents" "documents"',
    'plugin "fava.plugins.link_documents"',
    "",
  ];
  const linked = async (lines: string[], document: string) => {
    const snapshot = await parseLedgerFiles(
      { "main.bean": [...linkHeader, ...lines].join("\n") },
      "main.bean",
      { repoPaths: ["main.bean", document] },
    );
    return {
      errors: placed(snapshot.errors),
      valid: snapshot.valid,
      links: JSON.stringify(
        snapshot.directives
          .filter((directive) => directive.type !== "open")
          .map((directive) => [
            directive.type,
            "links" in directive ? (directive.links ?? []) : [],
          ]),
      ),
    };
  };
  const padReference = await linked(
    [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Equity:Opening-Balances",
      "2026-01-03 pad Assets:Cash Equity:Opening-Balances",
      '  document: "2026-01-02.open.pdf"',
      "2026-01-04 balance Assets:Cash 100.00 USD",
    ],
    "documents/Equity/Opening-Balances/2026-01-02.open.pdf",
  );
  assert(
    padReference.valid &&
      padReference.links ===
        JSON.stringify([
          ["document", ["dok-2026-01-03"]],
          ["pad", []],
          ["transaction", []],
          ["balance", []],
        ]),
    `a pad's reference links a document under its source account (got ${padReference.errors}; ${padReference.links})`,
  );
  const customReference = await linked(
    [
      "2026-01-01 open Assets:Cash USD",
      '2026-09-06 custom "qa-receipt" Assets:Cash "x"',
      '  document: "2026-09-05.cash.pdf"',
    ],
    "documents/Assets/Cash/2026-09-05.cash.pdf",
  );
  assert(
    customReference.valid &&
      customReference.links ===
        JSON.stringify([
          ["document", ["dok-2026-09-06"]],
          ["custom", []],
        ]),
    `a custom's reference links a document under its account value (got ${customReference.errors}; ${customReference.links})`,
  );
  const postingReference = await linked(
    [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      '2026-08-30 * "qa" "posting doc missing"',
      "  Assets:Cash   -1.00 USD",
      "  Expenses:Food  1.00 USD",
      '    document: "qa-missing.pdf"',
      '2026-08-31 * "qa" "posting doc found"',
      "  Assets:Cash   -2.00 USD",
      "  Expenses:Food  2.00 USD",
      '    document: "2026-08-31.found.pdf"',
      '2026-09-01 * "qa" "posting doc on the other account"',
      "  Assets:Cash   -3.00 USD",
      '    document: "2026-08-31.found.pdf"',
      "  Expenses:Food  3.00 USD",
    ],
    "documents/Expenses/Food/2026-08-31.found.pdf",
  );
  assert(
    !postingReference.valid &&
      postingReference.errors ===
        JSON.stringify(["main.bean:7 error", "main.bean:15 error"]) &&
      postingReference.links ===
        JSON.stringify([
          ["transaction", []],
          ["transaction", ["dok-2026-08-31"]],
          ["document", ["dok-2026-08-31"]],
          ["transaction", []],
        ]),
    `a posting's reference matches only under its posting's account (got ${postingReference.errors}; ${postingReference.links})`,
  );

  // Python keeps a `document*` value only when it is a `str`: a bare number,
  // date or sum is a Decimal or a date and names no document. The wire gives
  // them as text, so they read from the source. Fava 1.31, `bea check` and
  // stock bean-check read lines 8 to 17 clean, and refuse the quoted string,
  // account, currency and tag on line 18 (w31-routine/345).
  const typedReferences = await parseLedgerFiles(
    {
      "main.bean": [
        'option "operating_currency" "USD"',
        'plugin "fava.plugins.link_documents"',
        "",
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        "",
        '2026-01-02 document Assets:Cash "docs/1001"',
        '2026-01-05 * "qa" "bare number, date and sum"',
        "  document_number: 1001",
        "  document_date: 2026-01-04",
        "  document_n: 2 + 3",
        "  Expenses:Food  5.00 USD",
        "    document_number: 77",
        "  Assets:Cash",
        "    document_date: 2026-01-03",
        '2026-01-06 note Assets:Cash "bare id"',
        "  document_id: 5531",
        '2026-01-07 * "qa" "quoted, account, currency, tag"',
        '  document_number: "1002"',
        "  document_account: Assets:Cash",
        "  document_cur: USD",
        "  document_tag: #x",
        "  Expenses:Food  5.00 USD",
        "  Assets:Cash",
        '2026-01-08 * "qa" "a quoted number names the document"',
        '  document: "1001"',
        "  Expenses:Food  5.00 USD",
        "  Assets:Cash",
        '2026-01-09 * "qa" "so does a tag of digits"',
        "  document: #1001",
        "  Expenses:Food  5.00 USD",
        "  Assets:Cash",
      ].join("\n"),
    },
    "main.bean",
    { repoPaths: ["main.bean", "docs/1001"] },
  );
  const typedErrors = typedReferences.errors
    .map((error) => `${error.file}:${error.line} ${error.message}`)
    .sort();
  const typedLinks = typedReferences.directives
    .filter((directive) => directive.type !== "open")
    .map((directive) => [
      directive.type,
      "links" in directive ? (directive.links ?? []) : [],
    ]);
  deepStrictEqual(
    { errors: typedErrors, links: typedLinks },
    {
      errors: [
        "main.bean:18 Document not found: '1002'",
        "main.bean:18 Document not found: 'Assets:Cash'",
        "main.bean:18 Document not found: 'USD'",
        "main.bean:18 Document not found: 'x'",
      ],
      links: [
        ["document", ["dok-2026-01-08", "dok-2026-01-09"]],
        ["transaction", []],
        ["note", []],
        ["transaction", []],
        ["transaction", ["dok-2026-01-08"]],
        ["transaction", ["dok-2026-01-09"]],
      ],
    },
    "a bare number, date or sum names no document; a quoted string, account, currency or tag does (w31-routine/345)",
  );
}

async function verifyInvalidBqlErrors(): Promise<void> {
  // Invalid BQL does NOT throw — rustledger reports it in QueryResult.errors
  // (the shell service maps these to BadUserInputError instead of returning an
  // empty successful table).
  const badQuery = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "THIS IS NOT BQL AT ALL",
  );
  assert(
    badQuery.errors.some((e) => e.severity === "error"),
    "invalid BQL surfaces a severity-error entry in QueryResult.errors",
  );
  assert(badQuery.rows.length === 0, "invalid BQL returns no rows");

  const bigIntQuery = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT 9007199254740993 AS value LIMIT 1",
  );
  assert(
    bigIntQuery.errors.some((error) => error.severity === "error"),
    "out-of-range integer query surfaces a severity-error entry in QueryResult.errors",
  );
  assert(
    bigIntQuery.errors.some((error) =>
      error.message.includes("can't be represented as a JavaScript number"),
    ),
    "out-of-range integer preserves rustledger's conversion diagnostic",
  );
  assert(bigIntQuery.rows.length === 0, "out-of-range integer returns no rows");

  const decimalControl = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT 9007199254740993.0 AS value LIMIT 1",
  );
  assert(
    decimalControl.errors.length === 0,
    "the same numeric value as a decimal literal succeeds",
  );
  assert(
    String(decimalControl.rows[0]?.[0]).includes("9007199254740993"),
    "decimal literal preserves exact digits",
  );
}

async function verifySnapshotCache(): Promise<void> {
  // Parsed-snapshot cache: same content + same effective today → the SAME
  // frozen snapshot object (no re-parse); a different today → a distinct entry.
  const cacheFixture = {
    "cache.beancount": [
      "2024-01-01 open Assets:Cash USD",
      "2024-01-01 open Income:Salary USD",
      '2024-02-01 * "Pay" "Salary"',
      "  Assets:Cash  100.00 USD",
      "  Income:Salary",
    ].join("\n"),
  };
  const [snapA, snapB] = await Promise.all([
    parseLedgerFiles(cacheFixture, "cache.beancount", { today: "2026-08-01" }),
    parseLedgerFiles(cacheFixture, "cache.beancount", { today: "2026-08-01" }),
  ]);
  assert(
    snapA === snapB,
    "concurrent identical parses coalesce to one shared snapshot",
  );
  const snapC = await parseLedgerFiles(cacheFixture, "cache.beancount", {
    today: "2026-08-01",
  });
  assert(snapC === snapA, "a repeat parse is a cache hit (same object)");
  const snapD = await parseLedgerFiles(cacheFixture, "cache.beancount", {
    today: "2026-08-02",
  });
  assert(
    snapD !== snapA,
    "a different effective today is a distinct cache entry",
  );
  assert(
    Object.isFrozen(snapA) && Object.isFrozen(snapA.directives),
    "cached snapshots are frozen (shared across requests)",
  );
}

async function verifyUnsupportedPlugins(): Promise<void> {
  const unsupportedSnap = await parseLedgerFiles(
    {
      "main.beancount": [
        'plugin "fava.plugins.some_unsupported"',
        "2017-01-01 open Assets:Cash",
      ].join("\n"),
    },
    "main.beancount",
  );
  // Stock cannot import an unknown fava module and bean-check exits 1, as it
  // does for an unknown `beancount.plugins.*` name (w31-routine/134).
  const unsupported = unsupportedSnap.errors.filter(
    (e) => e.code === "TS_PLUGIN_SKIPPED",
  );
  assert(
    !unsupportedSnap.valid &&
      unsupported.length === 1 &&
      unsupported[0].severity === "error" &&
      unsupported[0].file === "main.beancount" &&
      unsupported[0].line === 1 &&
      !unsupportedSnap.errors.some((e) => e.code === "E8005"),
    `an unsupported fava plugin is a TS_PLUGIN_SKIPPED error on its line, not the raw E8005 (got ${placed(unsupportedSnap.errors)})`,
  );
  const misspelledPlugin = await parseLedgerFiles(
    {
      "main.bean": missingDocumentSource.replace(
        "link_documents",
        "link_document",
      ),
    },
    "main.bean",
  );
  const misspelled = misspelledPlugin.errors.filter(
    (e) => e.code === "TS_PLUGIN_SKIPPED",
  );
  assert(
    !misspelledPlugin.valid &&
      misspelled.length === 1 &&
      misspelled[0].severity === "error" &&
      misspelled[0].file === "main.bean" &&
      misspelled[0].line === 2 &&
      (misspelled[0].hint ?? "").includes(
        'Did you mean "fava.plugins.link_documents"?',
      ),
    `a misspelled fava plugin is an error on its line with the nearest name (got ${placed(misspelled)})`,
  );
}

async function verifyDocumentExistence(): Promise<void> {
  // Document existence: the WASM has no filesystem, so its E8001/E7006 checks
  // always fail. `parseLedgerFiles` reconciles them against the real repo file
  // inventory (`repoPaths`).
  const docSource = [
    "2020-01-01 open Assets:Bank:Checking",
    '2020-01-05 document Assets:Bank:Checking "documents/2020-01-statement.pdf" #statement ^jan',
  ].join("\n");
  // File is present in the repo inventory → valid, no E8001.
  const docOk = await parseLedgerFiles(
    { "main.beancount": docSource },
    "main.beancount",
    { repoPaths: ["main.beancount", "documents/2020-01-statement.pdf"] },
  );
  assert(
    docOk.valid,
    "document referencing a file that exists in the repo is valid",
  );
  assert(
    !docOk.errors.some((e) => e.code === "E8001"),
    "no E8001 for a document that exists in the repo inventory",
  );
  const parsedDocument = docOk.directives.find(
    (directive) => directive.type === "document",
  );
  assert(
    parsedDocument?.type === "document" &&
      parsedDocument.tags?.includes("statement") === true &&
      parsedDocument.links?.includes("jan") === true,
    "document tags/links omitted by the WASM are restored from source",
  );
  // File genuinely missing from the repo inventory → real E8001, invalid.
  const docMissing = await parseLedgerFiles(
    { "main.beancount": docSource },
    "main.beancount",
    { repoPaths: ["main.beancount"] },
  );
  assert(
    docMissing.errors.some((e) => e.code === "E8001"),
    "a genuinely-missing document still surfaces a real E8001 error",
  );
  assert(
    !docMissing.valid,
    "a ledger referencing a missing document is invalid",
  );
}

async function verifyDocumentPaths(): Promise<void> {
  // w31-routine/393: bean-check 3.2.3 reads each path with `os.path.exists`. A name
  // holding a line break was dropped unread, and a folder was missing.
  for (const [path, valid] of [
    ["qa-x.pdf", false],
    ["qa-x\ny.pdf", false],
    ["qa-x\r\ny.pdf", false],
    [".", true],
    ["documents", true],
    ["main.beancount", true],
    ["./main.beancount", true],
  ] as const) {
    const edge = await parseLedgerFiles(
      {
        "main.beancount": `2026-01-01 open Assets:Cash\n2026-08-30 document Assets:Cash "${path}"\n`,
      },
      "main.beancount",
      { repoPaths: ["main.beancount", "documents/2020-01-statement.pdf"] },
    );
    const shown = edge.errors.map((e) => `${e.line} ${e.code} ${e.message}`);
    assert(
      edge.valid === valid &&
        JSON.stringify(shown) ===
          JSON.stringify(
            valid ? [] : [`2 E8001 Document file not found: ${path}`],
          ),
      `document ${JSON.stringify(path)} reads ${valid ? "clean" : "missing"}, as stock (got ${JSON.stringify(shown)})`,
    );
  }
}

async function verifyDocumentRoots(): Promise<void> {
  // `option "documents"` root (E7006): @rustledger/wasm ≥0.24 no longer emits
  // the check, and could not tell without a filesystem. Discovery reports a
  // root with nothing under it in the repo inventory, once, on its option line
  // (w31-routine/021). When a root *is* present in the inventory the ledger stays valid.
  const optDocsSource = [
    'option "documents" "docs"',
    "2020-01-01 open Assets:Cash",
  ].join("\n");
  const rootExists = await parseLedgerFiles(
    { "main.beancount": optDocsSource },
    "main.beancount",
    { repoPaths: ["main.beancount", "docs/Assets/2020-01-01 note.pdf"] },
  );
  assert(
    rootExists.valid,
    'option "documents" with an existing root directory is valid',
  );
  const rootMissing = await parseLedgerFiles(
    { "main.beancount": optDocsSource },
    "main.beancount",
    { repoPaths: ["main.beancount"] },
  );
  const rootMissingShown = rootMissing.errors.map(
    (e) => `${e.file}:${e.line} ${e.severity} ${e.code} ${e.message}`,
  );
  assert(
    !rootMissing.valid &&
      JSON.stringify(rootMissingShown) ===
        JSON.stringify([
          "main.beancount:1 error E7006 Document root 'docs' does not exist",
        ]),
    `option "documents" with a missing root is refused once, located (got ${JSON.stringify(rootMissingShown)})`,
  );
}

async function verifyUndecodableSources(): Promise<void> {
  // w23-routine/011: an undecodable source the entry point does not reach changes
  // nothing; one it includes is reported by path, and the rest still parses.
  const strayExport = await parseLedgerFiles(
    {
      "main.bean": "2024-01-01 open Assets:Cash USD\n",
      "export.bean": UNDECODABLE_SOURCE,
    },
    "main.bean",
  );
  assert(
    strayExport.valid && strayExport.directiveCount === 1,
    "an undecodable file nothing includes leaves the ledger valid (w23-routine/011)",
  );
  const includedExport = await parseLedgerFiles(
    {
      "main.bean":
        'include "export.bean"\n2024-01-01 open Assets:Cash USD\n',
      "export.bean": UNDECODABLE_SOURCE,
    },
    "main.bean",
  );
  assert(
    !includedExport.valid &&
      includedExport.directiveCount === 1 &&
      includedExport.errors.length === 1 &&
      includedExport.errors[0]?.code === "INVALID_UTF8" &&
      includedExport.errors[0]?.file === "export.bean",
    "an included undecodable file is the one error, naming it (w23-routine/011)",
  );
}

async function verifyInventoryConversions(): Promise<void> {
  // w23-routine/012, w31-routine/358, w31-routine/360: 0.24 added an
  // inventory's currencies up under one in cost(), and converted its euros
  // into its lot's currency in value(). Since 0.25 both answer an inventory
  // per currency, as stock does, and the query path's refusals are gone
  // (w6/m14).
  const inventory = (...amounts: [string, string][]) => ({
    positions: amounts.map(([number, currency]) => ({
      units: { number, currency },
    })),
  });
  const costFiles: FileMap = {
    "main.bean": [
      "2024-01-01 open Assets:Hours",
      "2024-01-01 open Assets:Broker",
      "2024-01-01 open Assets:Cash",
      "2024-01-01 open Equity:Opening",
      '2024-01-02 * "hours"',
      "  Assets:Hours  -13 VACHR",
      "  Equity:Opening",
      '2024-01-03 * "buy"',
      "  Assets:Broker  17 GLD {268.22 USD}",
      "  Assets:Cash",
      "",
    ].join("\n"),
  };
  const rawCost = await withLedger(costFiles, "main.bean", (ledger) =>
    ledger.query(
      "SELECT cost(sum(position)) WHERE account ~ '^Assets:(Hours|Broker)'",
    ),
  );
  assert(
    JSON.stringify(rawCost.rows) ===
      JSON.stringify([
        [inventory(["4559.74", "USD"], ["-13", "VACHR"])],
      ]),
    "raw engine costs a multi-currency cost(sum(position)) per currency, as stock (w6/m14)",
  );
  const mixedFiles: FileMap = {
    "main.bean": [
      "2026-08-30 open Assets:Qa:Broker",
      "2026-08-30 open Assets:Qa:Wise",
      "2026-08-30 open Equity:Qa",
      '2026-08-30 * "Wise" "funding"',
      "  Assets:Qa:Wise  400.00 EUR",
      "  Assets:Qa:Wise  670.00 USD",
      "  Equity:Qa",
      '2026-08-31 * "Broker" "buy"',
      "  Assets:Qa:Broker  2 QAVTI {150.00 USD}",
      "  Equity:Qa  -300.00 USD",
      "",
    ].join("\n"),
  };
  const balanceCost = await queryLedgerFilesResult(
    mixedFiles,
    "main.bean",
    "SELECT cost(balance) WHERE account ~ 'Qa:'",
  );
  assert(
    balanceCost.errors.length === 0 &&
      JSON.stringify(balanceCost.rows) ===
        JSON.stringify([
          [inventory(["400.00", "EUR"])],
          [inventory(["400.00", "EUR"], ["670.00", "USD"])],
          [inventory(["400.00", "EUR"], ["970.00", "USD"])],
        ]),
    `cost(balance) answers a balance per currency, as stock (w6/m14; got ${JSON.stringify(balanceCost)})`,
  );
  for (const [query, expected] of [
    [
      "SELECT cost(last(balance)) WHERE account ~ 'Qa:'",
      inventory(["400.00", "EUR"], ["970.00", "USD"]),
    ],
    [
      "SELECT cost(sum(units(position))) WHERE account ~ 'Qa:'",
      inventory(["400.00", "EUR"], ["2", "QAVTI"], ["670.00", "USD"]),
    ],
    [
      "SELECT cost(t) FROM (SELECT sum(position) AS t WHERE account ~ 'Qa:')",
      inventory(["400.00", "EUR"], ["970.00", "USD"]),
    ],
  ] as const) {
    const answered = await queryLedgerFilesResult(mixedFiles, "main.bean", query);
    assert(
      answered.errors.length === 0 &&
        JSON.stringify(answered.rows) === JSON.stringify([[expected]]),
      `${query} answers stock's amounts (w6/m14; got ${JSON.stringify(answered)})`,
    );
  }
  const valueFiles: FileMap = {
    "main.bean": [
      mixedFiles["main.bean"],
      "2026-08-30 price EUR 1.10 USD",
      "2026-09-01 price QAVTI 200.00 USD",
      "",
    ].join("\n"),
  };
  const rawValue = await withLedger(valueFiles, "main.bean", (ledger) =>
    ledger.query("SELECT value(sum(position)) WHERE account ~ 'Qa:'"),
  );
  assert(
    JSON.stringify(rawValue.rows) ===
      JSON.stringify([[inventory(["400.00", "EUR"], ["1070.00", "USD"])]]),
    "raw engine values an inventory position by position, keeping its euros, as stock (w6/m14)",
  );
  const groupValue = await queryLedgerFilesResult(
    valueFiles,
    "main.bean",
    "SELECT account, value(sum(position)) AS v WHERE account ~ 'Qa:' GROUP BY account ORDER BY account",
  );
  assert(
    groupValue.errors.length === 0 &&
      JSON.stringify(groupValue.rows) ===
        JSON.stringify([
          ["Assets:Qa:Broker", inventory(["400.00", "USD"])],
          ["Assets:Qa:Wise", inventory(["400.00", "EUR"], ["670.00", "USD"])],
        ]),
    `value(sum(position)) answers each account as stock (w6/m14; got ${JSON.stringify(groupValue)})`,
  );

  // w31-routine/541: wrapping an inventory in coalesce(...) bypassed the 0.24
  // guards that refused a collapsed cost() or a converted value(). Since 0.25
  // the engine costs and values an inventory per currency, so the wrapped
  // forms answer stock's amounts (w6/m14).
  const coalesceShell = new LedgerShellService(
    singleFileRepoFactory(valueFiles["main.bean"] as string) as never,
    {} as never,
  );
  const coalesceParams = {
    ledgerId: "synthetic/inventory-coalesce",
    userId: undefined,
  };
  for (const [query, expected] of [
    [
      "SELECT cost(coalesce(sum(position), sum(position))) WHERE account ~ 'Qa:'",
      { EUR: "400.00", USD: "970.00" },
    ],
    [
      "SELECT cost(b) FROM (SELECT coalesce(sum(position), sum(position)) AS b WHERE account ~ 'Qa:')",
      { EUR: "400.00", USD: "970.00" },
    ],
    [
      "SELECT value(coalesce(sum(position), sum(position))) WHERE account ~ 'Qa:'",
      { EUR: "400.00", USD: "1070.00" },
    ],
    [
      "SELECT value(b) FROM (SELECT coalesce(sum(position), sum(position)) AS b WHERE account ~ 'Qa:')",
      { EUR: "400.00", USD: "1070.00" },
    ],
    [
      "SELECT value(coalesce(units(sum(position)), sum(position))) WHERE account ~ 'Qa:'",
      { EUR: "400.00", QAVTI: "2", USD: "670.00" },
    ],
  ] as const) {
    const answered = await coalesceShell.queryShell({ ...coalesceParams, query });
    deepStrictEqual(
      answered.table?.rows,
      [[expected]],
      `${query} answers stock's amounts through LedgerShellService (w31-routine/541, w6/m14)`,
    );
  }
  const coalescePosCost = await coalesceShell.queryShell({
    ...coalesceParams,
    query:
      "SELECT cost(coalesce(position, position)) WHERE account ~ 'Broker'",
  });
  deepStrictEqual(
    coalescePosCost.table?.rows,
    [[{ USD: "300.00" }]],
    "cost(coalesce(position, position)) still answers through LedgerShellService (w31-routine/541)",
  );
  const coalescePosValue = await coalesceShell.queryShell({
    ...coalesceParams,
    query:
      "SELECT value(coalesce(position, position)) WHERE account ~ 'Broker'",
  });
  deepStrictEqual(
    coalescePosValue.table?.rows,
    [[{ USD: "400.00" }]],
    "value(coalesce(position, position)) still answers through LedgerShellService (w31-routine/541)",
  );
  const coalesceLotFreeValue = await coalesceShell.queryShell({
    ...coalesceParams,
    query:
      "SELECT value(coalesce(units(sum(position)), units(balance))) WHERE account ~ 'Qa:'",
  });
  deepStrictEqual(
    coalesceLotFreeValue.table?.rows,
    [[{ EUR: "400.00", QAVTI: "2", USD: "670.00" }]],
    "value(coalesce(units(sum(position)), units(balance))) still answers through LedgerShellService (w31-routine/541)",
  );
  console.log(
    "✓ cost(coalesce(…)) and value(coalesce(…)) over inventories, positions and lot-free forms answer as stock (w31-routine/541)",
  );
}

async function verifyLotCells(): Promise<void> {
  // w23-routine/015: a position cell names its lot the way Beancount writes it.
  const lotQuery = await queryLedgerFilesResult(
    {
      "main.bean": [
        "2015-01-01 open Assets:Broker",
        "2015-01-01 open Assets:Cash",
        '2015-09-15 * "buy"',
        '  Assets:Broker  5 GLD {197.06 USD, "lot-a"}',
        "  Assets:Cash",
        "",
      ].join("\n"),
    },
    "main.bean",
    "SELECT position WHERE account ~ 'Broker'",
  );
  assert(
    formatCellValue(lotQuery.rows[0]?.[0] as CellValue) ===
      '5 GLD {197.06 USD, 2015-09-15, "lot-a"}',
    "a position cell keeps its lot date and label (w23-routine/015)",
  );
}

/** Lots with a cost, a lot date and a label, a sale, a zero and two currencies. */
const FILTER_CURRENCY_LEDGER = `2026-01-01 open Assets:Bank
2026-01-01 open Assets:Crypto
2026-01-01 open Equity:Opening
2026-01-02 * "Opening"
  want: "USD"
  Assets:Bank  10 USD
  Equity:Opening  -10 USD
2026-01-03 * "Lots"
  want: "ETH"
  Assets:Crypto  1.50 ETH {2000.00 USD, 2025-12-01, "lot-a"}
  Assets:Crypto  2 BTC {90000 EUR, "lot-b"}
  Equity:Opening
2026-01-04 * "Sell"
  Assets:Crypto  -0.50 ETH {2000.00 USD, 2025-12-01, "lot-a"} @ 2500 USD
  Assets:Bank  1250.00 USD
  Equity:Opening  -250.00 USD
2026-01-05 * "Zero"
  Assets:Bank  0.00 USD
`;

/**
 * `filter_currency()` of one posting's position: the whole position, or NULL
 * in another currency, beside the inventory form (w6/035). The answers are
 * stock beanquery 0.2.0's.
 */
async function verifyFilterCurrency(): Promise<void> {
  const shell = new LedgerShellService(
    singleFileRepoFactory(FILTER_CURRENCY_LEDGER) as never,
    {} as never,
  );
  const tableOf = async (query: string) => {
    const { table } = await shell.queryShell({
      ledgerId: "synthetic/filter-currency",
      userId: undefined,
      query,
    });
    assert(table !== undefined, `${query} answers a table`);
    return { dtypes: table.types.map(({ dtype }) => dtype), rows: table.rows };
  };
  const lot = '1.50 ETH {2000.00 USD, 2025-12-01, "lot-a"}';
  const sold = '-0.50 ETH {2000.00 USD, 2025-12-01, "lot-a"}';
  const btc = '2 BTC {90000 EUR, 2026-01-03, "lot-b"}';
  const crypto = "WHERE account = 'Assets:Crypto' ORDER BY date, currency DESC";
  const bank = "WHERE account = 'Assets:Bank' ORDER BY date";
  for (const [query, dtypes, rows] of [
    [
      "SELECT account, filter_currency(position, 'USD') AS matched, filter_currency(position, 'EUR') AS unmatched WHERE date = 2026-01-02",
      ["str", "Position", "Position"],
      [
        ["Assets:Bank", "10 USD", null],
        ["Equity:Opening", "-10 USD", null],
      ],
    ],
    [
      `SELECT filter_currency(position, 'ETH') AS e, filter_currency(position, 'BTC') AS b, filter_currency(position, 'eth') AS c ${crypto}`,
      ["Position", "Position", "Position"],
      [
        [lot, null, null],
        [null, btc, null],
        [sold, null, null],
      ],
    ],
    [
      `SELECT filter_currency(position, 'USD') AS f ${bank}`,
      ["Position"],
      [["10 USD"], ["1250.00 USD"], ["0.00 USD"]],
    ],
    // A currency the row holds, and none on the last two rows.
    [
      `SELECT filter_currency(position, str(entry_meta('want'))) AS f ${crypto}`,
      ["Position"],
      [[lot], [null], [null]],
    ],
    // What is computed from the position keeps its cost, and NULL stays NULL.
    [
      `SELECT units(filter_currency(position, 'ETH')) AS u, cost(filter_currency(position, 'ETH')) AS c ${crypto}`,
      ["Amount", "Amount"],
      [
        [{ ETH: "1.50" }, { USD: "3000.0000" }],
        [null, null],
        [{ ETH: "-0.50" }, { USD: "-1000.0000" }],
      ],
    ],
    [
      "SELECT date, position WHERE filter_currency(position, 'ETH') IS NOT NULL",
      ["date", "Position"],
      [
        ["2026-01-03", lot],
        ["2026-01-04", sold],
      ],
    ],
    // The inventory form, and the inventory a sum of positions makes.
    [
      "SELECT units(filter_currency(sum(position), 'ETH')) AS a, cost(sum(filter_currency(position, 'ETH'))) AS b, filter_currency(sum(position), 'JPY') AS c",
      ["Inventory", "Inventory", "Inventory"],
      [[{ ETH: "1.00" }, { USD: "2000.0000" }, {}]],
    ],
  ] as const) {
    deepStrictEqual(await tableOf(query), { dtypes, rows }, `${query} (w6/035)`);
  }
  await rejects(
    () => tableOf("SELECT filter_currency(units(position), 'USD') AS f"),
    /FILTER_CURRENCY expects \(position or inventory, string\)/,
    "filter_currency() of an amount is refused, as in stock (w6/035)",
  );
}

async function verifyInventoryArguments(): Promise<void> {
  // w23-routine/016: 0.24 refused neg() of an inventory and filter_currency() of
  // a position, and the shell named the spellings it took. Since 0.25 the
  // engine takes both as stock does, and the hints are gone (w6/m14).
  const gapFiles: FileMap = {
    "main.bean": [
      "2024-01-01 open Assets:Cash",
      "2024-01-01 open Income:Salary",
      '2024-01-02 * "pay"',
      "  Assets:Cash  100 USD",
      "  Income:Salary",
      "",
    ].join("\n"),
  };
  const gap = (query: string) =>
    queryLedgerFilesResult(gapFiles, "main.bean", query);
  const usd = (number: string) => ({
    positions: [{ units: { number, currency: "USD" } }],
  });
  for (const [query, expected] of [
    [
      "SELECT account, neg(sum(position)) WHERE account ~ '^Income' GROUP BY account",
      [["Income:Salary", usd("100")]],
    ],
    [
      "SELECT account, sum(filter_currency(position, 'USD')) WHERE account ~ '^Income' GROUP BY account",
      [["Income:Salary", usd("-100")]],
    ],
  ] as const) {
    const answered = await gap(query);
    assert(
      answered.errors.length === 0 &&
        JSON.stringify(answered.rows) === JSON.stringify(expected),
      `${query} answers as stock (w6/m14; got ${JSON.stringify(answered)})`,
    );
  }
  await verifyFilterCurrency();

  // w23-routine/020, w1/192: 0.24 answered BALANCES/JOURNAL … AT value in
  // units, failed a BALANCES FROM window that sells an earlier lot, and
  // ignored FROM … CLEAR, so the query path refused or hinted. Since 0.25
  // the engine answers each as stock (w31-routine/441's renamed roots too), and
  // the refusals are gone (w6/m14).
  const lotFiles: FileMap = {
    "main.bean": [
      "2020-01-01 open Assets:Broker",
      "2020-01-01 open Assets:Cash USD",
      "2020-01-01 open Income:Gains USD",
      '2020-01-02 * "buy lot1"',
      "  Assets:Broker  9 VHT {113.91 USD, 2020-01-02}",
      "  Assets:Cash",
      '2021-03-10 * "sell lot1"',
      "  Assets:Broker  -9 VHT {113.91 USD, 2020-01-02} @ 120.00 USD",
      "  Assets:Cash   1080.00 USD",
      "  Income:Gains",
      '2021-03-11 * "buy lot2"',
      "  Assets:Broker  4 VHT {118.03 USD}",
      "  Assets:Cash",
      "2021-03-12 price VHT 120.00 USD",
      "",
    ].join("\n"),
  };
  const atValue = await queryLedgerFilesResult(
    lotFiles,
    "main.bean",
    "BALANCES AT value WHERE account ~ 'Broker'",
  );
  assert(
    atValue.errors.length === 0 &&
      JSON.stringify(atValue.rows) ===
        JSON.stringify([["Assets:Broker", usd("480.00")]]),
    `BALANCES AT value answers market values, as stock (w6/m14; got ${JSON.stringify(atValue)})`,
  );
  const windowed = await queryLedgerFilesResult(
    lotFiles,
    "main.bean",
    "BALANCES FROM year = 2021",
  );
  assert(
    windowed.errors.length === 0 &&
      JSON.stringify(windowed.rows.map(([account]) => account)) ===
        JSON.stringify(["Assets:Broker", "Assets:Cash", "Income:Gains"]),
    `BALANCES FROM a window that sells an earlier lot answers, as stock (w6/m14; got ${JSON.stringify(windowed)})`,
  );
  const renamedClearFiles: FileMap = {
    "main.bean": [
      'option "operating_currency" "USD"',
      'option "name_income" "Ingresos"',
      'option "name_expenses" "Gastos"',
      'option "account_current_earnings" "Resultado"',
      "2026-01-01 open Assets:Bank USD",
      "2026-01-01 open Ingresos:Salario USD",
      "2026-01-01 open Gastos:Comida USD",
      '2026-01-10 * "salary"',
      "  Assets:Bank  3000.00 USD",
      "  Ingresos:Salario  -3000.00 USD",
      '2026-01-20 * "food"',
      "  Gastos:Comida  40.00 USD",
      "  Assets:Bank  -40.00 USD",
      "",
    ].join("\n"),
  };
  const cleared = await queryLedgerFilesResult(
    renamedClearFiles,
    "main.bean",
    "SELECT account, sum(position) FROM CLOSE ON 2026-02-01 CLEAR GROUP BY account ORDER BY account",
  );
  assert(
    cleared.errors.length === 0 &&
      JSON.stringify(cleared.rows) ===
        JSON.stringify([
          ["Assets:Bank", usd("2960.00")],
          ["Equity:Resultado", usd("-2960.00")],
          ["Gastos:Comida", { positions: [] }],
          ["Ingresos:Salario", { positions: [] }],
        ]),
    `FROM … CLEAR books the ledger's own roots into its earnings account, as stock (w6/m14; got ${JSON.stringify(cleared)})`,
  );
}

async function verifyQualifiedPluginNames(): Promise<void> {
  // Stock imports only the qualified name: bare `noduplicates` is refused
  // (w31-routine/172), so the name that loads clean is Beancount's own.
  const knownPlugin = await parseLedgerFiles(
    {
      "main.bean":
        'plugin "beancount.plugins.noduplicates"\n2026-01-01 open Assets:Cash USD\n',
    },
    "main.bean",
    { repoPaths: ["main.bean"] } as never,
  );
  assert(
    knownPlugin.errors.length === 0,
    'a shipped plugin ("beancount.plugins.noduplicates") still loads without an error',
  );
}

async function verifyStrictNullArguments(): Promise<void> {
  // The strict camp (w23-routine/m14/t004): 0.24 errored on a NULL argument to
  // these builtins; since 0.25 they read it as NULL, as stock (w6/m14).
  const strictNullFiles = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Equity:O",
      '2026-01-02 * "Cafe" "x"',
      "  Assets:Cash 5 USD",
      "  Equity:O",
      '2026-01-03 * "no payee"',
      "  Assets:Cash 1 USD",
      "  Equity:O",
      "",
    ].join("\n"),
  };
  for (const call of [
    "substr(payee, 0, 2)",
    "maxwidth(payee, 5)",
    "subst('a', 'b', payee)",
  ]) {
    const nulls = await queryLedgerFilesResult(
      strictNullFiles,
      "main.bean",
      `SELECT ${call} FROM postings WHERE payee IS NULL`,
    );
    assert(
      nulls.errors.length === 0 &&
        JSON.stringify(nulls.rows) === JSON.stringify([[null], [null]]),
      `${call} reads a NULL payee as NULL, as stock (w6/m14; got ${JSON.stringify(nulls)})`,
    );
  }
}

/**
 * The engine refuses a query for a minus of a NULL or of an amount, a position
 * or an inventory; the refusal names `neg()` (`ENGINE_GAPS`, w31-routine/651).
 * Red once it reads a minus of NULL as NULL, as stock does: drop that entry.
 */
async function verifyRefusedMinus(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Assets:Broker",
      '2026-01-02 * "Buy"',
      "  Assets:Broker  2 QAVT {100.00 USD}",
      "  Assets:Cash  -200.00 USD",
      "",
    ].join("\n"),
  };
  const ask = async (query: string) => {
    const answer = await queryLedgerFilesResult(files, "main.bean", query);
    return answer.errors.length > 0
      ? answer.errors.map(({ message }) => message)
      : (JSON.parse(JSON.stringify(answer.rows)) as unknown);
  };
  const having = (minus: string) =>
    `SELECT account GROUP BY account HAVING ${minus} < 0 ORDER BY account`;
  for (const [minus, neg, refused, rows] of [
    [
      "SELECT -cost_number ORDER BY account",
      "SELECT neg(cost_number) ORDER BY account",
      "negation requires numeric value",
      [["-100.00"], [null]],
    ],
    [
      "SELECT -units(position) ORDER BY account",
      "SELECT neg(units(position)) ORDER BY account",
      "negation requires numeric value",
      [
        [{ number: "-2", currency: "QAVT" }],
        [{ number: "200.00", currency: "USD" }],
      ],
    ],
    [
      having("-max(cost_number)"),
      having("neg(max(cost_number))"),
      "Cannot negate non-numeric value",
      [["Assets:Broker"]],
    ],
  ] as const) {
    deepStrictEqual(
      await ask(minus),
      [`Query execution error: type error: ${refused}`],
      `the engine no longer refuses "${minus}" in the words ENGINE_GAPS matches, so that entry may be removable`,
    );
    deepStrictEqual(await ask(neg), rows, `"${neg}" answers`);
  }
}

/**
 * The engine's `sum()` refuses an inventory; the refusal names a row per
 * currency and `only()` (`ENGINE_GAPS`, w31-routine/668). Red once it adds
 * inventories up, as stock does: drop that entry. No EUR price here, so
 * `convert(…, 'USD')` in the subquery is refused too, and is not suggested.
 */
async function verifyRefusedInventorySum(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Expenses:Food",
      "2026-01-01 open Expenses:Tax",
      '2026-01-02 * "Hotel" "Paris"',
      "  Expenses:Food  100.00 EUR",
      "  Expenses:Tax  5.00 USD",
      "  Assets:Cash",
      '2026-02-02 * "Hotel" "Boston"',
      "  Expenses:Food  50.00 USD",
      "  Expenses:Tax  4.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n"),
  };
  const ask = async (query: string) => {
    const answer = await queryLedgerFilesResult(files, "main.bean", query);
    return answer.errors.length > 0
      ? answer.errors.map(({ message }) => message)
      : (JSON.parse(JSON.stringify(answer.rows)) as unknown);
  };
  const charges = (total: string, currency = "") =>
    `SELECT payee${currency}, count(id) AS n, sum(total) AS total
     FROM (SELECT payee, id, ${total} AS total
           WHERE account ~ '^Expenses:' GROUP BY payee, id${currency})
     GROUP BY payee${currency} ORDER BY payee${currency}`;
  for (const query of [
    charges("sum(weight)"),
    charges("convert(sum(position), 'USD')"),
    "SELECT sum(balance)",
  ]) {
    deepStrictEqual(
      await ask(query),
      [
        "Query execution error: type error: SUM requires numeric or position value",
      ],
      `the engine no longer refuses "${query}" in the words ENGINE_GAPS matches, so that entry may be removable`,
    );
  }
  deepStrictEqual(
    await ask(
      charges(
        "currency(weight) AS currency, sum(number(weight))",
        ", currency",
      ),
    ),
    [
      ["Hotel", "EUR", 1, "100.00"],
      ["Hotel", "USD", 2, "59.00"],
    ],
    "a row per currency sums over a subquery, as stock",
  );
  deepStrictEqual(
    await ask(charges("only('USD', sum(weight))")),
    [["Hotel", 2, { positions: [{ units: { number: "59.00", currency: "USD" } }] }]],
    "only() in the subquery sums one currency, as stock",
  );
}

/**
 * The engine converts neither side of a comparison: values of two types are
 * unequal without an error, and `<` or `>=` between them is refused. The tool
 * descriptions, both guides and the refusal (`ENGINE_GAPS`) name the typed
 * forms (w31-routine/671). Red once it converts them or refuses `=` too: change
 * those texts.
 */
async function verifyComparedTypes(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Expenses:Food",
      '2026-01-05 * "Cafe" "2026-01-05" #trip',
      '  code: "1234"',
      "  Expenses:Food  60.00 USD",
      "  Assets:Cash",
      '2026-02-05 * "Buy"',
      "  Assets:Broker  2 QAVT {100.00 USD}",
      "  Assets:Cash",
      "",
    ].join("\n"),
  };
  const refused =
    "Query execution error: type error: cannot compare values" as const;
  const count = async (condition: string) => {
    const answer = await queryLedgerFilesResult(
      files,
      "main.bean",
      `SELECT count(*) WHERE ${condition}`,
    );
    return answer.errors[0]?.message ?? Number(answer.rows[0]?.[0]);
  };
  // As written, what it answers, and the form to write instead with its count.
  for (const [written, answers, instead, rows] of [
    ["date = '2026-01-05'", 0, "date = 2026-01-05", 2],
    ["date != '2026-01-05'", 4, "date != 2026-01-05", 2],
    [
      "date IN ('2026-01-05', '2026-01-06')",
      0,
      "date IN (2026-01-05, 2026-01-06)",
      2,
    ],
    [
      "date NOT IN ('2026-01-05', '2026-01-06')",
      4,
      "date NOT IN (2026-01-05, 2026-01-06)",
      2,
    ],
    ["year = '2026'", 0, "year = 2026", 4],
    ["number = '60.00'", 0, "number = 60.00", 1],
    ["position = 60.00", 0, "number(units(position)) = 60.00", 1],
    ["tags = 'trip'", 0, "'trip' IN tags", 2],
    ["tags != 'trip'", 4, "NOT ('trip' IN tags)", 2],
    ["date >= '2026-02-01'", refused, "date >= 2026-02-01", 2],
    ["year >= '2026'", refused, "year >= 2026", 4],
    ["payee > 5", refused, "payee > '5'", 2],
    ["position > 50", refused, "number(units(position)) > 50", 1],
    [
      "cost_number + 0 BETWEEN 1 AND 200",
      refused,
      "cost_number + 0 >= 1 AND cost_number + 0 <= 200",
      1,
    ],
    // Text compared with text that looks like a date or a number is right.
    ["narration = '2026-01-05'", 2, "narration >= '2026-01-05'", 4],
    ["entry_meta('code') = '1234'", 2, "entry_meta('code') >= '1234'", 2],
  ] as const) {
    deepStrictEqual(
      [await count(written), await count(instead)],
      [answers, rows],
      `"${written}" answers as the guides say, and "${instead}" as stock`,
    );
  }
}

async function verifyEntryTolerances(): Promise<void> {
  // w21/648: the entries precheck balances a transaction as the engine does,
  // on the cases where Beancount and rustledger agree.
  const toleranceCases: Array<[string, string[]]> = [
    ['option "inferred_tolerance_default" "USD:0.01"', ["-10.00", "3.33", "3.33", "3.33"]],
    ["", ["-10.00", "3.33", "3.33", "3.33"]],
    ["", ["10", "-9.6"]],
    ["", ["10", "-10.004"]],
    ["", ["100.0000", "-99.9960"]],
    ["", ["10.000", "-10.0004"]],
    ["", ["10.00", "-9.995"]],
    ["", ["10.00", "-9.9949"]],
    ['option "inferred_tolerance_default" "EUR:0.5"', ["10", "-9.6"]],
    ['option "inferred_tolerance_default" "*:1"', ["10", "-9"]],
    ['option "inferred_tolerance_default" "0.01"', ["-10.00", "3.33", "3.33", "3.33"]],
    // The precheck honors tolerance_multiplier exactly when the engine does:
    // 2.0 takes a -0.01 residual (tol 0.01) and a 0.01 one, 0.1 refuses 0.004
    // dust, and a rejected value checks at the default.
    ['option "tolerance_multiplier" "2.0"', ["-10.00", "3.33", "3.33", "3.33"]],
    ['option "tolerance_multiplier" "2.0"', ["10.00", "-9.99"]],
    ['option "tolerance_multiplier" "0.1"', ["10.00", "-9.996"]],
    ['option "tolerance_multiplier" "abc"', ["10.00", "-9.996"]],
    [
      'option "inferred_tolerance_multiplier" "2.0"',
      ["10.00", "-9.99"],
    ],
  ];
  // w21/647: and weighs a priced posting (`EUR @ USD`) the engine's way.
  const pricedCases: Array<[string, string, string]> = [
    ["-110.00", "100.00", "1.10"],
    ["-110.00", "100.00", "1.11"],
    ["-33.33", "10", "3.3333"],
    ["-33.33", "10", "3.334"],
    ["-110", "100", "1.1"],
  ];
  for (const [cash, euros, rate] of pricedCases) {
    const priced = await parseLedgerFiles(
      {
        "main.bean": `2024-01-01 open Assets:Cash\n2024-01-01 open Assets:Bank\n2024-01-02 * "t"\n  Assets:Cash ${cash} USD\n  Assets:Bank ${euros} EUR @ ${rate} USD\n`,
      },
      "main.bean",
    );
    const engineBalances = !priced.errors.some((error) =>
      error.message.startsWith("Transaction does not balance"),
    );
    const precheck = checkTransactionBalance([
      { account: "Assets:Cash", units: { number: cash, currency: "USD" } },
      {
        account: "Assets:Bank",
        units: { number: euros, currency: "EUR" },
        price: { number: rate, currency: "USD" },
      },
    ]).ok;
    assert(
      precheck === engineBalances,
      `the precheck ${precheck ? "accepts" : "refuses"} ${cash} USD / ${euros} EUR @ ${rate} USD, as the engine does`,
    );
  }
  // With infer_tolerance_from_cost a decimal-units cost leg widens the
  // weight currency, as the engine does; whole units imply nothing either
  // way, and an empty option leaves the precheck at the default.
  const costedCases: Array<[string, string, string, string]> = [
    ["", "10.0", "100.00", "-999.90"],
    ['option "infer_tolerance_from_cost" "TRUE"\n', "10.0", "100.00", "-999.90"],
    ['option "infer_tolerance_from_cost" "TRUE"\n', "10", "100.00", "-999.999"],
    ['option "infer_tolerance_from_cost" "on"\n', "10.0", "100.00", "-999.90"],
  ];
  for (const [option, units, cost, cash] of costedCases) {
    const costed = await parseLedgerFiles(
      {
        "main.bean": `${option}2024-01-01 open Assets:Cash\n2024-01-01 open Assets:Stock\n2024-01-02 * "t"\n  Assets:Stock ${units} HOOL {${cost} USD}\n  Assets:Cash ${cash} USD\n`,
      },
      "main.bean",
    );
    const engineBalances = !costed.errors.some((error) =>
      error.message.startsWith("Transaction does not balance"),
    );
    const precheck = checkTransactionBalance(
      [
        { account: "Assets:Cash", units: { number: cash, currency: "USD" } },
        {
          account: "Assets:Stock",
          units: { number: units, currency: "HOOL" },
          cost: { number: cost, currency: "USD" },
        },
      ],
      scanInferredToleranceDefaults([option]),
      {
        multiplier: scanToleranceMultiplier([option]),
        fromCost: scanInferToleranceFromCost([option]),
      },
    ).ok;
    assert(
      precheck === engineBalances,
      `the precheck ${precheck ? "accepts" : "refuses"} ${units} HOOL {${cost} USD} / ${cash} USD${option ? ` under ${option.trim()}` : ""}, as the engine does`,
    );
  }
  for (const [option, numbers] of toleranceCases) {
    const accounts = numbers.map((_number, index) => `Assets:A${index}`);
    const balanced = await parseLedgerFiles(
      {
        "main.bean": `${option}\n${accounts.map((account) => `2024-01-01 open ${account}\n`).join("")}2024-01-02 * "t"\n${numbers.map((number, index) => `  ${accounts[index]} ${number} USD\n`).join("")}`,
      },
      "main.bean",
    );
    const engineBalances = !balanced.errors.some((error) =>
      error.message.startsWith("Transaction does not balance"),
    );
    const precheck = checkTransactionBalance(
      numbers.map((number, index) => ({
        account: accounts[index]!,
        units: { number, currency: "USD" },
      })),
      scanInferredToleranceDefaults([option]),
      {
        multiplier: scanToleranceMultiplier([option]),
        fromCost: scanInferToleranceFromCost([option]),
      },
    ).ok;
    assert(
      precheck === engineBalances,
      `the precheck ${precheck ? "accepts" : "refuses"} ${numbers.join(" / ")} USD${option ? ` under ${option.slice(36)}` : ""}, as the engine does`,
    );
  }
}

async function verifyRoutedToleranceDefaults(): Promise<void> {
  // w31-routine/103: the engine honors the option only in the entry point, also for a
  // transaction routed to an included file; the precheck scans main.bean alone.
  const routedOption = 'option "inferred_tolerance_default" "USD:0.01"\n';
  const routedFare =
    '2026-08-30 * "fare"\n  Assets:Cash -10.00 USD\n  Expenses:Transport 9.99 USD\n';
  for (const optionInEntryPoint of [true, false]) {
    const main = `${optionInEntryPoint ? routedOption : ""}2026-01-01 open Assets:Cash\n2026-01-01 open Expenses:Transport\ninclude "txns/2026.bean"\n`;
    const routed = await parseLedgerFiles(
      {
        "main.bean": main,
        "txns/2026.bean": `${optionInEntryPoint ? "" : routedOption}${routedFare}`,
      },
      "main.bean",
    );
    const engineBalances = !routed.errors.some((error) =>
      error.message.startsWith("Transaction does not balance"),
    );
    const precheck = checkTransactionBalance(
      [
        { account: "Assets:Cash", units: { number: "-10.00", currency: "USD" } },
        {
          account: "Expenses:Transport",
          units: { number: "9.99", currency: "USD" },
        },
      ],
      scanInferredToleranceDefaults([main]),
    ).ok;
    assert(
      engineBalances === optionInEntryPoint && precheck === engineBalances,
      `a routed -0.01 USD residual with the option in ${optionInEntryPoint ? "main.bean" : "the routed file"} is ${optionInEntryPoint ? "accepted" : "refused"} by the engine and the precheck alike`,
    );
  }
}

async function verifyHeadingQuotes(): Promise<void> {
  // w21/654: the engine still opens a string at a `"` on an org heading or a
  // `#` line and loses every entry after it; the parse comments such lines.
  const headingFiles = {
    "main.bean": `2024-01-01 open Assets:Cash
2024-01-01 open Equity:Open
* Notes: 12" pizza budget
2024-01-02 * "after the heading"
  Assets:Cash 1 USD
  Equity:Open
# It's 5" wide
2024-01-03 note Assets:Cash "agenda:
* kept inside the string"
2024-01-04 balance Assets:Cash 1 USD
`,
  };
  const headingSnapshot = await parseLedgerFiles(headingFiles, "main.bean");
  assert(
    headingSnapshot.errors.length === 0 &&
      headingSnapshot.directives.some(
        (directive) =>
          directive.type === "transaction" &&
          directive.narration === "after the heading",
      ) &&
      headingSnapshot.directives.some(
        (directive) =>
          directive.type === "note" &&
          directive.comment === "agenda:\n* kept inside the string",
      ) &&
      headingSnapshot.directives.some(
        (directive) => directive.type === "balance",
      ),
    "an org heading or # line with a quote keeps every entry after it",
  );
  const headingCount = await queryLedgerFilesResult(
    headingFiles,
    "main.bean",
    "SELECT count(*)",
  );
  assert(
    JSON.stringify(headingCount.rows) === "[[2]]",
    "BQL counts the postings after a quoted heading",
  );
}

async function verifyRestoredNoteTags(): Promise<void> {
  // w21/655: the engine still drops a note's tags and links and pushtag on
  // notes and documents; the parse restores them, so the filters see them.
  const noteSnapshot = await parseLedgerFiles(
    {
      "main.bean": `2024-01-01 open Assets:Cash
pushtag #trip
2024-02-01 note Assets:Cash "dispute filed" #dispute ^case-42
2024-02-02 document Assets:Cash "r.pdf"
poptag #trip
2024-02-03 note Assets:Cash "after"
`,
      "r.pdf": "",
    },
    "main.bean",
    { repoPaths: ["main.bean", "r.pdf"] },
  );
  const tagged = (filter: string) =>
    filterDirectives(noteSnapshot.directives, { filter }).map(
      (directive) => directive.date,
    );
  deepStrictEqual(tagged("#dispute"), ["2024-02-01"]);
  deepStrictEqual(tagged("^case-42"), ["2024-02-01"]);
  deepStrictEqual(tagged("#trip"), ["2024-02-01", "2024-02-02"]);
  console.log("✓ a note's tags and links, and pushed tags, reach the filters");
}

async function verifyTagVocabularies(): Promise<void> {
  // w31-routine/144: and the tag and link vocabularies list them, as Fava 1.31 does,
  // including a tag only a pushtag puts on a note.
  const vocabularySnapshot = await parseLedgerFiles(
    {
      "main.bean": `2026-01-02 open Assets:Qa:Wallet USD
2026-01-02 open Assets:Bank:Checking USD
2026-02-01 * "qa" "fund" #qa-trip ^qa-link
  Assets:Qa:Wallet       50.00 USD
  Assets:Bank:Checking  -50.00 USD
2026-03-05 note Assets:Qa:Wallet "qa note" #qa-notetag ^qa-notelink
pushtag #qa-pushed
2026-03-06 note Assets:Qa:Wallet "pushed"
poptag #qa-pushed
`,
    },
    "main.bean",
  );
  assert(
    vocabularySnapshot.errors.length === 0,
    "the note vocabulary ledger loads cleanly",
  );
  const vocabulary = collectAttributes(vocabularySnapshot.directives);
  deepStrictEqual(vocabulary.tags, ["qa-notetag", "qa-pushed", "qa-trip"]);
  deepStrictEqual(vocabulary.links, ["qa-link", "qa-notelink"]);
  console.log("✓ a note's tags and links, pushed ones too, reach the vocabularies");
}

async function verifyRawPluginMode(): Promise<void> {
  // w21/656: the engine still ignores raw mode, so the parse undoes its pad
  // and balance steps, and BQL (over the materialized stream) follows.
  const rawFiles = {
    "main.bean": `option "plugin_processing_mode" "raw"
2020-01-01 open Assets:Bank
2020-01-01 open Equity:Open
2020-01-01 pad Assets:Bank Equity:Open
2020-01-02 balance Assets:Bank 100 USD
2020-01-03 balance Assets:Bank 5 USD
`,
  };
  const rawSnapshot = await parseLedgerFiles(rawFiles, "main.bean");
  assert(
    rawSnapshot.errors.length === 0 &&
      !rawSnapshot.directives.some((directive) => directive.type === "transaction"),
    "raw plugin processing inserts no padding and checks no balance",
  );
  const rawBalances = await queryLedgerFilesResult(
    rawFiles,
    "main.bean",
    "SELECT account, sum(position) GROUP BY account",
  );
  assert(
    rawBalances.rows.length === 0,
    "BQL over a raw-mode ledger sums no padding",
  );
}

/** Every check, in the order it runs. */
const CHECKS: Check[] = [
  verifyKeptBehaviour,
  verifyQueryWithBalanceDiagnostic,
  verifyIncludedFileParse,
  verifyPoisonedWorkerRecovery,
  verifyNestedSelects,
  verifyWorkerHeapLimit,
  verifyTransactionLookups,
  verifyLookupCostAndPrice,
  verifyBalanceSheetCurrentEarnings,
  verifyTrialBalanceAdjustment,
  verifyTrialBalanceRounding,
  verifyPeriodOpeningEquity,
  verifyWindowedPlaintextExport,
  verifyPlaintextExportValidityOptions,
  verifyPlaintextExportMetadataQuoting,
  verifyCurrencyAccountDirectives,
  verifyCheckClosingMarkers,
  verifyJournalRoundTrip,
  verifyPadExpansion,
  verifyIncludeForms,
  verifyDuplicateEntryIds,
  verifyIsolatedBlockBooking,
  verifyNumberOnlyPostings,
  verifyBqlBlockComments,
  verifyBqlTerminators,
  verifyBqlUnicodeWhitespace,
  verifyQuotedFromNames,
  verifyColumnFolds,
  verifyMixedCaseColumns,
  verifyShellMixedCaseColumns,
  verifyQuotedAliases,
  verifyNullBetween,
  verifyParenthesizedBetween,
  verifyRepeatedTerminators,
  verifyZeroBalanceText,
  verifyMultiLotText,
  verifyNullCells,
  verifyNativeFolds,
  verifyDistinctStarFolds,
  verifyDateArithmetic,
  verifyDateSubtraction,
  verifyOpenScopeSummaries,
  verifyDateWindows,
  verifyFromPredicates,
  verifyHiddenOrderKeys,
  verifyQuotedColumns,
  verifyLogicalGuards,
  verifySourceLocations,
  verifySubst,
  verifyStrArguments,
  verifyQuotedIdentifiers,
  verifyOrdinalRange,
  verifyShellOrdinals,
  verifyPivotGroupCoverage,
  verifyCompoundOverflow,
  verifyAliasedNullDtypes,
  verifyDerivedColumnDtypes,
  verifyAmountColumnDtypes,
  verifyAccountDates,
  verifyNullFromBalance,
  verifyStringDtypes,
  verifyTextHeaderWidths,
  verifyNamedWindows,
  verifyDirectiveCounts,
  verifySourceFormatting,
  verifyDirectiveReports,
  verifyCostLotValuation,
  verifyAmortizeOver,
  verifyUnusedPadRechecks,
  verifyUniquePrices,
  verifyPromotedPluginErrors,
  verifyCheckAverageCost,
  verifyNounusedOrder,
  verifyAmortizedStreams,
  verifyForecastPlugin,
  verifyRefusedPluginEntries,
  verifyLinkedDocuments,
  verifyMissingLinkedDocuments,
  verifyInvalidBqlErrors,
  verifySnapshotCache,
  verifyUnsupportedPlugins,
  verifyDocumentExistence,
  verifyDocumentPaths,
  verifyDocumentRoots,
  verifyMultilineSources,
  verifyDocumentSourcePaths,
  verifyDiscoveredDocumentContext,
  verifyPluginEntryContext,
  verifyWrittenReservedFlags,
  verifyWindowedJournalPrices,
  verifyQueryDirectiveJournal,
  verifyNoteTagsAndLinks,
  verifyDocumentFiles,
  verifyTypedOpenBooking,
  verifyIncludedOperatingCurrencies,
  verifyUnreadableAccountParts,
  verifyUndecodableSources,
  verifyInventoryConversions,
  verifyLotCells,
  verifyInventoryArguments,
  verifyQualifiedPluginNames,
  verifyStrictNullArguments,
  verifyRefusedMinus,
  verifyRefusedInventorySum,
  verifyComparedTypes,
  verifyEntryTolerances,
  verifyRoutedToleranceDefaults,
  verifyHeadingQuotes,
  verifyRestoredNoteTags,
  verifyTagVocabularies,
  verifyRawPluginMode,
  verifyPostingCostFilters,
  verifySourceLocationFilters,
  verifyPythonFilterPatterns,
  verifyTurkishDotlessI,
  verifyAmountExtrema,
  verifyStockEntryAccounts,
  verifyStockOtherAccounts,
  verifyStockPostingAccounts,
  verifyStockEntryAttributes,
  verifyStockFindfirst,
  verifyStockBalancesOrder,
  verifyFilteredPrint,
  verifyDecimalContextText,
  verifyStoredQueries,
  verifyChainedPriceLookup,
  verifyReportOracle,
  verifyServedBql,
  verifyBatchDeleteScale,
  verifyRefusedLineScale,
  verifyRepeatedPluginLines,
  verifyRepeatedDocumentsRoots,
  verifyEntryMove,
  verifyEntryMoveWithKnownError,
  verifyScopedEntryMove,
  verifyDocumentEntryMove,
  verifyOwnKeyUnderPushmeta,
  verifyPushmetaOnTransactionsAlone,
  verifyGlobCoveredEntryMove,
  verifyMoveIntoOpenPushScopes,
  verifyDuplicateTwinEntryMove,
  verifySlashDatedEntries,
  verifyServedCrlfSource,
  verifyEditToNoEntry,
  verifyStrayCarriageReturns,
  verifyTrailingCommentSeparators,
  verifyPostingComments,
  verifyIncludeDepth,
  verifyObjectMemberFileNames,
  verifyByteOrderMark,
  verifyProjectedDocuments,
  verifyKnownLotErrors,
  verifyBalanceResiduals,
  verifyBalancesDiscrepancy,
  verifyEditErrorLines,
  verifyProjectedEditLines,
  verifyOrphanedBudget,
  verifyTradingOrder,
  verifyUnnamedLots,
  verifyUndatedMoves,
  verifyUntakenGains,
  verifyUnheldLots,
  verifyLateLots,
  verifyStrandedLots,
  verifySpoiledBalances,
  verifyStatementBalances,
  verifyRoundedAmounts,
  verifySelfPrices,
  verifyStatedPrices,
  verifyStockDates,
  verifyNoneLotDates,
  verifyNoneImplicitPrices,
  verifyCrossFileFeedPrices,
  verifyCustomStringEscapes,
  verifyStackedSigns,
  verifyStockQuotients,
  verifyCustomExpressions,
  verifyStarColumns,
  verifyRowWork,
  verifyStringOutput,
  verifyFuturesCurrencies,
  verifyPadToleranceMultiplier,
  verifyPadVerdicts,
  verifyCloseTreeDroppedCloses,
  verifySplitTotalPrices,
  verifySellGainsRoots,
  verifyWildcardTolerance,
  verifyLastEntryLinks,
  verifyFiscalYearEndUnreadable,
  verifyAccountJournalIncludeChildren,
  verifyAccountJournalRegister,
  verifyFavaOptionValueTypes,
  verifyCrossFileTwinSources,
  verifyMetaKeyOrder,
  verifySelectAliasKeywordHeaders,
  verifyStockStringPositions,
  verifyBulkEntriesOpenPushScopes,
];

/**
 * w31-routine/617: `withStockStrings` resolves `stockDescription` and
 * `stockJoinstr` by positional SELECT origin rather than alias name, so
 * duplicate aliases never corrupt unrelated sibling columns, `SELECT *` keeps
 * normalizing real `description`, and subqueries / `#events` / `PIVOT BY` stay
 * exact across both `queryShell` and `queryShellText`.
 */
async function verifyStockStringPositions(): Promise<void> {
  const src = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    '2026-01-02 event "location" " | New York | "',
    '2026-01-02 * "" "Opening balances" #t1 #t2',
    "  Assets:Cash    100 USD",
    "  Expenses:Food  -100 USD",
    '2026-01-03 * "description" " | keep | " #a #b',
    "  Assets:Cash    -10 USD",
    "  Expenses:Food   10 USD",
    "",
  ].join("\n");

  const shell = new LedgerShellService(
    singleFileRepoFactory(src) as never,
    {} as never,
  );
  const base = {
    ledgerId: "synthetic/stock-string-positions",
    userId: undefined,
  };
  const rows = async (query: string) =>
    (await shell.queryShell({ ...base, query })).table?.rows;
  const textBody = async (query: string) =>
    (await shell.queryShellText({ ...base, query })).text
      .split("\n")
      .slice(2, -1)
      .map((line) => line.trimEnd());

  deepStrictEqual(
    await rows("SELECT ' | keep | ' AS d, description AS d LIMIT 1"),
    [[" | keep | ", "Opening balances"]],
    "duplicate alias preserves col 0 literal and normalizes col 1 description (w31-routine/617)",
  );
  deepStrictEqual(
    await textBody("SELECT ' | keep | ' AS d, description AS d LIMIT 1"),
    [" | keep |   Opening balances"],
    "queryShellText matches structured for literal-then-description duplicate alias (w31-routine/617)",
  );
  deepStrictEqual(
    await rows("SELECT description AS d, ' | keep | ' AS d LIMIT 1"),
    [["Opening balances", " | keep | "]],
    "duplicate alias normalizes col 0 description and preserves col 1 literal (w31-routine/617)",
  );
  deepStrictEqual(
    await rows("SELECT 'a, b' AS x, joinstr(tags) AS x LIMIT 1"),
    [["a, b", "t1,t2"]],
    "duplicate alias preserves col 0 literal and normalizes col 1 joinstr (w31-routine/617)",
  );
  deepStrictEqual(
    await textBody("SELECT 'a, b' AS x, joinstr(tags) AS x LIMIT 1"),
    ["a, b  t1,t2"],
    "queryShellText matches structured for literal-then-joinstr duplicate alias (w31-routine/617)",
  );
  deepStrictEqual(
    await rows(
      "SELECT ' | keep | ' AS x, description AS x, 'a, b' AS x, joinstr(tags) AS x LIMIT 1",
    ),
    [[" | keep | ", "Opening balances", "a, b", "t1,t2"]],
    "four columns sharing one alias each keep their own rewrite (w31-routine/617)",
  );

  const starPostings = await rows("SELECT * FROM postings LIMIT 1");
  // Since 0.25 a `*` on postings is stock's five columns, no description (w6/m14).
  deepStrictEqual(
    [starPostings?.[0]?.length, starPostings?.[0]?.[3]],
    [5, "Opening balances"],
    "SELECT * FROM postings reads stock's five columns (w31-routine/617)",
  );
  const starWithLiteral = await rows(
    "SELECT *, ' | keep | ' AS description FROM postings LIMIT 1",
  );
  deepStrictEqual(
    [starWithLiteral?.[0]?.[3], starWithLiteral?.[0]?.[5]],
    ["Opening balances", " | keep | "],
    "SELECT *, literal AS description preserves the literal (w31-routine/617)",
  );
  deepStrictEqual(
    await rows("SELECT * FROM (SELECT ' | keep | ' AS description) LIMIT 1"),
    [[" | keep | "]],
    "SELECT * over subquery literal aliased as description preserves literal (w31-routine/617)",
  );
  deepStrictEqual(
    await rows(
      "SELECT * FROM (SELECT ' | keep | ' AS d, description AS d) LIMIT 1",
    ),
    [[" | keep | ", "Opening balances"]],
    "SELECT * over subquery duplicate alias preserves col 0 and normalizes col 1 (w31-routine/617)",
  );
  deepStrictEqual(
    await rows(
      "SELECT * FROM (SELECT 'a, b' AS x, joinstr(tags) AS x) LIMIT 1",
    ),
    [["a, b", "t1,t2"]],
    "SELECT * over subquery joinstr duplicate alias preserves col 0 and normalizes col 1 (w31-routine/617)",
  );
  deepStrictEqual(
    await rows("SELECT description FROM #events LIMIT 1"),
    [[" | New York | "]],
    "#events.description is preserved verbatim (w31-routine/617)",
  );
  deepStrictEqual(
    await rows(
      "SELECT account, payee, first(narration) GROUP BY 1, 2 PIVOT BY 1, 2",
    ),
    [
      ["Assets:Cash", "Opening balances", " | keep | "],
      ["Expenses:Food", "Opening balances", " | keep | "],
    ],
    "PIVOT BY value column literally named description is preserved verbatim (w31-routine/617)",
  );

  console.log(
    "✓ positional stockDescription/stockJoinstr rewrites handle duplicate aliases, SELECT *, subqueries, #events, and PIVOT BY (w31-routine/617)",
  );
}

async function main(): Promise<void> {
  // The checks describe the pinned engine; with another one installed, their
  // failures would read as faults in the code.
  await verifyEngineVersion();
  if (await runChecks(CHECKS, engineInstanceHealthy)) {
    console.log("\nAll rustledger engine checks passed.");
  } else {
    process.exitCode = 1;
  }
}

void main()
  .finally(closeRustledgerWorkerPool)
  .catch((error: unknown) => {
    console.error("verify-rustledger failed:", error);
    process.exitCode = 1;
  });
