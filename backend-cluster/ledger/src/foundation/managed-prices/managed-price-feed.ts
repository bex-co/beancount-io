import { isIsoDate } from "@/foundation/rustledger/directive-filter";
import { withStockLines } from "@/foundation/rustledger/stock-lines";
import { parseManagedPriceUrl } from "./managed-price-policy";

/**
 * Fetch one managed price feed within hard bounds and accept only bodies that
 * are pure `price` directives with allowlisted metadata (ADR 015 sections 3
 * and 4). Nothing but prices can enter the engine through a URL: a single
 * transaction, `option`, `plugin`, or nested `include` rejects the whole body.
 */

export interface FetchManagedPriceFeedOptions {
  /** Last known ETag; sent as `If-None-Match` so an unchanged feed is a 304. */
  etag?: string | null;
  /**
   * `Cookie` header for a price route behind beancount.io's login gate,
   * already scoped to this URL by `managedPriceCookieFor`. Absent by default.
   */
  cookie?: string | null;
  timeoutMs: number;
  maxBodyBytes: number;
  fetchImpl?: typeof fetch;
}

type ManagedPriceFetchResult =
  | { kind: "not-modified" }
  | { kind: "fetched"; text: string; etag: string | null }
  /** The server answered, and its answer is that the URL names no pair. */
  | { kind: "no-such-pair"; message: string }
  | {
      kind: "failed";
      reason:
        "timeout" | "network" | "redirect" | "http" | "too-large" | "not-utf8";
      message: string;
    };

function failure(
  reason: Extract<ManagedPriceFetchResult, { kind: "failed" }>["reason"],
  message: string,
): ManagedPriceFetchResult {
  return { kind: "failed", reason, message };
}

const LIVE_PRICES_URL = "https://beancount.io/live-prices";
/** How the price server opens the 404 for a name it has no feed for. */
const UNKNOWN_NAME_RE = /^unknown price (?:pair|alias) "/u;
/** That answer is one line; a longer 404 body is some other page. */
const MAX_UNKNOWN_NAME_BYTES = 4 * 1024;
const MAX_SUGGESTED_PAIRS = 3;

/**
 * The feeds a 200 lists instead of prices, which is how the price server
 * answers a name that is one side of its pairs (`/prices/VTI`), or null for
 * any other body. Each is rebuilt from the alias the URL policy read, so
 * nothing else in the body can reach an error message.
 */
function listedPairUrls(text: string, url: string): string[] | null {
  const { origin } = new URL(url);
  const pairs: string[] = [];
  for (const line of text.split(/\r?\n/u)) {
    if (line === "") continue;
    const decision = parseManagedPriceUrl(line, [origin]);
    if (!decision.allowed) return null;
    pairs.push(decision.url);
  }
  return pairs.length === 0 ? null : pairs;
}

/** Why a name is refused, with the pairs the server listed for it. */
function noSuchPair(listed: readonly string[] = []): ManagedPriceFetchResult {
  // The server lists by name: `BTC-USD` is the fifteenth of BTC's pairs.
  const inUsd = (url: string) => url.endsWith("-USD");
  const named = [
    ...listed.filter(inUsd),
    ...listed.filter((url) => !inUsd(url)),
  ].slice(0, MAX_SUGGESTED_PAIRS);
  const suggested = [named.slice(0, -1).join(", "), named.at(-1)]
    .filter(Boolean)
    .join(" or ");
  return {
    kind: "no-such-pair",
    message:
      suggested === ""
        ? `no such price pair; choose one at ${LIVE_PRICES_URL}`
        : `no such price pair; did you mean ${suggested}? Choose one at ${LIVE_PRICES_URL}`,
  };
}

