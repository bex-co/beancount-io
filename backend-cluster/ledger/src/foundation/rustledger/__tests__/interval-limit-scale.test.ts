import type { DirectiveJson } from "@rustledger/wasm";
import { BadUserInputError } from "@/shared/errors";
import {
  accountBalanceSeries,
  intervalTotals,
  MAX_REPORT_INTERVALS,
  type IntervalWindow,
} from "../interval-series";
import { buildPriceMap } from "../price-map";

/**
 * w31-routine/392: a report's work grows with the intervals it reads, and
 * `MAX_REPORT_INTERVALS` bounds them. Before, `interval=day` over 1980-2020
 * held the API for 12 s in production, and over 1000-9000 the ledger service
 * built 100,000 rows in 0.9 s before the last one silently took the rest.
 *
 * Each case is timed in the growth-ratio style of `query-guard-scale`: a run
 * may take at most `MAX_GROWTH` times as long as a smaller one just before,
 * plus `SLACK_MS`. A ratio to the same shape's own smaller run reads the same
 * on any machine, where a wall-clock budget does not: CI runners take about
 * three times as long as a laptop.
 */
const SCALE = 16;
const MAX_GROWTH = 64;
const SLACK_MS = 50;

const usd = buildPriceMap([]);

const DAY = 86_400_000;
const isoDay = (offset: number) =>
  new Date(Date.UTC(2000, 0, 1) + offset * DAY).toISOString().slice(0, 10);

/** A salary, a card purchase and a payment on each of `days` days from 2000. */
function ledgerOf(days: number): DirectiveJson[] {
  const move = (
    date: string,
    to: string,
    from: string,
    amount: string,
  ): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration: "synthetic",
    tags: [],
    links: [],
    postings: [
      { account: to, units: { number: amount, currency: "USD" } },
      { account: from, units: { number: `-${amount}`, currency: "USD" } },
    ],
  });
  return Array.from({ length: days }, (_, day) => [
    move(isoDay(day), "Assets:Checking", "Income:Salary", "100.00"),
    move(isoDay(day), "Expenses:Groceries", "Liabilities:Card", "12.40"),
    move(isoDay(day), "Liabilities:Card", "Assets:Checking", "12.40"),
  ]).flat();
}

/** The overview's seven daily series over `window`. */
function overview(directives: DirectiveJson[], window: IntervalWindow) {
  const cumulative = (prefixes: string[]) =>
    accountBalanceSeries(directives, "day", prefixes, "USD", usd, window, {
      today: "2026-12-01",
    });
  const periodic = (prefixes: string[]) =>
    intervalTotals(directives, "day", prefixes, "USD", usd, window, {
      flowRoots: ["Income", "Expenses"],
    });
  return [
    cumulative(["Assets", "Liabilities"]),
    cumulative(["Assets"]),
    cumulative(["Liabilities"]),
    cumulative(["Income"]),
    cumulative(["Expenses"]),
    periodic(["Income"]),
    periodic(["Expenses"]),
  ];
}

async function timed<T>(run: () => T): Promise<{ value: T; ms: number }> {
  const started = performance.now();
  const value = run();
  return { value, ms: performance.now() - started };
}

/**
 * `large`, timed, with the most it may take: `MAX_GROWTH` times what `small`
 * took just before, plus `SLACK_MS`. A first run of `small` warms the code
 * up. A run over its limit is measured once more, both sizes again, so a busy
 * moment on a shared machine fails no linear reading.
 */
async function grown<T>(small: () => unknown, large: () => T) {
  await timed(small);
  for (let attempt = 1; ; attempt += 1) {
    const limit = MAX_GROWTH * (await timed(small)).ms + SLACK_MS;
    const { value, ms } = await timed(large);
    if (ms < limit || attempt === 2) return { value, ms, limit };
  }
}

/** What `run` throws, or the value it returned. */
function outcome(run: () => unknown): unknown {
  try {
    return run();
  } catch (error) {
    return error;
  }
}

describe("a report's daily series up to the interval limit (w31-routine/392)", () => {
  it("builds every row at the limit in time that grows with the rows", async () => {
    // The ledger grows with the span, a day's entries to each day, so a
    // series that rescanned the ledger for each interval would grow with the
    // square and fail here.
    const days = (n: number) => ({
      directives: ledgerOf(n),
      window: { begin: isoDay(0), end: isoDay(n) },
    });
    const small = days(MAX_REPORT_INTERVALS / SCALE);
    const full = days(MAX_REPORT_INTERVALS);
    const { value, ms, limit } = await grown(
      () => overview(small.directives, small.window),
      () => overview(full.directives, full.window),
    );
    expect(ms).toBeLessThan(limit);
    for (const rows of value) {
      expect(rows).toHaveLength(MAX_REPORT_INTERVALS);
      expect(rows.at(-1)?.date).toBe(isoDay(MAX_REPORT_INTERVALS - 1));
    }
  });

  it("refuses a span of any length in the time it refuses one just past the limit", async () => {
    // 2,921,940 days, 800 times the span just past the limit: a refusal that
    // walked the span would grow with it and fail here.
    const directives = ledgerOf(31);
    const justPast = {
      begin: isoDay(0),
      end: isoDay(MAX_REPORT_INTERVALS + 1),
    };
    const far = { begin: "1000-01-01", end: "9000-01-01" };
    const { value, ms, limit } = await grown(
      () => outcome(() => overview(directives, justPast)),
      () => outcome(() => overview(directives, far)),
    );
    expect(ms).toBeLessThan(limit);
    expect(value).toBeInstanceOf(BadUserInputError);
    expect((value as Error).message).toMatch(
      /^Too many intervals: "day" splits 1000-01-01 through 8999-12-31 into 2,921,940 intervals/,
    );
    expect(outcome(() => overview(directives, justPast))).toBeInstanceOf(
      BadUserInputError,
    );
  });
});
