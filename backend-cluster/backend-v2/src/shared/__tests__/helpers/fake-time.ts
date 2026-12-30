/**
 * Set the clock to `now` and leave every timer real, for tests whose requests
 * and time limits are real. `jest.setSystemTime` moves it from there.
 */
export function fakeClockOnly(now: Date): void {
  jest.useFakeTimers({
    now,
    doNotFake: [
      "hrtime",
      "nextTick",
      "performance",
      "queueMicrotask",
      "setImmediate",
      "clearImmediate",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
    ],
  });
}

/** Cut every `AbortSignal.timeout` to `ms`; the spy tells the limits asked for. */
export function shortenTimeLimits(ms: number) {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  return jest
    .spyOn(AbortSignal, "timeout")
    .mockImplementation((asked) => timeout(Math.min(asked, ms)));
}
