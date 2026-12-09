import { describe, expect, it } from "vitest";
import { getAccountChartState } from "../account-report-empty";

describe("getAccountChartState", () => {
  it("treats missing, empty, and zero-filled reports without entries as empty", () => {
    expect(getAccountChartState(undefined)).toBe("empty");
    expect(
      getAccountChartState({
        accountBalanceData: [],
        intervalTotalsData: [],
      }),
    ).toBe("empty");
    expect(
      getAccountChartState({
        accountBalanceData: [{ balance: { USD: "0" } }],
        intervalTotalsData: [{ balance: {} }],
      }),
    ).toBe("empty");
  });

  it("detects non-zero account report data", () => {
    expect(
      getAccountChartState({
        accountBalanceData: [{ balance: { USD: "125.50" } }],
      }),
    ).toBe("values");
  });
});
