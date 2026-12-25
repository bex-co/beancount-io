import { config } from "@/config";
import type {
  BeancountError,
  DirectiveJson,
  FileMap,
  FormatResult,
  Ledger,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";
import {
  directivesAboveRefusedLineErrors,
  dropUnparsedTransactions,
  isParseSummary,
  locatedParseErrors,
  locateParseErrors,
} from "./parse-errors";
import {
  withoutDirectivesStockDrops,
  withoutParseRefusedDirectives,
} from "./parse-refused-directives";
import { restoreEntrySortOrder } from "./entry-sort-order";
import { dropPaddingWithinTolerance, padLocator } from "./pad-tolerance";
import { paddingCurrencyErrors } from "./pad-currencies";
import { padAtCostErrors } from "./pad-at-cost";
import { withStockPaddingNumbers } from "./stock-padding-numbers";
import { withStockBalanceFigures } from "./stock-balance-figures";
import {
  errorKey,
  errorsHiddenByUnusedPads,
  padsPaddedFrom,
  withoutPads,
} from "./pad-recheck";
import { countsRefused, withBalanceVerdictsOf } from "./unbooked-checks";
import { withBalanceErrorDates } from "./balance-error-dates";
import { withValidationErrorHints } from "./validation-error-hints";
import { loadRustledger, type RustledgerModule } from "./loader";
import { queryResultToRecords, type QueryRecordsResult } from "./mappers";
import {
  buildSnapshotCacheKey,
  CoalescingLruCache,
  MAX_SNAPSHOT_CACHE_WEIGHT,
  RequestSnapshotCache,
  snapshotWeight,
  snapshotWeightForMb,
} from "./snapshot-cache";
import { LedgerHandleCache } from "./ledger-handle-cache";
import {
  applyPlugins,
  captureDirectiveSourceIds,
  captureDirectiveSourceLocations,
  captureGeneratedDirectives,
  captureUncategorizedDirectives,
  captureUnbookedDirectives,
  collectLedgerPlugins,
  getDirectiveSourceId,
  getDirectiveSourceLocation,
  HANDLED_PLUGIN_NAMES,
  inheritDirectiveSourceId,
  isGeneratedDirective,
  markGeneratedDirective,
  isUnbookedDirective,
  isUncategorizedDirective,
  markUncategorizedDirective,
  markUnbookedDirective,
  seedDirectiveSourceIds,
  restoreDirectiveSourceIds,
  restoreDirectiveSourceLocations,
  restoreGeneratedDirectives,
  restoreUncategorizedDirectives,
  restoreUnbookedDirectives,
  localTodayStr,
  neutralizeIncludedOptionsAndPlugins,
  skippedPluginError,
  stripFavaPlugins,
  type DirectiveSourceLocation,
} from "./plugins";
import {
  runPluginBundlesAsMembers,
  stripUnavailablePlugins,
} from "./plugins/strip";
import { reconcileDocumentErrors } from "./document-validation";
import { averageBookingErrors } from "./average-booking";
import {
  bookedWithoutRefusedLots,
  ledgerRefusals,
  mayMoveRefusedLots,
  mayRefuseBookedLots,
  refusedLotsMove,
} from "./refused-lots";
import {
  costCurrencyRefusals,
  mayLeaveCostCurrencyUnsettled,
  withHeldCostCurrencies,
} from "./cost-currency";
import {
  mayHoldUncostedBesideLots,
  lotlessTransactions,
  uncostedReductionRefusals,
  withMatchedLotCosts,
} from "./uncosted-reductions";
import { withoutRefusedImplicitPrices } from "./refused-implicit-prices";
import {
  sourceMayDrawOtherPrices,
  withStockImplicitPrices,
  withMismatchedPricesDrawn,
} from "./stock-implicit-prices";
import {
  restoreMismatchedPrices,
  withoutMismatchedPrices,
  writesMismatchedPrice,
} from "./mismatched-prices";
import { scanToleranceMultiplier } from "./tolerance-options";
import {
  totalOnlyCostErrors,
  zeroUnitsAtCostErrors,
} from "./zero-units-at-cost";
import { priceAtCostErrors } from "./price-at-cost";
import { totalRoundingErrors } from "./total-rounding";
import { openAutoAccounts, withoutUnreadAutoOpens } from "./auto-accounts";
import { reportPreOpenUses } from "./pre-open-uses";
import { withoutDroppedBlankPostingErrors } from "./inactive-account-errors";
import { orderMetaAsWritten } from "./meta-order";
import {
  mayHoldPushedMetaPastTransactions,
  readPushedMetaAsStock,
  sourceMayShadowPushedMeta,
  sourcePushesMeta,
  withoutMetaStacks,
} from "./pushed-meta";
import {
  discoverDocuments,
  hasDocumentsOption,
  mergeDiscoveredDocuments,
} from "./document-discovery";
import {
  closeTreeDropsCloses,
  closeTreeSeesAutoOpens,
  inactiveAfterGeneratedCloses,
  inactivePads,
  withoutDroppedCloseErrors,
  withoutDroppedCloses,
  withoutGeneratedCloseErrors,
} from "./generated-closes";
import { reconcileCheckCommodityErrors } from "./check-commodity";
import {
  closingBalances,
  reconcileCheckDrainedErrors,
  withoutDroppedCloseDrains,
} from "./check-drained";
import { drainsOfDroppedCloses } from "./check-runs";
import { dropClosingMarkers, marksClosingPostings } from "./check-closing";
import { reconcileCommodityAttrErrors } from "./commodity-attr";
import { reconcileCoherentCostErrors } from "./coherent-cost";
import { sellGainsErrors } from "./sell-gains";
import { reconcileLeafOnlyErrors } from "./leafonly";
import { STOCK_CURRENCY } from "./posting-syntax-errors";
import { withStockLines } from "./stock-lines";
import {
  atLotsOf,
  listsPrices,
  readsPrices,
  tradedLookupError,
  tradedPrices,
  unquotedValueError,
  type TradedPrices,
  withLinesAppended,
  withQuoteProbes,
} from "./traded-prices";
import { reconcileDuplicateErrors } from "./noduplicates";
import { locateRepeatedOpenCloseErrors } from "./repeated-opens-closes";
import { withReopenedAccounts } from "./reopened-accounts";
import { midCurrencyToleranceErrors } from "./balance-tolerance-syntax";
import { duplicateBalanceErrors } from "./duplicate-balances";
import { fiscalYearEndOptionErrors } from "./fava-options";
import { favaBudgetErrors } from "./fava-budgets";
import {
  directivesStockDrops,
  ENGINE_PIPE_ERROR,
  isEngineSyntaxError,
  linesRestated,
  restatesEngineParseError,
  stockSyntaxErrors,
  type DroppedDirectives,
} from "./stock-syntax-errors";
import { withStockBookingMethodErrors } from "./stock-booking-methods";
import { dateNoneBookedLots } from "./none-lot-dates";
import { undateInterpolatedLots } from "./interpolated-lot-dates";
import { withStockAccountNameErrors } from "./stock-account-names";
import { withIncludedOptionErrors } from "./included-option-errors";
import { SOURCE_DATE } from "./source-date";
import {
  readCrossFileSource,
  sourceListsADayOutOfOrder,
} from "./cross-file-order";
import {
  sourceRegroupsPostings,
  withStockPostingOrder,
} from "./stock-posting-order";
import { stockBookedLots } from "./booked-units";
import { sourceMayRebookLots, withStockBookedLots } from "./booked-lots";
import {
  rebookInStockOrder,
  STOCK_ORDER_ENTRY_POINT,
  stockOrderedSource,
} from "./cross-file-lots";
import { reconcileNounusedErrors } from "./nounused";
import { reconcileOneCommodityErrors } from "./one-commodity";
import { reconcileUniquePriceErrors } from "./unique-prices";
import { failedCurrencyGroups, mayFailOneGroup } from "./currency-groups";
import {
  captureStockPerUnitFigures,
  markStockPerUnitFigures,
  restoreStockPerUnitFigures,
  type StockPerUnitMark,
} from "./stock-per-unit";
import { mayFillBesideBookedCost, withStockBookedFills } from "./booked-fills";
import { autoPostingRefusals, mayLeaveGroupUnfilled } from "./auto-postings";
import {
  autoPostingCount,
  locateBookErrors,
  unbookedTransactions,
  withoutUnbookedTransactions,
} from "./book-errors";
import { locateOptionErrors, reconcileOptionErrors } from "./option-validation";
import {
  opsSteps,
  withoutSkippedSteps,
  withUnpaddedBalanceVerdicts,
} from "./ops-plugins";
import { isDocumentValidationError } from "./document-validation";
import {
  locateIncludeAndPluginErrors,
  reportUrlIncludes,
} from "./url-include-errors";
import {
  parseableFiles,
  readAsWritten,
  withDeclarationsAsRead,
} from "./parseable-files";
import { filesWithStrayCarriageReturnsAsSpaces } from "./stray-carriage-returns";
import { filesWithPostingCommentsIndented } from "./posting-comments";
import { reportUndecodableSources } from "./undecodable-sources";
import { withGlobIncludesRead } from "./glob-includes";
import { unresolvedNameError } from "./unresolved-name-guard";
import { integerOverflowError } from "./integer-overflow-guard";
import { windowFromError } from "./window-from-guard";
import {
  materializedLocationError,
  mayListEntryLocations,
  readsLocation,
  withoutMaterializedLocations,
} from "./materialized-locations";
import { isPlainPrint, stockPrintResult } from "./stock-print";
import { starAliasError } from "./star-alias-guard";
import { idColumnError } from "./id-column-guard";
import { costColumnError } from "./cost-column-guard";
import { fromColumnError } from "./from-column-guard";
import { readsAccountsTable, withAccountDates } from "./account-dates";
import { withWrittenBookings } from "./written-bookings";
import { compositeComparisonError } from "./composite-comparison-guard";
import { inventoryGroupByError } from "./inventory-group-by-guard";
import { valueTargetError } from "./value-target-guard";
import { joinstrArityError } from "./joinstr-arity-guard";
import { ordinalRangeError } from "./ordinal-range-guard";
import { orderByLookupError } from "./order-by-lookups";
import { rowWorkError } from "./row-work";
import { selectColumnError } from "./star-columns";
import {
  ledgerValueWidths,
  stringOutputError,
  type ValueWidths,
} from "./string-output";
import { collectLedgerCommodities } from "./cost-valuation";
import { groupByCoverageError } from "./group-by-coverage-guard";
import { stringConcatError } from "./string-concat-guard";
import { dateLiteralError } from "./date-literal-guard";
import { mixedComparisonError } from "./mixed-comparison-guard";
import { withStockCostLabel } from "./cost-label-column";
import { withStockParentLeaf } from "./parent-leaf-functions";
import { withStockGetpriceCase } from "./stock-getprice-case";
import { withStockIntegerArguments } from "./stock-integer-arguments";
import { withStockDistinctOrder } from "./stock-distinct-order";
import { withStockGroupKeys, withStockOrderKeys } from "./stock-group-keys";
import { withCallOrderKeys } from "./call-order-keys";
import { withStockOnly } from "./stock-only";
import { splitcompIndexError, withStockSplitcomp } from "./stock-splitcomp";
import { withStockDateFields } from "./stock-date-fields";
import { functionGapError, withStockOpenMeta } from "./stock-function-gaps";
import { parseDateLiteralError, withStockParseDate } from "./stock-parse-date";
import { withStockMetaComparisons } from "./stock-meta-comparisons";
import {
  nullPriceDateError,
  withStockNullPriceDates,
} from "./stock-null-price-dates";
import { refusesNegation, withStockNegation } from "./stock-null-negation";
import { withStockNullSums } from "./stock-null-sums";
import { withStockRoundPlaces } from "./stock-round-places";
import { withStockZeroProducts } from "./stock-zero-products";
import { withStockBalancesWhere } from "./stock-balances-where";
import {
  aggregateOperatingCurrencies,
  entryPointOptionLines,
} from "./beancount-options";
import { directiveToText } from "./journal-serialize";
import {
  buildSourceDetailsProbe,
  declarationSyntax,
  sourceDetailsFromProbe,
  type EntrySourceDetails,
  type SourceSyntax,
} from "./source-slice";
import {
  quotedMetaInSource,
  writtenMetaInSource,
  type QuotedMetaLookup,
} from "./source-meta-quoting";
import { getRustledgerWorkerPool } from "./rustledger-worker-pool";
import { assertIncludeDepth } from "./include-depth";

const UNSUPPORTED_JS_INTEGER_MESSAGE =
  "can't be represented as a JavaScript number";

/** Rustledger rejects integer query cells outside JS safe-integer range. */
export function isUnsupportedIntegerResultError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes(UNSUPPORTED_JS_INTEGER_MESSAGE)
  );
}

function unsupportedIntegerResultQueryError(
  causeMessage?: string,
): QueryResult {
  const maxSafe = Number.MAX_SAFE_INTEGER;
  const minSafe = Number.MIN_SAFE_INTEGER;
  const detail =
    causeMessage ??
    `Query result integer is outside the supported JavaScript safe-integer range (${minSafe} to ${maxSafe}); use a decimal literal (for example ${maxSafe}.0) to preserve exact digits.`;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: detail,
        code: null,
        phase: "query",
        hint: null,
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  };
}

/**
 * A fully-materialized snapshot of a parsed ledger. Every field is plain JSON
 * copied out of the WASM ledger before its native memory is released, so the
 * snapshot is safe to hold, cache, and serialize across a request.
 */
export interface LedgerSnapshot {
  valid: boolean;
  errors: BeancountError[];
  options: LedgerOptions;
  directives: DirectiveJson[];
  directiveCount: number;
  /** Worker-safe provenance, parallel to `directives`; internal engine data. */
  sourceIds?: Array<string | null>;
  /**
   * Each directive's declaring file and line, parallel to `directives`, so a
   * Document path resolves against its own file after the worker clone
   * (w4/301).
   */
  sourceLocations?: Array<DirectiveSourceLocation | null>;
  /** Which directives are generated copies, parallel to `directives`. */
  generated?: boolean[];
  /**
   * Which transactions failed booking, parallel to `directives`; present only
   * when one did. Balance reads skip them (w21/678).
   */
  unbooked?: boolean[];
  /**
   * Which of those stock refuses before booking, parallel to `directives`;
   * present only when one is. The attribute lists skip them (w31-routine/215).
   */
  uncategorized?: boolean[];
  /**
   * Stock's per-unit cost and price where a posting written with a total
   * reads otherwise on the engine; present only when one does (w31-routine/265).
   */
  stockPerUnit?: StockPerUnitMark[];
  /**
   * Whether a transaction's postings are listed in stock's order, one currency
   * group at a time, where the engine lists them as written; present only
   * when one is. BQL then reads the snapshot's stream (w31-routine/324).
   */
  regroupedPostings?: true;
  /**
   * Whether a sale's lots are listed at the units and in the order stock
   * books them, where the engine's differ; present only when one is. BQL
   * then reads the snapshot's stream (w31-routine/333).
   */
  rebookedLots?: true;
  /**
   * Whether the prices `implicit_prices` draws are stock's, or a day's prices
   * in stock's order, where the engine's differ; present only when they do.
   * BQL then reads the snapshot's stream (w31-routine/365, w31-routine/368).
   */
  stockImplicitPrices?: true;
  /**
   * Whether a directive other than a transaction lost a key the engine gave
   * it from `pushmeta`, which Beancount gives transactions alone; present
   * only when one did. BQL then reads the snapshot's stream (w31-routine/370).
   */
  unpushedMeta?: true;
  /**
   * Whether `option "documents"` discovery added any document from `repoPaths`;
   * present only when it did. BQL then reads the snapshot's stream
   * (w31-routine/492).
   */
  discoveredDocuments?: true;
  /** Complete source index, built only for callers that explicitly request it. */
  sourceDetails?: Record<string, EntrySourceDetails>;
}

/** Whether two errors say the same thing at the same place. */
const sameError = (a: BeancountError, b: BeancountError) =>
  a.code === b.code &&
  a.message === b.message &&
  a.file === b.file &&
  a.line === b.line;

/** Raw WASM snapshot plus the built-in pad plugin's synthesized postings. */
interface ParsedLedgerSnapshot extends LedgerSnapshot {
  paddingTransactions: DirectiveJson[];
}

export interface ParseLedgerOptions {
  applyTsPlugins?: boolean;
  today?: string;
  repoPaths?: readonly string[];
  /** Build source metadata for every dated block inside the worker/cache. */
  includeSourceDetails?: boolean;
}

export interface QueryLedgerOptions {
  repoPaths?: readonly string[];
}

/**
 * Parse `files` (a `path -> contents` map, with `include` resolved from
 * `entryPoint`) into a stateful WASM {@link Ledger}, run `fn` against it, and
 * ALWAYS release the ledger's native memory afterward. `read` gives the
 * engine's directives as Beancount reads them ({@link readAsWritten}).
 *
 * `fn` must fully materialize whatever it needs (the WASM accessors return
 * plain JSON) — do not return the live `Ledger` or lazy references to it, since
 * it is freed as soon as `fn` returns.
 */
