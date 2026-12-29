import { isZeroDecimal, negateDecimal, sumDecimals } from "../decimal-number";

describe("sumDecimals", () => {
  it("sums at the widest fraction among its values", () => {
    expect(sumDecimals(["10.50", "-4"])).toBe("6.50");
    expect(sumDecimals(["1.005", "2"])).toBe("3.005");
    expect(sumDecimals(["0.004", "-0.004"])).toBe("0.000");
  });

  it("never writes a signed zero", () => {
    expect(sumDecimals(["-1.50", "1.50"])).toBe("0.00");
    expect(sumDecimals(["-0.00", "0"])).toBe("0.00");
  });

  it("keeps digits a double cannot hold", () => {
    expect(sumDecimals(["9007199254740993", "1"])).toBe("9007199254740994");
    expect(sumDecimals(["999999999999999999999.99", "0.01"])).toBe(
      "1000000000000000000000.00",
    );
  });

  it("sums no values to zero", () => {
    expect(sumDecimals([])).toBe("0");
  });
});

describe("isZeroDecimal and negateDecimal", () => {
  it("reads every spelling of zero as zero", () => {
    expect(isZeroDecimal("0")).toBe(true);
    expect(isZeroDecimal("-0.00")).toBe(true);
    expect(isZeroDecimal("0.004")).toBe(false);
  });

  it("negates without inventing a signed zero", () => {
    expect(negateDecimal("12.50")).toBe("-12.50");
    expect(negateDecimal("-12.50")).toBe("12.50");
    expect(negateDecimal("0.00")).toBe("0.00");
    expect(negateDecimal("-0.00")).toBe("0.00");
  });
});
