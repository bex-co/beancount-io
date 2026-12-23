import type { CacheStore } from "./cache-helper";

export interface MemoryStoreLimits {
  maxBytes: number;
  maxEntries: number;
}

interface Entry {
  value: unknown;
  bytes: number;
  expiry: NodeJS.Timeout;
}

/** Rough cost of an entry's own bookkeeping: map slot, record, and timer. */
const ENTRY_OVERHEAD_BYTES = 256;
/** Rough cost of an object or array, and of each slot in one. */
const CONTAINER_BYTES = 16;
const SLOT_BYTES = 8;

/**
 * An upper estimate of the heap a plain JSON-like value holds. Strings count
 * two bytes per UTF-16 unit, their worst case: V8 stores Latin-1 text in one.
 */
function estimateBytes(value: unknown): number {
  if (typeof value === "string") return value.length * 2;
  if (typeof value !== "object" || value === null) return SLOT_BYTES;
  let total = CONTAINER_BYTES;
  if (Array.isArray(value)) {
    for (const item of value) total += SLOT_BYTES + estimateBytes(item);
    return total;
  }
  for (const [key, item] of Object.entries(value)) {
    total += SLOT_BYTES + key.length * 2 + estimateBytes(item);
  }
  return total;
}

/**
 * An in-process cache store that never outgrows its limits: a write evicts the
 * least recently used entries until the new one fits, and a value larger than
 * the whole store is not kept. Each entry removes itself when its TTL elapses,
 * read again or not. Values are held by reference, so callers must not mutate
 * what they store or read.
 */
export class BoundedMemoryStore implements CacheStore {
  /** In least-to-most recently used order. */
  private readonly entries = new Map<string, Entry>();
  private totalBytes = 0;

  constructor(private readonly limits: MemoryStoreLimits) {}

  async get<T>(key: string): Promise<T | undefined> {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value as T;
  }

  async set(key: string, value: unknown, ttlMs: number): Promise<void> {
    this.remove(key);
    const bytes = ENTRY_OVERHEAD_BYTES + key.length * 2 + estimateBytes(value);
    if (bytes > this.limits.maxBytes) return;
    for (const oldest of this.entries.keys()) {
      const fits =
        this.totalBytes + bytes <= this.limits.maxBytes &&
        this.entries.size < this.limits.maxEntries;
      if (fits) break;
      this.remove(oldest);
    }
    const expiry = setTimeout(() => this.remove(key), ttlMs);
    // A pending expiry must not hold the process open at shutdown.
    expiry.unref();
    this.entries.set(key, { value, bytes, expiry });
    this.totalBytes += bytes;
  }

  async del(key: string): Promise<void> {
    this.remove(key);
  }

  private remove(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    clearTimeout(entry.expiry);
    this.entries.delete(key);
    this.totalBytes -= entry.bytes;
  }
}
