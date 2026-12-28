const START = 1_000_000;

/** Lets every promise that can settle do so. */
export const settle = async () => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

/**
 * Puts a stand-in for the clock and the intervals of an app that iOS can
 * suspend in place, for each test of the file or `describe` that calls it.
 */
export function installAppClock() {
  const real = {
    now: Date.now,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  };
  let now = START;
  let intervals: { at: number; every: number; run: () => void }[] = [];

  beforeEach(() => {
    now = START;
    intervals = [];
    Date.now = () => now;
    globalThis.setInterval = ((run: () => void, every: number) => {
      const interval = { at: now + every, every, run };
      intervals.push(interval);
      return interval;
    }) as unknown as typeof setInterval;
    globalThis.clearInterval = ((interval: unknown) => {
      intervals = intervals.filter((other) => other !== interval);
    }) as typeof clearInterval;
  });

  afterEach(() => {
    Date.now = real.now;
    globalThis.setInterval = real.setInterval;
    globalThis.clearInterval = real.clearInterval;
  });

  return {
    /** Milliseconds since the test began. */
    elapsed: () => now - START,

    /** How many intervals still run. */
    running: () => intervals.length,

    /** Lets `seconds` pass with the app open. */
    async pass(seconds: number) {
      const end = now + seconds * 1_000;
      for (;;) {
        const due = intervals
          .filter(({ at }) => at <= end)
          .sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        now = due.at;
        due.at += due.every;
        due.run();
        await settle();
      }
      now = end;
    },

    /** iOS suspends the app, and runs what fell due the moment it is back. */
    async away(seconds: number) {
      now += seconds * 1_000;
      for (const due of intervals.filter(({ at }) => at <= now)) {
        due.at = now + due.every;
        due.run();
      }
      await settle();
    },
  };
}
