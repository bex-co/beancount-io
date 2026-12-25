import { createHash } from "crypto";
import type { FileMap } from "@rustledger/wasm";
import { isAnonymousRequest } from "@/shared/async-context";
import type { LedgerSnapshot } from "./engine";

/**
 * In-process async LRU with in-flight coalescing.
 *
 * Purpose-built for the parsed-ledger snapshot cache: `Ledger.fromFiles` is a
 * SYNCHRONOUS WASM parse on the Node main thread (~100ms+ for a 1 MB ledger),
 * and a single dashboard screen fans out to many resolvers that each re-parse
 * the same commit. Coalescing collapses concurrent same-key loads into one
 * parse; the LRU serves the settled value to later requests.
 *
 * Semantics:
 * - `getOrLoad` returns the cached value, joins an in-flight load, or runs
 *   `loader` — exactly one loader runs per key at a time.
 * - Rejections are NEVER cached: a failed load is dropped and the next call
 *   retries. (The rejection still propagates to every joined caller.)
 * - Eviction is least-recently-USED (a cache hit refreshes recency), bounded
 *   by `maxEntries` values and, when `weight` is given, by their total weight.
 * - A value heavier than the whole total is served but not kept, and evicts
 *   nothing. Concurrent callers still share its one load.
 * - Eviction only drops the cache's reference: a caller holding an evicted
 *   value keeps using it.
 */
export class CoalescingLruCache<V> {
  /** Insertion-ordered; oldest entry is the first key. */
  private readonly entries = new Map<string, V>();
  private readonly inflight = new Map<string, Promise<V>>();
  private readonly weights = new Map<string, number>();
  private totalWeight = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly weight?: { max: number; of: (value: V) => number },
  ) {
    if (maxEntries < 1) {
      throw new Error(`maxEntries must be >= 1 (got ${maxEntries})`);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  async getOrLoad(key: string, loader: () => Promise<V>): Promise<V> {
    if (this.entries.has(key)) {
      const hit = this.entries.get(key) as V;
      // Re-insert to refresh recency (Map preserves insertion order).
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit;
    }

    const pending = this.inflight.get(key);
    if (pending) {
      return pending;
    }

    const load = loader().then((value) => {
      this.keep(key, value);
      return value;
    });
    this.inflight.set(key, load);
    // Settle-time cleanup on BOTH paths; the two-arg then never leaves an
    // unhandled rejection behind (callers get theirs from `load` itself).
    const cleanup = () => {
      this.inflight.delete(key);
    };
    load.then(cleanup, cleanup);
    return load;
  }

  clear(): void {
    this.entries.clear();
    this.inflight.clear();
    this.weights.clear();
    this.totalWeight = 0;
  }

  private keep(key: string, value: V): void {
    const weight = this.weight?.of(value) ?? 0;
    const maxWeight = this.weight?.max ?? 0;
    if (weight > maxWeight) return;
    // A load that a `clear` overtook can settle after its key was loaded again.
    this.drop(key);
    this.entries.set(key, value);
    this.weights.set(key, weight);
    this.totalWeight += weight;
    while (
      this.entries.size > this.maxEntries ||
      this.totalWeight > maxWeight
    ) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.drop(oldest);
    }
  }

  private drop(key: string): void {
    this.entries.delete(key);
    this.totalWeight -= this.weights.get(key) ?? 0;
    this.weights.delete(key);
  }
}

/**
 * The most a snapshot cache holds, in {@link snapshotWeight} units. A unit is
 * 210 to 390 bytes of heap on the ledgers measured (Node 22), so a full cache
 * is 200 to 370 MB. That is some 330,000 two-posting transactions: one ledger
 * of nearly the loader's maximum size, or many ordinary ones.
 */
export const MAX_SNAPSHOT_CACHE_WEIGHT = 1_000_000;

/** The weight that takes at most `mb` of heap, at the 390 bytes above. */
export function snapshotWeightForMb(mb: number): number {
  return Math.floor((mb * 2 ** 20) / 390);
}

