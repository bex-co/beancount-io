import { grown, scaled } from "./growth";

let sink = 0;
/**
 * `steps` steps of integer arithmetic, about half a nanosecond each: a run
 * whose cost is the work the test asks for. A loaded machine stretches its
 * wall clock, never its work. The loop reads no global, which under Jest is a
 * slow lookup through the test's sandbox.
 */
const work = (steps: number) => {
  let x = sink;
  for (let i = 0; i < steps; i += 1) x = ((x ^ i) + 1) | 0;
  sink = x;
  return x;
};

/** A thousand steps for each of `n` items: work that grows with `n`. */
const scan = (n: number) => work(n * 1000);
/** Each of `n` items read again with everything before it: `n²` / 2 steps. */
const rescan = (n: number) => {
  for (let i = 0; i < n; i += 1) work(i);
};
/**
 * The size at which `rescan` takes a few hundred milliseconds, and a
 * sixteenth of it about 2 ms: past what `SLACK_MS` lets through.
 */
const QUADRATIC = 40_000;

/** Wait `ms` without running, as a process does that a busy machine set aside. */
const waited = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe("grown", () => {
  it("passes a run that grows with its size", async () => {
    const { ms, limit } = await scaled(64_000, scan);
    expect(ms).toBeLessThan(limit);
  });

  it("fails a run that grows with the square of its size", async () => {
    const { ms, limit } = await scaled(QUADRATIC, rescan);
    expect(ms).toBeGreaterThanOrEqual(limit);
  }, 60_000);

  // A machine running more than it has cores sets a long run aside many
  // times and a short one seldom; the wall clock read that as growth.
  it("passes a linear run however long the machine sets it aside", async () => {
    const { ms, limit } = await grown(
      () => scan(4000),
      async () => {
        await waited(1000);
        return scan(64_000);
      },
    );
    expect(ms).toBeLessThan(limit);
  });

  it("passes a linear reading whose first large runs are polluted by a transient stall", async () => {
    let largeCalls = 0;
    const { value, ms, limit } = await grown(
      () => scan(4000),
      () => {
        largeCalls += 1;
        // Two stalled attempts, then the clean cost: the shape of the
        // 2026-12-14 CI run, where a query guard read 367 ms against a
        // 362 ms limit and passed unchanged next run.
        work(largeCalls <= 2 ? 500_000_000 : 0);
        scan(64_000);
        return largeCalls;
      },
    );
    expect(value).toBe(3);
    expect(ms).toBeLessThan(limit);
  }, 60_000);

  it("keeps its limit when a stall lands in a run of the smaller size", async () => {
    let smallCalls = 0;
    const { ms, limit } = await grown(
      () => {
        smallCalls += 1;
        // The first timed run, after the warm-up, stalls long enough to
        // let a quadratic reading through a limit set by it alone.
        if (smallCalls === 2) work(500_000_000);
        rescan(QUADRATIC / 16);
      },
      () => rescan(QUADRATIC),
    );
    expect(ms).toBeGreaterThanOrEqual(limit);
  }, 60_000);
});
