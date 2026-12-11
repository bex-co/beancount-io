/**
 * Timing a test can trust on any machine. A wall-clock budget cannot: a shared
 * CI runner takes about three times as long as a laptop, and a loaded one
 * longer still, so readings that met a second on a laptop missed it there
 * (ba2ed4800, 5df5db6ad). Instead, a run at full size may take at most
 * `MAX_GROWTH` times as long as the same shape at `1 / SCALE` of it, timed just
 * before, plus `SLACK_MS`. Work that grows with the size grows about 16 times;
 * work that grows with its square, 256 times. A busy machine slows both runs
 * alike, so the ratio reads the same. `SLACK_MS` lets a reading of a few
 * milliseconds pass whatever a timer tick or a collection does to its ratio;
 * a quadratic one that takes longer fails.
 *
 * backend-v2 keeps this file, byte for byte, for the
 * `pattern-complexity.test.ts` both packages share (w31-routine/468); each
 * package's `python-pattern.test.ts` fails when the copies differ.
 */
export const SCALE = 16;
const MAX_GROWTH = 64;
const SLACK_MS = 50;

async function timed<T>(
  run: () => T,
): Promise<{ value: Awaited<T>; ms: number }> {
  const started = performance.now();
  const value = await run();
  return { value, ms: performance.now() - started };
}

/**
 * `large`, timed, with the most it may take: `MAX_GROWTH` times what `small`
 * took just before, plus `SLACK_MS`. A first run of `small` warms the code up.
 * A `large` run over its limit is measured once more, both runs again, so a
 * busy moment on a shared machine fails no linear reading, and a quadratic one
 * fails twice.
 */
export async function grown<T>(small: () => unknown, large: () => T) {
  await timed(small);
  for (let attempt = 1; ; attempt += 1) {
    const limit = MAX_GROWTH * (await timed(small)).ms + SLACK_MS;
    const { value, ms } = await timed(large);
    if (ms < limit || attempt === 2) return { value, ms, limit };
  }
}

/** `sized(full)` through {@link grown}, against `sized` at `1 / SCALE` of it. */
export const scaled = <T>(full: number, sized: (size: number) => T) =>
  grown(
    () => sized(Math.floor(full / SCALE)),
    () => sized(full),
  );
