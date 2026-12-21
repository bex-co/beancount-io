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
const ATTEMPTS = 3;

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
 * A `large` run over its limit is measured again, both runs again, up to
 * `ATTEMPTS` pairs, and the first pair under its limit passes: on the
 * 2026-12-14 CI run a linear guard read 367 ms against a 362 ms limit on
 * both of the two pairs then measured — sustained load and garbage
 * collection from the parallel suites around it polluting back-to-back
 * readings alike — and passed unchanged on the next run. A quadratic one
 * is over its limit on every pair and still fails, on its cleanest pair.
 */
export async function grown<T>(small: () => unknown, large: () => T) {
  await timed(small);
  let best: { value: Awaited<T>; ms: number; limit: number } | undefined;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const limit = MAX_GROWTH * (await timed(small)).ms + SLACK_MS;
    const candidate = { ...(await timed(large)), limit };
    if (candidate.ms < candidate.limit) return candidate;
    if (best === undefined || candidate.ms < best.ms) best = candidate;
  }
  return best as { value: Awaited<T>; ms: number; limit: number };
}

/** `sized(full)` through {@link grown}, against `sized` at `1 / SCALE` of it. */
export const scaled = <T>(full: number, sized: (size: number) => T) =>
  grown(
    () => sized(Math.floor(full / SCALE)),
    () => sized(full),
  );
