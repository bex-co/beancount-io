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
import { readsAccountsTable, withAccountDates } from "./account-dates";
import { withoutErrorsOnReopened } from "./active-accounts";
import {
  aggregateOperatingCurrencies,
  bookedMethod,
  entryPointOptionLines,
} from "./beancount-options";
import {
  discoverDocuments,
  hasDocumentsOption,
  mergeDiscoveredDocuments,
} from "./document-discovery";
import {
  isDocumentValidationError,
  reconcileDocumentErrors,
} from "./document-validation";
import {
  isBookingError,
  isPlacedIn,
  placeEntries,
  postsToPadded,
  unbookedEntries,
  type LineOrder,
} from "./entry-positions";
import { withErrorPlaces } from "./error-places";
import { favaBudgetErrors } from "./fava-budgets";
import { fiscalYearEndOptionErrors } from "./fava-options";
import { assertIncludeDepth } from "./include-depth";
import { directiveToText } from "./journal-serialize";
import { LedgerHandleCache } from "./ledger-handle-cache";
import {
  atItsLine,
  lineOrderFor,
  refusesLess,
  writtenByLine,
} from "./line-order-booking";
import { loadRustledger, type RustledgerModule } from "./loader";
import { queryResultToRecords, type QueryRecordsResult } from "./mappers";
import {
  materializedLocationError,
  withoutMaterializedLocations,
} from "./materialized-locations";
import { orderMetaAsWritten } from "./meta-order";
import { orderByLookupError } from "./order-by-lookups";
import { ordinalRangeError } from "./ordinal-range-guard";
import { withPluginDeclarationsCapped } from "./plugin-declarations";
import {
  applyPlugins,
  bookedPlaceOf,
  captureDirectiveSourceIds,
  captureDirectiveSourceLocations,
  captureGeneratedDirectives,
  captureUnbookedDirectives,
  collectLedgerPlugins,
  getDirectiveSourceLocation,
  HANDLED_PLUGIN_NAMES,
  inheritDirectiveSourceId,
  isDroppedDirective,
  isGeneratedDirective,
  isUnbookedDirective,
  localTodayStr,
  locateDirective,
  markBookedPlaces,
  markDroppedDirective,
  markGeneratedDirective,
  markUnbookedDirective,
  restoreDirectiveSourceIds,
  restoreDirectiveSourceLocations,
  restoreGeneratedDirectives,
  restoreUnbookedDirectives,
  seedDirectiveSourceIds,
  skippedPluginError,
  stockKeptEntries,
  type DirectiveSourceLocation,
} from "./plugins";
import { withCustomStringsRead } from "./custom-strings";
import { withGlobIncludesListed, withGlobIncludesRead } from "./glob-includes";
import { reportUrlIncludes } from "./url-include-errors";
import { scanDirectives } from "./plugins/collect-plugins";
import { rowWorkError } from "./row-work";
import { getRustledgerWorkerPool } from "./rustledger-worker-pool";
import {
  buildSnapshotCacheKey,
  CoalescingLruCache,
  MAX_SNAPSHOT_CACHE_WEIGHT,
  RequestSnapshotCache,
  snapshotWeight,
  snapshotWeightForMb,
} from "./snapshot-cache";
import {
  quotedMetaInSource,
  writtenMetaInSource,
  type QuotedMetaLookup,
} from "./source-meta-quoting";
import {
  buildSourceDetailsProbe,
  sourceDetailsFromProbe,
  type EntrySourceDetails,
} from "./source-slice";
import { selectColumnError } from "./star-columns";
import {
  refusedAccountOptions,
  withRefusedOptions,
} from "./stock-account-names";
import { isPrint } from "./stock-print";
import {
  ledgerValueWidths,
  stringOutputError,
  type ValueWidths,
} from "./string-output";
import {
  reportUndecodableSources,
  withoutUndecodableSources,
} from "./undecodable-sources";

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
  return failedQuery(
    causeMessage ??
      `Query result integer is outside the supported JavaScript safe-integer range (${minSafe} to ${maxSafe}); use a decimal literal (for example ${maxSafe}.0) to preserve exact digits.`,
  );
}