export async function withLedger<T>(
  files: FileMap,
  entryPoint: string,
  fn: (ledger: Ledger, read: DirectiveReader) => T,
): Promise<T> {
  const mod = await loadRustledger();
  const ledger = ledgerFromFiles(mod, files, entryPoint);
  try {
    return fn(ledger, readAsWritten);
  } finally {
    ledger.free();
  }
}

type DirectiveReader = (directives: DirectiveJson[]) => DirectiveJson[];

/**
 * `source` written as stock reads it where the engine reads it otherwise, one
 * line for one: each stray `\r` as the space stock reads it as (w31-routine/347),
 * then each comment or key under a posting that would end its metadata for
 * the engine indented into the posting, where stock keeps the metadata
 * (w31-routine/348). The engine and every scan that stands in for stock's parser read
 * that text.
 */
export function filesAsStockLexes(source: FileMap): FileMap {
  return filesWithPostingCommentsIndented(
    filesWithStrayCarriageReturnsAsSpaces(source),
  );
}

/**
 * What a load of a source found that stock's parser drops: the engine's
 * located parse errors, and the source handed to the engine with each dated
 * directive they or `stockSyntaxErrors` refuse blank, `null` when none is
 * (see {@link ledgerFromFiles}).
 */
interface ParseRefusal {
  entryPoint: string;
  parseable: FileMap | null;
  errors: BeancountError[];
}
const parseRefusals = new WeakMap<FileMap, ParseRefusal>();

/**
 * Locate the engine's syntax errors inside each directive `dropped` blanks,
 * parsing each directive alone (all other lines blank, so line numbers stay
 * intact and no prior short lot exists to trigger rustledger 0.24's raw-`{{`
 * booking panic in `book.rs`, w31-routine/592).
 */
function droppedDirectiveParseErrors(
  parseable: FileMap,
  dropped: DroppedDirectives,
  mod: RustledgerModule,
): BeancountError[] {
  const errors: BeancountError[] = [];
  for (const [file, ranges] of dropped) {
    const content = parseable[file];
    if (content === undefined || ranges.length === 0) continue;
    const lines = content.split("\n");
    for (const [start, end] of ranges) {
      const alone = new Array<string>(lines.length).fill("");
      for (let at = start; at < end && at < lines.length; at += 1) {
        alone[at] = lines[at]!;
      }
      const located = locatedParseErrors(
        { [file]: alone.join("\n") },
        file,
        mod,
      );
      if (located !== undefined) {
        errors.push(...located.filter(isEngineSyntaxError));
      }
    }
  }
  return errors;
}

/**
 * The engine's ledger of `files`, handed over as {@link parseableFiles} gives
 * them, with each dated directive stock's parser drops handed over blank, line
 * breaks kept, so none of its postings count in a balance, BQL or the journal:
 * one the engine raised a parse error on a line of (w31-routine/255), and one
 * `stockSyntaxErrors` finds an error in that the engine reads past
 * (`2026-02-01 ** "Cafe"`, `Expenses:Food:`, `5.00 USD,`, w31-routine/274; see
 * `parse-refused-directives.ts`). A load whose engine reports a syntax error
 * is located first, so its errors are the ones the text raised, and each
 * directive `parseableFiles` hands it blank for the line of text below it is
 * read alone for its errors (`directivesAboveRefusedLineErrors`, w31-routine/344), as
 * stock reports its first one. Each source is scanned, located and loaded
 * again once. The query stream rendered from a booked snapshot holds no
 * directive stock drops and is not scanned.
 */
function ledgerFromFiles(
  mod: RustledgerModule,
  source: FileMap,
  entryPoint: string,
): Ledger {
  const files = filesAsStockLexes(source);
  const known = parseRefusals.get(files);
  if (known?.entryPoint === entryPoint) {
    return mod.Ledger.fromFiles(
      known.parseable ?? parseableFiles(files, entryPoint),
      entryPoint,
    );
  }
  const parseable = parseableFiles(files, entryPoint);
  const scanned = entryPoint !== MATERIALIZED_ENTRY_POINT;
  // If raw `{{` survives `withCompoundTotalCosts` (for example malformed
  // `{{500 USD, foo}}`, `{{( 500 USD}}`, `{{500 USD, TRUE}}`, or
  // `{{500 USD ; comment}}`), blank directives stock's pure-TS scan drops
  // before `parseMultiFile` or `Ledger.fromFiles` runs so rustledger 0.24
  // cannot panic in `book.rs` on short covers (w31-routine/592). Each dropped
  // directive is parsed alone (no prior lots) so engine-only syntax errors
  // still report at their exact line.
  if (
    scanned &&
    Object.values(parseable).some((content) => content.includes("{{"))
  ) {
    const stockDrops = directivesStockDrops(files, entryPoint, []);
    const stockBlanked = withoutDirectivesStockDrops(parseable, stockDrops);
    const errors = [
      ...(locatedParseErrors(stockBlanked, entryPoint, mod) ?? []),
      ...droppedDirectiveParseErrors(parseable, stockDrops, mod),
      ...directivesAboveRefusedLineErrors(files, entryPoint, mod),
    ];
    const blanked = withoutDirectivesStockDrops(
      withoutParseRefusedDirectives(stockBlanked, errors),
      directivesStockDrops(files, entryPoint, errors, true),
    );
    parseRefusals.set(files, {
      entryPoint,
      parseable: blanked === parseable ? null : blanked,
      errors,
    });
    return mod.Ledger.fromFiles(blanked, entryPoint);
  }
  const ledger = mod.Ledger.fromFiles(parseable, entryPoint);
  const errors = [
    ...(ledger.isValid() || !ledger.getErrors().some(isParseSummary)
      ? []
      : (locatedParseErrors(parseable, entryPoint, mod) ?? [])),
    ...(scanned
      ? directivesAboveRefusedLineErrors(files, entryPoint, mod)
      : []),
  ];
  const blanked = withoutDirectivesStockDrops(
    withoutParseRefusedDirectives(parseable, errors),
    scanned ? directivesStockDrops(files, entryPoint, errors, true) : new Map(),
  );
  parseRefusals.set(files, {
    entryPoint,
    parseable: blanked === parseable ? null : blanked,
    errors,
  });
  if (blanked === parseable) return ledger;
  ledger.free();
  return mod.Ledger.fromFiles(blanked, entryPoint);
}

/**
 * The engine's located parse errors in `files` as a load of them found them,
 * before any directive was blanked for them; `undefined` when no load of
 * these files located any.
 */
function knownParseErrors(
  files: FileMap,
  entryPoint: string,
): BeancountError[] | undefined {
  const known = parseRefusals.get(files);
  return known?.entryPoint === entryPoint && known.errors.length > 0
    ? known.errors
    : undefined;
}

/**
 * `files` as a load of them handed them to the engine, each dated directive
 * stock's parser drops blank and every line kept, so a scan of its headers
 * meets only the entries the stream holds; `files` when none was dropped.
 */
function filesAsLoaded(files: FileMap, entryPoint: string): FileMap {
  const known = parseRefusals.get(filesAsStockLexes(files));
  return (known?.entryPoint === entryPoint && known.parseable) || files;
}

/** Materialize the plain snapshot out of a live WASM ledger. */
function snapshotOf(
  ledger: Ledger,
  read: DirectiveReader,
): ParsedLedgerSnapshot {
  const expandedPads = ledger.expandPads();
  return {
    valid: ledger.isValid(),
    errors: withGlobIncludesRead(ledger.getErrors()),
    options: ledger.getOptions(),
    directives: read(expandedPads.directives),
    directiveCount: ledger.directiveCount(),
    paddingTransactions: expandedPads.padding_transactions,
  };
}

/**
 * The engine's snapshot of `files` with each transaction booked and each pad
 * padded in stock's order, when two files hold one day's lots and the engine
 * would book them in another (w31-routine/178), pad one account on one day and the
 * engine would pad it from another source (w31-routine/331), or assert a padded
 * account on one day and the engine would pad it for another balance
 * (w31-routine/375); `undefined` when its own booking already is stock's. A
 * stock-ordered file the snapshot cannot be matched with leaves the engine's.
 */
async function snapshotBookedInStockOrder(
  files: FileMap,
  entryPoint: string,
): Promise<ParsedLedgerSnapshot | undefined> {
  const ordered = stockOrderedSource(files, entryPoint);
  if (ordered === undefined) return undefined;
  const raw = await withLedger(files, entryPoint, snapshotOf);
  const stock = await withLedger(
    ordered.files,
    STOCK_ORDER_ENTRY_POINT,
    snapshotOf,
  );
  const booked = rebookInStockOrder(raw, stock, ordered);
  if (booked === undefined) return raw;
  return {
    ...booked,
    valid: !booked.errors.some((error) => error.severity === "error"),
  };
}

/**
 * The engine's snapshot of `files` booked as stock books it: a day's lots
 * from two files in stock's order (w31-routine/178), and each sale without the lots of
 * a transaction the ledger refuses (w31-routine/200).
 */
async function snapshotBooked(
  files: FileMap,
  entryPoint: string,
): Promise<ParsedLedgerSnapshot> {
  const book = async (source: FileMap) =>
    (await snapshotBookedInStockOrder(source, entryPoint)) ??
    (await withLedger(source, entryPoint, snapshotOf));
  const booked = await book(files);
  const rebooked = await bookedWithoutRefusedLots(
    booked,
    files,
    entryPoint,
    book,
  );
  if (rebooked === undefined) return booked;
  return {
    ...rebooked,
    valid: !rebooked.errors.some((error) => error.severity === "error"),
  };
}

/** Bookings of a source given cost currencies, the first one's included. */
const MAX_HELD_CURRENCY_ROUNDS = 4;

/**
 * {@link snapshotBooked}, booked again with the cost currency the account's
 * lots give a cost spec that leaves it out written in, where the engine took
 * another (w31-routine/202), and with the cost of the lot stock books a posting into
 * written in, where an account holds the commodity without a cost and the
 * engine booked a new lot (w31-routine/203), until it books them as stock does.
 * `files` is the source booked.
 */
async function snapshotBookedInHeldCurrencies(
  files: FileMap,
  entryPoint: string,
): Promise<{ files: FileMap; snapshot: ParsedLedgerSnapshot }> {
  let source = files;
  let snapshot = await snapshotBooked(source, entryPoint);
  const leavesCurrency = mayLeaveCostCurrencyUnsettled(source, entryPoint);
  const holdsUncosted = mayHoldUncostedBesideLots(source, entryPoint);
  if (!leavesCurrency && !holdsUncosted) {
    return { files: source, snapshot };
  }
  for (let round = 1; round < MAX_HELD_CURRENCY_ROUNDS; round += 1) {
    const held = leavesCurrency
      ? withHeldCostCurrencies(snapshot, source, entryPoint)
      : undefined;
    const written = holdsUncosted
      ? (withMatchedLotCosts(snapshot, held ?? source, entryPoint) ?? held)
      : held;
    if (written === undefined) break;
    source = written;
    snapshot = await snapshotBooked(source, entryPoint);
  }
  return { files: source, snapshot };
}

/**
 * {@link snapshotBookedInHeldCurrencies}, and when a transaction's sale fails
 * in one currency group, or a group has two numbers left out (w31-routine/217),
 * booked again with that group's postings commented out, so the transaction
 * keeps its other groups, as stock books it (w31-routine/201); then, when the engine
 * filled an elided leg beside
 * a sale whose lot booking picks otherwise than stock, booked again with
 * stock's number written into the leg (w31-routine/234).
 * `files` is the source booked, which every later booking of the parse
 * reads, and `refused` the errors those transactions keep, for the caller to
 * report without marking them not booked.
 */
async function snapshotBookedByGroup(
  files: FileMap,
  entryPoint: string,
): Promise<{
  files: FileMap;
  snapshot: ParsedLedgerSnapshot;
  refused: BeancountError[];
}> {
  const held = await snapshotBookedInHeldCurrencies(files, entryPoint);
  const first = held.snapshot;
  const groups = failedCurrencyGroups(
    first.directives,
    first.errors,
    held.files,
    entryPoint,
  );
  const grouped =
    groups === undefined
      ? { files: held.files, snapshot: first, refused: [] }
      : {
          files: groups.files,
          snapshot: await snapshotBooked(groups.files, entryPoint),
          refused: groups.errors,
        };
  const filled = withStockBookedFills(
    grouped.snapshot.directives,
    grouped.snapshot.errors,
    grouped.files,
    entryPoint,
    files,
  );
  if (filled === undefined) return grouped;
  return {
    ...grouped,
    files: filled,
    snapshot: await snapshotBooked(filled, entryPoint),
  };
}

/** `files`' directives, booked as {@link snapshotBooked} books them. */
async function bookedDirectives(
  files: FileMap,
  entryPoint: string,
): Promise<DirectiveJson[]> {
  if (mayRefuseBookedLots(files, entryPoint)) {
    return (await snapshotBooked(files, entryPoint)).directives;
  }
  return (
    (await snapshotBookedInStockOrder(files, entryPoint))?.directives ??
    withLedger(files, entryPoint, (ledger, read) =>
      read(ledger.getDirectives()),
    )
  );
}

const DIRECTIVE_SORT_ORDER: Partial<Record<DirectiveJson["type"], number>> = {
  open: -2,
  balance: -1,
  document: 1,
  close: 2,
};

function paddingPairKey(
  date: string,
  account: string,
  sourceAccount: string,
): string {
  return `${date}\0${account}\0${sourceAccount}`;
}

function hasMeta(
  meta: Record<string, unknown> | undefined,
): meta is Record<string, unknown> {
  return meta !== undefined && Object.keys(meta).length > 0;
}

/**
 * Stock's padding postings share the meta of the balance that drew them: the
 * first balance in the padding's currency on the pad's account or a child
 * after the pad, which marks that currency padded whether it fails or not.
 */
function giveBalanceMeta(
  awaiting: Map<string, Map<string, DirectiveJson[]>>,
  balance: Extract<DirectiveJson, { type: "balance" }>,
): void {
  const { currency } = balance.amount;
  let account = balance.account;
  for (;;) {
    const byCurrency = awaiting.get(account);
    const transactions = byCurrency?.get(currency);
    if (byCurrency !== undefined && transactions !== undefined) {
      byCurrency.delete(currency);
      if (hasMeta(balance.meta)) {
        transactions.forEach((transaction) => {
          if (transaction.type !== "transaction") return;
          transaction.postings.forEach((posting) => {
            posting.meta = { ...balance.meta };
          });
        });
      }
    }
    const parent = account.lastIndexOf(":");
    if (parent === -1) return;
    account = account.slice(0, parent);
  }
}

function paddingTransactionKey(directive: DirectiveJson): string | undefined {
  if (
    directive.type !== "transaction" ||
    directive.flag !== "P" ||
    directive.postings.length < 2
  ) {
    return undefined;
  }
  return paddingPairKey(
    directive.date,
    directive.postings[0].account,
    directive.postings[1].account,
  );
}

/**
 * Insert rustledger's generated padding transactions into the directive stream.
 * Beancount's built-in pad plugin places each generated `P` transaction directly
 * after the `Pad` that produced it. Rustledger returns those transactions in a
 * side array instead, so restore that stream shape before any report walks it.
 *
 * Twin pads (one day, account and source) share a key: the padding goes after
 * the last twin as Beancount meets them, by line in `files`, and takes its
 * source ID, so Entry Context names the twin that padded, not one reported as
 * unused (w31-routine/330).
 *
 * The padding carries the metadata stock's pad plugin gives it (w31-routine/350): the
 * transaction a copy of its pad's, and each posting a copy of the balance's it
 * fills, the first in its currency on the pad's account or a child after the
 * pad. The engine's padding has none, so the journal, a filter on the pad's
 * keys and BQL's `entry_meta` read nothing there. A pad or balance with no
 * metadata leaves the engine's. Read after `orderMetaAsWritten`, so each copy
 * keeps its source's key order.
 */
