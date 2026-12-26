import {
  perUnitFromTotalCost,
  perUnitFromTotalCostString,
  totalOfCutQuotient,
} from "../total-cost";

describe("total-cost Python Decimal context", () => {
  it("rounds inexact division to 28 significant digits, not decimal places", () => {
    expect(perUnitFromTotalCostString("1000.00", "3")).toBe(
      "333.3333333333333333333333333",
    );
  });

  it("preserves exact-result scale and divides by absolute units", () => {
    expect(perUnitFromTotalCostString("1000.00", "-10")).toBe("100.00");
    expect(perUnitFromTotalCost("1000.00", "0")).toBeNull();
  });

  it("resolves nothing for units the engine could not fill, without throwing (w31-routine/218)", () => {
    expect(perUnitFromTotalCost("55", "")).toBeNull();
    expect(perUnitFromTotalCostString("55", "")).toBeNull();
  });
});

// w23-routine/544: the engine hands a `@@` price over divided by its units.
describe("the total a quotient was cut from", () => {
  it.each([
    ["28.57142857142857142857142857", "7", "200"],
    ["28.57142857142857142857142857", "-7", "200"],
    // Its last digit was a zero, which the engine leaves out.
    ["11.3404255319148936170212766", "47", "533"],
    ["164.5123384253819036427732080", "85.10", "14000"],
    ["0.0000000001428571428571428571", "7000000000", "1"],
    ["0.0176366841446208111428571429", "7", "0.123456789012345678"],
  ])("%s times %s is %s", (perUnit, units, total) => {
    expect(totalOfCutQuotient(perUnit, units)).toBe(total);
  });

  it.each([
    ["a price as written, near a round total", "33.34", "3"],
    ["a part of a purchase", "28.57142857142857142857142857", "2"],
    ["a long price as written", "1.12345678901234567891", "3"],
    ["no units", "28.57142857142857142857142857", "0"],
    ["units the engine could not fill", "28.57142857142857142857142857", ""],
  ])("is not told for %s", (_name, perUnit, units) => {
    expect(totalOfCutQuotient(perUnit, units)).toBeUndefined();
  });
});
