import { describe, expect, it } from "vitest";
import {
  formatDerivedDecimal,
  roundDecimalToScale,
} from "../format-derived-decimal";

describe("formatDerivedDecimal", () => {
  it.each([
    ["33.333333333333333333333333333", "USD", "33.33"],
    ["1.386435147418715767393077730", "USD", "1.39"],
    ["99.99999999999999999999999999", "USD", "100.00"],
    ["-2.675000000000000000000000000", "USD", "-2.68"],
    ["1.666666666666666666666666666", "JPY", "2"],
    ["0.0243697569951832007360502246", "BTC", "0.02436976"],
    ["0.0000000016666666666666666667", "BTC", "0.000000001667"],
    ["1.25", "USD", "1.25"],
    ["0.0040", "USD", "0.0040"],
    ["9007199254740993", "USD", "9007199254740993"],
    ["0.00000002", "USD", "0.00000002"],
    ["2.5e-10", "USD", "2.5e-10"],
  ])("displays %s %s as %s", (value, currency, expected) => {
    expect(formatDerivedDecimal(value, currency)).toBe(expected);
  });
});

it("rounds an ISO value exactly, including negative ties and fixed zeros", () => {
  expect(roundDecimalToScale("9007199254740993.005", 2)).toBe(
    "9007199254740993.01",
  );
  expect(roundDecimalToScale("-0.00001", 2)).toBe("0.00");
  expect(roundDecimalToScale("0.0040", 4)).toBe("0.0040");
});