function failedQuery(
  message: string,
  phase: BeancountError["phase"] = "query",
  place?: DirectiveSourceLocation,
): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase,
        hint: null,
        file: place?.filename ?? null,
        line: place?.lineno ?? null,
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
   * Whether `option "documents"` discovery added any document from `repoPaths`;
   * present only when it did. BQL then reads the snapshot's stream
   * (w31-routine/492).
   */
  discoveredDocuments?: true;
  /** Complete source index, built only for callers that explicitly request it. */
  sourceDetails?: Record<string, EntrySourceDetails>;
}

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
 * The one way in: every read of a ledger loads the same files. Each task that
 * reads a ledger hands over its files with the `plugin` declarations past the
 * limits emptied (`withPluginDeclarationsCapped`), and what it derives from
 * them holds no more.
 */
function openLedger(
  mod: Awaited<ReturnType<typeof loadRustledger>>,
  files: FileMap,
  entryPoint: string,
): Ledger {
  return mod.Ledger.fromFiles(
    // The engine's `*` also crosses folders, so `2026/*.bean` would load the
    // files below 2026/ that neither Beancount nor this service lists.
    withGlobIncludesListed(withoutUndecodableSources(files), entryPoint),
    entryPoint,
  );
}

/**
 * Parse `files` (a `path -> contents` map, with `include` resolved from
 * `entryPoint`) into a stateful WASM {@link Ledger}, run `fn` against it, and
 * ALWAYS release the ledger's native memory afterward.
 *
 * `fn` must fully materialize whatever it needs (the WASM accessors return
 * plain JSON) — do not return the live `Ledger` or lazy references to it, since
 * it is freed as soon as `fn` returns.
 */
export async function withLedger<T>(
  files: FileMap,
  entryPoint: string,
  fn: (ledger: Ledger) => T,
): Promise<T> {
  const ledger = openLedger(await loadRustledger(), files, entryPoint);
  try {
    return fn(ledger);
  } finally {
    ledger.free();
  }
}

/** Materialize the plain snapshot out of a live WASM ledger. */
function snapshotOf(ledger: Ledger): ParsedLedgerSnapshot {
  const expandedPads = ledger.expandPads();
  return {
    valid: ledger.isValid(),
    errors: withoutErrorsOnReopened(
      ledger.getErrors(),
      expandedPads.directives,
    ),
    options: ledger.getOptions(),
    // The engine leaves the escapes in a custom entry's strings.
    directives: withCustomStringsRead(expandedPads.directives),
    directiveCount: ledger.directiveCount(),
    paddingTransactions: expandedPads.padding_transactions,
  };
}

/**
 * The ledger as the engine books it. Where that refuses a transaction on a
 * day two files trade its account, it is booked again with the transactions
 * of such days by line, as Beancount does, and that booking is read if it
 * refuses less.
 */
async function bookedLedger(files: FileMap, entryPoint: string) {
  const booked = (raw: ParsedLedgerSnapshot, order?: LineOrder) => {
    const placed = placeEntries(raw.directives, files, entryPoint, order);
    return {
      raw,
      placed,
      ...unbookedEntries(placed, raw.errors),
      order,
    };
  };
  const first = booked(await withLedger(files, entryPoint, snapshotOf));
  const order = lineOrderFor(first.placed, first.unbooked);
  if (order === undefined) return first;
  const written = writtenByLine(files, entryPoint, order);
  const raw = await withLedger(written.files, entryPoint, snapshotOf);
  // A string left open above it can hide what was moved.
  if (raw.directives.length < first.raw.directives.length) return first;
  const errors = raw.errors.map((error) => atItsLine(error, written.rows));
  const again = booked({ ...raw, errors }, order);
  return refusesLess(again.unbooked, first.unbooked) ? again : first;
}

/** The pad of an account on a date from one source, which its padding names. */
const paddingKey = (date: string, account: string, source: string) =>
  `${date}\0${account}\0${source}`;

/**
 * The directives with each padding transaction after the pad it came from,
 * where Beancount's pad step puts it; the engine lists them apart. Padding
 * takes its pad's source ID, so its Entry Context opens the pad.
 */