/** Read a body up to `maxBytes`; `null` when it would exceed the cap. */
async function readCapped(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Buffer | null> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

/**
 * GET a feed with a whole-exchange timeout, no redirects, and an incremental
 * byte cap. The request carries the URL, a static user agent, and nothing about
 * the ledger itself: no authorization header, and no cookie beyond the
 * caller's own credential relayed for beancount.io's login-gated price routes
 * (ADR 015 §3, amended by ADR 016 §7). Redirects are still refused, so that
 * cookie can never follow a hop to another host.
 *
 * A name with no feed is told from an outage only by the price server's own
 * words: any other 404 can be a route that is down.
 */
export async function fetchManagedPriceFeed(
  url: string,
  options: FetchManagedPriceFeedOptions,
): Promise<ManagedPriceFetchResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    accept: "text/plain",
    "user-agent": "beancount-ledger-v2 managed-prices",
  };
  if (options.etag) headers["if-none-match"] = options.etag;
  if (options.cookie) headers["cookie"] = options.cookie;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status === 304) return { kind: "not-modified" };
    if (response.status >= 300 && response.status < 400) {
      return failure(
        "redirect",
        `redirects are not followed (HTTP ${response.status})`,
      );
    }
    if (response.status === 404 && response.body) {
      const body = await readCapped(response.body, MAX_UNKNOWN_NAME_BYTES);
      if (body !== null && UNKNOWN_NAME_RE.test(body.toString("utf8"))) {
        return noSuchPair();
      }
    }
    if (response.status !== 200) {
      const retryAfter = response.headers.get("retry-after");
      return failure(
        "http",
        retryAfter
          ? `HTTP ${response.status} (retry after ${retryAfter})`
          : `HTTP ${response.status}`,
      );
    }
    if (!response.body) return failure("network", "empty response body");
    const bytes = await readCapped(response.body, options.maxBodyBytes);
    if (bytes === null) {
      return failure("too-large", `body exceeds ${options.maxBodyBytes} bytes`);
    }
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return failure("not-utf8", "body is not valid UTF-8");
    }
    const listed = listedPairUrls(text, url);
    if (listed !== null) return noSuchPair(listed);
    return { kind: "fetched", text, etag: response.headers.get("etag") };
  } catch (error) {
    const aborted =
      error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError");
    if (aborted) {
      return failure("timeout", `timed out after ${options.timeoutMs} ms`);
    }
    return failure(
      "network",
      error instanceof Error ? error.message : String(error),
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Metadata keys a managed feed may attach to a price (PRFAQ002 FAQ 12). */
const MANAGED_PRICE_METADATA_KEYS: ReadonlySet<string> = new Set([
  "price-source",
  "price-kind",
  "observed-at",
  "provisional",
]);

/** Header comments (`; key: value`) the validator records when present. */
const HEADER_KEYS = new Set([
  "alias",
  "commodity",
  "quote",
  "source",
  "revision",
]);

// Separators are spaces and tabs only, as Beancount's lexer accepts: `\s`
// would also admit NBSP and other Unicode whitespace, validating a body the
// CLI's Beancount cannot parse (w1/081). A metadata key carries its colon.
const BLANK_RE = /^[ \t]*$/u;
const COMMENT_RE = /^[ \t]*;/u;
const HEADER_RE = withStockLines(/^;\s*([a-z][a-z0-9_-]*)\s*:\s*(.+?)\s*$/u);
// A commodity ends in a letter or digit, as Beancount's lexer reads one:
// `BTC-` lexed as `BTC` and a minus sign, a negative price, and `BTC.` broke
// every load (w5/377). A trailing comment runs over U+2028 and U+2029, as
// Beancount's does (w31-routine/402).
const PRICE_RE = withStockLines(
  /^(\d{4}-\d{2}-\d{2})[ \t]+price[ \t]+([A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?)[ \t]+([0-9]+(?:\.[0-9]+)?)[ \t]+([A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?)[ \t]*(?:;.*)?$/u,
);
const FEED_COMMODITY_RE = /^[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?$/u;

/** Whether `text` is a commodity the feed grammar accepts. */
export const isFeedCommodity = (text: string): boolean =>
  FEED_COMMODITY_RE.test(text);
const METADATA_RE = withStockLines(
  /^[ \t]+([a-z][A-Za-z0-9_-]*):[ \t]*(.*?)[ \t]*$/u,
);
const METADATA_VALUE_RE =
  /^(?:"[^"\\]*"|TRUE|FALSE|\d{4}-\d{2}-\d{2}|-?[0-9]+(?:\.[0-9]+)?)$/u;
const MAX_COMMODITY_LENGTH = 24;
const MAX_NUMBER_LENGTH = 40;

interface ManagedPriceDirective {
  /** 1-based line of the `price` directive inside the feed text. */
  line: number;
  date: string;
  base: string;
  quote: string;
  observedAt: string | null;
}

export interface ManagedPriceFeedSummary {
  alias: string | null;
  commodity: string;
  quote: string;
  source: string | null;
  revision: string | null;
  /** The latest `observed-at` across every price, as the feed wrote it. */
  latestObservedAt: string | null;
  prices: ManagedPriceDirective[];
}

export type ManagedPriceValidation =
  | { ok: true; feed: ManagedPriceFeedSummary }
  | { ok: false; reason: string; line: number | null };

const unquote = (value: string): string =>
  value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;

/**
 * Validate a feed body against the price-only grammar. Every non-blank line
 * must be a comment, a `price` directive, or an indented allowlisted metadata
 * line attached to the preceding price. All directives must share one
 * commodity pair, which must agree with the header when the header names it.
 */
export function validateManagedPriceText(text: string): ManagedPriceValidation {
  const headers = new Map<string, string>();
  const prices: ManagedPriceDirective[] = [];
  let current: ManagedPriceDirective | null = null;
  // A carriage return alone ends no line for rustledger or Beancount: the
  // body validated here, then parsed as `unexpected input` with every price
  // after the CR gone (w5/844). Line feeds, with an optional CR, end lines.
  const bareCr = /\r(?!\n)/u.exec(text);
  if (bareCr) {
    return {
      ok: false,
      reason:
        "a carriage return without a line feed (lines must end in LF or CRLF)",
      line: text.slice(0, bareCr.index).split("\n").length,
    };
  }
  const lines = text.split(/\r?\n/u);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;
    // Beancount ends a directive at a blank line or a comment at column 0,
    // so metadata after one is an indented line under nothing: `unexpected
    // INDENT` (w5/629, the CLI's w5/478). An indented comment belongs to the
    // point above it.
    if (BLANK_RE.test(line)) {
      current = null;
      continue;
    }

    if (COMMENT_RE.test(line)) {
      if (line.startsWith(";")) {
        current = null;
      } else if (current === null) {
        return {
          ok: false,
          reason: "indented comment without a preceding price directive",
          line: lineNumber,
        };
      }
      const header = HEADER_RE.exec(line);
      if (header && HEADER_KEYS.has(header[1]) && !headers.has(header[1])) {
        headers.set(header[1], header[2]);
      }
      continue;
    }

    const price = PRICE_RE.exec(line);
    if (price) {
      const [, date, base, number, quote] = price;
      if (!isIsoDate(date)) {
        return { ok: false, reason: `invalid date ${date}`, line: lineNumber };
      }
      if (
        base.length > MAX_COMMODITY_LENGTH ||
        quote.length > MAX_COMMODITY_LENGTH
      ) {
        return {
          ok: false,
          reason: "commodity name too long",
          line: lineNumber,
        };
      }
      if (number.length > MAX_NUMBER_LENGTH || Number(number) <= 0) {
        return {
          ok: false,
          reason: `price must be a finite positive decimal (got ${number})`,
          line: lineNumber,
        };
      }
      if (base === quote) {
        return {
          ok: false,
          reason: `price quotes ${base} in itself`,
          line: lineNumber,
        };
      }
      current = { line: lineNumber, date, base, quote, observedAt: null };
      prices.push(current);
      continue;
    }

    const metadata = METADATA_RE.exec(line);
    if (metadata) {
      const [, key, value] = metadata;
      if (current === null) {
        return {
          ok: false,
          reason: "metadata without a preceding price directive",
          line: lineNumber,
        };
      }
      if (!MANAGED_PRICE_METADATA_KEYS.has(key)) {
        return {
          ok: false,
          reason: `metadata key ${key} is not allowed in a price feed`,
          line: lineNumber,
        };
      }
      if (!METADATA_VALUE_RE.test(value)) {
        return {
          ok: false,
          reason: `metadata value for ${key} is not a string, boolean, date, or number`,
          line: lineNumber,
        };
      }
      if (key === "observed-at") current.observedAt = unquote(value);
      continue;
    }

    return {
      ok: false,
      reason: "only price directives, their metadata, and comments are allowed",
      line: lineNumber,
    };
  }

  if (prices.length === 0) {
    return { ok: false, reason: "no price directives", line: null };
  }
  const { base, quote } = prices[0];
  const mixed = prices.find((p) => p.base !== base || p.quote !== quote);
  if (mixed) {
    return {
      ok: false,
      reason: `mixed commodity pairs (${base}/${quote} and ${mixed.base}/${mixed.quote})`,
      line: mixed.line,
    };
  }
  const headerCommodity = headers.get("commodity");
  if (headerCommodity !== undefined && headerCommodity !== base) {
    return {
      ok: false,
      reason: `header commodity ${headerCommodity} does not match price directives (${base})`,
      line: null,
    };
  }
  const headerQuote = headers.get("quote");
  if (headerQuote !== undefined && headerQuote !== quote) {
    return {
      ok: false,
      reason: `header quote ${headerQuote} does not match price directives (${quote})`,
      line: null,
    };
  }

  let latestObservedAt: string | null = null;
  let latestTime = -Infinity;
  for (const price of prices) {
    if (price.observedAt === null) continue;
    const time = Date.parse(price.observedAt);
    if (Number.isFinite(time) && time > latestTime) {
      latestTime = time;
      latestObservedAt = price.observedAt;
    }
  }

  return {
    ok: true,
    feed: {
      alias: headers.get("alias") ?? null,
      commodity: base,
      quote,
      source: headers.get("source") ?? null,
      revision: headers.get("revision") ?? null,
      latestObservedAt,
      prices,
    },
  };
}
