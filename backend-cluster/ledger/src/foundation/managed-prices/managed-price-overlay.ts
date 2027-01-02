import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  extractIncludeDeclarations,
  isUrlIncludeTarget,
  resolveIncludeTarget,
} from "@/foundation/rustledger/file-map-loader";
import { isIsoDate } from "@/foundation/rustledger/directive-filter";
import { SKIPPED_LINE_OR_TOKEN_RE } from "@/foundation/rustledger/tag-lines";
import { withStrayQuotesMasked } from "@/foundation/rustledger/stray-quotes";
import { OperationNotAllowedError } from "@/shared/errors";
import { logger } from "@/shared/logger";
import { parseManagedPriceUrl } from "./managed-price-policy";
import {
  resolveManagedPriceFeeds,
  type ManagedPriceFeedDeps,
  type ResolvedManagedPriceFeed,
} from "./managed-price-cache";
import type { ManagedPriceFeedSummary } from "./managed-price-feed";
import { withStockLines } from "@/foundation/rustledger/stock-lines";
import { SOURCE_DATE, sourceDateOf } from "@/foundation/rustledger/source-date";

const log = logger.child({ module: "managed-prices" });

/**
 * Overlay validated managed price feeds onto a loaded file map as read-only
 * virtual files (ADR 015 sections 1, 6, 7, 8). Runs AFTER the SHA-keyed cache
 * returns the committed files, so prices never bake into that cache, and
 * before the engine sees the map, so the include resolves like any file.
 */

export type ManagedPriceFreshness = "recent" | "stale" | "unavailable";

interface ManagedPriceInclude {
  file: string;
  line: number;
  target: string;
}

/** Per-source status threaded to callers alongside the file map. */
export interface ManagedPriceSource {
  url: string;
  alias: string;
  includedFrom: ManagedPriceInclude[];
  commodity: string | null;
  quote: string | null;
  source: string | null;
  revision: string | null;
  etag: string | null;
  observedAt: string | null;
  /** Date of the feed's newest price; what `freshness` is judged by. */
  latestPriceDate: string | null;
  fetchedAt: string | null;
  nextRefreshAt: string | null;
  freshness: ManagedPriceFreshness;
  error: string | null;
  /** `error` is why this include can never load, not that its feed is down. */
  refused: boolean;
  /** Managed prices withheld because the ledger declares the same date/pair. */
  shadowedCount: number;
  /**
   * Dates of the managed prices the engine actually sees. A ledger-authored
   * price on one of these dates for this pair would have shadowed the managed
   * point, so `(date, commodity, quote)` over these dates identifies exactly
   * the directives that came from the feed.
   */
  effectiveDates: string[];
}

interface ManagedPriceOverlay {
  files: FileMap;
  managedPrices: ManagedPriceSource[];
  /** Every virtual key added to `files`, for read-only and counting guards. */
  managedPricePaths: string[];
}

export const MANAGED_PRICE_PLACEHOLDER =
  "; managed price feed already included from another file\n";
const SHADOWED_LINE = "; shadowed by a ledger-authored price for the same date";
// Ledger dates are read as stock's lexer reads them (`SOURCE_DATE`: mixed
// separators, unpadded or extra-digit parts, `02026-12-14`, w1/163 and
// w31-routine/644); feed dates are always ISO, so normalise first. No blank
// is needed between the date and `price`, or between `price` and the
// commodity (`2026-12-16price ITOT`, `priceITOT`), as stock's lexer and
// `DATED_HEADER_TOKEN` read the keyword.
// The amount is any number expression (`90000 * 1`, `(90000 + 0)`), so it
// runs up to the quote commodity rather than to the first space (w5/378).
// One blank opens it, not a run: the amount's class takes any blanks after
// it, so the scan reads a run of them once.
// A price may be indented: stock and the engine both keep it as a Price
// directive (with a syntax error beside it), so it still names the ledger's
// own price and shadows the feed. Only spaces and tabs indent — any other
// leading character fails the lexers, and the line is no price at all.
const LEDGER_COMMODITY = String.raw`[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?`;
const LEDGER_PRICE_RE = withStockLines(
  new RegExp(
    String.raw`^[ \t]*(${SOURCE_DATE})[ \t]*price[ \t]*(${LEDGER_COMMODITY})[ \t][-+*/(),.0-9 \t]+?(${LEDGER_COMMODITY})(?![A-Za-z0-9'._-])`,
    "gmu",
  ),
);
// What the engine reads as one token before a line could start
// (`SKIPPED_LINE_OR_TOKEN_RE`): a string, which may span lines, a comment,
// which may hold a `"`, and a line Beancount skips whole (an org heading `*`,
// a `#` line, …), which the parse turns into a comment for the engine too
// (w21/654, after w5/844). A price-shaped line inside a multi-line note is not
// a price (w5/378). The file is read with the strings stock reads: a stray
// quote opens none, and a string a tag line opens is blank (w31-routine/266, w31-routine/269).

