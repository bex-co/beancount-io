import { describe, expect, it } from "vitest";
import {
  formatQueryDisplayDecimal,
  queryColumnPrecisions,
} from "./query-result-precision";

describe("BQL result precision", () => {
  it.each([
    ["5.882352941176470588235294118", "5.88"],
    ["0.0000333333333333333333333333", "0.000033"],
    ["3333333333.333333333333333333", "3333333333.33"],
  ])("displays the calculated decimal %s as %s", (exact, displayed) => {
    const [precision] = queryColumnPrecisions([[exact]], ["Decimal"]);

    expect(formatQueryDisplayDecimal(exact, "", precision)).toBe(displayed);
  });

  it.each([
    "0.0066667",
    "1.234567890123456789",
    "0.1234567891011121314151617182",
  ])("keeps the written decimal %s", (exact) => {
    const [precision] = queryColumnPrecisions([[exact]], ["Decimal"]);

    expect(formatQueryDisplayDecimal(exact, "", precision)).toBe(exact);
  });
});
