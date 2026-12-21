import { grown } from "./growth";

/** Busy-wait `ms` milliseconds: a run whose cost the test controls. */
const spin = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // A loaded machine only ever makes a spin longer, never shorter than
    // the milliseconds asked for, which is the direction these tests read.
  }
};

describe("grown", () => {
  it("passes a linear reading whose first large runs are polluted by a transient stall", async () => {
    let largeCalls = 0;
    const { value, ms, limit } = await grown(
      () => spin(2),
      () => {
        largeCalls += 1;
        // Two stalled attempts, then the clean cost: the shape of the
        // 2026-12-14 CI run, where a query guard read 367 ms against a
        // 362 ms limit on both attempts and passed unchanged next run.
        spin(largeCalls <= 2 ? 400 : 20);
        return largeCalls;
      },
    );
    expect(value).toBe(3);
    expect(ms).toBeLessThan(limit);
  }, 30_000);

  it("still reports a reading over its limit when every large run is slow", async () => {
    const { ms, limit } = await grown(
      () => spin(2),
      () => spin(400),
    );
    expect(ms).toBeGreaterThanOrEqual(limit);
  }, 30_000);
});