function mergePaddingTransactions(
  directives: DirectiveJson[],
  paddingTransactions: DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): DirectiveJson[] {
  if (paddingTransactions.length === 0) return directives;
  const paddedFrom = padsPaddedFrom(
    directives.filter((directive) => directive.type === "pad"),
    padLocator(files, undefined, entryPoint),
  );

  const pending = new Map<string, DirectiveJson[]>();
  const unkeyed: DirectiveJson[] = [];
  paddingTransactions.forEach((transaction) => {
    const key = paddingTransactionKey(transaction);
    if (key === undefined) {
      unkeyed.push(transaction);
      return;
    }
    const transactions = pending.get(key);
    if (transactions) transactions.push(transaction);
    else pending.set(key, [transaction]);
  });

  // Each padded account's padding that awaits the balance it fills, by
  // currency. The account's next padding takes its place, as stock's next pad
  // becomes the active one.
  const awaiting = new Map<string, Map<string, DirectiveJson[]>>();
  const merged: DirectiveJson[] = [];
  directives.forEach((directive) => {
    merged.push(directive);
    if (directive.type === "balance") {
      giveBalanceMeta(awaiting, directive);
      return;
    }
    if (directive.type !== "pad" || !paddedFrom.has(directive)) return;
    const key = paddingPairKey(
      directive.date,
      directive.account,
      directive.source_account,
    );
    const transactions = pending.get(key);
    if (!transactions) return;
    const byCurrency = new Map<string, DirectiveJson[]>();
    transactions.forEach((transaction) => {
      inheritDirectiveSourceId(directive, transaction);
      markGeneratedDirective(transaction);
      if (hasMeta(directive.meta)) transaction.meta = { ...directive.meta };
      const currency =
        transaction.type === "transaction"
          ? transaction.postings[0]?.units?.currency
          : undefined;
      if (currency !== undefined) {
        byCurrency.set(currency, [
          ...(byCurrency.get(currency) ?? []),
          transaction,
        ]);
      }
      merged.push(transaction);
    });
    awaiting.set(directive.account, byCurrency);
    pending.delete(key);
  });

  const unmatched = [...pending.values()].flat().concat(unkeyed);
  if (unmatched.length === 0) return merged;
  unmatched.forEach(markGeneratedDirective);

  // Defensive fallback for a future rustledger wire-shape change: retain every
  // generated posting and restore Beancount's entry_sortkey chronology.
  return [...merged, ...unmatched]
    .map((directive, index) => ({ directive, index }))
    .sort((left, right) => {
      const dateOrder = left.directive.date.localeCompare(right.directive.date);
      if (dateOrder !== 0) return dateOrder;
      const typeOrder =
        (DIRECTIVE_SORT_ORDER[left.directive.type] ?? 0) -
        (DIRECTIVE_SORT_ORDER[right.directive.type] ?? 0);
      return typeOrder !== 0 ? typeOrder : left.index - right.index;
    })
    .map(({ directive }) => directive);
}

const MATERIALIZED_ENTRY_POINT = "__plugin_transformed__.bean";

interface MaterializedDirectiveStream {
  files: FileMap;
  sourceByLine: ReadonlyMap<number, DirectiveSourceLocation>;
  /** The booking method written for each account the copy opens `"NONE"`. */
  writtenBookings: ReadonlyMap<string, string | undefined>;
}

function materializeDirectiveStreamWithSourceMap(
  directives: DirectiveJson[],
  entryPointSource: string | undefined,
  materializeOptions: {
    omitPadDirectives?: boolean;
    /** Keep a quoted number- or date-shaped meta value a string (w31-routine/179). */
    quotedMeta?: QuotedMetaLookup;
    /** Write these transactions without their postings. */
    headerOnly?: (directive: DirectiveJson) => boolean;
    /** Open these accounts `"NONE"`: their lots are written as booked. */
    matchesNoLot?: ReadonlySet<string>;
  } = {},
): MaterializedDirectiveStream {
  const { quotedMeta } = materializeOptions;
  const optionLines = entryPointOptionLines(entryPointSource);
  const segments: Array<{
    text: string;
    source?: DirectiveSourceLocation;
  }> = [
    ...optionLines.map((text) => ({ text })),
    ...directives
      .filter(
        (directive) =>
          materializeOptions.omitPadDirectives !== true ||
          directive.type !== "pad",
      )
      .map((directive) => ({
        // The engine reads this text back: an empty payee stays `""`.
        text: directiveToText(
          directive.type === "transaction" &&
            materializeOptions.headerOnly?.(directive) === true
            ? { ...directive, postings: [] }
            : directive.type === "open" &&
                materializeOptions.matchesNoLot?.has(directive.account) === true
              ? { ...directive, booking: "NONE" }
              : withoutMismatchedPrices(directive),
          {
            keepEmptyPayee: true,
            quotedInSource:
              quotedMeta &&
              ((key, value) => quotedMeta(directive.date, key, value)),
          },
        ),
        source: getDirectiveSourceLocation(directive),
      })),
  ];
  const sourceByLine = new Map<number, DirectiveSourceLocation>();
  let currentLine = 1;
  segments.forEach((segment, index) => {
    if (index > 0) currentLine += 2; // `join("\n\n")`
    const lineCount =
      segment.text.split("\n").length - (segment.text.endsWith("\n") ? 1 : 0);
    if (segment.source !== undefined) {
      for (let offset = 0; offset < lineCount; offset += 1) {
        sourceByLine.set(currentLine + offset, segment.source);
      }
    }
    currentLine += segment.text.match(/\n/gu)?.length ?? 0;
  });
  const source = segments.map((segment) => segment.text).join("\n\n");
  return {
    files: {
      [MATERIALIZED_ENTRY_POINT]: source.length > 0 ? `${source}\n` : "",
    },
    sourceByLine,
    writtenBookings: new Map(
      directives.flatMap((directive) =>
        directive.type === "open" &&
        materializeOptions.matchesNoLot?.has(directive.account) === true
          ? [[directive.account, directive.booking ?? undefined]]
          : [],
      ),
    ),
  };
}

function remapMaterializedError(
  error: BeancountError,
  sourceByLine: ReadonlyMap<number, DirectiveSourceLocation>,
): BeancountError {
  const source =
    error.line === null || error.line === undefined
      ? undefined
      : sourceByLine.get(error.line);
  return {
    ...error,
    file: source?.filename ?? null,
    line: source?.lineno ?? null,
    column: null,
    end_line: null,
    end_column: null,
  };
}

/** Re-run the built-in pad plugin after a TS user plugin changed the stream. */
async function expandTransformedPads(
  directives: DirectiveJson[],
  entryPointSource: string | undefined,
): Promise<DirectiveJson[]> {
  if (!directives.some((directive) => directive.type === "pad")) return [];
  const materialized = materializeDirectiveStreamWithSourceMap(
    directives,
    entryPointSource,
  );
  return withLedger(
    materialized.files,
    MATERIALIZED_ENTRY_POINT,
    (ledger) => ledger.expandPads().padding_transactions,
  );
}

/**
 * The engine's pads and balance checks run again over the entries Beancount
 * books, which leave out every transaction that failed to book (w31-routine/195). The
 * source is booked again with each one blanked out line for line, as the query
 * source drops them (w21/678). When the padding came from the plugins' stream,
 * that stream is rendered again without them. The run's errors come back with
 * its padding, and `files` is the blanked source when there is one.
 * `undefined` when no refused transaction can be placed in the source, or the
 * rendered stream does not parse: the engine's first run stays.
 */
async function checkedWithoutRefused(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  refused: ReadonlySet<DirectiveJson>,
  files: FileMap,
  entryPoint: string,
  transformedFrom: { entryPointSource: string | undefined } | undefined,
): Promise<
  | {
      paddingTransactions: DirectiveJson[];
      errors: BeancountError[];
      files?: FileMap;
    }
  | undefined
> {
  if (transformedFrom !== undefined) {
    const materialized = materializeDirectiveStreamWithSourceMap(
      directives.filter((directive) => !refused.has(directive)),
      transformedFrom.entryPointSource,
    );
    const rerun = await withLedger(
      materialized.files,
      MATERIALIZED_ENTRY_POINT,
      snapshotOf,
    );
    if (rerun.errors.some((error) => error.phase === "parse")) return undefined;
    return {
      paddingTransactions: rerun.paddingTransactions,
      errors: rerun.errors.map((error) =>
        remapMaterializedError(error, materialized.sourceByLine),
      ),
    };
  }
  const blanked = withoutUnbookedTransactions(files, errors, entryPoint);
  if (blanked === undefined) return undefined;
  const rerun =
    (await snapshotBookedInStockOrder(blanked, entryPoint)) ??
    (await withLedger(blanked, entryPoint, snapshotOf));
  return {
    paddingTransactions: rerun.paddingTransactions,
    errors: rerun.errors,
    files: blanked,
  };
}

async function transformedValidationErrors(
  directives: DirectiveJson[],
  entryPointSource: string | undefined,
): Promise<BeancountError[] | null> {
  const materialized = materializeDirectiveStreamWithSourceMap(
    directives,
    entryPointSource,
  );
  const snapshot = await withLedger(
    materialized.files,
    MATERIALIZED_ENTRY_POINT,
    snapshotOf,
  );
  // A renderer defect must not replace trustworthy errors from the original
  // parse with validation over a partial synthetic stream.
  if (snapshot.errors.some((error) => error.phase === "parse")) return null;
  return snapshot.errors
    .filter(
      (error) =>
        error.phase === "validate" && !isDocumentValidationError(error),
    )
    .map((error) => remapMaterializedError(error, materialized.sourceByLine));
}

/**
 * Restore the tags and links rustledger leaves off a Document (inline ones,
 * pushed tags) or a Note (all of them, w21/655) from the source.
 */
function mergeSourceSyntax(
  directives: DirectiveJson[],
  sourceDetails: ReadonlyMap<string, EntrySourceDetails>,
): DirectiveJson[] {
  return directives.map((directive) => {
    if (directive.type !== "document" && directive.type !== "note") {
      return directive;
    }
    const sourceId = getDirectiveSourceId(directive);
    const detail =
      sourceId === undefined ? undefined : sourceDetails.get(sourceId);
    const own = directive as SourceSyntax;
    const tags = [
      ...new Set([...(own.tags ?? []), ...(detail?.syntaxTags ?? [])]),
    ];
    const links = [
      ...new Set([...(own.links ?? []), ...(detail?.syntaxLinks ?? [])]),
    ];
    if (tags.length === 0 && links.length === 0) return directive;
    const enriched: DirectiveJson = {
      ...directive,
      ...(tags.length > 0 ? { tags } : {}),
      ...(links.length > 0 ? { links } : {}),
    };
    inheritDirectiveSourceId(directive, enriched);
    return enriched;
  });
}

/**
 * A pad's date and keyword wherever they are on a line: stock's parser and
 * the engine read one indented, past an error on its line, after a leading
 * UTF-8 BOM, or with nothing between the date and `pad` (`2026-08-02pad`,
 * w31-routine/563). Cheap and loose; a false positive only materializes BQL
 * over the cached snapshot.
 */
const PAD_LINE = new RegExp(
  String.raw`${SOURCE_DATE}[ \t\r]*pad(?=[ \t\r]|$)`,
  "u",
);
/**
 * A note's or document's date and keyword wherever they are on a line: stock's
 * parser reads one indented, or past an error on its line, too (w31-routine/295), and
 * with whitespace, a `\r` or nothing between them (w31-routine/296).
 */
const NOTE_OR_DOCUMENT = new RegExp(
  String.raw`${SOURCE_DATE}[ \t\r]*(note|document)`,
  "gu",
);
const NOTE = new RegExp(String.raw`${SOURCE_DATE}[ \t\r]*note`, "u");
/** A note's or document's date and keyword: an account it alone may name. */
const NAMED_BY_NOTE = new RegExp(
  String.raw`${SOURCE_DATE}[ \t\r]*(?:note|document)`,
  "u",
);
/**
 * A `pushtag`, its tag written against the keyword too (`pushtag#trip`,
 * w31-routine/294), wherever it is on its line: stock's parser reads one indented or
 * past an error (`#TODO pushtag #trip`, w31-routine/295).
 */
const PUSHTAG = /pushtag(?![A-Za-z0-9_-]*:)/u;

/**
 * Whether any file declares a `pad`. The engine pads every non-zero difference,
 * and the parse path drops the padding a balance's tolerance would not (w21/135),
 * so BQL has to run over that corrected stream or it sums the padded balance the
 * journal and trial balance do not show (w21/323).
 */
function sourceHasPad(files: FileMap): boolean {
  return Object.values(files).some((source) => PAD_LINE.test(source));
}

/**
 * A cost spec that leaves its per-unit number out beside a currency:
 * `{USD}`, `{# 5 USD}`, `{100 # USD}`.
 */
const COST_NUMBER_LEFT_OUT = String.raw`\{[ \t]*(?:#[ \t]*[\d.,]+[ \t]*)?(?:${STOCK_CURRENCY}|[A-Z])[ \t]*[,}]|\{(?:"(?:[^"\\]|\\.)*"|[^"{}\n])*#[ \t]*(?:${STOCK_CURRENCY}|[A-Z])[ \t]*[,}]`;
/**
 * That cost, captured, or a string or a comment matched whole: `{USD}` in a
 * narration is text.
 */
const COST_NUMBER_LEFT_OUT_OR_TOKEN = withStockLines(
  new RegExp(
    String.raw`"(?:[^"\\]|\\.)*(?:"|$)|;[^\n]*|(${COST_NUMBER_LEFT_OUT})`,
    "gsu",
  ),
);

/**
 * Whether any file may leave a lot's cost number for the booking to fill.
 * Since 0.25 the engine's `cost()` of such a lot is the residual it filled
 * from (`1005 USD`), where stock multiplies its units by the per-unit number
 * it filled (`1005.0 USD`); the snapshot writes that number out (w6/m14).
 * Only a query that weighs a lot at its cost ({@link WEIGHS_COST}) can tell,
 * and only by the places written or the last digit, so one that reads
 * `filename` or `lineno` too, which the copy cannot answer, is not run over it.
 */
function sourceLeavesCostNumberOut(files: FileMap): boolean {
  return Object.values(files).some(
    (source) =>
      source.includes("{") &&
      source
        .matchAll(COST_NUMBER_LEFT_OUT_OR_TOKEN)
        .some((match) => match[1] !== undefined),
  );
}

/** What multiplies a lot's units by its cost: `cost()`, `AT cost`, `weight`. */
const WEIGHS_COST = /(?<![\w$])(?:cost|weight)(?![\w$])/iu;