const pairKey = (date: string, base: string, quote: string): string =>
  `${date}\0${base}\0${quote}`;

/**
 * Every `(date, base, quote)` the ledger's own files declare. Managed prices
 * on those keys, or on their reciprocals, are withheld so a customer's price
 * wins regardless of include order.
 */
export function collectLedgerPricePairs(
  files: FileMap,
  paths: readonly string[],
): Set<string> {
  const pairs = new Set<string>();
  for (const path of paths) {
    // Each string collapses to one character, newlines and all, so none of
    // its lines can be read as the start of a directive.
    // A leading byte-order mark would keep line 1 from starting with its date.
    const directives = withStrayQuotesMasked(files[path] ?? "")
      .replace(/^\uFEFF/u, "")
      .replace(SKIPPED_LINE_OR_TOKEN_RE, (token) =>
        token.startsWith('"') ? "x" : token,
      );
    for (const match of directives.matchAll(LEDGER_PRICE_RE)) {
      const [, written, base, quote] = match;
      const date = sourceDateOf(written)!;
      // An impossible date is a parse error for the engine too: nothing to shadow.
      if (isIsoDate(date)) pairs.add(pairKey(date, base, quote));
    }
  }
  return pairs;
}

/**
 * Replace shadowed managed price lines (and their metadata lines) with
 * comments. Line count is preserved so any diagnostic that names a line of
 * the virtual file still points at the right place in the feed revision.
 */
export function applyLedgerPricePrecedence(
  text: string,
  feed: ManagedPriceFeedSummary,
  ledgerPairs: ReadonlySet<string>,
): { text: string; shadowedCount: number; effectiveDates: string[] } {
  // Lines as the engine counts them: a bare CR ends none (w5/844), and the
  // validator refuses a body holding one.
  const lines = text.split(/\r?\n/u);
  const effectiveDates: string[] = [];
  let shadowedCount = 0;
  for (const price of feed.prices) {
    const shadowed =
      ledgerPairs.has(pairKey(price.date, price.base, price.quote)) ||
      ledgerPairs.has(pairKey(price.date, price.quote, price.base));
    if (!shadowed) {
      effectiveDates.push(price.date);
      continue;
    }
    shadowedCount += 1;
    lines[price.line - 1] = SHADOWED_LINE;
    // Every indented line below belongs to the point: its metadata and any
    // indented comment between them. Stopping at the comment left the
    // metadata after it indented under nothing, a parse error for the whole
    // feed (w5/632, as the CLI's w5/477). Blank lines are kept as they are.
    for (
      let next = price.line;
      next < lines.length &&
      (lines[next].trim() === "" || /^[ \t]/u.test(lines[next]));
      next += 1
    ) {
      if (lines[next].trim() !== "") lines[next] = `; ${lines[next].trim()}`;
    }
  }
  return {
    text: shadowedCount === 0 ? text : lines.join("\n"),
    shadowedCount,
    effectiveDates,
  };
}

/**
 * A predicate that recognizes the directives a managed feed contributed, for
 * reports that must count only the customer's own entries (ADR 015 section
 * 9), or null when no feed contributed anything. Exact because precedence
 * already removed every managed point that a ledger-authored price on the
 * same date and pair would collide with.
 */
export function managedPriceDirectiveMatcher(
  managedPrices: readonly ManagedPriceSource[],
): ((directive: DirectiveJson) => boolean) | null {
  const keys = new Set<string>();
  for (const source of managedPrices) {
    if (source.commodity === null || source.quote === null) continue;
    for (const date of source.effectiveDates) {
      keys.add(pairKey(date, source.commodity, source.quote));
    }
  }
  if (keys.size === 0) return null;
  return (directive) =>
    directive.type === "price" &&
    keys.has(
      pairKey(directive.date, directive.currency, directive.amount.currency),
    );
}