function mergePaddingTransactions(
  directives: readonly DirectiveJson[],
  paddingTransactions: readonly DirectiveJson[],
): DirectiveJson[] {
  if (paddingTransactions.length === 0) return [...directives];
  const pads = new Map<string, DirectiveJson>();
  for (const directive of directives) {
    if (directive.type !== "pad") continue;
    const { date, account, source_account: source } = directive;
    pads.set(paddingKey(date, account, source), directive);
  }
  const byPad = new Map<DirectiveJson, DirectiveJson[]>();
  const unmatched: DirectiveJson[] = [];
  for (const padding of paddingTransactions) {
    markGeneratedDirective(padding);
    if (padding.type !== "transaction") continue;
    const [to, from] = padding.postings;
    const pad = pads.get(
      paddingKey(padding.date, to?.account ?? "", from?.account ?? ""),
    );
    if (pad === undefined) {
      unmatched.push(padding);
      continue;
    }
    inheritDirectiveSourceId(pad, padding);
    byPad.set(pad, [...(byPad.get(pad) ?? []), padding]);
  }
  const merged = directives.flatMap((directive) => [
    directive,
    ...(byPad.get(directive) ?? []),
  ]);
  return unmatched.length === 0
    ? merged
    : [...merged, ...unmatched].sort((a, b) =>
        a.date === b.date ? 0 : a.date < b.date ? -1 : 1,
      );
}

const MATERIALIZED_ENTRY_POINT = "__plugin_transformed__.bean";

interface MaterializedDirectiveStream {
  files: FileMap;
  sourceByLine: ReadonlyMap<number, DirectiveSourceLocation>;
}

/** `directive` as a stream of booked entries writes it: {@link bookedMethod}. */
const asBooked = (directive: DirectiveJson): DirectiveJson =>
  directive.type === "open" && directive.booking
    ? { ...directive, booking: bookedMethod(directive.booking) }
    : directive;

/**
 * `directive` with no price below zero. The engine reports one and keeps it,
 * but answers no query over a source that states it; Beancount reports it and
 * reads the price without its sign.
 */
const withUnsignedPrices = (directive: DirectiveJson): DirectiveJson =>
  directive.type === "transaction" &&
  directive.postings.some(({ price }) => price?.number.startsWith("-"))
    ? {
        ...directive,
        postings: directive.postings.map((posting) =>
          posting.price
            ? {
                ...posting,
                price: {
                  ...posting.price,
                  number: posting.price.number.replace(/^-/u, ""),
                },
              }
            : posting,
        ),
      }
    : directive;

/**
 * `directives` for the engine to book again as it did: each day's transactions
 * in the order they were booked, where the reports list them by line, and a
 * sale from an `AVERAGE` account at `{}`. Its cost is the average at its place
 * (the one cost without a date), which another order changes and whose last
 * digits the engine does not read back. Where a plugin copied a trade the
 * averages are not the ones booked, so there the figures stay, and decide.
 */
function inBookedOrder(directives: readonly DirectiveJson[]): DirectiveJson[] {
  const keepsFigures = directives.some(
    (entry) => isGeneratedDirective(entry) && lotsOf(entry).length > 0,
  );
  const next = directives
    .filter((entry) => bookedPlaceOf(entry) !== undefined)
    .sort((a, b) =>
      a.date === b.date
        ? bookedPlaceOf(a)! - bookedPlaceOf(b)!
        : a.date < b.date
          ? -1
          : 1,
    )
    .values();
  return directives.map((directive) => {
    if (bookedPlaceOf(directive) === undefined) return directive;
    const entry = next.next().value!;
    if (keepsFigures || !lotsOf(entry).some(({ date }) => !date)) return entry;
    const sale = structuredClone(entry);
    for (const cost of lotsOf(sale)) {
      if (!cost.date) delete cost.number;
    }
    inheritDirectiveSourceId(entry, sale);
    return sale;
  });
}

/** The costs a transaction's postings name. */
const lotsOf = (entry: DirectiveJson) =>
  entry.type === "transaction"
    ? entry.postings.flatMap(({ cost }) => cost ?? [])
    : [];

