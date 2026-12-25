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
  DirectiveJson,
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
  deriveReportAccounts,
  entriesCountPerType,
  findEntrySlice,
  findEntrySliceWithFullLedger,
  formatSource,
  getDirectiveSourceId,
  getRustledgerVersion,
  hashEntry,
  parseLedgerFiles,
  parseLedgerFilesInProcess,
  queryLedgerFiles,
  queryLedgerFilesResult,
  queryLedgerFilesResultInProcess,
  RustledgerWorkerPool,
  serializeDirective,
  withLedger,
} from "@/foundation/rustledger";
import {
  queryResultToShellResult,
  queryResultToText,
} from "@/features/ledger/service/ledger-shell-mappers";
import { stripBqlBlockComments } from "@/features/ledger/service/bql-comments";
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { foldBqlWhitespace } from "@/features/ledger/service/bql-whitespace";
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
import { STOCK_COST_LABEL } from "@/foundation/rustledger/cost-label-column";
import { UNDECODABLE_SOURCE } from "@/foundation/rustledger/file-map-loader";
import { filterDirectives } from "@/foundation/rustledger/directive-filter";
import {
  loadRawRustledger,
  loadRustledger,
} from "@/foundation/rustledger/loader";
import { parseableFiles } from "@/foundation/rustledger/parseable-files";
import { engineInstanceHealthy } from "@/foundation/rustledger/engine-health";
import { type Check, runChecks } from "./run-checks";
import { fileMapRepoFactory, singleFileRepoFactory } from "./single-file-repo";
import { verifyBqlOracle } from "./bql-oracle/replay-bql-oracle";
import { verifyReportOracle } from "./bql-oracle/replay-report-oracle";
import { verifyServedBql } from "./served-bql/replay-served-bql";
import { verifyJournalRoundTrip } from "./journal-round-trip";
import { assertEntryTokens } from "@/features/ledger/utils/entry-tokens";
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
import { isUnbookedDirective } from "@/foundation/rustledger/plugins/provenance";
import { verifyBatchDeleteScale } from "./batch-delete-scale";
import { verifyRefusedLineScale } from "./refused-line-scale";
import { verifyPatternLimits } from "./pattern-limits";
import { verifyWorkerHeapLimit } from "./worker-heap-limit";
import {
  committingRepo,
  verifyDocumentEntryMove,
  verifyDuplicateTwinEntryMove,
  verifyEntryMove,
  verifyEntryMoveWithKnownError,
  verifyGlobCoveredEntryMove,
  verifyMoveIntoOpenPushScopes,
  verifyNonColumnZeroPushmeta,
  verifyOwnKeyUnderPushmeta,
  verifyPushmetaOnTransactionsAlone,
  verifyScopedEntryMove,
} from "./entry-move";
import { verifyBulkEntriesOpenPushScopes } from "./bulk-entries-push-scopes";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { verifyDrainedAndCommodityAttrErrors } from "./drained-and-attr-errors";
import { verifyBalanceResiduals } from "./balance-residual";
import { verifyBalanceFigures } from "./balance-figures";
import { verifyKnownCommodityErrors } from "./known-commodity-errors";
import { verifyKnownLotErrors } from "./known-lot-errors";
import { verifyKnownPlacedErrors } from "./known-placed-errors";
import { verifyMultiLinePlugins } from "./multi-line-plugins";
import { verifyCurrencyAccountDirectives } from "./currency-account-directives";
import {
  verifyEditErrorLines,
  verifyProjectedEditLines,
} from "./edit-error-lines";
import { verifyProjectedDocuments } from "./projected-documents";
import { verifyDiscoveredDocumentContext } from "./discovered-document-context";
import { verifyPluginEntryContext } from "./plugin-entry-context";
import { verifyProjectedIncludes } from "./projected-includes";
import { verifyIncludeDepth } from "./include-depth";
import { verifyByteOrderMark } from "./byte-order-mark";
import { verifySlashDatedEntries } from "./slash-dated-entries";
import { verifyServedCrlfSource } from "./served-crlf-source";
import { verifyEditToNoEntry } from "./edit-to-no-entry";
import { verifyStrayCarriageReturns } from "./stray-carriage-returns";
import {
  verifyCommentedLineSeparators,
  verifyTrailingCommentSeparators,
} from "./commented-line-separators";
import { verifyPostingComments } from "./posting-comments";
import { verifyCrossFileDayOrder } from "./cross-file-day-order";
import { verifyCrossFilePadSource } from "./cross-file-pad-source";
import { verifyCrossFileBalancePad } from "./cross-file-balance-pad";
import { verifyCrossFileTwinSources } from "./cross-file-twin-sources";
import { verifyPreOpenPads } from "./pre-open-pads";
import { verifyPaddingMeta } from "./padding-meta";
import { verifyMetaKeyOrder } from "./meta-key-order";
import { verifyPaddingScale } from "./padding-scale";
import { verifyBqlDiscoveredDocuments } from "./bql-discovered-documents";
import { verifyOrphanedBudget } from "./orphaned-budget";
import { verifyAverageSaleNotBooked } from "./average-sale-not-booked";
import { verifyBareTotalCostSale } from "./bare-total-cost-sale";
import { verifyCostReadShort } from "./cost-read-short";
import { verifyStockStatements } from "./stock-statements";
import { verifyLowercaseBools } from "./lowercase-bools";
import { verifyParseRefusedDirectives } from "./parse-refused-directives";
import { verifyMisgroupedNumbers } from "./misgrouped-numbers";
import { verifyDirectivesAboveRefusedLines } from "./refused-line-starts";
import { verifyHeaderFlagTokens } from "./header-flag-tokens";
import { verifyTagLines, verifyUnskippedLines } from "./unskipped-lines";
import { verifyRecoveredDeclarations } from "./recovered-declarations";
import { verifyRecoveredDatedLines } from "./recovered-dated-lines";
import { verifyRecoveredIndentedLines } from "./recovered-indented-lines";
import { verifyRefusedStatements } from "./refused-statements";
import { verifyGluedStatementKeywords } from "./glued-statement-keywords";
import { verifyRecoveredNoteTags } from "./recovered-note-tags";
import { verifyNoteHeaderTags } from "./note-header-tags";
import { verifyRepeatedHeaderTags } from "./repeated-header-tags";
import { verifyBookingMethods } from "./booking-methods";
import { verifyGlobIncludes } from "./glob-includes";
import { verifyWindowsIncludes } from "./windows-includes";
import {
  verifyCompoundCostInterpolation,
  verifyCompoundCostUnits,
} from "./compound-cost-interpolation";
import { verifyCostCurrencyInference } from "./cost-currency-inference";
import { verifyUnitsCurrencyInference } from "./units-currency-inference";
import { verifyInterpolationRounding } from "./interpolation-rounding";
import { verifyPercentFlags } from "./percent-flags";
import { verifyFlagsAgainstAccounts } from "./flags-against-accounts";
import { verifyStockDates } from "./stock-dates";
import { verifyRefusedDates } from "./refused-dates";
import {
  verifyRecoveredRunOnQuotes,
  verifyStrayQuotes,
  verifyTextLineQuotes,
} from "./stray-quotes";
import { verifyNoneLotDates } from "./none-lot-dates";
import { verifySameTransactionLots } from "./same-transaction-lots";
import { verifyNoneImplicitPrices } from "./none-implicit-prices";
import { verifyImplicitPriceOrder } from "./implicit-price-order";
import { verifyCrossFileDrawnPrices } from "./cross-file-drawn-prices";
import { verifyCrossFileFeedPrices } from "./cross-file-feed-prices";
import { verifyCustomStringEscapes } from "./custom-string-escapes";
import { verifyFuturesCurrencies } from "./futures-currencies";
import { verifyQueriesBesideDiagnostics } from "./queries-beside-diagnostics";
import { verifyTradedPrices } from "./traded-prices";
import { verifyMismatchedPrices } from "./mismatched-prices";
import { verifyStockAccountNames } from "./stock-account-names";
import { verifyStackedSigns } from "./stacked-signs";
import { verifyStockQuotients } from "./stock-quotients";
import { verifyCustomExpressions } from "./custom-expressions";
import { verifyCustomNullValues } from "./custom-null-values";
import { verifyDirectiveFieldTokens } from "./directive-field-tokens";
import { verifyCostSpecTokens } from "./cost-spec-tokens";
import { verifyPostingOperatorEnds } from "./posting-operator-ends";
import { verifyDeepExpressions } from "./deep-expressions";
import { verifyNestedGroupKeys } from "./nested-group-keys";
import { verifyOrderByLookups } from "./order-by-lookups";
import { verifyStarColumns } from "./star-columns";
import { verifyRowWork } from "./row-work";
import { verifyStringOutput } from "./string-output";
import { verifyBareNumberTokens } from "./bare-number-tokens";
import { verifyDuplicateBalances } from "./duplicate-balances";
import { verifyRepeatedEntries } from "./repeated-entries";
import { verifyCrossFileDuplicates } from "./cross-file-duplicates";
import { verifyDuplicateTransactions } from "./duplicate-transactions";
import { verifyPadAtCost } from "./pad-at-cost";
import {
  verifyNonColumnZeroInactivePads,
  verifyNonColumnZeroPadTolerance,
  verifyPadToleranceMultiplier,
} from "./pad-tolerance-multiplier";
import { verifyUnbookedChecks } from "./unbooked-checks";
import { verifyPadVerdicts } from "./pad-verdicts";
import { verifyRawPluginSteps } from "./raw-plugin-steps";
import { verifyRefusedLots } from "./refused-lots";
import { verifyCurrencyGroups } from "./currency-groups";
import { verifyUncostedReductions } from "./uncosted-reductions";
import { verifyPluginsOverRefused } from "./plugins-over-refused";
import { verifyPluginOrder } from "./plugin-order";
import { verifyAutoAccountsFirstUse } from "./auto-accounts-first-use";
import { verifyAutoAccountsRefused } from "./auto-accounts-refused";
import { verifyInactiveAccountErrors } from "./inactive-account-errors";
import { verifyReopenedAccounts } from "./reopened-accounts";
import { verifyDroppedBlankPostings } from "./dropped-blank-postings";
import { verifyFiscalYearEndUnreadable } from "./fiscal-year-end-unreadable";
import { verifyFavaBudgetErrors } from "./fava-budget-errors";
import { verifyAccountJournalIncludeChildren } from "./account-journal-include-children";
import { verifyAccountJournalRegister } from "./account-journal-register";
import { verifyLookupCostAndPrice } from "./lookup-cost-price";
import { verifyFavaOptionValueTypes } from "./fava-option-value-types";
import { verifyCloseTreeDroppedCloses } from "./close-tree-dropped-closes";
import { verifyCloseTreeDrainsAndNotes } from "./close-tree-drains-and-notes";
import { verifySplitTotalPrices } from "./split-total-prices";
import { verifySellGainsTolerance } from "./sell-gains-tolerance";
import { verifySellGainsRoots } from "./sell-gains-roots";
import { verifyStockPerUnit } from "./stock-per-unit";
import { verifyStockLotCosts } from "./stock-lot-costs";
import { verifyStockPrint } from "./stock-print";
import { verifyStockPostingOrder } from "./stock-posting-order";
import { verifyStockLotOrder } from "./stock-lot-order";
import { verifyWildcardTolerance } from "./wildcard-tolerance";
import { verifyUnbookedAttributes } from "./unbooked-attributes";
import { verifyUnbookedReads } from "./unbooked-reads";
import { verifyLastEntryLinks } from "./last-entry-links";
import { verifySameDayTwins } from "./same-day-twins";
import {
  verifyAutoPostings,
  verifyPricedUnfilledGroups,
  verifyUnfilledGroups,
} from "./auto-postings";
import { verifyPriceAtCost } from "./price-at-cost";
import { verifyBarePriceAtCost } from "./bare-price-at-cost";
import { BadUserInputError, UnbalancedTransactionError } from "@/shared/errors";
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

/** The stock answers for this fixture are captured in the BQL oracle. */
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
 * table as well, the digits the oracle replay checks in the structured
 * result: the engine's own quotient carries 29 (w31-routine/117).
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

/**
 * w31-routine/166: backend-v2's holdings read the price directives with this exact
 * query (`HOLDINGS_PRICES_QUERY` in its `holdings.ts`) and settle each day
 * quoted both ways itself, by the shared reciprocal rule. It leans on one
 * engine order: a day's rows come by base currency, and within one base in
 * the ledger's order, so of two same-direction quotes on a day the later line
 * is the later row — the line the statements' `settlePriceDays` keeps.
 */
async function verifyHoldingsPriceOrder(): Promise<void> {
  const source = `option "operating_currency" "USD"

2026-08-31 price USD 0.90 EUR
2026-09-01 price EUR 1.30 USD
2026-09-01 price USD 0.80 EUR
2026-09-01 price AAA 2 USD
2026-09-01 price EUR 1.10 USD
2026-09-01 price EUR 1.20 USD
`;
  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const table = (
    await shell.queryShell({
      ledgerId: "synthetic/holdings-prices",
      userId: undefined,
      query:
        "SELECT date, currency, amount, currency(amount) AS quote FROM prices ORDER BY date",
    })
  ).table;
  deepStrictEqual(
    table?.rows,
    [
      ["2026-08-31", "USD", { EUR: "0.90" }, "EUR"],
      ["2026-09-01", "AAA", { USD: "2" }, "USD"],
      ["2026-09-01", "EUR", { USD: "1.30" }, "USD"],
      ["2026-09-01", "EUR", { USD: "1.10" }, "USD"],
      ["2026-09-01", "EUR", { USD: "1.20" }, "USD"],
      ["2026-09-01", "USD", { EUR: "0.80" }, "EUR"],
    ],
    "the prices table lists a day by base currency, one base in line order",
  );
  console.log(
    "✓ the holdings price query keeps one direction's same-day quotes in line order (w31-routine/166)",
  );

  // w5/1231: the dashboard's Holdings reads the same table through its own
  // statement, cut at today in the query: the same rows, the rate as a plain
  // decimal, and a quote dated after today left out.
  const dashboardShell = new LedgerShellService(
    singleFileRepoFactory(`${source}2099-01-01 price AAA 1000 USD\n`) as never,
    {} as never,
  );
  deepStrictEqual(
    (
      await dashboardShell.queryShell({
        ledgerId: "synthetic/holdings-prices-dashboard",
        userId: undefined,
        query:
          "SELECT date, currency, number(amount) AS rate, currency(amount) AS quote FROM prices WHERE date <= today() ORDER BY date",
      })
    ).table?.rows,
    [
      ["2026-08-31", "USD", "0.90", "EUR"],
      ["2026-09-01", "AAA", "2", "USD"],
      ["2026-09-01", "EUR", "1.30", "USD"],
      ["2026-09-01", "EUR", "1.10", "USD"],
      ["2026-09-01", "EUR", "1.20", "USD"],
      ["2026-09-01", "USD", "0.80", "EUR"],
    ],
    "the dashboard's Holdings price read keeps the day order and leaves out a later-dated quote",
  );
  console.log(
    "✓ the dashboard's Holdings price read lists the directives up to today, in the same order (w5/1231)",
  );

  // w31-routine/177: across an include, stock orders a day by line number alone
  // (`entry_sortkey` holds no file name), so the later line wins whichever
  // file it is in. The engine lists a day's prices in load order: the entry
  // point's, then each include's. A ledger that quotes one commodity on one day
  // in two files is therefore queried over the materialized stream, which is
  // in stock's order. Stock's answers: 150 and 750 USD with `main.bean`'s
  // quote on the later line, 300 and 1500 USD with the included file's, and
  // 1.25 for EUR in USD on the reciprocal day (`USD` quoted once, so it wins).
  const twoFiles = async (name: string, files: Record<string, string>) => {
    const service = new LedgerShellService(
      fileMapRepoFactory(files) as never,
      {} as never,
    );
    const rowsOf = async (query: string) =>
      (
        await service.queryShell({
          ledgerId: `synthetic/holdings-prices-${name}`,
          userId: undefined,
          query,
        })
      ).table?.rows;
    return {
      prices: await rowsOf(
        "SELECT date, currency, amount, currency(amount) AS quote FROM prices ORDER BY date",
      ),
      value: await rowsOf(
        "SELECT getprice('QAPX', 'USD') AS price, sum(value(position)) AS value WHERE account = 'Assets:Px'",
      ),
    };
  };
  const held = (quote: string) =>
    [
      'option "operating_currency" "USD"',
      'include "prices.bean"',
      quote,
      "2026-01-01 open Assets:Px QAPX",
      "2026-01-01 open Equity:Funding USD",
      '2026-03-02 * "buy px"',
      "  Assets:Px        5 QAPX {100 USD}",
      "  Equity:Funding  -500 USD",
      "",
    ].join("\n");
  const qapx = (number: string) => [
    "2026-06-01",
    "QAPX",
    { USD: number },
    "USD",
  ];
  deepStrictEqual(
    await twoFiles("main-later", {
      "main.bean": `${held("")}2026-06-01 price QAPX 150 USD\n`,
      "prices.bean": "2026-06-01 price QAPX 300 USD\n",
    }),
    {
      prices: [qapx("300"), qapx("150")],
      value: [["150", { USD: "750" }]],
    },
    "an included file's quote on line 1 comes before the entry point's on line 9, as in stock (w31-routine/177)",
  );
  deepStrictEqual(
    await twoFiles("include-later", {
      "main.bean": held("2026-06-01 price QAPX 150 USD"),
      "prices.bean": `${";\n".repeat(9)}2026-06-01 price QAPX 300 USD\n`,
    }),
    {
      prices: [qapx("150"), qapx("300")],
      value: [["300", { USD: "1500" }]],
    },
    "an included file's quote on line 10 comes after the entry point's on line 3, as in stock (w31-routine/177)",
  );
  deepStrictEqual(
    (
      await twoFiles("reciprocal", {
        "main.bean": [
          'option "operating_currency" "USD"',
          'include "prices.bean"',
          "2026-09-01 price USD 0.80 EUR",
          "2026-09-01 price EUR 1.20 USD",
          "",
        ].join("\n"),
        "prices.bean": "2026-09-01 price EUR 1.10 USD\n",
      })
    ).prices,
    [
      ["2026-09-01", "EUR", { USD: "1.10" }, "USD"],
      ["2026-09-01", "EUR", { USD: "1.20" }, "USD"],
      ["2026-09-01", "USD", { EUR: "0.80" }, "EUR"],
    ],
    "a day quoted both ways in two files lists each base in stock's line order (w31-routine/177)",
  );
  console.log(
    "✓ the holdings price query and getprice keep a day's quotes from two files in stock's line order (w31-routine/177)",
  );
}

/**
 * w31-routine/176, w31-routine/178: stock books a day's transactions by line number alone,
 * across files (`entry_sortkey` holds no file name). The engine sorts and books
 * inside `Ledger.fromFiles` in load order: the entry point's entries, then each
 * include's, depth first. In one file load order is line order, so a ledger
 * whose same-day lots the engine would book out of stock's order is booked
 * again from its entries written as one file in stock's order
 * (`cross-file-lots.ts`), and BQL reads that snapshot. Stock's answers, from
 * `bean-check` and `bean-query` 3.2.3: in both two-file layouts the FIFO sale
 * takes the 200 USD lot, `Income:Gains` is 500 USD and 5 QAVTI at 100 USD
 * stay; a later `-5 QAVTI {100 USD}` checks clean and `-5 QAVTI {200 USD}`
 * finds no lot. With `main` including `x` (which includes `v`) and then `w`,
 * the lots on lines 2 (`w`), 3 (`v`) and 6 (`x`) are sold in that order.
 */
async function verifyCrossFileLotOrder(): Promise<void> {
  const opens = [
    '2026-01-01 open Assets:Broker QAVTI "FIFO"',
    "2026-01-01 open Equity:Funding USD",
    "2026-01-01 open Income:Gains USD",
  ];
  const buy = (narration: string, cost: number) => [
    `2026-03-02 * "${narration}"`,
    `  Assets:Broker   5 QAVTI {${cost} USD}`,
    `  Equity:Funding  -${5 * cost} USD`,
  ];
  const sale = (units = 5) => [
    '2026-04-01 * "sell FIFO"',
    `  Assets:Broker   -${units} QAVTI {}`,
    `  Equity:Funding   ${100 * units} USD`,
    "  Income:Gains",
  ];
  const text = (...lines: string[][]) => `${lines.flat().join("\n")}\n`;
  const book = async (name: string, files: FileMap) => {
    const snapshot = await parseLedgerFiles(files, "main.bean");
    const transactions = snapshot.directives.filter(
      (directive) => directive.type === "transaction",
    );
    const sold = transactions
      .find((directive) => directive.narration === "sell FIFO")
      ?.postings.filter((posting) => posting.account === "Assets:Broker")
      .map((posting) => (posting.cost?.number as { value: string }).value);
    const service = new LedgerShellService(
      fileMapRepoFactory(files) as never,
      {} as never,
    );
    const rowsOf = async (query: string) =>
      (
        await service.queryShell({
          ledgerId: `synthetic/cross-file-lots-${name}`,
          userId: undefined,
          query,
        })
      ).table?.rows;
    return {
      errors: snapshot.errors.map((error) => [
        error.file,
        error.line,
        error.message,
      ]),
      order: transactions.map((directive) => directive.narration),
      sold,
      bql: await rowsOf(
        "SELECT account, sum(number) AS units, sum(cost(position)) AS cost WHERE account ~ 'Broker|Gains' GROUP BY account ORDER BY account",
      ),
    };
  };
  const lotsFile = text(buy("buy at 200", 200), opens);
  const main = (...after: string[][]) =>
    text(
      ['option "operating_currency" "USD"', 'include "lots.bean"', ""],
      buy("buy at 100", 100),
      sale(),
      ...after,
    );
  const stock = (held: string, gains: string) => [
    ["Assets:Broker", "5", { USD: held }],
    ["Income:Gains", gains, { USD: gains }],
  ];

  // The engine alone still books the entry point's lot first. Once a bump
  // books as stock does, delete `cross-file-lots.ts` and its README section.
  deepStrictEqual(
    await withLedger(
      { "main.bean": main(), "lots.bean": lotsFile },
      "main.bean",
      (ledger) =>
        ledger
          .getDirectives()
          .flatMap((directive) =>
            directive.type === "transaction" &&
            directive.narration === "sell FIFO"
              ? [(directive.postings[0]?.cost?.number as { value: string }).value]
              : [],
          ),
    ),
    ["100"],
    "the raw engine still books same-day lots from two files in load order (w31-routine/176)",
  );
  // The included file's buy on line 1, the entry point's on line 4.
  deepStrictEqual(
    await book("include", { "main.bean": main(), "lots.bean": lotsFile }),
    {
      errors: [],
      order: ["buy at 200", "buy at 100", "sell FIFO"],
      sold: ["200"],
      bql: stock("500", "500"),
    },
    "an included file's same-day lot on line 1 is sold before the entry point's on line 4, as in stock (w31-routine/178)",
  );
  // `z.bean` is included first with its buy on line 4, `y.bean` on line 1.
  deepStrictEqual(
    await book("include-order", {
      "main.bean": text(
        [
          'option "operating_currency" "USD"',
          'include "z.bean"',
          'include "y.bean"',
        ],
        opens,
        sale(),
      ),
      "z.bean": text([";", ";", ";"], buy("buy at 100", 100)),
      "y.bean": text(buy("buy at 200", 200)),
    }),
    {
      errors: [],
      order: ["buy at 200", "buy at 100", "sell FIFO"],
      sold: ["200"],
      bql: stock("500", "500"),
    },
    "two included files' same-day lots are sold by line number, not include order, as in stock (w31-routine/178)",
  );
  // Depth first, `x` and `v` load before `w`; stock sells by line all the same.
  deepStrictEqual(
    await book("nested", {
      "main.bean": text(
        [
          'option "operating_currency" "USD"',
          'include "x.bean"',
          'include "w.bean"',
        ],
        opens,
        sale(10),
      ),
      "x.bean": text(
        ['include "v.bean"', ";", ";", ";", ";"],
        buy("buy at 300", 300),
      ),
      "v.bean": text([";", ";"], buy("buy at 200", 200)),
      "w.bean": text([";"], buy("buy at 100", 100)),
    }),
    {
      errors: [],
      order: ["buy at 100", "buy at 200", "buy at 300", "sell FIFO"],
      sold: ["100", "200"],
      bql: stock("1500", "500"),
    },
    "same-day lots three includes deep are sold by line number, as in stock (w31-routine/178)",
  );
  // The lot left is the 100 USD one: a sale that names it checks clean, and
  // one that names the 200 USD lot finds none, on its own line (11).
  const named = (cost: number) => [
    '2026-04-02 * "sell named"',
    `  Assets:Broker   -5 QAVTI {${cost} USD}`,
    `  Equity:Funding   ${5 * cost} USD`,
  ];
  deepStrictEqual(
    (
      await book("named-100", {
        "main.bean": main(named(100)),
        "lots.bean": lotsFile,
      })
    ).errors,
    [],
    "a sale naming the 100 USD lot left checks clean, as in stock (w31-routine/178)",
  );
  deepStrictEqual(
    (
      await book("named-200", {
        "main.bean": main(named(200)),
        "lots.bean": lotsFile,
      })
    ).errors,
    [
      [
        "main.bean",
        11,
        'No matching lot for QAVTI in Assets:Broker (2026-04-02, "sell named")',
      ],
    ],
    "a sale naming the 200 USD lot already sold finds no lot, on its line, as in stock (w31-routine/178)",
  );
  // In one file, load order is line order, and the engine agrees with stock.
  deepStrictEqual(
    await book("one-file", {
      "main.bean": text(
        opens,
        buy("buy at 200", 200),
        buy("buy at 100", 100),
        sale(),
      ),
    }),
    {
      errors: [],
      order: ["buy at 200", "buy at 100", "sell FIFO"],
      sold: ["200"],
      bql: stock("500", "500"),
    },
    "in one file the engine books same-day lots by line, as stock does",
  );
  // The entry's detail opens on its own text, with the lot it took.
  const journal = new LedgerJournalService(
    fileMapRepoFactory({ "main.bean": main(), "lots.bean": lotsFile }) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/cross-file-lots", userId: undefined };
  const row = (await journal.getJournal(params)).data.find(
    (item) => item.narration === "sell FIFO",
  ) as unknown as { entry_hash: string } | undefined;
  const context =
    row === undefined
      ? undefined
      : await journal.getContext({ ...params, entryHash: row.entry_hash });
  deepStrictEqual(
    {
      slice: context?.slice.split("\n")[0],
      cost: (
        context?.entry as { postings?: Array<{ cost?: { number?: string } }> }
      )?.postings?.[0]?.cost?.number,
    },
    { slice: '2026-04-01 * "sell FIFO"', cost: "200" },
    "the sale's Entry Context opens its own text with the 200 USD lot (w31-routine/178)",
  );
  // w31-routine/564: no-space, indented, and recovered entry-point options/plugins
  // must survive into `__stock_order__.bean`, and date-glued/indented/recovered
  // cross-file buys must trigger stock-order rebooking across snapshot and BQL.
  const noMethodOpens = [
    "2026-01-01 open Assets:Broker QAVTI",
    "2026-01-01 open Equity:Funding USD",
    "2026-01-01 open Income:Gains USD",
  ];
  const lifoFiles = (optionLine: string, useOpens = true): FileMap => ({
    "main.bean": text(
      [optionLine, 'option "operating_currency" "USD"', 'include "b.bean"', 'include "a.bean"'],
      useOpens ? noMethodOpens : [],
      sale(),
    ),
    "b.bean": text([";", ";", ";", ";"], buy("buy at 100", 100)),
    "a.bean": text(buy("buy at 200", 200)),
  });
  deepStrictEqual(
    await book("no-space-lifo", lifoFiles('option"booking_method" "LIFO"')),
    {
      errors: [],
      order: ["buy at 200", "buy at 100", "sell FIFO"],
      sold: ["200"],
      bql: stock("500", "500"),
    },
    'no-space option"booking_method" "LIFO" is preserved by stockOrderedSource (w31-routine/564)',
  );
  for (const [label, optionLine] of [
    ["indented-lifo", '  option "booking_method" "LIFO"'],
    ["recovered-lifo", '// option "booking_method" "LIFO"'],
  ] as const) {
    const result = await book(label, lifoFiles(optionLine));
    deepStrictEqual(
      {
        hasBookError: result.errors.some(([, , message]) =>
          String(message).includes("Ambiguous lot match"),
        ),
        order: result.order,
        sold: result.sold,
        bql: result.bql,
      },
      {
        hasBookError: false,
        order: ["buy at 200", "buy at 100", "sell FIFO"],
        sold: ["200"],
        bql: stock("500", "500"),
      },
      `${label} is preserved by stockOrderedSource with no false BOOK error (w31-routine/564)`,
    );
  }
  deepStrictEqual(
    await book("no-space-plugin-auto", {
      "main.bean": text(
        [
          'option"booking_method" "FIFO"',
          'plugin"beancount.plugins.auto_accounts"',
          'option "operating_currency" "USD"',
          'include "b.bean"',
          'include "a.bean"',
        ],
        sale(),
      ),
      "b.bean": text([";", ";", ";", ";"], buy("buy at 100", 100)),
      "a.bean": text(buy("buy at 200", 200)),
    }),
    {
      errors: [],
      order: ["buy at 200", "buy at 100", "sell FIFO"],
      sold: ["200"],
      bql: stock("500", "500"),
    },
    'no-space plugin"beancount.plugins.auto_accounts" is preserved by stockOrderedSource (w31-routine/564)',
  );
  const actifsResult = await book("no-space-name-assets", {
    "main.bean": text(
      [
        'option"name_assets" "Actifs"',
        'option "booking_method" "FIFO"',
        'option "operating_currency" "USD"',
        'include "b.bean"',
        'include "a.bean"',
      ],
      noMethodOpens.map((line) => line.replaceAll("Assets:", "Actifs:")),
      sale().map((line) => line.replaceAll("Assets:", "Actifs:")),
    ),
    "b.bean": text(
      [";", ";", ";", ";"],
      buy("buy at 100", 100).map((line) => line.replaceAll("Assets:", "Actifs:")),
    ),
    "a.bean": text(
      buy("buy at 200", 200).map((line) => line.replaceAll("Assets:", "Actifs:")),
    ),
  });
  deepStrictEqual(
    actifsResult.bql,
    [
      ["Actifs:Broker", "5", { USD: "500" }],
      ["Income:Gains", "500", { USD: "500" }],
    ],
    'no-space option"name_assets" "Actifs" rebooks the stock-order FIFO lot (w31-routine/564)',
  );
  deepStrictEqual(
    await book("date-glued", {
      "main.bean": text(
        [
          'option "booking_method" "FIFO"',
          'option "operating_currency" "USD"',
          'include "b.bean"',
          'include "a.bean"',
        ],
        noMethodOpens,
        sale(),
      ),
      "b.bean": text(
        [";", ";", ";", ";"],
        buy("buy at 100", 100).map((line) =>
          line.replace("2026-03-02 *", "2026-03-02*"),
        ),
      ),
      "a.bean": text(
        buy("buy at 200", 200).map((line) =>
          line.replace("2026-03-02 *", "2026-03-02*"),
        ),
      ),
    }),
    {
      errors: [],
      order: ["buy at 200", "buy at 100", "sell FIFO"],
      sold: ["200"],
      bql: stock("500", "500"),
    },
    "date-glued cross-file buys (2026-03-02*) book the stock-order FIFO lot across snapshot and BQL (w31-routine/564)",
  );
  for (const [label, prefix] of [
    ["indented-buy", "  "],
    ["recovered-buy", "// "],
  ] as const) {
    const result = await book(label, {
      "main.bean": text(
        [
          'option "booking_method" "FIFO"',
          'option "operating_currency" "USD"',
          'include "b.bean"',
          'include "a.bean"',
        ],
        noMethodOpens,
        sale(),
      ),
      "b.bean": text(
        [";", ";", ";", ""],
        buy("buy at 100", 100).map((line, i) => (i === 0 ? `${prefix}${line}` : line)),
      ),
      "a.bean": text(buy("buy at 200", 200)),
    });
    deepStrictEqual(
      { order: result.order, sold: result.sold, bql: result.bql },
      {
        order: ["buy at 200", "buy at 100", "sell FIFO"],
        sold: ["200"],
        bql: stock("500", "500"),
      },
      `${label} cross-file buy books the stock-order FIFO lot across snapshot and BQL (w31-routine/564)`,
    );
  }
  console.log(
    "✓ same-day lots in two files are booked by line number, as stock books them (w31-routine/176, w31-routine/178, w31-routine/564)",
  );
}

/**
 * w31-routine/330: of twin pads stock pads from the last, inserts the padding after it
 * and gives it that pad's meta, so a padding leg its account refuses is
 * reported on that line. The padding followed the first twin, the one
 * reported unused, and Entry Context named it as the source. The expected
 * errors are bean-check 3.2.3's, on the same lines.
 */
async function verifyTwinPadPadding(): Promise<void> {
  const ledger = (equity: string, balance: string) =>
    [
      'option "operating_currency" "USD"',
      "",
      "2026-01-01 open Assets:Cash USD",
      `2026-01-01 open ${equity}`,
      "",
      "2026-01-04 pad Assets:Cash Equity:Open",
      "",
      "2026-01-04 pad Assets:Cash Equity:Open",
      "",
      `2026-01-11 balance Assets:Cash  ${balance}`,
      "",
    ].join("\n");
  const placed = async (source: string) =>
    (await parseLedgerFiles({ "main.bean": source }, "main.bean")).errors
      .filter(
        (error) =>
          error.code === "E2003" ||
          error.message.startsWith("Invalid currency EUR for account"),
      )
      .map((error) => `${error.line} ${error.message}`);
  deepStrictEqual(
    await placed(ledger("Equity:Open USD", "-3.80 EUR")),
    [
      "6 Unused Pad entry",
      "8 Invalid currency EUR for account 'Assets:Cash'",
      "8 Invalid currency EUR for account 'Equity:Open'",
    ],
    "a padding leg refused by its account is reported on the twin that pads",
  );

  const source = ledger("Equity:Open", "-3.80 USD");
  const { directives } = await parseLedgerFiles(
    { "main.bean": source },
    "main.bean",
  );
  const ids = buildEntryIdMap(directives);
  const at = directives.findIndex(
    (directive) => directive.type === "transaction" && directive.flag === "P",
  );
  const pads = directives
    .filter((directive) => directive.type === "pad")
    .map((pad) => ids.get(pad));
  assert(
    pads.length === 2 && ids.get(directives[at - 1]) === pads[1],
    `the padding follows the later twin (got ${JSON.stringify(
      directives.slice(at - 2, at + 1).map((directive) => ids.get(directive)),
    )})`,
  );
  const journal = new LedgerJournalService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/twin-pads", userId: undefined };
  const context = await journal.getContext({
    ...params,
    entryHash: ids.get(directives[at]) as string,
  });
  deepStrictEqual(
    {
      generatedFrom: context.generated_from,
      lineno: (context.entry.meta as { lineno?: number } | null)?.lineno,
    },
    { generatedFrom: pads[1], lineno: 8 },
    "the padding's Entry Context names the twin on line 8",
  );
  console.log(
    "✓ of twin pads the last pads: the padding follows it, names it and its refused legs are reported on its line (w31-routine/330)",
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

/**
 * The engine's `cost` column (w31-routine/163). On a reduction it reads the lot's
 * cost without its sign, so the query path refuses the bare column and names
 * `cost(position)`, which keeps the sign. The raw check turns red once the
 * engine signs the column: then `cost-column-guard.ts` can go.
 */
async function verifyCostColumnSign(): Promise<void> {
  const source = `option "operating_currency" "USD"
2026-01-01 open Assets:Broker:VTI VTI
2026-01-01 open Assets:Broker:Cash USD
2026-01-01 open Liabilities:Short VTI
2026-01-01 open Income:Gains USD
2026-01-01 open Equity:Opening USD

2026-01-02 * "Fund"
  Assets:Broker:Cash   1000.00 USD
  Equity:Opening

2026-01-05 * "Buy VTI"
  Assets:Broker:VTI    5 VTI {100.00 USD}
  Assets:Broker:Cash

2026-02-05 * "Sell VTI"
  Assets:Broker:VTI   -2 VTI {100.00 USD} @ 110.00 USD
  Assets:Broker:Cash   220.00 USD
  Income:Gains

2026-03-01 * "Short VTI"
  Liabilities:Short   -3 VTI {100.00 USD}
  Assets:Broker:Cash
`;
  const files = { "main.bean": source };
  const raw = await withLedger(files, "main.bean", (ledger) =>
    ledger.query(
      "SELECT account, cost, cost(position) WHERE number < 0 AND cost_number IS NOT NULL",
    ),
  );
  deepStrictEqual(
    JSON.stringify(raw.rows),
    JSON.stringify([
      [
        "Assets:Broker:VTI",
        { number: "200.00", currency: "USD" },
        { number: "-200.00", currency: "USD" },
      ],
      [
        "Liabilities:Short",
        { number: "300.00", currency: "USD" },
        { number: "-300.00", currency: "USD" },
      ],
    ]),
    "the raw engine still reads a reduction's and a short's cost column without its sign, so the cost column guard is load-bearing",
  );
  const service = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const shell = (query: string) =>
    service.queryShell({ ledgerId: "synthetic/cost", userId: undefined, query });
  for (const query of [
    "SELECT date, number, cost, cost(position), weight WHERE account = 'Assets:Broker:VTI'",
    "SELECT sum(cost), sum(cost(position)) WHERE account = 'Assets:Broker:VTI'",
    "SELECT account, sum(cost) GROUP BY account",
    "SELECT Cost WHERE number < 0",
    "SELECT sum(cost) AS cost GROUP BY account",
  ]) {
    await rejects(
      shell(query),
      (error: Error) =>
        error instanceof BadUserInputError &&
        error.message.includes("The `cost` column is not supported") &&
        error.message.includes("Use cost(position)"),
      `the query path refuses ${query}`,
    );
  }
  const signed = await shell(
    "SELECT account, sum(cost(position)), sum(weight) WHERE cost_number IS NOT NULL GROUP BY account ORDER BY account",
  );
  deepStrictEqual(
    signed.table?.rows,
    [
      ["Assets:Broker:VTI", { USD: "300.00" }, { USD: "300.00" }],
      ["Liabilities:Short", { USD: "-300.00" }, { USD: "-300.00" }],
    ],
    "cost(position) keeps a reduction's and a short's sign",
  );
  const aliased = await shell(
    "SELECT -number * cost_number AS cost WHERE number < 0 AND cost_number IS NOT NULL ORDER BY cost",
  );
  deepStrictEqual(
    aliased.table?.rows,
    [["200.00"], ["300.00"]],
    "an alias named cost still answers, and ORDER BY reads it",
  );
  const atCost = await shell("BALANCES AT cost WHERE account ~ 'VTI'");
  deepStrictEqual(
    atCost.table?.rows,
    [["Assets:Broker:VTI", { USD: "300.00" }]],
    "BALANCES AT cost still answers",
  );
  console.log(
    "✓ the bare cost column is refused (the engine drops a reduction's sign); cost(position), an alias named cost and AT cost answer",
  );
}

/**
 * The engine's `cost_label` (w31-routine/209) reads NULL on a posting held without a
 * cost, where stock reads `''`, so the query path runs `STOCK_COST_LABEL` in
 * its place (`cost-label-column.ts`). The BQL oracle pins the answers against
 * stock; this raw check turns red once the engine reads `''` itself: then the
 * rewrite can go.
 */
async function verifyCostLabelWithoutCost(): Promise<void> {
  const files = {
    "main.bean": readFileSync(
      join(__dirname, "bql-oracle", "fixtures", "cost-label.bean"),
      "utf8",
    ),
  };
  const query =
    "SELECT date, account, cost_label WHERE account = 'Assets:Broker' OR date = 2026-01-02 ORDER BY date, account";
  const raw = await withLedger(files, "main.bean", (ledger) =>
    ledger.query(query),
  );
  deepStrictEqual(
    JSON.stringify(raw.rows),
    JSON.stringify([
      ["2026-01-02", "Assets:Cash", null],
      ["2026-01-02", "Equity:Opening", null],
      ["2026-01-03", "Assets:Broker", "grant-1"],
      ["2026-01-04", "Assets:Broker", null],
      ["2026-01-05", "Assets:Broker", "grant-1"],
    ]),
    "the raw engine still reads cost_label NULL without a cost, so the cost_label rewrite is load-bearing",
  );
  const piped = await queryLedgerFiles(files, "main.bean", query);
  deepStrictEqual(
    JSON.stringify(piped.rows.map((row) => Object.values(row))),
    JSON.stringify([
      ["2026-01-02", "Assets:Cash", ""],
      ["2026-01-02", "Equity:Opening", ""],
      ["2026-01-03", "Assets:Broker", "grant-1"],
      ["2026-01-04", "Assets:Broker", null],
      ["2026-01-05", "Assets:Broker", "grant-1"],
    ]),
    "the query path reads cost_label '' without a cost and NULL on a lot without a label",
  );
  console.log(
    "✓ cost_label reads '' on a posting held without a cost and NULL on an unlabelled lot, as stock (w31-routine/209)",
  );

  // w31-routine/495: even when `cost_label` is aliased in SELECT (bare
  // `SELECT cost_label` or explicit `AS cost_label`), rustledger resolves
  // `cost_label` inside HAVING function calls and compound GROUP BY / ORDER BY
  // expressions to the raw table column (NULL on uncosted postings), not the
  // SELECT alias.
  const rawHaving = await withLedger(files, "main.bean", (ledger) =>
    ledger.query(
      `SELECT ${STOCK_COST_LABEL} AS cost_label, count(*) FROM postings GROUP BY cost_label HAVING max(cost_label) = ''`,
    ),
  );
  deepStrictEqual(
    rawHaving.rows,
    [],
    "raw engine still resolves HAVING max(cost_label) to raw NULL rather than the SELECT alias",
  );

  const queryRows = async (q: string) => {
    const result = await queryLedgerFiles(files, "main.bean", q);
    deepStrictEqual(result.errors, [], `unexpected errors for ${q}`);
    return result.rows.map((row) => Object.values(row));
  };
  deepStrictEqual(
    JSON.stringify(
      await queryRows(
        "SELECT cost_label, count(*) FROM postings GROUP BY cost_label ORDER BY cost_label",
      ),
    ),
    JSON.stringify([
      [null, 1],
      ["", 8],
      ["grant-1", 2],
    ]),
    "bare GROUP BY / ORDER BY cost_label keeps all three groups",
  );
  deepStrictEqual(
    JSON.stringify(
      await queryRows(
        "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING max(cost_label) = ''",
      ),
    ),
    JSON.stringify([["", 8]]),
    "HAVING max(cost_label) = '' returns the uncosted group",
  );
  deepStrictEqual(
    JSON.stringify(
      await queryRows(
        "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING first(cost_label) = ''",
      ),
    ),
    JSON.stringify([["", 8]]),
    "HAVING first(cost_label) = '' returns the uncosted group",
  );
  deepStrictEqual(
    JSON.stringify(
      await queryRows(
        "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING first(cost_label) IS NULL",
      ),
    ),
    JSON.stringify([[null, 1]]),
    "HAVING first(cost_label) IS NULL matches only the unlabelled lot",
  );
  deepStrictEqual(
    JSON.stringify(
      await queryRows(
        "SELECT upper(cost_label) AS cost_label, count(*) FROM postings GROUP BY upper(cost_label) ORDER BY cost_label",
      ),
    ),
    JSON.stringify([
      [null, 1],
      ["", 8],
      ["GRANT-1", 2],
    ]),
    "GROUP BY upper(cost_label) separates NULL and '' when AS cost_label is declared",
  );
  deepStrictEqual(
    JSON.stringify(
      await queryRows(
        "SELECT narration AS cost_label, count(*) FROM postings GROUP BY cost_label HAVING max(cost_label) = '' ORDER BY cost_label",
      ),
    ),
    JSON.stringify([
      ["Buy without a label", 2],
      ["Convert", 2],
      ["Fund", 2],
    ]),
    "HAVING max(cost_label) = '' reads stock cost_label even with narration AS cost_label",
  );
  deepStrictEqual(
    JSON.stringify(
      await queryRows(
        "SELECT narration AS cost_label, count(*) FROM postings GROUP BY cost_label HAVING cost_label = 'Fund'",
      ),
    ),
    JSON.stringify([["Fund", 2]]),
    "non-call HAVING cost_label keeps reading the user's AS cost_label alias",
  );
  deepStrictEqual(
    JSON.stringify(
      await queryRows(
        "SELECT cost_label, max(cost_label) FROM postings GROUP BY cost_label ORDER BY max(cost_label)",
      ),
    ),
    JSON.stringify([
      [null, null],
      ["", ""],
      ["grant-1", "grant-1"],
    ]),
    "grouped ORDER BY max(cost_label) matches the rewritten SELECT item",
  );
  deepStrictEqual(
    JSON.stringify(
      await queryRows(
        "SELECT cost_label, count(*) FROM postings GROUP BY cost_label ORDER BY (cost_label) DESC",
      ),
    ),
    JSON.stringify([
      ["grant-1", 2],
      ["", 8],
      [null, 1],
    ]),
    "parenthesized ORDER BY (cost_label) DESC keeps reading the SELECT alias",
  );

  // Exact repro fixture from w31-routine/495 through LedgerShellService.
  const reproSource = [
    "2026-01-01 open Assets:Broker QAAPPL",
    "2026-01-01 open Assets:Bank:Checking USD",
    '2026-01-04 * "QaCarol" "CostNoLabel"',
    "  Assets:Broker 2 QAAPPL {10.00 USD}",
    "  Assets:Bank:Checking -20.00 USD",
    '2026-01-05 * "QaDave" "CostWithLabel"',
    '  Assets:Broker 1 QAAPPL {10.00 USD, "lot-a"}',
    "  Assets:Bank:Checking -10.00 USD",
    "",
  ].join("\n");
  const shell = new LedgerShellService(
    singleFileRepoFactory(reproSource) as never,
    {} as never,
  );
  const shellParams = {
    ledgerId: "synthetic/cost-label-compound-clauses",
    userId: undefined,
  };
  const shellRows = async (q: string) =>
    (await shell.queryShell({ ...shellParams, query: q })).table?.rows;
  deepStrictEqual(
    await shellRows(
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label ORDER BY cost_label",
    ),
    [
      [null, 1],
      ["", 2],
      ["lot-a", 1],
    ],
    "shell control GROUP BY / ORDER BY cost_label",
  );
  deepStrictEqual(
    await shellRows(
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING max(cost_label) = ''",
    ),
    [["", 2]],
    "shell HAVING max(cost_label) = ''",
  );
  deepStrictEqual(
    await shellRows(
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING first(cost_label) = ''",
    ),
    [["", 2]],
    "shell HAVING first(cost_label) = ''",
  );
  const expectedOrdered = [
    ["QaCarol", "Assets:Broker", null],
    ["QaCarol", "Assets:Bank:Checking", ""],
    ["QaDave", "Assets:Bank:Checking", ""],
    ["QaDave", "Assets:Broker", "lot-a"],
  ];
  deepStrictEqual(
    await shellRows(
      "SELECT payee, account, cost_label FROM postings WHERE payee ~ '^Qa(Carol|Dave)' ORDER BY upper(cost_label), payee, account",
    ),
    expectedOrdered,
    "shell ORDER BY upper(cost_label) sorts NULL lot before '' rows and labelled lots",
  );
  deepStrictEqual(
    await shellRows(
      "SELECT payee, account, cost_label FROM postings WHERE payee ~ '^Qa(Carol|Dave)' ORDER BY cost_label, payee, account",
    ),
    expectedOrdered,
    "shell bare ORDER BY cost_label control",
  );
  console.log(
    "✓ compound HAVING, ORDER BY and GROUP BY cost_label expressions rewrite while bare aliases stay intact (w31-routine/495)",
  );
}

/**
 * The engine keys a group by a number's written places and a position by its
 * units alone (w31-routine/235), where stock compares values: `4.5` and `4.50` group
 * together, and lots of one size at different costs stay apart. The query
 * path groups by keys that read as stock compares them
 * (`stock-group-keys.ts`), and the BQL oracle pins the answers against stock.
 * Since 0.25 the engine keys a number by value (w6/m14); amounts, `DISTINCT`
 * and positions still key as 0.24 did. This raw check turns red once the
 * engine keys any of them as stock does, and that part of the rewrite can go.
 */
async function verifyStockGroupKeys(): Promise<void> {
  const files = {
    "main.bean": readFileSync(
      join(__dirname, "bql-oracle", "fixtures", "group-keys.bean"),
      "utf8",
    ),
  };
  const coffee = "account = 'Expenses:Food:Coffee' AND number > 4";
  const queries = {
    number: `SELECT number, count(*) AS n WHERE ${coffee} GROUP BY number`,
    amount: `SELECT units(position) AS u, count(*) AS n WHERE ${coffee} GROUP BY u`,
    distinct: `SELECT DISTINCT number WHERE ${coffee}`,
    position:
      "SELECT position, count(*) AS n WHERE account = 'Assets:Broker' AND number = 5 GROUP BY position",
  };
  const raw = await withLedger(files, "main.bean", (ledger) =>
    Object.fromEntries(
      Object.entries(queries).map(([key, query]) => [
        key,
        ledger.query(query).rows.length,
      ]),
    ),
  );
  deepStrictEqual(
    raw,
    { number: 1, amount: 3, distinct: 3, position: 1 },
    "the raw engine still keys amounts and DISTINCT numbers 4.5, 4.50 and 4.500 apart and two lots of 5 QAPX together, so the group-key rewrite is load-bearing",
  );
  const piped: Record<string, unknown> = {};
  for (const [key, query] of Object.entries(queries)) {
    piped[key] = (
      await queryLedgerFilesResult(files, "main.bean", query)
    ).rows;
  }
  deepStrictEqual(
    JSON.parse(JSON.stringify(piped)),
    {
      number: [["4.5", 3]],
      amount: [[{ number: "4.5", currency: "USD" }, 3]],
      distinct: [["4.5"]],
      position: [
        [
          {
            units: { number: "5", currency: "QAPX" },
            cost: { number: "10", currency: "USD", date: "2026-08-30" },
          },
          1,
        ],
        [
          {
            units: { number: "5", currency: "QAPX" },
            cost: { number: "20", currency: "USD", date: "2026-08-30" },
          },
          1,
        ],
      ],
    },
    "the query path groups numerically equal numbers and amounts together and lots apart by cost, as stock",
  );
  console.log(
    "✓ GROUP BY and DISTINCT key numbers by value and positions by units and cost, as stock (w31-routine/235)",
  );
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
 * The engine orders an amount and a position by the number alone (w31-routine/353),
 * where stock orders an amount by currency, then number, and a position by
 * its ranked currency, its cost and its units. The query path orders those
 * keys by their parts (`withStockOrderKeys` in `stock-group-keys.ts`), and the
 * BQL oracle pins the answers against stock (`order-keys-*`). Since 0.25
 * (upstream #2446) the engine orders an amount as stock does (w6/m14), and
 * the amount keys are redundant; it ranks a position's other currencies by
 * name where stock ranks them by length, so the position keys answer as stock
 * still. This raw check turns red once the engine orders positions otherwise.
 */
async function verifyStockOrderKeys(): Promise<void> {
  const files = {
    "main.bean": readFileSync(
      join(__dirname, "bql-oracle", "fixtures", "order-keys.bean"),
      "utf8",
    ),
  };
  const queries = {
    amount:
      "SELECT payee, units(position) AS amount WHERE account = 'Expenses:Qa:Travel' ORDER BY amount DESC",
    position:
      "SELECT currency, number WHERE account = 'Assets:Broker' ORDER BY position",
  };
  const columns = (rows: unknown[][], at: number[]) =>
    JSON.parse(JSON.stringify(rows.map((row) => at.map((i) => row[i]))));
  const raw = await withLedger(files, "main.bean", (ledger) => ({
    amount: columns(ledger.query(queries.amount).rows, [0]),
    position: columns(ledger.query(queries.position).rows, [0, 1]),
  }));
  deepStrictEqual(
    raw,
    {
      amount: [["Cafe"], ["Broker"], ["Hotel"]],
      position: [
        ["GLD", "3"],
        ["VHT", "4"],
        ["VHT", "2"],
      ],
    },
    "the raw engine orders amounts as stock and positions by currency name, so the ORDER BY position keys are load-bearing (w6/m14)",
  );
  const piped: Record<string, unknown> = {};
  for (const [key, query] of Object.entries(queries)) {
    const { rows } = await queryLedgerFilesResult(files, "main.bean", query);
    piped[key] = columns(rows, key === "amount" ? [0] : [0, 1]);
  }
  deepStrictEqual(
    piped,
    {
      amount: [["Cafe"], ["Broker"], ["Hotel"]],
      position: [
        ["VHT", "4"],
        ["GLD", "3"],
        ["VHT", "2"],
      ],
    },
    "the query path orders amounts by currency, then number, and lots of one-length commodities by cost, as stock",
  );
  // w31-routine/497: SELECT DISTINCT rewritten as GROUP BY by
  // withStockGroupKeys must still order amounts and positions as stock does
  // (without leaking hidden sort-key columns) while keeping trailing-zero
  // deduplication intact.
  const distinctFixture = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD, EUR",
      "2026-01-01 open Expenses:Food USD, EUR",
      "2026-01-01 open Expenses:Travel USD, EUR",
      '2026-01-02 * "Hotel"',
      "  Expenses:Food  300.00 EUR",
      "  Assets:Cash   -300.00 EUR",
      '2026-01-03 * "Coffee"',
      "  Expenses:Food   10.00 USD",
      "  Assets:Cash    -10.00 USD",
      '2026-01-04 * "Coffee duplicate scale"',
      "  Expenses:Food   10.0 USD",
      "  Assets:Cash    -10.0 USD",
      '2026-01-05 * "Flight"',
      "  Expenses:Travel  300.00 USD",
      "  Assets:Cash     -300.00 USD",
      '2026-01-06 * "Flight duplicate scale"',
      "  Expenses:Travel  300.0 USD",
      "  Assets:Cash     -300.0 USD",
      '2026-01-07 * "Metro"',
      "  Expenses:Travel   10.00 EUR",
      "  Assets:Cash      -10.00 EUR",
      "",
    ].join("\n"),
  };
  const distinctUnits = await queryLedgerFilesResult(
    distinctFixture,
    "main.bean",
    "SELECT DISTINCT units(position) WHERE account = 'Expenses:Food' ORDER BY units(position) DESC",
  );
  const distinctWeight = await queryLedgerFilesResult(
    distinctFixture,
    "main.bean",
    "SELECT DISTINCT weight WHERE account = 'Expenses:Food' ORDER BY weight DESC",
  );
  const distinctPosition = await queryLedgerFilesResult(
    distinctFixture,
    "main.bean",
    "SELECT DISTINCT position WHERE account = 'Expenses:Travel' ORDER BY position DESC",
  );
  const distinctBrokerLots = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT DISTINCT position WHERE account = 'Assets:Broker' ORDER BY position DESC",
  );
  deepStrictEqual(
    JSON.parse(
      JSON.stringify({
        unitsCols: distinctUnits.columns,
        unitsRows: distinctUnits.rows,
        weightCols: distinctWeight.columns,
        weightRows: distinctWeight.rows,
        positionCols: distinctPosition.columns,
        positionRows: distinctPosition.rows,
        brokerCols: distinctBrokerLots.columns,
        brokerRows: distinctBrokerLots.rows,
      }),
    ),
    {
      unitsCols: ["units(position)"],
      unitsRows: [
        [{ number: "10.00", currency: "USD" }],
        [{ number: "300.00", currency: "EUR" }],
      ],
      weightCols: ["weight"],
      weightRows: [
        [{ number: "10.00", currency: "USD" }],
        [{ number: "300.00", currency: "EUR" }],
      ],
      positionCols: ["position"],
      positionRows: [
        [{ units: { number: "10.00", currency: "EUR" } }],
        [{ units: { number: "300.00", currency: "USD" } }],
      ],
      brokerCols: ["position"],
      brokerRows: [
        [
          {
            units: { number: "2", currency: "VHT" },
            cost: { number: "12.00", currency: "USD", date: "2026-09-05" },
          },
        ],
        [
          {
            units: { number: "3", currency: "GLD" },
            cost: { number: "11.00", currency: "USD", date: "2026-09-05" },
          },
        ],
        [
          {
            units: { number: "4", currency: "VHT" },
            cost: { number: "10.00", currency: "USD", date: "2026-09-06" },
          },
        ],
      ],
    },
    "SELECT DISTINCT ordered by units(position), weight or position preserves stock order and trailing-zero deduplication without leaking hidden columns (w31-routine/497)",
  );
  // w6/056: an amount or position key beside a column named like a function
  // of its sort keys, and a DISTINCT number ordered by its own expression.
  const besideCurrency = {
    "main.bean": [
      "2025-01-01 open Assets:Cash",
      "2025-01-01 open Assets:Inv",
      "2025-01-01 open Expenses:Food",
      '2025-01-02 * "Buy"',
      "  Assets:Inv  1 ACME {50.00 USD}",
      "  Assets:Cash",
      '2025-01-03 * "Hotel"',
      "  Expenses:Food  20.00 EUR",
      "  Assets:Cash",
      '2025-01-04 * "Coffee"',
      "  Expenses:Food  3.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n"),
  };
  const writtenPlaces = {
    "main.bean": [
      "2025-01-01 open Assets:Cash",
      "2025-01-01 open Expenses:Food",
      '2025-01-02 * "Tea"',
      "  Expenses:Food  2 USD",
      "  Assets:Cash",
      '2025-01-03 * "Tea"',
      "  Expenses:Food  2.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n"),
  };
  const firstCells = (rows: unknown[][]) => rows.map(([cell]) => String(cell));
  // Every key ranks the six postings by currency, then number.
  const byWeight = ["EUR", "EUR", "USD", "USD", "USD", "ACME"];
  const byUnits = ["ACME", "EUR", "EUR", "USD", "USD", "USD"];
  const byPosition = ["USD", "USD", "USD", "EUR", "EUR", "ACME"];
  const accounts = {
    weight: ["Cash", "Food", "Cash", "Cash", "Food", "Inv"],
    "units(position)": ["Inv", "Cash", "Food", "Cash", "Cash", "Food"],
    "cost(position)": ["Cash", "Food", "Cash", "Cash", "Food", "Inv"],
    position: ["Cash", "Cash", "Food", "Cash", "Food", "Inv"],
  };
  const besideCases: [string, string[], string[]][] = [
    ["weight", byWeight, accounts.weight],
    ["cost(position)", byWeight, accounts["cost(position)"]],
    ["units(position)", byUnits, accounts["units(position)"]],
    ["position", byPosition, accounts.position],
  ];
  for (const [key, currencies, names] of besideCases) {
    for (const [item, wanted] of [
      ["currency", currencies],
      ["leaf(account) AS currency", names],
    ] as const) {
      for (const [suffix, expected] of [
        ["", wanted],
        [" DESC", [...wanted].reverse()],
        [" DESC LIMIT 1", [...wanted].reverse().slice(0, 1)],
      ] as const) {
        for (const list of [item, `${item}, ${key}`]) {
          const query = `SELECT ${list} ORDER BY ${key}${suffix}`;
          const { rows } = await queryLedgerFilesResult(
            besideCurrency,
            "main.bean",
            query,
          );
          deepStrictEqual(firstCells(rows), expected, `${query} (w6/056)`);
        }
      }
    }
  }
  for (const [suffix, expected] of [
    ["", ["-2", "2"]],
    [" DESC", ["2", "-2"]],
    [" DESC LIMIT 1", ["2"]],
  ] as const) {
    const query = `SELECT DISTINCT neg(number) AS m ORDER BY neg(number)${suffix}`;
    const { rows } = await queryLedgerFilesResult(
      writtenPlaces,
      "main.bean",
      query,
    );
    deepStrictEqual(firstCells(rows), expected, `${query} (w6/056)`);
  }
  const bareCall = await withLedger(besideCurrency, "main.bean", (ledger) =>
    firstCells(
      ledger.query(
        "SELECT currency ORDER BY currency(weight) DESC, number(weight) DESC",
      ).rows,
    ),
  );
  deepStrictEqual(
    bareCall,
    ["USD", "USD", "USD", "EUR", "EUR", "ACME"],
    "the raw engine still reads a bare currency(weight) key as the selected currency column, so call-order-keys.ts and the parentheses withStockOrderKeys writes are load-bearing (w6/056)",
  );
  console.log(
    "✓ ORDER BY orders amounts by currency, then number, and positions by stock's sort key, SELECT DISTINCT included (w31-routine/353, w31-routine/497)",
  );
}

/**
 * 0.24 filled `accounts` on `#entries` for a transaction only (w31-routine/249),
 * where stock also lists the account of an open, close, balance, note and
 * document, and the query path read those from the parsed ledger. Since 0.25
 * the engine fills the column itself and the rewrite is gone (w6/m14). The
 * BQL oracle pins the answers against stock; this checks two files written
 * out of date order.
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
 * column as stock does and the rewrite is gone (w6/m14). The BQL oracle pins
 * the answers against stock.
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
 * (w6/m14). The BQL oracle pins the answers against stock.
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
 * (w31-routine/631, w6/m14). The BQL oracle pins both against stock.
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
 * The engine computes integer `+ - *` as a whole decimal, which its
 * `substr()`, `round()` and `root()` refuse, and refuses a negative `root()`
 * count, where stock answers both (w31-routine/641). The query path runs the
 * computed argument inside `int(…)` and a literal negative count as the
 * engine's own `parent()` calls (`stock-integer-arguments.ts`), and the BQL
 * oracle pins the answers against stock. The raw checks turn red once the
 * engine reads either itself, and the rewrite can go then; they also pin the
 * words `ENGINE_GAPS` matches, and the `parent()` edges the chain relies on.
 */
async function verifyStockIntegerArguments(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:US:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      '2026-01-02 * "Buying groceries"',
      "  Expenses:Food  4.555 USD",
      "  Assets:US:Cash",
      "",
    ].join("\n"),
  };
  const refusals = {
    substr: "SELECT substr(narration, 0, length(narration) - 3)",
    round: "SELECT round(number, 3 - 1)",
    root: "SELECT root(account, 1 + 1)",
    negative: "SELECT root(account, -1)",
  };
  const raw = await withLedger(files, "main.bean", (ledger) => ({
    messages: Object.values(refusals).map(
      (query) => ledger.query(query).errors[0]?.message,
    ),
    edges: ledger.query(
      "SELECT parent('A::B'), parent('A:'), parent(':'), parent('A'), parent(''), grep('^', ''), grep('^', payee) LIMIT 1",
    ).rows,
  }));
  deepStrictEqual(
    raw.messages,
    [
      "Query execution error: type error: SUBSTR expects (string, int, [int])",
      "Query execution error: type error: ROUND second arg must be integer",
      "Query execution error: type error: ROOT second arg must be integer",
      "Query execution error: type error: ROOT second arg must be a non-negative integer, got -1",
    ],
    "the raw engine no longer refuses a computed integer argument or a negative root() count with these words, so the integer argument rewrite and its ENGINE_GAPS hints may be removable",
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify(raw.edges)),
    [["A:", "A", "", null, null, "", null]],
    "the raw engine's parent() and grep('^', …) still read the edges a negative root() count runs on",
  );
  const piped = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT substr(narration, 0, length(narration) - 3) AS s, round(number, 3 - 1) AS r, root(account, 1 + 1) AS t, root(account, -1) AS u, root(payee, -1) AS v ORDER BY t",
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify([piped.errors, piped.rows])),
    [
      [],
      [
        ["Buying grocer", "-4.56", "Assets:US", "Assets:US", null],
        ["Buying grocer", "4.56", "Expenses:Food", "Expenses", null],
      ],
    ],
    "the query path reads computed integer arguments and a negative root() count as stock does",
  );
  console.log(
    "✓ substr(), round() and root() read a computed integer argument and root() a negative count, as stock (w31-routine/641)",
  );
}

/**
 * The engine reads a negative `splitcomp()` index as 0 and looks `getprice()`
 * currencies up as written, where stock counts from the end and upper-cases
 * both (w6/050). The query path runs the first as `leaf(parent(…))` or refuses
 * it (`stock-splitcomp.ts`) and the second in upper case
 * (`stock-getprice-case.ts`); the BQL oracle pins the answers against stock.
 * The raw checks turn red once the engine reads either as stock, and that
 * rewrite can go then; they also pin the edges the rewrites rely on.
 */
async function verifyStockSplitcompAndGetpriceCase(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:US:Cash EUR",
      "2026-01-01 open Equity:Opening EUR",
      "2026-01-01 price EUR 1.10 USD",
      '2026-01-02 * "Opening"',
      '  cur: "eur"',
      "  Assets:US:Cash  10 EUR",
      "  Equity:Opening",
      "",
    ].join("\n"),
  };
  const raw = await withLedger(files, "main.bean", (ledger) => {
    const row = (items: string) =>
      ledger.query(`SELECT ${items} WHERE account ~ 'Cash'`).rows[0];
    return {
      split: row("splitcomp(account, ':', -1), splitcomp(account, ':', 0 - 1)"),
      price: row("getprice('eur', 'USD'), getprice('EUR', 'usd')"),
      edges: row(
        "leaf(''), leaf(':'), leaf(parent(':')), leaf(parent('A:')), leaf(parent('A')), upper(entry_meta('cur')), upper(entry_meta('none'))",
      ),
    };
  });
  deepStrictEqual(
    raw.split,
    ["Assets", "Assets"],
    "the raw engine no longer reads a negative splitcomp() index as 0, so the splitcomp() rewrite and refusal may be removable",
  );
  deepStrictEqual(
    raw.price,
    [null, null],
    "the raw engine no longer reads getprice() of lowercase currencies as NULL, so the getprice() case rewrite may be removable",
  );
  deepStrictEqual(
    raw.edges,
    ["", "", "", "A", null, "EUR", null],
    "the raw engine's leaf(), parent() and upper() still read the edges the splitcomp() and getprice() rewrites run on",
  );
  const piped = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT splitcomp(account, ':', -1) AS a, splitcomp(account, ':', -4) AS b, getprice('eur', 'usd') AS p, getprice(entry_meta('cur'), 'usd') AS q, getprice(entry_meta('none'), 'usd') AS n WHERE account ~ 'Cash'",
  );
  deepStrictEqual(
    [piped.errors, piped.rows],
    [[], [["Cash", null, "1.10", "1.10", null]]],
    "the query path counts splitcomp() components from the end and reads getprice() currencies in any case",
  );
  const shell = new LedgerShellService(
    singleFileRepoFactory(files["main.bean"]) as never,
    {} as never,
  );
  await rejects(
    shell.queryShell({
      ledgerId: "synthetic/splitcomp-index",
      userId: undefined,
      query: "SELECT splitcomp(narration, ',', -1)",
    }),
    (error: Error) =>
      error instanceof BadUserInputError &&
      error.message.includes("Use leaf(x)"),
    "a negative splitcomp() index the query path cannot answer is refused with BAD_USER_INPUT naming leaf()",
  );
  console.log(
    "✓ splitcomp() counts from the end or is refused, and getprice() reads currencies in any case, as stock (w6/050)",
  );
}

/**
 * The engine reads a NULL date given to `getprice()` or `convert()` as the
 * latest price, where stock answers NULL (w31-routine/643). The query path
 * runs each such call inside `possign(…, str(<date>))`, NULL for a NULL date
 * and the value itself otherwise, and checks a `convert()` of an inventory
 * after the query with its date inside `date(coalesce(<date>, '…'))`
 * (`stock-null-price-dates.ts`); the BQL oracle pins the answers against
 * stock. The raw checks turn red once the engine answers NULL itself, and
 * the rewrite can go then; they also pin the edges the rewrite and the check
 * rely on.
 */
async function verifyStockNullPriceDates(): Promise<void> {
  const files = {
    "main.bean": [
      'option "operating_currency" "USD"',
      "2025-01-01 open Assets:Cash USD",
      "2025-01-01 open Assets:Savings EUR",
      "2025-01-01 open Equity:Opening",
      "2025-01-01 price EUR 1.10 USD",
      "2026-01-01 price EUR 1.20 USD",
      '2025-01-02 * "Opening"',
      "  Assets:Savings  2000.00 EUR",
      "  Assets:Cash  100.00 USD",
      "  Equity:Opening",
      "",
    ].join("\n"),
  };
  const raw = await withLedger(files, "main.bean", (ledger) => ({
    latest: ledger.query(
      "SELECT getprice('EUR', 'USD', cost_date), getprice('USD', 'USD', cost_date), convert(units(position), 'USD', cost_date) WHERE account = 'Assets:Savings'",
    ).rows,
    edges: ledger.query(
      "SELECT str(cost_date), possign(number, str(cost_date)), possign(number, str(date)), possign(units(position), str(date)) WHERE account = 'Assets:Savings'",
    ).rows,
    refusal: ledger.query(
      "SELECT date(coalesce(cost_date, 'NULL price date')) WHERE account = 'Assets:Savings'",
    ).errors[0]?.message,
  }));
  deepStrictEqual(
    JSON.parse(JSON.stringify(raw.latest)),
    [["1.20", "1", { number: "2400.0000", currency: "USD" }]],
    "the raw engine no longer reads a NULL getprice() or convert() date as the latest price, so the NULL price date rewrite may be removable",
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify(raw.edges)),
    [[null, null, "2000.00", { number: "2000.00", currency: "EUR" }]],
    "the raw engine's str() and possign() still read the edges the NULL price date rewrite runs on",
  );
  deepStrictEqual(
    raw.refusal,
    "Query execution error: type error: DATE: cannot parse 'NULL price date' as date",
    "the raw engine's date() still refuses the text the NULL convert() date check gives a NULL date",
  );
  const piped = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT getprice('EUR', 'USD', cost_date) AS g, getprice(currency, 'USD', cost_date) AS h, convert(units(position), 'USD', cost_date) AS c, getprice('EUR', 'USD', date) AS d WHERE account = 'Assets:Savings'",
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify([piped.errors, piped.rows])),
    [[], [[null, null, null, "1.10"]]],
    "the query path reads a NULL getprice() and convert() date as stock does",
  );
  const checked = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT convert(sum(position), 'USD', max(cost_date)) AS c WHERE account = 'Assets:Savings'",
  );
  assert(
    /A date given to convert\(\) reads NULL on a row it converts \(max\(cost_date\)\)/.test(
      checked.errors[0]?.message ?? "",
    ),
    `the query path no longer refuses convert() of an inventory at a NULL date: ${JSON.stringify(checked)}`,
  );
  console.log(
    "✓ getprice() and convert() read a NULL date as stock, or refuse it for an inventory (w31-routine/643)",
  );
}

/**
 * The engine refuses a unary minus of NULL, where stock reads NULL
 * (w31-routine/651). The query path runs a text it refuses for that again
 * with each minus as `neg()` (`stock-null-negation.ts`); the BQL oracle pins
 * the answers against stock. The raw checks turn red once the engine reads
 * a minus of NULL as NULL itself, and the retry can go then; they also pin
 * the words the retry matches, in the row and the HAVING evaluator, and the
 * `neg()` it relies on: NULL for a NULL, the value's own type otherwise.
 */
async function verifyStockNullNegation(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Equity:Opening",
      '2026-01-02 * "Buy"',
      "  Assets:Broker  2 QAVT {100.00 USD}",
      "  Assets:Cash  -200.00 USD",
      '2026-01-03 * "Fund"',
      "  Assets:Cash  0.00 USD",
      "  Equity:Opening",
      "",
    ].join("\n"),
  };
  const raw = await withLedger(files, "main.bean", (ledger) => ({
    row: ledger.query("SELECT -cost_number").errors[0]?.message,
    having: ledger.query(
      "SELECT account, count(*) GROUP BY account HAVING -max(cost_number) < 0",
    ).errors[0]?.message,
    neg: ledger.query(
      "SELECT neg(cost_number), neg(year), -year, neg(number), -number ORDER BY date, account",
    ).rows,
  }));
  deepStrictEqual(
    [raw.row, raw.having],
    [
      "Query execution error: type error: negation requires numeric value",
      "Query execution error: type error: Cannot negate non-numeric value",
    ],
    "the raw engine no longer refuses a minus of NULL with the words the retry matches, so the NULL negation retry may be removable",
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify(raw.neg)),
    [
      ["-100.00", -2026, -2026, "-2", "-2"],
      [null, -2026, -2026, "200.00", "200.00"],
      [null, -2026, -2026, "-0.00", "-0.00"],
    ],
    "the raw engine's neg() no longer reads NULL as NULL and each number as its minus does",
  );
  const piped = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT account, -cost_number AS n, -max(cost_number) AS m WHERE -cost_number < 0 OR cost_number IS NULL GROUP BY account, n HAVING -max(cost_number) < 0 OR max(cost_number) IS NULL ORDER BY account",
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify([piped.errors, piped.columns, piped.rows])),
    [
      [],
      ["account", "n", "m"],
      [
        ["Assets:Broker", "-100.00", "-100.00"],
        ["Assets:Cash", null, null],
      ],
    ],
    "the query path reads a minus of NULL as stock does",
  );
  console.log("✓ a minus of NULL reads NULL as stock (w31-routine/651)");
}

/**
 * The engine's `sum()` of a group whose values are all NULL reads NULL, where
 * stock reads its type's zero: `0`, or an empty inventory for amounts
 * (w31-routine/652). The query path runs each such sum as
 * `coalesce(sum(x), <zero>)` (`stock-null-sums.ts`); the BQL oracle pins the
 * answers against stock. The raw check turns red once the engine reads the
 * zero itself, and the rewrite can go then; it also pins the zeros the
 * rewrite relies on: `0` and an empty inventory over rows, NULL over none.
 */
async function verifyStockNullSums(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Equity:Opening",
      '2026-01-02 * "Buy"',
      "  Assets:Broker  2 QAVT {100.00 USD}",
      "  Assets:Cash  -200.00 USD",
      '2026-01-03 * "Fund"',
      "  Assets:Cash  200.00 USD",
      "  Equity:Opening",
      "",
    ].join("\n"),
  };
  const raw = await withLedger(files, "main.bean", (ledger) => ({
    sums: ledger.query(
      "SELECT account, sum(cost_number), sum(price) GROUP BY account ORDER BY account",
    ).rows,
    zeros: ledger.query(
      "SELECT account, sum(0), sum(convert(0.0, 'USD')) GROUP BY account ORDER BY account",
    ).rows,
    none: ledger.query(
      "SELECT sum(0), sum(convert(0.0, 'USD')) FROM postings WHERE account = 'Nope'",
    ).rows,
  }));
  deepStrictEqual(
    JSON.parse(JSON.stringify(raw.sums)),
    [
      ["Assets:Broker", "100.00", null],
      ["Assets:Cash", null, null],
      ["Equity:Opening", null, null],
    ],
    "the raw engine no longer reads NULL for a sum() of NULLs, so the null-sum rewrite may be removable",
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify([raw.zeros, raw.none])),
    [
      [
        ["Assets:Broker", "0", { positions: [] }],
        ["Assets:Cash", "0", { positions: [] }],
        ["Equity:Opening", "0", { positions: [] }],
      ],
      [[null, null]],
    ],
    "the raw engine's zeros of a sum no longer read 0 and an empty inventory over rows and NULL over none",
  );
  const piped = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT account, sum(cost_number) AS s, sum(price) AS p GROUP BY account HAVING sum(cost_number) = 0 ORDER BY account",
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify([piped.errors, piped.columns, piped.rows])),
    [
      [],
      ["account", "s", "p"],
      [
        ["Assets:Cash", "0", { positions: [] }],
        ["Equity:Opening", "0", { positions: [] }],
      ],
    ],
    "the query path reads a sum() of NULLs as stock does",
  );
  console.log("✓ a sum() of NULLs reads its zero as stock (w31-routine/652)");
}

/**
 * The engine's `round(x, n)` keeps a decimal with fewer than `n` places as
 * it is, where stock's gives it `n` places: `round(12.5, 2)` reads `12.5`
 * for stock's `12.50` (w31-routine/653). The query path runs each such call
 * as `round(0.0000000000000000000000000000 + x, n)` (`stock-round-places.ts`);
 * the BQL oracle pins the answers against stock. The raw check turns red
 * once the engine pads the places itself, and the rewrite can go then; it
 * also pins what the rewrite relies on: a zero at 28 places added to a
 * value keeps the value, its sign when it is a zero, and NULL.
 */
async function verifyStockRoundPlaces(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Coffee USD",
      '2026-01-02 * "Coffee"',
      "  Expenses:Coffee  12.5 USD",
      "  Assets:Cash",
      "",
    ].join("\n"),
  };
  const zero = "0.0000000000000000000000000000";
  const raw = await withLedger(files, "main.bean", (ledger) => ({
    rounded: ledger.query(
      "SELECT round(number, 2), round(number, 3), round(12.5, 2) WHERE account ~ 'Coffee'",
    ).rows,
    padded: ledger.query(
      `SELECT round(${zero} + number, 2), round(${zero} + neg(0.0), 2), round(${zero} + cost_number, 2), round(${zero} + number, -1) WHERE account ~ 'Coffee'`,
    ).rows,
  }));
  deepStrictEqual(
    JSON.parse(JSON.stringify(raw.rounded)),
    [["12.5", "12.5", "12.5"]],
    "the raw engine's round(x, n) now gives a decimal n places, so the round-places rewrite may be removable",
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify(raw.padded)),
    [["12.50", "-0.00", null, "10"]],
    "the raw engine no longer rounds a decimal at 28 places to n places, keeping a zero's sign and NULL",
  );
  const piped = await Promise.all(
    [
      "SELECT round(number, 2), round(number, 1 + 2) AS r, round(year, 2) AS y WHERE account ~ 'Coffee'",
      "SELECT sum(round(number, 3)) * 2 AS s WHERE account ~ 'Coffee'",
    ].map((query) => queryLedgerFilesResult(files, "main.bean", query)),
  );
  deepStrictEqual(
    JSON.parse(
      JSON.stringify(
        piped.map(({ errors, columns, rows }) => [errors, columns, rows]),
      ),
    ),
    [
      [[], ["round(number, 2)", "r", "y"], [["12.50", "12.500", 2026]]],
      [[], ["s"], [["25.000"]]],
    ],
    "the query path gives a round() of a decimal stock's places",
  );
  console.log("✓ round(x, n) gives a decimal n places as stock (w31-routine/653)");
}

/**
 * The engine's product or remainder of a zero is a bare `0`, where stock's
 * carries the places of its factors added up (a remainder the larger):
 * `0.000 * 2` reads `0` for stock's `0.000`, and `number * 2` over a
 * `0.00 USD` posting `0` for `0.00` (w31-routine/654). The query path adds a
 * zero at stock's places to each such chain (`stock-zero-products.ts`); the
 * BQL oracle pins the answers against stock. The raw check turns red once
 * the engine keeps the places itself, and the rewrite can go then; it also
 * pins what the rewrite relies on: `x - x` is a zero at the places of `x`, a
 * product of ones keeps the places added up, a zero added keeps the larger
 * places, and NULL stays NULL.
 */
async function verifyStockZeroProducts(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Fees USD",
      '2026-01-02 * "Waived fee"',
      "  Expenses:Fees  0.00 USD",
      "  Assets:Cash  0.00 USD",
      "",
    ].join("\n"),
  };
  const raw = await withLedger(files, "main.bean", (ledger) => ({
    zero: ledger.query(
      "SELECT 0.000 * 2, number * 2, number * 1.5, 0.000 % 2 WHERE account ~ 'Fees'",
    ).rows,
    relied: ledger.query(
      "SELECT number - number, (number - number + 1) * 1.0 - 1, 0 + 0.000, cost_number - cost_number WHERE account ~ 'Fees'",
    ).rows,
  }));
  deepStrictEqual(
    JSON.parse(JSON.stringify(raw.zero)),
    [["0", "0", "0", "0"]],
    "the raw engine's product or remainder of a zero now keeps its places, so the zero-products rewrite may be removable",
  );
  deepStrictEqual(
    JSON.parse(JSON.stringify(raw.relied)),
    [["0.00", "0.000", "0.000", null]],
    "the raw engine no longer keeps the places of x - x, of a product of ones or of a zero added, or NULL",
  );
  const piped = await Promise.all(
    [
      "SELECT 0.000 * 2 AS a, number * 2, number * 1.5 AS c, 0.000 % 2 AS r WHERE account ~ 'Fees'",
      "SELECT sum(number * 2) AS s, sum(number) * 2 AS t WHERE account ~ 'Fees'",
    ].map((query) => queryLedgerFilesResult(files, "main.bean", query)),
  );
  deepStrictEqual(
    JSON.parse(
      JSON.stringify(
        piped.map(({ errors, columns, rows }) => [errors, columns, rows]),
      ),
    ),
    [
      [
        [],
        ["a", "number * 2", "c", "r"],
        [["0.000", "0.00", "0.000", "0.000"]],
      ],
      [[], ["s", "t"], [["0.00", "0.00"]]],
    ],
    "the query path gives a product or remainder of a zero stock's places",
  );
  console.log(
    "✓ a product or remainder of a zero keeps stock's places (w31-routine/654)",
  );
}

/**
 * w31-routine/513: parenthesized, `BETWEEN`-rewritten, negated, and literal-first
 * postings `FROM` filters (`FROM (...)`, `FROM ((...))`, `FROM payee BETWEEN …`,
 * `FROM payee NOT BETWEEN …`, `FROM NOT …`, `FROM '<lit>' IN …`, `FROM 2026 = year`)
 * must stay classified as postings rows across all five stock-parity rewrites
 * (`cost_label`, `ORDER BY`, `GROUP BY`, `DISTINCT`, `other_accounts`, `accounts`),
 * while `FROM (SELECT …)` stays a subquery.
 */
async function verifyFromFilterPostingsParity(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Broker USD, VTI",
    "2026-01-01 open Assets:Cash USD, EUR",
    "2026-01-01 open Expenses:Fees USD",
    "2026-01-01 open Expenses:Food USD, EUR",
    '2026-01-02 * "QaAlpha" "Buy lot 1 with repeat"',
    '  Assets:Broker  5 VTI {10.00 USD, "lot-a"}',
    "  Assets:Broker  -50.00 USD",
    "  Assets:Cash    -1.00 USD",
    "  Expenses:Fees  1.00 USD",
    '2026-01-03 * "QaBeta" "Buy lot 2 without label"',
    "  Assets:Broker  5 VTI {20.00 USD}",
    "  Assets:Cash    -100.00 USD",
    '2026-01-04 * "QaGamma" "Food 1"',
    "  Expenses:Food  4.5 USD",
    "  Assets:Cash   -4.5 USD",
    '2026-01-05 * "QaDelta" "Food 2"',
    "  Expenses:Food  4.50 USD",
    "  Assets:Cash   -4.50 USD",
    '2026-01-06 * "QaEpsilon" "Hotel"',
    "  Expenses:Food  300.00 EUR",
    "  Assets:Cash   -300.00 EUR",
    '2026-01-07 ! "QaZeta" "Flagged"',
    "  Expenses:Food  1.00 USD",
    "  Assets:Cash   -1.00 USD",
    "",
  ].join("\n");
  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const shellParams = {
    ledgerId: "synthetic/from-filter-postings-parity",
    userId: undefined,
  };
  const shellRows = async (query: string) =>
    (await shell.queryShell({ ...shellParams, query })).table?.rows;

  // All 6 transactions match these filters (14 postings total, 2 costed lots -> 12 uncosted).
  const allTxFilters = [
    "(year = 2026)",
    "((year = 2026))",
    "payee BETWEEN 'QaA' AND 'QaZz'",
    "'Assets:Cash' IN accounts",
    "2026 = year",
    // w31-routine/590: dual table/column `accounts` starting a postings FROM filter.
    "accounts OR year = 2026",
    "accounts IS NOT NULL",
  ];
  // The 5 non-'!' transactions match these filters (12 postings, 2 costed lots -> 10 uncosted).
  const nonFlaggedFilters = [
    "NOT flag = '!'",
    "payee NOT BETWEEN 'QaZ' AND 'QaZz'",
    // w31-routine/590: `FROM accounts AND flag = '*'` matches reversed `FROM flag = '*' AND accounts`.
    "accounts AND flag = '*'",
    "flag = '*' AND accounts",
  ];

  // 1. cost_label
  deepStrictEqual(
    await shellRows("SELECT cost_label FROM (year = 2026) LIMIT 2"),
    [["lot-a"], [""]],
    "cost_label under FROM (...) reads '' instead of NULL",
  );
  for (const filter of allTxFilters) {
    deepStrictEqual(
      await shellRows(
        `SELECT count(*) FROM ${filter} WHERE cost_label = ''`,
      ),
      [[12]],
      `cost_label = '' count under FROM ${filter}`,
    );
  }
  for (const filter of nonFlaggedFilters) {
    deepStrictEqual(
      await shellRows(
        `SELECT count(*) FROM ${filter} WHERE cost_label = ''`,
      ),
      [[10]],
      `cost_label = '' count under FROM ${filter}`,
    );
  }

  // 2. ORDER BY units(position) — stock currency-first (USD before EUR), not numeric-only.
  for (const filter of [
    "(year = 2026)",
    "payee BETWEEN 'QaA' AND 'QaZz'",
    "NOT flag = '!'",
    "'Assets:Cash' IN accounts",
    "accounts AND flag = '*'",
    "accounts OR year = 2026",
  ]) {
    const rows = await shellRows(
      `SELECT units(position) FROM ${filter} WHERE account = 'Expenses:Food' ORDER BY 1 DESC LIMIT 2`,
    );
    deepStrictEqual(
      rows,
      [[{ USD: "4.5" }], [{ USD: "4.50" }]],
      `ORDER BY units(position) DESC under FROM ${filter} keeps stock currency-first order`,
    );
  }

  // 3. GROUP BY position — distinct-cost lots stay in 2 groups, not collapsed into 1.
  for (const filter of [
    "(year = 2026)",
    "payee BETWEEN 'QaA' AND 'QaZz'",
    "NOT flag = '!'",
    "accounts AND flag = '*'",
    "accounts OR year = 2026",
  ]) {
    const rows = await shellRows(
      `SELECT position, count(*) FROM ${filter} WHERE cost_number IS NOT NULL GROUP BY position`,
    );
    deepStrictEqual(
      rows?.length,
      2,
      `GROUP BY position under FROM ${filter} preserves distinct-cost lots`,
    );
  }

  // 4. SELECT DISTINCT number — 4.5 and 4.50 deduplicate into 1 row.
  for (const filter of [
    "(year = 2026)",
    "payee BETWEEN 'QaA' AND 'QaZz'",
    "NOT flag = '!'",
    "accounts AND flag = '*'",
    "accounts OR year = 2026",
  ]) {
    deepStrictEqual(
      await shellRows(
        `SELECT DISTINCT number FROM ${filter} WHERE account = 'Expenses:Food' AND currency = 'USD' AND number > 4`,
      ),
      [["4.5"]],
      `SELECT DISTINCT number under FROM ${filter} merges trailing-zero decimals`,
    );
  }

  // 5. other_accounts and accounts / length(accounts) on a repeated-account transaction.
  const expectedOtherAccounts = [
    ["2026-01-02", "Assets:Broker", "Assets:Broker  Assets:Cash  Expenses:Fees"],
    ["2026-01-02", "Assets:Broker", "Assets:Broker  Assets:Cash  Expenses:Fees"],
    ["2026-01-03", "Assets:Broker", "Assets:Cash"],
  ];
  const expectedAccounts = [
    [
      "2026-01-02",
      "Assets:Broker",
      "Assets:Broker  Assets:Cash  Expenses:Fees",
      3,
    ],
    [
      "2026-01-02",
      "Assets:Broker",
      "Assets:Broker  Assets:Cash  Expenses:Fees",
      3,
    ],
    ["2026-01-03", "Assets:Broker", "Assets:Broker  Assets:Cash", 2],
  ];
  for (const filter of [
    "(year = 2026)",
    "((year = 2026))",
    "payee BETWEEN 'QaA' AND 'QaZz'",
    "NOT flag = '!'",
    "'Assets:Cash' IN accounts",
    "2026 = year",
    "accounts AND flag = '*'",
    "accounts OR year = 2026",
  ]) {
    deepStrictEqual(
      await shellRows(
        `SELECT date, account, other_accounts FROM ${filter} WHERE account = 'Assets:Broker'`,
      ),
      expectedOtherAccounts,
      `other_accounts under FROM ${filter} matches stock`,
    );
    deepStrictEqual(
      await shellRows(
        `SELECT date, account, accounts, length(accounts) FROM ${filter} WHERE account = 'Assets:Broker'`,
      ),
      expectedAccounts,
      `accounts and length(accounts) under FROM ${filter} match stock`,
    );
  }

  // Direct in-process engine checks (w31-routine/590): `FROM accounts AND …`
  // matches reversed `FROM flag = '*' AND accounts` and stock beanquery 0.2.0,
  // while bare `FROM accounts`, `FROM accounts WHERE …`, and `FROM #accounts`
  // remain table queries over the 4 opened accounts.
  const files = { "main.beancount": source };
  const directRows = async (query: string) => {
    const res = await queryLedgerFilesResultInProcess(
      files,
      "main.beancount",
      query,
    );
    deepStrictEqual(res.errors, [], `unexpected errors for ${query}`);
    return res.rows;
  };
  deepStrictEqual(
    await directRows(
      "SELECT count(*) FROM accounts AND flag = '*' WHERE cost_label = ''",
    ),
    [[10]],
    "queryLedgerFilesResultInProcess counts uncosted postings under FROM accounts AND flag = '*'",
  );
  deepStrictEqual(
    await directRows(
      "SELECT count(*) FROM flag = '*' AND accounts WHERE cost_label = ''",
    ),
    [[10]],
    "queryLedgerFilesResultInProcess matches reversed FROM flag = '*' AND accounts",
  );
  deepStrictEqual(
    await directRows("SELECT count(*) FROM accounts"),
    [[4]],
    "bare FROM accounts stays on the accounts table",
  );
  deepStrictEqual(
    await directRows(
      "SELECT count(*) FROM accounts WHERE account ~ 'Assets'",
    ),
    [[2]],
    "FROM accounts WHERE ... stays on the accounts table",
  );
  deepStrictEqual(
    await directRows("SELECT count(*) FROM #accounts"),
    [[4]],
    "FROM #accounts stays on the accounts table",
  );

  // A real FROM (SELECT ...) subquery: refused on 0.24, answered as stock
  // since 0.25 computes other_accounts itself (w6/m14).
  deepStrictEqual(
    await shellRows(
      "SELECT date, other_accounts FROM (SELECT date, other_accounts FROM #postings) LIMIT 3",
    ),
    [
      ["2026-01-02", "Assets:Broker  Assets:Cash  Expenses:Fees"],
      ["2026-01-02", "Assets:Broker  Assets:Cash  Expenses:Fees"],
      ["2026-01-02", "Assets:Broker  Expenses:Fees"],
    ],
    "other_accounts through a FROM (SELECT ...) subquery matches stock",
  );

  console.log(
    "✓ parenthesized, BETWEEN, negated, literal-first, and accounts-leading postings FROM filters keep all stock-parity rewrites active (w31-routine/513, w31-routine/590)",
  );
}

/**
 * The engine reads `parent()` of a one-component name as NULL and `leaf('')`
 * as `''` (w31-routine/164), where stock reads `''` and NULL, so the query path runs
 * both through `parent-leaf-functions.ts` (w31-routine/210). The BQL oracle pins the
 * answers against stock. This raw check turns red once the engine reads
 * either edge as stock does, and the rewrite can go then. The query path also
 * keeps the column name of an unaliased call.
 */
async function verifyStockParentLeaf(): Promise<void> {
  const files = {
    "main.bean": readFileSync(
      join(__dirname, "bql-oracle", "fixtures", "main.bean"),
      "utf8",
    ),
  };
  const query =
    "SELECT parent('Assets'), leaf(''), parent(''), parent('A:B:C'), leaf('A:B') LIMIT 1";
  const raw = await withLedger(files, "main.bean", (ledger) =>
    ledger.query(query),
  );
  deepStrictEqual(
    JSON.stringify(raw.rows),
    JSON.stringify([[null, "", null, "A:B", "B"]]),
    "the raw engine still reads parent('Assets') NULL and leaf('') '', so the parent()/leaf() rewrite is load-bearing",
  );
  const piped = await queryLedgerFilesResult(files, "main.bean", query);
  deepStrictEqual(
    JSON.stringify({ columns: piped.columns, rows: piped.rows }),
    JSON.stringify({
      columns: [
        "parent('Assets')",
        "leaf('')",
        "parent('')",
        "parent('A:B:C')",
        "leaf('A:B')",
      ],
      rows: [["", null, null, "A:B", "B"]],
    }),
    "the query path reads parent('Assets') '' and leaf('') NULL, as stock, under the names the query wrote",
  );
  console.log(
    "✓ parent() of a one-component name reads '' and leaf('') NULL, as stock (w31-routine/210)",
  );
}

/**
 * 0.24's `findfirst()` matched anywhere in a value and ignored case (w6/034),
 * where stock's `re.match` starts at the beginning and keeps case, so the
 * query path anchored a literal pattern (w31-routine/253). Since 0.25 the engine
 * matches as stock does and the rewrite is gone (w6/m14). The BQL oracle pins
 * the answers against stock.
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
 * The engine's one-argument `parse_date()` reads a short year as a year
 * before 100 (`12/31/25` is `0025-12-31`, `4/7/26` `0004-07-26`), where
 * stock's dateutil puts it in the century within 50 years of today, so the
 * query path reads a short-year literal as stock and refuses a column value
 * the engine reads before the year 100 (`stock-parse-date.ts`, w31-routine/327). The
 * BQL oracle pins the answers against stock. This raw check turns red once
 * the engine reads a short year itself, and the rewrite can go then.
 */
async function verifyStockParseDate(): Promise<void> {
  const files = {
    "main.bean": [
      "2025-01-01 open Assets:Cash USD",
      "2025-01-01 open Expenses:Food USD",
      '2025-12-31 * "Grocer" "12/31/25"',
      "  Expenses:Food  30 USD",
      "  Assets:Cash",
      "",
    ].join("\n"),
  };
  const literals =
    "SELECT parse_date('12/31/25') AS a, parse_date('4/7/26') AS b, parse_date('July 2026') AS e LIMIT 1";
  const raw = await withLedger(files, "main.bean", (ledger) =>
    ledger.query(literals),
  );
  deepStrictEqual(
    JSON.stringify(raw.rows),
    JSON.stringify([["0025-12-31", "0004-07-26", "0026-07-20"]]),
    "the raw engine no longer reads a short year before the year 100, so the parse_date() rewrite may be removable",
  );
  const piped = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT parse_date('12/31/25') AS a, parse_date('4/7/26') AS b LIMIT 1",
  );
  deepStrictEqual(
    JSON.stringify(piped.rows),
    JSON.stringify([["2025-12-31", "2026-04-07"]]),
    "the query path reads a short-year parse_date() literal as stock",
  );
  const column = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT parse_date(narration) AS d LIMIT 1",
  );
  deepStrictEqual(
    column.errors.map((error) =>
      error.message.includes("a value reads as 0025-12-31, a year before 100"),
    ),
    [true],
    "the query path refuses a column value the engine reads before the year 100",
  );
  console.log(
    "✓ parse_date() reads a short-year literal as stock and refuses one from a column (w31-routine/327)",
  );
}

/**
 * The engine compares a metadata value with a literal of another type
 * without converting it (`check: 1234` against `'1234'` reads false, `num:
 * "12"` against `10` is refused), where stock converts the value to the
 * literal's type, so the query path writes the conversion out
 * (`stock-meta-comparisons.ts`, w31-routine/372). The BQL oracle pins the answers
 * against stock. This raw check turns red once the engine converts itself,
 * and the rewrite can go then.
 */
async function verifyStockMetaComparisons(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      '2026-08-30 * "typed"',
      "  check: 1234",
      "  due: 2026-09-15",
      "  Expenses:Food  1 USD",
      "  Assets:Cash",
      '2026-08-31 * "quoted"',
      '  num: "12"',
      '  memo: "2026-04-01"',
      "  Expenses:Food  2 USD",
      "  Assets:Cash",
      "",
    ].join("\n"),
  };
  const queries = [
    "SELECT DISTINCT narration WHERE entry_meta('check') = '1234'",
    "SELECT DISTINCT narration WHERE entry_meta('num') > 10",
    "SELECT DISTINCT narration WHERE entry_meta('memo') = 2026-04-01",
  ];
  const raw = await withLedger(files, "main.bean", (ledger) =>
    queries.map((query) => {
      const result = ledger.query(query);
      return result.errors.some((error) => error.severity === "error")
        ? "refused"
        : result.rows;
    }),
  );
  deepStrictEqual(
    JSON.stringify(raw),
    JSON.stringify([[], "refused", []]),
    "the raw engine now converts a metadata value to the type it is compared with, so the stock-meta-comparisons rewrite may be removable",
  );
  const piped = [];
  for (const query of queries) {
    piped.push((await queryLedgerFilesResult(files, "main.bean", query)).rows);
  }
  deepStrictEqual(
    JSON.stringify(piped),
    JSON.stringify([[["typed"]], [["quoted"]], [["quoted"]]]),
    "the query path converts a metadata value to the type it is compared with, as stock",
  );
  // w31-routine/615: impossible calendar dates are dropped by date comparison
  // (only valid Gregorian dates match), and metadata columns survive 2+ levels
  // of `SELECT *` / renamed-alias subqueries.
  const nestedAndDatesFiles = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      '2026-01-02 * "QA-Employer" "bad-feb31"',
      '  dt: "2026-02-31"',
      "  num: 5",
      "  Expenses:Food  1 USD",
      "  Assets:Cash",
      '2026-01-03 * "bad-feb29"',
      '  dt: "2026-02-29"',
      "  Expenses:Food  1 USD",
      "  Assets:Cash",
      '2026-01-04 * "bad-apr31"',
      '  dt: "2026-04-31"',
      "  Expenses:Food  1 USD",
      "  Assets:Cash",
      '2026-01-05 * "bad-1900"',
      '  dt: "1900-02-29"',
      "  Expenses:Food  1 USD",
      "  Assets:Cash",
      '2026-01-06 * "ok-2024"',
      '  dt: "2024-02-29"',
      "  Expenses:Food  1 USD",
      "  Assets:Cash",
      '2026-01-07 * "ok-2000"',
      '  dt: "2000-02-29"',
      "  Expenses:Food  1 USD",
      "  Assets:Cash",
      "",
    ].join("\n"),
  };
  const dateDrop = await queryLedgerFilesResult(
    nestedAndDatesFiles,
    "main.bean",
    "SELECT DISTINCT narration FROM postings WHERE entry_meta('dt') > 2026-02-01",
  );
  deepStrictEqual(
    dateDrop.rows,
    [],
    "impossible calendar dates in metadata must not match date comparisons (w31-routine/615)",
  );
  const dateKeep = await queryLedgerFilesResult(
    nestedAndDatesFiles,
    "main.bean",
    "SELECT DISTINCT entry_meta('dt') FROM postings WHERE entry_meta('dt') >= 1800-01-01 ORDER BY 1",
  );
  deepStrictEqual(
    dateKeep.rows,
    [["2000-02-29"], ["2024-02-29"]],
    "valid Gregorian leap-year dates match while 1900-02-29 and impossible dates drop (w31-routine/615)",
  );
  const nestedSubquery = await queryLedgerFilesResult(
    nestedAndDatesFiles,
    "main.bean",
    "SELECT * FROM (SELECT * FROM (SELECT date, entry_meta('num') AS m WHERE payee = 'QA-Employer')) WHERE m = '5'",
  );
  deepStrictEqual(
    nestedSubquery.rows,
    [
      ["2026-01-02", 5],
      ["2026-01-02", 5],
    ],
    "metadata conversion survives 2+ nested SELECT * subqueries (w31-routine/615)",
  );
  console.log(
    "✓ a metadata value compared with a typed literal is converted to its type, as stock (w31-routine/372, w31-routine/615)",
  );
}

/**
 * The stock beanquery forms the engine has no function or field for
 * (w31-routine/328): the `date_part` fields and `date_trunc` units built from the
 * engine's parts (`stock-date-fields.ts`), and `getitem(open_meta(account),
 * key)`, `repr()` and a one-argument `open_meta()` (`stock-function-gaps.ts`).
 * Since 0.25 the engine reads `has_account()` on `#entries` and a
 * three-argument `getitem()` as stock does, and their rewrite and refusal are
 * gone (w6/m14). The BQL oracle pins the answers against stock. Each raw
 * check turns red once the engine reads that form itself, and its rewrite or
 * refusal can go then.
 */
async function verifyStockFunctionGaps(): Promise<void> {
  const files = {
    "main.bean": [
      "2025-01-01 open Assets:Bank:Checking USD",
      '  institution: "First Bank"',
      "2025-01-01 open Assets:Cash USD",
      "2025-01-01 open Expenses:Food USD",
      '2025-03-05 * "Diner" "lunch"',
      "  Expenses:Food  10 USD",
      "  Assets:Cash",
      "2025-03-06 balance Assets:Cash  -10 USD",
      "",
    ].join("\n"),
  };
  const raw = (query: string) =>
    withLedger(files, "main.bean", (ledger) => ledger.query(query));
  const refused = [
    ...[
      "isodow",
      "isoweekday",
      "isoyear",
      "epoch",
      "decade",
      "century",
      "millennium",
    ].map((field) => `SELECT date_part('${field}', date) LIMIT 1`),
    ...["decade", "century", "millennium"].map(
      (unit) => `SELECT date_trunc('${unit}', date) LIMIT 1`,
    ),
    "SELECT getitem(open_meta(account), 'institution') LIMIT 1",
    "SELECT repr(narration) LIMIT 1",
  ];
  for (const query of refused) {
    const result = await raw(query);
    deepStrictEqual(
      result.errors.some((error) => error.severity === "error"),
      true,
      `the raw engine now answers ${query}, so its w31-routine/328 rewrite or refusal may be removable`,
    );
  }
  const piped = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT date_part('isodow', date) AS a, date_part('isoyear', date) AS b, date_part('epoch', date) AS c, date_part('decade', date) AS d, date_part('century', date) AS e, date_part('millennium', date) AS f, date_trunc('decade', date) AS g, date_trunc('century', date) AS h, getitem(open_meta('Assets:Bank:Checking'), 'institution') AS i LIMIT 1",
  );
  deepStrictEqual(
    JSON.stringify(piped.rows),
    JSON.stringify([
      [3, 2025, 1741132800, 202, 21, 3, "2020-01-01", "2001-01-01", "First Bank"],
    ]),
    "the query path answers the stock date_part fields, date_trunc units and getitem(open_meta())",
  );
  const entries = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT type FROM #entries WHERE has_account('cash')",
  );
  deepStrictEqual(
    JSON.stringify(entries.rows),
    JSON.stringify([["open"], ["transaction"], ["balance"]]),
    "the query path answers has_account() on #entries, the open and balance included",
  );
  for (const [query, expectedRows, expectedCols] of [
    [
      "SELECT date FROM #transactions WHERE has_account('Cash')",
      [["2025-03-05"]],
      ["date"],
    ],
    [
      "SELECT date FROM transactions WHERE has_account('cash')",
      [["2025-03-05"]],
      ["date"],
    ],
    [
      "SELECT date FROM #transactions WHERE NOT has_account('Checking')",
      [["2025-03-05"]],
      ["date"],
    ],
    [
      "SELECT date FROM #transactions WHERE has_account('^Expenses:Food')",
      [["2025-03-05"]],
      ["date"],
    ],
    [
      "SELECT date, has_account('Cash'), has_account('Checking') FROM #transactions",
      [["2025-03-05", true, false]],
      ["date", "has_account('Cash')", "has_account('Checking')"],
    ],
  ] as const) {
    const result = await queryLedgerFilesResult(files, "main.bean", query);
    deepStrictEqual(result.errors, [], `no errors for ${query}`);
    deepStrictEqual(
      result.columns,
      [...expectedCols],
      `column names preserved for ${query}`,
    );
    deepStrictEqual(
      JSON.stringify(result.rows),
      JSON.stringify(expectedRows),
      `the query path answers ${query} (w31-routine/621)`,
    );
  }
  for (const [query, words] of [
    ["SELECT repr(narration) LIMIT 1", "Use str(x)"],
    ["SELECT open_meta(account) LIMIT 1", "open_meta(account, 'key')"],
  ] as const) {
    const result = await queryLedgerFilesResult(files, "main.bean", query);
    deepStrictEqual(
      result.errors.map((error) => error.message.includes(words)),
      [true],
      `the query path refuses ${query} naming ${words}`,
    );
  }
  console.log(
    "✓ date_part/date_trunc fields, has_account() on #entries and getitem(open_meta()) answer as stock; repr() and open_meta() with no key name their spelling (w31-routine/328)",
  );
}

/**
 * The engine reads `only(c, x)` NULL when the inventory holds none of `c`
 * (w6/033), where stock reads `0 c`: a paid-off card and an account that
 * never held the currency alike. The query path fills the zero
 * (`stock-only.ts`, w31-routine/254), and the BQL oracle pins the answers against
 * stock. This raw check turns red once the engine reads the zero itself, and
 * the rewrite can go then.
 */
async function verifyStockOnly(): Promise<void> {
  const files = {
    "main.bean": [
      "2026-01-01 open Assets:Bank:Checking USD",
      "2026-01-01 open Equity:Opening USD",
      "2026-01-01 open Expenses:Food USD",
      "2026-01-01 open Liabilities:CreditCard:Visa USD",
      '2026-01-02 * "Opening balance"',
      "  Assets:Bank:Checking   1000 USD",
      "  Equity:Opening        -1000 USD",
      '2026-07-05 * "Dinner"',
      "  Expenses:Food                 120.40 USD",
      "  Liabilities:CreditCard:Visa  -120.40 USD",
      '2026-07-20 * "Card payment"',
      "  Liabilities:CreditCard:Visa   120.40 USD",
      "  Assets:Bank:Checking         -120.40 USD",
      "",
    ].join("\n"),
  };
  const query = [
    "SELECT account, only('USD', units(sum(position))) AS usd,",
    "only('EUR', units(sum(position))) AS eur",
    "GROUP BY account ORDER BY account",
  ].join(" ");
  const usd = (number: string) => ({ number, currency: "USD" });
  const raw = await withLedger(files, "main.bean", (ledger) =>
    ledger.query(query),
  );
  deepStrictEqual(
    JSON.stringify(raw.rows),
    JSON.stringify([
      ["Assets:Bank:Checking", usd("879.60"), null],
      ["Equity:Opening", usd("-1000"), null],
      ["Expenses:Food", usd("120.40"), null],
      ["Liabilities:CreditCard:Visa", null, null],
    ]),
    "the raw engine no longer reads only() of a zero sum as NULL, so the only() rewrite may be removable (w6/033)",
  );
  const eur = { number: "0", currency: "EUR" };
  const piped = await queryLedgerFilesResult(files, "main.bean", query);
  deepStrictEqual(
    JSON.stringify({ columns: piped.columns, rows: piped.rows }),
    JSON.stringify({
      columns: ["account", "usd", "eur"],
      rows: [
        ["Assets:Bank:Checking", usd("879.60"), eur],
        ["Equity:Opening", usd("-1000"), eur],
        ["Expenses:Food", usd("120.40"), eur],
        ["Liabilities:CreditCard:Visa", usd("0"), eur],
      ],
    }),
    "the query path reads only() of a zero sum as a zero amount, as stock",
  );
  // w31-routine/507: when withStockOnly fails (empty explicit-table aggregate
  // hitting rustledger #902, or only() of an amount, which filter_currency refuses),
  // queryAsStock retries without only() while keeping every other stock
  // rewrite, column names and finish().
  for (const from of ["FROM #postings", "FROM postings"]) {
    const emptyDate = await queryLedgerFilesResult(
      files,
      "main.bean",
      `SELECT date_part('decade', max(date)), only('USD', units(sum(position))) ${from} WHERE account = 'Assets:DoesNotExist'`,
    );
    deepStrictEqual(
      emptyDate.errors,
      [],
      `empty-group ${from} date_part('decade', max(date)) + only() must not crash DATE_PART (w31-routine/507)`,
    );
    deepStrictEqual(
      JSON.stringify(emptyDate.rows),
      JSON.stringify([[null, null]]),
      `empty-group ${from} date_part('decade', max(date)) + only() reads [[null, null]]`,
    );
    const emptyOnly = await queryLedgerFilesResult(
      files,
      "main.bean",
      `SELECT only('USD', units(sum(position))) ${from} WHERE account = 'Assets:DoesNotExist'`,
    );
    deepStrictEqual(
      JSON.stringify({
        errors: emptyOnly.errors,
        rows: emptyOnly.rows,
      }),
      JSON.stringify({ errors: [], rows: [[null]] }),
      `empty-group ${from} only() retries without only() and reads [[null]]`,
    );
  }
  const emptyBare = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT only('USD', units(sum(position))) WHERE account = 'Assets:DoesNotExist'",
  );
  deepStrictEqual(
    JSON.stringify({ errors: emptyBare.errors, rows: emptyBare.rows }),
    // 0.24's rewrite read 0 USD; since 0.25 the default scope reads NULL, as
    // FROM postings does (stock returns no row, the 022 shape class; w6/m14).
    JSON.stringify({ errors: [], rows: [[null]] }),
    "empty-group bare only() reads [[null]] on the default postings scope, as FROM postings does",
  );
  const findfirstCombo = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT findfirst('Visa', other_accounts), only('USD', position) FROM #postings WHERE account = 'Expenses:Food'",
  );
  deepStrictEqual(
    JSON.stringify({
      errors: findfirstCombo.errors,
      columns: findfirstCombo.columns,
      rows: findfirstCombo.rows,
    }),
    JSON.stringify({
      errors: [],
      columns: ["findfirst('Visa', other_accounts)", "only('USD', position)"],
      rows: [[null, usd("120.40")]],
    }),
    "findfirst() stays anchored alongside only('USD', position) (w31-routine/507)",
  );
  const parentLabelCombo = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT parent('Assets'), cost_label, only('USD', position) FROM #postings WHERE account = 'Assets:Bank:Checking' ORDER BY date LIMIT 1",
  );
  deepStrictEqual(
    JSON.stringify({
      errors: parentLabelCombo.errors,
      columns: parentLabelCombo.columns,
      rows: parentLabelCombo.rows,
    }),
    JSON.stringify({
      errors: [],
      columns: ["parent('Assets')", "cost_label", "only('USD', position)"],
      rows: [["", "", usd("1000")]],
    }),
    "parent() and cost_label stay '' alongside only('USD', position) (w31-routine/507)",
  );
  const dateFieldCombo = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT date_part('isodow', date), date_trunc('decade', date), only('USD', position) FROM #postings WHERE account = 'Assets:Bank:Checking' ORDER BY date LIMIT 1",
  );
  deepStrictEqual(
    JSON.stringify({
      errors: dateFieldCombo.errors,
      columns: dateFieldCombo.columns,
      rows: dateFieldCombo.rows,
    }),
    JSON.stringify({
      errors: [],
      columns: [
        "date_part('isodow', date)",
        "date_trunc('decade', date)",
        "only('USD', position)",
      ],
      rows: [[5, "2020-01-01", usd("1000")]],
    }),
    "date_part('isodow', ...) and date_trunc('decade', ...) stay active alongside only('USD', position) (w31-routine/507)",
  );
  const distinctCombo = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT DISTINCT units(position) WHERE number(only('USD', position)) > 0 ORDER BY units(position) LIMIT 2",
  );
  deepStrictEqual(
    JSON.stringify({
      errors: distinctCombo.errors,
      columns: distinctCombo.columns,
      rows: distinctCombo.rows,
    }),
    JSON.stringify({
      errors: [],
      columns: ["units(position)"],
      rows: [[usd("120.40")], [usd("1000")]],
    }),
    "SELECT DISTINCT hidden sort keys are still stripped by finish() when only() retries (w31-routine/507)",
  );
  const invalidSibling = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT findfirst('(', other_accounts), only('USD', position) FROM #postings",
  );
  if (
    invalidSibling.errors.length === 0 ||
    invalidSibling.errors.some((error) => error.message.includes("(?-i)^(?:"))
  ) {
    throw new Error(
      `expected invalid findfirst() regex beside only() to report user's spelling, got ${JSON.stringify(invalidSibling.errors)}`,
    );
  }
  console.log(
    "✓ only() of a currency the inventory holds none of reads a zero amount, as stock, and isolated only() retry keeps sibling stock rewrites (w31-routine/254, w31-routine/507)",
  );
}

/**
 * Stock's `BALANCES` lists accounts by the type the ledger's `name_*` options
 * give their roots, then by name (`ORDER BY account_sortkey(account)`). 0.24
 * listed them by name, and the query path sorted its rows (w31-routine/268); since
 * 0.25 the engine orders them as stock, and the sort is gone (w6/m14). The
 * BQL oracle pins the order against stock.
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

/**
 * Since 0.25 the engine reads `BALANCES … WHERE …` over postings, as stock
 * (w6/m14). The query path still expands it to stock's postings `SELECT`
 * (`stock-balances-where.ts`, w31-routine/598), so that the rewriters scoped to
 * a `SELECT` reach its `WHERE`: the engine reads the `cost_label` of a posting
 * at no cost as NULL where stock reads `''`. This raw check turns red once
 * `cost_label = ''` keeps those postings, and the expansion may go then.
 */
async function verifyStockBalancesWhere(): Promise<void> {
  const files = {
    "main.bean": [
      "2025-01-01 open Assets:Bank:Checking USD",
      "2025-01-01 open Assets:Broker",
      "2025-01-01 open Liabilities:CreditCard:Visa USD",
      "2025-01-01 open Income:Salary USD",
      "2025-01-01 open Expenses:Food:Groceries USD",
      "2025-01-01 open Expenses:Rent USD",
      '2025-06-01 * "Employer" "2025 pay"',
      '  note: "keep"',
      "  Income:Salary  -1000.00 USD",
      "  Assets:Bank:Checking  1000.00 USD",
      '2026-01-15 * "TRADER JOES" "Groceries"',
      '  note: "keep"',
      "  Expenses:Food:Groceries  215.65 USD",
      "  Liabilities:CreditCard:Visa  -215.65 USD",
      '2026-02-01 * "Broker" "Buy labeled VTI"',
      '  Assets:Broker  2 VTI {150.00 USD, "lot1"}',
      "  Assets:Bank:Checking  -300.00 USD",
      '2026-03-01 * "Broker" "Buy unlabeled VTI"',
      "  Assets:Broker  1 VTI {160.00 USD}",
      "  Assets:Bank:Checking  -160.00 USD",
      '2026-08-01 * "Landlord" "August rent"',
      "  Expenses:Rent  900.00 USD",
      "  Assets:Bank:Checking  -900.00 USD",
      "",
    ].join("\n"),
  };

  for (const [query, accounts] of [
    ["BALANCES WHERE year = 2025", ["Assets:Bank:Checking", "Income:Salary"]],
    ["BALANCES WHERE cost_label = ''", []],
  ] as const) {
    const raw = await withLedger(files, "main.bean", (ledger) =>
      ledger.query(query),
    );
    deepStrictEqual(
      [raw.errors, raw.rows.map((row) => row[0])],
      [[], accounts],
      `the raw engine reads ${query} over postings, a blank cost label as NULL (if this fails, stock-balances-where.ts may be removable)`,
    );
  }

  const shell = new LedgerShellService(
    fileMapRepoFactory(files) as never,
    {} as never,
  );
  const runShell = (query: string) =>
    shell.queryShell({
      ledgerId: "synthetic/balances-where",
      userId: undefined,
      query,
    });

  const byYear = await runShell("BALANCES WHERE year = 2026");
  deepStrictEqual(
    byYear.table?.types,
    [
      { name: "account", dtype: "str" },
      { name: "balance", dtype: "Inventory" },
    ],
    "BALANCES WHERE year = 2026 keeps account/balance headers and dtypes",
  );
  deepStrictEqual(
    byYear.table?.rows.map((row) => row[0]),
    [
      "Assets:Bank:Checking",
      "Assets:Broker",
      "Liabilities:CreditCard:Visa",
      "Expenses:Food:Groceries",
      "Expenses:Rent",
    ],
    "BALANCES WHERE year = 2026 returns stock rows in account-type order",
  );

  const byPayee = await runShell("BALANCES WHERE payee = 'TRADER JOES'");
  deepStrictEqual(
    byPayee.table?.rows,
    [
      ["Liabilities:CreditCard:Visa", { USD: "-215.65" }],
      ["Expenses:Food:Groceries", { USD: "215.65" }],
    ],
    "BALANCES WHERE payee = 'TRADER JOES' matches stock",
  );

  // A window of one word is no table name, nor a filter (w6/m14).
  for (const window of ["CLEAR", "CLOSE"]) {
    const windowed = await runShell(`BALANCES FROM ${window} WHERE year = 2026`);
    assert(
      windowed.table?.rows.some(
        ([account, balance]) =>
          account === "Expenses:Rent" &&
          (Object.keys(balance as object).length === 0) ===
            (window === "CLEAR"),
      ) === true,
      `BALANCES FROM ${window} WHERE reads the window (got ${JSON.stringify(windowed.table?.rows)})`,
    );
  }

  const atUnits = await runShell("BALANCES AT units WHERE year = 2026");
  deepStrictEqual(
    atUnits.table?.rows.find((row) => row[0] === "Assets:Broker"),
    ["Assets:Broker", { VTI: "3" }],
    "BALANCES AT units WHERE year = 2026 sums units",
  );

  const atCost = await runShell("BALANCES AT cost WHERE payee = 'Broker'");
  deepStrictEqual(
    atCost.table?.rows,
    [
      ["Assets:Bank:Checking", { USD: "-460.00" }],
      ["Assets:Broker", { USD: "460.00" }],
    ],
    "BALANCES AT cost WHERE payee = 'Broker' sums cost",
  );

  const openOn = await runShell(
    "BALANCES FROM OPEN ON 2026-07-01 WHERE account ~ '^Expenses:'",
  );
  deepStrictEqual(
    openOn.table?.rows,
    [["Expenses:Rent", { USD: "900.00" }]],
    "BALANCES FROM OPEN ON 2026-07-01 WHERE account ~ '^Expenses:' excludes pre-open expenses",
  );

  const emptyLabel = await runShell("BALANCES WHERE cost_label = ''");
  deepStrictEqual(
    emptyLabel.table?.rows.map((row) => row[0]),
    [
      "Assets:Bank:Checking",
      "Liabilities:CreditCard:Visa",
      "Income:Salary",
      "Expenses:Food:Groceries",
      "Expenses:Rent",
    ],
    "BALANCES WHERE cost_label = '' returns non-cost postings only",
  );

  const nullLabel = await runShell("BALANCES WHERE cost_label IS NULL");
  deepStrictEqual(
    nullLabel.table?.rows,
    [["Assets:Broker", { VTI: "1" }]],
    "BALANCES WHERE cost_label IS NULL returns unlabeled lots only",
  );

  const byMeta = await runShell("BALANCES WHERE entry_meta('note') = 'keep'");
  deepStrictEqual(
    byMeta.table?.rows.map((row) => row[0]),
    [
      "Assets:Bank:Checking",
      "Liabilities:CreditCard:Visa",
      "Income:Salary",
      "Expenses:Food:Groceries",
    ],
    "BALANCES WHERE entry_meta('note') = 'keep' evaluates on postings",
  );

  for (const invalid of [
    "BALANCES WHERE balance > 0",
    "BALANCES WHERE year = 2026 LIMIT 1",
  ]) {
    let failed = false;
    try {
      await runShell(invalid);
    } catch {
      failed = true;
    }
    assert(failed, `${invalid} is refused as in stock beanquery`);
  }

  console.log(
    "✓ BALANCES WHERE evaluates on postings with stock cost_label, entry_meta, AT units/cost, FROM OPEN ON, and account-type order (w31-routine/598)",
  );
}

/**
 * RAW WASM validity — deliberately BYPASSES the sanitization pre-pass
 * (`neutralizeIncludedOptionsAndPlugins` + fava-plugin stripping) that the
 * production `parseLedgerFiles` pipeline applies. Used below to CONTRAST raw
 * engine behavior with the sanitized report path; production code must derive
 * validity from `parseLedgerFiles(...)` instead.
 */
async function rawValidate(
  files: FileMap,
  entryPoint: string,
): Promise<{ valid: boolean; errors: BeancountError[] }> {
  // Nor is a directive stock's parser drops handed over blank, as `withLedger`
  // hands it (w31-routine/255, w31-routine/274): these checks read what the engine makes of it.
  const mod = await loadRustledger();
  const ledger = mod.Ledger.fromFiles(
    parseableFiles(files, entryPoint),
    entryPoint,
  );
  try {
    return { valid: ledger.isValid(), errors: ledger.getErrors() };
  } finally {
    ledger.free();
  }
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

/** Each include's parser roots apply until its next option change (w5/1496). */
async function verifyPlaintextExportRoots(): Promise<void> {
  const files = {
    "main.bean": `option "operating_currency" "USD"
include "bank.bean"
include "salary.bean"
2026-01-01 open Assets:Cash USD
2026-01-01 open Income:Salary USD
2026-02-01 * "Main file"
  Assets:Cash  100.00 USD
  Income:Salary
2026-11-01 * "Main again"
  Assets:Cash  120.00 USD
  Income:Salary
`,
    "bank.bean": `option "name_assets" "Vermögen"
2026-01-01 open Vermögen:Bank USD "NONE"
2026-06-01 * "Renamed bank"
  Vermögen:Bank  3000.00 USD
  Income:Salary
`,
    "salary.bean": `option "name_income" "Vermögen"
2026-01-01 open Vermögen:Salary USD "NONE"
2026-10-01 * "Renamed salary"
  Assets:Cash  50.00 USD
  Vermögen:Salary
`,
  };
  const source = await parseLedgerFiles(files, "main.bean");
  deepStrictEqual(source.errors, []);
  const journal = new LedgerJournalService(
    fileMapRepoFactory(files) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/export-roots", userId: undefined };
  const transactions = (directives: readonly DirectiveJson[]) =>
    directives.flatMap((entry) =>
      entry.type === "transaction"
        ? [[entry.date, entry.narration, entry.postings]]
        : [],
    );
  const rootsOf = (text: string) =>
    deriveReportAccounts({ source: text, operatingCurrencies: ["USD"] }).roots;
  for (const query of [undefined, { filter: "Renamed" }]) {
    const { content, total } = await journal.plaintextJournal({
      ...params,
      query,
    });
    const reloaded = await parseLedgerFiles(
      { "export.bean": content },
      "export.bean",
    );
    const originalTransactions = transactions(
      filterDirectives(source.directives, { filter: query?.filter }),
    );
    // The WASM warns on repeated options. Stock applies them in order.
    deepStrictEqual(
      reloaded.errors.filter((error) => error.severity === "error"),
      [],
    );
    deepStrictEqual(total, originalTransactions.length);
    deepStrictEqual(transactions(reloaded.directives), originalTransactions);
    deepStrictEqual(rootsOf(content), rootsOf(files["main.bean"]));
  }
  console.log(
    "✓ the plaintext export reloads with each file's roots and restores the entry file's options (w5/1496)",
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

async function verifyUnavailableUnrealizedPlugin(): Promise<void> {
  const plugin = 'plugin "beancount.plugins.unrealized" "Unrealized"';
  const source = [
    'option "operating_currency" "USD"',
    "2026-01-01 open Assets:Investment QAFIFO",
    "2026-01-01 open Assets:Cash USD",
    '2026-02-01 * "buy"',
    "  Assets:Investment  10 QAFIFO {10.00 USD}",
    "  Assets:Cash       -100.00 USD",
    "2026-05-01 price QAFIFO 40.00 USD",
    "",
  ].join("\n");
  const main = "main.bean";
  const baseline = await parseLedgerFiles({ [main]: source }, main);
  assert(
    baseline.valid && baseline.errors.length === 0,
    "the priced lot without the plugin is valid",
  );

  const declared = await parseLedgerFiles(
    { [main]: `${plugin}\n${source}` },
    main,
  );
  assert(
    !declared.valid && declared.errors.length === 1,
    "an unavailable unrealized plugin yields one error",
  );
  const [error] = declared.errors;
  const hint = error.hint ?? "";
  assert(
    error.severity === "error" &&
      error.file === main &&
      error.line === 1 &&
      error.message.includes('Unavailable plugin "beancount.plugins.unrealized"') &&
      hint.includes("At Market Value") &&
      hint.includes("Equity:Earnings:Unrealized"),
    "the plugin error points to its declaration and explains the Balance Sheet view",
  );
  deepStrictEqual(declared.directives, baseline.directives);

  const included = await parseLedgerFiles(
    {
      [main]: `${source}include "included.bean"\n`,
      "included.bean": `${plugin}\n`,
    },
    main,
  );
  deepStrictEqual(included.errors, baseline.errors);
  deepStrictEqual(included.directives, baseline.directives);
}

/**
 * w31-routine/172: a `plugin` name stock Beancount 3.2.3 cannot import ran the
 * engine's native plugin of that name and read clean, so `rename_accounts`
 * renamed accounts in every hosted report while bean-check refused the line.
 */
async function verifyEngineOnlyPluginsRefused(): Promise<void> {
  const main = "main.bean";
  const rename =
    "plugin \"beancount.plugins.rename_accounts\" \"{'Expenses:Qa20261130:Probe': 'Expenses:Qa20261130:Renamed'}\"";
  const source = [
    'option "operating_currency" "USD"',
    "2026-01-01 commodity USD",
    "2026-01-01 open Assets:Cash USD",
    "2026-08-30 open Expenses:Qa20261130:Probe USD",
    '2026-08-30 * "qa-20261130-plugin probe"',
    "  Expenses:Qa20261130:Probe  1.00 USD",
    "  Assets:Cash",
    "",
  ].join("\n");
  const opened = (directives: readonly DirectiveJson[]) =>
    directives.flatMap((d) => (d.type === "open" ? [d.account] : []));

  // Since 0.25 the raw engine refuses the name too, in words about its own
  // builds (w6/m14): the rule keeps the service's. The cue to revisit it: the
  // engine runs its plugin again, or says it otherwise.
  const raw = await withLedger({ [main]: `${rename}\n${source}` }, main, (l) => ({
    directives: l.getDirectives(),
    errors: l.getErrors(),
  }));
  assert(
    !opened(raw.directives).includes("Expenses:Qa20261130:Renamed") &&
      raw.errors.some((e) =>
        e.message.startsWith('Plugin not found: "beancount.plugins.rename_accounts"'),
      ),
    `the raw engine still refuses beancount.plugins.rename_accounts in its own words (got ${JSON.stringify(raw.errors.map((e) => e.message))})`,
  );

  const checked = await parseLedgerFiles({ [main]: `${rename}\n${source}` }, main);
  assert(
    !checked.valid &&
      checked.errors.length === 1 &&
      checked.errors[0]!.code === "E8005" &&
      checked.errors[0]!.file === main &&
      checked.errors[0]!.line === 1 &&
      checked.errors[0]!.message ===
        'Unknown plugin "beancount.plugins.rename_accounts": Beancount.io can\'t run this plugin',
    "the service reports beancount.plugins.rename_accounts unknown on its line",
  );
  assert(
    opened(checked.directives).includes("Expenses:Qa20261130:Probe") &&
      !opened(checked.directives).includes("Expenses:Qa20261130:Renamed"),
    "the check path keeps the account bean-check keeps",
  );
  const queried = await queryLedgerFilesResult(
    { [main]: `${rename}\n${source}` },
    main,
    "SELECT account, sum(position) AS total WHERE account ~ 'Qa20261130' GROUP BY account",
  );
  assert(
    queried.errors.length === 0 &&
      queried.rows.length === 1 &&
      queried.rows[0]![0] === "Expenses:Qa20261130:Probe",
    `BQL reads Expenses:Qa20261130:Probe as bean-query does (got ${JSON.stringify(queried.rows)})`,
  );

  // The live report's rows: each reads invalid, with the error on its line.
  for (const name of [
    "beancount.plugins.rename_accounts",
    "rename_accounts",
    "beancount.plugins.effective_date",
    "effective_date",
    "beancount.plugins.box_accrual",
    "beancount.plugins.long_short",
    "beancount.plugins.document_discovery",
    "beancount.plugins.valuation",
    "beancount.plugins.gain_loss",
    "beancount.plugins.auto_tag",
    "auto_tag",
    "generate_base_ccy_prices",
    "rx_txn_plugin",
    "beancount.plugins.forecast",
    "beancount.plugins.split_expenses",
    "split_expenses",
    "beancount.plugins.zerosum",
    "noduplicates",
    "leafonly",
    "unrealized",
    "beancount.plugins.tag_pending",
    "beancount.plugins.valid_commodities",
    "beancount.plugins.mark_unverified",
    "beancount.plugins.divert_expenses",
  ]) {
    const result = await parseLedgerFiles(
      { [main]: `plugin "${name}"\n${source}` },
      main,
    );
    assert(
      !result.valid &&
        result.errors.length === 1 &&
        result.errors[0]!.code === "E8005" &&
        result.errors[0]!.line === 1 &&
        result.errors[0]!.message.includes(`plugin "${name}"`),
      `plugin "${name}" reads invalid on its line`,
    );
  }

  // What stock imports still loads: its 18 modules, and the fava plugins the
  // service runs itself. `currency_accounts` takes its base account as its
  // config; without one stock's plugin fails (w31-routine/190).
  for (const name of [
    ...[
      "auto",
      "auto_accounts",
      "check_average_cost",
      "check_closing",
      "check_commodity",
      "check_drained",
      "close_tree",
      "coherent_cost",
      "commodity_attr",
      "currency_accounts",
      "implicit_prices",
      "leafonly",
      "noduplicates",
      "nounused",
      "onecommodity",
      "pedantic",
      "sellgains",
      "unique_prices",
    ].map((module) => `beancount.plugins.${module}`),
    "fava.plugins.amortize_over",
    "fava.plugins.forecast",
    "fava.plugins.link_documents",
    "fava.plugins.tag_discovered_documents",
  ]) {
    const config = name.endsWith(".currency_accounts")
      ? ' "Equity:CurrencyAccounts"'
      : "";
    const result = await parseLedgerFiles(
      { [main]: `plugin "${name}"${config}\n${source}` },
      main,
    );
    assert(
      result.valid && result.errors.length === 0,
      `plugin "${name}" still loads clean (got ${JSON.stringify(result.errors.map((e) => e.message))})`,
    );
  }
}

/**
 * w31-routine/173: the engine also runs a native plugin chosen by the last segment of
 * any other dotted path. `foo.rename_accounts` renamed accounts, and the
 * third-party `beancount_reds_plugins.effective_date.effective_date` ran the
 * engine's own `effective_date` and read clean, where stock bean-check cannot
 * import either module.
 */
async function verifyDottedPluginPathsRefused(): Promise<void> {
  const main = "main.bean";
  const source = [
    'option "operating_currency" "USD"',
    "2026-01-01 commodity USD",
    "2026-01-01 open Assets:Cash USD",
    "2026-08-30 open Expenses:Qa20261201:Probe USD",
    '2026-08-30 * "qa-20261201-plugin probe"',
    "  Expenses:Qa20261201:Probe  1.00 USD",
    "  Assets:Cash",
    "",
  ].join("\n");
  const opened = (directives: readonly DirectiveJson[]) =>
    directives.flatMap((d) => (d.type === "open" ? [d.account] : []));
  const rename = `plugin "foo.rename_accounts" "{'Expenses:Qa20261201:Probe': 'Expenses:Qa20261201:Renamed'}"\n${source}`;
  const effective = `plugin "beancount_reds_plugins.effective_date.effective_date"\n${source}`;

  // The cue to drop the rule: the raw engine still picks its plugin by the
  // last segment, accepting effective_date. Since 0.25 it refuses
  // foo.rename_accounts, in words about its own builds (w6/m14).
  const rawRename = await withLedger({ [main]: rename }, main, (l) => ({
    directives: l.getDirectives(),
    errors: l.getErrors(),
  }));
  assert(
    !opened(rawRename.directives).includes("Expenses:Qa20261201:Renamed") &&
      rawRename.errors.some((e) =>
        e.message.startsWith('Python plugin "foo.rename_accounts" requires'),
      ),
    `the raw engine still refuses foo.rename_accounts in its own words (got ${JSON.stringify(rawRename.errors.map((e) => e.message))})`,
  );
  const rawEffective = await withLedger({ [main]: effective }, main, (l) =>
    l.getErrors(),
  );
  assert(
    rawEffective.length === 0,
    `the raw engine still runs its own effective_date for the third-party path (got ${JSON.stringify(rawEffective.map((e) => e.message))})`,
  );

  for (const [name, text] of [
    ["foo.rename_accounts", rename],
    ["beancount_reds_plugins.effective_date.effective_date", effective],
    ["my_plugins.rules", `plugin "my_plugins.rules"\n${source}`],
  ] as const) {
    const checked = await parseLedgerFiles({ [main]: text }, main);
    assert(
      !checked.valid &&
        checked.errors.length === 1 &&
        checked.errors[0]!.code === "E8005" &&
        checked.errors[0]!.file === main &&
        checked.errors[0]!.line === 1 &&
        checked.errors[0]!.message ===
          `Unknown plugin "${name}": Beancount.io can't run this plugin` &&
        checked.errors[0]!.hint?.includes(`Remove the plugin line for "${name}"`) === true,
      `plugin "${name}" reads unknown on its line (got ${JSON.stringify(checked.errors.map((e) => [e.line, e.message]))})`,
    );
    assert(
      opened(checked.directives).includes("Expenses:Qa20261201:Probe") &&
        !opened(checked.directives).includes("Expenses:Qa20261201:Renamed"),
      `the check path keeps the account bean-check keeps under plugin "${name}"`,
    );
  }
  const queried = await queryLedgerFilesResult(
    { [main]: rename },
    main,
    "SELECT account, sum(position) AS total WHERE account ~ 'Qa20261201' GROUP BY account",
  );
  assert(
    queried.errors.length === 0 &&
      queried.rows.length === 1 &&
      queried.rows[0]![0] === "Expenses:Qa20261201:Probe",
    `BQL under foo.rename_accounts reads Expenses:Qa20261201:Probe as bean-query does (got ${JSON.stringify(queried.rows)})`,
  );

  // A misspelled package is pointed at the shipped module it is near.
  const typo = await parseLedgerFiles(
    { [main]: `plugin "beancount.plugin.noduplicates"\n${source}` },
    main,
  );
  assert(
    !typo.valid &&
      typo.errors.length === 1 &&
      typo.errors[0]!.line === 1 &&
      typo.errors[0]!.hint ===
        'Did you mean "beancount.plugins.noduplicates"?',
    `plugin "beancount.plugin.noduplicates" reads unknown with the shipped module as its hint (got ${JSON.stringify(typo.errors.map((e) => [e.line, e.message, e.hint]))})`,
  );
}

/**
 * w31-routine/190, with stock Beancount 3.2.3 and beanquery 0.2.0's answers for the
 * same text. Stock's `currency_accounts` falls back to
 * `Equity:CurrencyAccounts` when its config is not a valid account name, and
 * fails when it has no config. The engine booked the legs under the text as
 * written, outside every root, and ran a config-less line with its default.
 */
async function verifyCurrencyAccountsBase(): Promise<void> {
  const main = "main.bean";
  const plugin = (config?: string) =>
    `plugin "beancount.plugins.currency_accounts"${config === undefined ? "" : ` "${config}"`}`;
  const source = [
    'option "operating_currency" "USD"',
    "2026-01-01 open Assets:Cash",
    "2026-08-30 open Assets:Qa20261201R8:EUR EUR",
    "2026-08-30 open Assets:Qa20261201R8:USD USD",
    '2026-08-30 * "qa-20261201-r8 currency exchange"',
    "  Assets:Qa20261201R8:EUR   100.00 EUR @ 1.10 USD",
    "  Assets:Qa20261201R8:USD  -110.00 USD",
    "",
  ].join("\n");
  const opened = (directives: readonly DirectiveJson[]) =>
    directives.flatMap((d) => (d.type === "open" ? [d.account] : []));
  const legs = async (text: string) =>
    (
      await queryLedgerFilesResult(
        { [main]: text },
        main,
        "SELECT account, sum(position) AS total WHERE account !~ 'Qa2026' GROUP BY account ORDER BY account",
      )
    ).rows.map((row) => row[0]);

  // The cue to drop the blanking of a config-less plugin: the raw engine
  // still runs it with its default base, where stock fails. Since 0.25 it
  // reads an invalid base as stock does (w6/m14).
  const raw = await withLedger(
    { [main]: `${plugin()}\n${source}` },
    main,
    (l) => l.getDirectives(),
  );
  assert(
    opened(raw).includes("Equity:CurrencyAccounts:EUR"),
    "the raw engine still runs a config-less currency_accounts with its default base, so blanking it is load-bearing",
  );

  for (const [config, base] of [
    ["CurrencyAccounts", "Equity:CurrencyAccounts"],
    ["Equity:trading", "Equity:CurrencyAccounts"],
    ["Equity:CA:", "Equity:CurrencyAccounts"],
    ["", "Equity:CurrencyAccounts"],
    ["Equity:Trading", "Equity:Trading"],
    ["  Equity:Trading  ", "Equity:Trading"],
  ] as const) {
    const text = `${plugin(config)}\n${source}`;
    const checked = await parseLedgerFiles({ [main]: text }, main);
    assert(
      checked.valid && checked.errors.length === 0,
      `currency_accounts "${config}" checks clean, as bean-check does (got ${JSON.stringify(checked.errors.map((e) => e.message))})`,
    );
    const expected = [`${base}:EUR`, `${base}:USD`];
    // Stock lists the plugin's opens, on line 0, before a written one of the
    // same day (w6/m14).
    deepStrictEqual(
      opened(checked.directives).filter((a) => !a.includes("Qa2026")),
      [...expected, "Assets:Cash"],
      `currency_accounts "${config}" opens the accounts bean-check opens`,
    );
    deepStrictEqual(
      await legs(text),
      expected,
      `BQL under currency_accounts "${config}" reads ${base}, as bean-query does`,
    );

    const sheet = await new LedgerFinanceService(
      singleFileRepoFactory(text) as never,
      {} as never,
    ).getBalanceSheet({
      ledgerId: "synthetic/currency-accounts",
      userId: undefined,
      conversion: "at_cost",
    });
    for (const currency of ["EUR", "USD"]) {
      const total = [
        sheet.assets_hierarchy_data,
        sheet.liabilities_hierarchy_data,
        sheet.equity_hierarchy_data,
      ].reduce(
        (sum, node) => sum + Number(node.balance_children[currency] ?? "0"),
        0,
      );
      assert(
        Math.abs(total) < 1e-9,
        `the balance sheet under currency_accounts "${config}" balances in ${currency} (got ${total})`,
      );
    }
  }

  // A renamed equity root keeps a valid base under it.
  const capital = `option "name_equity" "Capital"\n${plugin("Capital:CA")}\n${source}`;
  deepStrictEqual(
    await legs(capital),
    ["Capital:CA:EUR", "Capital:CA:USD"],
    "BQL under currency_accounts \"Capital:CA\" with name_equity Capital reads Capital:CA, as bean-query does",
  );

  // No config: stock's plugin fails, and the transaction keeps its price
  // with no neutralizing postings.
  const bare = `${plugin()}\n${source}`;
  const checked = await parseLedgerFiles({ [main]: bare }, main);
  assert(
    !checked.valid &&
      checked.errors.length === 1 &&
      checked.errors[0]!.code === "E8005" &&
      checked.errors[0]!.file === main &&
      checked.errors[0]!.line === 1 &&
      checked.errors[0]!.hint ===
        'Add the base account as its config: plugin "beancount.plugins.currency_accounts" "Equity:CurrencyAccounts"',
    `currency_accounts with no config reads invalid on its line, as bean-check's failed plugin does (got ${JSON.stringify(checked.errors.map((e) => [e.line, e.message, e.hint]))})`,
  );
  deepStrictEqual(
    opened(checked.directives).filter((a) => !a.includes("Qa2026")),
    ["Assets:Cash"],
    "currency_accounts with no config opens no currency account",
  );
  deepStrictEqual(
    await legs(bare),
    [],
    "BQL under currency_accounts with no config reads no currency account, as bean-query does",
  );

  // Every write preview and gate diffs this error list.
  const { factory } = committingRepo({ [main]: source });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/currency-accounts", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        { path: main, content: Buffer.from(bare).toString("base64") },
      ],
    }),
    () => service.getErrors(params),
  );
  assert(
    projected.errorsBefore === 0 &&
      projected.newErrors.length === 1 &&
      projected.newErrors[0]?.source?.lineno === 1,
    `adding currency_accounts with no config previews one new error on its line (got ${JSON.stringify(projected)})`,
  );
  let refusal: unknown;
  try {
    refuseProjectedErrors(projected, "update");
  } catch (error) {
    refusal = error;
  }
  assert(
    refusal instanceof Error &&
      refusal.message.includes(
        'Plugin "beancount.plugins.currency_accounts" needs a configuration string',
      ) &&
      refusal.message.includes("(main.bean:1)"),
    `the write is refused without allowInvalid, naming the plugin's line (got ${String(refusal)})`,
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
 * w21/738: `option "documents"` discovery never ran, so a statement in the
 * documents folder never reached the account's journal. The repository's tree
 * lists the file; only the ledger is read.
 */
async function verifyDocumentDiscovery(): Promise<void> {
  const source = [
    'option "documents" "documents"',
    'plugin "fava.plugins.tag_discovered_documents"',
    "2024-01-01 open Assets:Bank:Checking",
    '2024-02-01 document Assets:Bank:Checking "receipt.pdf"',
    "",
  ].join("\n");
  const statement = "documents/Assets/Bank/Checking/2024-02-01.statement.pdf";
  const factory = singleFileRepoFactory(source);
  const repo = factory.getPublicApiClient;
  factory.getPublicApiClient = async () => {
    const client = await repo();
    client.repos.getTree = async () => ({
      data: {
        tree: [
          { path: "main.bean", type: "blob" },
          { path: "receipt.pdf", type: "blob" },
          { path: statement, type: "blob" },
        ],
        truncated: false,
      },
    });
    return client;
  };
  const journal = new LedgerJournalService(factory as never, {} as never);
  for (const round of ["parsed", "cached"]) {
    const { items } = (await journal.getAccountJournal({
      ledgerId: "synthetic/documents",
      userId: undefined,
      query: { account: "Assets:Bank:Checking" },
    })) as unknown as { items: { entry: Record<string, unknown> }[] };
    const documents = items
      .filter((item) => item.entry.directive_type === "Document")
      .map((item) => [item.entry.filename, item.entry.tags]);
    // fava's tag_discovered_documents marks only the one found in the folder.
    deepStrictEqual(
      documents.sort(),
      [
        [statement, ["discovered"]],
        ["receipt.pdf", []],
      ].sort(),
      `the account journal lists the discovered statement beside the written document (${round})`,
    );
  }
  console.log(
    "✓ option documents discovery reaches the account journal (parsed, cached)",
  );
  // w21/758: a statement dated before its account opened raised nothing, and
  // with a fava plugin an unlocated "unknown account".
  for (const plugin of ["", 'plugin "fava.plugins.tag_discovered_documents"\n']) {
    const early = await parseLedgerFiles(
      {
        "main.beancount": `option "documents" "documents"\n${plugin}2026-03-01 open Assets:Docs\n`,
      },
      "main.beancount",
      {
        today: "2099-01-01",
        repoPaths: [
          "main.beancount",
          "documents/Assets/Docs/2026-02-01.statement.pdf",
        ],
      },
    );
    const shown = early.errors.map((e) => `${e.file}:${e.line} ${e.message}`);
    assert(
      JSON.stringify(shown) ===
        JSON.stringify([
          `main.beancount:1 Invalid reference to inactive account 'Assets:Docs' (document "documents/Assets/Docs/2026-02-01.statement.pdf")`,
        ]),
      `a statement before its account's open is refused once, located (got ${JSON.stringify(shown)})`,
    );
  }
  // w31-routine/342: a statement of an account never opened raised nothing, and with
  // a fava plugin an unlocated "unknown account". bean-check reports the
  // note and the statement; auto_accounts opens the account on its first
  // use, the statement included, and reads both clean.
  const card = "docs/Liabilities/Card/2026-02-01.statement.pdf";
  const cardLedger = (plugins: string, uses: string) =>
    parseLedgerFiles(
      {
        "main.bean": `option "operating_currency" "USD"\noption "documents" "docs"\n${plugins}2026-01-01 open Assets:Cash USD\n${uses}`,
      },
      "main.bean",
      { today: "2099-01-01", repoPaths: ["main.bean", card] },
    );
  const noted = '2026-01-01 note Liabilities:Card "card statement arrived"\n';
  for (const plugin of ["", 'plugin "fava.plugins.link_documents"\n']) {
    const unopened = await cardLedger(plugin, noted);
    const shown = unopened.errors
      .map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`)
      .sort();
    deepStrictEqual(
      shown,
      [
        `main.bean:2 E1001 Invalid reference to unknown account 'Liabilities:Card' (document "${card}")`,
        `main.bean:${plugin ? 5 : 4} E1001 Invalid reference to unknown account 'Liabilities:Card'`,
      ].sort(),
      `a statement of an account never opened is refused once, located (${plugin || "no plugin"})`,
    );
  }
  const charged = '2026-03-01 * "Charge"\n  Liabilities:Card  -1 USD\n  Assets:Cash\n';
  for (const [uses, firstUse] of [
    [noted, "2026-01-01"],
    [charged, "2026-02-01"],
  ] as const) {
    const auto = await cardLedger(
      'plugin "beancount.plugins.auto_accounts"\nplugin "fava.plugins.link_documents"\n',
      uses,
    );
    deepStrictEqual(
      auto.errors.map((e) => e.message),
      [],
      `auto_accounts opens the statement's account (first use ${firstUse})`,
    );
    deepStrictEqual(
      auto.directives.flatMap((d) =>
        d.type === "open" && d.account === "Liabilities:Card" ? [d.date] : [],
      ),
      [firstUse],
      "on its first use, the statement included",
    );
  }
  console.log(
    "✓ a discovered statement of an account never opened is reported, located (w31-routine/342)",
  );
  // w31-routine/021: a mistyped root is reported, through the fava plugins' second
  // validation too, and a ledger in a subfolder resolves its root from there.
  for (const plugin of ["", 'plugin "fava.plugins.tag_discovered_documents"\n']) {
    const mistyped = await parseLedgerFiles(
      {
        "books/main.beancount": `${plugin}option "documents" "qa-receipts"\n2026-03-01 open Assets:Docs\n`,
      },
      "books/main.beancount",
      {
        today: "2099-01-01",
        repoPaths: [
          "books/main.beancount",
          "qa-receipts/Assets/Docs/2026-04-01.statement.pdf",
        ],
      },
    );
    const shown = mistyped.errors.map(
      (e) => `${e.file}:${e.line} ${e.severity} ${e.message}`,
    );
    assert(
      !mistyped.valid &&
        JSON.stringify(shown) ===
          JSON.stringify([
            `books/main.beancount:${plugin ? 2 : 1} error Document root 'books/qa-receipts' does not exist`,
          ]) &&
        !mistyped.directives.some((directive) => directive.type === "document"),
      `a documents root missing from the repository is refused once, located (got ${JSON.stringify(shown)})`,
    );
  }
  console.log("✓ a documents root that does not exist is reported (w31-routine/021)");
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
 * w31-routine/138: stock bean-check 3.2.3 drops a transaction's only posting when it
 * has no amount and reports nothing, as the engine does since 0.25 (w6/m14).
 * It drops one with a price too, where stock refuses it `Could not resolve
 * units currency`, which `cost-currency.ts` reports. Each control here is
 * refused or accepted as stock does it.
 */
async function verifyLoneElidedPosting(): Promise<void> {
  const ledger = (...entry: string[]) => ({
    "main.bean": [
      'option "operating_currency" "USD"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Assets:Bank:Checking USD",
      "2026-01-01 open Expenses:Food:Coffee USD",
      "",
      ...entry,
      "",
    ].join("\n"),
  });
  const lone = '2026-09-07 * "qa" "single elided posting"\n  Assets:Cash';
  const files = ledger(lone);
  const priced = await rawValidate(
    ledger('2026-09-07 * "qa" "priced"', "  Assets:Cash @ 1 EUR"),
    "main.bean",
  );
  assert(
    !priced.errors.some((e) => e.severity === "error"),
    `the raw engine still drops a lone posting with a price and reports nothing, so cost-currency.ts's refusal is load-bearing (got ${JSON.stringify(priced.errors.map((e) => e.message))})`,
  );
  const snapshot = await parseLedgerFiles(files, "main.bean");
  const entry = snapshot.directives.find(
    (d) => d.type === "transaction",
  ) as Extract<DirectiveJson, { type: "transaction" }>;
  assert(
    snapshot.valid &&
      !snapshot.errors.some((e) => e.severity === "error") &&
      entry.postings.length === 0,
    `a lone elided posting is dropped and checks clean, as stock does (got ${JSON.stringify(snapshot.errors.map((e) => e.message))}, ${entry.postings.length} postings)`,
  );
  const journal = new LedgerJournalService(
    singleFileRepoFactory(files["main.bean"]) as never,
    {} as never,
  );
  const params = { ledgerId: "synthetic/lone-elided", userId: undefined };
  const row = (await journal.getJournal(params)).data.find(
    (item) => item.narration === "single elided posting",
  ) as unknown as { entry_hash: string } | undefined;
  const context =
    row === undefined
      ? undefined
      : await journal.getContext({ ...params, entryHash: row.entry_hash });
  assert(
    context?.slice === lone,
    `the entry booked without its posting still opens its own text (got ${JSON.stringify(context?.slice)})`,
  );
  const rows = await queryLedgerFiles(
    files,
    "main.bean",
    "SELECT date, account, position WHERE payee = 'qa'",
  );
  assert(
    rows.rows.length === 0,
    `BQL returns no posting for it, as bean-query does (got ${JSON.stringify(rows.rows)})`,
  );
  for (const [label, entryLines, valid] of [
    [
      "an elided posting beside a zero one",
      [
        '2026-09-07 * "qa" "zero"',
        "  Assets:Cash",
        "  Expenses:Food:Coffee 0 USD",
      ],
      true,
    ],
    [
      "a pair of elided postings",
      ['2026-09-07 * "qa" "two"', "  Assets:Cash", "  Assets:Bank:Checking"],
      false,
    ],
    [
      "a lone elided posting with a price",
      ['2026-09-07 * "qa" "priced"', "  Assets:Cash @ 1 EUR"],
      false,
    ],
    [
      "a lone elided posting at cost",
      ['2026-09-07 * "qa" "costed"', "  Assets:Cash {1 EUR}"],
      false,
    ],
  ] as const) {
    const checked = await parseLedgerFiles(
      ledger(...entryLines),
      "main.bean",
    );
    assert(
      checked.valid === valid,
      `${label} is ${valid ? "accepted" : "refused"}, as stock does (got ${JSON.stringify(checked.errors.map((e) => e.message))})`,
    );
  }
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

/**
 * w31-routine/184, with stock Beancount 3.2.3 and beanquery 0.2.0's answers for the
 * same files:
 *
 * - Text after an option's value is a syntax error, and stock applies no
 *   option from that line, in the entry file or an included one. The engine
 *   applies it, with or without an error of its own, so the parse never hands
 *   it the line and reports stock's error itself.
 * - The `value()` target check knows an operating currency declared only in
 *   an included file, as `/options` lists it, and `value()` with no target
 *   answers as stock does on that ledger: in each position's cost currency,
 *   not the operating one.
 */
async function verifyOptionTrailersAndIncludedValueTargets(): Promise<void> {
  const trailers: FileMap = {
    "main.bean": [
      'option "title" "T"',
      'option "operating_currency" "GBP"',
      'option "operating_currency" "CHF" "USD"',
      'option "title" "B" extra',
      'include "b.bean"',
      "2026-01-01 open Assets:Cash",
      "",
    ].join("\n"),
    "b.bean": [
      'option "operating_currency" "EUR"',
      'option "operating_currency" "JPY" X',
      "",
    ].join("\n"),
  };
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(trailers, "main.bean");
  const rawOptions = raw.getOptions();
  raw.free();
  assert(
    rawOptions.operating_currencies?.includes("CHF") === true &&
      rawOptions.title === "B",
    `the raw engine still applies an option with text after its value (got ${JSON.stringify(rawOptions)}); once it does not, drop withoutOptionsWithTrailers`,
  );
  const snapshot = await parseLedgerFiles(trailers, "main.bean");
  deepStrictEqual(
    {
      title: snapshot.options.title,
      operating: snapshot.options.operating_currencies,
      errors: snapshot.errors
        .filter((error) => error.severity === "error")
        .map((error) => `${error.file}:${error.line} ${error.message}`),
    },
    {
      title: "T",
      operating: ["GBP", "EUR"],
      errors: [
        "main.bean:3 syntax error, unexpected STRING, expecting end of file or EOL: nothing may follow an option's name and value, so the option is not applied",
        "main.bean:4 Invalid token: 'extra'",
        "b.bean:2 syntax error, unexpected CAPITAL, expecting end of file or EOL: nothing may follow an option's name and value, so the option is not applied",
      ],
    },
    "an option with text after its value is applied nowhere and reported where stock reports it",
  );

  const valued = (settings: string): FileMap => ({
    "main.bean": [
      'include "settings.bean"',
      "2026-01-01 open Assets:Bank",
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Equity:Opening",
      '2026-01-02 * "Buy"',
      "  Assets:Broker  10 HOOL {50 USD}",
      "  Assets:Bank  100 GBP",
      "  Equity:Opening",
      "2026-01-03 price HOOL 54 USD",
      "2026-01-03 price USD 0.9 EUR",
      "2026-01-03 price GBP 1.2 EUR",
      "",
    ].join("\n"),
    "settings.bean": settings,
  });
  const included = valued('option "operating_currency" "CHF"\n');
  const target = await queryLedgerFilesResult(
    included,
    "main.bean",
    "SELECT value(position, 'CHF') FROM postings",
  );
  assert(
    target.rows.length > 0 &&
      !target.errors.some((error) => error.severity === "error"),
    `a value() target declared only in an included file is a currency the ledger knows (got ${JSON.stringify(target.errors)})`,
  );
  const untargeted = await queryLedgerFilesResult(
    valued('option "operating_currency" "EUR"\n'),
    "main.bean",
    "SELECT account, value(position) WHERE account ~ '^Assets' ORDER BY account",
  );
  deepStrictEqual(
    untargeted.rows,
    [
      ["Assets:Bank", { number: "100", currency: "GBP" }],
      ["Assets:Broker", { number: "540", currency: "USD" }],
    ],
    `value() with no target values in the cost currency, as stock does, whatever the operating currency (got ${JSON.stringify(untargeted)})`,
  );
}

/**
 * w31-routine/335, with stock Beancount 3.2.3's `bean-check` answers for the same
 * files: stock checks each file's `option` lines, and each `open` there,
 * against the options that file has set by that line, though it applies an
 * included file's options nowhere else. The raw engine checks every `open`
 * against the entry point's roots, wherever it stands; once it reads an
 * included file's own roots, the E1005 half of `withStockAccountNameErrors`
 * can go.
 */
async function verifyIncludedFileOptions(): Promise<void> {
  const errorsOf = async (files: FileMap) =>
    (await parseLedgerFiles(files, "main.bean")).errors
      .filter((error) => error.severity === "error")
      .map((error) => `${error.file}:${error.line} ${error.message}`);

  const renamedInMain: FileMap = {
    "main.bean":
      'option "name_assets" "Aktiva"\noption "name_expenses" "Ausgaben"\ninclude "sub/b.bean"\n',
    "sub/b.bean": [
      "2026-01-01 open Assets:Bank",
      "2026-01-01 open Expenses:Food",
      '2026-01-02 * "x"',
      "  Assets:Bank  -10 EUR",
      "  Expenses:Food",
      "",
    ].join("\n"),
  };
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(renamedInMain, "main.bean");
  // Since 0.25 it checks each posting's account too (w6/m14).
  const rawErrors = raw
    .getErrors()
    .map((error) => `${error.code} ${error.file}:${error.line}`);
  raw.free();
  assert(
    ["E1005 sub/b.bean:1", "E1005 sub/b.bean:2"].every((each) =>
      rawErrors.includes(each),
    ),
    `the raw engine still checks an included file's open against the entry point's roots (got ${JSON.stringify(rawErrors)}); once it does not, drop the E1005 half of withStockAccountNameErrors`,
  );

  const clean: Record<string, FileMap> = {
    "Beancount's roots, in a file that does not rename them": renamedInMain,
    "an included file's own root": {
      "main.bean": 'include "b.bean"\n',
      "b.bean": [
        'option "name_assets" "Aktiva"',
        "",
        "2026-01-01 open Aktiva:Bank EUR",
        "2026-01-01 open Equity:Opening",
        '2026-01-02 * "x"',
        "  Aktiva:Bank  10 EUR",
        "  Equity:Opening",
        "",
      ].join("\n"),
    },
    "a root renamed below the line": {
      "main.bean": [
        "2026-01-01 open Assets:Kasse",
        "2026-01-01 open Equity:Opening",
        '2026-01-02 * "x"',
        "  Assets:Kasse  10 EUR",
        "  Equity:Opening",
        'option "name_assets" "Aktiva"',
        "",
      ].join("\n"),
    },
    "a root an included file renames back": {
      "main.bean": 'include "b.bean"\n',
      "b.bean": [
        'option "name_assets" "Aktiva"',
        "2026-01-01 open Aktiva:Bank",
        'option "name_assets" "Assets"',
        "2026-01-01 open Assets:Other",
        "",
      ].join("\n"),
    },
  };
  for (const [label, files] of Object.entries(clean)) {
    deepStrictEqual(await errorsOf(files), [], `${label} reads clean`);
  }
  deepStrictEqual(
    await errorsOf({
      "main.bean": 'option "name_assets" "Aktiva"\ninclude "b.bean"\n',
      "b.bean": "2026-01-01 open Aktiva:Bank\n",
    }),
    ["b.bean:1 Invalid account name: Aktiva:Bank"],
    "a root only the entry point renames is refused in an included file",
  );

  deepStrictEqual(
    await errorsOf({
      "main.bean": [
        'option "operating_currency" "EUR"',
        'include "b.bean"',
        "2026-01-01 open Assets:Kasse",
        "",
      ].join("\n"),
      "b.bean": [
        'option "bogus_option" "x"',
        'option "filename" "x"',
        'option "inferred_tolerance_default" "USD"',
        'option "display_precision" "bad"',
        'option "tolerance_multiplier" "abc"',
        'option "plugin_processing_mode" "weird"',
        'option "inferred_tolerance_multiplier" "0.6"',
        'option "allow_deprecated_none_for_tags_and_links" "TRUE"',
        'option "tolerance_multiplier" "Infinity"',
        "",
      ].join("\n"),
    }),
    [
      "b.bean:1 Invalid option: 'bogus_option'",
      "b.bean:2 Option 'filename' may not be set",
      "b.bean:3 Error for option 'inferred_tolerance_default': Invalid value 'USD'",
      "b.bean:4 Error for option 'display_precision': Invalid value 'bad'",
      "b.bean:5 Error for option 'tolerance_multiplier': Impossible to create Decimal instance from abc: [<class 'decimal.ConversionSyntax'>]",
      "b.bean:6 Error for option 'plugin_processing_mode': Invalid value 'weird'",
      "b.bean:7 Renamed to 'tolerance_multiplier'.",
      "b.bean:8 Allowing None for tags and link will go away eventually.",
    ],
    "an included file's option lines are checked as stock checks them",
  );
}

/**
 * w31-routine/139: stock bean-check 3.2.3 keeps the last value of a scalar option set
 * twice, and reads any value of `render_commas` and
 * `infer_tolerance_from_cost` (`on` turns the second one on), all without a
 * word. The engine refuses each; the rows here check clean or refuse as stock
 * does.
 */
async function verifyStockOptionSpellings(): Promise<void> {
  const ledger = (...options: string[]) => ({
    "main.bean": [
      'option "title" "QA"',
      'option "operating_currency" "USD"',
      ...options,
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Assets:Brokerage VTI,USD",
      '2026-01-02 * "Buy"',
      "  Assets:Brokerage  10.0 VTI {1.0001 USD}",
      "  Assets:Cash  -10.03 USD",
      "",
    ].join("\n"),
  });
  // The cost widens the tolerance to about 0.05 USD only with the flag on.
  const on = ['option "infer_tolerance_from_cost" "TRUE"'];
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    ledger(
      'option "title" "qa second title"',
      'option "render_commas" "yes"',
      'option "infer_tolerance_from_cost" "on"',
    ),
    "main.bean",
  );
  const rawFound = raw.getErrors();
  const rawErrors = rawFound.map((error) => error.message);
  raw.free();
  // Since 0.25 the raw engine reads both booleans as stock does and reports a
  // scalar set twice as a warning on its line, so the service no longer
  // rewrites either (w6/m14).
  assert(
    rawFound.length === 1 &&
      rawFound[0]!.code === "E7003" &&
      rawFound[0]!.severity === "warning" &&
      rawFound[0]!.line === 3 &&
      rawErrors[0] ===
        'Option "title" is set more than once; the last value wins',
    `the raw engine reads both booleans as stock does and warns of the title set twice on its line (got ${JSON.stringify(rawFound.map((e) => `${e.severity} ${e.code} ${e.line} ${e.message}`))})`,
  );
  for (const [label, options, valid] of [
    [
      "booking_method set twice",
      [
        'option "booking_method" "FIFO"',
        'option "booking_method" "LIFO"',
        ...on,
      ],
      true,
    ],
    [
      "name_income set twice",
      ['option "name_income" "Income"', 'option "name_income" "Income"', ...on],
      true,
    ],
    [
      "render_commas yes, no and maybe",
      [
        'option "render_commas" "yes"',
        'option "render_commas" "no"',
        'option "render_commas" "maybe"',
        ...on,
      ],
      true,
    ],
    ["the title set twice", ['option "title" "qa second title"', ...on], true],
    [
      "infer_tolerance_from_cost on",
      ['option "infer_tolerance_from_cost" "on"'],
      true,
    ],
    [
      "infer_tolerance_from_cost escaped name with on (w31-routine/561)",
      ['option "infer_t\\olerance_from_cost" "on"'],
      true,
    ],
    [
      "infer_tolerance_from_cost escaped value \\on (w31-routine/561)",
      ['option "infer_tolerance_from_cost" "\\on"'],
      true,
    ],
    [
      "infer_tolerance_from_cost glued escaped name and \\on (w31-routine/561)",
      ['option"infer_t\\olerance_from_cost""\\on"'],
      true,
    ],
    ["infer_tolerance_from_cost TRUE", on, true],
    // Stock reads `yes`, `o\n` (newline) and `\true` (tab) as false here, so
    // the buy does not balance.
    [
      "infer_tolerance_from_cost yes",
      ['option "infer_tolerance_from_cost" "yes"'],
      false,
    ],
    [
      "infer_tolerance_from_cost escaped newline o\\n (w31-routine/561)",
      ['option "infer_tolerance_from_cost" "o\\n"'],
      false,
    ],
    [
      "infer_tolerance_from_cost escaped tab \\true (w31-routine/561)",
      ['option "infer_tolerance_from_cost" "\\true"'],
      false,
    ],
    ["booking_method BOGUS", ['option "booking_method" "BOGUS"', ...on], false],
    [
      "inferred_tolerance_multiplier abc",
      ['option "inferred_tolerance_multiplier" "abc"', ...on],
      false,
    ],
  ] as const) {
    const checked = await parseLedgerFiles(ledger(...options), "main.bean");
    const errors = checked.errors.filter((e) => e.severity === "error");
    assert(
      checked.valid === valid && (errors.length === 0) === valid,
      `${label} is ${valid ? "accepted" : "refused"}, as stock does (got ${JSON.stringify(checked.errors.map((e) => `${e.severity} ${e.code} ${e.message}`))})`,
    );
  }
  // 0.25 warns (E7011) of a boolean value it reads as false; stock reads it
  // as false without a word, so the service drops the warning (w6/m14).
  const rawFalse = mod.Ledger.fromFiles(
    ledger('option "render_commas" "maybe"', ...on),
    "main.bean",
  );
  const rawFalseFound = rawFalse
    .getErrors()
    .map((error) => `${error.severity} ${error.code}`);
  rawFalse.free();
  assert(
    JSON.stringify(rawFalseFound) === '["warning E7011"]',
    `the raw engine warns (E7011) of render_commas "maybe" (got ${JSON.stringify(rawFalseFound)})`,
  );
  for (const option of [
    'option "render_commas" "maybe"',
    'option "insert_pythonpath" " TRUE"',
    'option "use_precise_interpolation" ""',
  ]) {
    const checked = await parseLedgerFiles(ledger(option, ...on), "main.bean");
    assert(
      checked.errors.length === 0,
      `${option} checks without a word, as stock does (got ${JSON.stringify(checked.errors.map((e) => `${e.severity} ${e.code} ${e.message}`))})`,
    );
  }
  for (const falseValue of ["yes", "o\\n"]) {
    const checked = await parseLedgerFiles(
      ledger(`option "infer_tolerance_from_cost" "${falseValue}"`),
      "main.bean",
    );
    assert(
      checked.errors.every((e) => e.code === "E3001"),
      `infer_tolerance_from_cost "${falseValue}" reports only the unbalanced buy, as stock does (got ${JSON.stringify(checked.errors.map((e) => e.message))})`,
    );
  }
  const repeated = await parseLedgerFiles(
    ledger('option "title" "qa second title"', ...on),
    "main.bean",
  );
  assert(
    repeated.errors.some(
      (e) => e.severity === "warning" && e.code === "E7003" && e.line === 3,
    ),
    `a repeated option stays listed as a warning on its later line (got ${JSON.stringify(repeated.errors)})`,
  );
  console.log(
    "✓ a scalar option set twice and Beancount's boolean spellings check as bean-check does, a value read as false without a word (w31-routine/139, w6/m14)",
  );
}

/**
 * w31-routine/140: stock bean-check 3.2.3 refuses a posting held at cost whose units
 * are zero, `Amount is zero: "0 VTI"` on the posting's line; the engine booked
 * it as an empty lot and reported nothing, and since 0.25 reports it in its
 * own words (E4006, w6/m14), which give way to stock's. An empty cost, and a
 * price without one, stay clean as in stock, and a negative cost is the
 * engine's own E4005.
 */
async function verifyZeroUnitsAtCost(): Promise<void> {
  const MAIN = [
    'option "operating_currency" "USD"',
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Assets:Eur",
    "2026-01-01 open Assets:Broker",
    "",
  ].join("\n");
  const BUY = [
    '2026-08-01 * "qa" "buy"',
    "  Assets:Broker  10 VTI {5 USD}",
    "  Assets:Cash  -50 USD",
    "",
  ].join("\n");
  const entry = (posting: string, other = "Assets:Cash  0 USD") =>
    [
      '2026-09-01 * "qa" "zero units at cost"',
      `  ${posting}`,
      `  ${other}`,
      "",
    ].join("\n");
  const fixture = `${MAIN}${entry("Assets:Broker  0 VTI {5 USD}")}`;
  // Without the compat layer, which leaves the engine's own finding out.
  const rawLedger = (await loadRawRustledger()).Ledger.fromFiles(
    { "main.bean": fixture },
    "main.bean",
  );
  const raw = { errors: rawLedger.getErrors() };
  rawLedger.free();
  assert(
    raw.errors.some((e) => e.code === "E4006") &&
      !raw.errors.some((e) => e.message === 'Amount is zero: "0 VTI"'),
    `the raw engine still does not say stock's "Amount is zero", so zero-units-at-cost.ts is load-bearing (got ${JSON.stringify(raw.errors.map((e) => e.message))})`,
  );
  const rows: Array<[string, string, string, string[]]> = [
    [
      "zero units at cost",
      "",
      "Assets:Broker  0 VTI {5 USD}",
      ['6 ZERO_UNITS_AT_COST Amount is zero: "0 VTI"'],
    ],
    [
      "0.00 units at cost",
      "",
      "Assets:Broker  0.00 VTI {5 USD}",
      ['6 ZERO_UNITS_AT_COST Amount is zero: "0.00 VTI"'],
    ],
    [
      "a zero sale at the lot's cost",
      BUY,
      "Assets:Broker  0 VTI {5 USD}",
      ['9 ZERO_UNITS_AT_COST Amount is zero: "0 VTI"'],
    ],
    ["a zero sale at an empty cost", BUY, "Assets:Broker  0 VTI {}", []],
    ["a zero conversion at a price", "", "Assets:Eur  0 EUR @ 1.1 USD", []],
  ];
  for (const [label, before, posting, expected] of rows) {
    const snapshot = await parseLedgerFiles(
      { "main.bean": `${MAIN}${before}${entry(posting)}` },
      "main.bean",
    );
    const errors = snapshot.errors
      .filter((e) => e.severity === "error")
      .map((e) => `${e.line} ${e.code} ${e.message}`);
    deepStrictEqual(errors, expected, `${label}: ${JSON.stringify(errors)}`);
    assert(
      snapshot.valid === (expected.length === 0),
      `${label} is ${expected.length === 0 ? "accepted" : "refused on its posting's line"}, as stock does`,
    );
  }
  const negative = await parseLedgerFiles(
    {
      "main.bean": `${MAIN}${entry("Assets:Broker  2 VTI {-5 USD}", "Assets:Cash  10 USD")}`,
    },
    "main.bean",
  );
  assert(
    negative.errors.map((e) => e.code).join() === "E4005",
    `a negative cost is still the engine's own E4005, alone (got ${JSON.stringify(negative.errors.map((e) => e.message))})`,
  );
  const empty = await queryLedgerFiles(
    { "main.bean": fixture },
    "main.bean",
    "SELECT position WHERE account = 'Assets:Broker'",
  );
  assert(
    empty.rows.length === 1,
    `the posting stays booked, as stock keeps it (got ${JSON.stringify(empty.rows)})`,
  );

  // Every write preview and gate diffs this error list.
  const { factory } = committingRepo({ "main.bean": MAIN });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/zero-units", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(fixture).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  assert(
    projected.errorsBefore === 0 &&
      projected.newErrors.length === 1 &&
      projected.newErrors[0]?.message === 'Amount is zero: "0 VTI"' &&
      projected.newErrors[0]?.source?.lineno === 6,
    `a write appending it previews one new error on the posting's line (got ${JSON.stringify(projected)})`,
  );
  let refusal = "";
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = (error as Error).message;
  }
  assert(
    refusal.includes('Amount is zero: "0 VTI" (main.bean:6)'),
    `the write is refused without allowInvalid, naming the posting (got ${JSON.stringify(refusal)})`,
  );
}

/**
 * w31-routine/174: stock bean-check 3.2.3 divides a `@@` total price and a `{{…}}`
 * total cost into a per-unit figure at 28 significant digits, so
 * `3 EUR @@ 100 USD` against `-100 USD` leaves `-1E-26` and is refused at the
 * transaction's line; the engine weighs the total at face value and reads it
 * clean. Each expected line and residual below is what stock prints for the
 * same text, and the controls are clean in stock too.
 */
async function verifyTotalRounding(): Promise<void> {
  const MAIN = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Assets:Euro EUR",
    "2026-01-01 open Assets:Broker",
    "",
  ].join("\n");
  const entry = (posting: string, cashLeg: string, date = "2026-09-01") =>
    [`${date} * "qa" "total"`, `  ${posting}`, `  Assets:Cash${cashLeg}`, ""].join(
      "\n",
    );
  const repro = entry("Assets:Euro  3 EUR @@ 100 USD", "  -100 USD");
  const raw = await rawValidate({ "main.bean": `${MAIN}${repro}` }, "main.bean");
  assert(
    raw.valid,
    `the raw engine still weighs a total price at face value, so its rule is load-bearing (got ${JSON.stringify(raw.errors.map((e) => e.message))})`,
  );
  const off = (residual: string, line = 4) =>
    `${line} E3001 Transaction does not balance: residual ${residual} USD`;
  const BUY = entry("Assets:Broker  3 QAV {{100.00 USD}}", "  -100.00 USD");
  const rows: Array<[string, string, string[]]> = [
    ["a total price", repro, [off("-0.00000000000000000000000001")]],
    [
      "a total cost",
      entry("Assets:Broker  3 QAV {{100 USD}}", "  -100 USD"),
      [off("-0.00000000000000000000000001")],
    ],
    [
      "a negative total price",
      entry("Assets:Euro  -3 EUR @@ 100 USD", "  100 USD"),
      [off("0.00000000000000000000000001")],
    ],
    [
      "a total of 1 over 3 units",
      entry("Assets:Euro  3 EUR @@ 1 USD", "  -1 USD"),
      [off("-0.0000000000000000000000000001")],
    ],
    [
      "a sale at cost from a total-cost lot",
      `${BUY}${entry("Assets:Broker  -3 QAV {}", "  100 USD", "2026-09-02")}`,
      [off("0.00000000000000000000000001", 7)],
    ],
    [
      "two decimals' tolerance",
      entry("Assets:Euro  3 EUR @@ 100.00 USD", "  -100.00 USD"),
      [],
    ],
    [
      "a quotient that rounds back",
      `${entry("Assets:Euro  7 EUR @@ 1000 USD", "  -1000 USD")}${entry("Assets:Broker  7 VTI {{1000 USD}}", "  -1000 USD")}`,
      [],
    ],
    ["an elided cash leg", entry("Assets:Euro  3 EUR @@ 100 USD", ""), []],
    [
      "a ledger's inferred_tolerance_default",
      `option "inferred_tolerance_default" "*:0.001"\n${repro}`,
      [],
    ],
    [
      "an imbalance the engine reports itself",
      entry("Assets:Euro  3 EUR @@ 101 USD", "  -100 USD"),
      [off("1")],
    ],
  ];
  for (const [label, text, expected] of rows) {
    const snapshot = await parseLedgerFiles(
      { "main.bean": `${MAIN}${text}` },
      "main.bean",
    );
    const errors = snapshot.errors
      .filter((e) => e.severity === "error")
      .map((e) => `${e.line} ${e.code} ${e.message}`);
    deepStrictEqual(errors, expected, `${label}: ${JSON.stringify(errors)}`);
  }
  const fromCost = await parseLedgerFiles(
    {
      "main.bean": `option "infer_tolerance_from_cost" "TRUE"\n${MAIN}${entry("Assets:Euro  10.5 EUR @@ 21 USD", "  -20.7 USD")}`,
    },
    "main.bean",
  );
  deepStrictEqual(
    fromCost.errors.map((e) => `${e.line} ${e.message}`),
    ["5 Transaction does not balance: residual 0.3 USD"],
    "under infer_tolerance_from_cost a total price widens by its per-unit price, as stock's does",
  );
  // w31-routine/230: stock caps each cost's share at 0.5, which the engine did not,
  // so `0.05 × 101 = 5.05` covered the -0.6 here. Since 0.25 the raw engine
  // caps it too, and the service no longer rechecks it (w6/m14). Stock's
  // verdict per row.
  const capped = (posting: string) =>
    `option "infer_tolerance_from_cost" "TRUE"\n${MAIN}${entry(posting, "  -1081.3 USD")}`;
  const COST = capped("Assets:Broker  10.7 QAX {101 USD}");
  const rawCost = await rawValidate({ "main.bean": COST }, "main.bean");
  assert(
    rawCost.errors.some(
      (e) => e.message === "Transaction does not balance: residual -0.6 USD",
    ),
    `the raw engine caps a cost's share at stock's 0.5 (got ${JSON.stringify(rawCost.errors.map((e) => e.message))})`,
  );
  const capRows: Array<[string, string, string[]]> = [
    ["a per-unit cost", COST, [off("-0.6", 5)]],
    [
      "a total cost",
      capped("Assets:Broker  10.7 QAX {{1080.7 USD}}"),
      [off("-0.6", 5)],
    ],
    ["a price", capped("Assets:Euro  10.7 EUR @ 101 USD"), [off("-0.6", 5)]],
    ["a cost and a price", capped("Assets:Broker  10.7 QAX {101 USD} @ 110 USD"), []],
  ];
  for (const [label, text, expected] of capRows) {
    const snapshot = await parseLedgerFiles({ "main.bean": text }, "main.bean");
    deepStrictEqual(
      snapshot.errors
        .filter((e) => e.severity === "error")
        .map((e) => `${e.line} ${e.code} ${e.message}`),
      expected,
      `under infer_tolerance_from_cost, ${label} widens by stock's capped share (w31-routine/230)`,
    );
  }
  console.log(
    "✓ under infer_tolerance_from_cost a cost's share is capped at 0.5, as stock caps it (w31-routine/230)",
  );
  // w31-routine/231: stock books a sale that takes a whole lot at the lot's units and
  // reads its tolerance from them; the engine keeps the written units. The
  // sale is on line 8. Stock's verdict per row.
  const wholeLot = (lot: string, sale: string, cashLeg: string, head = "") =>
    `option "infer_tolerance_from_cost" "TRUE"\n${head}${MAIN}${entry(`Assets:Broker  ${lot} QAY {465 USD}`, "  -2790 USD", "2026-01-02")}${entry(`Assets:Broker  ${sale}`, `  ${cashLeg} USD`, "2026-01-09")}`;
  const WHOLE = wholeLot("6.0", "-6 QAY {}", "2789.6");
  const rawWhole = await rawValidate({ "main.bean": WHOLE }, "main.bean");
  assert(
    !rawWhole.valid,
    `the raw engine still weighs a whole-lot sale at its written units, so stockBookedUnits in booked-units.ts is load-bearing (w31-routine/231; got ${JSON.stringify(rawWhole.errors.map((e) => e.message))})`,
  );
  const fifo = 'option "booking_method" "FIFO"\n';
  // sellgains reads the same booked units for its tolerance and figures.
  const sellGains = (lot: string, sold: string) =>
    `plugin "beancount.plugins.sellgains"\noption "infer_tolerance_from_cost" "TRUE"\n${MAIN}2026-01-01 open Income:Gains\n${entry(`Assets:Broker  ${lot} QAY {465 USD}`, "  -2790 USD", "2026-01-02")}2026-01-09 * "qa" "sell"\n  Assets:Broker  ${sold} QAY {465 USD} @ 240.31 USD\n  Assets:Cash  1441.0 USD\n  Income:Gains  1349.0 USD\n`;
  const lotRows: Array<[string, string, string[]]> = [
    ["-6 QAY {} from a 6.0 lot", WHOLE, []],
    [
      "-6 QAY {465 USD} @ 240.31 USD from a 6.0 lot",
      wholeLot("6.0", "-6 QAY {465 USD} @ 240.31 USD", "2789.5"),
      [],
    ],
    [
      "-6.0 QAY {} from a 6 lot",
      wholeLot("6", "-6.0 QAY {}", "2789.6"),
      [off("-0.4", 8)],
    ],
    [
      "-6.0 QAY {} from a 6 lot, balanced",
      wholeLot("6", "-6.0 QAY {}", "2790.0"),
      [],
    ],
    [
      "a partial sale, -3 QAY {} from a 6.0 lot",
      wholeLot("6.0", "-3 QAY {}", "1394.6"),
      [off("-0.4", 8)],
    ],
    [
      "a FIFO sale of a 6.0 lot written -6",
      wholeLot("6.0", "-6 QAY {}", "2789.6", fifo),
      [],
    ],
    [
      "a FIFO sale of a 6 lot written -6.0",
      wholeLot("6", "-6.0 QAY {}", "2789.6", fifo),
      [off("-0.4", 9)],
    ],
    // FIFO takes the 1.500 lot and the whole 2 lot, which stock books -2,
    // not the engine's -2.000.
    [
      "sellgains on -6 from a 6.0 lot, booked -6.0",
      sellGains("6.0", "-6"),
      [],
    ],
    [
      "sellgains on -6.0 from a 6 lot, booked -6",
      sellGains("6", "-6.0"),
      [
        "10 PLUGIN Invalid price vs. proceeds/gains: (1441.86 USD) vs. (1441.0 USD); difference: (0.86 USD)",
      ],
    ],
    [
      "a FIFO sale split across lots",
      `option "infer_tolerance_from_cost" "TRUE"\n${fifo}${MAIN}${entry("Assets:Broker  1.500 QAY {465 USD}", "  -697.500 USD", "2026-01-02")}${entry("Assets:Broker  2 QAY {465 USD}", "  -930 USD", "2026-01-03")}${entry("Assets:Broker  -3.50 QAY {}", "  1627.2 USD", "2026-01-09")}`,
      [off("-0.3", 12)],
    ],
  ];
  for (const [label, text, expected] of lotRows) {
    const snapshot = await parseLedgerFiles({ "main.bean": text }, "main.bean");
    deepStrictEqual(
      snapshot.errors
        .filter((e) => e.severity === "error")
        .map((e) => `${e.line} ${e.code} ${e.message}`),
      expected,
      `under infer_tolerance_from_cost, ${label} reads stock's verdict (w31-routine/231)`,
    );
  }
  // The write gates read the same errors: appending the sale to the ledger
  // that holds the lot is refused only where stock refuses it.
  for (const [lot, sale, refused] of [
    ["6.0", "-6 QAY {}", false],
    ["6", "-6.0 QAY {}", true],
  ] as const) {
    const ledger = wholeLot(lot, sale, "2789.6");
    const held = ledger.split("2026-01-09")[0]!;
    const { factory: lotFactory } = committingRepo({ "main.bean": held });
    const lotService = new LedgerDataService(
      lotFactory as never,
      {} as never,
    );
    const lotParams = { ledgerId: "synthetic/whole-lot", userId: undefined };
    const preview = await projectNewLedgerErrors(
      await lotService.checkProjectedErrors({
        ...lotParams,
        overlays: [
          {
            path: "main.bean",
            content: Buffer.from(ledger).toString("base64"),
          },
        ],
      }),
      () => lotService.getErrors(lotParams),
    );
    let lotRefusal: unknown;
    try {
      refuseProjectedErrors(preview, "add");
    } catch (error) {
      lotRefusal = error;
    }
    assert(
      refused
        ? lotRefusal instanceof UnbalancedTransactionError &&
            lotRefusal.message.includes("(main.bean:8)")
        : lotRefusal === undefined && preview.newErrors.length === 0,
      `appending ${sale} to a ${lot} lot is ${refused ? "refused UNBALANCED" : "accepted"}, as stock reads it (got ${String(lotRefusal)}, ${JSON.stringify(preview.newErrors)})`,
    );
  }
  console.log(
    "✓ a sale that takes a whole lot is weighed at the lot's units, as stock books it (w31-routine/231)",
  );
  // w31-routine/232: stock fills an elided leg beside such a sale from the lines as
  // written, then weighs the units it books, the filled leg left out.
  const beside = (lots: Array<[string, string]>, sold: string[], head = "") =>
    `option "infer_tolerance_from_cost" "TRUE"\n${head}${MAIN}2026-01-01 open Income:Gains\n${lots
      .map(([lot, paid], index) =>
        entry(`Assets:Broker  ${lot}`, `  ${paid} USD`, `2026-01-0${index + 2}`),
      )
      .join(
        "",
      )}${['2026-01-09 * "qa" "sell"', ...sold.map((line) => `  ${line}`), ""].join("\n")}`;
  const twoAt101 = (lot: string): [string, string] => [
    `${lot} QAY {101 USD}`,
    "-202",
  ];
  const gainsElided = (sale: string) => [
    `Assets:Broker  ${sale} @ 240.31 USD`,
    "Assets:Cash  480.62 USD",
    "Income:Gains",
  ];
  const ELIDED = beside([twoAt101("2")], gainsElided("-2.00 QAY {}"));
  const rawElided = await rawValidate({ "main.bean": ELIDED }, "main.bean");
  assert(
    rawElided.valid,
    `the raw engine still fills an elided leg beside a whole-lot sale exactly, so the elided path of total-rounding.ts is load-bearing (w31-routine/232; got ${JSON.stringify(rawElided.errors.map((e) => e.message))})`,
  );
  const elidedRows: Array<[string, string, string[]]> = [
    [
      "-2.00 QAY {} @ 240.31 USD from a 2 lot",
      ELIDED,
      [off("-0.38", 9)],
    ],
    [
      "-2.00 QAY {101 USD} @ 240.31 USD from a 2 lot",
      beside([twoAt101("2")], gainsElided("-2.00 QAY {101 USD}")),
      [off("-0.38", 9)],
    ],
    [
      "-2.00 QAY {} @ 240.31 USD from a 2.00 lot",
      beside([twoAt101("2.00")], gainsElided("-2.00 QAY {}")),
      [],
    ],
    [
      "-2 QAY {} @ 240.31 USD from a 2 lot",
      beside([twoAt101("2")], gainsElided("-2 QAY {}")),
      [],
    ],
    // FIFO books -6.000 and -5.500, which imply less than the written -11.5
    // the leg was rounded to (-2526). The stream holds -2526 since w31-routine/234,
    // so the engine finds the residual itself, in stock's digits.
    [
      "a FIFO sale split across lots",
      beside(
        [
          ["6.000 QAY {33 USD}", "-198.000"],
          ["6.00 QAY {7.25 USD}", "-43.5000"],
        ],
        [
          "Assets:Broker  -11.5 QAY {} @ 240.31 USD",
          "Assets:Cash  2763.56 USD",
          "Income:Gains",
        ],
        'option "booking_method" "FIFO"\n',
      ),
      [off("-0.31500", 13)],
    ],
    // The engine rounds the leg to -1900 and refuses the split legs; stock
    // fills -1897 and weighs -3.000 and -1.500 at 0.5 + 0.5 and more.
    [
      "a LIFO sale the engine rounds otherwise",
      beside(
        [
          ["3.000 QAY {101 USD}", "-303.000"],
          ["1.500 QAY {33 USD}", "-49.500"],
        ],
        [
          "Assets:Broker  -4.5 QAY {} @@ 2250 USD",
          "Assets:Cash  2249.72 USD",
          "Income:Gains",
        ],
        'option "booking_method" "LIFO"\n',
      ),
      [],
    ],
    // sellgains reads the cash leg stock fills, 3000, not the engine's.
    [
      "sellgains on an elided cash leg",
      beside(
        [["6 QAY {250.125 USD}", "-1500.750"]],
        [
          "Assets:Broker  -6.0 QAY {} @ 500.07 USD",
          "Assets:Cash",
          "Income:Gains  -1499.67 USD",
        ],
        'plugin "beancount.plugins.sellgains"\n',
      ),
      [
        off("-0.42", 10),
        "10 PLUGIN Invalid price vs. proceeds/gains: (3000.42 USD) vs. (3000 USD); difference: (0.42 USD)",
      ],
    ],
    [
      "sellgains on an elided cash leg, booked -6.0",
      beside(
        [["6.0 QAY {250.125 USD}", "-1500.750"]],
        [
          "Assets:Broker  -6.0 QAY {} @ 500.07 USD",
          "Assets:Cash",
          "Income:Gains  -1499.67 USD",
        ],
        'plugin "beancount.plugins.sellgains"\n',
      ),
      [],
    ],
  ];
  for (const [label, text, expected] of elidedRows) {
    const snapshot = await parseLedgerFiles({ "main.bean": text }, "main.bean");
    deepStrictEqual(
      snapshot.errors
        .filter((e) => e.severity === "error")
        .map((e) => `${e.line} ${e.code} ${e.message}`),
      expected,
      `under infer_tolerance_from_cost, ${label} beside an elided leg reads stock's verdict (w31-routine/232)`,
    );
  }
  // The write gates read the same errors.
  for (const [lot, sale, refused] of [
    ["2", "-2.00 QAY {}", true],
    ["2.00", "-2.00 QAY {}", false],
  ] as const) {
    const ledger = beside([twoAt101(lot)], gainsElided(sale));
    const held = ledger.split("2026-01-09")[0]!;
    const { factory: heldFactory } = committingRepo({ "main.bean": held });
    const heldService = new LedgerDataService(
      heldFactory as never,
      {} as never,
    );
    const heldParams = { ledgerId: "synthetic/elided-leg", userId: undefined };
    const preview = await projectNewLedgerErrors(
      await heldService.checkProjectedErrors({
        ...heldParams,
        overlays: [
          {
            path: "main.bean",
            content: Buffer.from(ledger).toString("base64"),
          },
        ],
      }),
      () => heldService.getErrors(heldParams),
    );
    let heldRefusal: unknown;
    try {
      refuseProjectedErrors(preview, "add");
    } catch (error) {
      heldRefusal = error;
    }
    assert(
      refused
        ? heldRefusal instanceof UnbalancedTransactionError &&
            heldRefusal.message.includes("(main.bean:9)")
        : heldRefusal === undefined && preview.newErrors.length === 0,
      `appending ${sale} beside an elided leg to a ${lot} lot is ${refused ? "refused UNBALANCED" : "accepted"}, as stock reads it (got ${String(heldRefusal)}, ${JSON.stringify(preview.newErrors)})`,
    );
  }
  console.log(
    "✓ an elided leg beside such a sale is filled from the written lines and weighed on the booked units, as stock does (w31-routine/232)",
  );

  // w31-routine/233: addLedgerEntries checks a structured sale before it reads the
  // ledger, so it leaves a residual that booking against the lots could
  // balance to the gate, whose parse books it. Each row runs the precheck
  // as the route does, then the gate on the text the route appends; stock's
  // verdict per row (a 6.0 lot widens USD by 0.5 + 0.5 under the option).
  for (const [option, lot, units, cash, price, refusedBy] of [
    [true, "6.0", "-6", "2789.5", true, ""],
    [true, "6.0", "-6", "2790.6", true, ""],
    [true, "6.0", "-6", "2791.1", true, "gate"],
    [true, "6", "-6.0", "2789.6", false, "gate"],
    [true, "6", "-6.0", "2789.6", true, "gate"],
    [false, "6.0", "-6", "2789.5", true, "precheck"],
  ] as const) {
    const held = wholeLot(lot, "", "").split("2026-01-09")[0]!.replace(
      option ? "" : 'option "infer_tolerance_from_cost" "TRUE"\n',
      "",
    );
    const postings = [
      {
        account: "Assets:Broker",
        units: { number: units, currency: "QAY" },
        cost: { number: "465", currency: "USD" },
        ...(price ? { price: { number: "240.31", currency: "USD" } } : {}),
      },
      { account: "Assets:Cash", units: { number: cash, currency: "USD" } },
    ];
    const label = `${units} QAY {465 USD}${price ? " @ 240.31 USD" : ""} against ${cash} USD from a ${lot} lot${option ? "" : " without the option"}`;
    const precheck = checkTransactionBalance(
      postings,
      scanInferredToleranceDefaults([held]),
      {
        multiplier: scanToleranceMultiplier([held]),
        fromCost: scanInferToleranceFromCost([held]),
        lotsUnseen: true,
      },
    );
    assert(
      precheck.ok === (refusedBy !== "precheck"),
      `addLedgerEntries' precheck ${refusedBy === "precheck" ? "refuses" : "leaves to the gate"} ${label} (w31-routine/233; got ${JSON.stringify(precheck)})`,
    );
    if (!precheck.ok) continue;
    const written = `${held}\n${entryInputToText({
      type: "transaction",
      entry: { date: "2026-01-09", flag: "*", narration: "sell", postings },
    })}`;
    const { factory: heldFactory } = committingRepo({ "main.bean": held });
    const heldService = new LedgerDataService(heldFactory as never, {} as never);
    const heldParams = { ledgerId: "synthetic/lot-unseen", userId: undefined };
    const preview = await projectNewLedgerErrors(
      await heldService.checkProjectedErrors({
        ...heldParams,
        overlays: [
          {
            path: "main.bean",
            content: Buffer.from(written).toString("base64"),
          },
        ],
      }),
      () => heldService.getErrors(heldParams),
    );
    let gateRefusal: unknown;
    try {
      refuseProjectedErrors(preview, "add");
    } catch (error) {
      gateRefusal = error;
    }
    assert(
      refusedBy === "gate"
        ? gateRefusal instanceof UnbalancedTransactionError
        : gateRefusal === undefined && preview.newErrors.length === 0,
      `addLedgerEntries ${refusedBy === "gate" ? "refuses" : "writes"} ${label}, as stock reads it (w31-routine/233; got ${String(gateRefusal)}, ${JSON.stringify(preview.newErrors)})`,
    );
  }
  console.log(
    "✓ addLedgerEntries leaves a sale at cost to the gate, which books it against the lots as stock does (w31-routine/233)",
  );

  // w31-routine/234: beside a sale written `{}`, whose lot booking picks, the elided
  // leg books the number stock fills it with (bean-check 3.2.3: -1795 and
  // -279), on the parse and in BQL; the engine alone rounded it with an
  // uncapped price share (0.05 × 500 = 25, a quantum of 50), and since 0.25
  // fills stock's number itself (w6/m14).
  const soldFrom = (lot: string, paid: string, sale: string, cash: string) =>
    [
      'option "infer_tolerance_from_cost" "TRUE"',
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Income:Gains",
      "",
      '2026-01-02 * "qa" "buy"',
      `  Assets:Broker  ${lot} QAY {101 USD}`,
      `  Assets:Cash  ${paid} USD`,
      "",
      '2026-01-09 * "qa" "sell"',
      `  Assets:Broker  ${sale}`,
      `  Assets:Cash  ${cash} USD`,
      "  Income:Gains",
      "",
    ].join("\n");
  const gainsOf = (directives: readonly DirectiveJson[]) =>
    directives.flatMap((directive) =>
      directive.type === "transaction" && directive.date === "2026-01-09"
        ? directive.postings
            .filter(({ account }) => account === "Income:Gains")
            .map(({ units }) => units?.number)
        : [],
    );
  const AT_500 = soldFrom("4.5", "-454.5", "-4.5 QAY {} @ 500 USD", "2249.72");
  const rawGains = await withLedger(
    { "main.bean": AT_500 },
    "main.bean",
    (ledger, read) => gainsOf(read(ledger.getDirectives())),
  );
  assert(
    rawGains[0] === "-1795",
    `the raw engine fills the leg beside a {} sale at stock's number (w31-routine/234; got ${JSON.stringify(rawGains)})`,
  );
  for (const [label, text, gains] of [
    ["-4.5 QAY {} @ 500 USD from a 4.5 lot", AT_500, "-1795"],
    [
      "-4.5 QAY {101 USD} @ 500 USD from a 4.5 lot",
      soldFrom("4.5", "-454.5", "-4.5 QAY {101 USD} @ 500 USD", "2249.72"),
      "-1795",
    ],
    [
      "-2.00 QAY {} @ 240.31 USD from a 2.00 lot",
      soldFrom("2.00", "-202", "-2.00 QAY {} @ 240.31 USD", "480.62"),
      "-279",
    ],
    [
      "-4.5 QAY {02026-01-02} @ 500 USD from a 4.5 lot (w31-routine/580)",
      soldFrom("4.5", "-454.5", "-4.5 QAY {02026-01-02} @ 500 USD", "2249.72"),
      "-1795",
    ],
    [
      "-4.5 QAY {/ESZ26} @ 500 /ESZ26 from a 4.5 lot (w31-routine/580)",
      soldFrom(
        "4.5",
        "-454.5",
        "-4.5 QAY {/ESZ26} @ 500 /ESZ26",
        "2249.72",
      ).replace(/USD/gu, "/ESZ26"),
      "-1795",
    ],
    [
      "comma-grouped 28-digit cost {1,000.333333333333333333333335 USD} (w31-routine/580)",
      [
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Assets:Broker",
        "2026-01-01 open Income:Gains",
        "",
        '2026-01-02 * "buy"',
        "  Assets:Broker  3 QAY {1,000.333333333333333333333335 USD}",
        "  Assets:Broker  0.5 QAZ {1.01 USD}",
        "  Assets:Cash  -3001.51 USD",
        "",
        '2026-01-09 * "sell"',
        "  Assets:Broker  -3 QAY {1,000.333333333333333333333335 USD} @ 1000.00 USD",
        "  Assets:Cash  13002.00 USD",
        "  Assets:Broker  -0.5 QAZ {1.01 USD} @ 1.00 USD",
        "  Income:Gains",
        "",
      ].join("\n"),
      "-10000.50",
    ],
    [
      "28-digit cost expression {3001 / 3 USD} (w31-routine/580)",
      [
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Assets:Broker",
        "2026-01-01 open Income:Gains",
        "",
        '2026-01-02 * "buy"',
        "  Assets:Broker  12 QAY {3001 / 3 USD}",
        "  Assets:Broker  0.5 QAZ {1.01 USD}",
        "  Assets:Cash  -12004.51 USD",
        "",
        '2026-01-09 * "sell"',
        "  Assets:Broker  -12 QAY {3001 / 3 USD} @ 1000.00 USD",
        "  Assets:Broker  -0.5 QAZ {1.01 USD} @ 1.00 USD",
        "  Assets:Cash  11999.99 USD",
        "  Income:Gains",
        "",
      ].join("\n"),
      "4.52",
    ],
  ] as const) {
    const files = { "main.bean": text };
    const snapshot = await parseLedgerFiles(files, "main.bean");
    deepStrictEqual(
      {
        gains: gainsOf(snapshot.directives),
        errors: snapshot.errors.filter((e) => e.severity === "error"),
      },
      { gains: [gains], errors: [] },
      `under infer_tolerance_from_cost, ${label} books the elided gains leg at stock's number, clean (w31-routine/234)`,
    );
    const summed = await queryLedgerFiles(
      files,
      "main.bean",
      "SELECT sum(number) WHERE account = 'Income:Gains'",
    );
    deepStrictEqual(
      summed.rows.map((row) => Object.values(row)),
      [[gains]],
      `BQL reads ${label}'s gains leg at stock's number (w31-routine/234)`,
    );
  }
  console.log(
    "✓ an elided leg beside a {} sale books stock's number in the stream and BQL (w31-routine/234)",
  );

  // w31-routine/236: stock keeps USD's own default only where a line names USD, which
  // `-14 QAPY {}` does not, so it fills the donation 268.9008 and the
  // statement balance passes (bean-check 3.2.3); the engine alone rounded it
  // by USD:0.01 to 268.90 until 0.25 (w6/m14). LIFO splits `-10.2 QAY {}` across two lots, and
  // the parse writes `{USD}` into it to book it (w31-routine/202); stock reads `{}`
  // and keeps 1216.17198.
  const donated = (sale: string, lots: string[], leg: string) =>
    [
      'option "inferred_tolerance_default" "USD:0.01"',
      "2026-01-01 open Assets:Cash",
      '2026-01-01 open Assets:Broker "LIFO"',
      `2026-01-01 open ${leg}`,
      "",
      ...lots.flatMap((lot, at) => [
        `2026-01-0${at + 2} * "qa" "buy"`,
        `  Assets:Broker  ${lot}`,
        "  Assets:Cash",
        "",
      ]),
      '2026-02-01 * "qa" "donate"',
      `  Assets:Broker  ${sale}`,
      `  ${leg}`,
      "",
      `2026-02-02 balance ${leg}  ${leg === "Expenses:Donations" ? "268.9008" : "1216.17198"} USD`,
      "",
    ].join("\n");
  const legOf = (directives: readonly DirectiveJson[], leg: string) =>
    directives.flatMap((directive) =>
      directive.type === "transaction" && directive.date === "2026-02-01"
        ? directive.postings
            .filter(({ account }) => account === leg)
            .map(({ units }) => units?.number)
        : [],
    );
  const DONATION = donated(
    "-14 QAPY {}",
    ["14 QAPY {19.2072 USD}"],
    "Expenses:Donations",
  );
  const rawDonation = await withLedger(
    { "main.bean": DONATION },
    "main.bean",
    (ledger, read) =>
      legOf(read(ledger.getDirectives()), "Expenses:Donations"),
  );
  assert(
    rawDonation[0] === "268.9008",
    `the raw engine fills the leg beside a {} sale unrounded by a currency no line names, as stock does (w31-routine/236; got ${JSON.stringify(rawDonation)})`,
  );
  for (const [label, text, leg, number] of [
    ["-14 QAPY {}", DONATION, "Expenses:Donations", "268.9008"],
    [
      "-10.2 QAY {} split across two lots",
      donated(
        "-10.2 QAY {}",
        ["5.3 QAY {175.8219 USD}", "6 QAY {79.62 USD}"],
        "Expenses:Food",
      ),
      "Expenses:Food",
      "1216.17198",
    ],
  ] as const) {
    const files = { "main.bean": text };
    const snapshot = await parseLedgerFiles(files, "main.bean");
    deepStrictEqual(
      {
        leg: legOf(snapshot.directives, leg),
        errors: snapshot.errors.filter((e) => e.severity === "error"),
      },
      { leg: [number], errors: [] },
      `under USD:0.01, ${label} books the elided leg at stock's number and its balance passes (w31-routine/236)`,
    );
    const summed = await queryLedgerFiles(
      files,
      "main.bean",
      `SELECT sum(number) WHERE account = '${leg}'`,
    );
    deepStrictEqual(
      summed.rows.map((row) => Object.values(row)),
      [[number]],
      `BQL reads ${label}'s elided leg at stock's number (w31-routine/236)`,
    );
  }
  console.log(
    "✓ an elided leg beside a {} sale is rounded by a currency's own default only where a line names it (w31-routine/236)",
  );

  // Every write preview and gate diffs this error list, and refuses a lone
  // imbalance as UNBALANCED.
  const fixture = `${MAIN}${repro}`;
  const { factory } = committingRepo({ "main.bean": MAIN });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/total-rounding", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(fixture).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  assert(
    projected.errorsBefore === 0 &&
      projected.newErrors.length === 1 &&
      projected.newErrors[0]?.message ===
        "Transaction does not balance: residual -0.00000000000000000000000001 USD" &&
      projected.newErrors[0]?.source?.lineno === 4,
    `a write appending it previews one new imbalance on the transaction's line (got ${JSON.stringify(projected)})`,
  );
  let refusal: unknown;
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = error;
  }
  assert(
    refusal instanceof UnbalancedTransactionError &&
      refusal.message.includes("(main.bean:4)"),
    `the write is refused UNBALANCED without allowInvalid (got ${String(refusal)})`,
  );
  // The structured gate agrees before the text is written.
  const structured = checkTransactionBalance([
    {
      account: "Assets:Euro",
      units: { number: "3", currency: "EUR" },
      totalPrice: { number: "100", currency: "USD" },
    },
    { account: "Assets:Cash", units: { number: "-100", currency: "USD" } },
  ]);
  assert(
    !structured.ok && structured.value.kind === "unbalanced",
    `the structured addLedgerEntries gate refuses it too (got ${JSON.stringify(structured)})`,
  );
  console.log(
    "✓ a total price or total cost weighs stock's 28-digit per-unit figure (w31-routine/174)",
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

async function verifyValidationHints(): Promise<void> {
  const files = {
    "main.bean": [
      'include "./prices.bean"',
      'include "accounts.bean"',
      'plugin "qa_nonexistent_plugin"',
      'plugin "auto_acounts"',
      "2026-12-01 open Assets:Dup USD",
      "2026-12-02 close Assets:Closed",
      '2026-12-03 * "unbalanced"',
      "  Assets:Dup                 10.00 USD",
      "  Equity:Opening-Balances     -9.00 USD",
      '2026-12-03 * "unopened"',
      "  Assets:Unknown               5.00 USD",
      "  Equity:Opening-Balances     -5.00 USD",
      '2026-12-04 * "closed"',
      "  Assets:Closed                3.00 USD",
      "  Equity:Opening-Balances     -3.00 USD",
      '2026-11-30 * "before open"',
      "  Assets:Late                  2.00 USD",
      "  Equity:Opening-Balances     -2.00 USD",
      "2026-12-05 balance Assets:Dup 99.00 USD",
      "2026-12-06 invalid",
      "2026-12-07 balance Assets:Dup 9.995 ~ 0.001 USD",
      '2026-12-07 * "two residual currencies"',
      "  Assets:Dup                   1.00 USD",
      "  Equity:Opening-Balances     -2.00 EUR",
      'include "missing/*.bean"',
      "2026-12-08 close Assets:Closed",
    ].join("\n"),
    "accounts.bean": [
      "2026-12-01 open Assets:Dup USD",
      "2026-12-01 open Assets:Closed USD",
      "2026-12-01 open Assets:Late USD",
      "2026-11-01 open Equity:Opening-Balances",
    ].join("\n"),
  };
  const { errors } = await parseLedgerFiles(files, "main.bean");
  const cases: Array<[string, number, string[]]> = [
    ["LOAD", 1, ['Create "prices.bean"', "remove"]],
    ["E8005", 3, ["Remove", "qa_nonexistent_plugin", "beancount.plugins."]],
    ["E8005", 4, ['Did you mean "beancount.plugins.auto_accounts"?']],
    ["E1002", 5, ["Assets:Dup", "accounts.bean", "line 1", "Delete"]],
    ["E3001", 7, ["Add a posting of -1.00 USD"]],
    ["E1001", 10, ["2026-12-03 open Assets:Unknown"]],
    [
      "E1003",
      13,
      ["Assets:Closed", "2026-12-02", "open account", "after 2026-12-04"],
    ],
    ["E1001", 16, ["Assets:Late", "2026-12-01", "open account", "2026-11-30"]],
    ["E2001", 19, ["Assets:Dup", "89.00 USD", "2026-12-05", "start"]],
    ["P0012", 20, ["Beancount cannot read this token, so it drops the whole entry"]],
    ["E2002", 21, ["0.005 USD more", "2026-12-07"]],
    ["LOAD", 25, ['Add a file matching "missing/*.bean"']],
  ];
  deepStrictEqual(
    cases.flatMap(([code, line, fragments]) => {
      const onLine = errors.filter(
        (error) =>
          error.code === code && error.file === "main.bean" && error.line === line,
      );
      return onLine.some((error) =>
        fragments.every((fragment) => error.hint?.includes(fragment)),
      )
        ? []
        : [{ code, line, hints: onLine.map((error) => error.hint), fragments }];
    }),
    [],
    "validation hints name the concrete fix and keep the plugin typo and parse advice",
  );
  // Listed once per currency, as stock does not: each error names the missing
  // price, not a posting that would cancel the exchange (w23-routine/398).
  deepStrictEqual(
    errors
      .filter((error) => error.code === "E3001" && error.line === 22)
      .map((error) => error.hint),
    Array(2).fill(
      "This transaction has amounts in USD and EUR with no price between them. Give one posting a total price, such as 1.00 USD @@ 2.00 EUR, or a cost, or correct an amount.",
    ),
    "a transaction in two currencies with no price gets the price advice on each error",
  );
  const repeatedClose = errors.find(
    (error) => error.code === "E1003" && error.line === 26,
  );
  assert(
    repeatedClose?.hint === null,
    "a repeated close does not receive advice for a posting to a closed account",
  );
}

/**
 * w31-routine/540: `blankCommentsAndStrings` follows BQL's own no-escape
 * string literal and string-aware block comment rules, so comment delimiters
 * and trailing backslashes inside string literals never bypass any of the 11
 * BQL guards or flip quote parity into false refusals on valid queries.
 */
async function verifyGuardCommentAndBackslashScanning(): Promise<void> {
  // Raw @rustledger/wasm pins: no backslash escapes in strings, and comment
  // delimiters inside strings are literal characters.
  await withLedger(FILES, "main.beancount", (ledger) => {
    for (const [query, expected] of [
      ["SELECT '\\' FROM postings LIMIT 1", [["\\"]]],
      [
        'SELECT "/*", \'*/\', \'2026-06-31\' FROM postings LIMIT 1',
        [["/*", "*/", "2026-06-31"]],
      ],
      ["SELECT '\\', 'id' FROM postings LIMIT 1", [["\\", "id"]]],
      [
        "SELECT 'select * as x\\' FROM postings LIMIT 1",
        [["select * as x\\"]],
      ],
      ['SELECT "/* don\'t */" FROM postings LIMIT 1', [["/* don't */"]]],
    ] as const) {
      const raw = ledger.query(query);
      assert(
        !raw.errors.some((e) => e.severity === "error"),
        `raw engine accepts BQL literal query: ${query}`,
      );
      deepStrictEqual(raw.rows, expected, `raw engine rows for ${query}`);
    }
  });

  const shell = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": FILES["main.beancount"],
      "accounts.beancount": FILES["accounts.beancount"],
    }) as never,
    {} as never,
  );

  // Bypass repros: every guarded construct between `'/*'`…`'*/'` or after a
  // trailing-`\` string literal (or after a comment with an apostrophe) must
  // still be refused with its owning guard's BAD_USER_INPUT message.
  for (const [query, expectedSubstring] of [
    [
      "SELECT '/*', 2026-06-31, '*/' FROM postings LIMIT 1",
      "invalid date literal 2026-06-31",
    ],
    [
      "SELECT '/*', 79228162514264337593543950335 + 5 - 5, '*/' FROM postings LIMIT 1",
      "overflows the maximum",
    ],
    ["SELECT '/*', id, '*/' FROM postings LIMIT 1", "positional ordinals"],
    [
      "SELECT '/*', tags = tags, '*/' FROM postings LIMIT 1",
      "composite BQL values",
    ],
    [
      "SELECT '/*', 1 = '1', '*/' FROM postings LIMIT 1",
      "Mixed-type comparison",
    ],
    [
      "SELECT '/*', account, sum(number), '*/' FROM postings GROUP BY year",
      'Bare column "account" is not grouped',
    ],
    [
      "SELECT * FROM (SELECT '/*', account FROM postings ORDER BY 4294967296) WHERE account != '*/' LIMIT 2",
      "Invalid ORDER BY column index 4294967296",
    ],
    [
      "SELECT '/*', 'a' + 'b', '*/' FROM postings LIMIT 1",
      "String concatenation with +",
    ],
    [
      "SELECT '\\', * AS x, 'y' FROM postings LIMIT 1",
      "SELECT * AS <alias> is not supported",
    ],
    ["SELECT '\\', id, 'x' FROM postings LIMIT 1", "positional ordinals"],
    [
      "SELECT '\\', tags = tags, 'x' FROM postings LIMIT 1",
      "composite BQL values",
    ],
    [
      "SELECT '\\', 1 = '1', 'x' FROM postings LIMIT 1",
      "Mixed-type comparison",
    ],
    [
      "SELECT '\\', account, sum(number), 'x' FROM postings GROUP BY year",
      'Bare column "account" is not grouped',
    ],
    [
      "SELECT '\\', 79228162514264337593543950335 + 5 - 5, 'x' FROM postings LIMIT 1",
      "overflows the maximum",
    ],
    [
      "SELECT '\\', 'a' + 'b', 'x' FROM postings LIMIT 1",
      "String concatenation with +",
    ],
    [
      "SELECT * FROM (SELECT '\\', account FROM postings ORDER BY 4294967296) WHERE account != 'x' LIMIT 2",
      "Invalid ORDER BY column index 4294967296",
    ],
    ["SELECT /* don't */ id FROM postings LIMIT 1", "positional ordinals"],
  ] as const) {
    await rejects(
      () =>
        shell.queryShell({
          ledgerId: "synthetic/guard-scans",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes(expectedSubstring),
      `shell must refuse bypass query with "${expectedSubstring}": ${query}`,
    );
  }

  // False-positive controls: valid queries with `'/*'`/`'*/'`, trailing `\`,
  // or comments containing quotes must succeed with stock-matching rows.
  for (const [query, expected] of [
    ["SELECT '\\' FROM postings LIMIT 1", [["\\"]]],
    [
      'SELECT "/*", \'*/\', \'2026-06-31\' FROM postings LIMIT 1',
      [["/*", "*/", "2026-06-31"]],
    ],
    ['SELECT "/*", \'*/\', \'id\' FROM postings LIMIT 1', [["/*", "*/", "id"]]],
    ["SELECT '\\', 'id' FROM postings LIMIT 1", [["\\", "id"]]],
    [
      "SELECT 'select * as x\\' FROM postings LIMIT 1",
      [["select * as x\\"]],
    ],
    [
      "SELECT '\\', '9999999999999999999999999999999' FROM postings LIMIT 1",
      [["\\", "9999999999999999999999999999999"]],
    ],
    ['SELECT "/* don\'t */" FROM postings LIMIT 1', [["/* don't */"]]],
    ["SELECT /* don't */ account FROM postings LIMIT 1", [["Assets:Checking"]]],
    ["SELECT /* don't */ 'id' FROM postings LIMIT 1", [["id"]]],
    // Date arithmetic: refused on 0.24, answered as stock since 0.25 (w6/m14).
    [
      "SELECT '/*', date + 1, '*/' FROM postings LIMIT 1",
      [["/*", "2024-01-16", "*/"]],
    ],
    [
      "SELECT '\\', date + 1, 'x' FROM postings LIMIT 1",
      [["\\", "2024-01-16", "x"]],
    ],
  ] as const) {
    const res = await shell.queryShell({
      ledgerId: "synthetic/guard-scans",
      userId: undefined,
      query,
    });
    deepStrictEqual(res.table?.rows, expected, `shell rows for ${query}`);
  }
  // AT value: refused on 0.24; since 0.25 the engine refuses both as stock
  // does, a syntax error and a bad regex (w6/m14).
  for (const [query, expectedSubstring] of [
    [
      "BALANCES FROM narration = '/*' AT value WHERE payee = '*/'",
      "unexpected token 'at'",
    ],
    ["JOURNAL 'Assets:Checking\\' AT value", "bad escape (end of pattern)"],
  ] as const) {
    await rejects(
      () =>
        shell.queryShell({
          ledgerId: "synthetic/guard-scans",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes(expectedSubstring),
      `shell refuses ${query} as stock does`,
    );
  }
  console.log(
    "✓ guard comment/backslash scanning pins passed on raw engine and shell (w31-routine/540)",
  );
}

/**
 * w31-routine/543: the five stock-parity BQL rewriters (`withStockFindfirst`,
 * `withStockParseDate`/`parseDateLiteralError`, `withStockDateFields`,
 * `withStockHasAccount`, `withStockOpenMeta`) unwrap balanced grouping
 * parentheses around their literal/call arguments so parenthesized forms match
 * their unparenthesized behavior and stock beanquery 0.2.0 on MCP, REST, and
 * GraphQL.
 */
async function verifyStockRewriterParenthesizedArgs(): Promise<void> {
  const source = [
    "2025-01-01 open Assets:Bank:Checking USD",
    '  institution: "First Bank"',
    "2025-01-01 open Assets:Cash USD",
    "2025-01-01 open Expenses:Food USD",
    "2025-01-01 open Income:Salary USD",
    '2025-03-05 * "Employer" "pay"',
    "  Assets:Bank:Checking   700 USD",
    "  Assets:Cash            300 USD",
    "  Income:Salary        -1000 USD",
    "2025-03-06 balance Assets:Cash  300 USD",
    "",
  ].join("\n");
  const files = { "main.bean": source };

  // Raw @rustledger/wasm pins: confirm every parenthesized rewrite is still
  // load-bearing on the underlying engine.
  await withLedger(files, "main.bean", (ledger) => {
    const rawFindfirst = ledger.query(
      "SELECT DISTINCT findfirst(('Bank'), other_accounts) FROM postings ORDER BY 1",
    );
    // Since 0.25 findfirst() anchors, as stock does (w6/m14).
    deepStrictEqual(
      rawFindfirst.rows,
      [[null]],
      "raw engine anchors findfirst(('Bank'), other_accounts) as stock does (w31-routine/543)",
    );
    // Since 0.25 has_account() runs on #entries, as stock does (w6/m14).
    deepStrictEqual(
      ledger.query("SELECT date FROM #entries WHERE has_account(('Cash'))").rows,
      [["2025-01-01"], ["2025-03-05"], ["2025-03-06"]],
      "raw engine answers has_account(('Cash')) on #entries as stock does (w31-routine/543)",
    );

    const rawParseDate = ledger.query(
      "SELECT parse_date(('12/31/25')) FROM postings LIMIT 1",
    );
    deepStrictEqual(
      rawParseDate.rows,
      [["0025-12-31"]],
      "raw engine still reads parse_date(('12/31/25')) as year 0025 (w31-routine/543)",
    );

    for (const q of [
      "SELECT date_part(('isodow'), date) FROM postings LIMIT 1",
      "SELECT date_trunc(('decade'), date) FROM postings LIMIT 1",
      "SELECT getitem((open_meta(account)), 'institution') FROM postings LIMIT 1",
    ]) {
      const raw = ledger.query(q);
      assert(
        raw.errors.some((e) => e.severity === "error"),
        `raw engine still refuses ${q} (w31-routine/543)`,
      );
    }
  });

  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const base = {
    ledgerId: "synthetic/stock-rewriter-parens",
    userId: undefined,
  };

  for (const [query, expected] of [
    [
      "SELECT DISTINCT findfirst(('Bank'), other_accounts) FROM postings",
      [[null]],
    ],
    [
      "SELECT DISTINCT findfirst((('Bank')), other_accounts) FROM postings",
      [[null]],
    ],
    [
      "SELECT findfirst(('Income'), other_accounts) FROM postings WHERE account = 'Assets:Bank:Checking'",
      [["Income:Salary"]],
    ],
    [
      "SELECT parse_date(('12/31/25')) FROM postings LIMIT 1",
      [["2025-12-31"]],
    ],
    [
      "SELECT parse_date((('12/31/25'))) FROM postings LIMIT 1",
      [["2025-12-31"]],
    ],
    ["SELECT date_part(('isodow'), date) FROM postings LIMIT 1", [[3]]],
    ["SELECT date_part((('isodow')), date) FROM postings LIMIT 1", [[3]]],
    [
      "SELECT date_trunc(('decade'), date) FROM postings LIMIT 1",
      [["2020-01-01"]],
    ],
    [
      "SELECT date_trunc((('century')), date) FROM postings LIMIT 1",
      [["2001-01-01"]],
    ],
    [
      "SELECT type FROM #entries WHERE has_account(('cash'))",
      [["open"], ["transaction"], ["balance"]],
    ],
    [
      "SELECT type FROM #entries WHERE has_account((('cash')))",
      [["open"], ["transaction"], ["balance"]],
    ],
    [
      "SELECT getitem((open_meta(account)), 'institution') FROM postings WHERE account = 'Assets:Bank:Checking' LIMIT 1",
      [["First Bank"]],
    ],
    [
      "SELECT getitem(((open_meta(account))), 'institution') FROM postings WHERE account = 'Assets:Bank:Checking' LIMIT 1",
      [["First Bank"]],
    ],
  ] as const) {
    const res = await shell.queryShell({ ...base, query });
    deepStrictEqual(res.table?.rows, expected, `shell rows for ${query}`);
    const text = await shell.queryShellText({ ...base, query });
    deepStrictEqual(
      text.rowCount,
      expected.length,
      `shell text rowCount for ${query}`,
    );
  }

  for (const [query, expectedSubstring, forbiddenSubstring] of [
    [
      "SELECT parse_date(('31/4/26')) FROM postings LIMIT 1",
      "PARSE_DATE: cannot parse '31/4/26': day is out of range for month",
      "year before 100",
    ],
    [
      "SELECT parse_date((('31/4/26'))) FROM postings LIMIT 1",
      "PARSE_DATE: cannot parse '31/4/26': day is out of range for month",
      "year before 100",
    ],
    [
      "SELECT getitem((open_meta(account)) + '', 'institution') FROM postings LIMIT 1",
      "open_meta(account) with no key is not supported",
      "",
    ],
  ] as const) {
    const checkErr = (err: unknown) =>
      err instanceof BadUserInputError &&
      err.message.includes(expectedSubstring) &&
      (forbiddenSubstring === "" || !err.message.includes(forbiddenSubstring));
    await rejects(
      () => shell.queryShell({ ...base, query }),
      checkErr,
      `shell must refuse ${query} with "${expectedSubstring}"`,
    );
    await rejects(
      () => shell.queryShellText({ ...base, query }),
      checkErr,
      `shell text must refuse ${query} with "${expectedSubstring}"`,
    );
  }

  console.log(
    "✓ stock BQL rewriters unwrap grouping parens across raw engine and shell (w31-routine/543)",
  );
}

/**
 * w31-routine/544: `selectScopes` and `fromAt` in `bql-select-scopes.ts` must
 * not mistake `AS "<clause-keyword>"` / `AS <clause-keyword>` aliases or
 * clause-named alias references (`GROUP BY from, balance`) for SQL clauses or
 * new SELECT scopes. Pins the raw `@rustledger/wasm` gaps and the full
 * `LedgerShellService` refusal/fill behavior across MCP, REST, and GraphQL.
 */
async function verifySelectScopeKeywordAliases(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Bank:Checking USD",
    "2026-01-01 open Expenses:Food USD",
    '2026-01-02 * "Cafe" "coffee"',
    "  Expenses:Food          10.00 USD",
    "  Assets:Bank:Checking  -10.00 USD",
    '2026-01-03 * "Market" "groceries"',
    "  Expenses:Food          25.00 USD",
    "  Assets:Bank:Checking  -25.00 USD",
    "2026-01-04 balance Assets:Bank:Checking  -100.00 USD",
    "",
  ].join("\n");
  const files = { "main.bean": source };

  await withLedger(files, "main.bean", (ledger) => {
    const rawInvGroup = ledger.query(
      "SELECT account AS from, balance, count(*) GROUP BY 2",
    );
    assert(
      rawInvGroup.errors.length === 0 && rawInvGroup.rows.length === 1,
      "raw engine still collapses GROUP BY balance past AS from (w31-routine/544)",
    );

    const rawCoverage = ledger.query(
      "SELECT date, account AS select, count(*) GROUP BY account",
    );
    assert(
      rawCoverage.errors.length === 0 && rawCoverage.rows.length === 2,
      "raw engine still returns arbitrary first-row date past AS select (w31-routine/544)",
    );

    const rawEntries = ledger.query(
      "SELECT date AS from, accounts FROM #entries WHERE type = 'open' LIMIT 1",
    );
    // Since 0.25 the engine fills both as stock does (w6/m14).
    deepStrictEqual(
      rawEntries.rows,
      [["2026-01-01", ["Assets:Bank:Checking"]]],
      "raw engine fills #entries.accounts for open directives past AS from as stock does (w31-routine/544)",
    );

    const rawDiscrepancy = ledger.query(
      "SELECT date AS from, discrepancy FROM balances",
    );
    deepStrictEqual(
      rawDiscrepancy.rows,
      [["2026-01-04", { number: "65.00", currency: "USD" }]],
      "raw engine fills balances.discrepancy past AS from as stock does (w31-routine/544)",
    );
  });

  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const base = {
    ledgerId: "synthetic/select-scope-keyword-aliases",
    userId: undefined,
  };

  for (const [query, expectedSubstring] of [
    [
      'SELECT account AS "from", balance, count(*) GROUP BY 2',
      "inventory column balance",
    ],
    [
      'SELECT account AS "from", balance AS b, count(*) GROUP BY b',
      "inventory column balance",
    ],
    [
      'SELECT b, count(*) FROM (SELECT account AS "from", balance AS b) GROUP BY b',
      "inventory column balance",
    ],
    [
      'SELECT balance, account AS "select", count(*) GROUP BY 1',
      "inventory column balance",
    ],
    [
      "SELECT account AS from, balance, count(*) GROUP BY from, balance",
      "inventory column balance",
    ],
    [
      'SELECT account AS "from", date, count(*) GROUP BY account',
      'Bare column "date" is not grouped',
    ],
    [
      'SELECT date, account AS "select", count(*) GROUP BY account',
      'Bare column "date" is not grouped',
    ],
    [
      "SELECT account AS where, date, count(*) GROUP BY account",
      'Bare column "date" is not grouped',
    ],
    [
      'SELECT date AS "from", discrepancy FROM balances WHERE discrepancy IS NOT NULL',
      "balances.discrepancy cannot be used here",
    ],
  ] as const) {
    const checkErr = (err: unknown) =>
      err instanceof BadUserInputError &&
      err.message.includes(expectedSubstring);
    await rejects(
      () => shell.queryShell({ ...base, query }),
      checkErr,
      `shell must refuse ${query} with "${expectedSubstring}" (w31-routine/544)`,
    );
    await rejects(
      () => shell.queryShellText({ ...base, query }),
      checkErr,
      `shell text must refuse ${query} with "${expectedSubstring}" (w31-routine/544)`,
    );
  }

  for (const [query, expectedRows] of [
    [
      'SELECT date AS "from", accounts FROM #entries WHERE type = \'open\' LIMIT 1',
      [["2026-01-01", "Assets:Bank:Checking"]],
    ],
    [
      'SELECT date AS "from", type FROM #entries WHERE \'Assets:Bank:Checking\' IN accounts',
      [
        ["2026-01-01", "open"],
        ["2026-01-02", "transaction"],
        ["2026-01-03", "transaction"],
        ["2026-01-04", "balance"],
      ],
    ],
    [
      'SELECT date AS "from", discrepancy FROM balances',
      [["2026-01-04", { USD: "65.00" }]],
    ],
    [
      'SELECT discrepancy AS "from" FROM balances',
      [[{ USD: "65.00" }]],
    ],
    [
      'SELECT account AS "from", count(*) GROUP BY from ORDER BY from',
      [
        ["Assets:Bank:Checking", 2],
        ["Expenses:Food", 2],
      ],
    ],
    [
      'SELECT account AS "select", count(*) GROUP BY select ORDER BY select',
      [
        ["Assets:Bank:Checking", 2],
        ["Expenses:Food", 2],
      ],
    ],
  ] as const) {
    const res = await shell.queryShell({ ...base, query });
    deepStrictEqual(
      res.table?.rows,
      expectedRows,
      `shell rows for ${query} (w31-routine/544)`,
    );
    const text = await shell.queryShellText({ ...base, query });
    deepStrictEqual(
      text.rowCount,
      expectedRows.length,
      `shell text rowCount for ${query} (w31-routine/544)`,
    );
  }

  console.log(
    "✓ selectScopes/fromAt handle clause-keyword aliases and refs across raw engine and shell (w31-routine/544)",
  );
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

/**
 * w31-routine/546: `withStockCostLabel` (`cost-label-column.ts`) and
 * `withStockGroupKeys` / `withStockOrderKeys` (`stock-group-keys.ts`) must not
 * mistake `AS <clause-keyword>` / `AS "<clause-keyword>"` aliases or clause
 * alias references for SQL clauses or nested SELECT scopes. Pins raw
 * `@rustledger/wasm` gaps and live `LedgerShellService.queryShell` /
 * `queryShellText` behavior on a multi-currency ledger.
 */
async function verifyCostLabelAndStockKeysKeywordAliases(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Bank:Checking",
    "2026-01-01 open Assets:BrokerEur",
    "2026-01-01 open Assets:BrokerUsd",
    "2026-01-01 open Expenses:Coffee",
    "2026-01-01 open Equity:Open",
    '2026-01-02 * "Cafe" "espresso"',
    "  Expenses:Coffee          4.5 USD",
    "  Assets:Bank:Checking    -4.5 USD",
    '2026-01-03 * "Cafe" "latte"',
    "  Expenses:Coffee          4.50 USD",
    "  Assets:Bank:Checking    -4.50 USD",
    '2026-01-04 * "Fund EUR"',
    "  Assets:BrokerEur       500.00 EUR",
    "  Equity:Open           -500.00 EUR",
    '2026-01-05 * "Fund USD"',
    "  Assets:BrokerUsd       500.00 USD",
    "  Equity:Open           -500.00 USD",
    '2026-01-06 * "Buy VTI"',
    '  Assets:BrokerUsd        10 VTI {100.00 USD, "lot-1"}',
    "  Assets:BrokerUsd     -1000.00 USD",
    "",
  ].join("\n");
  const files = { "main.bean": source };

  await withLedger(files, "main.bean", (ledger) => {
    const rawCostLabel = ledger.query(
      "SELECT cost_label, account AS from LIMIT 1",
    );
    deepStrictEqual(
      rawCostLabel.rows,
      [[null, "Expenses:Coffee"]],
      "raw engine still returns null for cost_label on cost-less postings (w31-routine/546)",
    );

    const rawOrder = ledger.query(
      "SELECT account AS from, units(position) ORDER BY units(position) DESC LIMIT 1",
    );
    // Since 0.25 both answer as stock does (w6/m14).
    deepStrictEqual(
      rawOrder.rows,
      [["Assets:BrokerUsd", { number: "10", currency: "VTI" }]],
      "raw engine sorts ORDER BY units(position) DESC by currency first, as stock does (w31-routine/546)",
    );

    const rawGroup = ledger.query(
      "SELECT account AS from, number, count(*) WHERE account = 'Expenses:Coffee' GROUP BY from, number",
    );
    assert(
      rawGroup.errors.length === 0 && rawGroup.rows.length === 1,
      "raw engine keys 4.5 and 4.50 as one GROUP BY group, as stock does (w31-routine/546)",
    );
  });

  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const base = {
    ledgerId: "synthetic/cost-label-and-stock-keys-keyword-aliases",
    userId: undefined,
  };

  for (const alias of [
    '"from"',
    "from",
    '"select"',
    '"pivot"',
    '"limit"',
    '"where"',
    '"having"',
  ]) {
    const expectedName = alias.replace(/^"|"$/g, "");
    const beforeDirect = await queryLedgerFilesResult(
      files,
      "main.bean",
      normalizeBqlQueryForEngine(
        `SELECT cost_label, account AS ${alias} LIMIT 1`,
      ),
    );
    deepStrictEqual(
      beforeDirect.rows,
      [["", "Expenses:Coffee"]],
      `queryLedgerFilesResult cost_label before AS ${alias} returns "" instead of null (w31-routine/546)`,
    );

    const afterDirect = await queryLedgerFilesResult(
      files,
      "main.bean",
      normalizeBqlQueryForEngine(
        `SELECT account AS ${alias}, cost_label LIMIT 1`,
      ),
    );
    deepStrictEqual(
      afterDirect.rows,
      [["Expenses:Coffee", ""]],
      `queryLedgerFilesResult cost_label after AS ${alias} returns "" instead of null (w31-routine/546)`,
    );

    const before = await shell.queryShell({
      ...base,
      query: `SELECT cost_label, account AS ${alias} LIMIT 1`,
    });
    deepStrictEqual(
      before.table?.types,
      [
        { name: "cost_label", dtype: "str" },
        { name: expectedName, dtype: "str" },
      ],
      `SELECT cost_label, account AS ${alias} LIMIT 1 preserves column types (w31-routine/546)`,
    );
    deepStrictEqual(
      before.table?.rows,
      [["", "Expenses:Coffee"]],
      `cost_label before AS ${alias} returns "" instead of null (w31-routine/546)`,
    );

    const after = await shell.queryShell({
      ...base,
      query: `SELECT account AS ${alias}, cost_label LIMIT 1`,
    });
    deepStrictEqual(
      after.table?.rows,
      [["Expenses:Coffee", ""]],
      `cost_label after AS ${alias} returns "" instead of null (w31-routine/546)`,
    );

    const filtered = await shell.queryShell({
      ...base,
      query: `SELECT account AS ${alias}, cost_label WHERE cost_label = '' LIMIT 1`,
    });
    deepStrictEqual(
      filtered.table?.rows,
      [["Expenses:Coffee", ""]],
      `WHERE cost_label = '' with AS ${alias} matches cost-less postings (w31-routine/546)`,
    );

    const ordered = await shell.queryShell({
      ...base,
      query: `SELECT account AS ${alias}, units(position) ORDER BY units(position) DESC LIMIT 1`,
    });
    deepStrictEqual(
      ordered.table?.rows,
      [["Assets:BrokerUsd", { VTI: "10" }]],
      `ORDER BY units(position) DESC with AS ${alias} sorts currency-first (VTI ahead of EUR/USD) (w31-routine/546)`,
    );

    const orderedText = await shell.queryShellText({
      ...base,
      query: `SELECT account AS ${alias}, units(position) ORDER BY units(position) DESC LIMIT 1`,
    });
    assert(
      orderedText.rowCount === 1 && orderedText.text.includes("10 VTI"),
      `queryShellText ORDER BY units(position) DESC with AS ${alias} returns 10 VTI first (w31-routine/546)`,
    );
  }

  const labelled = await shell.queryShell({
    ...base,
    query:
      'SELECT cost_label, account AS "from" WHERE account = \'Assets:BrokerUsd\' AND cost_label = \'lot-1\'',
  });
  deepStrictEqual(
    labelled.table?.rows,
    [["lot-1", "Assets:BrokerUsd"]],
    "cost_label on a labelled lot stays intact past AS \"from\" (w31-routine/546)",
  );

  const orderedByAlias = await shell.queryShell({
    ...base,
    query:
      'SELECT units(position) AS "from" WHERE account ~ \'^Assets:Broker\' AND number > 0 ORDER BY from DESC LIMIT 3',
  });
  deepStrictEqual(
    orderedByAlias.table?.rows,
    [[{ VTI: "10" }], [{ USD: "500.00" }], [{ EUR: "500.00" }]],
    'ORDER BY from DESC resolves AS "from" alias to currency-first order (w31-routine/546)',
  );

  const grouped = await shell.queryShell({
    ...base,
    query:
      'SELECT account AS "from", number, count(*) WHERE account = \'Expenses:Coffee\' GROUP BY from, number',
  });
  deepStrictEqual(
    grouped.table?.rows,
    [["Expenses:Coffee", "4.5", 2]],
    'GROUP BY from, number merges 4.5 and 4.50 past AS "from" (w31-routine/546)',
  );

  const distinctDecimal = await shell.queryShell({
    ...base,
    query:
      'SELECT DISTINCT account AS "from", number WHERE account = \'Expenses:Coffee\'',
  });
  deepStrictEqual(
    distinctDecimal.table?.rows,
    [["Expenses:Coffee", "4.5"]],
    'SELECT DISTINCT past AS "from" merges 4.5 and 4.50 (w31-routine/546)',
  );

  const distinctOrdered = await shell.queryShell({
    ...base,
    query:
      'SELECT DISTINCT account AS "from", units(position) WHERE account ~ \'^Assets:Broker\' AND number > 0 ORDER BY units(position) DESC LIMIT 3',
  });
  deepStrictEqual(
    distinctOrdered.table?.types.map((t) => t.name),
    ["from", "units(position)"],
    'SELECT DISTINCT past AS "from" strips hidden sort-key columns (w31-routine/546)',
  );
  deepStrictEqual(
    distinctOrdered.table?.rows,
    [
      ["Assets:BrokerUsd", { VTI: "10" }],
      ["Assets:BrokerUsd", { USD: "500.00" }],
      ["Assets:BrokerEur", { EUR: "500.00" }],
    ],
    'SELECT DISTINCT past AS "from" orders currency-first (w31-routine/546)',
  );

  const distinctAliasOrdered = await shell.queryShell({
    ...base,
    query:
      'SELECT DISTINCT units(position) AS "select" ORDER BY select DESC LIMIT 1',
  });
  deepStrictEqual(
    distinctAliasOrdered.table?.types.map((t) => t.name),
    ["select"],
    'SELECT DISTINCT AS "select" ORDER BY select keeps single column (w31-routine/546)',
  );
  deepStrictEqual(
    distinctAliasOrdered.table?.rows,
    [[{ VTI: "10" }]],
    'SELECT DISTINCT AS "select" ORDER BY select sorts currency-first (w31-routine/546)',
  );

  console.log(
    "✓ cost-label-column and stock-group-keys handle clause-keyword aliases across raw engine and shell (w31-routine/546)",
  );
}

/**
 * w31-routine/547: `costColumnError` (`cost-column-guard.ts`) and
 * `idColumnError` (`id-column-guard.ts`) must not mistake `AS <clause-keyword>`
 * / `AS "<clause-keyword>"` aliases or clause-named alias references for SQL
 * clauses. Pins raw `@rustledger/wasm` unsigned `cost` and positional `id`
 * leaks on a lot-sale ledger, plus live `queryLedgerFilesResult` and
 * `LedgerShellService.queryShell` / `queryShellText` refusals and valid
 * alias-in-clause queries.
 */
async function verifyCostAndIdGuardKeywordAliases(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Bank:Checking",
    "2026-01-01 open Assets:Broker:VTI",
    "2026-01-01 open Income:CapitalGains",
    '2026-01-02 * "Buy VTI"',
    "  Assets:Broker:VTI         5 VTI {100.00 USD}",
    "  Assets:Bank:Checking   -500.00 USD",
    '2026-01-03 * "Sell VTI"',
    "  Assets:Broker:VTI        -2 VTI {100.00 USD} @ 120.00 USD",
    "  Assets:Bank:Checking    240.00 USD",
    "  Income:CapitalGains     -40.00 USD",
    "",
  ].join("\n");
  const files = { "main.bean": source };

  await withLedger(files, "main.bean", (ledger) => {
    const rawCost = ledger.query(
      "SELECT 1 AS cost, account AS group, cost WHERE account = 'Assets:Broker:VTI' AND number < 0 LIMIT 1",
    );
    assert(
      rawCost.errors.length === 0 && rawCost.rows.length === 1,
      "raw engine still runs bare cost after AS group (w31-routine/547)",
    );
    deepStrictEqual(
      rawCost.rows[0],
      [1, "Assets:Broker:VTI", { number: "200.00", currency: "USD" }],
      "raw engine still returns unsigned positive +200.00 USD for bare cost on a -2 VTI sale (w31-routine/547)",
    );

    const rawId = ledger.query("SELECT account AS group, id LIMIT 1");
    assert(
      rawId.errors.length === 0 &&
        rawId.rows.length === 1 &&
        typeof rawId.rows[0]?.[1] === "number",
      "raw engine still projects a numeric positional ordinal for id after AS group (w31-routine/547)",
    );
  });

  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const base = {
    ledgerId: "synthetic/cost-and-id-guard-keyword-aliases",
    userId: undefined,
  };

  for (const query of [
    "SELECT 1 AS cost, account, cost WHERE account = 'Assets:Broker:VTI' AND number < 0 LIMIT 1",
    'SELECT 1 AS cost, account AS "group", cost WHERE account = \'Assets:Broker:VTI\' AND number < 0 LIMIT 1',
    "SELECT 1 AS cost, account AS group, cost WHERE account = 'Assets:Broker:VTI' AND number < 0 LIMIT 1",
    'SELECT 1 AS cost, account AS "order", cost LIMIT 1',
    'SELECT 1 AS cost, account AS "having", cost LIMIT 1',
    'SELECT 1 AS cost, account AS "pivot", cost LIMIT 1',
  ]) {
    const direct = await queryLedgerFilesResult(
      files,
      "main.bean",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      direct.rows.length === 0 &&
        direct.errors.some((e) => e.message.includes("Use cost(position)")),
      `queryLedgerFilesResult must refuse bare cost bypass: ${query} (w31-routine/547)`,
    );
    await rejects(
      () => shell.queryShell({ ...base, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("Use cost(position)"),
      `queryShell must refuse bare cost bypass: ${query} (w31-routine/547)`,
    );
    await rejects(
      () => shell.queryShellText({ ...base, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("Use cost(position)"),
      `queryShellText must refuse bare cost bypass: ${query} (w31-routine/547)`,
    );
  }

  for (const [alias, name] of [
    ["a", "a"],
    ["from", "from"],
    ['"from"', "from"],
    ["where", "where"],
    ["limit", "limit"],
    ["select", "select"],
  ] as const) {
    const query = `SELECT 1 AS cost, account AS ${alias} ORDER BY ${name}, cost LIMIT 1`;
    const result = await shell.queryShell({ ...base, query });
    deepStrictEqual(
      result.table?.types.map((t) => t.name),
      ["cost", name],
      `ORDER BY ${name}, cost preserves column names (w31-routine/547)`,
    );
    deepStrictEqual(
      result.table?.rows,
      [[1, "Assets:Bank:Checking"]],
      `ORDER BY ${name}, cost succeeds and reads AS cost alias (w31-routine/547)`,
    );
    const text = await shell.queryShellText({ ...base, query });
    assert(
      text.rowCount === 1 && text.text.includes("Assets:Bank:Checking"),
      `queryShellText ORDER BY ${name}, cost returns expected row (w31-routine/547)`,
    );
  }

  for (const query of [
    "SELECT account, id LIMIT 1",
    'SELECT account AS "group", id LIMIT 1',
    "SELECT account AS group, id LIMIT 1",
    'SELECT account AS "group", (id) LIMIT 1',
    "SELECT account AS group, (id) LIMIT 1",
    'SELECT account AS "group", count(*) GROUP BY account ORDER BY group, id LIMIT 1',
  ]) {
    const direct = await queryLedgerFilesResult(
      files,
      "main.bean",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      direct.rows.length === 0 &&
        direct.errors.some((e) => e.message.includes("positional ordinals")),
      `queryLedgerFilesResult must refuse id bypass: ${query} (w31-routine/547)`,
    );
    await rejects(
      () => shell.queryShell({ ...base, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("positional ordinals"),
      `queryShell must refuse id bypass: ${query} (w31-routine/547)`,
    );
    await rejects(
      () => shell.queryShellText({ ...base, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("positional ordinals"),
      `queryShellText must refuse id bypass: ${query} (w31-routine/547)`,
    );
  }

  for (const [alias, name, idExpr] of [
    ["a", "a", "id"],
    ["from", "from", "id"],
    ['"from"', "from", "id"],
    ["where", "where", "id"],
    ["order", "order", "id"],
    ["limit", "limit", "id"],
    ["having", "having", "id"],
    ["pivot", "pivot", "id"],
    ["from", "from", "(id)"],
  ] as const) {
    const query = `SELECT account AS ${alias}, count(*) GROUP BY ${name}, ${idExpr} ORDER BY ${name} LIMIT 1`;
    const result = await shell.queryShell({ ...base, query });
    deepStrictEqual(
      result.table?.types.map((t) => t.name),
      [name, "count(*)"],
      `GROUP BY ${name}, ${idExpr} preserves column names (w31-routine/547)`,
    );
    deepStrictEqual(
      result.table?.rows,
      [["Assets:Bank:Checking", 1]],
      `GROUP BY ${name}, ${idExpr} succeeds with id as GROUP BY key (w31-routine/547)`,
    );
    const text = await shell.queryShellText({ ...base, query });
    assert(
      text.rowCount === 1 && text.text.includes("Assets:Bank:Checking"),
      `queryShellText GROUP BY ${name}, ${idExpr} returns expected row (w31-routine/547)`,
    );
  }

  console.log(
    "✓ cost-column-guard and id-column-guard handle clause-keyword aliases across raw engine and shell (w31-routine/547)",
  );
}

/**
 * w31-routine/611: `costColumnError` must match `AS cost` case-insensitively
 * (`AS COST`, `AS Cost`) and exempt `cost` in `GROUP BY` / `HAVING` /
 * `ORDER BY` / `PIVOT BY` only where `@rustledger/wasm` resolves the SELECT
 * alias — never inside compound expressions or function calls that read the
 * raw unsigned postings `cost` column.
 */
async function verifyCostColumnAliasPositionsAndCase(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Bank:Checking",
    "2026-01-01 open Assets:Broker:VTI",
    "2026-01-01 open Income:CapitalGains",
    '2026-01-02 * "QA-Broker2" "Buy 1"',
    "  Assets:Broker:VTI         2 VTI {100.00 USD}",
    "  Assets:Bank:Checking   -200.00 USD",
    '2026-01-03 * "QA-Broker2" "Sell 1"',
    "  Assets:Broker:VTI        -2 VTI {100.00 USD} @ 120.00 USD",
    "  Assets:Bank:Checking    240.00 USD",
    "  Income:CapitalGains     -40.00 USD",
    '2026-01-04 * "QA-Broker2" "Buy 2"',
    "  Assets:Broker:VTI         3 VTI {100.00 USD}",
    "  Assets:Bank:Checking   -300.00 USD",
    "",
  ].join("\n");
  const files = { "main.bean": source };

  // Pin that the raw engine still leaks unsigned cost (+200 + 200 + 300 = 700)
  // in HAVING / GROUP BY function calls even when `AS cost` is declared.
  await withLedger(files, "main.bean", (ledger) => {
    const rawHaving = ledger.query(
      "SELECT payee AS cost, count(*) WHERE payee = 'QA-Broker2' GROUP BY payee HAVING number(sum(cost)) = 700",
    );
    assert(
      rawHaving.errors.length === 0,
      "raw engine still evaluates number(sum(cost)) in HAVING without error (w31-routine/611)",
    );
    deepStrictEqual(
      rawHaving.rows,
      [["QA-Broker2", 7]],
      "raw engine still sums unsigned cost (+200 + 200 + 300 = 700) inside HAVING function calls (w31-routine/611)",
    );

    const rawGroup = ledger.query(
      "SELECT payee AS cost, count(*) WHERE payee = 'QA-Broker2' GROUP BY payee, number(cost)",
    );
    assert(
      rawGroup.errors.length === 0 && rawGroup.rows.length === 3,
      "raw engine still groups by raw unsigned number(cost) in GROUP BY (w31-routine/611)",
    );
  });

  const shell = new LedgerShellService(
    singleFileRepoFactory(source) as never,
    {} as never,
  );
  const base = {
    ledgerId: "synthetic/cost-column-alias-positions-and-case",
    userId: undefined,
  };

  for (const query of [
    "SELECT payee AS cost, count(*) WHERE payee = 'QA-Broker2' GROUP BY payee HAVING number(sum(cost)) = 700",
    "SELECT payee AS COST, count(*) WHERE payee = 'QA-Broker2' GROUP BY payee HAVING number(sum(COST)) = 700",
    "SELECT payee AS cost, count(*) WHERE payee = 'QA-Broker2' GROUP BY payee, number(cost)",
    "SELECT payee AS cost, count(*) WHERE payee = 'QA-Broker2' GROUP BY (cost)",
    "SELECT payee AS cost, count(*) WHERE payee = 'QA-Broker2' ORDER BY number(cost)",
    "SELECT account, -sum(number) AS cost GROUP BY account ORDER BY sum(cost)",
    "SELECT cost AS cost",
    "SELECT COST AS COST",
  ]) {
    const direct = await queryLedgerFilesResult(
      files,
      "main.bean",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      direct.rows.length === 0 &&
        direct.errors.some((e) => e.message.includes("Use cost(position)")),
      `queryLedgerFilesResult must refuse unsigned cost bypass: ${query} (w31-routine/611)`,
    );
    await rejects(
      () => shell.queryShell({ ...base, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("Use cost(position)"),
      `queryShell must refuse unsigned cost bypass: ${query} (w31-routine/611)`,
    );
    await rejects(
      () => shell.queryShellText({ ...base, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("Use cost(position)"),
      `queryShellText must refuse unsigned cost bypass: ${query} (w31-routine/611)`,
    );
  }

  const havingUpper = await shell.queryShell({
    ...base,
    query:
      "SELECT account, sum(number) AS COST GROUP BY account HAVING cost > 0",
  });
  deepStrictEqual(
    havingUpper.table?.rows,
    [["Assets:Broker:VTI", "3"]],
    "AS COST with HAVING cost > 0 succeeds (w31-routine/611)",
  );
  const havingUpperText = await shell.queryShellText({
    ...base,
    query:
      "SELECT account, sum(number) AS COST GROUP BY account HAVING cost > 0",
  });
  assert(
    havingUpperText.rowCount === 1 &&
      havingUpperText.text.includes("Assets:Broker:VTI"),
    "queryShellText AS COST with HAVING cost > 0 returns expected row (w31-routine/611)",
  );

  const groupUpper = await shell.queryShell({
    ...base,
    query:
      "SELECT account, -number * cost_number AS COST FROM postings WHERE cost_number IS NOT NULL GROUP BY account, cost ORDER BY cost",
  });
  deepStrictEqual(
    groupUpper.table?.rows,
    [
      ["Assets:Broker:VTI", "-300.00"],
      ["Assets:Broker:VTI", "-200.00"],
      ["Assets:Broker:VTI", "200.00"],
    ],
    "AS COST FROM postings with GROUP BY account, cost ORDER BY cost succeeds (w31-routine/611)",
  );

  const orderUpper = await shell.queryShell({
    ...base,
    query:
      "SELECT account, -number * cost_number AS COST WHERE cost_number IS NOT NULL ORDER BY cost",
  });
  deepStrictEqual(
    orderUpper.table?.rows,
    [
      ["Assets:Broker:VTI", "-300.00"],
      ["Assets:Broker:VTI", "-200.00"],
      ["Assets:Broker:VTI", "200.00"],
    ],
    "AS COST with ORDER BY cost succeeds (w31-routine/611)",
  );

  const pivotUpper = await shell.queryShell({
    ...base,
    query:
      "SELECT account, payee AS COST, count(*) GROUP BY account, cost PIVOT BY account, cost",
  });
  deepStrictEqual(
    pivotUpper.table?.rows,
    [
      ["Assets:Bank:Checking", 3],
      ["Assets:Broker:VTI", 3],
      ["Income:CapitalGains", 1],
    ],
    "AS COST with PIVOT BY account, cost succeeds (w31-routine/611)",
  );

  console.log(
    "✓ cost-column-guard refuses compound/call clause bypasses and accepts case-insensitive AS COST aliases (w31-routine/611)",
  );
}

/**
 * w31-routine/612: `idColumnError`, `mixedComparisonError`, and
 * `compositeComparisonError` must scope `AS <name>` shadowing per `SELECT` and
 * per clause — never skipping base columns in `SELECT`, `FROM`, `WHERE`,
 * compound `GROUP BY`/`ORDER BY`, or function calls inside `HAVING`, while
 * still allowing legitimate post-SELECT alias bindings and outer queries over
 * subqueries projecting `AS <name>`.
 */
async function verifyScopedAliasShadowingGuards(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Bank:Checking USD",
    "2026-01-01 open Expenses:Food USD",
    '2026-01-02 * "Cafe" "Coffee" #trip',
    "  Expenses:Food         10.00 USD",
    "  Assets:Bank:Checking -10.00 USD",
    '2026-01-03 * "Shop" "Lunch" #work',
    "  Expenses:Food         20.00 USD",
    "  Assets:Bank:Checking -20.00 USD",
    "",
  ].join("\n");
  const files = { "main.bean": source };

  // Pin that raw @rustledger/wasm still leaks positional `id` ordinals and
  // silently evaluates mixed/composite equality in WHERE when AS <name> exists.
  await withLedger(files, "main.bean", (ledger) => {
    const rawIdAlias = ledger.query("SELECT id AS id FROM postings LIMIT 2");
    deepStrictEqual(
      rawIdAlias.rows,
      [[2], [2]],
      "raw engine still leaks positional ordinal for SELECT id AS id (w31-routine/612)",
    );
    const rawIdWhere = ledger.query(
      "SELECT account AS id FROM postings WHERE id = 2",
    );
    deepStrictEqual(
      rawIdWhere.rows,
      [["Expenses:Food"], ["Assets:Bank:Checking"]],
      "raw engine still matches positional ordinal in WHERE id = 2 despite AS id (w31-routine/612)",
    );
    const rawDateWhere = ledger.query(
      "SELECT 1 AS date FROM postings WHERE date = '2026-01-02'",
    );
    deepStrictEqual(
      [rawDateWhere.errors.length, rawDateWhere.rows],
      [0, []],
      "raw engine still returns silent [] for WHERE date = '2026-01-02' despite AS date (w31-routine/612)",
    );
    const rawTagsWhere = ledger.query(
      "SELECT 1 AS tags FROM postings WHERE tags = tags",
    );
    deepStrictEqual(
      [rawTagsWhere.errors.length, rawTagsWhere.rows],
      [0, []],
      "raw engine still returns silent [] for WHERE tags = tags despite AS tags (w31-routine/612)",
    );
  });

  const shell = new LedgerShellService(
    fileMapRepoFactory(files) as never,
    {} as never,
  );
  const base = {
    ledgerId: "synthetic/scoped-alias-shadowing",
    userId: undefined,
  };

  const refusedCases: Array<[query: string, expectedFragment: string]> = [
    ["SELECT id AS id FROM postings LIMIT 2", "positional ordinals"],
    ["SELECT account AS id FROM postings WHERE id = 2", "positional ordinals"],
    [
      "SELECT account AS id, count(*) FROM postings GROUP BY account HAVING max(id) = 3",
      "positional ordinals",
    ],
    [
      "SELECT 1 AS id, account FROM postings ORDER BY id = 2",
      "positional ordinals",
    ],
    [
      "SELECT 1 AS date FROM postings WHERE date = '2026-01-02'",
      "Mixed-type comparison",
    ],
    [
      "SELECT 'a' AS neg FROM postings WHERE neg(number) = '-10'",
      "Mixed-type comparison",
    ],
    [
      "SELECT 1 AS date, count(*) FROM postings GROUP BY date HAVING max(date) = '2026-01-02'",
      "Mixed-type comparison",
    ],
    [
      "SELECT * FROM (SELECT 1 AS date, * FROM postings) WHERE date = '2026-01-02'",
      "Mixed-type comparison",
    ],
    [
      "SELECT 1 AS tags FROM postings WHERE tags = tags",
      "composite BQL values",
    ],
    [
      "SELECT 1 AS tags FROM postings WHERE tags = 1",
      "composite BQL values",
    ],
    [
      "SELECT 1 AS tags, count(*) FROM postings GROUP BY tags HAVING first(tags) = first(tags)",
      "composite BQL values",
    ],
    [
      "SELECT 1 AS tags, account FROM postings ORDER BY tags = tags",
      "composite BQL values",
    ],
  ];

  for (const [query, expectedFragment] of refusedCases) {
    const direct = await queryLedgerFilesResult(
      files,
      "main.bean",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      direct.rows.length === 0 &&
        direct.errors.some((e) => e.message.includes(expectedFragment)),
      `queryLedgerFilesResult must refuse scoped-alias bypass: ${query} (w31-routine/612)`,
    );
    await rejects(
      () => shell.queryShell({ ...base, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes(expectedFragment),
      `queryShell must refuse scoped-alias bypass: ${query} (w31-routine/612)`,
    );
    await rejects(
      () => shell.queryShellText({ ...base, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes(expectedFragment),
      `queryShellText must refuse scoped-alias bypass: ${query} (w31-routine/612)`,
    );
  }

  // Legitimate alias uses remain accepted across queryShell and queryShellText.
  const groupId = await shell.queryShell({
    ...base,
    query: "SELECT account AS id FROM postings GROUP BY id ORDER BY id",
  });
  deepStrictEqual(
    groupId.table?.rows,
    [["Assets:Bank:Checking"], ["Expenses:Food"]],
    "SELECT account AS id GROUP BY id ORDER BY id succeeds (w31-routine/612)",
  );

  const orderDate = await shell.queryShell({
    ...base,
    query: "SELECT account AS date FROM postings ORDER BY date LIMIT 2",
  });
  deepStrictEqual(
    orderDate.table?.rows,
    [["Assets:Bank:Checking"], ["Assets:Bank:Checking"]],
    "SELECT account AS date ORDER BY date succeeds (w31-routine/612)",
  );

  const subDate = await shell.queryShell({
    ...base,
    query: "SELECT * FROM (SELECT 1 AS date FROM postings) WHERE date = 1",
  });
  deepStrictEqual(
    subDate.table?.rows,
    [[1], [1], [1], [1]],
    "SELECT * FROM (SELECT 1 AS date FROM postings) WHERE date = 1 succeeds (w31-routine/612)",
  );

  const subId = await shell.queryShell({
    ...base,
    query:
      "SELECT * FROM (SELECT 'abc' AS id FROM postings) WHERE id = 'abc' LIMIT 2",
  });
  deepStrictEqual(
    subId.table?.rows,
    [["abc"], ["abc"]],
    "SELECT * FROM (SELECT 'abc' AS id FROM postings) WHERE id = 'abc' succeeds (w31-routine/612)",
  );

  const subTags = await shell.queryShell({
    ...base,
    query:
      "SELECT * FROM (SELECT 1 AS tags FROM postings) WHERE tags = tags LIMIT 2",
  });
  deepStrictEqual(
    subTags.table?.rows,
    [[1], [1]],
    "SELECT * FROM (SELECT 1 AS tags FROM postings) WHERE tags = tags succeeds (w31-routine/612)",
  );

  const havingTags = await shell.queryShell({
    ...base,
    query:
      "SELECT 1 AS tags, count(*) FROM postings GROUP BY tags HAVING tags = 1",
  });
  deepStrictEqual(
    havingTags.table?.rows,
    [[1, 4]],
    "SELECT 1 AS tags GROUP BY tags HAVING tags = 1 succeeds (w31-routine/612)",
  );

  const havingDate = await shell.queryShellText({
    ...base,
    query:
      "SELECT 'a' AS date, count(*) FROM postings GROUP BY date HAVING date = 'a'",
  });
  assert(
    havingDate.rowCount === 1 && havingDate.text.includes("a"),
    "queryShellText SELECT 'a' AS date GROUP BY date HAVING date = 'a' succeeds (w31-routine/612)",
  );

  console.log(
    "✓ id-column-guard, mixed-comparison-guard, and composite-comparison-guard scope AS alias shadowing per SELECT and clause (w31-routine/612)",
  );
}

/**
 * w31-routine/613: `stock-group-keys.ts` classifies single-posting
 * `value(position[, …])`, `convert(position|<amount>, …)`, `neg(<amount>)`, and
 * `possign(<number|amount>, …)` as amounts (or numbers) for `ORDER BY`,
 * `GROUP BY`, and `SELECT DISTINCT` without misclassifying inventory calls.
 */
async function verifyStockAmountCallKeys(): Promise<void> {
  const source = [
    "2026-01-01 open Assets:Cash USD, EUR, NOPRICE",
    "2026-01-01 open Assets:QA:Broker USD, EUR, QAAPL, QAVTI",
    "2026-01-01 open Expenses:QA:Food USD, EUR, NOPRICE",
    "2026-01-02 price EUR 1.10 USD",
    "2026-01-02 price QAAPL 150.00 USD",
    "2026-01-02 price QAVTI 250.00 USD",
    '2026-01-03 * "Coffee A"',
    "  Expenses:QA:Food  4.5 USD",
    "  Assets:Cash      -4.5 USD",
    '2026-01-04 * "Coffee B"',
    "  Expenses:QA:Food  4.50 USD",
    "  Assets:Cash      -4.50 USD",
    '2026-01-05 * "Hotel"',
    "  Expenses:QA:Food  300.00 EUR",
    "  Assets:Cash      -300.00 EUR",
    '2026-01-06 * "Unpriced"',
    "  Expenses:QA:Food  5 NOPRICE",
    "  Assets:Cash      -5 NOPRICE",
    '2026-01-07 * "Deposit USD"',
    "  Assets:QA:Broker  200.00 USD",
    "  Assets:Cash      -200.00 USD",
    '2026-01-08 * "Deposit EUR"',
    "  Assets:QA:Broker  50.00 EUR",
    "  Assets:Cash      -50.00 EUR",
    '2026-01-09 * "Buy QAAPL"',
    "  Assets:QA:Broker  10 QAAPL {120.00 USD}",
    "  Assets:Cash      -1200.00 USD",
    '2026-01-10 * "Buy QAVTI"',
    "  Assets:QA:Broker  2 QAVTI {100.00 USD}",
    "  Assets:Cash      -200.00 USD",
    "",
  ].join("\n");
  const files = { "main.bean": source };

  // Since 0.25 raw @rustledger/wasm sorts value(position), neg(units(position))
  // and convert(position, 'USD') by currency, then number, as stock (w6/m14);
  // it still splits 4.5 USD and 4.50 USD in GROUP BY value(position).
  await withLedger(files, "main.bean", (ledger) => {
    const rawValueOrder = ledger.query(
      "SELECT account, value(position) WHERE account = 'Expenses:QA:Food' ORDER BY value(position)",
    );
    deepStrictEqual(
      JSON.parse(JSON.stringify(rawValueOrder.rows)),
      [
        ["Expenses:QA:Food", { number: "300.00", currency: "EUR" }],
        ["Expenses:QA:Food", { number: "5", currency: "NOPRICE" }],
        ["Expenses:QA:Food", { number: "4.5", currency: "USD" }],
        ["Expenses:QA:Food", { number: "4.50", currency: "USD" }],
      ],
      "raw engine sorts ORDER BY value(position) by currency, then number (w31-routine/613, w6/m14)",
    );
    const rawNegOrder = ledger.query(
      "SELECT neg(units(position)) WHERE account = 'Assets:QA:Broker' ORDER BY neg(units(position))",
    );
    deepStrictEqual(
      JSON.parse(JSON.stringify(rawNegOrder.rows)),
      [
        [{ number: "-50.00", currency: "EUR" }],
        [{ number: "-10", currency: "QAAPL" }],
        [{ number: "-2", currency: "QAVTI" }],
        [{ number: "-200.00", currency: "USD" }],
      ],
      "raw engine sorts ORDER BY neg(units(position)) by currency, then number (w31-routine/613, w6/m14)",
    );
    const rawConvertOrder = ledger.query(
      "SELECT convert(position, 'USD') WHERE account = 'Expenses:QA:Food' ORDER BY convert(position, 'USD')",
    );
    deepStrictEqual(
      JSON.parse(JSON.stringify(rawConvertOrder.rows)),
      [
        [{ number: "5", currency: "NOPRICE" }],
        [{ number: "4.5", currency: "USD" }],
        [{ number: "4.50", currency: "USD" }],
        [{ number: "330.0000", currency: "USD" }],
      ],
      "raw engine sorts ORDER BY convert(position, 'USD') by currency, then number (w31-routine/613, w6/m14)",
    );
    const rawValueGroup = ledger.query(
      "SELECT value(position), count(*) WHERE account = 'Expenses:QA:Food' GROUP BY value(position)",
    );
    deepStrictEqual(
      rawValueGroup.rows.length,
      4,
      "raw engine still splits 4.5 USD and 4.50 USD in GROUP BY value(position) (w31-routine/613)",
    );
  });

  const shell = new LedgerShellService(
    fileMapRepoFactory(files) as never,
    {} as never,
  );
  const base = {
    ledgerId: "synthetic/stock-amount-call-keys",
    userId: undefined,
  };

  const valueAsc = await shell.queryShell({
    ...base,
    query:
      "SELECT account, value(position) WHERE account = 'Expenses:QA:Food' ORDER BY value(position)",
  });
  deepStrictEqual(
    valueAsc.table?.rows,
    [
      ["Expenses:QA:Food", { EUR: "300.00" }],
      ["Expenses:QA:Food", { NOPRICE: "5" }],
      ["Expenses:QA:Food", { USD: "4.5" }],
      ["Expenses:QA:Food", { USD: "4.50" }],
    ],
    "ORDER BY value(position) orders EUR before NOPRICE before USD (w31-routine/613)",
  );

  const valueDesc = await shell.queryShell({
    ...base,
    query:
      "SELECT account, value(position) WHERE account = 'Expenses:QA:Food' ORDER BY value(position) DESC",
  });
  deepStrictEqual(
    valueDesc.table?.rows,
    [
      ["Expenses:QA:Food", { USD: "4.5" }],
      ["Expenses:QA:Food", { USD: "4.50" }],
      ["Expenses:QA:Food", { NOPRICE: "5" }],
      ["Expenses:QA:Food", { EUR: "300.00" }],
    ],
    "ORDER BY value(position) DESC orders USD before NOPRICE before EUR (w31-routine/613)",
  );

  const valueDated = await shell.queryShell({
    ...base,
    query:
      "SELECT account, value(position, 2026-01-02) WHERE account = 'Assets:QA:Broker' ORDER BY value(position, 2026-01-02)",
  });
  deepStrictEqual(
    valueDated.table?.rows,
    [
      ["Assets:QA:Broker", { EUR: "50.00" }],
      ["Assets:QA:Broker", { USD: "200.00" }],
      ["Assets:QA:Broker", { USD: "500.00" }],
      ["Assets:QA:Broker", { USD: "1500.00" }],
    ],
    "ORDER BY value(position, date) orders priced lots by currency then number (w31-routine/613)",
  );

  const negUnits = await shell.queryShell({
    ...base,
    query:
      "SELECT account, neg(units(position)) WHERE account = 'Assets:QA:Broker' ORDER BY neg(units(position))",
  });
  deepStrictEqual(
    negUnits.table?.rows,
    [
      ["Assets:QA:Broker", { EUR: "-50.00" }],
      ["Assets:QA:Broker", { QAAPL: "-10" }],
      ["Assets:QA:Broker", { QAVTI: "-2" }],
      ["Assets:QA:Broker", { USD: "-200.00" }],
    ],
    "ORDER BY neg(units(position)) orders by currency then number (w31-routine/613)",
  );

  const negWeight = await shell.queryShell({
    ...base,
    query:
      "SELECT account, neg(weight) WHERE account = 'Expenses:QA:Food' ORDER BY neg(weight)",
  });
  deepStrictEqual(
    negWeight.table?.rows,
    [
      ["Expenses:QA:Food", { EUR: "-300.00" }],
      ["Expenses:QA:Food", { NOPRICE: "-5" }],
      ["Expenses:QA:Food", { USD: "-4.5" }],
      ["Expenses:QA:Food", { USD: "-4.50" }],
    ],
    "ORDER BY neg(weight) orders by currency then number (w31-routine/613)",
  );

  const convertPos = await shell.queryShell({
    ...base,
    query:
      "SELECT account, convert(position, 'USD') WHERE account = 'Expenses:QA:Food' ORDER BY convert(position, 'USD')",
  });
  deepStrictEqual(
    convertPos.table?.rows,
    [
      ["Expenses:QA:Food", { NOPRICE: "5" }],
      ["Expenses:QA:Food", { USD: "4.5" }],
      ["Expenses:QA:Food", { USD: "4.50" }],
      ["Expenses:QA:Food", { USD: "330.0000" }],
    ],
    "ORDER BY convert(position, 'USD') orders by currency then number (w31-routine/613)",
  );

  const convertWeight = await shell.queryShell({
    ...base,
    query:
      "SELECT account, convert(weight, 'USD') WHERE account = 'Expenses:QA:Food' ORDER BY convert(weight, 'USD') DESC",
  });
  deepStrictEqual(
    convertWeight.table?.rows,
    [
      ["Expenses:QA:Food", { USD: "330.0000" }],
      ["Expenses:QA:Food", { USD: "4.5" }],
      ["Expenses:QA:Food", { USD: "4.50" }],
      ["Expenses:QA:Food", { NOPRICE: "5" }],
    ],
    "ORDER BY convert(weight, 'USD') DESC orders USD before NOPRICE (w31-routine/613)",
  );

  const possignUnits = await shell.queryShell({
    ...base,
    query:
      "SELECT account, possign(units(position), account) WHERE account = 'Expenses:QA:Food' ORDER BY possign(units(position), account)",
  });
  deepStrictEqual(
    possignUnits.table?.rows,
    [
      ["Expenses:QA:Food", { EUR: "300.00" }],
      ["Expenses:QA:Food", { NOPRICE: "5" }],
      ["Expenses:QA:Food", { USD: "4.5" }],
      ["Expenses:QA:Food", { USD: "4.50" }],
    ],
    "ORDER BY possign(units(position), account) orders by currency then number (w31-routine/613)",
  );

  const groupValue = await shell.queryShell({
    ...base,
    query:
      "SELECT value(position), count(*) WHERE account = 'Expenses:QA:Food' GROUP BY value(position)",
  });
  deepStrictEqual(
    groupValue.table?.rows,
    [
      [{ USD: "4.5" }, 2],
      [{ EUR: "300.00" }, 1],
      [{ NOPRICE: "5" }, 1],
    ],
    "GROUP BY value(position) merges 4.5 USD and 4.50 USD into one group (w31-routine/613)",
  );

  const groupConvert = await shell.queryShell({
    ...base,
    query:
      "SELECT convert(position, 'USD'), count(*) WHERE account = 'Expenses:QA:Food' GROUP BY convert(position, 'USD')",
  });
  deepStrictEqual(
    groupConvert.table?.rows,
    [
      [{ USD: "4.5" }, 2],
      [{ USD: "330.0000" }, 1],
      [{ NOPRICE: "5" }, 1],
    ],
    "GROUP BY convert(position, 'USD') merges 4.5 USD and 4.50 USD into one group (w31-routine/613)",
  );

  const groupNeg = await shell.queryShell({
    ...base,
    query:
      "SELECT neg(units(position)), count(*) WHERE account = 'Expenses:QA:Food' GROUP BY neg(units(position))",
  });
  deepStrictEqual(
    groupNeg.table?.rows,
    [
      [{ USD: "-4.5" }, 2],
      [{ EUR: "-300.00" }, 1],
      [{ NOPRICE: "-5" }, 1],
    ],
    "GROUP BY neg(units(position)) merges -4.5 USD and -4.50 USD into one group (w31-routine/613)",
  );

  const distinctValue = await shell.queryShell({
    ...base,
    query:
      "SELECT DISTINCT value(position) WHERE account = 'Expenses:QA:Food' ORDER BY value(position)",
  });
  deepStrictEqual(
    distinctValue.table?.types.map((c) => c.name),
    ["value(position)"],
    "SELECT DISTINCT value(position) ORDER BY value(position) keeps 1 visible column (w31-routine/613)",
  );
  deepStrictEqual(
    distinctValue.table?.rows,
    [[{ EUR: "300.00" }], [{ NOPRICE: "5" }], [{ USD: "4.5" }]],
    "SELECT DISTINCT value(position) ORDER BY value(position) merges scale and sorts by currency (w31-routine/613)",
  );

  // Inventory calls must stay untouched (never rewritten as single-posting amounts).
  const invValue = await shell.queryShell({
    ...base,
    query:
      "SELECT account, value(balance) WHERE account = 'Expenses:QA:Food' ORDER BY date LIMIT 2",
  });
  deepStrictEqual(
    invValue.table?.rows,
    [
      ["Expenses:QA:Food", { USD: "4.5" }],
      ["Expenses:QA:Food", { USD: "9.00" }],
    ],
    "value(balance) remains an inventory query (w31-routine/613)",
  );
  const invConvert = await shell.queryShell({
    ...base,
    query:
      "SELECT account, convert(sum(position), 'USD') WHERE account = 'Expenses:QA:Food' GROUP BY account ORDER BY account",
  });
  deepStrictEqual(
    invConvert.table?.rows,
    [["Expenses:QA:Food", { NOPRICE: "5", USD: "339.0000" }]],
    "convert(sum(position), 'USD') remains an inventory query (w31-routine/613)",
  );

  console.log(
    "✓ stock-group-keys classifies value(position), convert(position|<amount>), neg(<amount>), and possign(<amount>) for ORDER BY, GROUP BY, and DISTINCT (w31-routine/613)",
  );
}

/**
 * w31-routine/565: escaped quoted numeric/date metadata and indented/recovered
 * pushmeta preserve string types across BQL, PRINT, commodity_attr, and
 * link_documents (writtenMetaInSource).
 */
async function verifyQuotedMetaEscapesAndPushmeta(): Promise<void> {
  const paddedEscaped = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "2026-01-01 open Equity:Open USD",
    "2026-01-01 pad Assets:Cash Equity:Open",
    "2026-01-02 balance Assets:Cash 100.00 USD",
    '2026-01-03 * "qa" "clean"',
    '  ctrl_ref: "00123"',
    '  esc_ref: "001\\23"',
    '  lead_ref: "\\00123"',
    '  neg_esc: "-\\01"',
    '  esc_date: "2026-03-\\01"',
    "  Expenses:Food  5.00 USD",
    '    po: "000\\7"',
    "  Assets:Cash  -5.00 USD",
    "",
  ].join("\n");

  const cleanSnap = await parseLedgerFiles(
    { "main.bean": paddedEscaped },
    "main.bean",
  );
  deepStrictEqual(cleanSnap.errors, [], "escaped quoted meta ledger is clean");

  const bqlEscaped = await queryLedgerFilesResult(
    { "main.bean": paddedEscaped },
    "main.bean",
    "SELECT entry_meta('ctrl_ref'), entry_meta('ctrl_ref') = '00123', entry_meta('esc_ref'), entry_meta('esc_ref') = '00123', entry_meta('lead_ref'), entry_meta('lead_ref') = '00123', entry_meta('neg_esc'), entry_meta('neg_esc') = '-01', entry_meta('esc_date'), entry_meta('esc_date') = '2026-03-01', meta('po'), meta('po') = '0007' WHERE account = 'Expenses:Food'",
  );
  deepStrictEqual(bqlEscaped.errors, [], "escaped meta BQL has no errors");
  deepStrictEqual(
    bqlEscaped.rows,
    [
      [
        "00123",
        true,
        "00123",
        true,
        "00123",
        true,
        "-01",
        true,
        "2026-03-01",
        true,
        "0007",
        true,
      ],
    ],
    "escaped quoted entry and posting metadata stay strings in BQL (w31-routine/565)",
  );

  const dateTypeCheck = await queryLedgerFilesResult(
    { "main.bean": paddedEscaped },
    "main.bean",
    "SELECT year(entry_meta('esc_date')) WHERE account = 'Expenses:Food'",
  );
  assert(
    dateTypeCheck.errors.length > 0,
    "esc_date stays a string rather than coercing to a Date in BQL (w31-routine/565)",
  );

  const printed = await queryLedgerFilesResult(
    { "main.bean": paddedEscaped },
    "main.bean",
    "PRINT",
  );
  const lastPrinted = String(printed.rows[printed.rows.length - 1]?.[0] ?? "");
  for (const snippet of [
    '  esc_ref: "00123"\n',
    '  lead_ref: "00123"\n',
    '  neg_esc: "-01"\n',
    '  esc_date: "2026-03-01"\n',
    '    po: "0007"\n',
  ]) {
    assert(
      lastPrinted.includes(snippet),
      `PRINT preserves quotes for ${snippet.trim()} (w31-routine/565)`,
    );
  }

  for (const [label, pushLine, popLine] of [
    ["indented pushmeta", '  pushmeta ref: "00123"', "  popmeta ref:"],
    ["recovered // pushmeta", '// pushmeta ref: "00123"', "// popmeta ref:"],
  ] as const) {
    const pushedSource = [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      "2026-01-01 open Equity:Open USD",
      "2026-01-01 pad Assets:Cash Equity:Open",
      "2026-01-02 balance Assets:Cash 100.00 USD",
      "",
      pushLine,
      '2026-01-03 * "qa" "pushed"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash  -5.00 USD",
      "",
      popLine,
      "",
    ].join("\n");
    const res = await queryLedgerFilesResult(
      { "main.bean": pushedSource },
      "main.bean",
      "SELECT entry_meta('ref'), entry_meta('ref') = '00123' WHERE account = 'Expenses:Food'",
    );
    deepStrictEqual(res.errors, [], `${label} BQL has no errors`);
    deepStrictEqual(
      res.rows,
      [["00123", true]],
      `${label} preserves string type in materialized BQL (w31-routine/565)`,
    );
  }

  const commoditySnap = await parseLedgerFiles(
    {
      "main.bean": [
        `plugin "beancount.plugins.commodity_attr" "{'code': ['00123']}"`,
        "2026-01-01 commodity USD",
        '  code: "001\\23"',
        "",
        "  2026-01-02 commodity EUR",
        '    code: "001\\23"',
        "",
        "// 2026-01-03 commodity GBP",
        '  code: "00123"',
        "",
      ].join("\n"),
    },
    "main.bean",
  );
  deepStrictEqual(
    commoditySnap.errors.filter((error) => error.code === "PLUGIN"),
    [],
    "commodity_attr preserves escaped/indented/recovered quoted string attributes (w31-routine/565)",
  );

  const linkBase = [
    'plugin "fava.plugins.link_documents"',
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    '2026-01-02 document Assets:Cash "1004"',
    "",
    "",
  ].join("\n");
  for (const [label, pushLine, popLine, expectedLinks] of [
    [
      "indented bare pushmeta",
      "  pushmeta document_number: 1004",
      "  popmeta document_number:",
      [],
    ],
    [
      "indented quoted pushmeta",
      '  pushmeta document_number: "1004"',
      "  popmeta document_number:",
      ["dok-2026-01-03"],
    ],
    [
      "recovered bare pushmeta",
      "// pushmeta document_number: 1004",
      "// popmeta document_number:",
      [],
    ],
    [
      "recovered quoted pushmeta",
      '// pushmeta document_number: "1004"',
      "// popmeta document_number:",
      ["dok-2026-01-03"],
    ],
  ] as const) {
    const snap = await parseLedgerFiles(
      {
        "main.bean": `${linkBase}${pushLine}\n2026-01-03 * "qa"\n  Expenses:Food  5.00 USD\n  Assets:Cash  -5.00 USD\n\n${popLine}\n`,
        "1004": "doc",
      },
      "main.bean",
      { repoPaths: ["main.bean", "1004"] },
    );
    const tx = snap.directives.find((d) => d.type === "transaction");
    assert(tx?.type === "transaction", `${label} parsed transaction`);
    deepStrictEqual(
      tx.links,
      [...expectedLinks],
      `link_documents resolves ${label} via writtenMetaInSource (w31-routine/565)`,
    );
  }

  console.log(
    "✓ escaped quoted metadata and indented/recovered pushmeta preserve string types across BQL, PRINT, commodity_attr, and link_documents (w31-routine/565)",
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
  assert(
    typeof version === "string" && version.length > 0,
    `version resolved: ${version}`,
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
    const found = findEntrySlice(
      costFiles,
      "main.beancount",
      hashEntry(costTxn),
      parseBookedBlock,
    );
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

async function verifyRawValidation(): Promise<void> {
  const validation = await rawValidate(
    {
      "bad.beancount":
        '2024-01-15 * "Unbalanced"\n  Assets:Cash 100 USD\n  Expenses:X -90 USD\n',
    },
    "bad.beancount",
  );
  assert(!validation.valid, "unbalanced ledger is invalid");
  assert(
    validation.errors.some((error) => error.code === "E3001"),
    "unbalanced transaction reported as E3001",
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

async function verifyQuotedFromLiterals(): Promise<void> {
  // Non-SELECT quoted FROM string literals (w31-routine/517): BALANCES and
  // JOURNAL FROM clauses never take a table name, so leading double-quoted
  // string literals must survive normalizeBqlQueryForEngine / queryShell
  // instead of being unquoted into missing column names, while SELECT and
  // inner-subquery quoted tables keep matching their unquoted counterparts.
  const quotedFromLiteralLedger = [
    'option "operating_currency" "USD"',
    "2026-01-01 open Assets:Bank:Checking USD",
    "2026-01-01 open Expenses:Entertainment:Streaming USD",
    "2026-01-01 open Expenses:Food:Groceries USD",
    "2026-01-01 open Income:Salary USD",
    '2026-01-15 * "Employer" "Paycheck"',
    "  Assets:Bank:Checking   5000.00 USD",
    "  Income:Salary         -5000.00 USD",
    '2026-02-10 * "NETFLIX" "Streaming subscription"',
    "  Expenses:Entertainment:Streaming  15.49 USD",
    "  Assets:Bank:Checking             -15.49 USD",
    '2026-02-12 * "TRADER JOES" "Groceries" #work',
    "  Expenses:Food:Groceries  42.00 USD",
    "  Assets:Bank:Checking    -42.00 USD",
    "",
  ].join("\n");
  const quotedFromLiteralShell = new LedgerShellService(
    singleFileRepoFactory(quotedFromLiteralLedger) as never,
    {} as never,
  );
  const quotedFromLiteralParams = {
    ledgerId: "synthetic/bql-from-quotes-non-select",
    userId: undefined,
  };
  for (const [doubleQuoted, singleQuoted, expectedRowCount] of [
    [
      'BALANCES FROM "NETFLIX" = payee',
      "BALANCES FROM 'NETFLIX' = payee",
      2,
    ],
    [
      "JOURNAL 'Assets:Bank:Checking' FROM \"NETFLIX\" = payee",
      "JOURNAL 'Assets:Bank:Checking' FROM 'NETFLIX' = payee",
      1,
    ],
    [
      'BALANCES FROM "Groceries" = narration',
      "BALANCES FROM 'Groceries' = narration",
      2,
    ],
    [
      "BALANCES FROM \"Payee\" = 'TRADER JOES'",
      "BALANCES FROM 'Payee' = 'TRADER JOES'",
      0,
    ],
    [
      'BALANCES FROM "work" IN tags',
      "BALANCES FROM 'work' IN tags",
      2,
    ],
  ] as const) {
    const dq = await quotedFromLiteralShell.queryShell({
      ...quotedFromLiteralParams,
      query: doubleQuoted,
    });
    const sq = await quotedFromLiteralShell.queryShell({
      ...quotedFromLiteralParams,
      query: singleQuoted,
    });
    assert(
      dq.table?.rows.length === expectedRowCount,
      `${doubleQuoted} returns ${expectedRowCount} rows through LedgerShellService.queryShell (w31-routine/517)`,
    );
    deepStrictEqual(
      dq.table?.rows,
      sq.table?.rows,
      `${doubleQuoted} matches ${singleQuoted} through LedgerShellService.queryShell (w31-routine/517)`,
    );
  }
  const innerQuotedAccounts = await quotedFromLiteralShell.queryShell({
    ...quotedFromLiteralParams,
    query: 'SELECT * FROM (SELECT * FROM "accounts")',
  });
  const innerBareAccounts = await quotedFromLiteralShell.queryShell({
    ...quotedFromLiteralParams,
    query: "SELECT * FROM (SELECT * FROM accounts)",
  });
  deepStrictEqual(
    innerQuotedAccounts.table?.rows,
    innerBareAccounts.table?.rows,
    'SELECT * FROM (SELECT * FROM "accounts") keeps matching unquoted inner table (w31-routine/517)',
  );

  // SELECT quoted FROM entry-filter expressions (w31-routine/524):
  // `SELECT … FROM "<ident>" <op> …` is an entry filter, not a table name, so
  // `unquoteBqlFromTables` must leave it quoted. A quoted column there is a
  // syntax error in stock, which reads it as a table, and since 0.25 the
  // engine's column filter: `fromColumnError` refuses it (w6/m14). Quoted
  // string literals match their single-quoted equivalents instead of turning
  // into bogus `column '...' not found` errors.
  for (const [query, column] of [
    ['SELECT date, payee FROM "payee" = payee', "payee"],
    ['SELECT date, payee FROM "year" = 2026', "year"],
    ["SELECT date, payee FROM \"flag\" = '*'", "flag"],
    ['SELECT date FROM "payee" IS NOT NULL', "payee"],
    ['SELECT date FROM "year" BETWEEN 2025 AND 2026', "year"],
  ] as const) {
    const bareHint = `Use the bare column name (${column})`;
    await rejects(
      () =>
        quotedFromLiteralShell.queryShell({
          ...quotedFromLiteralParams,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("Quoted identifiers are not supported") &&
        err.message.includes(bareHint),
      `LedgerShellService.queryShell refuses ${query} as stock does (w31-routine/524, w6/m14)`,
    );
    await rejects(
      () =>
        quotedFromLiteralShell.queryShellText({
          ...quotedFromLiteralParams,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("Quoted identifiers are not supported") &&
        err.message.includes(bareHint),
      `LedgerShellService.queryShellText refuses ${query} as stock does (w31-routine/524, w6/m14)`,
    );
  }
  for (const [doubleQuoted, singleQuoted, expectedRowCount] of [
    [
      'SELECT date, payee FROM "NETFLIX" = payee',
      "SELECT date, payee FROM 'NETFLIX' = payee",
      2,
    ],
    [
      'SELECT date FROM "work" IN tags',
      "SELECT date FROM 'work' IN tags",
      2,
    ],
  ] as const) {
    const dq = await quotedFromLiteralShell.queryShell({
      ...quotedFromLiteralParams,
      query: doubleQuoted,
    });
    const sq = await quotedFromLiteralShell.queryShell({
      ...quotedFromLiteralParams,
      query: singleQuoted,
    });
    assert(
      dq.table?.rows.length === expectedRowCount,
      `${doubleQuoted} returns ${expectedRowCount} rows instead of bogus column-not-found (w31-routine/524)`,
    );
    deepStrictEqual(
      dq.table?.rows,
      sq.table?.rows,
      `${doubleQuoted} matches ${singleQuoted} through LedgerShellService.queryShell (w31-routine/524)`,
    );
  }
  for (const [quotedTable, bareTable] of [
    [
      'SELECT count(*) FROM "entries" WHERE year = 2026',
      "SELECT count(*) FROM entries WHERE year = 2026",
    ],
    [
      'SELECT date FROM "entries" ORDER BY date LIMIT 1',
      "SELECT date FROM entries ORDER BY date LIMIT 1",
    ],
  ] as const) {
    const qt = await quotedFromLiteralShell.queryShell({
      ...quotedFromLiteralParams,
      query: quotedTable,
    });
    const bt = await quotedFromLiteralShell.queryShell({
      ...quotedFromLiteralParams,
      query: bareTable,
    });
    deepStrictEqual(
      qt.table?.rows,
      bt.table?.rows,
      `${quotedTable} keeps matching unquoted table query (w31-routine/524)`,
    );
  }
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

async function verifyBalanceToleranceGrammar(): Promise<void> {
  // w23-routine/197: the engine's grammar also accepts the stock-invalid mid-currency
  // tolerance, so the snapshot reports it at its line while the valid
  // spelling stays clean.
  const toleranceLedger = (balanceLine: string): Record<string, string> => ({
    "main.beancount": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Equity:O",
      '2026-01-02 * "x"',
      "  Assets:Cash 49.75 USD",
      "  Equity:O",
      balanceLine,
      "",
    ].join("\n"),
  });
  const invalidTolerance = await parseLedgerFiles(
    toleranceLedger("2026-08-30 balance Assets:Cash 49.75 USD ~ 0.05 USD"),
    "main.beancount",
  );
  assert(
    invalidTolerance.errors.some(
      (e) => e.code === "TOLERANCE" && e.line === 6 && e.severity === "error",
    ),
    "the mid-currency balance tolerance is reported at its line",
  );
  const validTolerance = await parseLedgerFiles(
    toleranceLedger("2026-08-30 balance Assets:Cash 49.75 ~ 0.05 USD"),
    "main.beancount",
  );
  assert(
    !validTolerance.errors.some((e) => e.code === "TOLERANCE"),
    "the valid balance tolerance spelling stays clean",
  );
  // w31-routine/594: parenthesized amounts, currencies glued to numbers or `)`,
  // and date-glued `balance` with a mid-currency `~`. Raw rustledger 0.24
  // accepted each; since 0.25 it refuses them, and the TOLERANCE error, which
  // names the fix, stands in for its own (w6/m14): one error, and no balance.
  for (const [label, balanceLine] of [
    ["mid-currency", "2026-08-30 balance Assets:Cash 49.75 USD ~ 0.05 USD"],
    [
      "parenthesized failing balance",
      "2026-08-30 balance Assets:Cash (9999) USD ~ 0.05 USD",
    ],
    [
      "currency-glued failing balance",
      "2026-08-30 balance Assets:Cash 9999USD ~ 0.05 USD",
    ],
    [
      "date-glued matching balance",
      "2026-08-30balance Assets:Cash 49.75 USD ~ 0.05 USD",
    ],
    [
      "date-glued failing balance",
      "2026-08-30balance Assets:Cash 9999 USD ~ 0.05 USD",
    ],
    [
      "date-glued parenthesized currency-glued failing balance",
      "2026-08-30balance Assets:Cash (9999)USD ~ 0.05 USD",
    ],
  ]) {
    const files = toleranceLedger(balanceLine);
    const raw = await rawValidate(files, "main.beancount");
    assert(
      raw.errors.some((e) => e.code === "LOAD" || e.code === "P0012"),
      `the raw engine refuses the ${label} tolerance itself since 0.25`,
    );
    const parsed = await parseLedgerFiles(files, "main.beancount");
    assert(
      !parsed.valid &&
        parsed.errors.length === 1 &&
        parsed.errors[0]?.code === "TOLERANCE" &&
        parsed.errors[0]?.line === 6,
      `${label} emits one TOLERANCE error at line 6 and drops the balance (got ${JSON.stringify(parsed.errors.map((e) => `${e.code}@${e.line}:${e.message}`))})`,
    );
  }
  for (const validLine of [
    "2026-08-30 balance Assets:Cash (40 + 9.75) ~ 0.05 USD",
    "2026-08-30balance Assets:Cash (40 + 9.75) ~ 0.05 USD",
    "2026-08-30 balance Assets:Cash 49.75 USD ; ~ 0.05 USD",
  ]) {
    const parsed = await parseLedgerFiles(
      toleranceLedger(validLine),
      "main.beancount",
    );
    assert(
      parsed.valid && parsed.errors.length === 0,
      `valid tolerance control stays clean: ${validLine} (got ${JSON.stringify(parsed.errors.map((e) => `${e.code}@${e.line}:${e.message}`))})`,
    );
  }
  const failingValidParen = await parseLedgerFiles(
    toleranceLedger("2026-08-30 balance Assets:Cash (9999) ~ 0.05 USD"),
    "main.beancount",
  );
  assert(
    !failingValidParen.valid &&
      failingValidParen.errors.some(
        (e) => e.code === "E2002" && e.line === 6,
      ) &&
      !failingValidParen.errors.some((e) => e.code === "TOLERANCE"),
    "a valid parenthesized tolerance that genuinely fails keeps its E2002 error",
  );
}

async function verifyStockRefusedDirectives(): Promise<void> {
  // w23-routine/240: stock refuses these three and the engine (0.24.0) loads them, so
  // the snapshot reports each at its line. The raw-engine assertions say when
  // the engine catches up: delete that rule from `stock-syntax-errors.ts`.
  const stockLedger = (body: string): Record<string, string> => ({
    "main.beancount": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Equity:O USD",
      body,
      "",
    ].join("\n"),
  });
  const cashTxn = (...meta: string[]) =>
    ['2026-01-02 * "x"', ...meta, "  Assets:Cash 1 USD", "  Equity:O -1 USD"];
  const stockRefused: Array<[string, string, string, number]> = [
    [
      "an unquoted booking method",
      "2026-01-02 open Assets:Stock ABC STRICT",
      "SYNTAX",
      3,
    ],
    [
      "a second commodity directive",
      "2026-01-02 commodity ZZZ\n2026-02-01 commodity ZZZ",
      "DUPLICATE_COMMODITY",
      4,
    ],
    [
      "a metadata key repeated on a transaction",
      cashTxn('  k1: "ab"', '  k1: "cd"').join("\n"),
      "DUPLICATE_METADATA",
      3,
    ],
    [
      "a metadata key repeated on a posting",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash 1 USD",
        '    k1: "ab"',
        '    k1: "cd"',
        "  Equity:O -1 USD",
      ].join("\n"),
      "DUPLICATE_METADATA",
      3,
    ],
  ];
  for (const [label, body, code, line] of stockRefused) {
    const files = stockLedger(body);
    const raw = await rawValidate(files, "main.beancount");
    // Since 0.25 the raw engine refuses most of these in its own words, or
    // is handed them as stock books them (`withStockKeptLines`, w6/m14).
    assert(
      raw.errors.every((e) => e.code !== code),
      `the raw engine reports ${label} as stock does now, so the stock-syntax rule is not load-bearing (w6/m14)`,
    );
    const reported = await parseLedgerFiles(files, "main.beancount");
    assert(
      reported.errors.some(
        (e) => e.code === code && e.line === line && e.severity === "error",
      ),
      `${label} is reported at its line, as stock refuses it`,
    );
  }
  const stockAccepted = await parseLedgerFiles(
    stockLedger(
      [
        '2026-01-02 open Assets:Stock ABC "STRICT"',
        "2026-01-02 open Assets:Other STRICT",
        "2026-01-02 commodity ZZZ",
        "2026-01-02 commodity YYY",
        ...cashTxn('  k1: "a"', '  k1: "a"', "  k2: TRUE", "  k2: TRUE"),
        '2026-01-03 open Assets:Meta USD\n  k1: "ab"\n  k1: "cd"',
      ].join("\n"),
    ),
    "main.beancount",
  );
  assert(
    !stockAccepted.errors.some((e) =>
      ["SYNTAX", "DUPLICATE_COMMODITY", "DUPLICATE_METADATA"].includes(
        e.code ?? "",
      ),
    ),
    "what stock accepts stays clean: a quoted or lone STRICT, distinct commodities, a repeated TRUE or one-character value, a repeated key on an open",
  );
  // w31-routine/107: stock's lexer reads `2026/09/01` and `2026-9-1` as dates, and so
  // does the engine, which loads all four constructs clean in either spelling.
  // Each is reported at its line, and a slash-dated use before the open keeps
  // the engine's dated wording, as its dash twin does (w23-routine/067).
  for (const [first, later] of [
    ["2026/09/01", "2026/09/03"],
    ["2026-9-1", "2026-9-3"],
  ]) {
    const refused = [
      `${first} open Assets:QaStock ABC STRICT`,
      `${first} balance Assets:Cash 0 USD ~ 0.05 USD`,
      `${first} commodity QAZZ`,
      `${later} commodity QAZZ`,
      `${first} * "x"`,
      ...cashTxn('  kk: "ab"', '  kk: "ab"').slice(1),
    ];
    const raw = await rawValidate(
      stockLedger(refused.join("\n")),
      "main.beancount",
    );
    // Since 0.25 the raw engine refuses some of them in its own words
    // (w6/m14); none in stock's.
    assert(
      raw.errors.every(
        (e) =>
          ![
            "SYNTAX",
            "TOLERANCE",
            "DUPLICATE_COMMODITY",
            "DUPLICATE_METADATA",
          ].includes(e.code ?? ""),
      ),
      `the raw engine reports the four ${first} constructs as stock does now, so the rules are not load-bearing (got ${JSON.stringify(raw.errors.map((e) => e.message))}) (w6/m14)`,
    );
    const files = stockLedger(
      [
        ...refused,
        `${first} balance Assets:QaLate 0 USD`,
        "2026-09-05 open Assets:QaLate USD",
      ].join("\n"),
    );
    const reported = await parseLedgerFiles(files, "main.beancount");
    const found = reported.errors
      .filter((e) => e.severity === "error")
      .map((e) => `${e.code}@${e.line}`);
    for (const expected of [
      "SYNTAX@3",
      "TOLERANCE@4",
      "DUPLICATE_COMMODITY@6",
      "DUPLICATE_METADATA@7",
    ]) {
      assert(
        found.includes(expected),
        `a ${first} directive is refused as stock refuses it: ${expected} (got ${JSON.stringify(found)})`,
      );
    }
    assert(
      !reported.valid,
      `a ${first} ledger stock refuses reads invalid`,
    );
    assert(
      reported.errors.some(
        (e) =>
          e.line === 12 &&
          e.message ===
            "Account Assets:QaLate used on 2026-09-01 but not opened until 2026-09-05",
      ),
      `a ${first} balance before the open names the open date (got ${JSON.stringify(reported.errors.map((e) => `${e.line} ${e.message}`))})`,
    );
  }
}

async function verifyStockRefusedPostings(): Promise<void> {
  // w31-routine/120: stock's parser refuses a negative price, a merge cost and a
  // repeated cost component, on the posting's line; the engine (0.24.0) loads
  // each clean, and weighs `10 EUR @ -1.10 USD` as -11.00 USD. The raw-engine
  // assertion says when it catches up: delete `posting-syntax-errors.ts`.
  const postingLedger = (postings: string[]): Record<string, string> => ({
    "main.beancount": [
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Assets:Broker",
      '2026-09-01 * "buy"',
      "  Assets:Broker  10 HOOL {5 USD, 2026-01-01}",
      "  Assets:Cash  -50.00 USD",
      '2026-09-01 * "buy2"',
      "  Assets:Broker  10 HOOL {7 USD, 2026-01-02}",
      "  Assets:Cash  -70.00 USD",
      '2026-09-02 * "qa"',
      ...postings.map((posting) => `  ${posting}`),
      "",
    ].join("\n"),
  });
  const postingRefused: Array<[string, string[], string, string]> = [
    [
      "a negative price",
      ["Assets:Cash  10 EUR @ -1.10 USD", "Assets:Cash  11.00 USD"],
      "NEGATIVE_PRICE",
      "Negative prices are not allowed: -1.10 USD (see http://furius.ca/beancount/doc/bug-negative-prices for workaround)",
    ],
    [
      "a negative total price",
      ["Assets:Cash  10 EUR @@ -11.00 USD", "Assets:Cash  11.00 USD"],
      "NEGATIVE_PRICE",
      "Negative prices are not allowed: -11.00 USD (see http://furius.ca/beancount/doc/bug-negative-prices for workaround)",
    ],
    [
      "a merge cost reducing two lots",
      ["Assets:Broker  -5 HOOL {*}", "Assets:Cash  30.00 USD"],
      "COST_MERGE",
      "Cost merging is not supported yet",
    ],
    [
      "a second lot date",
      [
        "Assets:Broker  10 HOOL {5 USD, 2026-01-01, 2026-01-05}",
        "Assets:Cash",
      ],
      "DUPLICATE_COST_COMPONENT",
      "Duplicate date: '2026-01-05'.",
    ],
    [
      "a second lot label",
      ['Assets:Broker  10 HOOL {5 USD, "a", "b"}', "Assets:Cash"],
      "DUPLICATE_COST_COMPONENT",
      "Duplicate label: 'b'.",
    ],
    [
      "a second cost amount",
      ["Assets:Broker  10 HOOL {5 USD, 6 USD}", "Assets:Cash"],
      "DUPLICATE_COST_COMPONENT",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('6'), number_total=None, currency='USD')'.",
    ],
  ];
  for (const [label, postings, code, message] of postingRefused) {
    const files = postingLedger(postings);
    const raw = await rawValidate(files, "main.beancount");
    // Since 0.25 the raw engine refuses most of these in its own words, or
    // is handed them as stock books them (`withStockKeptLines`, w6/m14).
    assert(
      raw.errors.every((e) => e.message !== message),
      `the raw engine says stock's words for ${label} now, so the posting rule is not load-bearing (got ${JSON.stringify(raw.errors.map((e) => e.message))}) (w6/m14)`,
    );
    const reported = await parseLedgerFiles(files, "main.beancount");
    assert(
      !reported.valid &&
        reported.errors.some(
          (e) =>
            e.code === code &&
            e.line === 10 &&
            e.message === message &&
            e.severity === "error",
        ),
      `${label} is reported on its posting's line, as stock refuses it (got ${JSON.stringify(reported.errors.map((e) => `${e.line} ${e.message}`))})`,
    );
  }
  const postingAccepted = await parseLedgerFiles(
    postingLedger([
      "Assets:Cash  10 EUR @ 1.10 USD",
      "Assets:Cash  -11.00 USD",
      "Assets:Cash  10 EUR @ 0 USD",
      "Assets:Cash  10 EUR @ -0 USD",
      'Assets:Broker  10 HOOL {5 USD, 2026-01-01, "lot1"}',
      "Assets:Broker  10 HOOL {5 # 1 USD}",
      "Assets:Cash  -101.00 USD",
    ]),
    "main.beancount",
  );
  assert(
    postingAccepted.valid,
    `what stock accepts stays clean: a positive, zero or -0 price, a full cost spec, a compound cost (got ${JSON.stringify(postingAccepted.errors.map((e) => `${e.line} ${e.message}`))})`,
  );
}

async function verifyStockRefusedCosts(): Promise<void> {
  // w31-routine/148: stock refuses a cost and a price in two currencies, a per-unit
  // cost inside a total cost, a total price on a posting with no units, a
  // tags or links line after the first posting, and a `|` between a header's
  // strings. The engine (0.24.0) loaded each clean, and booked
  // `10 QAXT {{100 # 5 USD}}` at 1005 USD where stock keeps the 5 USD total.
  // Since 0.25 it refuses each but the `|` in its own words and drops the
  // transaction stock books, so it is handed each as stock books it
  // (`withStockKeptLines`, w6/m14). The raw-engine assertion says when it
  // says stock's words: delete that rule.
  const parserLedger = (...lines: string[]): Record<string, string> => ({
    "main.beancount": [
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Expenses:Food:Coffee",
      "",
      ...lines,
      "",
    ].join("\n"),
  });
  const parserRefused: Array<[string, string[], number, string, string]> = [
    [
      "a cost and a price in two currencies",
      [
        '2026-09-02 * "qa"',
        "  Assets:Broker  10 QAXR {100.00 USD} @ 90.00 EUR",
        "  Assets:Cash  -1000.00 USD",
      ],
      6,
      "COST_PRICE_CURRENCY",
      "Cost and price currencies must match: USD != EUR",
    ],
    [
      "a per-unit cost inside a total cost",
      [
        '2026-09-02 * "qa"',
        "  Assets:Broker  10 QAXT {{100 # 5 USD}}",
        "  Assets:Cash",
      ],
      6,
      "TOTAL_COST_PER_UNIT",
      "Per-unit cost may not be specified using total cost syntax: 'CompoundAmount(number_per=Decimal('100'), number_total=Decimal('5'), currency='USD')'; ignoring per-unit cost",
    ],
    [
      "a total price with no units",
      [
        '2026-09-02 * "qa"',
        "  Assets:Cash  -10.00 USD",
        "  Expenses:Food:Coffee  @@ 10.00 USD",
      ],
      7,
      "TOTAL_PRICE_WITHOUT_UNITS",
      "Total price on a posting without units: 10.00 USD.",
    ],
    [
      "a tag line after the first posting",
      [
        '2026-09-02 * "qa"',
        "  Assets:Cash  -1.00 USD",
        "  #qa-late",
        "  Expenses:Food:Coffee  1.00 USD",
      ],
      5,
      "TAGS_AFTER_POSTING",
      "Tags or links not allowed after first Posting: TagsLinks(tags={'qa-late'}, links=set())",
    ],
    [
      "a link line after the first posting",
      [
        '2026-09-02 * "qa"',
        "  Assets:Cash  -1.00 USD",
        "  ^qa-link",
        "  Expenses:Food:Coffee  1.00 USD",
      ],
      5,
      "TAGS_AFTER_POSTING",
      "Tags or links not allowed after first Posting: TagsLinks(tags=set(), links={'qa-link'})",
    ],
    [
      "a pipe between the header's strings",
      [
        '2026-09-02 * "payee" | "narration"',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Food:Coffee  1.00 USD",
      ],
      5,
      "P0024",
      "Pipe symbol is deprecated.",
    ],
  ];
  for (const [label, lines, line, code, message] of parserRefused) {
    const files = parserLedger(...lines);
    const raw = await rawValidate(files, "main.beancount");
    assert(
      raw.errors.every((e) => e.message !== message),
      `the raw engine says stock's words for ${label} now, so the rule is not load-bearing (got ${JSON.stringify(raw.errors.map((e) => e.message))}) (w6/m14)`,
    );
    const reported = await parseLedgerFiles(files, "main.beancount");
    assert(
      !reported.valid &&
        reported.errors.some(
          (e) =>
            e.code === code &&
            e.line === line &&
            e.message === message &&
            e.severity === "error",
        ),
      `${label} is reported on line ${line}, as stock refuses it (got ${JSON.stringify(reported.errors.map((e) => `${e.line} ${e.message}`))})`,
    );
  }
  const totalCostWeight = await queryLedgerFiles(
    parserLedger(
      '2026-09-02 * "qa"',
      "  Assets:Broker  10 QAXT {{100 # 5 USD}}",
      "  Assets:Cash",
    ),
    "main.beancount",
    "SELECT position WHERE account = 'Assets:Cash'",
  );
  assert(
    JSON.stringify(totalCostWeight.rows).includes('"number":"-5"'),
    `{{100 # 5 USD}} books at its 5 USD total, as stock books it (got ${JSON.stringify(totalCostWeight.rows)}) (w31-routine/148, w6/m14)`,
  );
  const parserAccepted = await parseLedgerFiles(
    parserLedger(
      '2026-09-02 * "controls"',
      "  Assets:Broker  10 QAXR {100 USD} @ 110 USD",
      "  Assets:Broker  10 QAXT {{1005 USD}}",
      "  Assets:Broker  10 QAXT {100 # 5 USD}",
      "  Assets:Cash  -3010.00 USD",
      "",
      '2026-09-02 * "empty cost"',
      "  Assets:Broker  10 QAXR {} @ 90 EUR",
      "  Assets:Cash  -900.00 EUR",
      "",
      '2026-09-02 * "early tag"',
      "  #early",
      "  Assets:Cash  -10.00 USD",
      "  Expenses:Food:Coffee  10.00 USD @@ 10.00 USD",
    ),
    "main.beancount",
  );
  assert(
    parserAccepted.valid,
    `what stock accepts stays clean: a cost and price in one currency, an empty cost, a total cost, a compound cost, a total price on units, a tag before the first posting (got ${JSON.stringify(parserAccepted.errors.map((e) => `${e.line} ${e.message}`))})`,
  );
  // On a load that fails to parse, the engine raises its own pipe error for
  // some pipes and past `allow_pipe_separator`; the scan's replace it.
  const pipeAfterParseError = await parseLedgerFiles(
    parserLedger(
      '2026-09-02 * "a" | "b"',
      "  Assets:Cash  -1.00 USD",
      "  Expenses:Food:Coffee  1.00 USD",
      '2026-09-03 * "x" Assets:Cash',
      "  Assets:Cash  -1.00 USD",
      "  Expenses:Food:Coffee  1.00 USD",
      'option "allow_pipe_separator" "TRUE"',
      '2026-09-04 * "c" | "d"',
      "  Assets:Cash  -1.00 USD",
      "  Expenses:Food:Coffee  1.00 USD",
    ),
    "main.beancount",
  );
  deepStrictEqual(
    pipeAfterParseError.errors
      .filter((e) => /^Pipe symbol/u.test(e.message))
      .map((e) => `${e.line} ${e.code} ${e.message}`),
    ["5 P0024 Pipe symbol is deprecated."],
    "a load that fails to parse reports each pipe stock does, once",
  );
  // w31-routine/567: no-space, escaped, indented, and recovered
  // allow_pipe_separator options suppress P0024 on later pipes in the same
  // file, while control escapes, FALSE, and another file's option do not.
  for (const [label, optionLine, expectPipe] of [
    ["no space after option", 'option"allow_pipe_separator" "TRUE"', false],
    ["no space between strings", 'option "allow_pipe_separator""TRUE"', false],
    ["escaped \\TRUE", 'option "allow_pipe_separator" "\\TRUE"', false],
    ["escaped name", 'option "allow_pipe_separat\\or" "TRUE"', false],
    ["indented", '  option "allow_pipe_separator" "TRUE"', false],
    ["recovered after //", '// option "allow_pipe_separator" "TRUE"', false],
    ["FALSE", 'option "allow_pipe_separator" "FALSE"', true],
    ["escaped tab \\true", 'option "allow_pipe_separator" "\\true"', true],
    ["escaped newline o\\n", 'option "allow_pipe_separator" "o\\n"', true],
  ] as const) {
    const res = await parseLedgerFiles(
      parserLedger(
        optionLine,
        '2026-09-04 * "c" | "d"',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Food:Coffee  1.00 USD",
      ),
      "main.beancount",
    );
    deepStrictEqual(
      res.errors
        .filter((e) => /^Pipe symbol/u.test(e.message))
        .map((e) => `${e.line} ${e.code} ${e.message}`),
      expectPipe ? ["6 P0024 Pipe symbol is deprecated."] : [],
      `allow_pipe_separator (${label})`,
    );
  }
  const pipeInIncluded = await parseLedgerFiles(
    {
      ...parserLedger(
        'option"allow_pipe_separator" "TRUE"',
        'include "sub.beancount"',
      ),
      "sub.beancount": [
        '2026-09-04 * "c" | "d"',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Food:Coffee  1.00 USD",
        "",
      ].join("\n"),
    },
    "main.beancount",
  );
  deepStrictEqual(
    pipeInIncluded.errors
      .filter((e) => /^Pipe symbol/u.test(e.message))
      .map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
    ["sub.beancount:1 P0024 Pipe symbol is deprecated."],
    "allow_pipe_separator stays file-scoped across includes (w31-routine/567)",
  );
  // w31-routine/239: the engine's recovery error for a bad dated line starts on the
  // first line after the previous directive, here the ledger's blank line 4
  // and the lines after it, and its token error on the bad line. One row at
  // the bad line, as stock.
  for (const between of [[], ["; a comment"], ["* Heading", "", "; note"]]) {
    const badAfter = await parseLedgerFiles(
      parserLedger(...between, "2026-09-02 balance Assets:cash  0 USD"),
      "main.beancount",
    );
    const bad = 5 + between.length;
    deepStrictEqual(
      badAfter.errors
        .filter((e) => e.severity === "error")
        .map((e) => `${e.line} ${e.code}`),
      [`${bad} P0012`],
      `a bad balance after ${JSON.stringify(between)} is one error at line ${bad}`,
    );
  }
  // w31-routine/241: the engine's tag and metadata stack errors start there too. Each
  // names its own `poptag`, `pushtag`, `popmeta` or `pushmeta` line.
  for (const [directive, code] of [
    ["poptag #nope", "P0020"],
    ["pushtag #a", "P0021"],
    ["popmeta foo:", "P0022"],
    ['pushmeta foo: "v"', "P0023"],
  ]) {
    for (const between of [[], ["; a comment"]]) {
      const stackAfter = await parseLedgerFiles(
        parserLedger(...between, directive!),
        "main.beancount",
      );
      const at = 5 + between.length;
      deepStrictEqual(
        stackAfter.errors
          .filter((e) => e.severity === "error")
          .map((e) => `${e.line} ${e.code}`),
        [`${at} ${code}`],
        `\`${directive}\` after a blank line and ${JSON.stringify(between)} is reported at its line ${at}`,
      );
    }
  }
  // w31-routine/240: stock's grammar takes an indented line only inside a dated
  // directive's block, so an indented `;` comment or `*` org-mode line after a
  // blank line or a column-0 comment is `syntax error, unexpected INDENT`. The
  // engine (0.24.0) skips it. The raw-engine assertion says when it catches
  // up: delete that rule from `stock-syntax-errors.ts`.
  const strayIndent = parserLedger(
    "2026-09-01 price USD 1 EUR",
    "",
    "  ; stray after a blank line",
    "2026-09-02 price USD 1 EUR",
    "  ; its own",
    "; a column-0 comment",
    "  **",
  );
  const rawStray = await rawValidate(strayIndent, "main.beancount");
  // Since 0.25 the raw engine refuses the org-mode line in its own words and
  // still skips the comment (w6/m14).
  assert(
    rawStray.errors.every((e) => !e.message.includes("unexpected INDENT")),
    `the raw engine says stock's words for an indented line no directive holds now, so its rule is not load-bearing (got ${JSON.stringify(rawStray.errors.map((e) => `${e.line} ${e.message}`))}) (w6/m14)`,
  );
  deepStrictEqual(
    (await parseLedgerFiles(strayIndent, "main.beancount")).errors
      .filter((e) => e.severity === "error")
      .map((e) => `${e.line} ${e.code} ${e.message.split(":")[0]}`),
    [
      "7 P0012 syntax error, unexpected INDENT",
      "11 P0012 syntax error, unexpected INDENT",
    ],
    "an indented comment or org-mode line no directive holds is reported at its line, as stock does; one under its own directive stays clean",
  );
}

async function verifyStockRefusedSpellings(): Promise<void> {
  // w31-routine/121: stock refuses an account with a colon after it, a string where a
  // dated line's flag goes, and a number with no leading digit. The engine
  // (0.24.0) books `Assets:Cash:` to `Assets:Cash`, reads the flagless header
  // as a `*` transaction, and reads `.50`, once `withLeadingZeros` gives it
  // its zero, as 0.50, all clean. The raw-engine assertion says when it
  // catches up: delete that rule from `stock-syntax-errors.ts`.
  const spellingLedger = (...lines: string[]): Record<string, string> => ({
    "main.beancount": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food:Coffee USD",
      "",
      ...lines,
      "",
    ].join("\n"),
  });
  const spellingRefused: Array<[string, string[], number, string]> = [
    [
      "a posting's account with a colon after it",
      [
        '2026-09-01 * "x"',
        "  Assets:Cash:  -1.00 USD",
        "  Expenses:Food:Coffee  1.00 USD",
      ],
      5,
      'syntax error, unexpected COLON, expecting end of file or EOL or ATAT or AT: the account "Assets:Cash:" ends with a colon',
    ],
    [
      "an open's account with a colon after it",
      ["2026-09-01 open Assets:Cash2: USD"],
      4,
      'syntax error, unexpected COLON, expecting end of file or EOL: the account "Assets:Cash2:" ends with a colon',
    ],
    [
      "a dated header with no flag",
      [
        '2026-09-02 "noflag"',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Food:Coffee  1.00 USD",
      ],
      4,
      "syntax error, unexpected STRING: a transaction has a flag (* or !) or txn after its date",
    ],
    [
      "an amount with no leading digit",
      [
        '2026-09-01 * "x"',
        "  Assets:Cash  -.50 USD",
        "  Expenses:Food:Coffee  0.50 USD",
      ],
      5,
      "Invalid token: '.50'",
    ],
  ];
  for (const [label, lines, line, message] of spellingRefused) {
    const files = spellingLedger(...lines);
    const raw = await rawValidate(files, "main.beancount");
    // Since 0.25 the raw engine refuses these in its own words (w6/m14).
    assert(
      raw.errors.every((e) => e.message !== message),
      `the raw engine says stock's words for ${label} now, so its rule is not load-bearing (got ${JSON.stringify(raw.errors.map((e) => e.message))}) (w6/m14)`,
    );
    const reported = await parseLedgerFiles(files, "main.beancount");
    assert(
      !reported.valid &&
        reported.errors.some(
          (e) =>
            e.code === "P0012" &&
            e.line === line &&
            e.message === message &&
            e.severity === "error",
        ),
      `${label} is reported at line ${line}, as stock refuses it (got ${JSON.stringify(reported.errors.map((e) => `${e.line} ${e.message}`))})`,
    );
  }
  const spellingAccepted = await parseLedgerFiles(
    spellingLedger(
      "2026-01-01 open Assets:Cash- USD",
      "2026-01-01 open Assets:9Cash USD",
      '2026-09-01 txn "x"',
      '  key: "a:b"',
      "  Assets:Cash  0.50 USD ; Assets:Cash:",
      "  Assets:Cash-  1,000.00 USD",
      "  Assets:9Cash  1. USD",
      "  Expenses:Food:Coffee",
      '2026-09-02 P "pay: me"',
      "  Assets:Cash  1 USD",
      "  Expenses:Food:Coffee",
      ":Assets:Cash: an org-mode line Beancount skips",
    ),
    "main.beancount",
  );
  assert(
    spellingAccepted.valid,
    `what stock accepts stays clean: Assets:Cash- and Assets:9Cash, 0.50, 1. and 1,000.00, txn and a P flag, a key line, a colon in a string, a comment or an org-mode line (got ${JSON.stringify(spellingAccepted.errors.map((e) => `${e.line} ${e.message}`))})`,
  );
}

async function verifyStockRefusedCurrencies(): Promise<void> {
  // w31-routine/154: stock's currency ends in a capital or a digit, so it refuses
  // `QAB.`, `QAB_` and `QAB'` as an invalid token after `QAB`, and `QAB-` as
  // a `-` its grammar cannot take. The engine (0.24.0) books a currency named
  // `QAB.` and loads each clean. The raw-engine assertion says when it
  // catches up: delete those rules from `stock-syntax-errors.ts`.
  const currencyLedger = (...lines: string[]): Record<string, string> => ({
    "main.beancount": [
      "2026-01-01 open Assets:QaCur",
      "2026-01-01 open Assets:Broker",
      "",
      ...lines,
      "",
    ].join("\n"),
  });
  const twoPostings = (currency: string) => [
    '2026-08-30 * "qa"',
    `  Assets:QaCur  1 ${currency}`,
    `  Assets:QaCur  -1 ${currency}`,
  ];
  const minusMessage = (expecting: string) =>
    `syntax error, unexpected MINUS, expecting ${expecting}: "QAB-" is not a currency; a currency ends in a capital letter or a digit`;
  const currencyRefused: Array<[string, string[], number, string]> = [
    ["a posting's QAB.", twoPostings("QAB."), 5, "Invalid token: '.'"],
    ["a posting's QAB'", twoPostings("QAB'"), 5, "Invalid token: '''"],
    ["a posting's QAB_", twoPostings("QAB_"), 5, "Invalid token: '_'"],
    ["a posting's /QAB.", twoPostings("/QAB."), 5, "Invalid token: '.'"],
    [
      "a posting's QAB-",
      twoPostings("QAB-"),
      5,
      minusMessage("end of file or EOL or ATAT or AT"),
    ],
    [
      "an open's QAB.",
      ["2026-08-30 open Assets:QaX QAB."],
      4,
      "Invalid token: '.'",
    ],
    ["a commodity QAB.", ["2026-08-30 commodity QAB."], 4, "Invalid token: '.'"],
    [
      "a price of QAB.",
      ["2026-08-30 price QAB. 1.00 USD"],
      4,
      "Invalid token: '.'",
    ],
    [
      "a balance in QAB.",
      ["2026-08-30 balance Assets:QaCur 0 QAB."],
      4,
      "Invalid token: '.'",
    ],
    [
      "a custom amount in QAB.",
      ['2026-08-30 custom "qa" 1 QAB.'],
      4,
      "Invalid token: '.'",
    ],
    [
      "an open's QAB-",
      ["2026-08-30 open Assets:QaX QAB-"],
      4,
      minusMessage("end of file or EOL"),
    ],
    [
      "a commodity QAB-",
      ["2026-08-30 commodity QAB-"],
      4,
      minusMessage("end of file or EOL"),
    ],
    [
      "a balance in QAB-",
      ["2026-08-30 balance Assets:QaCur 0 QAB-"],
      4,
      minusMessage("end of file or EOL"),
    ],
  ];
  for (const [label, lines, line, message] of currencyRefused) {
    const files = currencyLedger(...lines);
    const raw = await rawValidate(files, "main.beancount");
    // Since 0.25 the raw engine refuses these in its own words (w6/m14).
    assert(
      raw.errors.every((e) => e.message !== message),
      `the raw engine says stock's words for ${label} now, so its rule is not load-bearing (got ${JSON.stringify(raw.errors.map((e) => e.message))}) (w6/m14)`,
    );
    const reported = await parseLedgerFiles(files, "main.beancount");
    assert(
      !reported.valid &&
        reported.errors.some(
          (e) =>
            e.code === "P0012" &&
            e.line === line &&
            e.message === message &&
            e.severity === "error",
        ),
      `${label} is reported at line ${line}, as stock refuses it (got ${JSON.stringify(reported.errors.map((e) => `${e.line} ${e.message}`))})`,
    );
  }
  // Stock drops the transaction at the `.`, and so does the service: the
  // engine is handed it blank (w31-routine/274). The raw engine books `QAB.`.
  const trailingDot = currencyLedger(...twoPostings("QAB."));
  const rawTrailingDot = (await loadRustledger()).Ledger.fromFiles(
    parseableFiles(trailingDot, "main.beancount"),
    "main.beancount",
  );
  const rawDotRows = rawTrailingDot.query(
    "SELECT units(position) WHERE account = 'Assets:QaCur'",
  ).rows;
  rawTrailingDot.free();
  // Since 0.25 the raw engine refuses `QAB.` itself (w6/m14).
  assert(
    !JSON.stringify(rawDotRows).includes("QAB."),
    `the raw engine no longer books a currency named QAB., so the blanking is not load-bearing (got ${JSON.stringify(rawDotRows)}) (w6/m14)`,
  );
  const bookedTrailingDot = await queryLedgerFiles(
    trailingDot,
    "main.beancount",
    "SELECT units(position) WHERE account = 'Assets:QaCur'",
  );
  assert(
    bookedTrailingDot.rows.length === 0,
    `the transaction holding QAB. is dropped, as stock drops it (got ${JSON.stringify(bookedTrailingDot.rows)})`,
  );
  const currencyAccepted = await parseLedgerFiles(
    currencyLedger(
      '2026-08-30 * "controls"',
      "  Assets:QaCur  1 QA.B",
      "  Assets:QaCur  1 QA..B",
      "  Assets:QaCur  1 /QAB",
      "  Assets:QaCur  1 ABCDEFGHIJKLMNOPQRSTUVWX",
      "  Assets:QaCur  1 ABCDEFGHIJKLMNOPQRSTUVWXY",
      "  Assets:QaCur  1 X",
      "  Assets:QaCur  -1 QA.B",
      "  Assets:QaCur  -1 QA..B",
      "  Assets:QaCur  -1 /QAB",
      "  Assets:QaCur  -1 ABCDEFGHIJKLMNOPQRSTUVWX",
      "  Assets:QaCur  -1 ABCDEFGHIJKLMNOPQRSTUVWXY",
      "  Assets:QaCur  -1 X",
      "2026-08-30 price QAB- 1.00 USD",
    ),
    "main.beancount",
  );
  assert(
    currencyAccepted.valid,
    `what stock accepts stays clean: QA.B, QA..B, /QAB, a 24- or 25-character currency, X, and price QAB- 1.00 USD, which stock reads as price QAB -1.00 USD (got ${JSON.stringify(currencyAccepted.errors.map((e) => `${e.line} ${e.message}`))})`,
  );
  // w31-routine/157: stock refuses a keyword where a currency goes (`1 TRUE-`), a
  // lone capital before anything but whitespace (`{1 X}`, `X` ending a file or
  // before a CRLF's `\r`), and a token after a line's last field (`close
  // Assets:Broker USD`, `1 QAB -`). The engine (0.24.0) books `TRUE-` as a
  // currency, reads `X}` as `X` and a `}`, and skips the stray token, all
  // clean. The raw-engine assertion says when it catches up: delete those
  // rules from `stock-syntax-errors.ts`.
  const strayMessage = (unexpected: string, expecting: string, ends: string) =>
    `syntax error, unexpected ${unexpected}, expecting ${expecting}: ${ends}`;
  const strayRefused: Array<[string, Record<string, string>, number, string]> =
    [
      [
        "a metadata value's keyword where its currency goes",
        currencyLedger(
          '2026-08-30 * "qa"',
          "  ref: 1 TRUE-",
          "  Assets:QaCur  1 QAB",
          "  Assets:QaCur  -1 QAB",
        ),
        5,
        'syntax error, unexpected BOOL, expecting end of file or EOL: "TRUE-" is not a currency; TRUE, FALSE and NULL are keywords',
      ],
      [
        "a posting's keyword where its currency goes",
        currencyLedger(...twoPostings("TRUE-")),
        5,
        'syntax error, unexpected BOOL, expecting end of file or EOL or ATAT or AT: "TRUE-" is not a currency; TRUE, FALSE and NULL are keywords',
      ],
      [
        "a lone capital before a cost's close",
        currencyLedger(
          '2026-08-30 * "qa"',
          "  Assets:QaCur  1 HOO {1 X}",
          "  Assets:QaCur  -1 X",
        ),
        5,
        "Invalid token: 'X}'",
      ],
      [
        "a lone capital that ends the file",
        {
          "main.beancount":
            "2026-01-01 open Assets:QaCur\n\n2026-08-30 balance Assets:QaCur 0 X",
        },
        3,
        "Invalid token: 'X'",
      ],
      [
        "a lone capital before a CRLF line's \\r",
        {
          "main.beancount":
            "2026-01-01 open Assets:QaCur\r\n2026-08-30 commodity X\r\n",
        },
        2,
        "Invalid token: 'X'",
      ],
      [
        "a currency after a close",
        currencyLedger("2026-08-31 close Assets:Broker USD"),
        4,
        strayMessage(
          "CURRENCY",
          "end of file or EOL",
          "nothing may follow a close directive's account",
        ),
      ],
      [
        "a currency after an event",
        currencyLedger('2026-08-30 event "location" "home" USD'),
        4,
        strayMessage(
          "CURRENCY",
          "end of file or EOL",
          "nothing may follow an event directive's type and description",
        ),
      ],
      [
        "a minus apart from a posting's units",
        currencyLedger(
          '2026-08-30 * "qa"',
          "  Assets:QaCur  1 QAB - ",
          "  Assets:QaCur  -1 QAB",
        ),
        5,
        strayMessage(
          "MINUS",
          "end of file or EOL or ATAT or AT",
          "nothing may follow a posting's amount, cost and price",
        ),
      ],
      // w31-routine/305: the engine refuses a tag after a `close` itself, but reads
      // one after a metadata value clean and keeps the transaction.
      [
        "a tag after a metadata value",
        currencyLedger(
          '2026-08-30 * "qa"',
          '  invoice: "INV-1" #reimbursable',
          "  Assets:QaCur  1 QAB",
          "  Assets:QaCur  -1 QAB",
        ),
        5,
        strayMessage(
          "TAG",
          "end of file or EOL",
          "nothing may follow a metadata value",
        ),
      ],
    ];
  for (const [label, files, line, message] of strayRefused) {
    const raw = await rawValidate(files, "main.beancount");
    // Since 0.25 the raw engine refuses these in its own words (w6/m14).
    assert(
      raw.errors.every((e) => e.message !== message),
      `the raw engine says stock's words for ${label} now, so its rule is not load-bearing (got ${JSON.stringify(raw.errors.map((e) => e.message))}) (w6/m14)`,
    );
    const reported = await parseLedgerFiles(files, "main.beancount");
    assert(
      !reported.valid &&
        reported.errors.some(
          (e) =>
            e.code === "P0012" &&
            e.line === line &&
            e.message === message &&
            e.severity === "error",
        ),
      `${label} is reported at line ${line}, as stock refuses it (got ${JSON.stringify(reported.errors.map((e) => `${e.line} ${e.message}`))})`,
    );
  }
  // w31-routine/305: stock drops a failing balance with a tag after its metadata
  // value, at the tag's syntax error. The engine keeps the balance, so its
  // failure stands raw; the service reports the tag alone, as stock does.
  const taggedBalance = currencyLedger(
    '2026-08-30 * "qa"',
    "  Assets:QaCur  -5.00 USD",
    "  Assets:Broker  5.00 USD",
    "2026-08-31 balance Assets:QaCur 999.00 USD",
    '  statement: "2026-08" #reconciled',
  );
  const taggedBalanceRaw = await rawValidate(taggedBalance, "main.beancount");
  // Since 0.25 the raw engine refuses the tag in its own words and drops the
  // balance, as stock does (w6/m14).
  assert(
    !taggedBalanceRaw.errors.some((e) =>
      e.message.startsWith("Balance failed"),
    ) &&
      taggedBalanceRaw.errors.every((e) => !e.message.startsWith("syntax error")),
    `the raw engine drops a balance with a tag after its metadata value in its own words now (got ${JSON.stringify(taggedBalanceRaw.errors.map((e) => `${e.line} ${e.message}`))}) (w6/m14)`,
  );
  const taggedBalanceReported = await parseLedgerFiles(
    taggedBalance,
    "main.beancount",
  );
  deepStrictEqual(
    taggedBalanceReported.errors.map((e) => `${e.line} ${e.code} ${e.message}`),
    [
      `8 P0012 ${strayMessage("TAG", "end of file or EOL", "nothing may follow a metadata value")}`,
    ],
    "a failing balance with a tag after its metadata value is the tag's syntax error alone, as stock drops the balance (w31-routine/305)",
  );
  const strayAccepted = await parseLedgerFiles(
    currencyLedger(
      '2026-08-30 * "controls" #t',
      "  ref: TRUE",
      "  amt: 1,000.00 USD",
      "  inv: #t",
      '  memo: "x" ;#t',
      "  Assets:QaCur  1 X ; X}",
      "  Assets:QaCur  1 TRUE-1",
      "  Assets:QaCur  -1 X",
      "  Assets:QaCur  -1 TRUE-1",
      '2026-08-30 custom "qa" "s" 1 USD 2026-01-01 TRUE Assets:QaCur 2',
      '2026-08-30 note Assets:QaCur "x" #t ^l',
      "2026-08-30 open Assets:QaX TRUEX, X",
      "2026-08-30 balance Assets:QaCur 0 ~ 0.01 QAB",
      "2026-08-30 price QAB (1+2) USD",
      "2026-08-31 close Assets:Broker ; USD",
    ),
    "main.beancount",
  );
  assert(
    strayAccepted.valid,
    `what stock accepts stays clean: a bool value, a grouped number, a tag value, a tag in a comment after a value, a lone capital before a comment, TRUE-1, custom values, a note's tags, a capital in an open list, a tolerance, a price expression, a comment after a close (got ${JSON.stringify(strayAccepted.errors.map((e) => `${e.line} ${e.message}`))})`,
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

async function verifyHiddenColumnFolds(): Promise<void> {
  // w31-routine/516: sole `SELECT *` with hidden columns in WHERE/ORDER BY and
  // multi-item `SELECT *, <col>` / `SELECT <col>, *` over fold columns must
  // succeed with native 5/6 columns (without hidden-column lookup failures or
  // spurious idColumnError), while `* AS alias` and explicit `id` stay refused.
  const foldWildcardShell = new LedgerShellService(
    singleFileRepoFactory(
      [
        'option "operating_currency" "USD"',
        "2025-01-01 open Assets:Cash USD",
        "2025-01-01 open Expenses:Food USD",
        '2025-02-10 * "OLD" "Earlier subscription"',
        "  Expenses:Food 10.00 USD",
        "  Assets:Cash -10.00 USD",
        '2026-02-10 * "NETFLIX" "Streaming subscription"',
        "  Expenses:Food 15.49 USD",
        "  Assets:Cash -15.49 USD",
        '2026-03-01 * "No payee narration"',
        "  Expenses:Food 5.00 USD",
        "  Assets:Cash -5.00 USD",
        "",
      ].join("\n"),
    ) as never,
    {} as never,
  );
  const foldWildcardParams = {
    ledgerId: "synthetic/bql-from-fold-wildcards",
    userId: undefined,
  };
  // Stock's `SELECT *` over postings: 0.24 added `account`, 0.25 matches (w6/m14).
  const starCols = ["date", "flag", "payee", "narration", "position"];
  const whereYear = await foldWildcardShell.queryShell({
    ...foldWildcardParams,
    query: "SELECT * FROM payee WHERE year = 2026 LIMIT 1",
  });
  deepStrictEqual(
    whereYear.table?.types.map((t) => t.name),
    starCols,
    "SELECT * FROM payee WHERE year = 2026 LIMIT 1 returns the 5 star columns",
  );
  deepStrictEqual(
    whereYear.table?.rows,
    [
      ["2026-02-10", "*", "NETFLIX", "Streaming subscription", "15.49 USD"],
    ],
    "SELECT * FROM payee WHERE year = 2026 LIMIT 1 filters by hidden year",
  );
  const whereYearLower = await foldWildcardShell.queryShell({
    ...foldWildcardParams,
    query: "select * from payee where year = 2026 limit 1",
  });
  deepStrictEqual(
    whereYearLower.table,
    whereYear.table,
    "lowercase select * from payee where year = 2026 limit 1 matches uppercase",
  );
  const orderYearDesc = await foldWildcardShell.queryShell({
    ...foldWildcardParams,
    query: "SELECT * FROM payee ORDER BY year DESC LIMIT 1",
  });
  deepStrictEqual(
    orderYearDesc.table,
    whereYear.table,
    "SELECT * FROM payee ORDER BY year DESC LIMIT 1 sorts by hidden year",
  );
  const orderYearAsc = await foldWildcardShell.queryShell({
    ...foldWildcardParams,
    query: "SELECT * FROM payee ORDER BY year ASC LIMIT 1",
  });
  deepStrictEqual(
    orderYearAsc.table?.types.map((t) => t.name),
    starCols,
    "SELECT * FROM payee ORDER BY year ASC LIMIT 1 returns the 5 star columns",
  );
  assert(
    orderYearAsc.table?.rows[0]?.[0] === "2025-02-10" &&
      orderYearAsc.table?.rows[0]?.[2] === "OLD",
    "SELECT * FROM payee ORDER BY year ASC LIMIT 1 returns the 2025 row first",
  );
  for (const [bareQuery, limitedQuery, expectedCols] of [
    [
      "SELECT *, date FROM payee",
      "SELECT *, date FROM payee LIMIT 1",
      [...starCols, "date"],
    ],
    [
      "SELECT date, * FROM payee",
      "SELECT date, * FROM payee LIMIT 1",
      ["date", ...starCols],
    ],
    [
      "SELECT *, balance FROM payee",
      "SELECT *, balance FROM payee LIMIT 1",
      [...starCols, "balance"],
    ],
    [
      "SELECT *, weight FROM payee",
      "SELECT *, weight FROM payee LIMIT 1",
      [...starCols, "weight"],
    ],
    [
      "SELECT DISTINCT *, date FROM payee",
      "SELECT DISTINCT *, date FROM payee LIMIT 1",
      [...starCols, "date"],
    ],
  ] as const) {
    const bare = await foldWildcardShell.queryShell({
      ...foldWildcardParams,
      query: bareQuery,
    });
    const limited = await foldWildcardShell.queryShell({
      ...foldWildcardParams,
      query: limitedQuery,
    });
    deepStrictEqual(
      limited.table?.types.map((t) => t.name),
      expectedCols,
      `${limitedQuery} returns the star columns plus one`,
    );
    deepStrictEqual(
      limited.table?.rows,
      bare.table?.rows.slice(0, 1),
      `${limitedQuery} matches bare-EOF ${bareQuery} first row`,
    );
    const limitedText = await foldWildcardShell.queryShellText({
      ...foldWildcardParams,
      query: limitedQuery,
    });
    assert(
      limitedText.rowCount === 1,
      `${limitedQuery} returns 1 row via queryShellText`,
    );
  }
  await rejects(
    () =>
      foldWildcardShell.queryShell({
        ...foldWildcardParams,
        query: "SELECT * AS x FROM payee LIMIT 1",
      }),
    (err: unknown) =>
      err instanceof BadUserInputError &&
      err.message.includes("SELECT * AS <alias> is not supported"),
    "SELECT * AS x FROM payee LIMIT 1 remains refused by starAliasError",
  );
  await rejects(
    () =>
      foldWildcardShell.queryShell({
        ...foldWildcardParams,
        query: "SELECT *, id FROM payee LIMIT 1",
      }),
    (err: unknown) =>
      err instanceof BadUserInputError &&
      err.message.includes("The `id` column is not supported"),
    "SELECT *, id FROM payee LIMIT 1 remains refused by idColumnError",
  );
  console.log(
    "✓ SELECT * with hidden WHERE/ORDER BY and multi-item SELECT *, <col> over fold columns match stock/bare-EOF (w31-routine/516)",
  );
  // Per-member fold pin (w23-routine/125): every FOLD_COLUMNS member's pipelined
  // with-clause form returns its native-fold rows, and the native count
  // matches the stock beanquery 0.2.0 oracle on this fixture (4 postings;
  // oracle run 2026-10-28, see the note). The six "empty" members count
  // [[0]] where stock returns no rows (known [0]-vs-[] shape, 022 class);
  // the pin asserts the divergence explicitly so either side moving trips
  // it with direction instead of silently agreeing.
  const FOLD_ORACLE: Record<string, number | "empty"> = {
    account: 4,
    cost_currency: "empty",
    cost_date: "empty",
    cost_label: "empty",
    cost_number: "empty",
    currency: 4,
    date: 4,
    day: 4,
    description: 4,
    entry: 4,
    flag: 4,
    links: 2,
    month: 4,
    narration: 4,
    number: 4,
    other_accounts: 4,
    payee: 4,
    position: 4,
    posting_flag: "empty",
    price: "empty",
    tags: 2,
    type: 4,
    weight: 4,
    year: 4,
  };
  for (const [name, expected] of Object.entries(FOLD_ORACLE)) {
    const nativeMember = await queryLedgerFiles(
      FILES,
      "main.beancount",
      `SELECT count(*) FROM ${name};`,
    );
    const pipelinedMember = await queryLedgerFiles(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(`SELECT count(*) FROM ${name} LIMIT 1;`),
    );
    assert(
      JSON.stringify(pipelinedMember.rows) ===
        JSON.stringify(nativeMember.rows),
      `pipelined ${name} returns the native-fold rows`,
    );
    // Rows here are records ({ "count(*)": n }); the [0]-vs-[] comment
    // above uses the raw [[0]] spelling for the engine shape.
    const expectedRows = [{ "count(*)": expected === "empty" ? 0 : expected }];
    assert(
      JSON.stringify(nativeMember.rows) === JSON.stringify(expectedRows),
      expected === "empty"
        ? `native ${name} still counts the empty fold as [[0]] (stock: no rows)`
        : `native ${name} matches the stock count ${expected}`,
    );
  }
  // Expression filters after a fold-column name are entry filters, not a
  // wrapped table (w23-routine/212): the pipeline must leave them for the engine
  // instead of emitting `FROM (SELECT … FROM year) = 2026`.
  for (const filter of [
    "year > 2026",
    "year = 2026",
    "month = 8",
    "date > 2026-12-31",
    "account ~ 'Cash'",
  ]) {
    const piped = await queryLedgerFiles(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(`SELECT count(*) FROM ${filter}`),
    );
    assert(
      Array.isArray(piped.rows),
      `pipelined FROM ${filter} runs without a syntax error`,
    );
  }
  // The dual stays table-shaped: the pipeline must not fold it.
  const pipelineDual = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT * FROM accounts LIMIT 1"),
  );
  assert(
    pipelineDual.rows.length === 1 && "open" in pipelineDual.rows[0],
    "pipelined dual FROM stays on the AccountsTable path",
  );
  // The names stock refuses error loudly on every pipelined form: balance
  // and units (from-column-guard.ts), cost and id (their column guards).
  for (const name of ["balance", "cost", "units", "id"]) {
    const pipelinedExcluded = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(`SELECT count(*) FROM ${name} LIMIT 1;`),
    );
    assert(
      pipelinedExcluded.errors.some((e) => e.severity === "error"),
      `pipelined ${name} still errors (excluded from the fold set)`,
    );
  }
  // 0.24 folded filename/lineno/meta/location to a silent 0 (w23-routine/125);
  // since 0.25 they count every posting, as stock does (w6/m14).
  for (const name of ["filename", "lineno", "meta", "location"]) {
    const pipelinedFolded = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(`SELECT count(*) FROM ${name} LIMIT 1;`),
    );
    assert(
      pipelinedFolded.errors.length === 0 &&
        JSON.stringify(pipelinedFolded.rows) === JSON.stringify([[4]]),
      `pipelined ${name} counts every posting, as stock (w6/m14; got ${JSON.stringify(pipelinedFolded)})`,
    );
  }

  // Inner bare tables (w23-routine/130): 0.24 resolved a `)`-terminated
  // inner FROM column-first — real tables errored, unknown names misdiagnosed
  // — while bare-EOF and with-clause names took the table path, so the
  // pipeline rescues the inner form with an identity WHERE true. Fold
  // columns and the dual keep their native `)` resolution. Since 0.25 the
  // engine resolves the inner table itself (w6/m14).
  const rawInnerTable = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM (SELECT * FROM postings)",
  );
  assert(
    rawInnerTable.errors.length === 0 &&
      JSON.stringify(rawInnerTable.rows) === JSON.stringify([[4]]),
    `raw engine resolves an inner bare FROM as the table (w6/m14; got ${JSON.stringify(rawInnerTable)})`,
  );
  const nativeWhereTrue = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM postings WHERE true",
  );
  const nativeTableCount = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM postings LIMIT 1",
  );
  assert(
    JSON.stringify(nativeWhereTrue.rows) ===
      JSON.stringify(nativeTableCount.rows),
    "WHERE true is an identity on the native table path",
  );
  for (const table of ["postings", "entries"]) {
    const nativeTop = await queryLedgerFiles(
      FILES,
      "main.beancount",
      `SELECT count(*) FROM ${table} LIMIT 1`,
    );
    const pipelinedInner = await queryLedgerFiles(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(
        `SELECT count(*) FROM (SELECT * FROM ${table})`,
      ),
    );
    assert(
      JSON.stringify(pipelinedInner.rows) === JSON.stringify(nativeTop.rows),
      `pipelined inner bare ${table} returns the top-level table rows`,
    );
  }
  const pipelinedDepth2 = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine(
      "SELECT count(*) FROM (SELECT * FROM (SELECT * FROM postings))",
    ),
  );
  assert(
    JSON.stringify(pipelinedDepth2.rows) ===
      JSON.stringify(nativeTableCount.rows),
    "pipelined depth-2 inner table returns the top-level table rows",
  );
  // Quoted inner names join the same rescue: raw, the engine runs them in
  // default postings scope (the w23-routine/115 accident in inner position).
  const rawQuotedInner = await queryLedgerFiles(
    FILES,
    "main.beancount",
    'SELECT count(*) FROM (SELECT * FROM "entries")',
  );
  const nativeEntriesCount = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM entries LIMIT 1",
  );
  assert(
    JSON.stringify(rawQuotedInner.rows) ===
      JSON.stringify(nativeTableCount.rows) &&
      JSON.stringify(rawQuotedInner.rows) !==
        JSON.stringify(nativeEntriesCount.rows),
    "raw quoted inner table still runs in postings scope (unquoting past `)` is load-bearing)",
  );
  const pipelinedQuotedInner = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine('SELECT count(*) FROM (SELECT * FROM "entries")'),
  );
  assert(
    JSON.stringify(pipelinedQuotedInner.rows) ===
      JSON.stringify(nativeEntriesCount.rows),
    "pipelined quoted inner table returns the entries rows",
  );
  // The rescue must not disturb the names the `)` path resolves correctly.
  const nativePayeeFold = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM payee;",
  );
  const pipelinedInnerFold = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT count(*) FROM (SELECT * FROM payee)"),
  );
  assert(
    JSON.stringify(pipelinedInnerFold.rows) ===
      JSON.stringify(nativePayeeFold.rows),
    "pipelined inner fold column keeps the native fold rows",
  );
  const pipelinedInnerDual = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT count(*) FROM (SELECT * FROM accounts)"),
  );
  const nativeAccountsTable = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM accounts LIMIT 1",
  );
  assert(
    JSON.stringify(pipelinedInnerDual.rows) ===
      JSON.stringify(nativeAccountsTable.rows),
    "pipelined inner dual resolves the table, like the outer forms (table-first, w23-routine/124)",
  );
  const pipelinedInnerUnknown = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT count(*) FROM (SELECT * FROM nosuch)"),
  );
  assert(
    pipelinedInnerUnknown.errors.some(
      (e) =>
        e.severity === "error" &&
        /table 'nosuch' does not exist/.test(e.message),
    ),
    "pipelined inner unknown table names the table problem, not a column",
  );
  // Stock's `#` table spelling joins the rescue (w31-routine/329): raw, 0.24
  // refused `#postings)` with a syntax error at the subquery's `(`; 0.25
  // takes it (w6/m14). The answers themselves are pinned against stock by
  // the oracle's `inner-hash-*` rows.
  const rawInnerHashTable = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM (SELECT * FROM #postings)",
  );
  assert(
    rawInnerHashTable.errors.length === 0 &&
      JSON.stringify(rawInnerHashTable.rows) === JSON.stringify([[4]]),
    `raw engine takes an inner \`#postings)\` (w6/m14; got ${JSON.stringify(rawInnerHashTable)})`,
  );
  const pipelinedInnerHashTable = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT count(*) FROM (SELECT * FROM #postings)"),
  );
  assert(
    JSON.stringify(pipelinedInnerHashTable.rows) ===
      JSON.stringify(nativeTableCount.rows),
    "pipelined inner #postings returns the top-level table rows",
  );

  // w31-routine/523: bare boolean/null literal FROM entry filters (`FROM TRUE`,
  // `FROM FALSE`, `FROM NULL`, case-insensitive) work in both subquery and
  // top-level forms. Raw WASM table-errors top-level `FROM TRUE LIMIT 2` /
  // `FROM FALSE` / `FROM NULL`, and since 0.25 the inner `FROM TRUE)` too
  // (w6/m14), unless parenthesized by foldBqlColumnFrom.
  for (const query of [
    "SELECT date FROM TRUE LIMIT 2",
    "SELECT date FROM (SELECT date FROM TRUE) LIMIT 2",
  ]) {
    const raw = await queryLedgerFilesResult(FILES, "main.beancount", query);
    assert(
      raw.errors.some(
        (e) =>
          e.severity === "error" && /table 'true' does not exist/i.test(e.message),
      ),
      `raw engine still table-errors ${query} (fold parenthesization is load-bearing)`,
    );
  }
  for (const [query, expectedCount] of [
    ["SELECT date FROM (SELECT date FROM TRUE) LIMIT 2", 2],
    ["SELECT date FROM (SELECT date FROM FALSE)", 0],
    ["SELECT date FROM (SELECT date FROM NULL)", 0],
    ["SELECT date FROM (SELECT date FROM true) LIMIT 2", 2],
    ["SELECT date FROM (SELECT date FROM false)", 0],
    ["SELECT date FROM (SELECT date FROM null)", 0],
    ["SELECT date FROM (SELECT date FROM TRUE LIMIT 1)", 1],
    ["SELECT date FROM TRUE LIMIT 2", 2],
    ["SELECT date FROM TRUE", 6],
    ["SELECT date FROM FALSE", 0],
    ["SELECT date FROM NULL", 0],
    ["SELECT date FROM true LIMIT 2", 2],
    ["SELECT date FROM false", 0],
    ["SELECT date FROM null", 0],
    ["SELECT date FROM TRUE;", 6],
    ["SELECT date FROM TRUE AND year = 2026", 4],
    ["BALANCES FROM TRUE", 2],
    ["BALANCES FROM FALSE", 0],
    ["BALANCES FROM NULL", 0],
    ["JOURNAL 'Assets:Cash' FROM TRUE", 3],
    ["JOURNAL 'Assets:Cash' FROM FALSE", 0],
    ["SELECT row_number() OVER (ORDER BY date) FROM TRUE LIMIT 2", 2],
    ["SELECT date FROM (SELECT * FROM postings)", 6],
    ["SELECT * FROM (SELECT * FROM accounts)", 2],
  ] as const) {
    const shellRes = await foldWildcardShell.queryShell({
      ...foldWildcardParams,
      query,
    });
    assert(
      shellRes.table?.rows.length === expectedCount,
      `${query} returns ${expectedCount} rows via queryShell (got ${shellRes.table?.rows.length})`,
    );
    const textRes = await foldWildcardShell.queryShellText({
      ...foldWildcardParams,
      query,
    });
    assert(
      textRes.rowCount === expectedCount,
      `${query} returns ${expectedCount} rows via queryShellText (got ${textRes.rowCount})`,
    );
  }
  for (const [query, expectedPattern] of [
    ['SELECT date FROM "true"', /table '#true' does not exist/],
    ['SELECT date FROM (SELECT date FROM "true")', /table '#true' does not exist/],
    ["SELECT date FROM #true", /table '#true' does not exist/],
    ["SELECT date FROM (SELECT date FROM #true)", /table '#true' does not exist/],
    ["SELECT date FROM (SELECT nosuchcol FROM FALSE)", /column 'nosuchcol' not found/],
    ["SELECT nosuchcol FROM (SELECT date FROM FALSE)", /column 'nosuchcol' not found/],
  ] as const) {
    await rejects(
      () =>
        foldWildcardShell.queryShell({
          ...foldWildcardParams,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError && expectedPattern.test(err.message),
      `${query} refuses with ${expectedPattern}`,
    );
  }
  console.log(
    "✓ bare FROM TRUE/FALSE/NULL top-level and subquery filters match stock through LedgerShellService (w31-routine/523)",
  );

  // w31-routine/526: quoted FOLD_COLUMNS table names (`FROM "payee"`,
  // `FROM "date"`, `FROM "year"`, `FROM (SELECT * FROM "payee")`) must be
  // sigilled with `#` by `unquoteBqlFromTables` and fail as unknown tables
  // through both queryShell and queryShellText, while bare `FROM payee` and
  // valid quoted tables (`FROM "postings"`, `FROM "entries"`, `FROM "accounts"`)
  // keep returning stock's counts.
  for (const [query, expectedPattern] of [
    ['SELECT count(*) FROM "payee"', /table '#payee' does not exist/],
    ['SELECT count(*) FROM "date"', /table '#date' does not exist/],
    ['SELECT count(*) FROM "year"', /table '#year' does not exist/],
    ['SELECT * FROM "payee" LIMIT 2', /table '#payee' does not exist/],
    ['SELECT count(*) FROM "payee";', /table '#payee' does not exist/],
    [
      'SELECT count(*) FROM (SELECT * FROM "payee")',
      /table '#payee' does not exist/,
    ],
    [
      'SELECT count(*) FROM (SELECT * FROM "date")',
      /table '#date' does not exist/,
    ],
    // Stock looks a quoted name up as a table, case and all (w6/m14).
    ['SELECT count(*) FROM "PAYEE"', /table '#PAYEE' does not exist/],
  ] as const) {
    await rejects(
      () =>
        foldWildcardShell.queryShell({
          ...foldWildcardParams,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError && expectedPattern.test(err.message),
      `LedgerShellService.queryShell refuses ${query} with ${expectedPattern} (w31-routine/526)`,
    );
    await rejects(
      () =>
        foldWildcardShell.queryShellText({
          ...foldWildcardParams,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError && expectedPattern.test(err.message),
      `LedgerShellService.queryShellText refuses ${query} with ${expectedPattern} (w31-routine/526)`,
    );
  }
  for (const [query, expectedCount] of [
    ["SELECT count(*) FROM payee", 4],
    ["SELECT count(*) FROM (SELECT * FROM payee)", 4],
    ['SELECT count(*) FROM "postings"', 6],
    ['SELECT count(*) FROM "entries"', 5],
    ['SELECT count(*) FROM "accounts"', 2],
  ] as const) {
    const shellRes = await foldWildcardShell.queryShell({
      ...foldWildcardParams,
      query,
    });
    deepStrictEqual(
      shellRes.table?.rows,
      [[expectedCount]],
      `LedgerShellService.queryShell returns [[${expectedCount}]] for ${query} (w31-routine/526)`,
    );
    const textRes = await foldWildcardShell.queryShellText({
      ...foldWildcardParams,
      query,
    });
    assert(
      textRes.rowCount === 1 && textRes.text.includes(String(expectedCount)),
      `LedgerShellService.queryShellText returns count ${expectedCount} for ${query} (w31-routine/526)`,
    );
  }
  console.log(
    "✓ quoted FOLD_COLUMNS FROM names fail as unknown tables while bare fold and quoted tables succeed (w31-routine/526)",
  );
}

async function verifyStarAliases(): Promise<void> {
  // Star alias (w23-routine/127): the raw engine accepts `SELECT * AS x` and answers
  // it mismatched — one declared column over star-width rows — while stock
  // ParseErrors, so the query path refuses it before it runs.
  const rawStarAlias = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT * AS x FROM postings LIMIT 2"),
  );
  assert(
    rawStarAlias.columns.length === 1 &&
      rawStarAlias.rows.every((row) => row.length > 1) &&
      !rawStarAlias.errors.some((e) => e.severity === "error"),
    "raw engine still answers SELECT * AS x mismatched (the guard is load-bearing)",
  );
  const guardedStarAlias = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT * AS x FROM postings LIMIT 2",
  );
  assert(
    guardedStarAlias.rows.length === 0 &&
      guardedStarAlias.errors.some(
        (e) =>
          e.severity === "error" &&
          e.message.includes("SELECT * AS <alias>"),
      ),
    "the query path refuses SELECT * AS x and names the alias",
  );
  const bareStarAlias = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT * x FROM postings LIMIT 1",
  );
  assert(
    bareStarAlias.errors.some((e) => e.severity === "error"),
    "the bare SELECT * x form stays loud",
  );
}

async function verifyCompositeEquality(): Promise<void> {
  // Composite equality (w23-routine/128, w31-routine/519): the raw engine
  // answers composite `=` / `!=` constant-False / constant-True while stock
  // refuses, across SELECT, BALANCES, and JOURNAL, so the query path refuses
  // before it runs — and scalar comparisons still answer.
  const rawCompositeEq = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT tags = tags AS e FROM postings LIMIT 1"),
  );
  const rawBalancesTagsEq = await withLedger(
    FILES,
    "main.beancount",
    (ledger) => ledger.query("BALANCES FROM tags = tags"),
  );
  const rawBalancesBalEq = await withLedger(
    FILES,
    "main.beancount",
    (ledger) => ledger.query("BALANCES WHERE balance = balance"),
  );
  const rawBalancesBalNe = await withLedger(
    FILES,
    "main.beancount",
    (ledger) => ledger.query("BALANCES WHERE balance != balance"),
  );
  const rawJournalTagsEq = await withLedger(
    FILES,
    "main.beancount",
    (ledger) => ledger.query("JOURNAL 'Assets:Checking' FROM tags = tags"),
  );
  assert(
    JSON.stringify(rawCompositeEq.rows) === "[[false]]" &&
      !rawCompositeEq.errors.some((e) => e.severity === "error") &&
      rawBalancesTagsEq.rows.length === 0 &&
      !rawBalancesTagsEq.errors.some((e) => e.severity === "error") &&
      rawJournalTagsEq.rows.length === 0 &&
      !rawJournalTagsEq.errors.some((e) => e.severity === "error"),
    "raw engine still answers composite equality constant-False on SELECT, BALANCES, and JOURNAL (the guard is load-bearing)",
  );
  // Since 0.25 the engine refuses `balance` in BALANCES' WHERE itself (w6/m14).
  assert(
    [rawBalancesBalEq, rawBalancesBalNe].every((raw) =>
      raw.errors.some(
        (e) => e.severity === "error" && /column "balance" there is not/.test(e.message),
      ),
    ),
    "raw engine refuses BALANCES WHERE balance = / != balance since 0.25",
  );
  for (const comparison of [
    "tags = tags",
    "tags != tags",
    "position = position",
    "balance = balance",
    "cost(position) = cost(position)",
    "meta = meta",
    "entry = entry",
    // Bare amount/set columns (w23-routine/152): same silent-False root.
    "weight = weight",
    "weight != weight",
    "price = price",
    "other_accounts = other_accounts",
    "accounts = accounts",
  ]) {
    const guardedComposite = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      `SELECT ${comparison} AS e FROM postings LIMIT 1`,
    );
    assert(
      guardedComposite.rows.length === 0 &&
        guardedComposite.errors.some(
          (e) =>
            e.severity === "error" &&
            e.message.includes("composite BQL values"),
        ),
      `the query path refuses ${comparison}`,
    );
  }
  const guardedEntriesAccounts = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT accounts = accounts AS e FROM entries LIMIT 1",
  );
  assert(
    guardedEntriesAccounts.rows.length === 0 &&
      guardedEntriesAccounts.errors.some(
        (e) =>
          e.severity === "error" && e.message.includes("composite BQL values"),
      ),
    "the query path refuses accounts = accounts on entries (w23-routine/152)",
  );
  const scalarEq = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT payee = payee AS e FROM postings LIMIT 1",
  );
  assert(
    JSON.stringify(scalarEq.rows) === `[{"e":true}]`,
    "scalar self-equality still answers through the guard",
  );
}

async function verifyShellCompositeEquality(): Promise<void> {
  // w31-routine/519: BALANCES and JOURNAL composite equality through engine + shell.
  const compositeShell = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": FILES["main.beancount"],
      "accounts.beancount": FILES["accounts.beancount"],
    }) as never,
    {} as never,
  );
  for (const query of [
    "BALANCES FROM tags = tags",
    "BALANCES FROM tags != tags",
    "BALANCES FROM accounts = accounts",
    "BALANCES WHERE balance = balance",
    "BALANCES WHERE balance != balance",
    "JOURNAL 'Assets:Checking' FROM tags = tags",
    "JOURNAL 'Assets:Checking' FROM accounts != accounts",
  ]) {
    const guarded = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      guarded.rows.length === 0 &&
        guarded.errors.some(
          (e) =>
            e.severity === "error" &&
            e.message.includes("composite BQL values"),
        ),
      `the query path refuses ${query}`,
    );
    await rejects(
      () =>
        compositeShell.queryShell({
          ledgerId: "synthetic/composite-balances-journal",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("composite BQL values"),
    );
  }
  for (const [query, expectedRows] of [
    ["BALANCES", 3],
    ["BALANCES AT cost", 3],
    ["BALANCES FROM 'income' IN tags", 2],
    ["BALANCES WHERE account = 'Assets:Checking'", 1],
    ["JOURNAL 'Assets:Checking' FROM 'income' IN tags", 1],
  ] as const) {
    const res = await compositeShell.queryShell({
      ledgerId: "synthetic/composite-balances-journal",
      userId: undefined,
      query,
    });
    assert(
      res.table?.rows.length === expectedRows,
      `composite-free BALANCES/JOURNAL query answers with ${expectedRows} rows: ${query}`,
    );
  }

  // w31-routine/534: parenthesized composite operands, composite-returning
  // functions, nested composite calls, and account_balance through raw engine,
  // query path, and LedgerShellService.queryShell.
  for (const [query, expected] of [
    ["SELECT (tags) = (tags) AS e FROM postings LIMIT 1", "[[false]]"],
    [
      "SELECT units(position) = units(position) AS e FROM postings LIMIT 1",
      "[[false]]",
    ],
    [
      "SELECT convert(position, 'USD') = convert(position, 'USD') AS e FROM postings LIMIT 1",
      "[[false]]",
    ],
    [
      "SELECT filter_currency(balance, 'USD') = filter_currency(balance, 'USD') AS e FROM postings LIMIT 1",
      "[[false]]",
    ],
    [
      "SELECT only('USD', balance) = only('USD', balance) AS e FROM postings LIMIT 1",
      "[[false]]",
    ],
    [
      "SELECT sum(units(position)) = sum(units(position)) AS e FROM postings",
      "[[false]]",
    ],
    [
      "SELECT neg(units(position)) = neg(units(position)) AS e FROM postings LIMIT 1",
      "[[false]]",
    ],
    [
      "SELECT account_balance = account_balance AS e FROM postings LIMIT 1",
      "[[false]]",
    ],
  ] as const) {
    const raw = await withLedger(FILES, "main.beancount", (ledger) =>
      ledger.query(query),
    );
    assert(
      JSON.stringify(raw.rows) === expected &&
        !raw.errors.some((e) => e.severity === "error"),
      `raw engine still answers ${query} constant-False (the guard is load-bearing)`,
    );
  }
  const rawParenBalancesNe = await withLedger(
    FILES,
    "main.beancount",
    (ledger) => ledger.query("BALANCES WHERE (balance) != (balance)"),
  );
  assert(
    rawParenBalancesNe.errors.some(
      (e) => e.severity === "error" && /column "balance" there is not/.test(e.message),
    ),
    "raw engine refuses BALANCES WHERE (balance) != (balance) since 0.25 (w6/m14)",
  );
  for (const query of [
    "SELECT (tags) = (tags) AS e FROM postings LIMIT 1",
    "SELECT (tags) != (tags) AS e FROM postings LIMIT 1",
    "SELECT (position) = (position) AS e FROM postings LIMIT 1",
    "BALANCES WHERE (balance) = (balance)",
    "BALANCES WHERE (balance) != (balance)",
    "JOURNAL 'Assets:Checking' FROM (tags) = (tags)",
    "SELECT units(position) = units(position) AS e FROM postings LIMIT 1",
    "SELECT units(position) != units(position) AS e FROM postings LIMIT 1",
    "SELECT convert(position, 'USD') = convert(position, 'USD') AS e FROM postings LIMIT 1",
    "SELECT filter_currency(balance, 'USD') = filter_currency(balance, 'USD') AS e FROM postings LIMIT 1",
    "SELECT only('USD', balance) = only('USD', balance) AS e FROM postings LIMIT 1",
    "SELECT sum(units(position)) = sum(units(position)) AS e FROM postings",
    "SELECT neg(units(position)) = neg(units(position)) AS e FROM postings LIMIT 1",
    "SELECT account_balance = account_balance AS e FROM postings LIMIT 1",
  ]) {
    const guarded = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      guarded.rows.length === 0 &&
        guarded.errors.some(
          (e) =>
            e.severity === "error" &&
            e.message.includes("composite BQL values"),
        ),
      `the query path refuses ${query} (w31-routine/534)`,
    );
    await rejects(
      () =>
        compositeShell.queryShell({
          ledgerId: "synthetic/composite-balances-journal",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("composite BQL values"),
    );
  }
  for (const [query, expectedCell] of [
    ["SELECT number(units(position)) = 3000 AS e FROM postings LIMIT 1", true],
    [
      "SELECT currency(only('USD', balance)) = 'USD' AS e FROM postings LIMIT 1",
      true,
    ],
    [
      "SELECT empty(filter_currency(balance, 'USD')) = FALSE AS e FROM postings LIMIT 1",
      true,
    ],
    ["SELECT length((tags)) = 1 AS e FROM postings LIMIT 1", true],
    ["SELECT count(*) AS e FROM postings WHERE (account) = (account)", 4],
  ] as const) {
    const res = await compositeShell.queryShell({
      ledgerId: "synthetic/composite-balances-journal",
      userId: undefined,
      query,
    });
    assert(
      res.table?.rows.length === 1 && res.table.rows[0]?.[0] === expectedCell,
      `scalar extractor/control answers through compositeComparisonError (w31-routine/534): ${query}`,
    );
  }
}

async function verifyAmountEquality(): Promise<void> {
  // Bare amount equality (w23-routine/152): `amount` lives on balances/prices,
  // which FILES leaves empty, so these pins carry local fixtures. The
  // raw engine answers constant-False while stock refuses
  // (`equal(amount, amount)` not supported), and the query path refuses.
  const balanceFiles = {
    "main.beancount": `2024-01-01 open Assets:Cash USD
2024-01-01 open Equity:Opening USD
2024-01-02 pad Assets:Cash Equity:Opening
2024-01-03 balance Assets:Cash 100 USD
`,
  };
  const rawBalanceAmount = await withLedger(
    balanceFiles,
    "main.beancount",
    (ledger) => ledger.query("SELECT amount = amount AS e FROM balances LIMIT 1"),
  );
  assert(
    JSON.stringify(rawBalanceAmount.rows) === "[[false]]" &&
      !rawBalanceAmount.errors.some((e) => e.severity === "error"),
    "raw engine still answers amount = amount on balances constant-False (the guard is load-bearing)",
  );
  const guardedBalanceAmount = await queryLedgerFilesResult(
    balanceFiles,
    "main.beancount",
    "SELECT amount = amount AS e FROM balances LIMIT 1",
  );
  assert(
    guardedBalanceAmount.rows.length === 0 &&
      guardedBalanceAmount.errors.some(
        (e) =>
          e.severity === "error" && e.message.includes("composite BQL values"),
      ),
    "the query path refuses amount = amount on balances",
  );
  const priceFiles = {
    "main.beancount": `2024-01-01 open Assets:Cash USD
2024-02-01 price USD 1.10 EUR
`,
  };
  const rawPriceAmount = await withLedger(priceFiles, "main.beancount", (ledger) =>
    ledger.query("SELECT amount = amount AS e FROM prices LIMIT 1"),
  );
  assert(
    JSON.stringify(rawPriceAmount.rows) === "[[false]]" &&
      !rawPriceAmount.errors.some((e) => e.severity === "error"),
    "raw engine still answers amount = amount on prices constant-False (the guard is load-bearing)",
  );
  const guardedPriceAmount = await queryLedgerFilesResult(
    priceFiles,
    "main.beancount",
    "SELECT amount = amount AS e FROM prices LIMIT 1",
  );
  assert(
    guardedPriceAmount.rows.length === 0 &&
      guardedPriceAmount.errors.some(
        (e) =>
          e.severity === "error" && e.message.includes("composite BQL values"),
      ),
    "the query path refuses amount = amount on prices",
  );
}

async function verifyOrdinalIds(): Promise<void> {
  // Ordinal ids (w23-routine/153, w31-routine/519): the raw engine projects
  // positional ordinals for `id` while stock projects stable content hashes,
  // so the query path refuses any `id` mention before it runs across SELECT,
  // BALANCES, and JOURNAL.
  const rawId = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT id FROM postings LIMIT 1"),
  );
  const rawBalancesIdEq = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("BALANCES FROM id = 'abc'"),
  );
  const rawBalancesIdNe = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("BALANCES FROM id != 'abc'"),
  );
  const rawJournalIdEq = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("JOURNAL 'Assets:Checking' FROM id = 'abc'"),
  );
  const rawJournalIdNe = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("JOURNAL 'Assets:Checking' FROM id != 'abc'"),
  );
  assert(
    JSON.stringify(rawId.rows) === "[[3]]" &&
      typeof rawId.rows[0]?.[0] === "number" &&
      !rawId.errors.some((e) => e.severity === "error") &&
      rawBalancesIdEq.rows.length === 0 &&
      !rawBalancesIdEq.errors.some((e) => e.severity === "error") &&
      // Since 0.25 `!=` keeps every row, as stock's hash ids do (w6/m14).
      rawBalancesIdNe.rows.length === 3 &&
      !rawBalancesIdNe.errors.some((e) => e.severity === "error") &&
      rawJournalIdEq.rows.length === 0 &&
      !rawJournalIdEq.errors.some((e) => e.severity === "error") &&
      rawJournalIdNe.rows.length === 2 &&
      !rawJournalIdNe.errors.some((e) => e.severity === "error"),
    "raw engine still projects positional ordinals for id (the guard is load-bearing)",
  );
  for (const query of [
    "SELECT id FROM postings LIMIT 1",
    "SELECT id FROM entries LIMIT 1",
    "SELECT count(*) FROM postings WHERE id = 'abc'",
    "SELECT count(*) FROM postings WHERE id = 3",
    "SELECT id = id AS e FROM postings LIMIT 1",
  ]) {
    const guardedId = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      query,
    );
    assert(
      guardedId.rows.length === 0 &&
        guardedId.errors.some(
          (e) =>
            e.severity === "error" &&
            e.message.includes("positional ordinals"),
        ),
      `the query path refuses ${query}`,
    );
  }
  const idFreeWhere = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM postings WHERE payee = 'Store'",
  );
  assert(
    JSON.stringify(idFreeWhere.rows) === `[{"count(*)":2}]`,
    "id-free filtered queries still answer through the guard",
  );
}

async function verifyIdGroups(): Promise<void> {
  // Grouping and counting read no id value (w31-routine/283). The guard lets them
  // through because the ordinal is one per entry, shared by its postings,
  // so it partitions rows as stock's per-entry hash does; the oracle
  // (`source: w31-routine/283`) pins the rows against stock.
  const rawIdGroups = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT count(*) AS n FROM postings GROUP BY id"),
  );
  assert(
    JSON.stringify(rawIdGroups.rows) === "[[2],[2]]" &&
      !rawIdGroups.errors.some((e) => e.severity === "error"),
    "raw engine groups by id one group per entry, its postings together",
  );
  const groupedById = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT payee, count(id) AS n FROM postings GROUP BY id, payee ORDER BY payee",
  );
  assert(
    JSON.stringify(groupedById.rows) ===
      `[{"payee":"Employer","n":2},{"payee":"Store","n":2}]`,
    "GROUP BY id and count(id) answer through the guard",
  );
  for (const query of [
    "SELECT date FROM postings ORDER BY id",
    "SELECT * FROM (SELECT date, id FROM postings GROUP BY date, id)",
  ]) {
    const leaked = await queryLedgerFilesResult(FILES, "main.beancount", query);
    assert(
      leaked.rows.length === 0 &&
        leaked.errors.some(
          (e) =>
            e.severity === "error" &&
            e.message.includes("positional ordinals"),
        ),
      `the query path refuses ${query}`,
    );
  }
  // w31-routine/519: BALANCES, JOURNAL, and `FROM NOT id` through engine + shell.
  const idShell = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": FILES["main.beancount"],
      "accounts.beancount": FILES["accounts.beancount"],
    }) as never,
    {} as never,
  );
  for (const query of [
    "SELECT date FROM NOT id = 'abc'",
    "BALANCES FROM id = 'abc'",
    "BALANCES FROM id != 'abc'",
    "BALANCES FROM NOT id = 'abc'",
    "JOURNAL 'Assets:Checking' FROM id = 'abc'",
    "JOURNAL 'Assets:Checking' FROM id != 'abc'",
    "JOURNAL 'Assets:Checking' FROM NOT id = 'abc'",
  ]) {
    const guarded = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      guarded.rows.length === 0 &&
        guarded.errors.some(
          (e) =>
            e.severity === "error" &&
            e.message.includes("positional ordinals"),
        ),
      `the query path refuses ${query}`,
    );
    await rejects(
      () =>
        idShell.queryShell({
          ledgerId: "synthetic/id-balances-journal",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("positional ordinals"),
    );
  }
  for (const [query, expectedRows] of [
    ["BALANCES FROM payee = 'id'", 0],
    ["JOURNAL 'id'", 0],
    ["JOURNAL 'Assets:Checking' FROM year = 2024", 2],
  ] as const) {
    const res = await idShell.queryShell({
      ledgerId: "synthetic/id-balances-journal",
      userId: undefined,
      query,
    });
    assert(
      res.table?.rows.length === expectedRows,
      `id-free BALANCES/JOURNAL query answers with ${expectedRows} rows: ${query}`,
    );
  }
  // w31-routine/539: parenthesized `id` in GROUP BY, count(), and subquery
  // passthrough matches unparenthesized forms on both raw engine and shell,
  // while value-reading parenthesized uses stay refused.
  const rawParenIdGroup = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT count(*) AS n FROM postings GROUP BY (id)"),
  );
  const rawParenIdCount = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT count((id)) AS n FROM postings"),
  );
  const rawPlainIdCount = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT count(id) AS n FROM postings"),
  );
  assert(
    JSON.stringify(rawParenIdGroup.rows) === JSON.stringify(rawIdGroups.rows) &&
      !rawParenIdGroup.errors.some((e) => e.severity === "error") &&
      JSON.stringify(rawParenIdCount.rows) ===
        JSON.stringify(rawPlainIdCount.rows) &&
      JSON.stringify(rawParenIdCount.rows) === "[[4]]" &&
      !rawParenIdCount.errors.some((e) => e.severity === "error"),
    "raw engine answers GROUP BY (id) and count((id)) identically to GROUP BY id and count(id)",
  );
  const shellGroupPlain = await idShell.queryShell({
    ledgerId: "synthetic/id-parens",
    userId: undefined,
    query: "SELECT count(*) AS n FROM postings GROUP BY id",
  });
  const shellCountPlain = await idShell.queryShell({
    ledgerId: "synthetic/id-parens",
    userId: undefined,
    query: "SELECT count(id) AS n FROM postings",
  });
  for (const [query, expected] of [
    [
      "SELECT count(*) AS n FROM postings GROUP BY (id)",
      shellGroupPlain.table?.rows,
    ],
    [
      "SELECT count(*) AS n FROM postings GROUP BY ((id))",
      shellGroupPlain.table?.rows,
    ],
    [
      "SELECT payee, count((id)) AS n FROM postings GROUP BY payee, (id) ORDER BY payee",
      [
        ["Employer", 2],
        ["Store", 2],
      ],
    ],
    ["SELECT count((id)) AS n FROM postings", shellCountPlain.table?.rows],
    ["SELECT count(((id))) AS n FROM postings", shellCountPlain.table?.rows],
    [
      "SELECT count(id) AS n FROM (SELECT (id) FROM postings)",
      shellCountPlain.table?.rows,
    ],
  ] as const) {
    const res = await idShell.queryShell({
      ledgerId: "synthetic/id-parens",
      userId: undefined,
      query,
    });
    deepStrictEqual(res.table?.rows, expected, query);
    console.log(`✓ shell answers parenthesized id query identically: ${query}`);
  }
  for (const query of [
    "SELECT (id) FROM postings",
    "SELECT (id) FROM postings GROUP BY (id)",
    "SELECT count((id + 0)) FROM postings",
    "SELECT count(*) FROM postings GROUP BY (id + 0)",
    "SELECT count(*) FROM postings GROUP BY (id) ORDER BY (id)",
    "SELECT * FROM (SELECT (id) FROM postings)",
  ]) {
    await rejects(
      () =>
        idShell.queryShell({
          ledgerId: "synthetic/id-parens",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("positional ordinals"),
    );
    console.log(`✓ shell still refuses parenthesized value-reading id: ${query}`);
  }
}

async function verifyStringConcatenation(): Promise<void> {
  // String concatenation (w23-routine/154, w31-routine/520, w31-routine/538):
  // stock concatenates str + str while the raw engine refuses with a generic
  // numeric error across SELECT, BALANCES, and JOURNAL (including through
  // parenthesized operands and nested calls) and offers no concat-capable
  // spelling, so the query path refuses with a message naming the limitation —
  // and numeric addition and regex `+` still answer.
  for (const rawQuery of [
    "SELECT 'a' + 'b' AS s LIMIT 1",
    "SELECT ('a') + ('b') AS s LIMIT 1",
    "SELECT upper(lower(payee)) + '!' AS s FROM postings LIMIT 1",
    "BALANCES FROM payee + '!' = 'Employer!'",
    "BALANCES WHERE account + '!' = 'Assets:Checking!'",
    "JOURNAL 'Assets:Checking' FROM payee + '!' = 'Employer!'",
  ]) {
    const rawConcat = await withLedger(FILES, "main.beancount", (ledger) =>
      ledger.query(rawQuery),
    );
    assert(
      rawConcat.rows.length === 0 &&
        rawConcat.errors.some(
          (e) =>
            e.severity === "error" &&
            /arithmetic requires numeric values/.test(e.message),
        ),
      `raw engine still refuses str + str with the generic numeric error (the guard renames it): ${rawQuery}`,
    );
  }
  const arithConcatShell = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": FILES["main.beancount"],
      "accounts.beancount": FILES["accounts.beancount"],
    }) as never,
    {} as never,
  );
  for (const query of [
    "SELECT 'a' + 'b' AS s LIMIT 1",
    "SELECT ('a') + ('b') AS s LIMIT 1",
    "SELECT (payee) + '!' AS s FROM postings LIMIT 1",
    "SELECT upper(lower(payee)) + '!' AS s FROM postings LIMIT 1",
    "SELECT upper((payee)) + '!' AS s FROM postings LIMIT 1",
    "SELECT payee + '!' AS s FROM postings LIMIT 1",
    "BALANCES FROM payee + '!' = 'Employer!'",
    "BALANCES WHERE ('a') + ('b') = 'ab'",
    "BALANCES WHERE account + '!' = 'Assets:Checking!'",
    "JOURNAL 'Assets:Checking' FROM payee + '!' = 'Employer!'",
  ]) {
    const guardedConcat = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      guardedConcat.rows.length === 0 &&
        guardedConcat.errors.some(
          (e) =>
            e.severity === "error" &&
            e.message.includes("String concatenation with +"),
        ),
      `the query path refuses with the concat message: ${query}`,
    );
    await rejects(
      () =>
        arithConcatShell.queryShell({
          ledgerId: "synthetic/concat-date-balances-journal",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("String concatenation with +"),
    );
  }
  const stillAdds = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT 1 + 2 AS s LIMIT 1",
  );
  assert(
    JSON.stringify(stillAdds.rows) === `[{"s":"3"}]`,
    "numeric addition still answers through the guard",
  );
  for (const [query, expected] of [
    ["SELECT (1) + (2) AS s LIMIT 1", `[{"s":"3"}]`],
    [
      "SELECT length(upper(payee)) + 1 AS s FROM postings LIMIT 1",
      `[{"s":"9"}]`,
    ],
  ] as const) {
    const res = await queryLedgerFiles(FILES, "main.beancount", query);
    assert(
      JSON.stringify(res.rows) === expected,
      `parenthesized/nested numeric addition still answers through string-concat guard: ${query}`,
    );
  }
  for (const [query, expectedRows] of [
    ["BALANCES FROM year + 1 = 2025", 3],
    ["JOURNAL 'Assets:Check.+' FROM year = 2024", 2],
  ] as const) {
    const res = await arithConcatShell.queryShell({
      ledgerId: "synthetic/concat-date-balances-journal",
      userId: undefined,
      query,
    });
    assert(
      res.table?.rows.length === expectedRows,
      `valid BALANCES/JOURNAL query answers through string-concat guard with ${expectedRows} rows: ${query}`,
    );
  }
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

async function verifyImpossibleDateLiterals(): Promise<void> {
  // Impossible date literals (w31-routine/196): stock refuses `2026-06-31` while the
  // raw engine reads it as `2026 - 06 - 31`, so the query path refuses it by
  // name in every statement form. When the raw check fails, the engine has
  // started refusing the literal itself and the guard can go.
  const rawBadDate = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT 2026-06-31 AS cutoff LIMIT 1"),
  );
  assert(
    JSON.stringify(rawBadDate.rows) === `[["1989"]]` &&
      !rawBadDate.errors.some((e) => e.severity === "error"),
    `raw engine still reads 2026-06-31 as 2026 - 06 - 31 = 1989 (the guard is load-bearing; got ${JSON.stringify(rawBadDate.rows)})`,
  );
  for (const query of [
    "SELECT 2026-06-31 AS cutoff LIMIT 1",
    "SELECT count(*) AS n WHERE date <= 2026-06-31",
    "SELECT count(*) AS n FROM OPEN ON 2026-02-29",
    "BALANCES FROM CLOSE ON 2026-04-31",
    "JOURNAL 'Assets:Checking' FROM CLOSE ON 2026-09-31",
  ]) {
    const guardedBadDate = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      query,
    );
    assert(
      guardedBadDate.rows.length === 0 &&
        guardedBadDate.errors.some(
          (e) =>
            e.severity === "error" &&
            e.message.startsWith("invalid date literal 20"),
        ),
      `the query path refuses the impossible date by name: ${query}`,
    );
  }
  for (const [query, rows] of [
    ["SELECT count(*) AS n WHERE date <= 2024-01-31", `[{"n":4}]`],
    ["SELECT count(*) AS n WHERE narration = '2026-06-31'", `[{"n":0}]`],
  ] as const) {
    const realDate = await queryLedgerFiles(FILES, "main.beancount", query);
    assert(
      JSON.stringify(realDate.rows) === rows,
      `a real date and a quoted one still answer through the guard: ${query} (got ${JSON.stringify(realDate.rows)})`,
    );
  }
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
    // cost_label is '' without a cost and NULL on a lot without a label.
    ["BALANCES FROM cost_label IS NULL", [[broker, { ACME: "10" }]]],
    [
      `JOURNAL 'Expenses' FROM cost_label = '' AND year = 2026`,
      [["2026-02-01", "*", "", "Lunch", food, "5.00 USD", { USD: "5.00" }]],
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
  // A SELECT DISTINCT sorts the rows, then keeps the first of each (w6/055).
  // The last date of each payee: Cafe 2026-02-01, none 2025-02-20,
  // Ada 2025-02-10, Cy 2025-02-05, Bob 2025-01-20; the first: none 2024-12-31,
  // Ada 2025-01-10, Bob 2025-01-20, Cy 2025-02-05, Cafe 2025-03-05.
  const latest = [["Cafe"], [null], ["Ada"], ["Cy"], ["Bob"]];
  const oldest = [[null], ["Ada"], ["Bob"], ["Cy"], ["Cafe"]];
  for (const from of ["", "FROM postings", "FROM #postings", nested]) {
    const select = `SELECT DISTINCT payee ${from}`;
    await check(`${select} ORDER BY date DESC`, ["payee"], latest);
    await check(`${select} ORDER BY date`, ["payee"], oldest);
    await check(
      `${select} ORDER BY date DESC LIMIT 2`,
      ["payee"],
      latest.slice(0, 2),
    );
    await check(
      `${select} ORDER BY date LIMIT 4`,
      ["payee"],
      oldest.slice(0, 4),
    );
    await check(
      `SELECT * FROM (${select} ORDER BY date DESC LIMIT 3)`,
      ["payee"],
      latest.slice(0, 3),
    );
    await rejects(
      () => tableOf(`${select} ORDER BY missing`),
      /column 'missing' not found/,
      "a key no row has is still refused (w6/055)",
    );
  }
  const raw = async (query: string) =>
    (
      await withLedger(
        { "main.bean": HIDDEN_KEYS_LEDGER },
        "main.bean",
        (ledger) => ledger.query(query),
      )
    ).rows;
  const [rawDefault, rawPostings] = [
    await raw("SELECT DISTINCT payee ORDER BY date DESC"),
    await raw("SELECT DISTINCT payee FROM postings ORDER BY date DESC"),
  ];
  assert(
    rawDefault.length > latest.length &&
      JSON.stringify(rawPostings) !== JSON.stringify(latest),
    "the raw engine still keeps a SELECT DISTINCT's rows before it sorts them by an unselected key, so stock-distinct-order.ts and the sorted subquery in stock-group-keys.ts are load-bearing (w6/055)",
  );
  console.log(
    "✓ SELECT DISTINCT sorts by keys it leaves out before keeping each row once, as stock (w6/055)",
  );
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
 * name, and meets the same guards and rewrites as the bare name (w6/025).
 * 0.24 read every one as its own text. The answers are stock beanquery
 * 0.2.0's, on {@link HIDDEN_KEYS_LEDGER}.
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
  // What the bare name is refused for, the quoted one is too: these answered
  // a positional id, an arbitrary first row and a set's written order.
  for (const [query, refusal] of [
    ['SELECT "id" LIMIT 1', /`id` column is not supported/],
    ['SELECT * FROM (SELECT "id")', /`id` column is not supported/],
    ['SELECT "account", count(*) GROUP BY "year"', /not grouped/],
    ['SELECT "tags", count(*) GROUP BY "tags"', /non-hashable/],
    ['SELECT sum("cost")', /`cost` column is not supported/],
  ] as const) {
    await rejects(() => tableOf(query), refusal, `${query} is refused (w6/025)`);
  }
  console.log(
    "✓ double-quoted columns read, group and are refused as the bare names, as stock (w6/025)",
  );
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
  // Python's frozenset text (w6/m14; the oracle's str-tags allowlists it).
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

async function verifyInventoryGroupBy(): Promise<void> {
  // Inventory GROUP BY (w23-routine/129): the raw engine collapses GROUP BY balance
  // into one group while DISTINCT finds each value, so the query path
  // refuses the named and ordinal forms — and scalar grouping still answers.
  const rawInventoryGroup = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT balance, count(*) FROM postings GROUP BY balance"),
  );
  const distinctBalances = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT DISTINCT balance FROM postings"),
  );
  assert(
    rawInventoryGroup.rows.length === 1 &&
      distinctBalances.rows.length > 1 &&
      !rawInventoryGroup.errors.some((e) => e.severity === "error"),
    "raw engine still collapses GROUP BY balance (the guard is load-bearing)",
  );
  for (const query of [
    "SELECT balance, count(*) FROM postings GROUP BY balance",
    "SELECT balance, count(*) FROM postings GROUP BY 1",
  ]) {
    const guardedGroup = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      query,
    );
    assert(
      guardedGroup.rows.length === 0 &&
        guardedGroup.errors.some(
          (e) =>
            e.severity === "error" &&
            e.message.includes("inventory column balance"),
        ),
      `the query path refuses ${query.slice(query.indexOf("GROUP"))}`,
    );
  }
  // The MCP-only `account_balance` sibling refuses the same way (w23-routine/179).
  const guardedAccountBalance = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT account_balance, count(*) FROM postings GROUP BY account_balance",
  );
  assert(
    guardedAccountBalance.rows.length === 0 &&
      guardedAccountBalance.errors.some(
        (e) =>
          e.severity === "error" &&
          e.message.includes("inventory column account_balance"),
      ),
    "the query path refuses GROUP BY account_balance",
  );
  // An inventory a call computes (w31-routine/359): the raw engine collapses
  // GROUP BY units(balance) into one group too, while DISTINCT finds each
  // value. The query path refuses it as stock does, and the BQL oracle pins
  // the refusal (`inventory-group-by-*`). Red once the engine keys an
  // inventory by its positions: the call arm of the guard can go then.
  const rawUnitsGroups = await withLedger(FILES, "main.beancount", (ledger) => ({
    grouped: ledger.query(
      "SELECT units(balance), count(*) FROM postings GROUP BY units(balance)",
    ).rows.length,
    distinct:
      ledger.query("SELECT DISTINCT units(balance) FROM postings").rows.length >
      1,
  }));
  deepStrictEqual(
    rawUnitsGroups,
    { grouped: 1, distinct: true },
    "the raw engine no longer collapses GROUP BY units(balance) into one group, so the call arm of inventory-group-by-guard.ts may be removable",
  );
  const guardedUnitsGroups = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT units(balance) AS u, count(*) FROM postings GROUP BY u",
  );
  assert(
    guardedUnitsGroups.rows.length === 0 &&
      guardedUnitsGroups.errors.some(
        (e) =>
          e.severity === "error" &&
          e.message.startsWith(
            "GROUP-BY a non-hashable type is not supported: units(balance) is an inventory",
          ),
      ),
    "the query path refuses GROUP BY an alias of units(balance)",
  );
  const positionUnitsGroups = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT units(position), count(*) FROM postings GROUP BY units(position)",
  );
  assert(
    positionUnitsGroups.rows.length > 1 &&
      !positionUnitsGroups.errors.some((e) => e.severity === "error"),
    "the query path still answers GROUP BY units(position), an amount",
  );
}

async function verifySetGroupBy(): Promise<void> {
  // Set GROUP BY (w31-routine/351): 0.24 keyed a set by the order its members
  // were written in, so one tag set written in two orders read as two
  // groups. Since 0.25 the engine keys it by its members (w6/m14). The query
  // path still refuses the grouping, as stock does (GROUP-BY a non-hashable
  // type), and the BQL oracle pins the refusal (`set-group-by-*`).
  const setOrderFiles = {
    "main.bean": [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Travel USD",
      '2026-01-02 * "Hotel" #work #trip',
      "  Expenses:Travel  300.00 USD",
      "  Assets:Cash",
      '2026-01-03 * "Cafe" #trip #work',
      "  Expenses:Travel  45.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n"),
  };
  const setGroupBy =
    "SELECT tags, count(*) WHERE account = 'Expenses:Travel' GROUP BY tags";
  const setDistinct = "SELECT DISTINCT tags WHERE account = 'Expenses:Travel'";
  const rawSetGroups = await withLedger(setOrderFiles, "main.bean", (ledger) => ({
    grouped: ledger.query(setGroupBy).rows.length,
    distinct: ledger.query(setDistinct).rows.length,
  }));
  deepStrictEqual(
    rawSetGroups,
    { grouped: 1, distinct: 1 },
    "the raw engine keys one tag set written in two orders as one group (w6/m14)",
  );
  const guardedSetGroups = await queryLedgerFilesResult(
    setOrderFiles,
    "main.bean",
    setGroupBy,
  );
  assert(
    guardedSetGroups.rows.length === 0 &&
      guardedSetGroups.errors.some(
        (e) =>
          e.severity === "error" &&
          e.message.startsWith(
            "GROUP-BY a non-hashable type is not supported: tags is a set",
          ),
      ),
    "the query path refuses GROUP BY tags",
  );
  const distinctSets = await queryLedgerFilesResult(
    setOrderFiles,
    "main.bean",
    setDistinct,
  );
  assert(
    distinctSets.rows.length === 1 &&
      !distinctSets.errors.some((e) => e.severity === "error"),
    "the query path answers SELECT DISTINCT tags, the form the GROUP BY tags refusal names, with one row per set",
  );
  // w31-routine/542: coalesce(...) over an inventory or a set must not bypass
  // inventoryGroupByError: the raw engine collapses GROUP BY coalesce(balance,
  // balance) / coalesce(NULL, balance) into one group, and stock refuses both
  // forms as non-hashable.
  const rawCoalesceGroup = await withLedger(
    setOrderFiles,
    "main.bean",
    (ledger) => ({
      balanceDistinct:
        ledger.query("SELECT DISTINCT balance FROM postings").rows.length > 1,
      balanceCoalesce: ledger.query(
        "SELECT coalesce(balance, balance), count(*) FROM postings GROUP BY coalesce(balance, balance)",
      ).rows.length,
      balanceNullFirst: ledger.query(
        "SELECT coalesce(NULL, balance), count(*) FROM postings GROUP BY coalesce(NULL, balance)",
      ).rows.length,
      tagsCoalesce: ledger.query(
        "SELECT coalesce(tags, tags), count(*) WHERE account = 'Expenses:Travel' GROUP BY coalesce(tags, tags)",
      ).rows.length,
      tagsCoalesceHaving: ledger.query(
        "SELECT coalesce(tags, tags), count(*) WHERE account = 'Expenses:Travel' GROUP BY coalesce(tags, tags) HAVING count(*) > 1",
      ).rows.length,
    }),
  );
  deepStrictEqual(
    rawCoalesceGroup,
    {
      balanceDistinct: true,
      balanceCoalesce: 1,
      balanceNullFirst: 1,
      // Since 0.25 one set written in two orders is one group (w6/m14).
      tagsCoalesce: 1,
      tagsCoalesceHaving: 1,
    },
    "raw engine still collapses GROUP BY coalesce(balance, …), which stock refuses (w31-routine/542)",
  );
  const coalesceGroupShell = new LedgerShellService(
    singleFileRepoFactory(setOrderFiles["main.bean"]) as never,
    {} as never,
  );
  const coalesceGroupParams = {
    ledgerId: "synthetic/coalesce-group-by",
    userId: undefined,
  };
  for (const [query, expected] of [
    [
      "SELECT coalesce(balance, balance), count(*) FROM postings GROUP BY coalesce(balance, balance)",
      "GROUP-BY a non-hashable type is not supported: coalesce(balance, balance) is an inventory",
    ],
    [
      "SELECT coalesce(NULL, balance), count(*) FROM postings GROUP BY coalesce(NULL, balance)",
      "GROUP-BY a non-hashable type is not supported: coalesce(NULL, balance) is an inventory",
    ],
    [
      "SELECT coalesce(account_balance, account_balance), count(*) FROM postings GROUP BY coalesce(account_balance, account_balance)",
      "GROUP-BY a non-hashable type is not supported: coalesce(account_balance, account_balance) is an inventory",
    ],
    [
      "SELECT units(coalesce(NULL, balance)), count(*) FROM postings GROUP BY units(coalesce(NULL, balance))",
      "GROUP-BY a non-hashable type is not supported: units(coalesce(NULL, balance)) is an inventory",
    ],
    [
      "SELECT coalesce(balance, balance) AS b, count(*) FROM postings GROUP BY b",
      "GROUP-BY a non-hashable type is not supported: coalesce(balance, balance) is an inventory",
    ],
    [
      "SELECT b, count(*) FROM (SELECT coalesce(balance, balance) AS b FROM #postings) GROUP BY b",
      "GROUP-BY a non-hashable type is not supported: coalesce(balance, balance) is an inventory",
    ],
    [
      "SELECT coalesce(tags, tags), count(*) WHERE account = 'Expenses:Travel' GROUP BY coalesce(tags, tags)",
      "GROUP-BY a non-hashable type is not supported: tags is a set",
    ],
    [
      "SELECT coalesce(NULL, tags), count(*) WHERE account = 'Expenses:Travel' GROUP BY coalesce(NULL, tags)",
      "GROUP-BY a non-hashable type is not supported: tags is a set",
    ],
    [
      "SELECT coalesce(other_accounts, other_accounts), count(*) WHERE account = 'Expenses:Travel' GROUP BY coalesce(other_accounts, other_accounts)",
      "GROUP-BY a non-hashable type is not supported: other_accounts is a set",
    ],
    [
      "SELECT t, count(*) FROM (SELECT coalesce(tags, tags) AS t WHERE account = 'Expenses:Travel') GROUP BY t",
      "GROUP-BY a non-hashable type is not supported: tags is a set",
    ],
  ] as const) {
    const refused = await queryLedgerFilesResult(
      setOrderFiles,
      "main.bean",
      query,
    );
    assert(
      refused.rows.length === 0 &&
        refused.errors.some(
          (e) => e.severity === "error" && e.message.startsWith(expected),
        ),
      `the query path refuses ${query} (w31-routine/542)`,
    );
    const match = (err: unknown): boolean =>
      err instanceof BadUserInputError && err.message.includes(expected);
    await rejects(
      () => coalesceGroupShell.queryShell({ ...coalesceGroupParams, query }),
      match,
    );
    await rejects(
      () =>
        coalesceGroupShell.queryShellText({ ...coalesceGroupParams, query }),
      match,
    );
  }
  const scalarCoalesceGroup = await coalesceGroupShell.queryShell({
    ...coalesceGroupParams,
    query:
      "SELECT coalesce(payee, 'none'), count(*) FROM postings GROUP BY coalesce(payee, 'none')",
  });
  deepStrictEqual(
    scalarCoalesceGroup.table?.rows,
    [["none", 4]],
    "GROUP BY coalesce(payee, 'none') still answers through LedgerShellService (w31-routine/542)",
  );
  const scalarJoinstrCoalesce = await coalesceGroupShell.queryShell({
    ...coalesceGroupParams,
    query:
      "SELECT joinstr(coalesce(tags, tags)), count(*) WHERE account = 'Expenses:Travel' GROUP BY joinstr(coalesce(tags, tags))",
  });
  assert(
    (scalarJoinstrCoalesce.table?.rows.length ?? 0) > 0,
    "GROUP BY joinstr(coalesce(tags, tags)) still answers through LedgerShellService (w31-routine/542)",
  );
  const scalarOnlyCoalesce = await coalesceGroupShell.queryShell({
    ...coalesceGroupParams,
    query:
      "SELECT only('USD', coalesce(balance, balance)), count(*) FROM postings GROUP BY only('USD', coalesce(balance, balance))",
  });
  assert(
    (scalarOnlyCoalesce.table?.rows.length ?? 0) > 1,
    "GROUP BY only('USD', coalesce(balance, balance)) still answers through LedgerShellService (w31-routine/542)",
  );
  console.log(
    "✓ GROUP BY coalesce(…) over inventories and sets is refused while scalar forms answer (w31-routine/542)",
  );
}

async function verifyValueTargets(): Promise<void> {
  // value(position, 'CCY') target (w23-routine/184): the raw engine ignores a target
  // it cannot resolve and returns units, so the query path refuses a literal
  // target the ledger does not name — and a named one still answers.
  const bogusValue = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT value(position, 'BOGUS') FROM postings",
  );
  assert(
    bogusValue.rows.length === 0 &&
      bogusValue.errors.some(
        (e) =>
          e.severity === "error" && e.message.includes('value() target "BOGUS"'),
      ),
    "the query path refuses an unknown value() target",
  );
  const rawBogusValue = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT value(position, 'BOGUS') FROM postings"),
  );
  assert(
    rawBogusValue.rows.length > 0 &&
      !rawBogusValue.errors.some((e) => e.severity === "error"),
    "raw engine still ignores an unknown value() target (the guard is load-bearing)",
  );
  const knownValue = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT value(position, 'USD') FROM postings",
  );
  assert(
    knownValue.rows.length > 0 &&
      !knownValue.errors.some((e) => e.severity === "error"),
    "a ledger-named value() target still answers through the guard",
  );
}

async function verifyParenthesizedValueTargets(): Promise<void> {
  // w31-routine/531: parenthesized literal currency targets bypass a bare
  // LITERAL match; the shell refuses unknown/wrong-case ones while allowing
  // known currency and non-literal controls.
  const valueParenSource = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    '2026-01-02 * "Lunch"',
    "  Expenses:Food  10.00 USD",
    "  Assets:Cash   -10.00 USD",
    "",
  ].join("\n");
  const rawParenBogusValue = await withLedger(
    { "main.bean": valueParenSource },
    "main.bean",
    (ledger) =>
      ledger.query("SELECT value(position, ('BOGUS')) FROM postings LIMIT 2"),
  );
  assert(
    rawParenBogusValue.rows.length === 2 &&
      !rawParenBogusValue.errors.some((e) => e.severity === "error"),
    "raw engine still ignores a parenthesized unknown value() target (the guard is load-bearing)",
  );
  const valueParenShell = new LedgerShellService(
    singleFileRepoFactory(valueParenSource) as never,
    {} as never,
  );
  const valueParenParams = {
    ledgerId: "synthetic/bql-value-target-parens",
    userId: undefined,
  };
  for (const [query, target] of [
    ["SELECT value(position, ('BOGUS')) FROM postings LIMIT 2", "BOGUS"],
    ["SELECT value(position, (('BOGUS'))) FROM postings LIMIT 2", "BOGUS"],
    ["SELECT value(position, ( 'usd' )) FROM postings LIMIT 2", "usd"],
    ['SELECT value(sum(position), ("BOGUS")) FROM postings', "BOGUS"],
  ]) {
    const expected = (err: unknown) =>
      err instanceof BadUserInputError &&
      err.message.includes(`value() target "${target}"`);
    await rejects(
      () => valueParenShell.queryShell({ ...valueParenParams, query }),
      expected,
    );
    await rejects(
      () => valueParenShell.queryShellText({ ...valueParenParams, query }),
      expected,
    );
  }
  const parenKnownRes = await valueParenShell.queryShell({
    ...valueParenParams,
    query: "SELECT value(position, ('USD')) FROM postings LIMIT 2",
  });
  deepStrictEqual(
    parenKnownRes.table?.rows,
    [[{ USD: "10.00" }], [{ USD: "-10.00" }]],
    "LedgerShellService allows a parenthesized ledger-named value() target",
  );
  const parenDateRes = await valueParenShell.queryShell({
    ...valueParenParams,
    query: "SELECT value(position, (date('2026-01-02'))) FROM postings LIMIT 2",
  });
  deepStrictEqual(
    parenDateRes.table?.rows,
    [[{ USD: "10.00" }], [{ USD: "-10.00" }]],
    "LedgerShellService abstains on a parenthesized date value() target",
  );
  console.log(
    "✓ LedgerShellService refuses parenthesized unknown/wrong-case value() targets and allows known/date controls (w31-routine/531)",
  );
}

async function verifyJoinstrArity(): Promise<void> {
  // joinstr arity (w23-routine/186): the raw engine appends the extra arguments to the
  // joined list, so the query path refuses them and the one-argument form
  // still answers.
  const rawJoinstr = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT joinstr(tags, ',') FROM postings LIMIT 1"),
  );
  assert(
    rawJoinstr.rows.length === 1 &&
      !rawJoinstr.errors.some((e) => e.severity === "error"),
    "raw engine still accepts a two-argument joinstr (the guard is load-bearing)",
  );
  const guardedJoinstr = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT joinstr(tags, ',') FROM postings LIMIT 1",
  );
  assert(
    guardedJoinstr.rows.length === 0 &&
      guardedJoinstr.errors.some(
        (e) =>
          e.severity === "error" && e.message.includes("joinstr takes one"),
      ),
    "the query path refuses a two-argument joinstr",
  );
  const oneArgJoinstr = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT joinstr(tags) FROM postings LIMIT 1",
  );
  assert(
    oneArgJoinstr.rows.length === 1 &&
      !oneArgJoinstr.errors.some((e) => e.severity === "error"),
    "one-argument joinstr still answers through the guard",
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
  // A skipped side's unknown name is refused, as when both sides ran.
  for (const query of [
    "SELECT account WHERE account = 'none' AND nosuchcol = 1",
    "SELECT account WHERE account = 'none' AND nosuchfn(date) = 1",
    "SELECT account WHERE number = 999 AND cost_number BETWEEN 1 AND 2 AND nosuchcol = 1",
    "SELECT count(*) WHERE TRUE OR nosuchcol = 1",
    "SELECT account FROM year = 2020 AND nosuchcol = 1",
    "SELECT account GROUP BY account HAVING count(*) > 9 AND nosuchfn(account) = 1",
    "PRINT FROM year = 2020 AND nosuchcol = 1",
  ]) {
    await rejects(
      () => shell.queryShell({ ledgerId: "synthetic/logical-guards", userId: undefined, query }),
      { name: BadUserInputError.name, message: /not found|no function matches/ },
      `${query} names what it cannot find (w6/037)`,
    );
  }
  console.log("✓ AND and OR stop at the side that decides them, as stock (w6/037)");
}

async function verifyBooleanPredicates(): Promise<void> {
  await verifyLogicalGuards();
  // A parenthesized predicate compared to a bool is bool = bool (w23-routine/193): the
  // mixed-comparison guard keeps the group instead of stripping it into a
  // phantom `2 = TRUE`, so the engine answers.
  const boolPredicate = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT (1 < 2) = TRUE AS e FROM postings LIMIT 1",
  );
  assert(
    boolPredicate.rows.length === 1 &&
      !boolPredicate.errors.some((e) => e.severity === "error"),
    "a parenthesized predicate compared to a bool is not called mixed",
  );
  const scalarGroup = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT payee, count(*) FROM postings GROUP BY payee",
  );
  assert(
    scalarGroup.rows.length === 2,
    "scalar grouping still answers through the guard",
  );
}

async function verifyGroupCoverage(): Promise<void> {
  // GROUP-BY coverage (w23-routine/131): the raw engine reports each group's
  // first-row value for bare non-grouped columns while stock refuses, so
  // the query path refuses — and covered grouping still answers.
  const rawUncovered = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT account, date, count(*) FROM postings GROUP BY account"),
  );
  const checkingDates = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query(
      "SELECT DISTINCT date FROM postings WHERE account = 'Assets:Checking'",
    ),
  );
  assert(
    rawUncovered.rows.length === 3 &&
      checkingDates.rows.length === 2 &&
      !rawUncovered.errors.some((e) => e.severity === "error"),
    "raw engine still reports first-row dates for bare grouped columns (the guard is load-bearing)",
  );
  const guardedUncovered = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT account, date, count(*) FROM postings GROUP BY account",
  );
  assert(
    guardedUncovered.rows.length === 0 &&
      guardedUncovered.errors.some(
        (e) =>
          e.severity === "error" && e.message.includes('Bare column "date"'),
      ),
    "the query path refuses the uncovered bare column and names it",
  );
  const misspelledGroup = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT account, count(*) GROUP BY accnt",
  );
  assert(
    misspelledGroup.rows.length === 0 &&
      misspelledGroup.errors.some(
        (e) => e.severity === "error" && e.message.includes("column 'accnt' not found"),
      ),
    "a misspelled GROUP BY key reports the unknown column",
  );
  const coveredGroup = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT account, count(*) FROM postings GROUP BY account",
  );
  assert(
    coveredGroup.rows.length === 3,
    "covered grouping still answers through the guard",
  );
}

async function verifyNestedGroupCoverage(): Promise<void> {
  // w31-routine/529: per-scope GROUP-BY coverage across subqueries with inner
  // parens, nested grouped subqueries, and parenthesized bare columns/keys.
  const coverageShell = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": FILES["main.beancount"],
      "accounts.beancount": FILES["accounts.beancount"],
    }) as never,
    {} as never,
  );
  const coverageParams = {
    ledgerId: "synthetic/bql-group-by-coverage",
    userId: undefined,
  };
  for (const query of [
    "SELECT account, date, count(*) FROM (SELECT account, lower(payee) AS p, date FROM postings) GROUP BY account",
    "SELECT account, date, count(*) FROM (SELECT account, date FROM postings WHERE (year = 2024)) GROUP BY account",
    "SELECT account, date, count(*) FROM (SELECT account, date FROM postings GROUP BY account, date) GROUP BY account",
    "SELECT account, n FROM (SELECT account, date, count(*) AS n FROM postings GROUP BY account)",
    "SELECT account, (date), count(*) FROM postings GROUP BY account",
    "SELECT account, ((date)) AS d, count(*) FROM postings GROUP BY account",
  ]) {
    await rejects(
      () => coverageShell.queryShell({ ...coverageParams, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes('Bare column "date"'),
    );
  }
  const plainGroupedByDate = await coverageShell.queryShell({
    ...coverageParams,
    query:
      "SELECT account, date, count(*) FROM postings GROUP BY account, date ORDER BY account, date",
  });
  for (const query of [
    "SELECT account, date, count(*) FROM postings GROUP BY account, (date) ORDER BY account, date",
    "SELECT account, (date), count(*) FROM postings GROUP BY account, (date) ORDER BY account, date",
  ]) {
    const parenGrouped = await coverageShell.queryShell({
      ...coverageParams,
      query,
    });
    deepStrictEqual(
      parenGrouped.table?.rows,
      plainGroupedByDate.table?.rows,
      `parenthesized GROUP BY key matches plain GROUP BY: ${query}`,
    );
    assert(
      parenGrouped.table?.rows.length === 4,
      `parenthesized GROUP BY key returns all 4 account/date groups: ${query}`,
    );
  }
  console.log(
    "✓ LedgerShellService enforces GROUP-BY coverage across nested subqueries and parenthesized columns/keys (w31-routine/529)",
  );

  // w31-routine/591: explicit `AS` aliases shadow bare columns of the same name
  // for unparenthesized single-identifier `GROUP BY` keys (and duplicate aliases
  // bind to the last declaring item), while parenthesized `(name)` binds to the
  // underlying column instead.
  const rawShadowedAlias = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT date, account AS date, sum(position) GROUP BY date"),
  );
  assert(
    rawShadowedAlias.rows.length === 3 &&
      !rawShadowedAlias.errors.some((e) => e.severity === "error"),
    "raw engine still returns arbitrary first-row dates when an AS alias shadows a bare column (w31-routine/591)",
  );
  for (const [query, column] of [
    ["SELECT date, account AS date, sum(position) GROUP BY date", '"date"'],
    [
      "SELECT account, date AS account, sum(position) GROUP BY account",
      '"account"',
    ],
    ["SELECT date, year(date) AS date, sum(position) GROUP BY date", '"date"'],
    ['SELECT date, account AS "date", sum(position) GROUP BY date', '"date"'],
    ["SELECT date AS d, account AS d, sum(position) GROUP BY d", '"date"'],
    [
      "SELECT date, account AS date, sum(position) GROUP BY (date), 1",
      '"account"',
    ],
    [
      "SELECT date AS d, count(*) FROM (SELECT account AS d, date) GROUP BY (d)",
      '"date"',
    ],
  ] as const) {
    await rejects(
      () => coverageShell.queryShell({ ...coverageParams, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes(`Bare column ${column}`),
    );
  }
  for (const [query, expectedRows] of [
    ["SELECT date AS date, sum(position) GROUP BY date", 2],
    ["SELECT account AS acct, sum(position) GROUP BY acct", 3],
    ["SELECT date, account AS date, sum(position) GROUP BY 1, 2", 4],
    ["SELECT date, account AS date, sum(position) GROUP BY 1, date", 4],
    ["SELECT date AS d, account AS d, sum(position) GROUP BY 1, 2", 4],
    ["SELECT date, account AS date", 4],
  ] as const) {
    const allowed = await coverageShell.queryShell({ ...coverageParams, query });
    assert(
      allowed.table?.rows.length === expectedRows,
      `valid aliased query returned ${allowed.table?.rows.length} rows instead of ${expectedRows}: ${query}`,
    );
  }
  console.log(
    "✓ LedgerShellService refuses bare columns shadowed by same-named or duplicate AS aliases (w31-routine/591)",
  );

  // w31-routine/632: the engine reads an expression of a non-grouped column on
  // the group's first row, as it reads the bare column, so the query path
  // refuses it, beside an aggregate too, and keeps functions of a key and
  // aggregates of expressions.
  const rawExpression = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query(
      "SELECT account, day(date) AS d, sum(number) + number AS s, count(*) AS n FROM postings GROUP BY account ORDER BY account",
    ),
  );
  const checkingDays = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query(
      "SELECT DISTINCT day(date) FROM postings WHERE account = 'Assets:Checking'",
    ),
  );
  assert(
    !rawExpression.errors.some((e) => e.severity === "error") &&
      rawExpression.rows.length === 3 &&
      checkingDays.rows.length === 2,
    "raw engine still reads an expression of a non-grouped column on the group's first row (the guard is load-bearing)",
  );
  for (const [query, target] of [
    [
      "SELECT account, day(date) AS d, count(*) FROM postings GROUP BY account",
      '"day(date)"',
    ],
    [
      "SELECT account, abs(number), count(*) FROM postings GROUP BY account",
      '"abs(number)"',
    ],
    [
      "SELECT account, sum(number) + number AS s FROM postings GROUP BY account",
      '"sum(number) + number"',
    ],
    [
      "SELECT account AS date, day(date) AS d, count(*) GROUP BY date",
      '"day(date)"',
    ],
  ] as const) {
    await rejects(
      () => coverageShell.queryShell({ ...coverageParams, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes(`Target ${target} reads column`),
    );
  }
  for (const [query, expectedRows] of [
    [
      "SELECT account, length(account) AS len, count(*) GROUP BY account",
      3,
    ],
    [
      "SELECT year(date) AS y, day(date) AS d, count(*) GROUP BY y, d",
      2,
    ],
    ["SELECT year(date) + 1 AS z, count(*) GROUP BY year(date)", 1],
    [
      "SELECT account, min(day(date)) AS lo, max(day(date)) AS hi GROUP BY account",
      3,
    ],
    [
      "SELECT account, day(first(date)) AS d, sum(number) + first(number) AS s GROUP BY account",
      3,
    ],
  ] as const) {
    const allowed = await coverageShell.queryShell({ ...coverageParams, query });
    assert(
      allowed.table?.rows.length === expectedRows,
      `covered expression query returned ${allowed.table?.rows.length} rows instead of ${expectedRows}: ${query}`,
    );
  }
  console.log(
    "✓ LedgerShellService refuses expressions of non-grouped columns and keeps functions of keys and aggregates (w31-routine/632)",
  );
}

async function verifyDuplicateAliases(): Promise<void> {
  // w31-routine/610: duplicate `AS` aliases in `GROUP BY` and `FROM (SELECT …)`
  // subqueries resolve last-wins across all 5 BQL guards and rewriters
  // (`inventory-group-by-guard`, `stock-group-keys`, `stock-meta-comparisons`).
  const dupAliasFiles = {
    "main.bean": [
      "2026-01-01 open Assets:Bank:Checking",
      "2026-01-01 open Expenses:QA:Food",
      "2026-01-01 open Income:Salary",
      "2026-01-02 price EUR 1.10 USD",
      "2026-01-02 price QAVTI 160.00 USD",
      '2026-01-02 * "QA-Employer" "Paycheck" #work #trip',
      "  num: 5",
      "  Assets:Bank:Checking   1000.00 USD",
      "  Income:Salary         -1000.00 USD",
      '2026-01-03 * "CafeA" "Coffee1" #trip #work',
      "  Expenses:QA:Food          4.5 USD",
      "  Assets:Bank:Checking     -4.5 USD",
      '2026-01-04 * "CafeB" "Coffee2" #work #trip',
      "  Expenses:QA:Food          4.50 USD",
      "  Assets:Bank:Checking     -4.50 USD",
      '2026-01-05 * "Hotel" "Trip"',
      "  Expenses:QA:Food        300.00 EUR",
      "  Assets:Bank:Checking   -300.00 EUR",
      '2026-01-06 * "Broker" "Buy lot"',
      "  Expenses:QA:Food          2 QAVTI {150.00 USD}",
      "  Assets:Bank:Checking   -300.00 USD",
    ].join("\n"),
  };
  const dupAliasShell = new LedgerShellService(
    fileMapRepoFactory(dupAliasFiles) as never,
    {} as never,
  );
  const dupAliasParams = {
    ledgerId: "synthetic/bql-duplicate-aliases",
    userId: undefined,
  };
  for (const [query, marker] of [
    [
      "SELECT first(account) AS x, balance AS x, count(*) GROUP BY x",
      "inventory column balance",
    ],
    [
      "SELECT first(account) AS x, tags AS x, count(*) GROUP BY x",
      "tags is a set",
    ],
    [
      "SELECT balance, count(*) FROM (SELECT account AS balance, balance) GROUP BY balance",
      "inventory column balance",
    ],
  ] as const) {
    await rejects(
      () => dupAliasShell.queryShell({ ...dupAliasParams, query }),
      (err: unknown) =>
        err instanceof BadUserInputError && err.message.includes(marker),
    );
  }
  // Since 0.25 cost() and value() read a subquery's inventory as stock does
  // (w6/m14).
  for (const [call, expected] of [
    ["cost(b)", { USD: "309.00", EUR: "300.00" }],
    ["value(b)", { USD: "329.00", EUR: "300.00" }],
  ] as const) {
    const summed = await dupAliasShell.queryShell({
      ...dupAliasParams,
      query: `SELECT ${call} FROM (SELECT account AS b, sum(position) AS b WHERE account = 'Expenses:QA:Food' GROUP BY account)`,
    });
    deepStrictEqual(
      summed.table?.rows,
      [[expected]],
      `${call} reads the inventory the duplicate alias names last (w31-routine/610)`,
    );
  }
  const scalarLastSubquery = await dupAliasShell.queryShell({
    ...dupAliasParams,
    query: "SELECT x, count(*) FROM (SELECT balance AS x, account AS x) GROUP BY x",
  });
  assert(
    scalarLastSubquery.table?.rows.length === 3,
    `duplicate subquery alias resolving to scalar account should return 3 account groups, got ${scalarLastSubquery.table?.rows.length} (w31-routine/610)`,
  );
  const numberDupGroup = await dupAliasShell.queryShell({
    ...dupAliasParams,
    query:
      "SELECT first(account) AS x, number AS x, count(*) WHERE account = 'Expenses:QA:Food' GROUP BY x",
  });
  assert(
    numberDupGroup.table?.rows.length === 3 &&
      numberDupGroup.table.rows.some((row) => row[2] === 2),
    `duplicate alias resolving to number should merge 4.5 and 4.50 into 3 groups (w31-routine/610)`,
  );
  const metaDupSubquery = await dupAliasShell.queryShell({
    ...dupAliasParams,
    query:
      "SELECT * FROM (SELECT account AS m, entry_meta('num') AS m WHERE payee = 'QA-Employer') WHERE m = '5'",
  });
  assert(
    metaDupSubquery.table?.rows.length === 2,
    `duplicate subquery alias resolving to entry_meta('num') should return 2 rows, got ${metaDupSubquery.table?.rows.length} (w31-routine/610)`,
  );
  console.log(
    "✓ LedgerShellService resolves duplicate AS aliases last-wins across all 5 BQL guards/rewriters (w31-routine/610)",
  );
}

async function verifyMixedTypeComparisons(): Promise<void> {
  // Mixed-type comparison (w23-routine/132): the raw engine filters everything out
  // instead of coercing, while the typed form matches and stock refuses,
  // so the query path refuses the mixed =/!=/IN forms — and same-typed
  // comparisons still answer.
  const rawMixedEq = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT count(*) FROM postings WHERE date = '2024-01-15'"),
  );
  const rawTypedEq = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT count(*) FROM postings WHERE date = 2024-01-15"),
  );
  assert(
    JSON.stringify(rawMixedEq.rows) === "[[0]]" &&
      JSON.stringify(rawTypedEq.rows) === "[[2]]" &&
      !rawMixedEq.errors.some((e) => e.severity === "error"),
    "raw engine still filters out mixed-type equality (the guard is load-bearing)",
  );
  for (const [query, marker] of [
    ["SELECT count(*) FROM postings WHERE date = '2024-01-15'", "Mixed-type comparison"],
    ["SELECT count(*) FROM postings WHERE number = '3000'", "Mixed-type comparison"],
    ["SELECT count(*) FROM postings WHERE date IN ('2024-01-15')", "IN compares"],
  ]) {
    const guardedMixed = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      query,
    );
    assert(
      guardedMixed.rows.length === 0 &&
        guardedMixed.errors.some(
          (e) => e.severity === "error" && e.message.includes(marker),
        ),
      `the query path refuses ${query.slice(query.indexOf("WHERE"))}`,
    );
  }
  const typedEq = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM postings WHERE number = 3000",
  );
  assert(
    JSON.stringify(typedEq.rows) === `[{"count(*)":1}]`,
    "same-typed numeric comparison still answers through the guard",
  );
}

async function verifyParenthesizedMixedTypes(): Promise<void> {
  // w31-routine/530: parenthesized IN / NOT IN operands and elements and
  // parenthesized boolean predicate groups must be refused instead of silently
  // answering 0 rows or all rows, while valid parenthesized controls pass.
  const mixedParenSource = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    '2026-08-28 * "NETFLIX" "Subscription"',
    "  Expenses:Food  10.00 USD",
    "  Assets:Cash   -10.00 USD",
    "",
  ].join("\n");
  const rawParenNotIn = await withLedger(
    { "main.bean": mixedParenSource },
    "main.bean",
    (ledger) =>
      ledger.query(
        "SELECT account FROM postings WHERE (date) NOT IN ('2026-08-28')",
      ),
  );
  const rawParenPredNeq = await withLedger(
    { "main.bean": mixedParenSource },
    "main.bean",
    (ledger) =>
      ledger.query("SELECT account FROM postings WHERE (1 = 1) != 'true'"),
  );
  assert(
    rawParenNotIn.rows.length === 2 &&
      !rawParenNotIn.errors.some((e) => e.severity === "error") &&
      rawParenPredNeq.rows.length === 2 &&
      !rawParenPredNeq.errors.some((e) => e.severity === "error"),
    "raw engine still silently returns all rows on parenthesized NOT IN / bool != str (the guard is load-bearing)",
  );
  const mixedParenShell = new LedgerShellService(
    singleFileRepoFactory(mixedParenSource) as never,
    {} as never,
  );
  const mixedParenParams = {
    ledgerId: "synthetic/bql-mixed-comparison-parens",
    userId: undefined,
  };
  for (const [query, marker] of [
    [
      "SELECT account FROM postings WHERE (date) IN ('2026-08-28')",
      "IN compares date to str",
    ],
    [
      "SELECT account FROM postings WHERE (date) NOT IN ('2026-08-28')",
      "IN compares date to str",
    ],
    [
      "SELECT account FROM postings WHERE date IN (('2026-08-28'))",
      "IN compares date to str",
    ],
    [
      "SELECT account FROM postings WHERE (year) IN ('2026')",
      "IN compares number to str",
    ],
    [
      "SELECT account FROM postings WHERE (year) NOT IN ('2026')",
      "IN compares number to str",
    ],
    [
      "SELECT account FROM postings WHERE (1 = 1) = 'true'",
      "bool compared to str with =",
    ],
    [
      "SELECT account FROM postings WHERE (1 = 1) != 'true'",
      "bool compared to str with !=",
    ],
    [
      "SELECT account FROM postings WHERE (date = '2026-08-28') = true",
      "date compared to str with =",
    ],
  ]) {
    await rejects(
      () => mixedParenShell.queryShell({ ...mixedParenParams, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("Mixed-type comparison") &&
        err.message.includes(marker),
    );
    await rejects(
      () => mixedParenShell.queryShellText({ ...mixedParenParams, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("Mixed-type comparison") &&
        err.message.includes(marker),
    );
  }
  const expectedParenAccounts = [["Assets:Cash"], ["Expenses:Food"]];
  for (const query of [
    "SELECT account FROM postings WHERE (1 < 2) = TRUE ORDER BY account",
    "SELECT account FROM postings WHERE (date) IN (2026-08-28) ORDER BY account",
    "SELECT account FROM postings WHERE date IN ((2026-08-28)) ORDER BY account",
    "SELECT account FROM postings WHERE (1 = 1) != FALSE ORDER BY account",
    "SELECT account FROM postings WHERE (payee = 'NETFLIX') = TRUE ORDER BY account",
  ]) {
    const res = await mixedParenShell.queryShell({
      ...mixedParenParams,
      query,
    });
    deepStrictEqual(res.table?.rows, expectedParenAccounts, query);
  }
  console.log(
    "✓ LedgerShellService refuses parenthesized IN / NOT IN and parenthesized bool-predicate mixed comparisons (w31-routine/530)",
  );

  // w31-routine/535: units, convert, account_balance, abs, neg, weekday,
  // startswith, and endswith in mixed-type = / != / IN / NOT IN comparisons.
  for (const [query, expected] of [
    ["SELECT units(position) = 'x' FROM postings LIMIT 1", "[[false]]"],
    ["SELECT convert(position, 'USD') = 1 FROM postings LIMIT 1", "[[false]]"],
    ["SELECT account_balance = 1 FROM postings LIMIT 1", "[[false]]"],
    ["SELECT account FROM postings WHERE number IN (units(position))", "[]"],
    ["SELECT account FROM postings WHERE abs(number) IN ('10.00')", "[]"],
    [
      "SELECT account FROM postings WHERE neg(number) NOT IN ('-10.00')",
      '[["Expenses:Food"],["Assets:Cash"]]',
    ],
    ["SELECT weekday(date) = 3 FROM postings LIMIT 1", "[[false]]"],
    ["SELECT weekday(date) != 3 FROM postings LIMIT 1", "[[true]]"],
    [
      "SELECT startswith(account, 'Assets') = 'true' FROM postings LIMIT 1",
      "[[false]]",
    ],
    [
      "SELECT endswith(account, 'Cash') = 'true' FROM postings LIMIT 1",
      "[[false]]",
    ],
  ] as const) {
    const raw = await withLedger(
      { "main.bean": mixedParenSource },
      "main.bean",
      (ledger) => ledger.query(query),
    );
    assert(
      JSON.stringify(raw.rows) === expected &&
        !raw.errors.some((e) => e.severity === "error"),
      `raw engine still silently evaluates ${query} as ${expected} (the guard is load-bearing, w31-routine/535)`,
    );
  }
  for (const [query, marker] of [
    [
      "SELECT abs(number) = '10.00' FROM postings LIMIT 2",
      "number compared to str with =",
    ],
    [
      "SELECT account FROM postings WHERE abs(number) IN ('10.00')",
      "IN compares number to str values",
    ],
    [
      "SELECT neg(number) = '-10.00' FROM postings LIMIT 2",
      "number compared to str with =",
    ],
    [
      "SELECT account FROM postings WHERE neg(number) NOT IN ('-10.00')",
      "IN compares number to str values",
    ],
    [
      "SELECT weekday(date) = 3 FROM postings LIMIT 2",
      "str compared to number with =",
    ],
    [
      "SELECT weekday(date) != 3 FROM postings LIMIT 2",
      "str compared to number with !=",
    ],
    [
      "SELECT startswith(account, 'Assets') = 'true' FROM postings LIMIT 2",
      "bool compared to str with =",
    ],
    [
      "SELECT endswith(account, 'Cash') = 'true' FROM postings LIMIT 2",
      "bool compared to str with =",
    ],
    [
      "SELECT account FROM postings WHERE number IN (units(position))",
      "IN compares number to composite values",
    ],
    [
      "SELECT account FROM postings WHERE number IN (convert(position, 'USD'))",
      "IN compares number to composite values",
    ],
    [
      "SELECT account FROM postings WHERE date IN (account_balance)",
      "IN compares date to composite values",
    ],
  ]) {
    await rejects(
      () => mixedParenShell.queryShell({ ...mixedParenParams, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("Mixed-type comparison") &&
        err.message.includes(marker),
      `queryShell refuses ${query} with ${marker} (w31-routine/535)`,
    );
    await rejects(
      () => mixedParenShell.queryShellText({ ...mixedParenParams, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("Mixed-type comparison") &&
        err.message.includes(marker),
      `queryShellText refuses ${query} with ${marker} (w31-routine/535)`,
    );
  }
  for (const query of [
    "SELECT units(position) = 'x' FROM postings LIMIT 2",
    "SELECT units(position) = 1 FROM postings LIMIT 2",
    "SELECT convert(position, 'USD') = 1 FROM postings LIMIT 2",
    "SELECT account_balance = 1 FROM postings LIMIT 2",
  ]) {
    await rejects(
      () => mixedParenShell.queryShell({ ...mixedParenParams, query }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes("composite BQL values"),
      `queryShell refuses composite mixed comparison ${query} (w31-routine/535)`,
    );
  }
  await rejects(
    () =>
      mixedParenShell.queryShell({
        ...mixedParenParams,
        query: "SELECT weekday(date) + '!' FROM postings LIMIT 1",
      }),
    (err: unknown) =>
      err instanceof BadUserInputError &&
      err.message.includes("String concatenation with +"),
    "queryShell refuses weekday(date) + '!' with stringConcatError (w31-routine/535)",
  );
  for (const [query, expectedRows] of [
    [
      "SELECT account FROM postings WHERE abs(number) = 10.00 ORDER BY account",
      expectedParenAccounts,
    ],
    [
      "SELECT account FROM postings WHERE neg(number) = -10.00 ORDER BY account",
      [["Expenses:Food"]],
    ],
    [
      "SELECT account FROM postings WHERE weekday(date) = 'Fri' ORDER BY account",
      expectedParenAccounts,
    ],
    [
      "SELECT account FROM postings WHERE startswith(account, 'Assets') = TRUE ORDER BY account",
      [["Assets:Cash"]],
    ],
    [
      "SELECT account FROM postings WHERE endswith(account, 'Cash') = FALSE ORDER BY account",
      [["Expenses:Food"]],
    ],
    [
      "SELECT account FROM postings WHERE units(position) IS NOT NULL ORDER BY account",
      expectedParenAccounts,
    ],
  ] as const) {
    const res = await mixedParenShell.queryShell({
      ...mixedParenParams,
      query,
    });
    deepStrictEqual(res.table?.rows, expectedRows, query);
  }
  console.log(
    "✓ LedgerShellService refuses mixed-type comparisons on units, convert, account_balance, abs, neg, weekday, startswith, and endswith (w31-routine/535)",
  );
}

async function verifyIntegerMagnitudes(): Promise<void> {
  // Integer magnitudes (w23-routine/133): the raw engine throws on dead-zone
  // literals, silently truncates LIMIT past 2^32 to its low 32 bits,
  // misreports past-MAX literals as a position-0 syntax error, and
  // NULLs constant overflow — so the pipeline routes the dead zone
  // through decimal() and caps huge LIMITs, and the query path refuses
  // the rest. Stock oracle (beanquery 0.2.0, run 2026-10-28): dead-zone
  // and MAX literals exact, MAX+5-5 exact, LIMIT 2^32 returns all rows.
  let deadZoneThrew = "";
  try {
    await withLedger(FILES, "main.beancount", (ledger) =>
      ledger.query("SELECT 9007199254740992"),
    );
  } catch (error) {
    deadZoneThrew = String(error);
  }
  assert(
    deadZoneThrew.includes("can't be represented as a JavaScript number"),
    "raw engine still throws serializing a dead-zone literal (the rewrite is load-bearing)",
  );
  let intCallThrew = "";
  try {
    await withLedger(FILES, "main.beancount", (ledger) =>
      ledger.query("SELECT int('9007199254740992')"),
    );
  } catch (error) {
    intCallThrew = String(error);
  }
  assert(
    intCallThrew.includes("can't be represented as a JavaScript number"),
    "raw engine still throws serializing a dead-zone int() (the call rule is load-bearing)",
  );
  const rawTruncatedLimit = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT * FROM postings LIMIT 4294967296"),
  );
  const rawPlusOneLimit = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT * FROM postings LIMIT 4294967297"),
  );
  assert(
    rawTruncatedLimit.rows.length === 0 &&
      rawPlusOneLimit.rows.length === 1 &&
      !rawTruncatedLimit.errors.some((e) => e.severity === "error"),
    "raw engine still keeps only the low 32 LIMIT bits, silently (the cap is load-bearing)",
  );
  const rawPastMax = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT 79228162514264337593543950336"),
  );
  assert(
    rawPastMax.rows.length === 0 &&
      rawPastMax.errors.some(
        (e) =>
          e.severity === "error" && /^syntax error at position \d/.test(e.message),
      ),
    "raw engine still misreports a past-MAX literal as a syntax error (the refusal is load-bearing)",
  );
  const rawOverflowNull = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT 79228162514264337593543950335 + 5 - 5"),
  );
  assert(
    JSON.stringify(rawOverflowNull.rows) === "[[null],[null],[null],[null]]" &&
      !rawOverflowNull.errors.some((e) => e.severity === "error"),
    "raw engine still NULLs transient constant overflow (the refusal is load-bearing)",
  );
  const rescuedDeadZone = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT 9007199254740992"),
  );
  assert(
    JSON.stringify(rescuedDeadZone.rows) ===
      `[{"decimal('9007199254740992')":"9007199254740992"},{"decimal('9007199254740992')":"9007199254740992"},{"decimal('9007199254740992')":"9007199254740992"},{"decimal('9007199254740992')":"9007199254740992"}]`,
    "pipelined dead-zone literal answers its exact digits",
  );
  const rescuedIntCall = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT int('9007199254740992')"),
  );
  assert(
    JSON.stringify(rescuedIntCall.rows) ===
      JSON.stringify(rescuedDeadZone.rows),
    "pipelined dead-zone int() answers the same exact digits",
  );
  const rewrittenPredicate = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine(
      "SELECT count(*) FROM postings WHERE number = 9007199254740992",
    ),
  );
  assert(
    JSON.stringify(rewrittenPredicate.rows) === `[{"count(*)":0}]`,
    "rewritten dead-zone predicate still counts zero like the raw form",
  );
  const maxLiteral = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT 79228162514264337593543950335"),
  );
  assert(
    JSON.stringify(maxLiteral.rows) ===
      `[{"79228162514264337593543950335":"79228162514264337593543950335"},{"79228162514264337593543950335":"79228162514264337593543950335"},{"79228162514264337593543950335":"79228162514264337593543950335"},{"79228162514264337593543950335":"79228162514264337593543950335"}]`,
    "MAX literal still renders exactly through the pipeline",
  );
  const cappedLimit = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT * FROM postings LIMIT 4294967296"),
  );
  const uncappedLimit = await queryLedgerFiles(
    FILES,
    "main.beancount",
    "SELECT * FROM postings",
  );
  assert(
    cappedLimit.rows.length === 4 &&
      JSON.stringify(cappedLimit.rows) === JSON.stringify(uncappedLimit.rows),
    "pipelined LIMIT 2^32 answers every row like stock",
  );
  for (const [query, marker] of [
    ["SELECT 79228162514264337593543950336", "79228162514264337593543950335"],
    [
      "SELECT 79228162514264337593543950335 + 5 - 5",
      "overflows the maximum",
    ],
    // w31-routine/616: compound expressions and BETWEEN bounds.
    [
      "SELECT number + 1000000000000000 * 1000000000000000 FROM postings LIMIT 1",
      "overflows the maximum",
    ],
    [
      "SELECT 1000000000000000 * 1000000000000000 + number FROM postings LIMIT 1",
      "overflows the maximum",
    ],
    [
      "SELECT date FROM postings WHERE year BETWEEN 79228162514264337593543950335 + 1 AND 2030",
      "overflows the maximum",
    ],
    [
      "SELECT date FROM postings WHERE year BETWEEN 2000 AND 79228162514264337593543950335 + 1",
      "overflows the maximum",
    ],
  ]) {
    const refused = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      refused.rows.length === 0 &&
        refused.errors.some(
          (e) => e.severity === "error" && e.message.includes(marker),
        ),
      `the query path refuses ${query} naming ${marker}`,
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

async function verifyDecimalPrecision(): Promise<void> {
  // Decimal precision (w23-routine/160): the raw engine silently half-up rounds
  // literals whose mantissa exceeds MAX, and zeroes fractions past the
  // 28-place scale — stock renders both exactly — so the query path
  // refuses them. Trailing-zero mantissas that fit still answer exactly.
  const rawRoundedDecimal = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT 79228162514264337593543950334.9 LIMIT 1"),
  );
  assert(
    JSON.stringify(rawRoundedDecimal.rows) ===
      `[["79228162514264337593543950335"]]` &&
      !rawRoundedDecimal.errors.some((e) => e.severity === "error"),
    "raw engine still rounds an over-precision decimal to MAX, silently (the refusal is load-bearing)",
  );
  const rawZeroedScale = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT 0.00000000000000000000000000001 LIMIT 1"),
  );
  assert(
    JSON.stringify(rawZeroedScale.rows) ===
      `[["0.0000000000000000000000000000"]]` &&
      !rawZeroedScale.errors.some((e) => e.severity === "error"),
    "raw engine still zeroes a 29-place fraction, silently (the refusal is load-bearing)",
  );
  for (const query of [
    "SELECT 79228162514264337593543950334.9",
    "SELECT 0.00000000000000000000000000001",
    "SELECT count(*) FROM postings WHERE number = 79228162514264337593543950334.9",
  ]) {
    const refusedPrecision = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      refusedPrecision.rows.length === 0 &&
        refusedPrecision.errors.some(
          (e) =>
            e.severity === "error" &&
            e.message.includes("decimal precision"),
        ),
      `the query path refuses ${query} naming decimal precision`,
    );
  }
  const exactMantissa = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT 7922816251426433759354395033.50 LIMIT 1"),
  );
  assert(
    JSON.stringify(exactMantissa.rows) ===
      `[{"7922816251426433759354395033.5":"7922816251426433759354395033.5"}]`,
    "a trailing-zero mantissa that fits still answers exactly",
  );
  const unpipedLimit = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT * FROM postings LIMIT 4294967296",
  );
  assert(
    unpipedLimit.rows.length === 0 &&
      unpipedLimit.errors.some(
        (e) => e.severity === "error" && e.message.includes("32-bit page"),
      ),
    "the guard refuses an unpipelined huge LIMIT (backstop behind the cap)",
  );
  const smallArithmetic = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT 5 - 3"),
  );
  const smallLimit = await queryLedgerFiles(
    FILES,
    "main.beancount",
    normalizeBqlQueryForEngine("SELECT * FROM postings LIMIT 1"),
  );
  assert(
    JSON.stringify(smallArithmetic.rows) ===
      `[{"5 - 3":"2"},{"5 - 3":"2"},{"5 - 3":"2"},{"5 - 3":"2"}]` &&
      smallLimit.rows.length === 1,
    "small arithmetic and small LIMITs still answer through the pipeline",
  );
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

async function verifyMaskedNames(): Promise<void> {
  // Masked unknown names (w23-routine/135, w31-routine/521): the raw engine
  // resolves value-clause names lazily, so empty input masks unknown
  // functions/columns with a clean empty result — the query path re-runs
  // empties with every postings FROM filter/window and WHERE defeated (and
  // LIMIT 1 on SELECT only) and adopts name-shaped failures.
  const rawMasked = await withLedger(FILES, "main.beancount", (ledger) =>
    ledger.query("SELECT nosuchfn(payee) FROM postings WHERE FALSE LIMIT 1"),
  );
  assert(
    rawMasked.rows.length === 0 &&
      !rawMasked.errors.some((e) => e.severity === "error"),
    "raw engine still masks unknown names over empty input (the probe is load-bearing)",
  );
  // `OPEN ON 2099-01-01` summarizes every entry before it, so its input is not
  // empty: since 0.25 the engine reports the name there itself (w6/m14).
  for (const rawQuery of [
    "SELECT nosuchfn(payee) FROM year = 1999",
    "SELECT nosuchcol FROM CLOSE ON 2000-01-01",
    "BALANCES FROM year = 1999 WHERE nosuchcol = 1",
  ]) {
    const rawFromMasked = await withLedger(FILES, "main.beancount", (ledger) =>
      ledger.query(rawQuery),
    );
    assert(
      rawFromMasked.rows.length === 0 &&
        !rawFromMasked.errors.some((e) => e.severity === "error"),
      `raw engine still masks ${rawQuery} (w31-routine/521)`,
    );
  }
  for (const [query, marker] of [
    [
      "SELECT nosuchfn(payee) FROM postings WHERE FALSE LIMIT 1",
      "no function matches",
    ],
    [
      "SELECT nosuchcol FROM postings WHERE FALSE LIMIT 1",
      "not found",
    ],
    ["SELECT count(nosuchcol) FROM postings WHERE FALSE", "not found"],
    [
      "SELECT payee FROM postings WHERE FALSE ORDER BY nosuchfn(payee)",
      "no function matches",
    ],
    [
      "SELECT count(*) FROM postings WHERE FALSE GROUP BY nosuchfn(flag)",
      "no function matches",
    ],
    [
      "SELECT flag FROM postings WHERE FALSE GROUP BY flag HAVING nosuchfn(flag) = 1",
      "no function matches",
    ],
    [
      "SELECT * FROM (SELECT payee FROM postings WHERE FALSE LIMIT 5) WHERE nosuchfn(payee)",
      "no function matches",
    ],
  ]) {
    const unmasked = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      query,
    );
    assert(
      unmasked.rows.length === 0 &&
        unmasked.errors.some(
          (e) => e.severity === "error" && e.message.includes(marker),
        ),
      `the query path unmasks ${query}`,
    );
  }
  const goodEmpty = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT payee FROM postings WHERE FALSE LIMIT 1",
  );
  const goodEmptyCount = await queryLedgerFilesResult(
    FILES,
    "main.beancount",
    "SELECT count(*) FROM postings WHERE FALSE",
  );
  assert(
    goodEmpty.rows.length === 0 &&
      !goodEmpty.errors.some((e) => e.severity === "error") &&
      JSON.stringify(goodEmptyCount.rows) === "[[0]]" &&
      !goodEmptyCount.errors.some((e) => e.severity === "error"),
    "genuinely empty results stay clean through the probe",
  );
}

async function verifyShellMaskedNames(): Promise<void> {
  // w31-routine/521: postings FROM entry filters, OPEN ON / CLOSE ON windows,
  // and BALANCES probes (without LIMIT 1) through LedgerShellService.
  const maskedShell = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": FILES["main.beancount"],
      "accounts.beancount": FILES["accounts.beancount"],
    }) as never,
    {} as never,
  );
  const maskedParams = {
    ledgerId: "synthetic/unresolved-name-from",
    userId: undefined,
  };
  for (const [query, pattern] of [
    ["SELECT nosuchfn(payee) FROM year = 1999", /no function matches/i],
    ["SELECT nosuchcol FROM year = 1999", /not found/i],
    ["SELECT nosuchcol FROM year = 1999 WHERE TRUE", /not found/i],
    ["SELECT count(nosuchcol) FROM year = 1999", /not found/i],
    ["SELECT nosuchcol FROM OPEN ON 2099-01-01", /not found/i],
    ["SELECT nosuchcol FROM CLOSE ON 2000-01-01", /not found/i],
    ["SELECT date FROM year = 1999 ORDER BY nosuchcol", /not found/i],
    ["BALANCES FROM year = 1999 WHERE nosuchcol = 1", /not found/i],
    [
      "BALANCES FROM year = 1999 WHERE nosuchfn(account) = 1",
      /no function matches/i,
    ],
    ["BALANCES FROM CLOSE ON 2000-01-01 WHERE nosuchcol = 1", /not found/i],
    ["SELECT payee FROM OPEN ON 2099-01-01 nosuchcol = 1", /not found/i],
    ["SELECT * FROM (SELECT nosuchcol FROM year = 1999)", /not found/i],
    ["SELECT account FROM entries WHERE FALSE", /not found/i],
  ] as const) {
    const refused = { name: BadUserInputError.name, message: pattern };
    await rejects(
      () => maskedShell.queryShell({ ...maskedParams, query }),
      refused,
    );
    await rejects(
      () => maskedShell.queryShellText({ ...maskedParams, query }),
      refused,
    );
  }
  for (const [query, expected] of [
    ["SELECT payee FROM year = 1999", []],
    ["SELECT count(payee) FROM year = 1999", [[0]]],
    // Stock's four summarized opening postings, no payee (w6/m14).
    ["SELECT payee FROM OPEN ON 2099-01-01", [[null], [null], [null], [null]]],
    ["SELECT payee FROM CLOSE ON 2000-01-01", []],
    ["BALANCES FROM year = 1999 WHERE account ~ 'Assets'", []],
    ["SELECT accounts FROM #entries WHERE FALSE", []],
    ["SELECT open FROM accounts WHERE FALSE", []],
  ] as const) {
    const cleanRes = await maskedShell.queryShell({ ...maskedParams, query });
    deepStrictEqual(cleanRes.table?.rows, expected, query);
  }
  console.log(
    "✓ LedgerShellService unmasks FROM filters/windows and BALANCES without breaking valid empties (w31-routine/521)",
  );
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

async function verifyShellNamedWindows(): Promise<void> {
  // w31-routine/508: `#postings` rescues identically to `postings` and bare
  // across LedgerShellService (shared by MCP, REST, and GraphQL).
  const windowShell = new LedgerShellService(
    fileMapRepoFactory({
      "main.bean": FILES["main.beancount"],
      "accounts.beancount": FILES["accounts.beancount"],
    }) as never,
    {} as never,
  );
  for (const [bareQuery, postingsQuery, sigilledQuery] of [
    [
      "SELECT row_number() OVER (ORDER BY date), account LIMIT 2",
      "SELECT row_number() OVER (ORDER BY date), account FROM postings LIMIT 2",
      "SELECT row_number() OVER (ORDER BY date), account FROM #postings LIMIT 2",
    ],
    [
      "SELECT rank() OVER (ORDER BY date), account LIMIT 2",
      "SELECT rank() OVER (ORDER BY date), account FROM postings LIMIT 2",
      "SELECT rank() OVER (ORDER BY date), account FROM #postings LIMIT 2",
    ],
    [
      "SELECT dense_rank() OVER (ORDER BY date), account LIMIT 2",
      "SELECT dense_rank() OVER (ORDER BY date), account FROM postings LIMIT 2",
      "SELECT dense_rank() OVER (ORDER BY date), account FROM #postings LIMIT 2",
    ],
    [
      "SELECT row_number() OVER (ORDER BY date), account WHERE account = 'Assets:Checking' LIMIT 2",
      "SELECT row_number() OVER (ORDER BY date), account FROM postings WHERE account = 'Assets:Checking' LIMIT 2",
      "SELECT row_number() OVER (ORDER BY date), account FROM #postings WHERE account = 'Assets:Checking' LIMIT 2",
    ],
    // w31-routine/537: `AS from` / `AS "from"` aliases before `FROM postings`
    // and `FROM #postings` (including `ORDER BY from DESC`) match their bare
    // twins instead of mistaking the alias for `FROM`.
    [
      "SELECT account AS from, row_number() OVER (ORDER BY date) LIMIT 2",
      "SELECT account AS from, row_number() OVER (ORDER BY date) FROM postings LIMIT 2",
      "SELECT account AS from, row_number() OVER (ORDER BY date) FROM #postings LIMIT 2",
    ],
    [
      'SELECT account AS "from", row_number() OVER (ORDER BY date) LIMIT 2',
      'SELECT account AS "from", row_number() OVER (ORDER BY date) FROM postings LIMIT 2',
      'SELECT account AS "from", row_number() OVER (ORDER BY date) FROM #postings LIMIT 2',
    ],
    [
      "SELECT account AS from, row_number() OVER (ORDER BY date) ORDER BY from DESC LIMIT 2",
      "SELECT account AS from, row_number() OVER (ORDER BY date) FROM postings ORDER BY from DESC LIMIT 2",
      "SELECT account AS from, row_number() OVER (ORDER BY date) FROM #postings ORDER BY from DESC LIMIT 2",
    ],
  ]) {
    const [bareRes, postingsRes, sigilledRes] = await Promise.all(
      [bareQuery, postingsQuery, sigilledQuery].map((query) =>
        windowShell.queryShell({
          ledgerId: "synthetic/window-sigil",
          userId: undefined,
          query,
        }),
      ),
    );
    assert(
      (sigilledRes.table?.rows.length ?? 0) === 2 &&
        JSON.stringify(sigilledRes.table?.rows) ===
          JSON.stringify(postingsRes.table?.rows) &&
        JSON.stringify(sigilledRes.table?.rows) ===
          JSON.stringify(bareRes.table?.rows),
      `LedgerShellService matches bare and FROM postings for ${sigilledQuery}`,
    );
  }
  // w31-routine/514: parenthesized postings FROM entry filters and
  // `rewriteBqlBetween`'s string-bound `FROM payee BETWEEN` stay in default
  // postings scope and number rows identically to their unparenthesized forms,
  // while nested derived-table subqueries stay refused and `FROM CLEAR`
  // reaches `clearScopeError`.
  for (const [controlQuery, candidateQueries] of [
    [
      "SELECT account, row_number() OVER () FROM year = 2024 LIMIT 2",
      [
        "SELECT account, row_number() OVER () FROM (year = 2024) LIMIT 2",
        "SELECT account, row_number() OVER () FROM ((year = 2024)) LIMIT 2",
        "SELECT account, row_number() OVER () FROM (payee = 'Employer' OR payee = 'Store') LIMIT 2",
      ],
    ],
    [
      "SELECT account, row_number() OVER () FROM payee >= 'A' AND payee <= 'Z' LIMIT 2",
      [
        "SELECT account, row_number() OVER () FROM payee BETWEEN 'A' AND 'Z' LIMIT 2",
      ],
    ],
    [
      "SELECT account, rank() OVER (ORDER BY date) FROM year = 2024 LIMIT 3",
      [
        "SELECT account, rank() OVER (ORDER BY date) FROM (year = 2024) LIMIT 3",
      ],
    ],
    [
      "SELECT account, dense_rank() OVER (ORDER BY date) FROM payee >= 'A' AND payee <= 'Z' LIMIT 3",
      [
        "SELECT account, dense_rank() OVER (ORDER BY date) FROM payee BETWEEN 'A' AND 'Z' LIMIT 3",
      ],
    ],
  ] as const) {
    const controlRes = await windowShell.queryShell({
      ledgerId: "synthetic/window-from-filter",
      userId: undefined,
      query: controlQuery,
    });
    assert(
      (controlRes.table?.rows.length ?? 0) >= 2,
      `control window query returned rows: ${controlQuery}`,
    );
    for (const candidate of candidateQueries) {
      const candidateRes = await windowShell.queryShell({
        ledgerId: "synthetic/window-from-filter",
        userId: undefined,
        query: candidate,
      });
      deepStrictEqual(
        candidateRes.table?.rows,
        controlRes.table?.rows,
        `LedgerShellService numbers ${candidate} identically to ${controlQuery}`,
      );
    }
  }
  // Since 0.25 the engine runs CLEAR and numbers its rows (w6/m14).
  const clearWindow = await windowShell.queryShell({
    ledgerId: "synthetic/window-from-filter",
    userId: undefined,
    query: "SELECT account, row_number() OVER () FROM CLEAR LIMIT 2",
  });
  deepStrictEqual(
    clearWindow.table?.rows.map((row) => row[1]),
    [1, 2],
    "LedgerShellService numbers SELECT account, row_number() OVER () FROM CLEAR LIMIT 2",
  );
  for (const [query, marker] of [
    [
      "SELECT row_number() OVER () FROM entries LIMIT 3",
      "cannot evaluate over FROM entries",
    ],
    [
      "SELECT row_number() OVER (ORDER BY account), account FROM #accounts LIMIT 2",
      "cannot evaluate over FROM #accounts",
    ],
    [
      "SELECT row_number() OVER (ORDER BY date), type FROM #entries LIMIT 2",
      "cannot evaluate over FROM #entries",
    ],
    [
      "SELECT row_number() OVER () FROM #balances LIMIT 2",
      "cannot evaluate over FROM #balances",
    ],
    [
      "SELECT row_number() OVER () FROM (SELECT payee FROM postings LIMIT 5)",
      "cannot evaluate over a derived table",
    ],
    [
      "SELECT account, row_number() OVER () FROM ((SELECT account FROM postings)) LIMIT 2",
      "cannot evaluate over a derived table",
    ],
    [
      "SELECT account, row_number() OVER () FROM (/* comment */ SELECT account FROM postings) LIMIT 2",
      "cannot evaluate over a derived table",
    ],
    [
      "SELECT flag, row_number() OVER () FROM postings GROUP BY flag LIMIT 5",
      "not supported with GROUP BY",
    ],
    [
      "SELECT flag, row_number() OVER () FROM #postings GROUP BY flag LIMIT 5",
      "not supported with GROUP BY",
    ],
    [
      "SELECT sum(number) OVER () FROM postings LIMIT 1",
      "Window function 'sum' is not implemented",
    ],
    [
      "SELECT sum(number) OVER () FROM #postings LIMIT 1",
      "Window function 'sum' is not implemented",
    ],
    [
      "SELECT sum(number) OVER () FROM #accounts LIMIT 1",
      "Window function 'sum' is not implemented",
    ],
    // w31-routine/537: `AS from` / `AS "from"` over non-postings tables and
    // parenthesized or call-wrapped top-level window calls report their real
    // cause (or bare posting-context error for `FROM postings`), never the
    // bogus subquery error.
    [
      "SELECT date AS from, row_number() OVER (ORDER BY date) FROM entries LIMIT 2",
      "cannot evaluate over FROM entries",
    ],
    [
      'SELECT date AS "from", row_number() OVER (ORDER BY date) FROM entries LIMIT 2',
      "cannot evaluate over FROM entries",
    ],
    [
      "SELECT date AS from, row_number() OVER (ORDER BY date) FROM (SELECT date FROM postings) LIMIT 2",
      "cannot evaluate over a derived table",
    ],
    [
      "SELECT date, (row_number() OVER (ORDER BY date)) FROM entries LIMIT 2",
      "cannot evaluate over FROM entries",
    ],
    [
      "SELECT date, str(row_number() OVER (ORDER BY date)) FROM entries LIMIT 2",
      "cannot evaluate over FROM entries",
    ],
    [
      "SELECT date, (lag(number) OVER (ORDER BY date)) FROM postings LIMIT 2",
      "Window function 'lag' is not implemented",
    ],
    [
      "SELECT date, str(lag(number) OVER (ORDER BY date)) FROM postings LIMIT 2",
      "Window function 'lag' is not implemented",
    ],
    [
      "SELECT date, (row_number() OVER (ORDER BY date)) FROM postings LIMIT 2",
      "Window function cannot be evaluated in posting context",
    ],
    [
      "SELECT date, str(row_number() OVER (ORDER BY date)) FROM postings LIMIT 2",
      "Window function cannot be evaluated in posting context",
    ],
  ]) {
    const refused = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      normalizeBqlQueryForEngine(query),
    );
    assert(
      refused.rows.length === 0 &&
        refused.errors.some(
          (e) => e.severity === "error" && e.message.includes(marker),
        ) &&
        !refused.errors.some((e) =>
          e.message.includes("not supported in subquery expressions"),
        ),
      `the query path refuses ${query} naming the cause`,
    );
    await rejects(
      () =>
        windowShell.queryShell({
          ledgerId: "synthetic/window-sigil",
          userId: undefined,
          query,
        }),
      (err: unknown) =>
        err instanceof BadUserInputError &&
        err.message.includes(marker) &&
        !err.message.includes("not supported in subquery expressions"),
    );
  }
  // w31-routine/537: a window call solely inside a `(SELECT …)` subquery is
  // not a top-level window call and continues to evaluate cleanly.
  const subqueryWindow = await windowShell.queryShell({
    ledgerId: "synthetic/window-subquery-inner",
    userId: undefined,
    query:
      "SELECT * FROM (SELECT date, row_number() OVER (ORDER BY date) LIMIT 2)",
  });
  assert(
    (subqueryWindow.table?.rows.length ?? 0) === 2,
    "a window call solely inside a (SELECT …) subquery still runs cleanly (w31-routine/537)",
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

async function verifyTwinPads(): Promise<void> {
  // w31-routine/272: twin pads (one day, account and source) share their key and the
  // one padding the engine books, so neither read as unused: rustledger's
  // "Multiple pad directives" stayed and the 09-05 failure was never checked.
  // The expected errors are bean-check 3.2.3's, on the same lines.
  const twinPadErrors = async (files: Record<string, string>) =>
    (
      await parseLedgerFiles(files, "main.beancount", { today: "2099-01-01" })
    ).errors.map((e) => `${e.code}@${e.file}:${e.line} ${e.message}`);
  const twinOpens = [
    "2026-01-01 open Assets:Bank:Checking",
    "2026-01-01 open Equity:Opening-Balances",
  ];
  const twinPad = "2026-09-01 pad Assets:Bank:Checking Equity:Opening-Balances";
  const twinPads = await twinPadErrors({
    "main.beancount": [
      ...twinOpens,
      twinPad,
      twinPad,
      "2026-09-02 balance Assets:Bank:Checking 9999.00 USD",
      "2026-09-05 balance Assets:Bank:Checking 10010.00 USD",
    ].join("\n"),
  });
  assert(
    JSON.stringify(twinPads) ===
      JSON.stringify([
        "E2003@main.beancount:3 Unused Pad entry",
        "E2001@main.beancount:6 Balance failed for Assets:Bank:Checking: expected 10010.00 USD, got 9999.00 USD",
      ]),
    `twin pads report the earlier one unused and the later failing balance (got ${JSON.stringify(twinPads)})`,
  );
  const twinPadsTwoCurrencies = await twinPadErrors({
    "main.beancount": [
      ...twinOpens,
      twinPad,
      twinPad,
      "2026-09-02 balance Assets:Bank:Checking 9999.00 USD",
      "2026-09-02 balance Assets:Bank:Checking 50 EUR",
    ].join("\n"),
  });
  assert(
    JSON.stringify(twinPadsTwoCurrencies) ===
      JSON.stringify(["E2003@main.beancount:3 Unused Pad entry"]),
    `twin pads padding two currencies raise no Multiple pad directives (got ${JSON.stringify(twinPadsTwoCurrencies)})`,
  );
  // Stock keeps the twin on the later line number, whatever the file.
  const twinPadsAcrossFiles = await twinPadErrors({
    "main.beancount": [
      'include "other.beancount"',
      ...twinOpens,
      twinPad,
      "2026-09-02 balance Assets:Bank:Checking 9999.00 USD",
    ].join("\n"),
    "other.beancount": twinPad,
  });
  assert(
    JSON.stringify(twinPadsAcrossFiles) ===
      JSON.stringify(["E2003@other.beancount:1 Unused Pad entry"]),
    `twin pads across files report the one on the earlier line (got ${JSON.stringify(twinPadsAcrossFiles)})`,
  );
}

// w31-routine/014: rustledger fills a pad's balance in the pass that checks it and
// never checks the padding against an `open`, so each of these loaded
// clean. The expected errors are bean-check 3.2.3's, on the same lines.
const padErrors = async (...lines: string[]) =>
  (
    await parseLedgerFiles(
      { "main.beancount": lines.join("\n") },
      "main.beancount",
      { today: "2099-01-01" },
    )
  ).errors.map((e) => `${e.code}@${e.line} ${e.message}`);

async function verifyPadSizing(): Promise<void> {
  const selfPad = await padErrors(
    "2026-09-01 open Assets:A USD",
    "2026-09-03 pad Assets:A Assets:A",
    "2026-09-04 balance Assets:A 100 USD",
  );
  assert(
    JSON.stringify(selfPad) ===
      JSON.stringify([
        "E2001@3 Balance failed for Assets:A: expected 100 USD, got 0 USD",
      ]),
    `a pad from its own account fails its balance, accumulated 0 (got ${JSON.stringify(selfPad)})`,
  );
  const childPad = await padErrors(
    "2026-09-01 open Assets:A USD",
    "2026-09-01 open Assets:A:Sub USD",
    "2026-09-03 pad Assets:A Assets:A:Sub",
    "2026-09-04 balance Assets:A 100 USD",
  );
  assert(
    JSON.stringify(childPad) ===
      JSON.stringify([
        "E2001@4 Balance failed for Assets:A: expected 100 USD, got 0 USD",
      ]),
    `a pad from a child of its account fails its balance (got ${JSON.stringify(childPad)})`,
  );
  // bean-check fails both balances: its pad plugin pads B by 50 from B's own
  // postings, then sums every padding (A 50, B -50). rustledger padded B by
  // 150, counting A's padding, and failed only A's, at -50; since 0.25 it
  // pads as Beancount does (w6/m14).
  const mutualPads = await padErrors(
    "2026-09-01 open Assets:A USD",
    "2026-09-01 open Assets:B USD",
    "2026-09-03 pad Assets:A Assets:B",
    "2026-09-03 pad Assets:B Assets:A",
    "2026-09-04 balance Assets:A 100 USD",
    "2026-09-04 balance Assets:B 50 USD",
  );
  assert(
    JSON.stringify(mutualPads) ===
      JSON.stringify([
        "E2001@5 Balance failed for Assets:A: expected 100 USD, got 50 USD",
        "E2001@6 Balance failed for Assets:B: expected 50 USD, got -50 USD",
      ]),
    `a pad filled after a balance it posts into re-checks that balance (got ${JSON.stringify(mutualPads)})`,
  );
  // Since 0.25 the engine sizes each padding as Beancount's pad plugin does,
  // from the padded account's subtree without other pads' padding plus that
  // pad's own earlier padding, and lets the first balance in a currency on
  // the account or a child fill or use up its pad (w6/m14). 0.24 counted
  // every padding and filled a pad only from its own account's balance, so
  // each of these passed or padded another amount (w31-routine/014,
  // w31-routine/195). The errors are bean-check 3.2.3's and the padding
  // bean-query's, on the same text.
  const padOutcome = async (...lines: string[]) => {
    const { errors, directives } = await parseLedgerFiles(
      { "main.beancount": lines.join("\n") },
      "main.beancount",
      { today: "2099-01-01" },
    );
    return {
      errors: errors.map((e) => `${e.code}@${e.line} ${e.message}`),
      padding: directives.flatMap((directive) =>
        directive.type === "transaction" && directive.flag === "P"
          ? directive.postings.map(
              (posting) =>
                `${directive.date} ${posting.account} ${posting.units?.number} ${posting.units?.currency}`,
            )
          : [],
      ),
    };
  };
  deepStrictEqual(
    await padOutcome(
      "2026-09-01 open Assets:A USD",
      "2026-09-01 open Assets:B USD",
      "2026-09-03 pad Assets:A Assets:B",
      "2026-09-04 balance Assets:A 100 USD",
      "2026-09-05 pad Assets:B Assets:A",
      "2026-09-06 balance Assets:B 50 USD",
    ),
    {
      errors: [
        "E2001@6 Balance failed for Assets:B: expected 50 USD, got -50 USD",
      ],
      padding: [
        "2026-09-03 Assets:A 100 USD",
        "2026-09-03 Assets:B -100 USD",
        "2026-09-05 Assets:B 50 USD",
        "2026-09-05 Assets:A -50 USD",
      ],
    },
    "a later pad is sized without the padding an earlier pad posted into its account",
  );
  deepStrictEqual(
    await padOutcome(
      "2026-09-01 open Assets:A USD",
      "2026-09-01 open Assets:B USD",
      "2026-09-03 pad Assets:A Assets:A",
      "2026-09-04 balance Assets:A 100 USD",
      "2026-09-05 pad Assets:A Assets:B",
      "2026-09-06 balance Assets:A 50 USD",
    ),
    {
      errors: [
        "E2001@4 Balance failed for Assets:A: expected 100 USD, got 0 USD",
        "E2001@6 Balance failed for Assets:A: expected 50 USD, got -50 USD",
      ],
      padding: [
        "2026-09-03 Assets:A 100 USD",
        "2026-09-03 Assets:A -100 USD",
        "2026-09-05 Assets:A -50 USD",
        "2026-09-05 Assets:B 50 USD",
      ],
    },
    "a pad after a self pad is sized from the self pad's padding leg alone",
  );
  const childBalanceOpens = [
    "2026-09-01 open Assets:A USD",
    "2026-09-01 open Assets:A:Sub USD",
    "2026-09-01 open Equity:Opening USD",
  ];
  const childBalance = [
    "2026-09-03 pad Assets:A Equity:Opening",
    "2026-09-04 balance Assets:A:Sub 10 USD",
    "2026-09-05 balance Assets:A 50 USD",
  ];
  deepStrictEqual(
    await padOutcome(...childBalanceOpens, ...childBalance),
    {
      errors: [
        "E2001@5 Balance failed for Assets:A:Sub: expected 10 USD, got 0 USD",
        "E2001@6 Balance failed for Assets:A: expected 50 USD, got 10 USD",
      ],
      padding: [
        "2026-09-03 Assets:A 10 USD",
        "2026-09-03 Equity:Opening -10 USD",
      ],
    },
    "a balance on a child account fills its parent's pad",
  );
  deepStrictEqual(
    await padOutcome(
      ...childBalanceOpens,
      '2026-09-02 * "Deposit"',
      "  Assets:A:Sub  10 USD",
      "  Equity:Opening",
      ...childBalance,
    ),
    {
      errors: [
        "E2003@7 Unused Pad entry",
        "E2001@9 Balance failed for Assets:A: expected 50 USD, got 10 USD",
      ],
      padding: [],
    },
    "a passing balance on a child account uses up its parent's pad",
  );
  const sourceCurrency = await padErrors(
    "2026-09-01 open Equity:Opening-Balances USD",
    "2026-09-01 open Assets:EurBank EUR",
    "2026-09-03 pad Assets:EurBank Equity:Opening-Balances",
    "2026-09-04 balance Assets:EurBank 250.00 EUR",
  );
  assert(
    JSON.stringify(sourceCurrency) ===
      JSON.stringify([
        "E5002@3 Invalid currency EUR for account 'Equity:Opening-Balances'",
      ]),
    `padding in a currency its source is not opened for is refused on the pad (got ${JSON.stringify(sourceCurrency)})`,
  );
  const paddedCurrency = await padErrors(
    "2026-09-01 open Assets:A EUR",
    "2026-09-01 open Equity:Open",
    "2026-09-03 pad Assets:A Equity:Open",
    "2026-09-04 balance Assets:A 100 USD",
  );
  assert(
    paddedCurrency.includes(
      "E5002@3 Invalid currency USD for account 'Assets:A'",
    ) && paddedCurrency.length === 2,
    `padding in a currency its account is not opened for is refused beside the balance (got ${JSON.stringify(paddedCurrency)})`,
  );
  const ordinaryPad = await padErrors(
    "2026-09-01 open Assets:A USD",
    "2026-09-01 open Equity:Open USD",
    "2026-09-03 pad Assets:A Equity:Open",
    "2026-09-04 balance Assets:A 100 USD",
    "2026-09-05 balance Equity:Open -100 USD",
  );
  assert(
    ordinaryPad.length === 0,
    `a pad from another account in its currency stays clean (got ${JSON.stringify(ordinaryPad)})`,
  );
  // The same checks where balances are validated on amortize_over's stream.
  const transformedPads = await padErrors(
    amortizeSource,
    "2017-01-01 open Assets:A USD",
    "2017-01-01 open Equity:Eur EUR",
    "2017-03-01 pad Assets:A Assets:A",
    "2017-03-02 balance Assets:A 100 USD",
    "2017-04-01 pad Assets:A Equity:Eur",
    "2017-04-02 balance Assets:A 150 USD",
  );
  assert(
    transformedPads.some((e) => e.startsWith("E2001@12 ")) &&
      transformedPads.includes(
        "E5002@13 Invalid currency USD for account 'Equity:Eur'",
      ) &&
      !transformedPads.some((e) => e.includes("Prepaid")),
    `a self pad and a source's currency are checked on amortize_over's stream (got ${JSON.stringify(transformedPads)})`,
  );
}

// w21/708: rustledger books a sale from an AVERAGE position at the average
// cost; Beancount 3.2 refuses it, as the CLI does.
const averageSource = (booking: string) =>
  [
    `2024-01-01 open Assets:Broker VTI "${booking}"`,
    "2024-01-01 open Assets:Cash USD",
    "2024-01-01 open Income:Gains USD",
    '2024-01-02 * "Buy"',
    "  Assets:Broker  10 VTI {100 USD}",
    "  Assets:Cash  -1000 USD",
    '2024-02-02 * "Buy"',
    "  Assets:Broker  10 VTI {200 USD}",
    "  Assets:Cash  -2000 USD",
    '2024-06-01 * "Sell"',
    "  Assets:Broker  -10 VTI {} @ 300 USD",
    "  Assets:Cash  3000 USD",
    "  Income:Gains",
  ].join("\n");

async function verifyAverageSales(): Promise<void> {
  const averageErrors = (
    await parseLedgerFiles(
      { "main.beancount": averageSource("AVERAGE") },
      "main.beancount",
      { today: "2099-01-01" },
    )
  ).errors;
  assert(
    averageErrors.length === 1 &&
      averageErrors[0].line === 10 &&
      averageErrors[0].message.startsWith("AVERAGE method is not supported"),
    `a sale from an AVERAGE position is refused on its line (got ${averageErrors.map((e) => `${e.code}@${e.line} ${e.message}`)})`,
  );
  // w21/722: the first booking_method option was read; the last one wins.
  for (const [first, last, refused] of [
    ["AVERAGE", "FIFO", false],
    ["FIFO", "AVERAGE", true],
  ] as const) {
    const twice = await parseLedgerFiles(
      {
        "main.beancount":
          `option "booking_method" "${first}"\noption "booking_method" "${last}"\n` +
          averageSource("").replace(' VTI ""', " VTI"),
      },
      "main.beancount",
      { today: "2099-01-01" },
    );
    assert(
      twice.errors.some((e) => e.message.startsWith("AVERAGE")) === refused,
      `booking_method ${first} then ${last} ${refused ? "refuses" : "books"} the sale`,
    );
  }
  // w21/721: located by date and narration, the error lost its file and line
  // when another entry that day shared the narration, or the sale had none.
  for (const [sale, line] of [
    ['2024-06-01 * "Buy"', 10],
    ["2024-06-01 *", 10],
  ] as const) {
    const located = (
      await parseLedgerFiles(
        {
          "main.beancount": averageSource("AVERAGE")
            .replace('2024-06-01 * "Sell"', sale)
            .concat('\n2024-06-01 * "Buy"\n  Assets:Cash  0 USD'),
        },
        "main.beancount",
        { today: "2099-01-01" },
      )
    ).errors.find((e) => e.message.startsWith("AVERAGE"));
    assert(
      located?.file === "main.beancount" && located.line === line,
      `the AVERAGE error stays on its sale written ${JSON.stringify(sale)} (got ${located?.file}:${located?.line})`,
    );
  }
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

async function verifyOneCommodity(): Promise<void> {
  // w21/736: rustledger's onecommodity honoured none of Beancount's opt-outs
  // and repeated an account once per transaction, without a location.
  const oneCommodity = (
    await parseLedgerFiles(
      {
        "main.beancount": [
          'plugin "beancount.plugins.onecommodity" "Expenses:Travel"',
          "2024-01-01 open Assets:Cash",
          "  onecommodity: FALSE",
          "2024-01-01 open Assets:Multi USD,EUR",
          "2024-01-01 open Expenses:Travel",
          "2024-01-01 open Equity:Opening",
          '2024-01-02 * "Cash"',
          "  Assets:Cash  10 USD",
          "  Assets:Cash  10 EUR",
          "  Assets:Multi  10 USD",
          "  Assets:Multi  10 EUR",
          "  Equity:Opening  -20 USD",
          "  Equity:Opening  -20 EUR",
          '2024-01-04 * "Trip"',
          "  Expenses:Travel  10 USD",
          "  Equity:Opening",
          '2024-01-05 * "Trip abroad"',
          "  Expenses:Travel  10 EUR",
          "  Equity:Opening",
        ].join("\n"),
      },
      "main.beancount",
      { today: "2099-01-01" },
    )
  ).errors.map((e) => `${e.file}:${e.line} ${e.message}`);
  assert(
    JSON.stringify(oneCommodity) ===
      JSON.stringify([
        "main.beancount:17 More than one currency in account 'Expenses:Travel': USD,EUR",
      ]),
    `onecommodity honours its opt-outs and reports an account once (got ${JSON.stringify(oneCommodity)})`,
  );
  // w31-routine/317: onecommodity's and check_commodity's patterns compiled as
  // JavaScript (`\Z` the letter Z, `(?i)` refused), and the opt-out read only
  // FALSE and "" as false. Each row's errors are bean-check 3.2.3's.
  const pythonPatterns = async (header: string, optOut?: string) =>
    (
      await parseLedgerFiles(
        {
          "main.beancount": [
            header,
            "2024-01-01 commodity USD",
            "2024-01-01 commodity EUR",
            "2024-01-01 open Assets:Multi",
            ...(optOut === undefined ? [] : [`  onecommodity: ${optOut}`]),
            "2024-01-01 open Expenses:Café",
            "2024-01-01 open Assets:Broker",
            "2024-01-01 open Equity:Opening",
            '2024-01-02 * "usd"',
            "  Assets:Multi  10 USD",
            "  Expenses:Café  -10 USD",
            '2024-01-03 * "eur"',
            "  Assets:Multi  10 EUR",
            "  Expenses:Café  -10 EUR",
            '2024-01-04 * "buy"',
            "  Assets:Broker  2 QAX {5 EUR}",
            "  Equity:Opening  -10 EUR",
          ].join("\n"),
        },
        "main.beancount",
        { today: "2099-01-01" },
      )
    ).errors.map((e) => `${e.line} ${e.message}`);
  const oneCommodityPlugin = 'plugin "beancount.plugins.onecommodity"';
  const multi = "11 More than one currency in account 'Assets:Multi': USD,EUR";
  const cafe = "11 More than one currency in account 'Expenses:Café': USD,EUR";
  for (const [header, optOut, expected] of [
    [`${oneCommodityPlugin} "Assets:Multi\\\\Z"`, undefined, [multi]],
    [`${oneCommodityPlugin} "(?i)assets:multi"`, undefined, [multi]],
    [`${oneCommodityPlugin} "Expenses:\\\\w+$"`, undefined, [cafe]],
    [
      `${oneCommodityPlugin} "["`,
      undefined,
      [
        `1 Error applying plugin "beancount.plugins.onecommodity": invalid regexp '[': unterminated character set`,
      ],
    ],
    [oneCommodityPlugin, "0", [cafe.replace("11", "12")]],
    [
      oneCommodityPlugin,
      '"0"',
      [multi.replace("11", "12"), cafe.replace("11", "12")],
    ],
    [
      `plugin "beancount.plugins.check_commodity" "{'(?i)assets': 'QAX'}"`,
      undefined,
      [],
    ],
  ] as const) {
    const errors = await pythonPatterns(header, optOut);
    assert(
      JSON.stringify(errors) === JSON.stringify(expected),
      `${header}${optOut === undefined ? "" : ` with onecommodity: ${optOut}`} reads as Python's re and truthiness do (got ${JSON.stringify(errors)})`,
    );
  }
}

async function verifyCloseTree(): Promise<void> {
  // w21/737: close_tree's child closes were added after the engine validated,
  // and its auto_accounts opened no account named only by a close.
  const closeTree = async (source: string[]) =>
    (
      await parseLedgerFiles(
        { "main.beancount": source.join("\n") },
        "main.beancount",
        { today: "2099-01-01" },
      )
    ).errors.map((e) => `${e.code}@${e.line} ${e.message}`);
  const lateChild = await closeTree([
    'plugin "beancount.plugins.close_tree"',
    "2024-01-01 open Assets:Broker",
    "2024-01-01 open Assets:Broker:VTI",
    "2024-01-01 open Assets:Cash",
    "2024-04-01 close Assets:Broker",
    '2024-05-01 * "Late"',
    "  Assets:Broker:VTI  1 USD",
    "  Assets:Cash",
  ]);
  assert(
    JSON.stringify(lateChild) ===
      JSON.stringify([
        "E1003@6 Posting to inactive account Assets:Broker:VTI on 2024-05-01 (closed on 2024-04-01)",
      ]),
    `a posting after close_tree closes its account is refused (got ${JSON.stringify(lateChild)})`,
  );
  // w21/755: with a fava plugin the transformed stream is revalidated, and it
  // saw the generated close too: the posting was reported twice.
  const withFava = await closeTree([
    'plugin "beancount.plugins.close_tree"',
    'plugin "fava.plugins.tag_discovered_documents"',
    "2024-01-01 open Assets:Broker",
    "2024-01-01 open Assets:Broker:VTI",
    "2024-01-01 open Assets:Cash",
    "2024-04-01 close Assets:Broker",
    '2024-05-01 * "Late"',
    "  Assets:Broker:VTI  1 USD",
    "  Assets:Cash",
  ]);
  assert(
    JSON.stringify(withFava) ===
      JSON.stringify([
        "E1003@7 Posting to inactive account Assets:Broker:VTI on 2024-05-01 (closed on 2024-04-01)",
      ]),
    `close_tree with a fava plugin reports the posting once (got ${JSON.stringify(withFava)})`,
  );
  // w21/756: a pad after a close (close_tree's or written) raised nothing.
  for (const closed of [
    'plugin "beancount.plugins.close_tree"',
    "2024-04-01 close Assets:Broker:VTI",
  ]) {
    const padded = await closeTree([
      closed,
      "2024-01-01 open Assets:Broker",
      "2024-01-01 open Assets:Broker:VTI",
      "2024-01-01 open Equity:Opening",
      "2024-04-01 close Assets:Broker",
      "2024-05-01 pad Assets:Broker:VTI Equity:Opening",
      "2024-05-02 balance Assets:Broker:VTI 5 USD",
    ]);
    assert(
      padded.includes(
        "E1003@6 Invalid reference to inactive account 'Assets:Broker:VTI'",
      ),
      `a pad into a closed account is refused on its line (got ${JSON.stringify(padded)})`,
    );
  }
  const autoParent = await closeTree([
    'plugin "beancount.plugins.auto_accounts"',
    'plugin "beancount.plugins.close_tree"',
    '2024-01-02 * "Buy"',
    "  Assets:Broker:VTI  1 USD",
    "  Assets:Cash",
    "2024-04-01 close Assets:Broker",
  ]);
  assert(
    autoParent.length === 0,
    `auto_accounts opens an account named only by its close (got ${JSON.stringify(autoParent)})`,
  );
  // w21/775: declared before auto_accounts, close_tree sees only the written
  // opens: it closes no child the source does not open, and drops the close
  // of a parent the source does not open, as bean-check 3.2.3 does.
  const buyThenClose = [
    '2024-01-02 * "Buy"',
    "  Assets:Broker:VTI  1 USD",
    "  Assets:Cash",
    "2024-04-01 close Assets:Broker",
  ];
  const lateBuy = ['2024-05-01 * "Late"', "  Assets:Broker:VTI  1 USD", "  Assets:Cash"];
  for (const [plugins, expected] of [
    [["close_tree", "auto_accounts"], []],
    [
      ["auto_accounts", "close_tree"],
      [
        "E1003@7 Posting to inactive account Assets:Broker:VTI on 2024-05-01 (closed on 2024-04-01)",
      ],
    ],
  ] as const) {
    const ordered = await closeTree([
      ...plugins.map((name) => `plugin "beancount.plugins.${name}"`),
      ...buyThenClose,
      ...lateBuy,
    ]);
    assert(
      JSON.stringify(ordered) === JSON.stringify(expected),
      `close_tree runs at its place in the plugin order (${plugins.join(", ")}: got ${JSON.stringify(ordered)})`,
    );
  }
  const padAfterDroppedClose = await closeTree([
    'plugin "beancount.plugins.close_tree"',
    'plugin "beancount.plugins.auto_accounts"',
    ...buyThenClose,
    "2024-05-01 pad Assets:Broker:VTI Assets:Cash",
    "2024-05-02 balance Assets:Broker:VTI 5 USD",
  ]);
  assert(
    padAfterDroppedClose.length === 0,
    `a pad into a child close_tree did not close passes (got ${JSON.stringify(padAfterDroppedClose)})`,
  );
  const unopenedParent = await closeTree([
    'plugin "beancount.plugins.close_tree"',
    "2024-01-01 open Assets:Broker:VTI",
    "2024-01-01 open Assets:Cash",
    "2024-04-01 close Assets:Broker",
    ...lateBuy,
  ]);
  assert(
    JSON.stringify(unopenedParent) ===
      JSON.stringify([
        "E1003@5 Posting to inactive account Assets:Broker:VTI on 2024-05-01 (closed on 2024-04-01)",
      ]),
    `close_tree closes the children of a parent never opened, and not the parent (got ${JSON.stringify(unopenedParent)})`,
  );
  const droppedParent = await closeTree([
    'plugin "beancount.plugins.close_tree"',
    'plugin "beancount.plugins.auto_accounts"',
    '2024-01-02 * "Buy"',
    "  Assets:Broker  1 USD",
    "  Assets:Cash",
    "2024-04-01 close Assets:Broker",
    '2024-05-01 * "Late"',
    "  Assets:Broker  1 USD",
    "  Assets:Cash",
  ]);
  assert(
    droppedParent.length === 0,
    `a close close_tree drops refuses nothing (got ${JSON.stringify(droppedParent)})`,
  );
  // w21/778: the engine's meta is a hash map; entries list it as written.
  const metaParsed = await parseLedgerFiles(
    {
      "main.beancount": [
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Expenses:Office",
        '2026-10-01 * "Supplier" "Paper"',
        '  invoice: "INV-1"',
        '  po: "PO-7"',
        "  due: 2026-11-01",
        "  paid: TRUE",
        '  note: "hello"',
        "  Expenses:Office  42.00 USD",
        '    step1: "a"',
        '    step2: "b"',
        '    step3: "c"',
        "  Assets:Cash",
      ].join("\n"),
    },
    "main.beancount",
    { today: "2099-01-01" },
  );
  const metaEntry = metaParsed.directives.find(
    (directive) => directive.type === "transaction",
  );
  const metaKeys =
    metaEntry?.type === "transaction"
      ? [
          Object.keys(metaEntry.meta ?? {}),
          Object.keys(metaEntry.postings[0]?.meta ?? {}),
        ]
      : null;
  assert(
    JSON.stringify(metaKeys) ===
      JSON.stringify([
        ["invoice", "po", "due", "paid", "note"],
        ["step1", "step2", "step3"],
      ]),
    `metadata is listed as written (got ${JSON.stringify(metaKeys)})`,
  );
  // w21/753: a child opened after its parent's close stays active, as
  // Beancount's date-ordered check leaves it, with bean-check's one error for
  // the close close_tree dated before the open.
  const lateChild2 = await closeTree([
    'plugin "beancount.plugins.close_tree"',
    "2024-01-01 open Assets:Broker",
    "2024-01-01 open Assets:Cash",
    "2024-04-01 close Assets:Broker",
    "2025-01-01 open Assets:Broker:Roth",
    '2025-02-01 * "Contribution"',
    "  Assets:Broker:Roth  100.00 USD",
    "  Assets:Cash  -100.00 USD",
  ]);
  assert(
    JSON.stringify(lateChild2) ===
      JSON.stringify([
        "E1001@4 Unopened account Assets:Broker:Roth is being closed",
      ]),
    `a child opened after its parent's close takes postings (got ${JSON.stringify(lateChild2)})`,
  );
  // w21/776: with a fava plugin the stream is revalidated, and its unlocated
  // "never opened" stood in for this located error.
  const lateChildFava = await closeTree([
    'plugin "beancount.plugins.close_tree"',
    'plugin "fava.plugins.tag_discovered_documents"',
    "2024-01-01 open Assets:Broker",
    "2024-01-01 open Assets:Cash",
    "2024-04-01 close Assets:Broker",
    "2025-01-01 open Assets:Broker:Roth",
    '2025-02-01 * "Contribution"',
    "  Assets:Broker:Roth  100.00 USD",
    "  Assets:Cash  -100.00 USD",
  ]);
  assert(
    JSON.stringify(lateChildFava) ===
      JSON.stringify([
        "E1001@5 Unopened account Assets:Broker:Roth is being closed",
      ]),
    `a fava plugin keeps the late child's located error (got ${JSON.stringify(lateChildFava)})`,
  );
  // w23-routine/067: an interpolated posting and a balance before the open read
  // "never opened", where the engine dates a posting with an amount.
  const preOpen = await closeTree([
    "2020-01-01 open Assets:Live",
    "2020-01-01 open Equity:Init",
    '2019-01-01 * "early"',
    "  Assets:Live  1 USD",
    "  Equity:Init",
    "2019-06-01 balance Assets:Live 1 USD",
    '2020-02-01 * "unknown"',
    "  Assets:Nope  1 USD",
    "  Equity:Init",
  ]);
  assert(
    JSON.stringify([...preOpen].sort()) ===
      JSON.stringify([
        "E1001@3 Account Assets:Live used on 2019-01-01 but not opened until 2020-01-01",
        "E1001@3 Account Equity:Init used on 2019-01-01 but not opened until 2020-01-01",
        "E1001@6 Account Assets:Live used on 2019-06-01 but not opened until 2020-01-01",
        "E1001@7 Account Assets:Nope was never opened",
      ]),
    `a use before the open names the open date (got ${JSON.stringify(preOpen)})`,
  );
  // And close_tree's place in the plugin order holds on that stream too.
  const orderedFava = await closeTree([
    'plugin "beancount.plugins.close_tree"',
    'plugin "beancount.plugins.auto_accounts"',
    'plugin "fava.plugins.tag_discovered_documents"',
    ...buyThenClose,
    ...lateBuy,
  ]);
  assert(
    orderedFava.length === 0,
    `close_tree before auto_accounts closes no child with a fava plugin (got ${JSON.stringify(orderedFava)})`,
  );
  // The posting adds no error of its own, so a save of it is not refused.
  const beforePosting = await closeTree([
    'plugin "beancount.plugins.close_tree"',
    "2024-01-01 open Assets:Broker",
    "2024-01-01 open Assets:Cash",
    "2024-04-01 close Assets:Broker",
    "2025-01-01 open Assets:Broker:Roth",
  ]);
  assert(
    JSON.stringify(beforePosting) === JSON.stringify(lateChild2),
    `the posting to the late child adds no error (got ${JSON.stringify(beforePosting)} then ${JSON.stringify(lateChild2)})`,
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

async function verifyPluginErrorPlaces(): Promise<void> {
  // w21/740: leafonly, noduplicates and coherent_cost errors had no file or
  // line (coherent_cost none at all), and leafonly came once per posting.
  const placedErrors = (
    await parseLedgerFiles(
      {
        "main.beancount": [
          'plugin "beancount.plugins.leafonly"',
          'plugin "beancount.plugins.noduplicates"',
          'plugin "beancount.plugins.coherent_cost"',
          "2024-01-01 open Assets:Cash",
          "2024-01-01 open Assets:Cash:Sub",
          "2024-01-01 open Assets:Broker",
          "2024-01-01 open Equity:Opening",
          '2024-01-02 * "Parent posting"',
          "  Assets:Cash  10 USD",
          "  Assets:Cash  5 USD",
          "  Assets:Cash:Sub  5 USD",
          "  Equity:Opening  -20 USD",
          '2024-01-03 * "Shop" "Dup"',
          "  Assets:Cash:Sub  1 USD",
          "  Equity:Opening  -1 USD",
          '2024-01-03 * "Shop" "Dup"',
          "  Assets:Cash:Sub  1 USD",
          "  Equity:Opening  -1 USD",
          '2024-01-04 * "Buy at cost"',
          "  Assets:Broker  1 VTI {100 USD}",
          "  Equity:Opening",
          '2024-01-05 * "Gift no cost"',
          "  Assets:Broker  1 VTI",
          "  Equity:Opening  -1 VTI",
        ].join("\n"),
      },
      "main.beancount",
      { today: "2099-01-01" },
    )
  ).errors
    .map((e) => `${e.line} ${e.message}`)
    .sort();
  assert(
    JSON.stringify(placedErrors) ===
      JSON.stringify(
        [
          "4 Non-leaf account 'Assets:Cash' has postings on it",
          '16 Duplicate transaction: 2024-01-03 "Dup"',
          "22 Currency 'VTI' is used both with and without cost",
        ].sort(),
      ),
    `built-in plugins' errors land on bean-check's lines (got ${JSON.stringify(placedErrors)})`,
  );
}

async function verifyUniquePricesOrder(): Promise<void> {
  // w21/754: unique_prices counted implicit_prices' prices whatever the order,
  // so a buy beside a written price was refused under pedantic.
  for (const [first, second, refused] of [
    ["pedantic", "implicit_prices", false],
    ["unique_prices", "implicit_prices", false],
    ["implicit_prices", "unique_prices", true],
  ] as const) {
    const ordered = (
      await parseLedgerFiles(
        {
          "main.beancount": [
            `plugin "beancount.plugins.${first}"`,
            `plugin "beancount.plugins.${second}"`,
            "2024-01-01 commodity USD",
            "2024-01-01 commodity QAVTI",
            "2024-01-01 open Assets:Broker QAVTI",
            "2024-01-01 open Assets:Cash USD",
            "2026-10-20 price QAVTI 101.00 USD",
            '2026-10-20 * "Buy"',
            "  Assets:Broker  1 QAVTI {100.00 USD}",
            "  Assets:Cash  -100.00 USD",
          ].join("\n"),
        },
        "main.beancount",
        { today: "2099-01-01" },
      )
    ).errors.map((e) => `${e.line} ${e.message}`);
    assert(
      JSON.stringify(ordered) ===
        JSON.stringify(refused ? ["7 Disagreeing price entries"] : []),
      `${first} then ${second} matches bean-check (got ${JSON.stringify(ordered)})`,
    );
  }
  // w31-routine/608: unique_prices/pedantic before implicit_prices must read
  // arithmetic expressions, leading +, trailing ., and date/currency-glued
  // prices; implicit_prices before unique_prices must recognize [A-Z] flags
  // (e.g. `A`) and arithmetic `@` prices on the transaction's line.
  for (const [label, lines, expected] of [
    [
      "unique_prices + implicit_prices disagreeing addition",
      [
        'plugin "beancount.plugins.unique_prices"',
        'plugin "beancount.plugins.implicit_prices"',
        "2026-01-02 price VTI 100 USD",
        "2026-01-02 price VTI 100 + 1 USD",
      ],
      ["3 Disagreeing price entries"],
    ],
    [
      "pedantic + implicit_prices disagreeing division",
      [
        'plugin "beancount.plugins.pedantic"',
        'plugin "beancount.plugins.implicit_prices"',
        "2026-01-01 commodity USD",
        "2026-01-01 commodity VTI",
        "2026-01-02 price VTI 1.10 USD",
        "2026-01-02 price VTI 1 / 0.90 USD",
      ],
      ["5 Disagreeing price entries"],
    ],
    [
      "unique_prices + implicit_prices agreeing arithmetic",
      [
        'plugin "beancount.plugins.unique_prices"',
        'plugin "beancount.plugins.implicit_prices"',
        "2026-01-02 price VTI 100 USD",
        "2026-01-02 price VTI 50 + 50 USD",
      ],
      [],
    ],
    [
      "unique_prices + implicit_prices glued + leading + trailing .",
      [
        'plugin "beancount.plugins.unique_prices"',
        'plugin "beancount.plugins.implicit_prices"',
        "2026-01-02price VTI +100. USD",
        "2026-01-02 price VTI 101USD",
      ],
      ["3 Disagreeing price entries"],
    ],
    [
      "implicit_prices + unique_prices posting flag A with @ expression",
      [
        'plugin "beancount.plugins.implicit_prices"',
        'plugin "beancount.plugins.unique_prices"',
        "2026-01-01 open Assets:Broker",
        "2026-01-01 open Assets:Cash",
        '2026-01-02 * "Buy"',
        "  A Assets:Broker  1 VTI @ (50 + 50) USD",
        "  Assets:Cash  -100 USD",
        "2026-01-02 price VTI 100 + 1 USD",
      ],
      ["5 Disagreeing price entries"],
    ],
  ] as const) {
    const actual = (
      await parseLedgerFiles(
        { "main.beancount": `${lines.join("\n")}\n` },
        "main.beancount",
        { today: "2099-01-01" },
      )
    ).errors.map((e) => `${e.line} ${e.message}`);
    assert(
      JSON.stringify(actual) === JSON.stringify(expected),
      `w31-routine/608 ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

async function verifyPluginBundles(): Promise<void> {
  // w31-routine/155: Beancount's two bundles did not run their plugins. The engine
  // refused `auto` with E8005 and opened no account, and its `pedantic` ran
  // no check_drained, so closing an account that held money read clean.
  const bundle = async (plugins: string[], body: string[]) => {
    const snapshot = await parseLedgerFiles(
      {
        "main.beancount": [
          ...plugins.map((name) => `plugin "beancount.plugins.${name}"`),
          ...body,
        ].join("\n"),
      },
      "main.beancount",
      { today: "2099-01-01" },
    );
    return {
      // Placed against the first body line, so both spellings compare.
      errors: snapshot.errors.map(
        (e) =>
          `${e.severity} ${e.line === null ? null : e.line - plugins.length} ${e.message.split("\n")[0]}`,
      ),
      directives: JSON.stringify(
        snapshot.directives.map(({ meta: _meta, ...rest }) => rest),
      ),
    };
  };
  const autoBody = [
    "2024-01-01 open Assets:Cash USD",
    "2024-01-01 open Equity:Opening",
    "2024-10-20 price QAVTI 101.00 USD",
    '2024-10-20 * "Buy"',
    "  Assets:Broker  1 QAVTI {100.00 USD}",
    "  Assets:Cash  -100.00 USD",
    '2024-10-21 * "qa-auto"',
    "  Assets:Cash  -1.00 USD",
    "  Expenses:QaAutoNew  1.00 USD",
  ];
  for (const after of [[], ["unique_prices"]]) {
    const auto = await bundle(["auto", ...after], autoBody);
    const spelled = await bundle(
      ["auto_accounts", "implicit_prices", ...after],
      autoBody,
    );
    assert(
      JSON.stringify(auto.errors) ===
        JSON.stringify(
          after.length === 0 ? [] : ["error 3 Disagreeing price entries"],
        ) &&
        JSON.stringify(auto) === JSON.stringify(spelled) &&
        auto.directives.includes('"account":"Expenses:QaAutoNew"') &&
        (auto.directives.match(/"type":"price"/gu) ?? []).length === 2,
      `auto runs as auto_accounts then implicit_prices (${after.join(", ")}: got ${JSON.stringify(auto.errors)}, spelled out ${JSON.stringify(spelled.errors)})`,
    );
  }
  const drainedBody = (drained: boolean, closed: string) => [
    "2024-01-01 commodity USD",
    "2024-01-01 open Assets:Broker USD",
    "2024-01-01 open Assets:Broker:VTI USD",
    "2024-01-01 open Equity:Opening USD",
    '2024-01-02 * "Open"',
    "  Assets:Broker:VTI  49.75 USD",
    "  Equity:Opening",
    ...(drained
      ? ['2024-08-29 * "Out"', "  Assets:Broker:VTI  -49.75 USD", "  Equity:Opening"]
      : []),
    `2024-08-30 close ${closed}`,
  ];
  // w31-routine/156: on the close line, in bean-check's words; a close close_tree
  // made has no line in stock either (`<beancount.plugins.close_tree>:0`).
  const failed = (account: string, line: number | null = 8) =>
    `error ${line} Balance failed for '${account}': expected 0 USD != accumulated 49.75 USD (49.75 too much)`;
  // An engine whose own pedantic runs check_drained (w31-routine/020) reports the
  // first case twice: then drop the check_drained that pedantic adds.
  for (const [plugins, drained, closed, expected] of [
    [["pedantic"], false, "Assets:Broker:VTI", [failed("Assets:Broker:VTI")]],
    [["check_drained"], false, "Assets:Broker:VTI", [failed("Assets:Broker:VTI")]],
    [["pedantic"], true, "Assets:Broker:VTI", []],
    // check_drained runs at pedantic's place: before close_tree it checks
    // only the written close, after it the child's generated one too.
    [["pedantic", "close_tree"], false, "Assets:Broker", [failed("Assets:Broker")]],
    [
      ["close_tree", "pedantic"],
      false,
      "Assets:Broker",
      [failed("Assets:Broker"), failed("Assets:Broker:VTI", null)],
    ],
  ] as const) {
    const balances = (await bundle([...plugins], drainedBody(drained, closed)))
      .errors.filter((e) => e.includes("Balance failed"))
      .sort();
    assert(
      JSON.stringify(balances) === JSON.stringify(expected),
      `${plugins.join(", ")} closing ${drained ? "a drained" : "a funded"} ${closed} matches bean-check (got ${JSON.stringify(balances)})`,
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

async function verifyIncludeErrorPlaces(): Promise<void> {
  // w21/772: a missing file included twice was listed twice at the first
  // include, and a file the ledger does not read could take the blame.
  const missingTwice = (
    await parseLedgerFiles(
      {
        "archive/old.bean": 'include "../qa-missing.bean"\n',
        "main.beancount":
          'include "qa-missing.bean"\ninclude "sub.beancount"\n',
        "sub.beancount":
          '2020-01-01 open Assets:Cash\ninclude "qa-missing.bean"\n',
      },
      "main.beancount",
      { today: "2099-01-01" },
    )
  ).errors
    .filter((e) => e.message.startsWith("Included file not found"))
    .map((e) => `${e.file}:${e.line}`)
    .sort();
  assert(
    JSON.stringify(missingTwice) ===
      JSON.stringify(["main.beancount:1", "sub.beancount:2"]),
    `each include of a missing file gets its own error (got ${JSON.stringify(missingTwice)})`,
  );
  // w23-routine/531: a file made where the hint says clears the error.
  for (const [target, hinted, created] of [
    ["2026/jan.bean", "books/2026/jan.bean", "books/2026/jan.bean"],
    ["./jan.bean", "books/jan.bean", "books/jan.bean"],
    ["../shared.bean", "shared.bean", "shared.bean"],
    ["2026/*.bean", "books/2026/*.bean", "books/2026/feb.bean"],
  ] as const) {
    const files = {
      "main.beancount": 'include "books/index.bean"\n',
      "books/index.bean": `include "${target}"\n`,
    };
    const errorsOf = async (ledger: Record<string, string>) =>
      (await parseLedgerFiles(ledger, "main.beancount", { today: "2099-01-01" }))
        .errors;
    const [before] = await errorsOf(files);
    const after = await errorsOf({ ...files, [created]: "" });
    assert(
      before?.hint?.includes(`"${hinted}"`) === true && after.length === 0,
      `the hint for include "${target}" in books/ names ${hinted}, which clears it (got ${JSON.stringify([before?.hint, after])})`,
    );
  }
  // w21/773: other include and plugin errors had no file or line.
  for (const [name, files, expected] of [
    [
      "an unmatched glob",
      { "main.beancount": 'include "qa20261020/*.bean"\n' },
      "main.beancount:1",
    ],
    [
      "a file included twice",
      {
        "main.beancount": 'include "sub.beancount"\ninclude "sub.beancount"\n',
        "sub.beancount": "2020-01-01 open Assets:Cash\n",
      },
      "main.beancount:2",
    ],
    [
      "a Python plugin",
      { "main.beancount": 'plugin "my_plugins.custom"\n' },
      "main.beancount:1",
    ],
  ] as const) {
    const placed = (
      await parseLedgerFiles(files, "main.beancount", { today: "2099-01-01" })
    ).errors.map((e) => `${e.file}:${e.line}`);
    assert(
      placed.includes(expected),
      `${name} is placed at ${expected} (got ${JSON.stringify(placed)})`,
    );
  }
  // w31-routine/460: an include cycle had no file or line, the chain the
  // engine writes after the name kept the duplicate's pattern from matching.
  for (const [name, files, expected] of [
    [
      "a cycle between two files",
      {
        "main.beancount": 'include "qa/cyc/a.bean"\n',
        "qa/cyc/a.bean": 'include "b.bean"\n',
        "qa/cyc/b.bean": '\ninclude "a.bean"\n',
      },
      "qa/cyc/b.bean:2",
    ],
    [
      "a cycle back to the entry point",
      {
        "main.beancount": 'include "qa/cyc/m.bean"\n',
        "qa/cyc/m.bean": '\ninclude "../../main.beancount"\n',
      },
      "qa/cyc/m.bean:2",
    ],
    [
      "a file including itself",
      {
        "main.beancount": 'include "a.bean"\n',
        "a.bean": '2020-01-01 open Assets:Cash\ninclude "a.bean"\n',
      },
      "a.bean:2",
    ],
  ] as const) {
    const cycles = (
      await parseLedgerFiles(files, "main.beancount", { today: "2099-01-01" })
    ).errors
      .filter((e) => e.message.includes(" (include cycle: "))
      .map((e) => `${e.file}:${e.line}`);
    assert(
      JSON.stringify(cycles) === JSON.stringify([expected]),
      `${name} is placed at ${expected} (got ${JSON.stringify(cycles)})`,
    );
  }
}

async function verifyAverageErrorPlaces(): Promise<void> {
  // w21/733: a posting flag was read as the sale's account.
  const flagged = (
    await parseLedgerFiles(
      {
        "main.beancount": averageSource("AVERAGE")
          .replace('2024-06-01 * "Sell"', '2024-06-01 * "Vanguard" "Rebalance"')
          .replace("  Assets:Broker  -10", "  ! Assets:Broker  -10")
          .concat('\n2024-06-01 * "Vanguard" "Rebalance"\n  Assets:Cash  0 USD'),
      },
      "main.beancount",
      { today: "2099-01-01" },
    )
  ).errors.find((e) => e.message.startsWith("AVERAGE"));
  assert(
    flagged?.file === "main.beancount" && flagged.line === 10,
    `the AVERAGE error stays on a flagged sale (got ${flagged?.file}:${flagged?.line})`,
  );
  assert(
    (
      await parseLedgerFiles(
        { "main.beancount": averageSource("FIFO") },
        "main.beancount",
        { today: "2099-01-01" },
      )
    ).errors.length === 0,
    "the same sale from a FIFO position books cleanly",
  );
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

async function verifyIncludedEntryOptions(): Promise<void> {
  // #4: beancount reads option/plugin ONLY from the entry point; the WASM applies
  // them from INCLUDED files too. An included `option "name_assets" "Actif"`
  // renames the Assets root, so the entry-point's `Assets:Cash` open fails
  // validation. `parseLedgerFiles` neutralizes included option/plugin directives
  // (matching beancount, which ignores them), so a valid ledger stays valid.
  const includedOptionFiles = {
    "main.beancount": 'include "opts.beancount"\n2024-01-01 open Assets:Cash',
    "opts.beancount": 'option "name_assets" "Actif"',
  };
  // Since 0.25 raw WASM ignores the included option itself, with a warning
  // on its line (w6/m14).
  const rawIncluded = await rawValidate(includedOptionFiles, "main.beancount");
  assert(
    rawIncluded.valid &&
      rawIncluded.errors.some(
        (e) =>
          e.code === "E7009" &&
          e.severity === "warning" &&
          e.file === "opts.beancount",
      ),
    `raw WASM ignores an included option, with a warning on its line (got ${JSON.stringify(rawIncluded.errors.map((e) => `${e.severity} ${e.code} ${e.message}`))})`,
  );
  // parseLedgerFiles neutralizes it → valid, matching beancount's ignore.
  const scopedIncluded = await parseLedgerFiles(
    includedOptionFiles,
    "main.beancount",
  );
  assert(
    scopedIncluded.valid,
    "included option/plugin is neutralized so a valid ledger stays valid (#4)",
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

async function verifyPluginNameHints(): Promise<void> {
  // w1/208: the engine reports an unknown bare plugin as E8001 "Plugin not
  // found", the code it also spends on a missing document; it was dropped
  // with the document checks, so a typo silently turned the plugin off.
  for (const [name, hint] of [
    ["noduplicate", 'Did you mean "beancount.plugins.noduplicates"?'],
    ["qa_nonexistent_plugin", 'Remove the plugin line for "qa_nonexistent_plugin"'],
  ] as const) {
    const pluginFiles: FileMap = {
      "main.bean": `plugin "${name}"\n2026-01-01 open Assets:Cash USD\n`,
    };
    const rawPlugin = await withLedger(pluginFiles, "main.bean", (ledger) =>
      ledger.getErrors(),
    );
    assert(
      rawPlugin.some(
        (e) => e.code === "E8001" && e.message === `Plugin not found: "${name}"`,
      ),
      `raw engine still reports plugin "${name}" as E8001 Plugin not found (w1/208)`,
    );
    const checked = await parseLedgerFiles(pluginFiles, "main.bean", {
      repoPaths: ["main.bean"],
    } as never);
    const reported = checked.errors.find((e) =>
      e.message.startsWith(`Unknown plugin "${name}"`),
    );
    assert(
      checked.valid === false &&
        reported?.line === 1 &&
        reported.hint?.startsWith(hint) === true,
      `plugin "${name}" is reported unknown at its line with repair advice`,
    );
  }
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

async function verifyEntryTokenAgreement(): Promise<void> {
  // w21/653: the entry validator accepts a tag (or a flag) exactly when the
  // engine reads it back as written.
  const accepts = (item: Record<string, unknown>): boolean => {
    try {
      assertEntryTokens([{ type: "transaction", item }]);
      return true;
    } catch {
      return false;
    }
  };
  for (const tag of ["trip-2026", "inv/2026.03", "a_b", "café", "旅行"]) {
    const tagged = await parseLedgerFiles(
      {
        "main.bean": `2024-01-01 open Assets:Cash\n2024-01-01 open Equity:Open\n2024-01-02 * "t" #${tag}\n  Assets:Cash 1 USD\n  Equity:Open\n`,
      },
      "main.bean",
    );
    const read = tagged.directives.find(
      (directive) => directive.type === "transaction",
    );
    const intact =
      tagged.errors.length === 0 &&
      read?.type === "transaction" &&
      JSON.stringify(read.tags) === JSON.stringify([tag]);
    assert(
      accepts({ tags: [tag] }) === intact,
      `the validator ${intact ? "accepts" : "refuses"} tag #${tag}, as the engine reads it`,
    );
  }
  // Every flag the validator takes reads back on a transaction and a posting
  // (w21/650: a `%` posting was read as a comment and silently dropped; since
  // 0.25 the engine reads it as a flag, w31-routine/192, w6/m14).
  const unreadFlags: string[] = [];
  for (let code = 0x21; code <= 0x7e; code += 1) {
    const flag = String.fromCharCode(code);
    const asPosting = accepts({
      postings: [{ account: "Assets:Cash", flag }],
    });
    if (!asPosting && !accepts({ flag })) continue;
    const flagged = await parseLedgerFiles(
      {
        "main.bean": `2024-01-01 open Assets:Cash\n2024-01-01 open Equity:Open\n2024-01-02 ${flag} "t"\n  ${flag} Assets:Cash 1 USD\n  Equity:Open\n`,
      },
      "main.bean",
    );
    const read = flagged.directives.find(
      (directive) => directive.type === "transaction",
    );
    if (
      !(
        flagged.errors.length === 0 &&
        read?.type === "transaction" &&
        read.flag === flag &&
        read.postings.length === 2 &&
        read.postings[0]?.flag === flag
      )
    ) {
      unreadFlags.push(flag);
    }
  }
  assert(
    unreadFlags.length === 0,
    `the engine reads every flag the validator accepts, on a transaction and a posting${unreadFlags.length ? ` (not: ${unreadFlags.join(" ")})` : ""}`,
  );
  for (const flag of ["*", "!", "P", "A", "Z", "'X"]) {
    const flagged = await parseLedgerFiles(
      {
        "main.bean": `2024-01-01 open Assets:Cash\n2024-01-01 open Equity:Open\n2024-01-02 ${flag} "t"\n  Assets:Cash 1 USD\n  Equity:Open\n`,
      },
      "main.bean",
    );
    const read = flagged.errors.length === 0 &&
      flagged.directives.some(
        (directive) =>
          directive.type === "transaction" && directive.flag === flag,
      );
    assert(
      accepts({ flag }) === read,
      `the validator ${read ? "accepts" : "refuses"} flag ${flag}, as the engine reads it`,
    );
  }

  // w21/649: an account with a ZWNJ or ZWJ is accepted, and the engine reads it.
  // w31-routine/082: every accepted Unicode account-start category parses intact, and
  // every rejected category (Ll, Sc, So, Pd, Ps, Cf at start, Lm, Nl, No, Mn,
  // non-ASCII Nd) fails to parse intact in rustledger.
  // w31-routine/251: stock refuses a root that starts with a caseless or titlecase
  // letter (`option "name_assets" "资产"` keeps `Assets`), and a first part
  // after the root that starts with one, so the parse reports those though
  // the engine reads them. The validator refuses them too (w31-routine/252).
  const stockRefuses = new Set([
    "资产:现金",
    "ǅ:Bank",
    "Assets:日本",
    "Assets:ǅ",
  ]);
  // Since 0.25 the engine reads any part after the first past the root, and
  // `Assets:١`, intact, and stock loads each clean: the check reads them as
  // stock does. The validator, whose rule the dashboard and app share, still
  // refuses them (w6/m14).
  const engineReadsSince025 = new Set([
    "Assets:Bank:épargne",
    "Assets:Bank:€",
    "Assets:Bank:😀",
    "Assets:Bank:—",
    "Assets:Bank:「Foo」",
    "Assets:Bank:\u200cFoo",
    "Assets:Bank:\u200dFoo",
    "Assets:Bank:ʰ",
    "Assets:Bank:Ⅱ",
    "Assets:Bank:²",
    "Assets:Bank:\u0301Foo",
    "Assets:Bank:١",
    "Assets:١",
  ]);
  const accountEngine = await loadRustledger();
  for (const [account, expected] of [
    ["Assets:Bank:Épargne", true],
    ["Assets:Bank:Café", true],
    ["Assets:Bank:日本", true],
    ["Assets:Bank:خانه\u200cها", true],
    ["Assets:Bank:क्\u200dष", true],
    ["Assets:Bank:1", true],
    ["Assets:Bank:A١", true],
    ["Assets:Bank:Foo—Bar", true],
    ["Assets:Bank:ǅ", true],
    ["Épargne:Bank", true],
    ["资产:现金", true],
    ["ǅ:Bank", true],
    ["Assets:日本", true],
    ["Assets:ǅ", true],
    ["Assets:Bank:épargne", false],
    ["Assets:épargne", false],
    ["épargne:Bank", false],
    ["Assets:Bank:€", false],
    ["Assets:Bank:😀", false],
    ["Assets:Bank:—", false],
    ["Assets:Bank:「Foo」", false],
    ["Assets:Bank:\u200cFoo", false],
    ["Assets:Bank:\u200dFoo", false],
    ["Assets:Bank:ʰ", false],
    ["Assets:Bank:Ⅱ", false],
    ["Assets:Bank:²", false],
    ["Assets:Bank:\u0301Foo", false],
    ["Assets:Bank:١", false],
    ["Assets:١", false],
    ["١:Bank", false],
    ["€:Bank", false],
    ["😀:Bank", false],
  ] as const) {
    const root = account.split(":")[0]!;
    const rootOpt =
      root === "Assets" ? "" : `option "name_assets" "${root}"\n`;
    const files = { "main.bean": `${rootOpt}2024-01-01 open ${account}\n` };
    const intact = (errors: unknown[], directives: DirectiveJson[]) =>
      errors.length === 0 &&
      directives.some(
        (directive) =>
          directive.type === "open" && directive.account === account,
      );
    const raw = accountEngine.Ledger.fromFiles(files, "main.bean");
    const engineIntact = intact(raw.getErrors(), raw.getDirectives());
    raw.free();
    const opened = await parseLedgerFiles(files, "main.bean");
    const hostedIntact = intact(opened.errors, opened.directives);
    const validatorAccepts = accepts({ postings: [{ account }] });
    const validatorTakes = expected && !stockRefuses.has(account);
    const engineReads = expected || engineReadsSince025.has(account);
    const stockLoads = validatorTakes || engineReadsSince025.has(account);
    assert(
      engineIntact === engineReads &&
        validatorAccepts === validatorTakes &&
        hostedIntact === stockLoads,
      `the engine ${engineReads ? "reads" : "refuses"} account ${JSON.stringify(account)}, the check ${stockLoads ? "accepts" : "refuses"} it as stock does, and the validator ${validatorTakes ? "accepts" : "refuses"} it (validator=${validatorAccepts}, engine=${engineIntact}, check=${hostedIntact})`,
    );
  }

  // w21/651: a futures currency is accepted exactly when the engine reads it
  // as written (the engine reads `/6E` as one sixth of `E`, so the parse
  // reports it instead, w31-routine/250). w31-routine/378: so is one longer than Beancount
  // 2's 24 characters, which Beancount 3 and the engine read whole.
  for (const currency of [
    "/ESZ24",
    "/NQH21_QNEG21C13100",
    "/6E",
    "/6.3",
    "A".repeat(25),
    "QA20261205RLONGCURRENCYTOKEN",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD",
    "/QAESZ26",
    `/${"A".repeat(39)}`,
  ]) {
    const futures = await parseLedgerFiles(
      {
        "main.bean": `2024-01-01 open Assets:Cash\n2024-01-01 open Equity:Open\n2024-01-02 * "t"\n  Assets:Cash 1 ${currency}\n  Equity:Open\n`,
      },
      "main.bean",
    );
    const read = futures.directives.find(
      (directive) => directive.type === "transaction",
    );
    const intact =
      futures.errors.length === 0 &&
      read?.type === "transaction" &&
      read.postings[0]?.units?.number === "1" &&
      read.postings[0]?.units?.currency === currency;
    assert(
      accepts({
        postings: [
          { account: "Assets:Cash", units: { number: "1", currency } },
        ],
      }) === intact,
      `the validator ${intact ? "accepts" : "refuses"} currency ${currency}, as the engine reads it`,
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
  verifyQueryWithBalanceDiagnostic,
  verifyValidationHints,
  verifyEngineVersion,
  verifyIncludedFileParse,
  verifyPoisonedWorkerRecovery,
  verifyPatternLimits,
  verifyWorkerHeapLimit,
  verifyTransactionLookups,
  verifyLookupCostAndPrice,
  verifyBalanceSheetCurrentEarnings,
  verifyTrialBalanceAdjustment,
  verifyTrialBalanceRounding,
  verifyPeriodOpeningEquity,
  verifyWindowedPlaintextExport,
  verifyPlaintextExportValidityOptions,
  verifyPlaintextExportRoots,
  verifyPlaintextExportMetadataQuoting,
  verifyUnavailableUnrealizedPlugin,
  verifyEngineOnlyPluginsRefused,
  verifyDottedPluginPathsRefused,
  verifyMultiLinePlugins,
  verifyCurrencyAccountsBase,
  verifyCurrencyAccountDirectives,
  verifyCheckClosingMarkers,
  verifyJournalRoundTrip,
  verifyPadExpansion,
  verifyIncludeForms,
  verifyDuplicateEntryIds,
  verifyIsolatedBlockBooking,
  verifyRawValidation,
  verifyNumberOnlyPostings,
  verifyBqlBlockComments,
  verifyBqlTerminators,
  verifyBqlUnicodeWhitespace,
  verifyQuotedFromNames,
  verifyQuotedFromLiterals,
  verifyColumnFolds,
  verifyMixedCaseColumns,
  verifyShellMixedCaseColumns,
  verifyQuotedAliases,
  verifyNullBetween,
  verifyParenthesizedBetween,
  verifyBalanceToleranceGrammar,
  verifyStockRefusedDirectives,
  verifyStockRefusedPostings,
  verifyStockRefusedCosts,
  verifyStockRefusedSpellings,
  verifyStockRefusedCurrencies,
  verifyRepeatedTerminators,
  verifyZeroBalanceText,
  verifyMultiLotText,
  verifyNullCells,
  verifyNativeFolds,
  verifyDistinctStarFolds,
  verifyHiddenColumnFolds,
  verifyStarAliases,
  verifyCompositeEquality,
  verifyShellCompositeEquality,
  verifyAmountEquality,
  verifyOrdinalIds,
  verifyIdGroups,
  verifyStringConcatenation,
  verifyDateArithmetic,
  verifyDateSubtraction,
  verifyImpossibleDateLiterals,
  verifyOpenScopeSummaries,
  verifyDateWindows,
  verifyFromPredicates,
  verifyHiddenOrderKeys,
  verifyQuotedColumns,
  verifySourceLocations,
  verifySubst,
  verifyStrArguments,
  verifyQuotedIdentifiers,
  verifyInventoryGroupBy,
  verifySetGroupBy,
  verifyValueTargets,
  verifyParenthesizedValueTargets,
  verifyJoinstrArity,
  verifyOrdinalRange,
  verifyShellOrdinals,
  verifyPivotGroupCoverage,
  verifyBooleanPredicates,
  verifyGroupCoverage,
  verifyNestedGroupCoverage,
  verifyDuplicateAliases,
  verifyMixedTypeComparisons,
  verifyParenthesizedMixedTypes,
  verifyIntegerMagnitudes,
  verifyCompoundOverflow,
  verifyDecimalPrecision,
  verifyAliasedNullDtypes,
  verifyMaskedNames,
  verifyShellMaskedNames,
  verifyDerivedColumnDtypes,
  verifyAmountColumnDtypes,
  verifyAccountDates,
  verifyNullFromBalance,
  verifyStringDtypes,
  verifyTextHeaderWidths,
  verifyNamedWindows,
  verifyShellNamedWindows,
  verifyDirectiveCounts,
  verifySourceFormatting,
  verifyDirectiveReports,
  verifyCostLotValuation,
  verifyAmortizeOver,
  verifyUnusedPadRechecks,
  verifyTwinPads,
  verifyPadSizing,
  verifyAverageSales,
  verifyUniquePrices,
  verifyOneCommodity,
  verifyCloseTree,
  verifyPromotedPluginErrors,
  verifyCheckAverageCost,
  verifyPluginErrorPlaces,
  verifyUniquePricesOrder,
  verifyPluginBundles,
  verifyNounusedOrder,
  verifyIncludeErrorPlaces,
  verifyAverageErrorPlaces,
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
  verifyIncludedEntryOptions,
  verifyMultilineSources,
  verifyDocumentSourcePaths,
  verifyDocumentDiscovery,
  verifyDiscoveredDocumentContext,
  verifyPluginEntryContext,
  verifyWrittenReservedFlags,
  verifyWindowedJournalPrices,
  verifyQueryDirectiveJournal,
  verifyNoteTagsAndLinks,
  verifyDocumentFiles,
  verifyTypedOpenBooking,
  verifyLoneElidedPosting,
  verifyStockOptionSpellings,
  verifyIncludedOperatingCurrencies,
  verifyOptionTrailersAndIncludedValueTargets,
  verifyIncludedFileOptions,
  verifyZeroUnitsAtCost,
  verifyTotalRounding,
  verifyUnreadableAccountParts,
  verifyUndecodableSources,
  verifyInventoryConversions,
  verifyLotCells,
  verifyInventoryArguments,
  verifyPluginNameHints,
  verifyQualifiedPluginNames,
  verifyStrictNullArguments,
  verifyEntryTolerances,
  verifyRoutedToleranceDefaults,
  verifyEntryTokenAgreement,
  verifyHeadingQuotes,
  verifyRestoredNoteTags,
  verifyTagVocabularies,
  verifyRawPluginMode,
  verifyPostingCostFilters,
  verifySourceLocationFilters,
  // w31-routine/278: a filter pattern reads as Python's re reads it.
  verifyPythonFilterPatterns,
  // w31-routine/279: a filter and an account read ı and İ as i.
  verifyTurkishDotlessI,
  // w31-routine/163: the engine's cost column drops a reduction's sign.
  verifyCostColumnSign,
  // w31-routine/209: the engine reads cost_label NULL without a cost.
  verifyCostLabelWithoutCost,
  // w31-routine/210: the engine reverses parent() and leaf() at a root.
  verifyStockParentLeaf,
  // w31-routine/235: the engine keys a group by a number's places, a lot by its units.
  verifyStockGroupKeys,
  // w31-routine/353: the engine orders an amount and a position by the number alone.
  verifyStockOrderKeys,
  verifyAmountExtrema,
  // w31-routine/249, w31-routine/304, w31-routine/352, w31-routine/253: 0.24 read
  // accounts on #entries, other_accounts, accounts and findfirst() unlike
  // stock; 0.25 reads them as stock (w6/m14).
  verifyStockEntryAccounts,
  verifyStockOtherAccounts,
  verifyStockPostingAccounts,
  // w31-routine/631: the engine reads entry.accounts and unknown attributes as NULL.
  verifyStockEntryAttributes,
  // w31-routine/641: the engine refuses a computed integer argument and a negative root() count.
  verifyStockIntegerArguments,
  // w6/050: the engine reads a negative splitcomp() index as 0 and a lowercase getprice() currency as NULL.
  verifyStockSplitcompAndGetpriceCase,
  // w31-routine/643: the engine reads a NULL getprice() or convert() date as the latest price.
  verifyStockNullPriceDates,
  // w31-routine/651: the engine refuses a minus of NULL.
  verifyStockNullNegation,
  // w31-routine/652: the engine reads a sum() of NULLs as NULL.
  verifyStockNullSums,
  // w31-routine/653: the engine's round(x, n) keeps fewer places than n.
  verifyStockRoundPlaces,
  // w31-routine/654: the engine's product or remainder of a zero is a bare 0.
  verifyStockZeroProducts,
  // w31-routine/513: parenthesized, BETWEEN, negated, and literal-first FROM filters stay postings.
  verifyFromFilterPostingsParity,
  verifyStockFindfirst,
  // w31-routine/254: the engine reads only() of a zero sum as NULL.
  verifyStockOnly,
  // w31-routine/327: the engine reads a short year in parse_date() before the year 100.
  verifyStockParseDate,
  // w31-routine/372: the engine compares a metadata value without converting it.
  verifyStockMetaComparisons,
  // w31-routine/328: the engine refuses stock date_part fields,
  // getitem(open_meta()) and repr().
  verifyStockFunctionGaps,
  // w31-routine/268: the engine lists BALANCES by name, stock by account type.
  verifyStockBalancesOrder,
  // w31-routine/598: raw BALANCES WHERE evaluates on the post-aggregation subquery.
  verifyStockBalancesWhere,
  // w23-routine/m20: replay the stock beanquery oracle through the shell service.
  verifyFilteredPrint,
  // w31-routine/322: the engine's PRINT drops costs, prices and metadata, and windows.
  verifyStockPrint,
  verifyBqlOracle,
  // w31-routine/117: and the text table rounds BQL arithmetic like stock.
  verifyDecimalContextText,
  verifyStoredQueries,
  // w31-routine/143: and the price lookups that chain where stock does not.
  verifyChainedPriceLookup,
  // w31-routine/166: and the price row order backend-v2's holdings settle from.
  verifyHoldingsPriceOrder,
  // w31-routine/176, w31-routine/178: and same-day lots across files, booked as stock does.
  verifyCrossFileLotOrder,
  // w31-routine/318: and a day's rows from two files, in stock's line order.
  verifyCrossFileDayOrder,
  // w31-routine/324: and a transaction's postings one currency group at a time.
  verifyStockPostingOrder,
  // w31-routine/333: and a sale's lots at their units and in stock's order.
  verifyStockLotOrder,
  // w23-routine/m41: replay the reports against the same stock answers.
  verifyReportOracle,
  // w23-routine/m40: run the BQL the hosted MCP surface tells agents to use.
  verifyServedBql,
  // w1/237: a 1,000-entry batch delete fits the write deadline.
  verifyBatchDeleteScale,
  // w31-routine/336: and a ledger with a parse error on every added line loads in
  // time linear in its size.
  verifyRefusedLineScale,
  verifyEntryMove,
  verifyEntryMoveWithKnownError,
  verifyScopedEntryMove,
  verifyDocumentEntryMove,
  verifyOwnKeyUnderPushmeta,
  verifyPushmetaOnTransactionsAlone,
  verifyNonColumnZeroPushmeta,
  verifyGlobCoveredEntryMove,
  verifyMoveIntoOpenPushScopes,
  verifyDuplicateTwinEntryMove,
  verifySlashDatedEntries,
  verifyServedCrlfSource,
  verifyEditToNoEntry,
  verifyStrayCarriageReturns,
  verifyCommentedLineSeparators,
  verifyTrailingCommentSeparators,
  verifyPostingComments,
  verifyProjectedIncludes,
  // w31-routine/462: includes nested past the depth the engine can load.
  verifyIncludeDepth,
  verifyByteOrderMark,
  verifyProjectedDocuments,
  verifyKnownLotErrors,
  verifyKnownCommodityErrors,
  verifyDrainedAndCommodityAttrErrors,
  verifyBalanceResiduals,
  verifyBalanceFigures,
  verifyBalancesDiscrepancy,
  verifyKnownPlacedErrors,
  verifyEditErrorLines,
  verifyProjectedEditLines,
  verifyOrphanedBudget,
  verifyAverageSaleNotBooked,
  verifyBareTotalCostSale,
  verifyCompoundCostInterpolation,
  verifyCompoundCostUnits,
  verifyCostReadShort,
  verifyStockStatements,
  verifyLowercaseBools,
  verifyParseRefusedDirectives,
  verifyMisgroupedNumbers,
  verifyDirectivesAboveRefusedLines,
  verifyHeaderFlagTokens,
  verifyUnskippedLines,
  verifyTagLines,
  verifyRecoveredDeclarations,
  verifyRecoveredDatedLines,
  verifyRecoveredIndentedLines,
  verifyRefusedStatements,
  verifyGluedStatementKeywords,
  verifyRecoveredNoteTags,
  verifyNoteHeaderTags,
  verifyRepeatedHeaderTags,
  verifyBookingMethods,
  verifyGlobIncludes,
  verifyWindowsIncludes,
  verifyPercentFlags,
  verifyFlagsAgainstAccounts,
  verifyStockDates,
  verifyRefusedDates,
  verifyStrayQuotes,
  verifyTextLineQuotes,
  verifyRecoveredRunOnQuotes,
  verifyNoneLotDates,
  verifySameTransactionLots,
  verifyNoneImplicitPrices,
  verifyImplicitPriceOrder,
  verifyCrossFileDrawnPrices,
  verifyCrossFileFeedPrices,
  verifyCustomStringEscapes,
  verifyStackedSigns,
  verifyStockQuotients,
  verifyCustomExpressions,
  verifyCustomNullValues,
  verifyDirectiveFieldTokens,
  verifyCostSpecTokens,
  verifyPostingOperatorEnds,
  verifyDeepExpressions,
  // w31-routine/381: and a GROUP BY key of inventory calls nested to the size cap.
  verifyNestedGroupKeys,
  // w31-routine/382: and an ORDER BY of many keys over a long SELECT list.
  verifyOrderByLookups,
  // w31-routine/383: and * items that multiply a subquery's columns.
  verifyStarColumns,
  // w31-routine/384, w31-routine/385: and much work done on each of a ledger's rows: many
  // values, or a long IN (…) list.
  verifyRowWork,
  // w31-routine/386: and a call whose string can pass what a worker holds.
  verifyStringOutput,
  verifyBareNumberTokens,
  verifyFuturesCurrencies,
  verifyQueriesBesideDiagnostics,
  verifyTradedPrices,
  verifyMismatchedPrices,
  verifyStockAccountNames,
  verifyDuplicateBalances,
  verifyRepeatedEntries,
  verifyCrossFileDuplicates,
  verifyDuplicateTransactions,
  verifyPadAtCost,
  verifyPadToleranceMultiplier,
  verifyNonColumnZeroPadTolerance,
  verifyNonColumnZeroInactivePads,
  verifyUnbookedChecks,
  verifyPadVerdicts,
  verifyRawPluginSteps,
  verifyCostCurrencyInference,
  verifyUnitsCurrencyInference,
  verifyRefusedLots,
  verifyCurrencyGroups,
  verifyUncostedReductions,
  verifyPluginsOverRefused,
  verifyPluginOrder,
  verifyAutoAccountsFirstUse,
  verifyAutoAccountsRefused,
  verifyInactiveAccountErrors,
  verifyReopenedAccounts,
  verifyDroppedBlankPostings,
  verifyCloseTreeDroppedCloses,
  verifyCloseTreeDrainsAndNotes,
  verifyInterpolationRounding,
  verifySplitTotalPrices,
  verifySellGainsTolerance,
  verifySellGainsRoots,
  verifyStockPerUnit,
  verifyStockLotCosts,
  verifyWildcardTolerance,
  verifyUnbookedAttributes,
  verifyUnbookedReads,
  verifyLastEntryLinks,
  verifySameDayTwins,
  verifyAutoPostings,
  verifyUnfilledGroups,
  verifyPriceAtCost,
  verifyBarePriceAtCost,
  verifyPricedUnfilledGroups,
  verifyFiscalYearEndUnreadable,
  verifyFavaBudgetErrors,
  verifyAccountJournalIncludeChildren,
  verifyAccountJournalRegister,
  verifyFavaOptionValueTypes,
  verifyTwinPadPadding,
  verifyCrossFilePadSource,
  verifyCrossFileBalancePad,
  verifyCrossFileTwinSources,
  verifyPreOpenPads,
  verifyPaddingMeta,
  verifyPaddingScale,
  verifyMetaKeyOrder,
  verifyBqlDiscoveredDocuments,
  verifyGuardCommentAndBackslashScanning,
  verifyStockRewriterParenthesizedArgs,
  verifySelectScopeKeywordAliases,
  verifySelectAliasKeywordHeaders,
  verifyCostLabelAndStockKeysKeywordAliases,
  verifyCostAndIdGuardKeywordAliases,
  verifyCostColumnAliasPositionsAndCase,
  verifyScopedAliasShadowingGuards,
  verifyScopedAliasReadsAndStarOrdinals,
  verifyStockStringPositions,
  verifyStockAmountCallKeys,
  verifyQuotedMetaEscapesAndPushmeta,
  verifyBulkEntriesOpenPushScopes,
  verifyDateGluedSourceSlice,
  verifySpacedParenTotalCosts,
  verifyMultilineAndDuplicateTotalCosts,
  verifyBookErrorHeaderVariants,
];


/**
 * w31-routine/574: date-glued headers (`2026-12-12*"Glued"`,
 * `2026-12-13txn "Glued"`, `2026-01-16note …`, `2026-01-16document …`,
 * `2026-01-01open …`, `2026-02-01close …`) must match `isTransactionBlock`,
 * `markPostingLines`, `withPushScope`, and `openLocations`/`closeLocations`
 * identically to spaced headers on the live engine.
 */
async function verifyDateGluedSourceSlice(): Promise<void> {
  // 1. Repro A: elided zero-residual postings on date-glued transactions must
  // drop false-positive E1001 (never opened) and E1003 (closed) errors.
  const reproA = [
    "2026-01-01 open Expenses:Food:Coffee",
    "2026-01-01 open Assets:Bank:Checking",
    "2026-01-01 open Expenses:Closed",
    "2026-02-01 close Expenses:Closed",
    "",
    '2026-12-12*"Glued"',
    "  Expenses:Food:Coffee  5.00 USD",
    "  Assets:Bank:Checking -5.00 USD",
    "  Expenses:QA20261214:NeverOpened",
    "",
    '2026-12-13txn "Glued txn"',
    "  Expenses:Food:Coffee  6.00 USD",
    "  Assets:Bank:Checking -6.00 USD",
    "  Expenses:Closed",
    "",
    '2026/12/14*"Slash glued"',
    "  Expenses:Food:Coffee  7.00 USD",
    "  Assets:Bank:Checking -7.00 USD",
    "  Expenses:QA20261214:NeverOpened",
    "",
    '2026-1-15*"Unpadded glued"',
    "  Expenses:Food:Coffee  8.00 USD",
    "  Assets:Bank:Checking -8.00 USD",
    "  Expenses:Closed",
    "",
  ].join("\n");
  const parsedA = await parseLedgerFilesInProcess(
    { "main.bean": reproA },
    "main.bean",
  );
  deepStrictEqual(
    parsedA.errors,
    [],
    "date-glued transactions with elided zero-residual postings raise no E1001/E1003 (w31-routine/574)",
  );

  // 2. Posting-level source line numbers (markPostingLines) work on date-glued
  // transactions through the real journal filter path.
  const journalA = new LedgerJournalService(
    fileMapRepoFactory({ "main.bean": reproA }) as never,
    {} as never,
  );
  const countFilter = async (filter: string) =>
    (
      await journalA.getJournal({
        ledgerId: "synthetic/date-glued-posting-lines",
        userId: undefined,
        query: { filter, directiveTypes: [DirectiveType.Transaction] },
      })
    ).total;
  deepStrictEqual(
    await countFilter('any(lineno:"^7$" account:Coffee)'),
    1,
    'markPostingLines annotates posting line 7 of 2026-12-12*"Glued" (w31-routine/574)',
  );
  deepStrictEqual(
    await countFilter('any(lineno:"^12$" account:Coffee)'),
    1,
    'markPostingLines annotates posting line 12 of 2026-12-13txn "Glued txn" (w31-routine/574)',
  );

  // 3. Repro B: moving date-glued transactions, note, and document out of
  // pushtag + pushmeta preserves tags on all four and metadata on transactions
  // alone, keeping errors at 0 after reload.
  const filesB: Record<string, string> = {
    "main.bean": [
      'option "operating_currency" "USD"',
      "2026-01-01 open Expenses:Food USD",
      "2026-01-01 open Assets:Cash USD",
      "",
      "pushtag #trip",
      'pushmeta proj: "alpha"',
      '2026-01-15*"Glued Coffee"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash   -5.00 USD",
      '2026-01-15txn "Glued Txn"',
      "  Expenses:Food  6.00 USD",
      "  Assets:Cash   -6.00 USD",
      '2026-01-16note Assets:Cash "hi"',
      '2026-01-16document Assets:Cash "local.txt"',
      "popmeta proj:",
      "poptag #trip",
      "",
    ].join("\n"),
    "local.txt": "receipt\n",
  };
  const { factory: factoryB } = committingRepo(filesB);
  const journalB = new LedgerJournalService(factoryB as never, {} as never);
  const paramsB = { ledgerId: "synthetic/date-glued-move", userId: "usr_1" };
  type RowB = {
    entry_hash: string;
    narration?: string;
    comment?: string;
    filename?: string;
    tags?: string[];
    meta?: Record<string, unknown>;
    source?: { sha256sum: string } | null;
  };
  const rowsB = async () =>
    (
      await journalB.getJournal({
        ...paramsB,
        userId: undefined,
        query: { includeSource: true },
      })
    ).data as unknown as RowB[];
  const listedB = await rowsB();
  const findB = (list: RowB[], match: (row: RowB) => boolean, label: string) => {
    const found = list.find(match);
    if (!found?.source) {
      throw new Error(`verifyDateGluedSourceSlice: missing row for ${label}`);
    }
    return found;
  };
  const targetsB = [
    findB(listedB, (row) => row.narration === "Glued Coffee", "Glued Coffee"),
    findB(listedB, (row) => row.narration === "Glued Txn", "Glued Txn"),
    findB(listedB, (row) => row.comment === "hi", "note"),
    findB(listedB, (row) => row.filename === "local.txt", "document"),
  ];
  const movedB = await journalB.moveSourceSlices({
    ...paramsB,
    entries: targetsB.map((row) => ({
      entryHash: row.entry_hash,
      sha256sum: row.source!.sha256sum,
    })),
    toPath: "2026/moved.bean",
    includeFrom: "main.bean",
  });
  deepStrictEqual(
    movedB.validation.newErrors,
    [],
    "moving date-glued scoped entries previews and commits cleanly (w31-routine/574)",
  );
  deepStrictEqual(
    filesB["2026/moved.bean"],
    [
      '2026-01-15*"Glued Coffee" #trip',
      '  proj: "alpha"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash   -5.00 USD",
      "",
      '2026-01-15txn "Glued Txn" #trip',
      '  proj: "alpha"',
      "  Expenses:Food  6.00 USD",
      "  Assets:Cash   -6.00 USD",
      "",
      '2026-01-16note Assets:Cash "hi" #trip',
      "",
      '2026-01-16document Assets:Cash "../local.txt" #trip',
      "",
    ].join("\n"),
    "moved date-glued entries keep #trip and transaction-only proj metadata (w31-routine/574)",
  );
  const reloadedB = await rowsB();
  const afterTxn = findB(
    reloadedB,
    (row) => row.narration === "Glued Coffee",
    "Glued Coffee after move",
  );
  const afterNote = findB(
    reloadedB,
    (row) => row.comment === "hi",
    "note after move",
  );
  const afterDoc = findB(
    reloadedB,
    (row) => row.filename === "local.txt",
    "document after move",
  );
  deepStrictEqual(
    [
      afterTxn.tags,
      afterTxn.meta?.["proj"],
      afterNote.tags,
      afterDoc.tags,
    ],
    [["trip"], "alpha", ["trip"], ["trip"]],
    "reloaded moved date-glued entries retain tags and metadata (w31-routine/574)",
  );

  // 4. Date-glued open/close directives resolve their written locations
  // (e.g. nounused places the unused-account error on line 2).
  const gluedOpenClose = [
    'plugin "beancount.plugins.nounused"',
    "2026-01-01open Expenses:Unused",
    "2026-01-01open Assets:Cash",
    "2026-02-01close Assets:Cash",
    "",
  ].join("\n");
  const parsedOC = await parseLedgerFilesInProcess(
    { "main.bean": gluedOpenClose },
    "main.bean",
  );
  deepStrictEqual(
    parsedOC.errors.map((error) => [error.line, error.message]),
    [[2, "Unused account 'Expenses:Unused'"]],
    "date-glued open locates nounused error at line 2 (w31-routine/574)",
  );

  console.log(
    "✓ date-glued transactions, notes, documents, and opens/closes drop elided E1001/E1003, mark posting lines, preserve push scopes on move, and resolve locations (w31-routine/574)",
  );
}

/**
 * w31-routine/581: total-cost expressions with whitespace after `(` or unary
 * signs (`{{ ( 500 ) USD }}`, `{{ ( 250 * 2 ) USD }}`, `{{ + ( 500 ) USD }}`)
 * must rewrite through `withCompoundTotalCosts` so `@rustledger/wasm` books
 * short covers without panicking and long sales without false `No matching
 * lot`, matching stock Beancount 3.2.3 across parse and BQL.
 */
async function verifySpacedParenTotalCosts(): Promise<void> {
  // 1. Short cover `5 VTI {{ ( 500 ) USD }}`: no WASM panic, 0 errors, zeroed position.
  const shortCover = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash",
    '2026-01-02 * "short"',
    "  Assets:Broker  -5 VTI {100 USD}",
    "  Assets:Cash  500 USD",
    '2026-01-03 * "cover"',
    "  Assets:Broker  5 VTI {{ ( 500 ) USD }}",
    "  Assets:Cash  -500 USD",
    "",
  ].join("\n");
  const parsedCover = await parseLedgerFilesInProcess(
    { "main.bean": shortCover },
    "main.bean",
  );
  deepStrictEqual(
    parsedCover.errors,
    [],
    "short cover with `{{ ( 500 ) USD }}` books with 0 errors and no WASM panic (w31-routine/581)",
  );
  const coverTxn = parsedCover.directives.find(
    (d) => d.type === "transaction" && d.narration === "cover",
  );
  deepStrictEqual(
    coverTxn?.type === "transaction" ? coverTxn.postings[0]?.cost : undefined,
    {
      number: { kind: "per_unit", value: "100" },
      currency: "USD",
      date: "2026-01-02",
    },
    "short cover books against the 100 USD 2026-01-02 lot (w31-routine/581)",
  );
  const coverQuery = await queryLedgerFilesResultInProcess(
    { "main.bean": shortCover },
    "main.bean",
    "SELECT account, units(sum(position)) AS units WHERE account ~ 'Broker|Cash' GROUP BY account ORDER BY account",
  );
  deepStrictEqual(
    coverQuery.errors,
    [],
    "BQL on short cover `{{ ( 500 ) USD }}` returns 0 errors (w31-routine/581)",
  );
  deepStrictEqual(
    coverQuery.rows,
    [
      ["Assets:Broker", { positions: [] }],
      ["Assets:Cash", { positions: [] }],
    ],
    "BQL on short cover `{{ ( 500 ) USD }}` shows both positions fully closed (w31-routine/581)",
  );

  // 2. Long sale with spaced parens, unary signs, date+label, single-letter, and futures currencies.
  const longSale = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash",
    '2026-01-02 * "buy"',
    '  Assets:Broker  25 VTI {100 USD, "lot1"}',
    "  Assets:Broker  5 VTI { 100 X }",
    "  Assets:Broker  5 VTI {100 /ESZ26}",
    "  Assets:Cash  -2500 USD",
    "  Assets:Cash  -500 X",
    "  Assets:Cash  -500 /ESZ26",
    '2026-01-03 * "sell"',
    "  Assets:Broker  -5 VTI {{ ( 250 * 2 ) USD }}",
    "  Assets:Broker  -5 VTI {{ + ( 500 ) USD }}",
    '  Assets:Broker  -5 VTI {{ ( 500 ) USD, 2026-01-02, "lot1" }}',
    '  Assets:Broker  -5 VTI {{ 2026-01-02, ( 500 ) USD, "lot1" }}',
    "  Assets:Broker  -5 VTI {{ - ( - 500 ) USD }}",
    "  Assets:Broker  -5 VTI {{ ( 500 ) X }}",
    "  Assets:Broker  -5 VTI {{ ( 500 ) /ESZ26 }}",
    "  Assets:Cash  2500 USD",
    "  Assets:Cash  500 X",
    "  Assets:Cash  500 /ESZ26",
    "",
  ].join("\n");
  const parsedSale = await parseLedgerFilesInProcess(
    { "main.bean": longSale },
    "main.bean",
  );
  deepStrictEqual(
    parsedSale.errors,
    [],
    "long sales with spaced-paren, unary-sign, dated/labelled, single-letter, and futures total costs book with 0 errors (w31-routine/581)",
  );
  const saleQuery = await queryLedgerFilesResultInProcess(
    { "main.bean": longSale },
    "main.bean",
    "SELECT account, units(sum(position)) AS units WHERE account ~ 'Broker|Cash' GROUP BY account ORDER BY account",
  );
  deepStrictEqual(
    saleQuery.rows,
    [
      ["Assets:Broker", { positions: [] }],
      ["Assets:Cash", { positions: [] }],
    ],
    "BQL on spaced-paren long sales shows every lot cleanly reduced to zero (w31-routine/581)",
  );

  // 3. Mismatched total cost `{{ ( 505 ) USD }}` is still refused and keeps its total cost read.
  const wrongTotal = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash",
    '2026-01-02 * "buy"',
    "  Assets:Broker  5 VTI {100 USD}",
    "  Assets:Cash  -500 USD",
    '2026-01-03 * "sell"',
    "  Assets:Broker  -5 VTI {{ ( 505 ) USD }}",
    "  Assets:Cash  505 USD",
    "",
  ].join("\n");
  const parsedWrong = await parseLedgerFilesInProcess(
    { "main.bean": wrongTotal },
    "main.bean",
  );
  deepStrictEqual(
    parsedWrong.errors.map((e) => [e.code, e.message]),
    [['BOOK', 'No matching lot for VTI in Assets:Broker (2026-01-03, "sell")']],
    "mismatched `{{ ( 505 ) USD }}` is refused as No matching lot (w31-routine/581)",
  );
  const wrongTxn = parsedWrong.directives.find(
    (d) => d.type === "transaction" && d.narration === "sell",
  );
  deepStrictEqual(
    wrongTxn?.type === "transaction"
      ? wrongTxn.postings[0]?.cost?.number
      : undefined,
    { kind: "total", value: "505" },
    "unbooked `{{ ( 505 ) USD }}` reads back as total 505 via withTotalCostsRead (w31-routine/581)",
  );

  // 4. Negative controls: date-only `{{ 2026-01-02 }}` books by date; `{{ foo USD }}` reports stock's syntax error.
  const dateOnly = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash",
    '2026-01-02 * "buy"',
    "  Assets:Broker  5 VTI {100 USD}",
    "  Assets:Cash  -500 USD",
    '2026-01-03 * "sell"',
    "  Assets:Broker  -5 VTI {{ 2026-01-02 }}",
    "  Assets:Cash  500 USD",
    "",
  ].join("\n");
  const parsedDateOnly = await parseLedgerFilesInProcess(
    { "main.bean": dateOnly },
    "main.bean",
  );
  deepStrictEqual(
    parsedDateOnly.errors,
    [],
    "date-only `{{ 2026-01-02 }}` stays unrewritten and books cleanly (w31-routine/581)",
  );

  const syntaxInvalid = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash",
    '2026-01-03 * "invalid"',
    "  Assets:Broker  -5 VTI {{ foo USD }}",
    "  Assets:Cash  500 USD",
    "",
  ].join("\n");
  const parsedInvalid = await parseLedgerFilesInProcess(
    { "main.bean": syntaxInvalid },
    "main.bean",
  );
  deepStrictEqual(
    parsedInvalid.errors.map((e) => [e.line, e.message]),
    [[4, "Invalid token: 'foo'"]],
    "syntax-invalid `{{ foo USD }}` stays unrewritten and reports stock's lexer error (w31-routine/581)",
  );

  console.log(
    "✓ spaced-paren and unary-sign total costs (`{{ ( 500 ) USD }}`, `{{ ( 250 * 2 ) USD }}`, `{{ + ( 500 ) USD }}`) book cleanly across parse and BQL without WASM panic (w31-routine/581)",
  );
}

/**
 * w31-routine/592: total-cost specs with multiline quoted lot labels
 * (`5 VTI {{500 USD, "a\nb"}}`, `-5 VTI {{500 USD, "lot\n1"}}`, escaped quotes)
 * and duplicate or malformed total-cost components on short covers
 * (`5 VTI {{500 USD, 500 USD}}`, `5 VTI {{USD, 600 USD}}`,
 * `5 VTI {{500 USD, TRUE}}`, `5 VTI {{500 USD, foo}}`, `5 VTI {{( 500 USD}}`)
 * must never bypass `withCompoundTotalCosts` / pre-blanking into a WASM panic
 * or false `BOOK: No matching lot`, and must keep downstream line numbers exact.
 */
async function verifyMultilineAndDuplicateTotalCosts(): Promise<void> {
  // 1. Variant A: valid short cover with multiline lot label `5 VTI {{500 USD, "a\nb"}}`.
  const shortMultiline = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash USD",
    '2026-01-02 * "Short"',
    '  Assets:Broker  -5 VTI {100 USD, "a',
    'b"}',
    "  Assets:Cash  500 USD",
    '2026-01-03 * "Cover"',
    '  Assets:Broker  5 VTI {{500 USD, "a',
    'b"}}',
    "  Assets:Cash  -500 USD",
    "",
  ].join("\n");
  const parsedShort = await parseLedgerFilesInProcess(
    { "main.bean": shortMultiline },
    "main.bean",
  );
  deepStrictEqual(
    parsedShort.errors,
    [],
    'short cover with multiline lot label `{{500 USD, "a\\nb"}}` books with 0 errors and no WASM panic (w31-routine/592)',
  );
  const shortQuery = await queryLedgerFilesResultInProcess(
    { "main.bean": shortMultiline },
    "main.bean",
    "SELECT account, units(sum(position)) AS units WHERE account ~ 'Broker|Cash' GROUP BY account ORDER BY account",
  );
  deepStrictEqual(
    shortQuery.rows,
    [
      ["Assets:Broker", { positions: [] }],
      ["Assets:Cash", { positions: [] }],
    ],
    "BQL on multiline-label short cover shows both positions fully closed (w31-routine/592)",
  );

  // 2. Variant B: valid long sale with multiline lot label `-5 VTI {{500 USD, "lot\n1"}}`
  //    plus escaped quotes inside a multiline label and exact downstream error line.
  const longMultiline = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash USD",
    '2026-01-02 * "Buy"',
    '  Assets:Broker  5 VTI {100 USD, "lot',
    '1"}',
    '  Assets:Broker  5 VTI {100 USD, "a\\"',
    'b"}',
    "  Assets:Cash  -1000 USD",
    '2026-01-03 * "Sell"',
    '  Assets:Broker  -5 VTI {{500 USD, "lot',
    '1"}}',
    '  Assets:Broker  -5 VTI {{500 USD, "a\\"',
    'b"}}',
    "  Assets:Cash  1000 USD",
    "2026-01-04 balance Assets:Cash  1 USD",
    "",
  ].join("\n");
  const parsedLong = await parseLedgerFilesInProcess(
    { "main.bean": longMultiline },
    "main.bean",
  );
  deepStrictEqual(
    parsedLong.errors.map((e) => [e.line, e.code]),
    [[15, "E2001"]],
    "long sales with multiline and escaped-quote lot labels book with no false BOOK error and keep downstream line 15 exact (w31-routine/592)",
  );

  // 3. Variant C: duplicate total cost on short cover `5 VTI {{500 USD, 500 USD}}`
  //    and mismatched first amount `{{600 USD, 500 USD}}`, plus long sale `{{500 USD, 600 USD}}`,
  //    currency-first `{{USD, 600 USD}}`, and multiline + duplicate `{{500 USD, "a\nb", 600 USD}}`.
  const dupShort = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash USD",
    '2026-01-02 * "Short"',
    "  Assets:Broker  -5 VTI {100 USD}",
    "  Assets:Cash  500 USD",
    '2026-01-03 * "Cover"',
    "  Assets:Broker  5 VTI {{500 USD, 500 USD}}",
    "  Assets:Cash  -500 USD",
    "",
  ].join("\n");
  const parsedDupShort = await parseLedgerFilesInProcess(
    { "main.bean": dupShort },
    "main.bean",
  );
  deepStrictEqual(
    parsedDupShort.errors.map((e) => [e.line, e.code, e.message]),
    [
      [
        7,
        "DUPLICATE_COST_COMPONENT",
        "Duplicate cost: 'CompoundAmount(number_per=Decimal('500'), number_total=None, currency='USD')'.",
      ],
    ],
    "duplicate total cost `{{500 USD, 500 USD}}` on short cover emits Duplicate cost cleanly without WASM panic (w31-routine/592)",
  );

  const dupLong = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash USD",
    '2026-01-02 * "Buy"',
    "  Assets:Broker  5 VTI {100 USD}",
    "  Assets:Cash  -500 USD",
    '2026-01-03 * "Sell"',
    "  Assets:Broker  -5 VTI {{500 USD, 600 USD}}",
    "  Assets:Cash  500 USD",
    "",
  ].join("\n");
  const parsedDupLong = await parseLedgerFilesInProcess(
    { "main.bean": dupLong },
    "main.bean",
  );
  deepStrictEqual(
    parsedDupLong.errors.map((e) => [e.line, e.code, e.message]),
    [
      [
        7,
        "DUPLICATE_COST_COMPONENT",
        "Duplicate cost: 'CompoundAmount(number_per=Decimal('600'), number_total=None, currency='USD')'.",
      ],
    ],
    "duplicate total cost `{{500 USD, 600 USD}}` on long sale books first cost and emits only Duplicate cost (w31-routine/592)",
  );

  const dupCurrencyFirst = dupShort.replace(
    "{{500 USD, 500 USD}}",
    "{{USD, 600 USD}}",
  );
  const parsedDupCur = await parseLedgerFilesInProcess(
    { "main.bean": dupCurrencyFirst },
    "main.bean",
  );
  deepStrictEqual(
    parsedDupCur.errors.map((e) => [e.line, e.code, e.message]),
    [
      [
        7,
        "DUPLICATE_COST_COMPONENT",
        "Duplicate cost: 'CompoundAmount(number_per=Decimal('600'), number_total=None, currency='USD')'.",
      ],
    ],
    "currency-first duplicate `{{USD, 600 USD}}` on short cover keeps `{USD}` without WASM panic (w31-routine/592)",
  );

  const dupMultiline = shortMultiline.replace(
    '5 VTI {{500 USD, "a\nb"}}',
    '5 VTI {{500 USD, "a\nb", 600 USD}}',
  );
  const parsedDupMl = await parseLedgerFilesInProcess(
    { "main.bean": dupMultiline },
    "main.bean",
  );
  deepStrictEqual(
    parsedDupMl.errors.map((e) => [e.line, e.code, e.message]),
    [
      [
        8,
        "DUPLICATE_COST_COMPONENT",
        "Duplicate cost: 'CompoundAmount(number_per=Decimal('600'), number_total=None, currency='USD')'.",
      ],
    ],
    "multiline label + duplicate total cost reports Duplicate cost at posting start line without WASM panic (w31-routine/592)",
  );

  // 4. Malformed total costs on short covers never panic WASM and report stock's syntax/lexer error.
  for (const [spec, expectedLine, expectedFragment] of [
    ["{{500 USD, TRUE}}", 7, "unexpected BOOL"],
    ["{{500 USD, QAB-}}", 7, "unexpected MINUS"],
    ["{{500 USD, foo}}", 7, "Invalid token: 'foo}}'"],
    ["{{( 500 USD}}", 7, "unexpected CURRENCY"],
    ["{{500 USD ; comment}}", 7, "unclosed cost specification"],
  ] as const) {
    const parsedBad = await parseLedgerFilesInProcess(
      { "main.bean": dupShort.replace("{{500 USD, 500 USD}}", spec) },
      "main.bean",
    );
    deepStrictEqual(
      parsedBad.errors.length,
      1,
      `malformed short cover ${spec} reports one error without WASM panic (w31-routine/592)`,
    );
    deepStrictEqual(
      parsedBad.errors[0]?.line,
      expectedLine,
      `malformed short cover ${spec} reports on line ${expectedLine} (w31-routine/592)`,
    );
    deepStrictEqual(
      parsedBad.errors[0]?.message.includes(expectedFragment),
      true,
      `malformed short cover ${spec} message includes ${expectedFragment}, got ${parsedBad.errors[0]?.message} (w31-routine/592)`,
    );
  }

  console.log(
    "✓ multiline-label, duplicate-amount, and malformed total costs book or report stock errors cleanly without WASM panic (w31-routine/592)",
  );
}

/**
 * w31-routine/582: `locateBookErrors`, `failedCurrencyGroups`, and
 * `withoutUnbookedTransactions` must locate failed bookings across every
 * valid Beancount transaction header (`?`, `&`, `#`, `%`, `P`, `[A-Z]`,
 * date-glued `2026-01-05*`, flag-glued `2026-01-05 *"..."`, trailing `;`
 * comments with quotes, omitted or multiline narrations, escaped quotes, and
 * BOM/indented/syntax-recovered headers), keeping valid sibling currency
 * groups booked in snapshot/journal/statements and excluding failed sales from
 * BQL so Journal, Statements, and BQL match stock Beancount 3.2.3.
 */
async function verifyBookErrorHeaderVariants(): Promise<void> {
  const buyBlock = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash",
    "2026-01-01 open Expenses:Fee",
    '2026-01-02 * "buy"',
    "  Assets:Broker  1 QAL2 {50 USD}",
    "  Assets:Cash  -50 USD",
  ].join("\n");
  const expectedMultiBql = [
    [
      "Assets:Broker",
      { positions: [{ units: { number: "1", currency: "QAL2" } }] },
    ],
    [
      "Assets:Cash",
      {
        positions: [
          { units: { number: "-5", currency: "EUR" } },
          { units: { number: "-50", currency: "USD" } },
        ],
      },
    ],
    [
      "Expenses:Fee",
      { positions: [{ units: { number: "5", currency: "EUR" } }] },
    ],
  ];
  const expectedSingleBql = [
    [
      "Assets:Broker",
      { positions: [{ units: { number: "1", currency: "QAL2" } }] },
    ],
    [
      "Assets:Cash",
      { positions: [{ units: { number: "-50", currency: "USD" } }] },
    ],
  ];
  const bqlQuery =
    "SELECT account, units(sum(position)) GROUP BY account ORDER BY account";

  const variants: Array<[label: string, header: string, expectedLine: number]> =
    [
      ["? flag", '2026-01-05 ? "sell-q"', 7],
      ["& flag", '2026-01-05 & "sell-amp"', 7],
      ["# flag", '2026-01-05 # "sell-hash"', 7],
      ["% flag", '2026-01-05 % "sell-pct"', 7],
      ["P flag", '2026-01-05 P "sell-P"', 7],
      ["custom uppercase flag", '2026-01-05 Q "sell-Q"', 7],
      ["date-glued *", '2026-01-05* "sell-dglued"', 7],
      ["flag-glued string", '2026-01-05 *"sell-fglued"', 7],
      ["date+flag-glued string", '2026-01-05*"sell-bglued"', 7],
      ["date-glued txn", '2026-01-05txn "sell-txng"', 7],
      ["trailing comment with quotes", '2026-01-05 * "sell-cmt" ; retry "v2"', 7],
      ["payee + narration + quoted comment", '2026-01-05 * "Payee" "sell-pn" ; "v2"', 7],
      ["omitted narration", "2026-01-05 *", 7],
      ["omitted narration + quoted comment", '2026-01-05 * ; "v2"', 7],
      ["escaped quotes", '2026-01-05 * "sell \\"hi\\"" ; "v2"', 7],
      ["multiline narration", '2026-01-05 * "sell\nline2" ; "v2"', 7],
      ["standalone indented header", '  2026-01-05 * "sell-indent"', 8],
      ["syntax-recovered header", '#TODO 2026-01-05 * "sell-recov"', 7],
      ["BOM-prefixed header", '\uFEFF2026-01-05 * "sell-bom"', 1],
    ];

  for (const [label, header, expectedLine] of variants) {
    const indent = header.startsWith("  ") ? "    " : "  ";
    const multiSell = [
      header,
      `${indent}Assets:Broker  -1 QAL2 {100 USD}`,
      `${indent}Assets:Cash  100 USD`,
      `${indent}Expenses:Fee  5 EUR`,
      `${indent}Assets:Cash  -5 EUR`,
    ].join("\n");
    const multiSrc =
      expectedLine === 1
        ? `${multiSell}\n${buyBlock}\n`
        : `${buyBlock}\n${expectedLine === 8 ? "\n" : ""}${multiSell}\n`;

    const parsedMulti = await parseLedgerFilesInProcess(
      { "main.bean": multiSrc },
      "main.bean",
    );
    const multiBookErrors = parsedMulti.errors.filter(
      (error) => error.code === "BOOK",
    );
    deepStrictEqual(
      multiBookErrors.map((error) => [error.file, error.line]),
      [["main.bean", expectedLine]],
      `multi-currency ${label}: BOOK error located on exact line (w31-routine/582)`,
    );
    const multiTxn = parsedMulti.directives.find(
      (directive) =>
        directive.type === "transaction" && directive.date === "2026-01-05",
    );
    deepStrictEqual(
      multiTxn !== undefined &&
        !isUnbookedDirective(multiTxn) &&
        multiTxn.type === "transaction"
        ? multiTxn.postings.map((posting) => [
            posting.account,
            posting.units?.number,
            posting.units?.currency,
          ])
        : null,
      [
        ["Expenses:Fee", "5", "EUR"],
        ["Assets:Cash", "-5", "EUR"],
      ],
      `multi-currency ${label}: valid EUR fee stays booked in snapshot (w31-routine/582)`,
    );
    const multiBql = await queryLedgerFilesResultInProcess(
      { "main.bean": multiSrc },
      "main.bean",
      bqlQuery,
    );
    deepStrictEqual(
      multiBql.rows,
      expectedMultiBql,
      `multi-currency ${label}: BQL keeps 1 QAL2, -50 USD, -5 EUR, +5 EUR fee (w31-routine/582)`,
    );

    // Single-currency failed sale: excluded from both snapshot balances and BQL.
    const singleSell = [
      header,
      `${indent}Assets:Broker  -1 QAL2 {100 USD}`,
      `${indent}Assets:Cash  100 USD`,
    ].join("\n");
    const singleSrc =
      expectedLine === 1
        ? `${singleSell}\n${buyBlock}\n`
        : `${buyBlock}\n${expectedLine === 8 ? "\n" : ""}${singleSell}\n`;
    const parsedSingle = await parseLedgerFilesInProcess(
      { "main.bean": singleSrc },
      "main.bean",
    );
    const singleBookErrors = parsedSingle.errors.filter(
      (error) => error.code === "BOOK",
    );
    deepStrictEqual(
      singleBookErrors.map((error) => [error.file, error.line]),
      [["main.bean", expectedLine]],
      `single-currency ${label}: BOOK error located on exact line (w31-routine/582)`,
    );
    const singleTxn = parsedSingle.directives.find(
      (directive) =>
        directive.type === "transaction" && directive.date === "2026-01-05",
    );
    deepStrictEqual(
      singleTxn !== undefined && isUnbookedDirective(singleTxn),
      true,
      `single-currency ${label}: failed sale marked unbooked in snapshot (w31-routine/582)`,
    );
    const singleBql = await queryLedgerFilesResultInProcess(
      { "main.bean": singleSrc },
      "main.bean",
      bqlQuery,
    );
    deepStrictEqual(
      singleBql.rows,
      expectedSingleBql,
      `single-currency ${label}: BQL excludes failed USD sale (w31-routine/582)`,
    );
  }

  // Exact repro through Journal + Trial Balance service layers (? flag).
  const reproSrc = [
    buyBlock,
    '2026-01-05 ? "qa-20261214-l2-sell-and-fee"',
    "  Assets:Broker  -1 QAL2 {100 USD}",
    "  Assets:Cash  100 USD",
    "  Expenses:Fee  5 EUR",
    "  Assets:Cash  -5 EUR",
    "",
  ].join("\n");
  const journal = new LedgerJournalService(
    fileMapRepoFactory({ "main.bean": reproSrc }) as never,
    {} as never,
  );
  const feeJournal = await journal.getJournal({
    ledgerId: "synthetic/book-errors-question-flag",
    userId: undefined,
    query: { account: "Expenses:Fee" },
  });
  const feeRow = (
    feeJournal.data as unknown as Array<{
      narration?: string;
      not_booked?: boolean;
    }>
  ).find((row) => row.narration === "qa-20261214-l2-sell-and-fee");
  deepStrictEqual(
    [feeRow?.narration, Boolean(feeRow?.not_booked)],
    ["qa-20261214-l2-sell-and-fee", false],
    "Journal lists ?-flagged multi-currency transaction as booked for surviving EUR fee (w31-routine/582)",
  );

  console.log(
    "✓ booking errors on ?, &, #, %, P, A-Z, date/flag-glued, trailing-comment, omitted/multiline/escaped, and BOM/indented/recovered headers locate accurately, preserve valid sibling currency groups, and exclude failed sales from BQL (w31-routine/582)",
  );
}

/**
 * w31-routine/614: `readsAlias` (`bql-balances-discrepancy.ts`) inspects only
 * post-SELECT alias-binding positions (`GROUP BY`, `HAVING`, `ORDER BY`,
 * `PIVOT BY`), never `WHERE` base-column predicates or duplicate `AS`
 * declarations in `SELECT`. Since 0.25 the engine answers `accounts` and
 * `other_accounts` itself, so ordering by them answers as stock does instead
 * of being refused (w6/m14).
 */
async function verifyScopedAliasReadsAndStarOrdinals(): Promise<void> {
  const src = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Assets:QA:Broker USD",
    "2026-01-01 open Income:Salary USD",
    '2026-01-02 * "Pay"',
    "  Assets:Cash  100 USD",
    "  Income:Salary",
    '2026-01-03 * "Self"',
    "  Assets:QA:Broker  50 USD",
    "  Assets:QA:Broker  -50 USD",
    "2026-01-04 balance Assets:Cash 999 USD",
    '2026-01-05 note Assets:Cash "hi"',
    "",
  ].join("\n");

  const shell = new LedgerShellService(
    singleFileRepoFactory(src) as never,
    {} as never,
  );
  const queryRows = async (query: string) =>
    (
      await shell.queryShell({
        ledgerId: "synthetic/scoped-alias-reads-star-ordinals",
        userId: undefined,
        query,
      })
    ).table?.rows;
  const assertRefused = async (query: string, pattern: RegExp) => {
    let caught: unknown;
    try {
      await shell.queryShell({
        ledgerId: "synthetic/scoped-alias-reads-star-ordinals",
        userId: undefined,
        query,
      });
    } catch (error) {
      caught = error;
    }
    assert(
      caught instanceof Error && pattern.test(caught.message),
      `expected "${query}" to fail matching ${pattern}, got ${String(caught)}`,
    );
  };

  // Repro 1: WHERE base column + duplicate AS declaration on #entries.
  deepStrictEqual(
    await queryRows(
      "SELECT date, accounts AS type FROM #entries WHERE type = 'open'",
    ),
    [
      ["2026-01-01", "Assets:Cash"],
      ["2026-01-01", "Assets:QA:Broker"],
      ["2026-01-01", "Income:Salary"],
    ],
    "SELECT date, accounts AS type FROM #entries WHERE type = 'open' succeeds and fills accounts (w31-routine/614)",
  );
  deepStrictEqual(
    (await queryRows("SELECT date AS d, accounts AS d FROM #entries"))?.slice(
      0,
      3,
    ),
    [
      ["2026-01-01", "Assets:Cash"],
      ["2026-01-01", "Assets:QA:Broker"],
      ["2026-01-01", "Income:Salary"],
    ],
    "SELECT date AS d, accounts AS d FROM #entries succeeds and fills accounts (w31-routine/614)",
  );

  // Repro 2: WHERE base column on postings other_accounts and accounts.
  deepStrictEqual(
    await queryRows(
      "SELECT date, other_accounts AS account WHERE account = 'Assets:QA:Broker' LIMIT 2",
    ),
    [
      ["2026-01-03", "Assets:QA:Broker"],
      ["2026-01-03", "Assets:QA:Broker"],
    ],
    "SELECT date, other_accounts AS account WHERE account = 'Assets:QA:Broker' succeeds and fills other_accounts (w31-routine/614)",
  );
  deepStrictEqual(
    await queryRows(
      "SELECT date, accounts AS account WHERE account = 'Assets:QA:Broker' LIMIT 2",
    ),
    [
      ["2026-01-03", "Assets:QA:Broker"],
      ["2026-01-03", "Assets:QA:Broker"],
    ],
    "SELECT date, accounts AS account WHERE account = 'Assets:QA:Broker' succeeds and deduplicates accounts (w31-routine/614)",
  );

  // Repro 3: WHERE base column + duplicate AS declaration on #balances.
  deepStrictEqual(
    await queryRows(
      "SELECT date, discrepancy AS account FROM #balances WHERE account = 'Assets:Cash'",
    ),
    [["2026-01-04", { USD: "-899" }]],
    "SELECT date, discrepancy AS account FROM #balances WHERE account = 'Assets:Cash' succeeds and fills discrepancy (w31-routine/614)",
  );
  deepStrictEqual(
    await queryRows("SELECT date AS d, discrepancy AS d FROM #balances"),
    [["2026-01-04", { USD: "-899" }]],
    "SELECT date AS d, discrepancy AS d FROM #balances succeeds and fills discrepancy (w31-routine/614)",
  );

  // Repro 4: SELECT * positional ORDER BY on #entries' accounts (16). Stock
  // compares sets by inclusion, so accounts none of which holds another keep
  // their order, both ways.
  const FIRST_ACCOUNTS = ["Assets:Cash", "Assets:QA:Broker", "Income:Salary"];
  for (const [query, at] of [
    ["SELECT * FROM #entries ORDER BY 16 LIMIT 3", 15],
    ["SELECT *, date FROM #entries ORDER BY 16 LIMIT 3", 15],
    ["SELECT date, * FROM #entries ORDER BY 17 LIMIT 3", 16],
    ["SELECT * FROM (SELECT * FROM #entries) ORDER BY 16 LIMIT 3", 15],
  ] as const) {
    deepStrictEqual(
      (await queryRows(query))?.map((row) => row[at]),
      FIRST_ACCOUNTS,
      `${query} answers as stock (w31-routine/614, w6/m14)`,
    );
  }
  // Stock's `*` on postings is five columns, and so is the engine's since 0.25.
  await assertRefused(
    "SELECT * FROM #postings ORDER BY 18 LIMIT 2",
    /ORDER BY position 18 is out of range/,
  );

  // Controls: other wildcard ordinals and post-SELECT alias reads answer too,
  // and unknown WHERE names stay refused.
  const starBy1 = await queryRows("SELECT * FROM #entries ORDER BY 1 LIMIT 3");
  deepStrictEqual(
    starBy1?.map((row) => [row[0], row[15]]),
    [
      [0, "Assets:Cash"],
      [1, "Assets:QA:Broker"],
      [2, "Income:Salary"],
    ],
    "SELECT * FROM #entries ORDER BY 1 succeeds and fills accounts (w31-routine/614)",
  );
  const starPlusDate = await queryRows(
    "SELECT *, date FROM #entries ORDER BY 17 LIMIT 1",
  );
  deepStrictEqual(
    starPlusDate?.map((row) => [row[0], row[15], row[16]]),
    [[0, "Assets:Cash", "2026-01-01"]],
    "SELECT *, date FROM #entries ORDER BY 17 succeeds and fills accounts (w31-routine/614)",
  );
  const datePlusStar = await queryRows(
    "SELECT date, * FROM #entries ORDER BY 16 LIMIT 1",
  );
  deepStrictEqual(
    datePlusStar?.map((row) => [row[0], row[1], row[16]]),
    [["2026-01-01", 0, "Assets:Cash"]],
    "SELECT date, * FROM #entries ORDER BY 16 succeeds and fills accounts (w31-routine/614)",
  );
  for (const [query, at] of [
    ["SELECT date, accounts AS a FROM #entries ORDER BY a LIMIT 3", 1],
    ["SELECT date, accounts AS type FROM #entries ORDER BY type LIMIT 3", 1],
    ["SELECT accounts AS d, date AS d FROM #entries ORDER BY d LIMIT 3", 0],
    ["SELECT date AS d, accounts AS d FROM #entries ORDER BY d LIMIT 3", 1],
  ] as const) {
    deepStrictEqual(
      (await queryRows(query))?.map((row) => row[at]),
      FIRST_ACCOUNTS,
      `${query} answers as stock (w31-routine/614, w6/m14)`,
    );
  }
  // Stock's other_accounts is a sorted list, ordered account by account; the
  // engine leaves the rows as they came (`withStockOrderKeys`, w6/m14).
  for (const query of [
    "SELECT date, other_accounts AS account ORDER BY account",
    "SELECT date, other_accounts ORDER BY other_accounts ASC",
    "SELECT date, other_accounts ORDER BY 2",
  ]) {
    deepStrictEqual(
      (await queryRows(query))?.map((row) => row[1]),
      ["Assets:Cash", "Assets:QA:Broker", "Assets:QA:Broker", "Income:Salary"],
      `${query} orders by the other accounts, as stock (w6/m14)`,
    );
  }
  await assertRefused(
    "SELECT date, discrepancy AS account FROM #balances ORDER BY account",
    /balances\.discrepancy cannot be used here/,
  );
  await assertRefused(
    "SELECT date, discrepancy AS d FROM #balances WHERE d IS NOT NULL",
    /column 'd' not found/,
  );

  console.log(
    "✓ post-SELECT alias read checks and #entries/#postings wildcard ordinal ordering match stock (w31-routine/614)",
  );
}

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