/**
 * Managed price feeds are virtual, read-only files (ADR 015 section 9). A
 * write that resolves to one must be refused before any commit: the path is
 * not a repository file, and writing it would create one named after a URL.
 */
export function assertNotManagedPricePath(
  path: string,
  managedPricePaths: readonly string[],
): void {
  if (!managedPricePaths.includes(path)) return;
  throw new OperationNotAllowedError(
    "edit managed price source",
    `${path} is a managed price feed resolved from a URL include and is read-only; ` +
      "declare a price directive in your own ledger file to override it",
  );
}

/**
 * The feed URL behind a virtual file key, or null for a repository file. Keys
 * are rebuilt from each include exactly as the overlay wrote them, so a
 * client never has to reverse-engineer the key's shape.
 */
export function managedPriceSourceFor(
  path: string,
  sources: readonly ManagedPriceSource[],
): string | null {
  for (const source of sources) {
    if (
      source.includedFrom.some(
        (include) =>
          resolveIncludeTarget(include.file, include.target) === path,
      )
    ) {
      return source.url;
    }
  }
  return null;
}

/**
 * Days a feed's newest price may age before the source is `stale` (ADR 015
 * section 8). One rule for every feed, so no asset class or trading calendar
 * is needed: a crypto feed has a price every day, and an equity or FX feed's
 * longest regular silence (Good Friday to Easter Monday, five days) plus its
 * next-morning publication still fits inside a week.
 */
const MANAGED_PRICE_STALE_DAYS = 7;
/**
 * Days ahead of the UTC date a newest price may be dated and still be
 * `recent`: a feed dated by a calendar east of UTC can put today's price a
 * day ahead, and a price further out would keep the source recent however
 * old its real prices are.
 */
const MANAGED_PRICE_FUTURE_DAYS = 1;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The newest price date in a validated feed (ISO dates sort as strings). */
function latestManagedPriceDate(
  prices: ReadonlyArray<{ date: string }>,
): string | null {
  let latest: string | null = null;
  for (const { date } of prices)
    if (latest === null || date > latest) latest = date;
  return latest;
}

/**
 * Freshness from the age in UTC days of the feed's newest price, recomputed
 * on every read (never stored). A missing or unreadable date, or one more
 * than a day ahead, is `stale`.
 */
export function managedPriceFreshness(
  latestPriceDate: string | null,
  now: number,
): Exclude<ManagedPriceFreshness, "unavailable"> {
  if (latestPriceDate === null || !isIsoDate(latestPriceDate)) return "stale";
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const ageDays = (today - Date.parse(`${latestPriceDate}T00:00:00Z`)) / DAY_MS;
  return ageDays >= -MANAGED_PRICE_FUTURE_DAYS &&
    ageDays <= MANAGED_PRICE_STALE_DAYS
    ? "recent"
    : "stale";
}

const iso = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();

interface PendingSource {
  url: string;
  alias: string;
  includes: ManagedPriceInclude[];
  /** Past the per-ledger limit: reported, never fetched. */
  overLimit: boolean;
}

/**
 * Group the reachable files' allowed URL includes by canonical feed URL.
 * Disallowed URLs are left for the engine to report (`reportUrlIncludes`
 * phrases them); URLs past the per-ledger limit are marked, so their error can
 * say so.
 */
function collectManagedIncludes(
  files: FileMap,
  reachable: readonly string[],
  origins: readonly string[],
  maxFeeds: number,
): PendingSource[] {
  const byUrl = new Map<string, PendingSource>();
  for (const file of reachable) {
    for (const { target, line } of extractIncludeDeclarations(
      files[file] ?? "",
    )) {
      if (!isUrlIncludeTarget(target)) continue;
      const decision = parseManagedPriceUrl(target, origins);
      if (!decision.allowed) continue;
      const include = { file, line, target };
      const existing = byUrl.get(decision.url);
      if (existing) {
        existing.includes.push(include);
      } else {
        byUrl.set(decision.url, {
          url: decision.url,
          alias: decision.alias,
          includes: [include],
          overLimit: byUrl.size >= maxFeeds,
        });
      }
    }
  }
  return [...byUrl.values()];
}

