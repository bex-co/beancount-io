/**
 * Timing a test can trust on any machine. A wall-clock budget cannot: a shared
 * CI runner takes about three times as long as a laptop, and a loaded one
 * longer still, so readings that met a second on a laptop missed it there
 * (ba2ed4800, 5df5db6ad). Instead, a run at full size may take at most
 * `MAX_GROWTH` times as long as the same shape at `1 / SCALE` of it, plus
 * `SLACK_MS`. Work that grows with the size grows about 16 times; work that
 * grows with its square, 256 times. `SLACK_MS` lets a reading of a few
 * milliseconds pass whatever a timer tick or a collection does to its ratio;
 * a quadratic one that takes longer fails.
 *
 * A ratio of wall-clock readings still moved with the machine's load: a run
 * of a few milliseconds fits between two of the scheduler's switches, and one
 * of a few hundred waits out many, so with more runnable work than cores,
 * linear readings came out up to 2.8 times over their limits. So a run is
 * read as the time it spent running, not waiting (see `timed`), and each size
 * at its fastest of several runs: waiting, interruptions and collections only
 * ever add to a reading, never take from one, so the fastest is the closest
 * to the work itself, and a quadratic run is over its limit on its fastest
 * reading too.
 *
 * backend-v2 keeps this file, byte for byte, for the
 * `pattern-complexity.test.ts` both packages share (w31-routine/468); each
 * package's `python-pattern.test.ts` fails when the copies differ.
 */
export const SCALE = 16;
const MAX_GROWTH = 64;
const SLACK_MS = 50;
/** Readings of the smaller run, the fastest of which sets the limit. */
const SMALL_RUNS = 5;
/** Readings of the full-size run at most, until one is under its limit. */
const LARGE_RUNS = 3;
/**
 * The most times {@link grown} calls `small` (a warm-up, then `SMALL_RUNS`
 * readings) and `large`, for a caller that readies a fresh input for each.
 */
export const CALLS = { small: 1 + SMALL_RUNS, large: LARGE_RUNS } as const;

/**
 * `run`, with the milliseconds it ran: the process's CPU time, or the wall
 * clock when that is less. CPU time leaves out the time the scheduler gave
 * the process's core to others, which on a loaded machine is most of a long
 * run's wall clock. The wall clock leaves out what a collector's helper
 * threads did alongside the run. Neither is ever less than the run's own
 * work, so neither lets a slow run read fast.
 */
async function timed<T>(
  run: () => T,
): Promise<{ value: Awaited<T>; ms: number }> {
  const cpu = process.cpuUsage();
  const started = performance.now();
  const value = await run();
  const wall = performance.now() - started;
  const { user, system } = process.cpuUsage(cpu);
  return { value, ms: Math.min(wall, (user + system) / 1000) };
}

/**
 * `large`, timed, with the most it may take: `MAX_GROWTH` times the fastest
 * of `SMALL_RUNS` readings of `small`, plus `SLACK_MS`. A first run of
 * `small` warms the code up. `large` is read again while its fastest reading
 * is over that limit, up to `LARGE_RUNS` readings, and its fastest is
 * returned: on the 2026-12-14 CI run a linear guard read 367 ms against a
 * 362 ms limit, collections from the parallel suites around it landing in its
 * run, and passed unchanged on the next. A quadratic one is over its limit on
 * every reading and fails.
 */
export async function grown<T>(small: () => unknown, large: () => T) {
  await timed(small);
  let fastest = Infinity;
  for (let run = 0; run < SMALL_RUNS; run += 1) {
    fastest = Math.min(fastest, (await timed(small)).ms);
  }
  const limit = MAX_GROWTH * fastest + SLACK_MS;
  let best = await timed(large);
  for (let run = 1; run < LARGE_RUNS && best.ms >= limit; run += 1) {
    const next = await timed(large);
    if (next.ms < best.ms) best = next;
  }
  return { ...best, limit };
}

/** `sized(full)` through {@link grown}, against `sized` at `1 / SCALE` of it. */
export const scaled = <T>(full: number, sized: (size: number) => T) =>
  grown(
    () => sized(Math.floor(full / SCALE)),
    () => sized(full),
  );