function materializeDirectives(
  directives: readonly DirectiveJson[],
  entryPointSource: string | undefined,
  {
    quotedMeta,
    write = asBooked,
    totals,
  }: {
    quotedMeta?: QuotedMetaLookup;
    write?: (directive: DirectiveJson) => DirectiveJson;
    totals?: boolean;
  },
): MaterializedDirectiveStream {
  const segments: Array<{ text: string; source?: DirectiveSourceLocation }> = [
    ...entryPointOptionLines(entryPointSource).map((text) => ({ text })),
    ...directives.map((directive) => ({
      // The engine reads this text back: an empty payee stays `""`.
      text: directiveToText(write(directive), {
        keepEmptyPayee: true,
        totals,
        quotedInSource:
          quotedMeta &&
          ((key, value) => quotedMeta(directive.date, key, value)),
      }),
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

/**
 * The booked transactions of `directives` and all else, for the engine's
 * checks: each weighs what it weighed when it was booked.
 */
const bookedStream = (
  directives: readonly DirectiveJson[],
  entryPointSource: string | undefined,
) =>
  materializeDirectives(
    inBookedOrder(
      directives.filter((directive) => !isUnbookedDirective(directive)),
    ),
    entryPointSource,
    { totals: true },
  );

/**
 * The padding of a stream that is not the source's: a TS plugin changed it, or
 * the engine could not book a transaction of it. The engine sizes a pad with
 * such a transaction counted, which Beancount and every report leave out.
 */
async function expandTransformedPads(
  directives: DirectiveJson[],
  entryPointSource: string | undefined,
): Promise<DirectiveJson[]> {
  if (!directives.some(({ type }) => type === "pad")) return [];
  const materialized = bookedStream(directives, entryPointSource);
  return withLedger(
    materialized.files,
    MATERIALIZED_ENTRY_POINT,
    (ledger) => ledger.expandPads().padding_transactions,
  );
}

async function transformedValidationErrors(
  directives: DirectiveJson[],
  entryPointSource: string | undefined,
): Promise<BeancountError[] | null> {
  const materialized = bookedStream(directives, entryPointSource);
  const snapshot = await withLedger(
    materialized.files,
    MATERIALIZED_ENTRY_POINT,
    snapshotOf,
  );
  // A renderer defect, or an entry booked before and refused now, must not
  // replace trustworthy errors from the original parse with validation over a
  // partial synthetic stream.
  if (
    snapshot.errors.some(
      (error) => error.phase === "parse" || isBookingError(error),
    )
  ) {
    return null;
  }
  return snapshot.errors
    .filter(
      (error) =>
        error.phase === "validate" && !isDocumentValidationError(error),
    )
    .map((error) => remapMaterializedError(error, materialized.sourceByLine));
}

/**
 * Parse a (multi-file) ledger into a plain {@link LedgerSnapshot}.
 *
 * The `fava.plugins.*` plugins an entry point declares, which the WASM cannot
 * run, are reimplemented in the TS post-parse layer (`./plugins`): the returned
 * `directives` are already transformed, and an unsupported one is reported as
 * `TS_PLUGIN_SKIPPED`. Beancount's own plugins run in the engine.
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

/** Whether a directive, or metadata of it, names a document's file. */
const namesDocument = (directive: DirectiveJson): boolean =>
  directive.type === "document" ||
  [
    directive.meta,
    ...(directive.type === "transaction"
      ? directive.postings.map(({ meta }) => meta)
      : []),
  ].some(
    (meta) =>
      meta !== undefined &&
      Object.keys(meta).some((key) => key.startsWith("document")),
  );

/** The engine's report of a `fava.plugins.*` plugin, which runs here instead. */
const isFavaPluginError = (error: BeancountError): boolean =>
  error.code === "E8005" && error.message.includes('"fava.plugins.');

async function parseLedgerFilesUncached(
  given: FileMap,
  entryPoint: string,
  options: ParseLedgerOptions = {},
): Promise<LedgerSnapshot> {
  // The engine runs the declarations these files keep, and the Fava plugins
  // below the ones of their entry point.
  const { files, error: pluginLimitError } = withPluginDeclarationsCapped(
    given,
    entryPoint,
  );
  const favaPlugins =
    options.applyTsPlugins === false
      ? []
      : scanDirectives(files[entryPoint] ?? "").plugins.filter(({ name }) =>
          name.startsWith("fava.plugins."),
        );
  const hasHandledPlugin = favaPlugins.some(({ name }) =>
    HANDLED_PLUGIN_NAMES.has(name),
  );
  // Here, as the scan above is kept only until another file is scanned.
  const refusedOptions = refusedAccountOptions(
    files[entryPoint] ?? "",
    entryPoint,
  );
  const { raw, placed, unbooked, dropped, order } = await bookedLedger(
    files,
    entryPoint,
  );
  const ledgerOptions: LedgerOptions = {
    ...raw.options,
    operating_currencies: aggregateOperatingCurrencies(
      raw.options.operating_currencies ?? [],
      files,
      entryPoint,
    ),
  };
  // Only an average is of the entries before it.
  if (Object.values(files).some((source) => source.includes("AVERAGE"))) {
    markBookedPlaces(raw.directives);
  }
  unbooked.forEach(markUnbookedDirective);
  dropped.forEach(markDroppedDirective);
  // A document's path is relative to the file that names it.
  for (const directive of placed.directives) {
    const at = placed.positions.get(directive);
    if (at !== undefined && namesDocument(directive)) {
      locateDirective(directive, at.file, at.line);
    }
  }
  let { directives } = placed;
  // A handled plugin's stream is padded again below.
  let paddingTransactions =
    !hasHandledPlugin && postsToPadded(unbooked, directives)
      ? await expandTransformedPads(directives, files[entryPoint])
      : raw.paddingTransactions;
  orderMetaAsWritten(directives, files, entryPoint);

  // The engine has no filesystem, so the repository's file list stands in for
  // it: for the files of `option "documents"`, and for each document's own.
  const discovered = discoverDocuments(
    directives,
    files[entryPoint],
    entryPoint,
    options.repoPaths,
  );
  let errors = [
    ...reportUrlIncludes(
      withGlobIncludesRead(
        withRefusedOptions(raw.errors, refusedOptions),
        files,
      ),
      files,
    ).filter(
      (error) => options.applyTsPlugins === false || !isFavaPluginError(error),
    ),
    ...(pluginLimitError === undefined ? [] : [pluginLimitError]),
    ...discovered.errors,
  ];

  let sourceDetails: Map<string, EntrySourceDetails> | undefined;
  if (options.includeSourceDetails === true || hasHandledPlugin) {
    const probe = buildSourceDetailsProbe(
      files,
      files,
      undefined,
      options.includeSourceDetails === true,
    );
    // Booked as the entries are: an ID holds the lots a sale takes.
    const source = order
      ? writtenByLine(probe.files, entryPoint, order).files
      : probe.files;
    const probed = await withLedger(source, entryPoint, (ledger) =>
      withCustomStringsRead(ledger.getDirectives()),
    );
    // An ID numbers twins in the order it meets them: the stream's.
    sourceDetails = sourceDetailsFromProbe(
      placeEntries(probed, files, entryPoint, order).directives,
      probe,
    );
  }
  const tracksSourceIds =
    favaPlugins.length > 0 ||
    sourceDetails !== undefined ||
    paddingTransactions.length > 0;
  if (tracksSourceIds) seedDirectiveSourceIds(directives, sourceDetails);
  // After the source is indexed: a discovered document has no source of its
  // own, and an identical written one must keep its identity.
  directives = mergeDiscoveredDocuments(directives, discovered.documents);

  if (favaPlugins.length > 0) {
    const applied = applyPlugins(
      collectLedgerPlugins(files[entryPoint]),
      directives,
      ledgerOptions,
      {
        today: options.today ?? localTodayStr(),
        writtenMeta: writtenMetaInSource(files),
      },
    );
    directives = applied.directives;
    // Beancount books before its plugins and validates after them: the
    // transformed stream's results replace every one but those of booking, of
    // what is not booked, and the file-aware document checks.
    const revalidated = hasHandledPlugin
      ? await transformedValidationErrors(directives, files[entryPoint])
      : null;
    if (revalidated !== null) {
      const onUnbooked = isPlacedIn(unbooked, placed);
      errors = [
        ...errors.filter(
          (error) =>
            error.phase !== "validate" ||
            isDocumentValidationError(error) ||
            isBookingError(error) ||
            onUnbooked(error),
        ),
        ...revalidated,
      ];
    }
    errors = [
      ...errors,
      ...applied.errors,
      ...favaPlugins
        .filter(({ name }) => !HANDLED_PLUGIN_NAMES.has(name))
        .map(({ name, line }) => skippedPluginError(name, line, entryPoint)),
    ];
    if (hasHandledPlugin) {
      paddingTransactions = await expandTransformedPads(
        directives,
        files[entryPoint],
      );
    }
  }
  directives = mergePaddingTransactions(directives, paddingTransactions);
  errors = [
    ...reportUndecodableSources(
      withErrorPlaces(
        reconcileDocumentErrors(errors, options.repoPaths),
        files,
        entryPoint,
      ),
      files,
      entryPoint,
    ),
    // Fava lists these among the ledger's errors; the engine reads no custom.
    ...fiscalYearEndOptionErrors(directives, files, entryPoint),
    ...favaBudgetErrors(directives, files, entryPoint),
  ];

  const notBooked = captureUnbookedDirectives(directives);
  const generated = captureGeneratedDirectives(directives);
  const locations = captureDirectiveSourceLocations(directives);

  // Shallow-frozen: the snapshot is shared across requests via the cache, so
  // accidental top-level mutation must throw instead of corrupting neighbors.
  return Object.freeze({
    valid: !errors.some((error) => error.severity === "error"),
    options: ledgerOptions,
    errors: Object.freeze(errors) as BeancountError[],
    directives: Object.freeze(directives) as DirectiveJson[],
    directiveCount: directives.length,
    ...(tracksSourceIds
      ? {
          sourceIds: Object.freeze(
            captureDirectiveSourceIds(directives),
          ) as Array<string | null>,
        }
      : {}),
    ...(locations.some((location) => location !== null)
      ? {
          sourceLocations: Object.freeze(
            locations,
          ) as Array<DirectiveSourceLocation | null>,
        }
      : {}),
    ...(tracksSourceIds || generated.includes(true)
      ? { generated: Object.freeze(generated) as boolean[] }
      : {}),
    ...(notBooked.includes(true)
      ? { unbooked: Object.freeze(notBooked) as boolean[] }
      : {}),
    ...(discovered.documents.length > 0
      ? { discoveredDocuments: true as const }
      : {}),
    ...(options.includeSourceDetails === true && sourceDetails !== undefined
      ? { sourceDetails: Object.freeze(Object.fromEntries(sourceDetails)) }
      : {}),
  });
}

/**
 * Run a BQL query against a (multi-file) ledger and return the raw
 * {@link QueryResult} (columns + rows + query errors). Every caller must go
 * through here, not `withLedger` + `ledger.query`: a ledger whose stream the
 * service changes (a Fava plugin, discovered documents), or one the engine
 * refuses to query, is written out from its snapshot and queried there.
 *
 * `result.errors` carries syntax/execution failures — callers decide how to
 * surface them (the shell service maps severity-`error` entries to
 * `BadUserInputError`).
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

/** Whether the engine could not read a line, whose entry it then lacks. */
const isSyntaxError = (error: BeancountError): boolean =>
  error.code?.startsWith("P") === true;

/**
 * What BQL reads for a parse: its entries by line, as the reports list them,
 * or as they were booked; or, for `#accounts`, with each account opened as it
 * states and again under `NONE`: that table reads the first, booking the last.
 */
type QueryStream = "by line" | "as booked" | "accounts";

/** Those streams, each written once while the parse is cached. */
const queryStreams = new WeakMap<
  LedgerSnapshot,
  Map<QueryStream, MaterializedDirectiveStream>
>();

function queryStreamOf(
  snapshot: LedgerSnapshot,
  kind: QueryStream,
  files: FileMap,
  entryPoint: string,
): MaterializedDirectiveStream {
  const streams = queryStreams.get(snapshot) ?? new Map();
  queryStreams.set(snapshot, streams);
  const written = streams.get(kind);
  if (written !== undefined) return written;
  // The padding is written out, so a pad would pad again. A transaction
  // that is not booked is its header, as Beancount lists it.
  const entries = stockKeptEntries(
    snapshot.directives.filter(
      (directive) => directive.type !== "pad" && !isDroppedDirective(directive),
    ),
  );
  const stream = materializeDirectives(
    kind === "by line"
      ? entries
      : kind === "as booked"
        ? inBookedOrder(entries)
        : entries.flatMap<DirectiveJson>((entry) =>
            entry.type === "open"
              ? [entry, { ...entry, booking: "NONE" }]
              : [entry],
          ),
    files[entryPoint],
    {
      quotedMeta: quotedMetaInSource(files, entryPoint),
      write: (directive) =>
        withUnsignedPrices(
          kind === "accounts" ? directive : asBooked(directive),
        ),
    },
  );
  streams.set(kind, stream);
  return stream;
}

/** Worker-local implementation; request-path callers use queryLedgerFilesResult. */
export async function queryLedgerFilesResultInProcess(
  given: FileMap,
  entryPoint: string,
  query: string,
  options: QueryLedgerOptions = {},
): Promise<QueryResult> {
  const { repoPaths } = options;
  const { files } = withPluginDeclarationsCapped(given, entryPoint);
  let parsed: Promise<LedgerSnapshot> | undefined;
  const parse = (parseOptions: ParseLedgerOptions = {}) =>
    parseLedgerFilesInProcess(given, entryPoint, {
      ...parseOptions,
      ...(repoPaths !== undefined && { repoPaths }),
    });
  // From the files as given, so a parse request's snapshot answers it.
  const snapshot = () => (parsed ??= parse());
  const changesStream =
    collectLedgerPlugins(files[entryPoint]).some((name) =>
      HANDLED_PLUGIN_NAMES.has(name),
    ) ||
    (repoPaths !== undefined &&
      hasDocumentsOption(files[entryPoint]) &&
      (await snapshot()).discoveredDocuments === true);
  if (!changesStream) {
    const answer = await answerQuery(query, files, entryPoint);
    if (answer !== undefined) return answer;
  }
  const read = await snapshot();
  const answerFrom = async (entries: LedgerSnapshot) => {
    const answerOver = async (kind: QueryStream) => {
      const stream = queryStreamOf(entries, kind, files, entryPoint);
      return (await answerQuery(
        query,
        stream.files,
        MATERIALIZED_ENTRY_POINT,
        stream,
      ))!;
    };
    if (readsAccountsTable(query)) return answerOver("accounts");
    const byLine = await answerOver("by line");
    return byLine.errors.some(isRefusedStream)
      ? answerOver("as booked")
      : byLine;
  };
  let answer = await answerFrom(read);
  // Without a plugin, a parse places its entries only when it is asked to:
  // here for the error alone, on a ledger no query answers on.
  if (answer.errors.some((e) => isRefusedStream(e) && e.file === null)) {
    answer = await answerFrom(await parse({ includeSourceDetails: true }));
  }
  return isPrint(query) ? withStatedMethods(answer, read.directives) : answer;
}

/** The error of a stream the engine refuses every query over. */
const isRefusedStream = ({ phase }: BeancountError) => phase === "validate";

/**
 * That error, at the entry its `cause` is about. The engine's own is of the
 * copy, and without one the answer would read as an empty ledger.
 */
function refusedStream(
  cause: BeancountError | undefined,
  { sourceByLine }: MaterializedDirectiveStream,
): QueryResult {
  const place = sourceByLine.get(cause?.line ?? 0);
  const at = place ? ` at ${place.filename}:${place.lineno}` : "";
  return failedQuery(
    `BQL cannot read this ledger, so no query on it has an answer. It reads a copy of the booked entries, and that copy was refused${at}${cause ? `: ${cause.message}` : ""}. The journal and the reports do not read the copy and still answer.`,
    "validate",
    place,
  );
}

/** `result` of a `PRINT` with the booking method each account states. */
function withStatedMethods(
  result: QueryResult,
  directives: readonly DirectiveJson[],
): QueryResult {
  const stated = new Map<string, string | null | undefined>();
  for (const entry of directives) {
    if (entry.type !== "open") continue;
    stated.set(`${entry.date} open ${entry.account}`, entry.booking);
  }
  const rows = result.rows.map(([cell]) => [
    String(cell).replace(
      /^(\n*(\S+ open \S+)[^\n]*) "NONE"(?=\n|$)/u,
      (_line, text: string, open: string) =>
        `${text} "${stated.get(open) ?? "NONE"}"`,
    ),
  ]);
  return { ...result, rows };
}

/**
 * Whether the engine refuses every query over `ledger`, as it does over a
 * source it could not parse in full or a transaction it could not book, or
 * would count one the reports leave out (two blank amounts over two
 * currencies). Read once per parsed ledger, and only for one with errors.
 */
const refusesEveryQuery = new WeakMap<Ledger, boolean>();

function refusesQueries(ledger: Ledger): boolean {
  let refuses = refusesEveryQuery.get(ledger);
  if (refuses === undefined) {
    refuses =
      !ledger.isValid() &&
      (ledger.getErrors().some(isBookingError) ||
        ledger.query("SELECT date LIMIT 0").columns.length === 0);
    refusesEveryQuery.set(ledger, refuses);
  }
  return refuses;
}

/**
 * `query` over `files`; `stream` is given when they are a snapshot written
 * out. `undefined` for a ledger's own files the engine answers no query over.
 */
async function answerQuery(
  query: string,
  files: FileMap,
  entryPoint: string,
  stream?: MaterializedDirectiveStream,
): Promise<QueryResult | undefined> {
  // Reuse a LIVE parsed ledger across queries on the same content: a query
  // needs the WASM object (the snapshot cache can't serve it). Keyed on the
  // resolved day too, as WASM-native plugins may read the clock.
  const key = buildSnapshotCacheKey({
    files,
    entryPoint,
    effectiveToday: localTodayStr(),
    repoPaths: undefined,
    applyTsPlugins: undefined,
    includeSourceDetails: undefined,
  });
  const mod = await loadRustledger();
  // QueryResult is plain JSON copied out of the WASM, so it stays valid after
  // the ledger is released/evicted.
  return queryLedgerCache.withLedger(
    key,
    () => Promise.resolve(openLedger(mod, files, entryPoint)),
    (ledger) => {
      if (stream === undefined && refusesQueries(ledger)) return undefined;
      if (stream !== undefined) {
        // A renderer defect must never let BQL execute over a partial stream.
        const errors = ledger.getErrors();
        const unread = errors.find(
          // An option it refuses is a parse error too, but one entry reads past.
          (error) => error.phase === "parse" && isSyntaxError(error),
        );
        if (unread !== undefined || refusesQueries(ledger)) {
          return refusedStream(unread ?? errors.find(isBookingError), stream);
        }
        const located = materializedLocationError(query);
        if (located !== undefined) return located;
      }
      try {
        const result = runQuery(mod, ledger, query, files);
        return stream === undefined
          ? result
          : withoutMaterializedLocations(
              result,
              MATERIALIZED_ENTRY_POINT,
              stream.sourceByLine,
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
}

/**
 * `ledger.query(query)`, refused first where answering it could hold the
 * worker or its memory: more columns, ORDER BY lookups, string output or work
 * per row than a worker takes.
 *
 * The accounts table's `open` and `close` read as dates, which the API serves,
 * and keep the names the query gives them. The engine lists the ledger's own
 * errors beside an answer; the service reports those as validation, so only
 * the query's are kept.
 */
function runQuery(
  mod: RustledgerModule,
  ledger: Ledger,
  query: string,
  files: FileMap,
): QueryResult {
  const refused =
    // The engine panics on an ordinal out of range, and its instance with it.
    ordinalRangeError(query) ??
    selectColumnError(query) ??
    orderByLookupError(query) ??
    stringOutputError(query, () => valueWidthsIn(ledger, files)) ??
    rowWorkError(query, () => tableRowsIn(ledger));
  if (refused !== undefined) return refused;
  const text = readsAccountsTable(query) ? withAccountDates(query) : query;
  const result = ledger.query(text);
  const answered = result.columns.length > 0;
  const loadErrors = new Set(ledger.getErrors().map(({ message }) => message));
  return {
    columns:
      answered && text !== query
        ? (mod.query("", query) as QueryResult).columns
        : result.columns,
    rows: result.rows,
    errors: result.errors.filter(({ message }) => !loadErrors.has(message)),
  };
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
  return withLedger(
    withPluginDeclarationsCapped(files, entryPoint).files,
    entryPoint,
    (ledger) => ledger.directiveCount(),
  );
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