/** Whether any file may hold a posting with a cost or a price. */
function sourceMayTrade(files: FileMap): boolean {
  return Object.values(files).some((source) => /[{@]/u.test(source));
}

/**
 * Whether `source` declares a note or a document (`keyword`) whose header
 * carries a tag or a link, as stock's lexer reads one: after a string that
 * spans lines, written against the string, on a CRLF line (w31-routine/296).
 */
function declaresTaggedHeader(
  source: string,
  keyword: "note" | "document",
): boolean {
  for (const match of source.matchAll(NOTE_OR_DOCUMENT)) {
    if (match[1] !== keyword) continue;
    const syntax = declarationSyntax(source, match.index);
    if (syntax !== undefined && syntax.tags.length + syntax.links.length > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a note may carry tags or links rustledger drops: a note with a tag
 * or a link on its header, or a note in a file that pushes tags (w21/655),
 * either wherever it is on its line (w31-routine/295). Cheap and loose; a false
 * positive only costs the source probe.
 */
function sourceHasNoteSyntax(files: FileMap): boolean {
  return Object.values(files).some(
    (source) =>
      (PUSHTAG.test(source) && NOTE.test(source)) ||
      declaresTaggedHeader(source, "note"),
  );
}

/**
 * Whether a `pushtag` may hold over a note or a document, which the engine
 * gives no pushed tag in a query either (w21/655): the snapshot's stream
 * carries them (w31-routine/295). Cheap and loose, as {@link sourceHasNoteSyntax}.
 */
function sourcePushesTagsOverNotes(files: FileMap): boolean {
  return Object.values(files).some(
    (source) => PUSHTAG.test(source) && source.search(NOTE_OR_DOCUMENT) !== -1,
  );
}

/** Whether a document carries a tag or a link the engine's query leaves off it. */
function sourceHasTaggedDocument(files: FileMap): boolean {
  return Object.values(files).some((source) =>
    declaresTaggedHeader(source, "document"),
  );
}

/**
 * Parse a (multi-file) ledger into a plain {@link LedgerSnapshot}.
 *
 * When the entry point declares any `fava.plugins.*` plugin (which the WASM
 * cannot run — it would emit `E8005` and mark the ledger invalid), those
 * directives are stripped before parsing and the plugins are reimplemented in
 * the TS post-parse layer (`./plugins`): the returned `directives` are already
 * transformed, `valid` reflects post-strip validity, `directiveCount` is
 * recomputed from the transformed stream, and unsupported fava plugins surface a
 * friendly `TS_PLUGIN_SKIPPED` error instead of the raw `E8005`. Native
 * beancount plugins (e.g. `auto_accounts`) are left for the WASM to run.
 *
 * **Snapshots are cached and SHARED across requests** (see the cache below):
 * treat the returned snapshot as immutable — the top-level object and its
 * `errors`/`directives` arrays are frozen; derive new arrays instead of
 * mutating (the codebase's filter/clamp/serialize layers already do).
 *
 * Includes nested past `MAX_INCLUDE_DEPTH` are refused here, on the request
 * thread, before a worker is taken: the engine traps on a chain deep enough
 * (`include-depth.ts`). The query, count and entry-slice dispatchers refuse
 * them the same way.
 *
 * @param options.applyTsPlugins - set `false` to skip the TS plugin layer (raw parse).
 * @param options.today - inject a fixed `YYYY-MM-DD` "today" (amortize future-filter; for tests).
 */
export async function parseLedgerFiles(
  files: FileMap,
  entryPoint: string,
  options: ParseLedgerOptions = {},
): Promise<LedgerSnapshot> {
  assertIncludeDepth(files, entryPoint);
  // Jest transforms TypeScript in-process and cannot bootstrap the production
  // worker entry. Unit tests exercise the identical in-process implementation;
  // the real-WASM verifier exercises the worker-thread boundary.
  if (process.env.JEST_WORKER_ID !== undefined) {
    return parseLedgerFilesInProcess(files, entryPoint, options);
  }
  const workerOptions = {
    ...options,
    today: options.today ?? localTodayStr(),
  };
  const key = buildSnapshotCacheKey({
    files,
    entryPoint,
    effectiveToday: workerOptions.today,
    repoPaths: options.repoPaths,
    applyTsPlugins: options.applyTsPlugins,
    includeSourceDetails: options.includeSourceDetails,
  });
  return workerSnapshotCache.getOrLoad(key, async () => {
    const snapshot = await getRustledgerWorkerPool().parse(
      files,
      entryPoint,
      workerOptions,
    );
    if (snapshot.sourceIds !== undefined) {
      restoreDirectiveSourceIds(snapshot.directives, snapshot.sourceIds);
    }
    if (snapshot.sourceLocations !== undefined) {
      restoreDirectiveSourceLocations(
        snapshot.directives,
        snapshot.sourceLocations,
      );
    }
    if (snapshot.generated !== undefined) {
      restoreGeneratedDirectives(snapshot.directives, snapshot.generated);
    }
    if (snapshot.unbooked !== undefined) {
      restoreUnbookedDirectives(snapshot.directives, snapshot.unbooked);
    }
    if (snapshot.uncategorized !== undefined) {
      restoreUncategorizedDirectives(
        snapshot.directives,
        snapshot.uncategorized,
      );
    }
    if (snapshot.stockPerUnit !== undefined) {
      restoreStockPerUnitFigures(snapshot.directives, snapshot.stockPerUnit);
    }
    return Object.freeze({
      ...snapshot,
      errors: Object.freeze(snapshot.errors) as BeancountError[],
      directives: Object.freeze(snapshot.directives) as DirectiveJson[],
      ...(snapshot.sourceIds
        ? {
            sourceIds: Object.freeze(snapshot.sourceIds) as Array<
              string | null
            >,
          }
        : {}),
      ...(snapshot.generated
        ? { generated: Object.freeze(snapshot.generated) as boolean[] }
        : {}),
      ...(snapshot.unbooked
        ? { unbooked: Object.freeze(snapshot.unbooked) as boolean[] }
        : {}),
      ...(snapshot.uncategorized
        ? {
            uncategorized: Object.freeze(snapshot.uncategorized) as boolean[],
          }
        : {}),
      ...(snapshot.sourceLocations
        ? {
            sourceLocations: Object.freeze(
              snapshot.sourceLocations,
            ) as Array<DirectiveSourceLocation | null>,
          }
        : {}),
      ...(snapshot.sourceDetails
        ? { sourceDetails: Object.freeze(snapshot.sourceDetails) }
        : {}),
    });
  });
}

/** Worker-local implementation; request-path callers use parseLedgerFiles. */
export async function parseLedgerFilesInProcess(
  files: FileMap,
  entryPoint: string,
  options: ParseLedgerOptions = {},
): Promise<LedgerSnapshot> {
  const key = buildSnapshotCacheKey({
    files,
    entryPoint,
    // Resolve the plugin-effective day into the key so a snapshot can never
    // serve past midnight (amortize_over drops future-dated copies by "today").
    effectiveToday: options.today ?? localTodayStr(),
    repoPaths: options.repoPaths,
    applyTsPlugins: options.applyTsPlugins,
    includeSourceDetails: options.includeSourceDetails,
  });
  return snapshotCache.getOrLoad(key, () =>
    parseLedgerFilesUncached(files, entryPoint, options),
  );
}

/**
 * Worker-local parsed-snapshot cache: `Ledger.fromFiles` is synchronous WASM
 * parse (~100ms+/MB), and one dashboard screen fans out to many resolvers that
 * each re-parse the same commit — without this, N resolvers = N parses of
 * identical content back-to-back. Keyed by full content hash (files +
 * entry point + effective today + repoPaths + plugin switch), so correctness
 * is content-addressed: a push changes the FileMap → new key; midnight → new
 * key. The cache is bounded by the snapshots' total weight and their number.
 */
const SNAPSHOT_CACHE_MAX_ENTRIES = 8;
const SNAPSHOT_CACHE_WEIGHT = {
  max: MAX_SNAPSHOT_CACHE_WEIGHT,
  of: snapshotWeight,
};
const snapshotCache = new CoalescingLruCache<LedgerSnapshot>(
  SNAPSHOT_CACHE_MAX_ENTRIES,
  SNAPSHOT_CACHE_WEIGHT,
);
// Worker responses cross a structured-clone boundary, so retain the same
// content-addressed object identity/coalescing contract for request callers.
const workerSnapshotCache = new RequestSnapshotCache<LedgerSnapshot>({
  max: snapshotWeightForMb(config.ledgerParsedCacheMb),
  of: snapshotWeight,
});

/** Test hook: reset the shared snapshot cache (stubs vary per test case). */
export function clearLedgerSnapshotCache(): void {
  snapshotCache.clear();
  workerSnapshotCache.clear();
}

async function parseLedgerFilesUncached(
  source: FileMap,
  entryPoint: string,
  options: ParseLedgerOptions = {},
): Promise<LedgerSnapshot> {
  const files = filesAsStockLexes(source);
  const declared = collectLedgerPlugins(files[entryPoint]);
  // Beancount's own documents, pad and balance steps: under raw plugin
  // processing only those the ledger names run (w21/656, w31-routine/371).
  const steps = opsSteps(files, entryPoint);
  const applyTs =
    options.applyTsPlugins !== false &&
    declared.some((name) => name.startsWith("fava.plugins."));
  const hasHandledPlugin =
    applyTs && declared.some((name) => HANDLED_PLUGIN_NAMES.has(name));

  // Beancount applies option/plugin ONLY from the entry point, save the
  // operating currencies added below; the WASM applies them from included
  // files too, which can invalidate an otherwise-valid ledger (e.g. an
  // included `option "name_assets"` renames a root so entry-point postings
  // fail E1005). Blank those included directives (line-preserving) first;
  // stock's errors for their option lines are reported below (w31-routine/335).
  const { strippedFiles: scoped, errors: unavailablePlugins } =
    stripUnavailablePlugins(
      neutralizeIncludedOptionsAndPlugins(files, entryPoint),
      entryPoint,
    );
  const stripResult = applyTs
    ? stripFavaPlugins(scoped, entryPoint)
    : undefined;
  // The source the engine reads: Beancount's plugin bundles run as their
  // plugins (w31-routine/155); since 0.25 the engine's check_closing reads a
  // `closing` value with Python's truthiness itself (w31-routine/191, w6/m14).
  // Same-day lots in two files are booked in stock's order (w31-routine/178), a
  // sale after a refused transaction without its lots (w31-routine/200), a cost
  // currency left to the account's lots in their currency (w31-routine/202), and a
  // transaction whose sale fails in one currency group with its other groups
  // (w31-routine/201): from here on the engine reads the source so written. Since
  // 0.25 the engine prices a `@@` sale split across lots as stock does
  // (w31-routine/206, w6/m14).
  const booked = await snapshotBookedByGroup(
    runPluginBundlesAsMembers(stripResult?.strippedFiles ?? scoped, entryPoint),
    entryPoint,
  );
  const engineFiles = booked.files;
  const raw = booked.snapshot;
  // Beancount's check_closing takes the key off the posting it marks;
  // rustledger 0.24's kept it (w31-routine/191).
  const closingPostings = dropClosingMarkers(raw.directives, files, entryPoint);
  // Stock adds each included file's operating currencies to the entry file's
  // (w31-routine/182).
  const ledgerOptions: LedgerOptions = {
    ...raw.options,
    operating_currencies: aggregateOperatingCurrencies(
      raw.options.operating_currencies ?? [],
      files,
      entryPoint,
    ),
  };
  // Beancount gives an open `pushmeta` to transactions alone, and an entry's
  // own key wins over it; the engine gives it to every directive and lets
  // the push win (w31-routine/028, w31-routine/370).
  const unpushedMeta =
    (sourceMayShadowPushedMeta(engineFiles) ||
      mayHoldPushedMetaPastTransactions(raw.directives, engineFiles)) &&
    readPushedMetaAsStock(
      raw.directives,
      await bookedDirectives(withoutMetaStacks(engineFiles), entryPoint),
    );

  // Beancount's same-day order, before plugins and pad expansion walk it: the
  // engine groups a day by directive kind (w21/134).
  // A syntax error is reported once per file with no location; find it
  // (w21/187).
  // A directive the engine could not parse a line of was handed to it blank
  // (w31-routine/255); its errors are the ones that load located.
  const located = locateParseErrors(
    raw.errors,
    parseableFiles(engineFiles, entryPoint),
    entryPoint,
    await loadRustledger(),
    knownParseErrors(engineFiles, entryPoint),
  );
  let directives = dropUnparsedTransactions(
    restoreEntrySortOrder(
      raw.directives,
      engineFiles,
      entryPoint,
      readCrossFileSource,
    ),
    located,
    engineFiles,
  );
  // Stock's booking dates every lot a `NONE` account takes; the engine left a
  // posting against its holdings undated (w31-routine/260). Before any plugin copies
  // one, as stock books before plugins run.
  dateNoneBookedLots(directives, files, entryPoint);
  // Stock gives a lot whose units it fills no date; 0.25 dates it (w6/m14).
  undateInterpolatedLots(directives, files, entryPoint);
  // Since 0.25 the engine reports each account an entry names once, as stock
  // does (w31-routine/338, w6/m14).
  let errors = [...located, ...unavailablePlugins];
  let paddingTransactions = raw.paddingTransactions;
  // Beancount finds `option "documents"` files before any plugin (w21/738),
  // in its documents step, which raw mode runs only when the ledger names it.
  const discovered = steps.documents
    ? discoverDocuments(
        directives,
        files[entryPoint],
        entryPoint,
        options.repoPaths,
      )
    : { documents: [], errors: [], reported: new Set<string>() };
  errors = [...errors, ...discovered.errors];

  // rustledger 0.21's Document JSON omits inline tags/links. Recover them from
  // raw source, while also building the file/line sidecar needed by
  // link_documents' source-relative path resolution.
  let sourceDetails: Map<string, EntrySourceDetails> | undefined;
  if (
    options.includeSourceDetails === true ||
    hasHandledPlugin ||
    directives.some((directive) => directive.type === "document") ||
    discovered.documents.length > 0 ||
    sourceHasNoteSyntax(files)
  ) {
    const needsCompleteSourceIndex =
      options.includeSourceDetails === true || hasHandledPlugin;
    const sourceProbe = buildSourceDetailsProbe(
      engineFiles,
      files,
      withDeclarationsAsRead,
      options.includeSourceDetails === true,
    );
    // Booked as `raw` is, so an entry's ID hashes the lots it took, and put
    // in the stream's order, read from the lines of the files `raw` came
    // from, not the probe's: an ID numbers twins in the order it meets them,
    // so two same-day twins in files loaded otherwise than stock sorts them
    // took each other's file and line (w31-routine/390).
    const probedDirectives = restoreEntrySortOrder(
      await bookedDirectives(sourceProbe.files, entryPoint),
      engineFiles,
      entryPoint,
      readCrossFileSource,
    );
    sourceDetails = sourceDetailsFromProbe(probedDirectives, sourceProbe, {
      syntaxOnly: !needsCompleteSourceIndex,
    });
  }
  // A padding entry takes the ID of the pad it came from, so its detail opens
  // on a ledger with no plugins too (w21/875).
  const mismatchedPrices = writesMismatchedPrice(engineFiles);
  const tracksSourceIds =
    applyTs ||
    sourceDetails !== undefined ||
    // An ID hashes the posting without the price restored below.
    mismatchedPrices ||
    raw.paddingTransactions.length > 0;
  if (tracksSourceIds) {
    seedDirectiveSourceIds(directives, sourceDetails);
  }
  if (mismatchedPrices) {
    restoreMismatchedPrices(directives, engineFiles, entryPoint);
  }
  // Before the refusals below, whose prices the engine drew too.
  const withDrawn = withMismatchedPricesDrawn(
    directives,
    new Set(unbookedTransactions(errors, directives)),
    engineFiles,
    entryPoint,
  );
  const redrawnPrices = withDrawn !== directives;
  directives = withDrawn;
  if (sourceDetails !== undefined) {
    directives = mergeSourceSyntax(directives, sourceDetails);
  }
  // After the source is indexed: a discovered document has no source of its
  // own, and an identical written one must keep its identity.
  directives = mergeDiscoveredDocuments(directives, discovered.documents);
  // Stock books before plugins run, and refuses a posting held at cost with
  // zero units; the engine books it as an empty lot (w31-routine/140). It refuses
  // units left out at a cost with no per-unit number in its own words, on
  // the posting's line; the engine's refusal says it otherwise (w31-routine/218).
  const zeroUnitsAtCost = zeroUnitsAtCostErrors(directives, files, entryPoint);
  const totalOnly = totalOnlyCostErrors(directives, files, entryPoint);
  // It refuses a price left out on a posting at cost (`{10 USD} @ USD`); the
  // engine books the posting with no price (w31-routine/219). Read in the source
  // booked, where a group that failed is commented out (w31-routine/220).
  const priceAtCost = priceAtCostErrors(
    directives,
    errors,
    engineFiles,
    entryPoint,
  );

  // Whether the balances were checked on the plugins' transformed stream.
  let validatedTransformed = false;
  if (applyTs && stripResult) {
    const applied = applyPlugins(declared, directives, ledgerOptions, {
      today: options.today ?? localTodayStr(),
      writtenMeta: writtenMetaInSource(files),
    });
    directives = applied.directives;
    const skipped = stripResult.stripped
      .filter((plugin) => !HANDLED_PLUGIN_NAMES.has(plugin.name))
      .map((plugin) =>
        skippedPluginError(plugin.name, plugin.line, entryPoint),
      );
    const pluginErrors = [...applied.errors, ...skipped];
    const revalidated = hasHandledPlugin
      ? await transformedValidationErrors(directives, files[entryPoint])
      : null;
    validatedTransformed = revalidated !== null;
    if (revalidated === null) {
      errors = [...errors, ...pluginErrors];
    } else {
      // Beancount validates AFTER plugins. Preserve parse/lint/native-plugin
      // errors and the original file-aware document checks, but replace every
      // other pre-transform validation result with validation of the transformed
      // stream (notably balance assertions affected by amortize_over).
      errors = [
        ...errors.filter(
          (error) =>
            error.phase !== "validate" || isDocumentValidationError(error),
        ),
        // Discovery placed the error of a document dated before its
        // account's open, or of one never opened, already (w21/758, w31-routine/342).
        ...revalidated.filter(
          (error) =>
            error.file !== null ||
            ![...discovered.reported].some(
              (account) =>
                error.message ===
                `Invalid reference to unknown account '${account}'`,
            ),
        ),
        ...pluginErrors,
      ];
    }

    if (hasHandledPlugin) {
      paddingTransactions = await expandTransformedPads(
        directives,
        files[entryPoint],
      );
    }
  }

  // The WASM engine has no filesystem, so its `document`/`option "documents"`
  // existence checks always fail. Reconcile them against the real repo file
  // inventory (`repoPaths`), then recompute validity from the resulting errors.
  // Both checks are the documents step's.
  errors = steps.documents
    ? reconcileDocumentErrors(errors, options.repoPaths)
    : errors.filter((error) => !isDocumentValidationError(error));
  errors = locateOptionErrors(reconcileOptionErrors(errors), files, entryPoint);
  // Beancount refuses a sale from an AVERAGE position; rustledger books it.
  // Refused, the sale is not booked, so no balance counts it (w31-routine/183).
  // Found in the source booked: a sale refused in one currency group is
  // gone from it, and must not be taken for a later one (w31-routine/201). Stock
  // lists that error alone, not the engine's for the same sale (w31-routine/202).
  const average = averageBookingErrors(
    directives,
    engineFiles,
    entryPoint,
    errors,
  );
  average.refused.forEach(markUnbookedDirective);
  errors = [
    ...errors.filter((error) => !average.superseded.has(error)),
    ...average.errors,
  ];
  // Beancount refuses a transaction with a second auto posting whole, with
  // one error; the engine books one in two currencies and reports two errors
  // for one in one (w31-routine/216). It books none of a transaction whose every
  // currency group has two numbers left out, a posting with a currency and no
  // number beside an auto posting or another such, and keeps its entry; the
  // engine books it (w31-routine/217). A price with no number at a cost is one of
  // those numbers (w31-routine/220).
  // Found by the engine's own errors, which the plugins' revalidation may
  // have replaced, and the text.
  const autoPostings = autoPostingRefusals(directives, located, engineFiles);
  autoPostings.refused.forEach(markUnbookedDirective);
  autoPostings.uncategorized.forEach(markUncategorizedDirective);
  errors = errors.filter((error) => !autoPostings.replaces(error));
  // Beancount refuses a cost whose currency neither the transaction nor the
  // account's holdings give; the engine matches lots in every currency
  // (w31-routine/198). It refuses a posting with no units currency at a cost or a
  // price whose account's holdings do not give one; the engine gives it the
  // price's currency, or refuses the cost (w31-routine/245).
  const uncategorized = costCurrencyRefusals(
    directives,
    errors,
    files,
    entryPoint,
    new Set([
      ...unbookedTransactions(errors, directives),
      ...average.refused,
      ...autoPostings.refused,
    ]),
  );
  uncategorized.refused.forEach((directive) => {
    markUnbookedDirective(directive);
    markUncategorizedDirective(directive);
  });
  // Stock reports a posting it cannot categorize before the second auto
  // posting of the same transaction, and a units currency it cannot resolve
  // after.
  errors = [
    ...errors.filter((error) => !uncategorized.replaced.has(error)),
    ...uncategorized.errors.filter(
      (error) => !uncategorized.unresolved.has(error),
    ),
    ...autoPostings.errors,
    ...uncategorized.unresolved,
  ];
  // Beancount reads a posting at cost into an account that holds the
  // commodity without a cost, of the other sign, as a reduction, and refuses
  // it when no lot matches; the engine books a new lot (w31-routine/203).
  const reduced = uncostedReductionRefusals(
    directives,
    errors,
    engineFiles,
    entryPoint,
    new Set([
      ...unbookedTransactions(errors, directives),
      ...average.refused,
      ...autoPostings.refused,
      ...uncategorized.refused,
    ]),
    lotlessTransactions(errors, directives),
  );
  reduced.refused.forEach(markUnbookedDirective);
  errors = [
    ...errors.filter((error) => !reduced.replaced.has(error)),
    ...reduced.errors,
  ];
  // The transactions the ledger refused itself: their engine errors gave way
  // to its own, so none left is about them (w31-routine/315).
  const settled = new Set([
    ...average.refused,
    ...autoPostings.refused,
    ...uncategorized.refused,
    ...reduced.refused,
  ]);
  // Stock refuses those before `implicit_prices` runs; the engine drew a
  // price from each (w31-routine/203).
  directives = withoutRefusedImplicitPrices(
    directives,
    settled,
    engineFiles,
    entryPoint,
  );
  // Stock lists a drawn price at its transaction's line, among the day's
  // written prices; the engine lists the ones it draws after them (w31-routine/368).
  const drawn = withStockImplicitPrices(
    directives,
    new Set([...unbookedTransactions(errors, directives), ...settled]),
    engineFiles,
    entryPoint,
  );
  const stockImplicitPrices = redrawnPrices || drawn !== directives;
  directives = drawn;
  // Where the posting's group leaves another number out, stock reports that
  // alone (w31-routine/220).
  errors = [
    ...errors.filter((error) => !totalOnly.replaces(error)),
    ...zeroUnitsAtCost,
    ...totalOnly.errors.filter((error) => !autoPostings.covers(error)),
    ...priceAtCost.filter((error) => !autoPostings.covers(error)),
  ];
  // Stock weighs a total price or total cost at its 28-digit per-unit figure;
  // the engine weighs the total at face value (w31-routine/174). Stock books a sale
  // that takes a whole lot at the lot's units, and the engine's imbalance
  // that the written ones alone leave gives way (w31-routine/231). Stock fills an
  // elided leg beside such a sale from the lines as written (w31-routine/232).
  // The lots each sale took, as stock's inventory held them, which the
  // snapshot lists the sale's lots by once the checks have read it (w31-routine/333).
  const bookedLots = stockBookedLots(directives, errors, files, entryPoint);
  const rounding = totalRoundingErrors(
    directives,
    errors,
    files,
    entryPoint,
    bookedLots.units,
  );
  errors = [
    ...(rounding.withdrawn.size === 0
      ? errors
      : errors.filter((error) => !rounding.withdrawn.has(error))),
    ...rounding.errors,
  ];
  // Stock books before any plugin runs, so its checking plugins never read a
  // transaction the engine failed to book; marked now, as the refusals above
  // are, the plugins below skip it (w31-routine/204).
  unbookedTransactions(errors, directives, settled).forEach(
    markUnbookedDirective,
  );
  // Nor does it read a blank posting it drops because its transaction
  // already balances: no account check reads that posting (w31-routine/356).
  errors = withoutDroppedBlankPostingErrors(
    errors,
    directives,
    files,
    entryPoint,
  );
  // Nor does its auto_accounts open an account only such a transaction or
  // posting names; the checks below read the opens it makes (w31-routine/325,
  // w31-routine/356).
  directives = withoutUnreadAutoOpens(directives, files, entryPoint);
  // Beancount's unique_prices refuses only same-day prices that disagree.
  errors = reconcileUniquePriceErrors(errors, directives, files, entryPoint);
  // Beancount's onecommodity honours its opt-outs; rustledger's does not.
  errors = reconcileOneCommodityErrors(errors, directives, files, entryPoint);
  // Beancount's nounused and check_commodity report errors, not advice.
  errors = reconcileNounusedErrors(errors, directives, files, entryPoint);
  errors = reconcileCheckCommodityErrors(errors, directives, files, entryPoint);
  // Beancount places commodity_attr's on the commodity, in its words (w31-routine/156).
  errors = reconcileCommodityAttrErrors(errors, directives, files, entryPoint);
  // Beancount places these plugins' errors; leafonly once per account (w21/740).
  errors = reconcileLeafOnlyErrors(errors, directives, files, entryPoint);
  // A second open or close of a day, in two files, on the copy stock flags
  // (w31-routine/374). Placed before auto_accounts' and currency_accounts' closes,
  // which leave out a close the engine already reported.
  errors = locateRepeatedOpenCloseErrors(errors, files, entryPoint);
  // Beancount's noduplicates compares every entry by its fields, on the
  // later copy; the engine's compared transactions only, as written.
  errors = reconcileDuplicateErrors(errors, directives, files, entryPoint);
  // Since 0.25 the engine refuses that line too, as an unexpected `~`; this
  // error, which names the fix, stands in for it (w6/m14).
  const tolerances = midCurrencyToleranceErrors(files, entryPoint);
  const toleranceLines = new Set(
    tolerances.map((error) => `${error.file}\u0000${error.line}`),
  );
  errors = [
    ...errors.filter(
      (error) =>
        error.code !== "P0012" ||
        !toleranceLines.has(`${error.file}\u0000${error.line}`),
    ),
    ...tolerances,
  ];
  // Stock refuses an unquoted booking method, a second commodity directive, a
  // metadata key repeated on a transaction or posting, a posting's negative
  // price, merge cost, repeated cost component, or cost and price in two
  // currencies, a tags line after a posting, a header's `|`, an indented
  // comment no directive holds, a cost the engine reads short, whose
  // transaction it is not handed (w31-routine/242), a token where its grammar needs
  // another and a statement short of its fields (w31-routine/243), a column-0
  // `#TODO` or lone `*` line its lexer does not skip, which the engine is
  // handed as a comment (w31-routine/244), and a bool spelled `true` or `False`,
  // whose directive or stack statement the engine is not handed (w31-routine/248);
  // rustledger loads them. The scan's pipe errors replace the engine's
  // (w31-routine/148). The engine's parse errors show where stock's parser stays
  // quiet after one (w31-routine/240), and which lines it refuses itself (w31-routine/243).
  // On a line it refused, stock's words stand in for its own (w31-routine/255).
  const scanned = stockSyntaxErrors(files, entryPoint, located, true);
  const restated = new Set([
    ...scanned
      .filter(restatesEngineParseError)
      .map((error) => `${error.file}\u0000${error.line}`),
    // A directive after a tag the engine refused, which stock drops without
    // a word of its parser's (w31-routine/269), and a column-0 line of text, whose
    // errors are stock's lexer's and its parser's, where it is heard
    // (w31-routine/270).
    ...linesRestated(scanned),
  ]);
  // Stock's words for a line the engine refused stand where the engine's
  // stood, with the scan's words for the file's lines before it, so a parse
  // error keeps its place in line order before what the engine checked after
  // it, as in stock (w6/m14).
  // Each file's scanned words in line order, taken from the front, so the
  // merge stays linear in a file of thousands of refused lines.
  const placed = new Set<BeancountError>();
  const scannedByFile = new Map<string | null, BeancountError[]>();
  for (const error of scanned) {
    const inFile = scannedByFile.get(error.file);
    if (inFile) inFile.push(error);
    else scannedByFile.set(error.file, [error]);
  }
  for (const inFile of scannedByFile.values()) {
    inFile.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  }
  const taken = new Map<string | null, number>();
  const inPlaceOf = (refused: BeancountError): BeancountError[] => {
    const inFile = scannedByFile.get(refused.file) ?? [];
    let at = taken.get(refused.file) ?? 0;
    const from = at;
    while (
      at < inFile.length &&
      (inFile[at]!.line ?? 0) <= (refused.line ?? 0)
    ) {
      placed.add(inFile[at]!);
      at += 1;
    }
    taken.set(refused.file, at);
    return inFile.slice(from, at);
  };
  // Since 0.25 the engine refuses a number whose commas stock refuses
  // (`{1,2 USD}`) as `invalid number '1,2'`, where the scan has stock's
  // ValueError for it (w31-routine/321, w6/m14).
  const numberFormatLines = new Set(
    scanned
      .filter((said) =>
        said.message.startsWith("ValueError: Invalid number format"),
      )
      .map((said) => `${said.file}\u0000${said.line}`),
  );
  const numberRestated = (error: BeancountError) =>
    error.code === "P0005" &&
    numberFormatLines.has(`${error.file}\u0000${error.line}`);
  errors = [
    ...errors.flatMap((error) =>
      ENGINE_PIPE_ERROR.test(error.message)
        ? []
        : (error.code === "P0012" &&
              restated.has(`${error.file}\u0000${error.line}`)) ||
            numberRestated(error)
          ? inPlaceOf(error)
          : [error],
    ),
    ...scanned.filter((error) => !placed.has(error)),
  ];
  // Stock refuses an account whose first part starts with a caseless or
  // titlecase letter (`Expenses:食物`) or whose root no option names, on
  // every line, and a root or leaf option value its account rules refuse;
  // the engine read them clean, and applied any root, which the parse now
  // hands it as stock keeps it (w31-routine/251). The engine's E1005 on an `open`
  // gives way where the file's own roots at that line take the account
  // (w31-routine/335).
  errors = withStockAccountNameErrors(errors, files, entryPoint);
  // Stock reads a booking method only by its exact name. The engine is
  // handed each as stock applies it, and stock's errors for the rest stand
  // in for the engine's, but where stock's parser drops the `open` (w31-routine/246).
  errors = withStockBookingMethodErrors(errors, files, entryPoint);
  // Stock checks each included file's option lines as it reads them, though
  // it applies none beyond the file; the engine is handed none of them, so
  // it checked none (w31-routine/335).
  errors = withIncludedOptionErrors(errors, files, entryPoint);
  // Beancount's coherent_cost refuses any uncosted use of a currency held at
  // cost, on its line; the engine's only a priced one, unlocated (w31-routine/129).
  errors = reconcileCoherentCostErrors(errors, directives, files, entryPoint);
  errors = [
    ...errors,
    ...sellGainsErrors(directives, files, entryPoint, rounding.booked),
  ];
  // The engine validates before its plugins add close_tree's closes, and its
  // auto_accounts opens no account named only by a note or a close (w21/737).
  // A stream revalidated after the fava plugins saw those closes already, as
  // the engine makes them: its errors give way to these, or each posting was
  // reported twice (w21/755) and a late child's close lost its place (w21/776).
  if (validatedTransformed) {
    errors = withoutGeneratedCloseErrors(errors, directives, files, entryPoint);
  }
  // The zero balances the engine's check_drained made after a close
  // close_tree drops, where stock's makes none (w31-routine/311): no use to
  // auto_accounts, and out of the stream once the pads are checked. Read
  // without the padding, as stock pads after its plugins run.
  const droppedDrains = drainsOfDroppedCloses(directives, files, entryPoint);
  // Each account auto_accounts opens, on its first use of any kind: the
  // closes below are read against those opens (w31-routine/309).
  ({ directives, errors } = openAutoAccounts(
    directives,
    errors,
    files,
    entryPoint,
    droppedDrains,
  ));
  // Since 0.25 the engine reads a balance, note, close, pad or document
  // naming an account currency_accounts opens as stock does (w31-routine/313,
  // w6/m14).
  // Since 0.25 the engine checks close_tree's closes itself (w6/m14).
  errors = [
    ...errors,
    ...inactiveAfterGeneratedCloses(directives, files, entryPoint).filter(
      (made) => !errors.some((error) => sameError(error, made)),
    ),
  ];
  // The engine checks only transactions against a close (w21/756).
  errors = [...errors, ...inactivePads(directives, files, entryPoint)];
  // Stock reads an account opened again after its close as active from that
  // open; the engine, and the two checks above, as closed for good
  // (w31-routine/454).
  errors = withReopenedAccounts(errors, directives, files);
  // Beancount's close_tree drops a close whose account it does not see opened.
  errors = withoutDroppedCloseErrors(errors, files, entryPoint);
  // Read after the close reconcilers above, which match "never opened" text.
  errors = reportPreOpenUses(errors, directives, files);
  // Same-day twins are told apart by the one the engine left unbooked
  // (w31-routine/315).
  errors = locateBookErrors(errors, files, entryPoint, {
    directives: () => directives,
    settled,
  });
  const { repoPaths } = options;
  errors = reportUrlIncludes(errors, files, entryPoint, undefined, repoPaths);
  errors = locateIncludeAndPluginErrors(errors, files, entryPoint, repoPaths);
  errors = reportUndecodableSources(errors, files, entryPoint);

  // The transactions the pads and balances were checked without, and the
  // source they were checked against, those blanked (w31-routine/195).
  let uncounted: ReadonlySet<DirectiveJson> = new Set();
  let checkedFiles = engineFiles;
  // The stream the pads and balances were checked over. Since 0.25 the
  // engine pads and checks them over every posting, an account's before its
  // open or never opened too, as Beancount does (w31-routine/343, w6/m14).
  const checkedStream: readonly DirectiveJson[] = directives;
  if (steps.pad || steps.balance) {
    // Beancount pads and checks balances over what booking returned, without
    // the transactions it refused; the engine counts some of them (w31-routine/195).
    const refused = new Set<DirectiveJson>([
      ...unbookedTransactions(errors, directives, settled),
      ...average.refused,
      ...autoPostings.refused,
      ...uncategorized.refused,
      ...reduced.refused,
    ]);
    const rechecked = countsRefused(
      directives,
      refused,
      new Set([
        ...average.refused,
        ...autoPostings.refused,
        ...uncategorized.refused,
        ...reduced.refused,
      ]),
    )
      ? await checkedWithoutRefused(
          checkedStream,
          errors,
          refused,
          checkedFiles,
          entryPoint,
          hasHandledPlugin
            ? { entryPointSource: files[entryPoint] }
            : undefined,
        )
      : undefined;
    if (rechecked !== undefined) {
      paddingTransactions = rechecked.paddingTransactions;
      errors = withBalanceVerdictsOf(errors, rechecked.errors);
      checkedFiles = rechecked.files ?? checkedFiles;
      uncounted = refused;
    }
  }
  // No padding without the pad step.
  if (!steps.pad) paddingTransactions = [];
  // The inferred balance tolerance scales with the ledger's
  // `tolerance_multiplier`, as stock's `get_balance_tolerance` does; the
  // option lives in the entry point alone (w31-routine/103), like the transaction
  // precheck and the rounding recheck read it.
  const padding = dropPaddingWithinTolerance(
    directives,
    paddingTransactions,
    engineFiles,
    scanToleranceMultiplier([files[entryPoint] ?? ""]),
    entryPoint,
  );
  // The engine reports an earlier twin unused itself, beside the padding of
  // the last it pads within tolerance; once is enough (w31-routine/273).
  const reported = new Set(errors.map(errorKey));
  errors = [
    ...errors,
    ...padding.errors.filter((error) => !reported.has(errorKey(error))),
    // The engine never checks its padding against an `open` (w31-routine/014).
    ...paddingCurrencyErrors(
      directives,
      padding.paddingTransactions,
      engineFiles,
      entryPoint,
    ),
    // Nor against the lots the account holds at cost (w31-routine/194).
    ...padAtCostErrors(directives, padding.balances, errors, files, entryPoint),
  ];
  // The engine's errors for the source the balances were checked against,
  // with pads blanked (`blanked`), or for the stream a plugin transformed
  // without the pads `removed`. Checked again as the first pass was: the
  // blanked source has no amortize_over or forecast copies, so every balance
  // on an account a plugin moved failed against the untransformed postings
  // (w21/704).
  const recheck = (
    blanked: FileMap,
    removed: readonly DirectiveJson[],
  ): Promise<readonly BeancountError[] | null> => {
    if (!validatedTransformed) {
      return snapshotBookedInStockOrder(blanked, entryPoint).then(
        (booked) =>
          booked?.errors ??
          withLedger(blanked, entryPoint, (ledger) =>
            withGlobIncludesRead(ledger.getErrors()),
          ),
      );
    }
    // A stream that does not render (null) leaves the first run's verdicts.
    const gone = new Set<DirectiveJson>([...removed, ...uncounted]);
    return transformedValidationErrors(
      checkedStream
        .filter((directive) => !gone.has(directive))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
      files[entryPoint],
    );
  };
  if (steps.pad) {
    const hidden = errorsHiddenByUnusedPads(
      directives,
      padding.paddingTransactions,
      checkedFiles,
      errors,
      entryPoint,
    );
    const cleared = new Set(hidden.cleared);
    errors = [
      ...errors.filter((error) => !cleared.has(error)),
      ...hidden.added,
    ];
  }
  // Under raw mode, a balance step declared above the pad step, or without
  // one, checks every balance before any padding (w31-routine/371).
  const pads = steps.unpaddedBalances
    ? checkedStream.filter((directive) => directive.type === "pad")
    : [];
  const unpadded = pads.length > 0 ? withoutPads(checkedFiles) : undefined;
  if (unpadded !== undefined) {
    const verdicts = await recheck(unpadded, pads);
    if (verdicts !== null) {
      errors = withUnpaddedBalanceVerdicts(errors, verdicts);
    }
  }
  errors = withoutSkippedSteps(errors, steps);
  // The engine's meta is a hash map; show it as written (w21/778). Before the
  // padding copies its pad's and balance's, so each copy keeps their order
  // and claims no written entry of its own (w31-routine/350).
  orderMetaAsWritten(directives, files, entryPoint);
  // The transactions stock's balances count.
  const counted = (transaction: DirectiveJson) =>
    !uncounted.has(transaction) && !isUnbookedDirective(transaction);
  // At stock's places: a position that netted to zero passes none on (w31-routine/357).
  withStockPaddingNumbers(directives, padding.balances, counted);
  directives = mergePaddingTransactions(
    directives,
    padding.paddingTransactions,
    engineFiles,
    entryPoint,
  );
  // After the pad recheck, whose second run reports the engine's words again:
  // the balances stock never drains leave with their failures (w31-routine/311).
  // check_closing's failures are told from check_drained's first, and stay
  // where stock puts them, nowhere (w31-routine/367).
  const closing = closingBalances(
    errors,
    directives,
    closingPostings,
    counted,
    files,
    entryPoint,
  );
  ({ directives, errors } = withoutDroppedCloseDrains(
    directives,
    errors,
    droppedDrains,
    closing.failed,
  ));
  errors = reconcileCheckDrainedErrors(
    errors,
    directives,
    files,
    entryPoint,
    closing,
  );
  // Stock allows one balance figure per account, currency and day, counting
  // the plugins' zero balances, raw mode too (w31-routine/193).
  errors = [
    ...errors,
    ...duplicateBalanceErrors(directives, files, entryPoint, closingPostings),
  ];
  // The closes Beancount's close_tree drops leave the stream once every check
  // above has read it at its place among the plugins (w31-routine/310).
  directives = withoutDroppedCloses(directives, files, entryPoint);

  errors = withBalanceErrorDates(errors, engineFiles);
  // A figure divided from a total, as stock divides it, for the journal to
  // show; the stream keeps the engine's (w31-routine/265). The price implicit_prices
  // draws from one is stock's in the stream itself (w31-routine/377).
  directives = markStockPerUnitFigures(directives, files, entryPoint);

  // The transactions the engine could not book stay in the stream (the journal
  // and Entry Context open them) but are marked, so no balance counts them.
  unbookedTransactions(errors, directives, settled).forEach(
    markUnbookedDirective,
  );
  // Stock refuses a second posting with no amount before it books anything,
  // and keeps no entry for it (w31-routine/215).
  directives
    .filter(
      (directive) =>
        isUnbookedDirective(directive) && autoPostingCount(directive) > 1,
    )
    .forEach(markUncategorizedDirective);
  // Stock lists a transaction that weighs in two currencies one currency
  // group at a time, the engine as written (w31-routine/324). Last, once every check
  // above has read the postings in the engine's order, which they match to
  // the written lines; the marks above follow the posting objects.
  //
  // Before it, stock books a sale that takes a whole lot at the lot's units,
  // and lists the lots of a STRICT sale that takes them all in the order the
  // account took them; the engine keeps the written units and sorts by date
  // (w31-routine/333). A sale's entry ID hashes its units: a ledger that tracks no
  // source IDs keeps each entry's as the source details know it, so its
  // edit, delete and Entry Context still find the text.
  const seedsLotIds = !tracksSourceIds && bookedLots.units.size > 0;
  if (seedsLotIds) seedDirectiveSourceIds(directives);
  const rebookedLots = withStockBookedLots(bookedLots, files, entryPoint);
  const regroupedPostings = withStockPostingOrder(
    directives,
    files,
    entryPoint,
  );
  const stockPerUnit = captureStockPerUnitFigures(directives);
  const unbookedMarks = captureUnbookedDirectives(directives);
  const uncategorizedMarks = captureUncategorizedDirectives(directives);
  // A sale refused in one currency group, its other groups booked: its error
  // comes after the marks, as the transaction is booked (w31-routine/201).
  errors = [...errors, ...booked.refused];
  // Fava lists a `fiscal-year-end` it cannot read among the ledger's errors,
  // and a budget it cannot read; stock reads no custom value, and hosted said
  // nothing (w31-routine/326, w31-routine/449).
  const loadedSourceFiles = filesAsLoaded(engineFiles, entryPoint);
  errors = [
    ...errors,
    ...fiscalYearEndOptionErrors(directives, loadedSourceFiles, entryPoint),
    ...favaBudgetErrors(directives, loadedSourceFiles, entryPoint),
  ];
  // A failed balance's figure at stock's places, which its residual, hint,
  // `diff_amount` and `discrepancy` read (w31-routine/455). Last, once every
  // check above has matched the engine's words and booking has settled which
  // transactions stock counts. A balance checked before padding counts none.
  const uncountedPadding = new Set(
    unpadded === undefined ? [] : padding.paddingTransactions,
  );
  errors = withStockBalanceFigures(
    errors,
    directives,
    (transaction) => counted(transaction) && !uncountedPadding.has(transaction),
  );
  errors = withValidationErrorHints(errors, directives, files);

  const capturedSourceIds =
    tracksSourceIds || seedsLotIds
      ? captureDirectiveSourceIds(directives)
      : undefined;
  // Whenever anything was generated, padding included: a written `P`, `S` or
  // `R` transaction is told from a synthetic one by this mark, not its flag
  // (w21/745), so it has to survive the worker for every ledger.
  const generatedMarks = captureGeneratedDirectives(directives);
  const capturedGenerated =
    capturedSourceIds !== undefined || generatedMarks.includes(true)
      ? generatedMarks
      : undefined;
  const capturedLocations =
    capturedSourceIds !== undefined
      ? captureDirectiveSourceLocations(directives)
      : undefined;
  const serializedSourceDetails =
    options.includeSourceDetails === true && sourceDetails !== undefined
      ? Object.fromEntries(sourceDetails)
      : undefined;

  // Shallow-frozen: the snapshot is shared across requests via the cache, so
  // accidental top-level mutation must throw instead of corrupting neighbors.
  return Object.freeze({
    valid: !errors.some((error) => error.severity === "error"),
    options: ledgerOptions,
    errors: Object.freeze(errors) as BeancountError[],
    directives: Object.freeze(directives) as DirectiveJson[],
    directiveCount: directives.length,
    ...(capturedSourceIds !== undefined
      ? {
          sourceIds: Object.freeze(capturedSourceIds) as Array<string | null>,
        }
      : {}),
    ...(capturedGenerated !== undefined
      ? { generated: Object.freeze(capturedGenerated) as boolean[] }
      : {}),
    ...(unbookedMarks.includes(true)
      ? { unbooked: Object.freeze(unbookedMarks) as boolean[] }
      : {}),
    ...(uncategorizedMarks.includes(true)
      ? { uncategorized: Object.freeze(uncategorizedMarks) as boolean[] }
      : {}),
    ...(stockPerUnit.length > 0
      ? {
          stockPerUnit: Object.freeze(stockPerUnit) as StockPerUnitMark[],
        }
      : {}),
    ...(regroupedPostings ? { regroupedPostings: true as const } : {}),
    ...(rebookedLots ? { rebookedLots: true as const } : {}),
    ...(stockImplicitPrices ? { stockImplicitPrices: true as const } : {}),
    ...(unpushedMeta ? { unpushedMeta: true as const } : {}),
    ...(discovered.documents.length > 0
      ? { discoveredDocuments: true as const }
      : {}),
    ...(capturedLocations !== undefined
      ? {
          sourceLocations: Object.freeze(
            capturedLocations,
          ) as Array<DirectiveSourceLocation | null>,
        }
      : {}),
    ...(serializedSourceDetails !== undefined
      ? { sourceDetails: Object.freeze(serializedSourceDetails) }
      : {}),
  });
}

// NOTE: there is intentionally no `validateLedgerFiles(files, entryPoint)`
// convenience export. It parsed the RAW files — skipping the neutralize+strip
// sanitization pre-pass above — so it reported E8005 (fava plugins) and
// included-option artifacts for ledgers the report path calls valid. Derive
// validity from `parseLedgerFiles(...)` (`snapshot.valid` / `snapshot.errors`)
// instead; a deliberate RAW-WASM contrast check can use `withLedger` directly
// (see `scripts/verify-rustledger.ts`).

/**
 * Run a BQL query against a (multi-file) ledger and return the raw
 * {@link QueryResult} (columns + rows + query errors). This is the ONE BQL
 * entry point — every caller must go through it (not raw `withLedger` +
 * `ledger.query`) so the source is sanitized the same way the reports are:
 * included files' option/plugin directives are neutralized (entry-point-only
 * in beancount) and `fava.plugins.*` directives are stripped so the query
 * does not fail with `E8005`.
 *
 * For ledgers using a handled Fava plugin, the transformed directive stream is
 * materialized and reparsed before the query so BQL observes the same entries
 * as reports and journal views. `result.errors` carries syntax/execution
 * failures — callers decide how to surface them (the shell service maps
 * severity-`error` entries to `BadUserInputError`).
 */
export async function queryLedgerFilesResult(
  files: FileMap,
  entryPoint: string,
  query: string,
  options: QueryLedgerOptions = {},
): Promise<QueryResult> {
  assertIncludeDepth(files, entryPoint);
  if (process.env.JEST_WORKER_ID !== undefined) {
    return queryLedgerFilesResultInProcess(files, entryPoint, query, options);
  }
  return getRustledgerWorkerPool().query(files, entryPoint, query, options);
}

/**
 * The stream BQL reads for a parse, built once while the parse stays cached:
 * reading the source for quoted metadata and writing every entry out again
 * cost more than the query itself on a large ledger.
 */
const queryStreams = new WeakMap<LedgerSnapshot, MaterializedDirectiveStream>();
/** The same with every account opened as written, where the two differ. */
const accountStreams = new WeakMap<
  LedgerSnapshot,
  MaterializedDirectiveStream
>();

/**
 * Whether a pad wrote `transaction`: one the parse generated, with the
 * narration stock gives padding. A user's own `P` entry is booked like any
 * other, and a plugin's copy of one is generated too (w6/m14).
 */
const isPadding = (
  transaction: Extract<DirectiveJson, { type: "transaction" }>,
): boolean =>
  transaction.flag === "P" &&
  isGeneratedDirective(transaction) &&
  transaction.narration?.startsWith("(Padding inserted for Balance of ") ===
    true;

/**
 * The accounts whose padding adds a commodity they also hold at cost. Stock
 * pads after it books, so a sale at cost never meets the padding; the engine
 * books the copy with the padding in it, took such a sale for a reduction no
 * lot matched, and BQL lost the whole transaction (w6/m14). The copy opens
 * them `"NONE"`, but not for a query that lists the accounts table, and what
 * `PRINT FROM` prints is put back (`written-bookings.ts`).
 */
function accountsPaddedBesideLots(
  directives: readonly DirectiveJson[],
): ReadonlySet<string> {
  const padded = new Set<string>();
  const atCost = new Map<string, string>();
  const key = (account: string, currency: string) =>
    `${account}\u0000${currency}`;
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    for (const { account, units, cost } of directive.postings) {
      if (units === undefined) continue;
      if (cost != null) atCost.set(key(account, units.currency), account);
      else if (isPadding(directive)) padded.add(key(account, units.currency));
    }
  }
  return new Set(
    [...atCost].flatMap(([held, account]) => (padded.has(held) ? account : [])),
  );
}

function queryStreamOf(
  snapshot: LedgerSnapshot,
  files: FileMap,
  entryPoint: string,
  listsAccounts: boolean,
): MaterializedDirectiveStream {
  const streams = listsAccounts ? accountStreams : queryStreams;
  let stream = streams.get(snapshot);
  if (stream === undefined) {
    const matchesNoLot = accountsPaddedBesideLots(snapshot.directives);
    if (listsAccounts && matchesNoLot.size === 0) {
      return queryStreamOf(snapshot, files, entryPoint, false);
    }
    stream = materializeDirectiveStreamWithSourceMap(
      // What the snapshot leaves out of every balance stays out of BQL:
      // written out booked, a transaction refused for a cost currency stock
      // cannot tell read as clean again (w31-routine/198). Stock keeps a
      // transaction whose booking failed without its postings, so PRINT and
      // `#entries` see it, and drops one it cannot categorize (w6/m14).
      snapshot.directives.filter(
        (directive) =>
          !isUnbookedDirective(directive) ||
          (directive.type === "transaction" &&
            !isUncategorizedDirective(directive)),
      ),
      files[entryPoint],
      {
        // A pad beside its padding pads nothing more, so PRINT and `#entries`
        // list it as stock does. Raw mode pads nothing where the engine still
        // would, so there the line stays out (w21/656, w6/m14).
        omitPadDirectives: !opsSteps(files, entryPoint).pad,
        quotedMeta: quotedMetaInSource(files, entryPoint),
        headerOnly: isUnbookedDirective,
        ...(!listsAccounts && { matchesNoLot }),
      },
    );
    streams.set(snapshot, stream);
  }
  return stream;
}

/** Worker-local implementation; request-path callers use queryLedgerFilesResult. */
export async function queryLedgerFilesResultInProcess(
  source: FileMap,
  entryPoint: string,
  query: string,
  options: QueryLedgerOptions = {},
): Promise<QueryResult> {
  const files = filesAsStockLexes(source);
  const parseOptions: ParseLedgerOptions = {
    ...(options.repoPaths !== undefined && { repoPaths: options.repoPaths }),
    // The entries' own files and lines, for the copy's (w6/m14).
    ...(mayListEntryLocations(query) && { includeSourceDetails: true }),
  };
  let parsedSnapshot: Promise<LedgerSnapshot> | undefined;
  const snapshotOf = () =>
    (parsedSnapshot ??= parseLedgerFilesInProcess(
      files,
      entryPoint,
      parseOptions,
    ));
  // The engine's PRINT loses costs, prices and metadata: print the entries
  // stock keeps from the snapshot instead (w31-routine/322).
  if (isPlainPrint(query)) {
    const { directives } = await snapshotOf();
    return stockPrintResult(directives, files, entryPoint);
  }
  const { strippedFiles: scoped } = stripUnavailablePlugins(
    neutralizeIncludedOptionsAndPlugins(files, entryPoint),
    entryPoint,
  );
  const strippedFiles = runPluginBundlesAsMembers(
    stripFavaPlugins(scoped, entryPoint).strippedFiles,
    entryPoint,
  );
  const declared = collectLedgerPlugins(files[entryPoint]);
  const needsTsPluginStream = declared.some((name) =>
    HANDLED_PLUGIN_NAMES.has(name),
  );
  const needsMaterializedStream =
    needsTsPluginStream ||
    sourceHasTaggedDocument(files) ||
    sourcePushesTagsOverNotes(files) ||
    sourceHasPad(files) ||
    (WEIGHS_COST.test(query) &&
      sourceLeavesCostNumberOut(files) &&
      !readsLocation(query)) ||
    // The engine's `entry_meta` lets a push override the entry's key (w31-routine/028).
    sourceMayShadowPushedMeta(files) ||
    // The engine lists a day's entries from two files in load order, stock by
    // line: its rows and running balance (w31-routine/318), a day's last quote
    // (w31-routine/177), and the lots it books, which the snapshot books as stock does
    // (w31-routine/178).
    sourceListsADayOutOfOrder(files, entryPoint) ||
    // The snapshot reads every true `closing` marker and takes the key off
    // the posting, as check_closing does (w31-routine/191).
    marksClosingPostings(files, entryPoint) ||
    // And leaves out the closes close_tree drops (w31-routine/310), and closes with
    // its parent an account only a note or document names, as close_tree
    // does after auto_accounts (w31-routine/311).
    closeTreeDropsCloses(files, entryPoint) ||
    (closeTreeSeesAutoOpens(files, entryPoint) &&
      Object.values(files).some((source) => NAMED_BY_NOTE.test(source))) ||
    // `option "documents"` discovery reads `repoPaths`, which the engine
    // cannot see on its own (w31-routine/492).
    (options.repoPaths !== undefined &&
      options.repoPaths.length > 0 &&
      hasDocumentsOption(files[entryPoint]) &&
      (await snapshotOf()).discoveredDocuments === true) ||
    // The engine lists a transaction's postings as written, stock one
    // currency group at a time, as the snapshot now does (w31-routine/324). Last:
    // only a source that may hold one parses the snapshot to see.
    (sourceRegroupsPostings(files, entryPoint) &&
      (await snapshotOf()).regroupedPostings === true) ||
    // And a sale's lots at the units and in the order stock books them
    // (w31-routine/333), read the same way.
    (sourceMayRebookLots(files) &&
      (await snapshotOf()).rebookedLots === true) ||
    // And the prices stock's implicit_prices draws (w31-routine/365), in the order
    // stock lists a day's prices (w31-routine/368).
    ((sourceMayDrawOtherPrices(files, entryPoint) ||
      writesMismatchedPrice(files)) &&
      (await snapshotOf()).stockImplicitPrices === true) ||
    // And `meta()` on a note, event, price or other directive inside a
    // `pushmeta`, which stock gives none of it (w31-routine/370).
    (sourcePushesMeta(files) && (await snapshotOf()).unpushedMeta === true);
  const listsAccounts = readsAccountsTable(query);
  const streamOf = async () =>
    queryStreamOf(await snapshotOf(), files, entryPoint, listsAccounts);
  let materialized = needsMaterializedStream ? await streamOf() : undefined;
  let queryEntryPoint = needsMaterializedStream
    ? MATERIALIZED_ENTRY_POINT
    : entryPoint;
  // A transaction the engine could not book is not in the ledger Beancount
  // reads, so the query must not see it either (w21/678). Only a ledger that
  // has a booking error parses twice, and the first parse stays cached.
  const unbooked = await withoutUnbookedSource(
    materialized?.files ?? strippedFiles,
    queryEntryPoint,
    options.repoPaths,
  );
  let queryFiles = unbooked.files;
  // A later sale the engine booked against a refused transaction's lots, or
  // a cost in another currency than the account's lots: the snapshot books
  // it again, and BQL reads what it booked (w31-routine/200, w31-routine/202).
  if (materialized === undefined && unbooked.movesLots) {
    materialized = await streamOf();
    queryEntryPoint = MATERIALIZED_ENTRY_POINT;
    queryFiles = (
      await withoutUnbookedSource(
        materialized.files,
        queryEntryPoint,
        options.repoPaths,
      )
    ).files;
  }
  const answerOver = async (
    source: FileMap,
    sourceEntryPoint: string,
    stream: MaterializedDirectiveStream | undefined,
  ) => {
    // Stock values at the price directives, the engine at a newer trade too:
    // the quotes in force are written again on the trades' days (w6/m14). A
    // ledger read as written has them in its own live parse, which spares the
    // snapshot's.
    const prices =
      readsPrices(query) && sourceMayTrade(files)
        ? stream === undefined
          ? await liveTradedPrices(source, sourceEntryPoint, options.repoPaths)
          : tradedPricesOf(await snapshotOf(), ({ directives }) => directives)
        : undefined;
    // A table of the directives would list those lines: it reads the source as
    // written, and is refused below when a trade's price shows (w6/051).
    const listed = prices !== undefined && listsPrices(query);
    const priced = withLinesAppended(
      source,
      sourceEntryPoint,
      listed ? [] : (prices?.restated ?? []),
    );
    const answerTo = (text: string, over: FileMap = priced) =>
      answerQuery(
        files,
        entryPoint,
        text,
        over,
        sourceEntryPoint,
        stream,
        options.repoPaths,
      );
    const answer = await answerTo(query);
    if (answer === REFUSES_EVERY_QUERY || answer.columns.length === 0) {
      return answer;
    }
    if (listed) {
      if (prices.displaced.length === 0) return answer;
      const probed = withQuoteProbes(
        source,
        sourceEntryPoint,
        prices.displaced,
      );
      const traded = await answerTo(query, probed.traded);
      const quoted = await answerTo(query, probed.quoted);
      return traded === REFUSES_EVERY_QUERY || quoted === REFUSES_EVERY_QUERY
        ? answer
        : (tradedLookupError(traded, quoted) ?? answer);
    }
    const atLots = prices?.unquoted.size ? atLotsOf(query) : undefined;
    if (atLots === undefined) return answer;
    const lots = await answerTo(atLots);
    return lots === REFUSES_EVERY_QUERY
      ? answer
      : (unquotedValueError(query, lots, prices!.unquoted) ?? answer);
  };
  const answer = await answerOver(queryFiles, queryEntryPoint, materialized);
  if (answer !== REFUSES_EVERY_QUERY) return answer;
  // Since 0.25 the engine answers no query over a source it could not parse
  // in full or a transaction it could not book, where stock answers over the
  // entries it loaded (w6/m14): the snapshot holds those, written out.
  const stream = await streamOf();
  return answerOver(
    (
      await withoutUnbookedSource(
        stream.files,
        MATERIALIZED_ENTRY_POINT,
        options.repoPaths,
      )
    ).files,
    MATERIALIZED_ENTRY_POINT,
    stream,
  ) as Promise<QueryResult>;
}

/** A parse's traded prices, read once while the parse stays cached. */
const tradedPricesByParse = new WeakMap<object, TradedPrices>();

function tradedPricesOf<T extends object>(
  parse: T,
  directivesOf: (parse: T) => readonly DirectiveJson[],
): TradedPrices {
  let prices = tradedPricesByParse.get(parse);
  if (prices === undefined) {
    prices = tradedPrices(directivesOf(parse));
    tradedPricesByParse.set(parse, prices);
  }
  return prices;
}

/** The traded prices of `files`, read off the live ledger its queries share. */
async function liveTradedPrices(
  files: FileMap,
  entryPoint: string,
  repoPaths: readonly string[] | undefined,
): Promise<TradedPrices> {
  const key = buildSnapshotCacheKey({
    files,
    entryPoint,
    effectiveToday: localTodayStr(),
    repoPaths,
    applyTsPlugins: undefined,
    includeSourceDetails: undefined,
  });
  return queryLedgerCache.withLedger(
    key,
    async () => ledgerFromFiles(await loadRustledger(), files, entryPoint),
    (ledger) => tradedPricesOf(ledger, (live) => live.getDirectives()),
  );
}

/** What {@link answerQuery} gives for a ledger the engine answers no query over. */
const REFUSES_EVERY_QUERY = Symbol("refuses every query");

/**
 * Whether the engine refuses every query over `ledger`, as 0.25 does over a
 * source it could not parse in full or a transaction it could not book: a
 * query that reads no row gets no columns. Read once per parsed ledger, and
 * only for one with errors, as both of those leave: a valid ledger answers
 * without the extra query (w6/m14).
 */
const refusesEveryQuery = new WeakMap<Ledger, boolean>();

function refusesQueries(ledger: Ledger): boolean {
  let refuses = refusesEveryQuery.get(ledger);
  if (refuses === undefined) {
    refuses =
      !ledger.isValid() &&
      ledger.query("SELECT date LIMIT 0").columns.length === 0;
    refusesEveryQuery.set(ledger, refuses);
  }
  return refuses;
}

/**
 * `query` over `queryFiles`, the source {@link queryLedgerFilesResultInProcess}
 * settled on, `stream` the snapshot's when it is written out; or
 * {@link REFUSES_EVERY_QUERY} for a source the engine answers no query over,
 * which is not the snapshot's.
 */
async function answerQuery(
  files: FileMap,
  entryPoint: string,
  query: string,
  queryFiles: FileMap,
  queryEntryPoint: string,
  stream: MaterializedDirectiveStream | undefined,
  repoPaths: readonly string[] | undefined,
): Promise<QueryResult | typeof REFUSES_EVERY_QUERY> {
  // Reuse a LIVE parsed ledger across queries on the same content: a query
  // needs the WASM object (the snapshot cache can't serve it), and re-running
  // Ledger.fromFiles per query is an expensive synchronous parse. Request-path
  // callers execute this inside the bounded worker pool. Key on
  // the SANITIZED source (what is actually parsed) + the resolved day (WASM-
  // native plugins may read the clock — same rationale as the snapshot cache).
  const key = buildSnapshotCacheKey({
    files: queryFiles,
    entryPoint: queryEntryPoint,
    effectiveToday: localTodayStr(),
    repoPaths,
    applyTsPlugins: undefined,
    includeSourceDetails: undefined,
  });
  const mod = await loadRustledger();
  // QueryResult is plain JSON copied out of the WASM, so it stays valid after
  // the ledger is released/evicted.
  const answer = await queryLedgerCache.withLedger(
    key,
    async () => ledgerFromFiles(mod, queryFiles, queryEntryPoint),
    (ledger) => {
      if (stream === undefined && refusesQueries(ledger)) {
        return REFUSES_EVERY_QUERY;
      }
      if (stream !== undefined) {
        const parseErrors = ledger
          .getErrors()
          .filter((error) => error.phase === "parse")
          .map((error) => remapMaterializedError(error, stream.sourceByLine));
        // A renderer defect must never let BQL execute over a partially parsed
        // synthetic stream: return the parse diagnostics and no rows instead.
        if (parseErrors.length > 0) {
          return { columns: [], rows: [], errors: parseErrors };
        }
      }
      try {
        // An impossible date stops stock's parser before anything else does.
        const refused =
          dateLiteralError(query) ??
          parseDateLiteralError(query, localTodayStr()) ??
          integerOverflowError(query) ??
          ordinalRangeError(query) ??
          windowFromError(query) ??
          starAliasError(query) ??
          idColumnError(query) ??
          costColumnError(query) ??
          fromColumnError(query) ??
          compositeComparisonError(query) ??
          inventoryGroupByError(query) ??
          valueTargetError(query, () =>
            ledgerCommodities(ledger, files, entryPoint),
          ) ??
          joinstrArityError(query) ??
          functionGapError(query) ??
          splitcompIndexError(query) ??
          stringConcatError(query) ??
          mixedComparisonError(query);
        if (refused !== undefined) return refused;
        // The copy's `filename` and `lineno` are not the ledger's (w6/m14).
        if (stream !== undefined) {
          const located = materializedLocationError(query);
          if (located !== undefined) return located;
        }
        // After the guards, which read the user's spelling (w31-routine/209).
        const run = (text: string) =>
          queryAsStock(mod, ledger, text, queryFiles);
        const result = run(query);
        // Preserve engine diagnostics for invalid grouping keys before checking
        // whether a successful query would return arbitrary first-row values.
        if (result.errors.some((error) => error.severity === "error"))
          return result;
        const answered =
          groupByCoverageError(query) ??
          unresolvedNameError(query, result, run) ??
          // A convert() date the query path cannot read as stock's NULL
          // reads NULL on a row the answer converted (w31-routine/643).
          nullPriceDateError(query, run) ??
          result;
        return stream === undefined
          ? answered
          : withWrittenBookings(
              query,
              withoutMaterializedLocations(
                answered,
                MATERIALIZED_ENTRY_POINT,
                stream.sourceByLine,
              ),
              stream.writtenBookings,
            );
      } catch (error) {
        if (isUnsupportedIntegerResultError(error)) {
          return unsupportedIntegerResultQueryError(
            error instanceof Error ? error.message : undefined,
          );
        }
        throw error;
      }
    },
  );
  return answer;
}

/**
 * The rewrites of single arguments, the places of a `round()` of a decimal
 * (w31-routine/653) and of a product or remainder of a zero
 * (w31-routine/654), and the zero of a `sum()` of NULLs over the arguments
 * they build (w31-routine/652), which the retry as written keeps.
 */
function withStockArguments(query: string): string {
  return withStockNullSums(
    withStockZeroProducts(
      withStockRoundPlaces(
        withStockIntegerArguments(
          withStockSplitcomp(withStockGetpriceCase(query)),
        ),
      ),
    ),
  );
}

/**
 * `ledger.query(query)` with the statements, columns and functions the engine
 * reads differently read as stock reads them: `BALANCES … WHERE …`
 * (w31-routine/598), `GROUP BY` and `DISTINCT` keys
 * (w31-routine/235), `cost_label` (w31-routine/209), `parent()` and `leaf()` (w31-routine/210),
 * the zero `only()` reads (w31-routine/254), a short year in a one-argument
 * `parse_date()` (w31-routine/327), the `date_part` fields, `date_trunc` units and
 * `getitem(open_meta(account), key)` stock reads and the engine refuses
 * (w31-routine/328), a metadata value compared with a typed one, converted to
 * its type (w31-routine/372), the computed integer arguments of `substr()`,
 * `round()` and `root()` and a negative `root()` count (w31-routine/641),
 * a `getprice()` or `convert()` date that reads NULL (w31-routine/643), a
 * negative `splitcomp()` index and a `getprice()` currency in any case
 * (w6/050), a `sum()` of a group whose values are all NULL, which reads
 * its type's zero (w31-routine/652), a `SELECT DISTINCT` ordered by a key it
 * does not select (w6/055), the `n` places of a `round(x, n)` of a decimal
 * (w31-routine/653), the places of a product or remainder of a zero
 * (w31-routine/654), and a unary minus of NULL
 * (w31-routine/651): each text the engine refuses for a minus runs again
 * with each minus as `neg()`, and keeps the column names of the query as
 * written. Since 0.25 the engine
 * reads `accounts` on `#entries`,
 * `findfirst()`, `other_accounts`, `accounts` and the `has_account()` of
 * `#entries` and `#transactions` as stock does, and their rewrites are gone
 * (w6/m14).
 * If the rewritten query fails and `withStockOnly` changed it (`only()` of one
 * posting's amount, which `filter_currency()` refuses, or an
 * ungrouped `only()` over an empty explicit `FROM` table), the query retries
 * without `withStockOnly` first so every other stock rewrite, column-name
 * preservation and `finish()` stay active (w31-routine/507). If it still fails
 * (or `withStockOnly` made no change), the query runs again as written but for
 * `parse_date()`, the metadata conversions, the NULL price dates and the
 * arguments and sums `withStockArguments` reads, so the error reads the user's spelling, no year comes
 * out before 100, no metadata comparison reads unconverted, no NULL date reads
 * the latest price, no integer argument is refused, no sum of NULLs reads
 * NULL and no round() of a decimal or product of a zero reads fewer places than stock's. If it succeeds, it keeps the column names the engine gives
 * the query as written.
 * The engine names an unaliased column after its expression, and the user
 * wrote `parent(account)`. Those names come from the same query on an empty
 * ledger, which evaluates no row. Only a PIVOT BY takes columns from the
 * rows: the empty ledger names its key column, and the value columns keep
 * their names.
 */
function queryAsStock(
  mod: RustledgerModule,
  ledger: Ledger,
  query: string,
  files: FileMap,
): QueryResult {
  // Kept by the retry as written: `BALANCES … WHERE …` runs as its postings
  // `SELECT` so `WHERE` filters postings rather than the post-aggregation
  // subquery (w31-routine/598), the engine's own reading of a short year is a
  // wrong date, not the user's spelling (w31-routine/327), and a metadata value
  // compared unconverted reads no row (w31-routine/372), and a NULL
  // getprice() or convert() date is never the latest price (w31-routine/643).
  const base = withStockBalancesWhere(query);
  const dates = withStockParseDate(
    withStockMetaComparisons(withStockNullPriceDates(base)),
    localTodayStr(),
  );
  // Also kept by the retry: a call key read as the selected column of its
  // name sorts by the wrong value.
  const calls = withCallOrderKeys(dates.query);
  const groups = withStockGroupKeys(
    withStockOpenMeta(withStockDateFields(withAccountDates(calls.query))),
  );
  // `groups` drops any hidden sort-key columns it added for a rewritten
  // SELECT DISTINCT (w31-routine/497), and `calls` those of a grouped SELECT.
  const finish = (result: QueryResult) =>
    dates.finish(calls.finish(groups.finish(result)));
  // Last, so the integer arguments the other rewrites build are read too and
  // the `parent()` and `leaf()` calls a negative `root()` count or
  // `splitcomp()` index runs as stay the engine's own (w31-routine/641, w6/050).
  const singles = withStockArguments(
    withStockParentLeaf(
      withStockCostLabel(
        // After the GROUP BY keys: a SELECT DISTINCT they ran as a GROUP BY
        // already carries its stock ORDER BY keys as hidden columns
        // (w31-routine/497), while an explicit GROUP BY keeps its ORDER BY as
        // written (w31-routine/353).
        withStockOrderKeys(groups.query),
      ),
    ),
  );
  // Applied last so a `filter_currency()` / empty-table `convert()` refusal
  // retries `withoutOnly` without discarding the other stock rewrites
  // (w31-routine/507).
  const only = withStockOnly(singles);
  // A SELECT DISTINCT ordered by a key it does not select sorts its rows in a
  // subquery, which the rewrites above do not read (w6/055).
  const withoutOnly = withStockDistinctOrder(singles);
  const rewritten = withStockDistinctOrder(only);
  // No text reaches the engine whose `*` items stand for more columns than a
  // query can name (w31-routine/383), whose ORDER BY keys it would take seconds to
  // find, even when the stock ORDER BY keys grew it past the limit the
  // request thread checked (w31-routine/382), with a call whose string can pass what
  // a worker holds over this ledger's values (w31-routine/386), or whose work on each
  // row times the ledger's rows would hold the worker for seconds (w31-routine/384,
  // w31-routine/385).
  const tooWide = (text: string) =>
    selectColumnError(text) ??
    orderByLookupError(text) ??
    stringOutputError(text, () => valueWidthsIn(ledger, files)) ??
    rowWorkError(text, () => tableRowsIn(ledger));
  const hasError = (answer: QueryResult) =>
    answer.errors.some((error) => error.severity === "error");
  // The engine refuses a minus of NULL, which stock reads as NULL, so a text
  // it refuses for a minus runs again with each one as `neg()`, which reads
  // NULL as NULL; a text it answers keeps its minus (w31-routine/651). Also
  // gives the text that answered.
  const queryText = (text: string): [QueryResult, string] => {
    const result = ledger.query(text);
    if (!refusesNegation(result)) return [result, text];
    const negated = withStockNegation(text);
    if (negated === text) return [result, text];
    return [tooWide(negated) ?? ledger.query(negated), negated];
  };
  // The column names the engine gives the query as written.
  const named = (result: QueryResult) => {
    const { columns } = mod.query("", query) as QueryResult;
    if (columns.length > result.columns.length) return finish(result);
    return finish({
      ...result,
      columns: [...columns, ...result.columns.slice(columns.length)],
    });
  };
  const refused =
    tooWide(query) ?? (rewritten === query ? undefined : tooWide(rewritten));
  if (refused !== undefined) return refused;
  if (rewritten === query) {
    const [result, answered] = queryText(query);
    return answered === query || hasError(result)
      ? finish(result)
      : named(result);
  }
  // `ran` is the text handed the engine, `active` the one that answered.
  let ran = rewritten;
  let [result, active] = queryText(rewritten);
  if (hasError(result) && withoutOnly !== rewritten) {
    const withoutOnlyRefused =
      withoutOnly === query ? undefined : tooWide(withoutOnly);
    if (withoutOnlyRefused !== undefined) return withoutOnlyRefused;
    ran = withoutOnly;
    [result, active] = queryText(withoutOnly);
  }
  if (hasError(result)) {
    // The arguments stay read as stock reads them, so the error is never a
    // refusal of one stock answers (w31-routine/641), and no answer is another
    // component or a missing price (w6/050).
    const asWritten = withStockArguments(calls.query);
    const sorted = withStockDistinctOrder(asWritten);
    let answer =
      ran === sorted ? result : (tooWide(sorted) ?? queryText(sorted)[0]);
    if (sorted !== asWritten && hasError(answer)) {
      // Only for the error of the user's own text: its rows are the engine's
      // reading of the DISTINCT, not stock's (w6/055).
      const unsorted = tooWide(asWritten) ?? queryText(asWritten)[0];
      if (hasError(unsorted)) answer = unsorted;
    }
    const fallback = dates.finish(calls.finish(answer));
    // A syntax error inside the expanded SELECT (for example `BALANCES WHERE
    // year =` hitting the synthetic `GROUP BY account`) reports the user's own
    // `BALANCES` syntax error when the original query is also a syntax error
    // (w31-routine/598).
    if (
      base !== query &&
      fallback.errors.some(
        (error) =>
          error.severity === "error" && /^syntax error\b/i.test(error.message),
      )
    ) {
      const original = ledger.query(query);
      if (
        original.errors.some(
          (error) =>
            error.severity === "error" &&
            /^syntax error\b/i.test(error.message),
        )
      ) {
        return original;
      }
    }
    return fallback;
  }
  return active === query ? finish(result) : named(result);
}

/**
 * The rows of the ledger's largest table, as many as any SELECT reads: its
 * postings, or its entries where they are more. Read once for each parsed
 * ledger the query cache holds, and only for a query that does too much work
 * on each row to answer over any ledger (`row-work.ts`).
 */
const tableRowsByLedger = new WeakMap<Ledger, number>();

function tableRowsIn(ledger: Ledger): number {
  let rows = tableRowsByLedger.get(ledger);
  if (rows === undefined) {
    let postings = 0;
    for (const directive of ledger.getDirectives()) {
      if (directive.type === "transaction") {
        postings += directive.postings.length;
      }
    }
    rows = Math.max(postings, ledger.directiveCount());
    tableRowsByLedger.set(ledger, rows);
  }
  return rows;
}

/**
 * The longest values the ledger gives a string-building call
 * (`string-output.ts`). Read once for each parsed ledger the query cache
 * holds, and only for a query that calls `subst()`, `upper()`, `lower()` or
 * `joinstr()` within the limit with short values.
 */
const valueWidthsByLedger = new WeakMap<Ledger, ValueWidths>();

function valueWidthsIn(ledger: Ledger, files: FileMap): ValueWidths {
  let widths = valueWidthsByLedger.get(ledger);
  if (widths === undefined) {
    widths = ledgerValueWidths(ledger.getDirectives(), Object.keys(files));
    valueWidthsByLedger.set(ledger, widths);
  }
  return widths;
}

/**
 * `files` without the transactions that fail booking, or as given when none
 * does: the engine's own failures, and the AVERAGE sales (w31-routine/183) and the
 * costs of a currency it cannot tell (w31-routine/198) Beancount refuses while the
 * engine books them. A transaction whose sale fails in one currency group
 * loses that group's postings alone, as the snapshot books it (w31-routine/201), and
 * an elided leg beside a sale whose lot booking picks reads stock's number where the
 * engine fills another (w31-routine/234). The probe parse is the one the query
 * reuses when nothing else is dropped or written.
 * `movesLots` says whether a refused transaction the engine booked moved lots
 * that a later one books against (w31-routine/200): blanked out, the later one may
 * book another lot or fail; or whether the engine booked a cost in another
 * currency than the account's lots give it (w31-routine/202). Either way the snapshot
 * books it otherwise, and BQL reads what the snapshot booked.
 */
async function withoutUnbookedSource(
  files: FileMap,
  entryPoint: string,
  repoPaths: readonly string[] | undefined,
): Promise<{ files: FileMap; movesLots: boolean }> {
  const probe = await probeBookErrors(files, entryPoint, true, repoPaths);
  // Probed again without the failed groups, for what else fails.
  const grouped = probe.groups ?? files;
  const { bookErrors, movesLots } =
    probe.groups === undefined
      ? probe
      : await probeBookErrors(grouped, entryPoint, false, repoPaths);
  const source =
    (await probeBookedFills(grouped, entryPoint, repoPaths)) ?? grouped;
  if (bookErrors.length === 0) return { files: source, movesLots };
  return {
    files:
      withoutUnbookedTransactions(source, bookErrors, entryPoint, {
        keepEntries: true,
      }) ?? source,
    movesLots,
  };
}

/**
 * The `BOOK` errors of one cached parse of `files`, the engine's and the
 * ledger's refusals, and whether a refused transaction moved lots (see
 * {@link withoutUnbookedSource}). With `byGroup`, `groups` is instead the
 * source with each sale that fails in one currency group commented out, when
 * there is one (w31-routine/201).
 */
async function probeBookErrors(
  files: FileMap,
  entryPoint: string,
  byGroup: boolean,
  repoPaths: readonly string[] | undefined,
): Promise<{
  bookErrors: BeancountError[];
  movesLots: boolean;
  groups?: FileMap;
}> {
  const key = buildSnapshotCacheKey({
    files,
    entryPoint,
    effectiveToday: localTodayStr(),
    repoPaths,
    applyTsPlugins: undefined,
    includeSourceDetails: undefined,
  });
  return queryLedgerCache.withLedger(
    key,
    async () => ledgerFromFiles(await loadRustledger(), files, entryPoint),
    (ledger) => {
      const errors = ledger.getErrors();
      // Placed here, where the booked stream they came from is at hand: a
      // twin with the same date and narration is told apart by the postings
      // the engine left unbooked (w31-routine/315).
      let read: DirectiveJson[] | undefined;
      const stream = () => (read ??= ledger.getDirectives());
      const engine = locateBookErrors(
        errors.filter((error) => error.code === "BOOK"),
        files,
        entryPoint,
        { directives: stream },
      );
      // A transaction with a second auto posting, or a currency group with
      // two numbers left out, which the engine may book and a later sale take
      // its lots (w31-routine/216, w31-routine/217, w31-routine/220).
      const autos = mayLeaveGroupUnfilled(errors, files);
      const refuses = autos || mayRefuseBookedLots(files, entryPoint);
      const regroups = byGroup && mayFailOneGroup(errors, files, entryPoint);
      if (!refuses && !regroups)
        return { bookErrors: engine, movesLots: false };
      const directives = stream();
      const groups = regroups
        ? failedCurrencyGroups(directives, errors, files, entryPoint)
        : undefined;
      if (groups !== undefined) {
        return { bookErrors: [], movesLots: false, groups: groups.files };
      }
      if (!refuses) return { bookErrors: engine, movesLots: false };
      // The refusals read the accounts' lots in stock's order.
      const ordered = restoreEntrySortOrder(
        directives,
        files,
        entryPoint,
        readCrossFileSource,
      );
      const found = ledgerRefusals(ordered, errors, files, entryPoint);
      return {
        bookErrors: [...engine, ...found.errors],
        movesLots:
          ((autos || mayMoveRefusedLots(directives, files, entryPoint)) &&
            refusedLotsMove(
              ordered,
              errors,
              found.refused,
              files,
              entryPoint,
            )) ||
          // A cost the engine booked in another currency than the account's
          // lots give it: the snapshot books it in theirs (w31-routine/202).
          withHeldCostCurrencies({ directives, errors }, files, entryPoint) !==
            undefined ||
          // A posting stock books into a lot the engine booked as a new one
          // (w31-routine/203).
          withMatchedLotCosts({ directives, errors }, files, entryPoint) !==
            undefined,
      };
    },
  );
}

/** Each probed ledger's {@link probeBookedFills}, `null` for none. */
const bookedFillSources = new WeakMap<Ledger, FileMap | null>();

/**
 * `files` with stock's number written into each elided leg the engine fills
 * otherwise beside a sale whose lot booking picks, as the snapshot writes it
 * (w31-routine/234); `undefined` when it fills none otherwise. Only a source whose
 * text may hold one is booked to see, and that parse is the one the query
 * reuses when none is written.
 */
async function probeBookedFills(
  files: FileMap,
  entryPoint: string,
  repoPaths: readonly string[] | undefined,
): Promise<FileMap | undefined> {
  if (!mayFillBesideBookedCost(files, entryPoint)) return undefined;
  const key = buildSnapshotCacheKey({
    files,
    entryPoint,
    effectiveToday: localTodayStr(),
    repoPaths,
    applyTsPlugins: undefined,
    includeSourceDetails: undefined,
  });
  const filled = await queryLedgerCache.withLedger(
    key,
    async () => ledgerFromFiles(await loadRustledger(), files, entryPoint),
    (ledger) => {
      let found = bookedFillSources.get(ledger);
      if (found === undefined) {
        found =
          withStockBookedFills(
            readAsWritten(ledger.getDirectives()),
            ledger.getErrors(),
            files,
            entryPoint,
          ) ?? null;
        bookedFillSources.set(ledger, found);
      }
      return found;
    },
  );
  return filled ?? undefined;
}

/**
 * Every currency the loaded ledger names, plus its operating currencies
 * (w23-routine/184): the entry file's, which the engine read, and each included
 * file's, which it did not (w31-routine/184).
 */
function ledgerCommodities(
  ledger: {
    getDirectives(): unknown;
    getOptions(): { operating_currencies?: string[] };
  },
  files: FileMap,
  entryPoint: string,
): Set<string> {
  const known = collectLedgerCommodities(
    ledger.getDirectives() as DirectiveJson[],
  );
  for (const currency of aggregateOperatingCurrencies(
    ledger.getOptions().operating_currencies ?? [],
    files,
    entryPoint,
  )) {
    known.add(currency);
  }
  return known;
}

/**
 * Live-ledger cache for the BQL path. Each entry holds WASM linear memory
 * until eviction, so the capacity is deliberately small — queries cluster on
 * one ledger (a dashboard shell session, an AI request's 1-5 queries).
 */
const QUERY_LEDGER_CACHE_MAX_ENTRIES = 4;
const queryLedgerCache = new LedgerHandleCache<Ledger>(
  QUERY_LEDGER_CACHE_MAX_ENTRIES,
);

/** Test hook: evict + free all cached query ledgers. */
export function clearQueryLedgerCache(): void {
  queryLedgerCache.clear();
}

/**
 * {@link queryLedgerFilesResult} reshaped into row records (same sanitization).
 */
export async function queryLedgerFiles(
  files: FileMap,
  entryPoint: string,
  query: string,
  options: QueryLedgerOptions = {},
): Promise<QueryRecordsResult> {
  return queryResultToRecords(
    await queryLedgerFilesResult(files, entryPoint, query, options),
  );
}

/**
 * Counts by content, so the map one write projects is a hit when it comes back
 * as the next write's committed ledger, and a commit is counted once however
 * many writes and push checks ask. Values are numbers: a few hundred entries
 * cost nothing but their keys.
 */
const directiveCountCache = new CoalescingLruCache<number>(256);

/**
 * How many directives a ledger holds, following `include` from `entryPoint`.
 * The parse is CPU-proportional to the ledger's size, so request-path callers
 * use this and it runs in the worker pool, under its queue bound and timeout.
 * A failed count is not cached.
 */
export async function countLedgerDirectives(
  files: FileMap,
  entryPoint: string,
): Promise<number> {
  assertIncludeDepth(files, entryPoint);
  const key = buildSnapshotCacheKey({
    files,
    entryPoint,
    // WASM-native plugins may read the clock; same rationale as the snapshot cache.
    effectiveToday: localTodayStr(),
    repoPaths: undefined,
    applyTsPlugins: false,
  });
  return directiveCountCache.getOrLoad(key, () =>
    // Jest cannot bootstrap the worker entry; see parseLedgerFiles.
    process.env.JEST_WORKER_ID !== undefined
      ? countLedgerDirectivesInProcess(files, entryPoint)
      : getRustledgerWorkerPool().countDirectives(files, entryPoint),
  );
}

/** Worker-local implementation; request-path callers use countLedgerDirectives. */
export function countLedgerDirectivesInProcess(
  files: FileMap,
  entryPoint: string,
): Promise<number> {
  return withLedger(files, entryPoint, (ledger) => ledger.directiveCount());
}

/**
 * Count the top-level directives in a single beancount source string. Mirrors
 * the Python service's `directive_limit.py` free-tier pre-check (which used
 * `beancount.loader.load_string` purely for a count) — the rustledger
 * replacement for that one non-fava beancount usage.
 */
export function countDirectives(
  content: string,
  entryPoint = "main.beancount",
): Promise<number> {
  return countLedgerDirectivesInProcess({ [entryPoint]: content }, entryPoint);
}

/** Format a beancount source string with rustledger's canonical alignment. */
export async function formatSource(source: string): Promise<FormatResult> {
  const mod = await loadRustledger();
  return mod.format(source) as FormatResult;
}

/** The loaded `@rustledger/wasm` package version (e.g. `"0.24.0"`). */
export async function getRustledgerVersion(): Promise<string> {
  const mod = await loadRustledger();
  return mod.version();
}
