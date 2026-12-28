import { getRedisClient } from "./redis-utils";
import { logger } from "@/shared/logger";

const counterLogger = logger.child({ module: "redis-counter" });

/**
 * Atomic counters over a time window, for anything that has to agree across
 * instances: rate limits (a fixed window), and the git proxies' daily push
 * budget (a rolling one).
 *
 * The cache helper cannot do this job: counting through get-then-set is a
 * read-modify-write, and two instances doing it concurrently both read the same
 * number and both write it back plus one. A budget that undercounts under load
 * is a budget that fails exactly when it is needed. `INCR` is atomic in Redis,
 * so the count is correct however many processes are asking.
 */
export interface CounterResult {
  /** The count after this increment. */
  readonly count: number;
  /** Milliseconds until the window resets. */
  readonly resetInMs: number;
}

/**
 * Add `by` (one, unless a request stands for several units) to `key` within a
 * fixed window, returning the new count.
 *
 * The expiry is set when the counter is created or lacks an expiry, so a
 * steady stream of requests cannot keep pushing the window out and turn a
 * per-minute budget into a permanent one.
 *
 * Returns `undefined` when Redis is unreachable. Ordinary request throttles
 * may fail open on that; security-sensitive callers such as OTP verification
 * can explicitly fail closed instead.
 */
export async function incrementInWindow(
  key: string,
  windowMs: number,
  by = 1,
): Promise<CounterResult | undefined> {
  if (!Number.isSafeInteger(windowMs) || windowMs <= 0) return undefined;
  if (!Number.isSafeInteger(by) || by <= 0) return undefined;
  const result = await evaluate(
    `
      local count = redis.call('INCRBY', KEYS[1], ARGV[2])
      local ttl = redis.call('PTTL', KEYS[1])
      if ttl < 0 then
        redis.call('PEXPIRE', KEYS[1], ARGV[1])
        ttl = tonumber(ARGV[1])
      end
      return { count, ttl }
      `,
    [key],
    [String(windowMs), String(by)],
  );
  return result && { count: Number(result[0]), resetInMs: Number(result[1]) };
}

/** A rolling window's total after one addition. */
export interface RollingWindowResult {
  /** Everything added within the window, this addition included. */
  readonly total: number;
  /**
   * The slot this addition went to. Pass it back to add more to the same
   * slot, or to take an addition back from where it was put.
   */
  readonly slot: number;
}

/**
 * Add `by` to `key`, and return the sum of what was added within the last
 * `windowMs`: a rolling window, counted in slots of `slotMs` (the window
 * moves on one slot at a time, so a slot leaves it between `windowMs - slotMs`
 * and `windowMs` after it began). `by` may be 0 to read the total, or
 * negative to take back what was added to `slot`. Without a `slot`, the
 * current one, by Redis's clock, so every instance agrees.
 *
 * One hash per key, one field per slot, in one atomic script; slots that left
 * the window are deleted as it is read, and the key expires a window after
 * its last addition.
 *
 * Returns `undefined` when Redis is unreachable, as `incrementInWindow` does.
 */
export async function addToRollingWindow(
  key: string,
  by: number,
  windowMs: number,
  slotMs: number,
  slot?: number,
): Promise<RollingWindowResult | undefined> {
  if (!Number.isSafeInteger(slotMs) || slotMs <= 0) return undefined;
  if (!Number.isSafeInteger(windowMs) || windowMs < slotMs) return undefined;
  if (!Number.isSafeInteger(by)) return undefined;
  if (slot !== undefined && !Number.isSafeInteger(slot)) return undefined;
  const result = await evaluate(
    `
      local time = redis.call('TIME')
      local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
      local slotMs = tonumber(ARGV[3])
      local current = math.floor(now / slotMs)
      local oldest = current - math.floor(tonumber(ARGV[2]) / slotMs) + 1
      local slot = current
      if ARGV[4] ~= '' then slot = tonumber(ARGV[4]) end
      local by = tonumber(ARGV[1])
      if by ~= 0 and slot >= oldest then
        redis.call('HINCRBY', KEYS[1], slot, by)
        redis.call('PEXPIRE', KEYS[1], ARGV[2])
      end
      local total = 0
      local fields = redis.call('HGETALL', KEYS[1])
      for i = 1, #fields, 2 do
        if tonumber(fields[i]) < oldest then
          redis.call('HDEL', KEYS[1], fields[i])
        else
          total = total + tonumber(fields[i + 1])
        end
      end
      return { total, slot }
      `,
    [key],
    [
      String(by),
      String(windowMs),
      String(slotMs),
      slot === undefined ? "" : String(slot),
    ],
  );
  return result && { total: Number(result[0]), slot: Number(result[1]) };
}

/**
 * Runs one counter script, which answers two numbers; `undefined` when Redis
 * is unreachable. Redis errors can carry the command's keys, so only a static
 * line is logged.
 */
async function evaluate(
  script: string,
  keys: string[],
  args: string[],
): Promise<[number, number] | undefined> {
  const client = getRedisClient();
  if (!client) return undefined;
  try {
    return (await client.eval(script, { keys, arguments: args })) as [
      number,
      number,
    ];
  } catch {
    counterLogger.error("Redis counter unavailable");
    return undefined;
  }
}