/**
 * Write one source's virtual files under the engine's own key for each
 * include (`https:/host/...`, verified live against `@rustledger/wasm`
 * 0.24.0 and the same key `url-include-errors.ts` matches): the first key
 * carries the feed text, later distinct keys a placeholder comment so the
 * same URL included from several directories never multiplies entries. A
 * committed file already sitting on a key is the customer's own and is never
 * overwritten. Returns the keys written.
 */
function writeVirtualFiles(
  target: FileMap,
  includes: readonly ManagedPriceInclude[],
  text: string,
): string[] {
  const paths: string[] = [];
  for (const include of includes) {
    const key = resolveIncludeTarget(include.file, include.target);
    if (paths.includes(key) || Object.hasOwn(target, key)) continue;
    target[key] = paths.length === 0 ? text : MANAGED_PRICE_PLACEHOLDER;
    paths.push(key);
  }
  return paths;
}

/**
 * Resolve every managed price include reachable from `entryPoint` (the
 * loader's `sourceFiles` closure) and return the file map with the virtual
 * files added, plus per-source status. The input map is never mutated. A
 * source with no validated revision adds no file, so the engine reports the
 * include missing and `reportUrlIncludes` names it as unavailable.
 */
export async function overlayManagedPrices(
  files: FileMap,
  sourceFiles: readonly string[],
  deps: ManagedPriceFeedDeps,
  options: { refresh?: boolean } = {},
): Promise<ManagedPriceOverlay> {
  const sources = collectManagedIncludes(
    files,
    sourceFiles,
    deps.config.origins,
    deps.config.maxFeedsPerLedger,
  );
  if (sources.length === 0) {
    return { files, managedPrices: [], managedPricePaths: [] };
  }

  const now = deps.now ?? Date.now;
  const { maxFeedsPerLedger } = deps.config;
  const overLimit = sources.slice(maxFeedsPerLedger);
  if (overLimit.length > 0) {
    log.debug("managed price source limit reached", {
      sources: sources.length,
      maxFeedsPerLedger,
    });
  }
  const resolved: ResolvedManagedPriceFeed[] = [
    ...(await resolveManagedPriceFeeds(
      sources.slice(0, maxFeedsPerLedger),
      deps,
      options,
    )),
    ...overLimit.map(() => ({
      blob: null,
      head: {
        revision: null,
        checkedAt: 0,
        nextRefreshAt: 0,
        lastError: `not loaded: a ledger can include at most ${maxFeedsPerLedger} managed price sources, and this one is past the limit`,
      },
    })),
  ];
  const ledgerPairs = resolved.some((feed) => feed.blob !== null)
    ? collectLedgerPricePairs(files, sourceFiles)
    : new Set<string>();

  const overlaid: FileMap = { ...files };
  const managedPricePaths: string[] = [];
  const managedPrices = sources.map((source, index): ManagedPriceSource => {
    const { blob, head } = resolved[index];
    const latestPriceDate = blob
      ? latestManagedPriceDate(blob.feed.prices)
      : null;
    const effective = blob
      ? applyLedgerPricePrecedence(blob.text, blob.feed, ledgerPairs)
      : null;
    if (effective) {
      managedPricePaths.push(
        ...writeVirtualFiles(overlaid, source.includes, effective.text),
      );
    }
    return {
      url: source.url,
      alias: source.alias,
      includedFrom: source.includes,
      commodity: blob?.feed.commodity ?? null,
      quote: blob?.feed.quote ?? null,
      source: blob?.feed.source ?? null,
      revision: blob?.revision ?? null,
      etag: blob?.etag ?? null,
      observedAt: blob?.feed.latestObservedAt ?? null,
      latestPriceDate,
      fetchedAt: iso(blob?.fetchedAt ?? null),
      nextRefreshAt: iso(head.nextRefreshAt || null),
      freshness: blob
        ? managedPriceFreshness(latestPriceDate, now())
        : "unavailable",
      error: head.lastError,
      refused: source.overLimit || head.noSuchPair === true,
      shadowedCount: effective?.shadowedCount ?? 0,
      effectiveDates: effective?.effectiveDates ?? [],
    };
  });

  return { files: overlaid, managedPrices, managedPricePaths };
}
