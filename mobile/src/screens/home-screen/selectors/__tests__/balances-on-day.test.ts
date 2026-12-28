import { basisOnDay, serverDay } from "../balances-on-day";
import type {
  BalanceSheetBasisQuery,
  BalanceSheetOnDayQuery,
} from "@/generated-graphql/graphql";

// w23-routine/480: the figures behind the caption have to end on the same day
// as the market figure, or a buy booked for tomorrow reads as a gain or a loss.
const points = (...pairs: [string, string][]) => {
  const series = pairs.map(([date, usd]) => ({ date, balance: { USD: usd } }));
  return { netWorthData: series, assetsData: series, liabilitiesData: series };
};

describe("basisOnDay", () => {
  const history = points(
    ["2026-11-30", "1"],
    ["2026-12-31", "2"],
    ["2027-01-31", "3"],
  );
  const basis = {
    cost: history,
    units: history,
    byCost: history,
  } as BalanceSheetBasisQuery;
  const onDay = (date: string) =>
    ({
      market: points([date, "9"]),
      cost: points([date, "10"]),
      units: points([date, "11"]),
      byCost: points([date, "12"]),
    }) as BalanceSheetOnDayQuery;

  it("ends the cost and both units reads on the day, in every series", () => {
    const ended = (usd: string) =>
      points(["2026-11-30", "1"], ["2026-12-23", usd], ["2027-01-31", "3"]);
    expect(basisOnDay(basis, onDay("2026-12-23"), "2026-12-23")).toEqual({
      cost: ended("10"),
      units: ended("11"),
      byCost: ended("12"),
    });
  });

  it("leaves the series alone for a read of another day", () => {
    expect(basisOnDay(basis, onDay("2026-12-22"), "2026-12-23")).toEqual(basis);
  });
});

describe("serverDay", () => {
  it("is the UTC date", () => {
    expect(serverDay(new Date("2026-12-23T20:15:00-08:00"))).toBe("2026-12-24");
    expect(serverDay(new Date("2026-12-25T06:00:00+08:00"))).toBe("2026-12-24");
  });
});