/**
 * How much heap a snapshot holds, from counts it already has: one unit for
 * each directive, posting and error, one more for a directive's source
 * details, and one for every 256 characters of payee and narration, which each
 * generated copy repeats.
 */
export function snapshotWeight(
  snapshot: Pick<
    LedgerSnapshot,
    "directives" | "errors" | "directiveCount" | "sourceDetails"
  >,
): number {
  let units = snapshot.directiveCount + snapshot.errors.length;
  if (snapshot.sourceDetails !== undefined) units += snapshot.directiveCount;
  let characters = 0;
  for (const directive of snapshot.directives) {
    if (directive.type !== "transaction") continue;
    units += directive.postings.length;
    characters +=
      (directive.payee?.length ?? 0) + (directive.narration?.length ?? 0);
  }
  return units + Math.ceil(characters / 256);
}

/** Most ledgers each side of a {@link RequestSnapshotCache} keeps. */
const REQUEST_SNAPSHOT_MAX_ENTRIES = 256;

/**
 * The API thread's snapshots, in two parts of one weight budget: a quarter for
 * anonymous readers, the rest for signed-in ones, so a crawl of the public
 * ledgers never evicts what a signed-in reader comes back to. A ledger both
 * kinds read is parsed and kept once for each.
 */
export class RequestSnapshotCache<V> {
  private readonly signedIn: CoalescingLruCache<V>;
  private readonly anonymous: CoalescingLruCache<V>;

  constructor(weight: { max: number; of: (value: V) => number }) {
    const part = (share: number) =>
      new CoalescingLruCache<V>(REQUEST_SNAPSHOT_MAX_ENTRIES, {
        max: weight.max * share,
        of: weight.of,
      });
    this.signedIn = part(0.75);
    this.anonymous = part(0.25);
  }

  getOrLoad(key: string, loader: () => Promise<V>): Promise<V> {
    const own = isAnonymousRequest() ? this.anonymous : this.signedIn;
    return own.getOrLoad(key, loader);
  }

  clear(): void {
    this.signedIn.clear();
    this.anonymous.clear();
  }
}

/**
 * Content-addressed cache key for a parsed-ledger snapshot. Covers EVERY input
 * that can change `parseLedgerFiles` output:
 *
 * - the full file map (paths + contents, order-independent),
 * - the entry point,
 * - the effective "today" (TS plugins like amortize_over drop future-dated
 *   copies, and WASM-native plugins may read the clock — keying on the
 *   resolved day makes midnight rollover a cache miss, never a stale hit),
 * - the repo blob inventory (document-existence reconciliation), with
 *   `undefined` distinguished from `[]`,
 * - the applyTsPlugins switch.
 *
 * Hashing is sha256 over byte-length-prefixed fields — ~1ms/MB, noise next to
 * the parse it saves. Length prefixes are required because ledger source may
 * contain NUL; a delimiter alone lets one file's content impersonate multiple
 * `(path, content)` fields and collide across tenants.
 */
export function buildSnapshotCacheKey(params: {
  files: FileMap;
  entryPoint: string;
  effectiveToday: string;
  repoPaths: readonly string[] | undefined;
  applyTsPlugins: boolean | undefined;
  includeSourceDetails?: boolean;
}): string {
  const {
    files,
    entryPoint,
    effectiveToday,
    repoPaths,
    applyTsPlugins,
    includeSourceDetails,
  } = params;
  const hash = createHash("sha256");
  const field = (value: string) => {
    hash.update(String(Buffer.byteLength(value, "utf8")));
    hash.update(":");
    hash.update(value);
  };

  field(entryPoint);
  field(effectiveToday);
  field(applyTsPlugins === false ? "raw" : "auto");
  field(includeSourceDetails === true ? "source-details" : "no-source-details");
  field(repoPaths ? "paths" : "no-paths");
  for (const path of [...(repoPaths ?? [])].sort()) {
    field(path);
  }
  field("::files::");
  for (const path of Object.keys(files).sort()) {
    field(path);
    field(files[path]);
  }
  return hash.digest("hex");
}
