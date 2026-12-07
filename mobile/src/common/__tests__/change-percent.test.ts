import fs from "fs";
import path from "path";
import { changePercent, formatChangePercent } from "../d3/change-percent";
import { setNumberLocale } from "../number-locale";

const pct = (baseline: number, value: number) =>
  changePercent(baseline, value)?.toFixed(2) ?? null;

describe("changePercent", () => {
  it("measures a rise or fall between two positive values", () => {
    expect(pct(251635, 640480)).toBe("154.53");
    expect(pct(200, 150)).toBe("-25.00");
    expect(pct(100, 0)).toBe("-100.00");
  });

  it("measures a negative balance against its magnitude", () => {
    expect(pct(-1000, -500)).toBe("50.00");
    expect(pct(-500, -1000)).toBe("-100.00");
    expect(pct(-100, 0)).toBe("100.00");
  });

  it("has no percentage across a sign flip", () => {
    expect(pct(-76.38, 1346.68)).toBe(null);
    expect(pct(-1512.42, 5317.06)).toBe(null);
    expect(pct(250, -40)).toBe(null);
  });

  it("has no percentage from a zero start", () => {
    expect(pct(0, 5317.06)).toBe(null);
    expect(pct(0, 0)).toBe(null);
  });
});

describe("balance chart change row", () => {
  it("formats the change through changePercent, not a raw ratio", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "..", "d3", "interactive-line-chart.tsx"),
      "utf8",
    );
    expect(source.includes("changePercent(baseline, shownValue)")).toBe(true);
    expect(source.includes("Math.abs(baseline)")).toBe(false);
  });
});

// w21/237: the percentage took its sign from the raw change and could print
// "-0.00%", beside an amount that already followed the rounded value.
describe("formatChangePercent", () => {
  const row = (baseline: number, value: number) => {
    const pct = changePercent(baseline, value);
    return pct === null ? null : formatChangePercent(pct);
  };

  it("reads a large balance's small drop as flat, not as -0.00%", () => {
    // 2,500,000 to 2,499,988: -$12.00 (0.00%).
    expect(row(2_500_000, 2_499_988)).toEqual({ text: "0.00%", flat: true });
  });

  it("reads a sub-cent move as flat, without a stray sign", () => {
    // 10234.567891 to 10234.565.
    expect(row(10234.567891, 10234.565)).toEqual({ text: "0.00%", flat: true });
    expect(row(10234.565, 10234.567891)).toEqual({ text: "0.00%", flat: true });
  });

  it("signs the rounded value", () => {
    expect(formatChangePercent(12.345)).toEqual({
      text: "+12.35%",
      flat: false,
    });
    expect(formatChangePercent(-3.2)).toEqual({ text: "-3.20%", flat: false });
    expect(formatChangePercent(0.004)).toEqual({ text: "0.00%", flat: true });
    expect(formatChangePercent(-0.004)).toEqual({ text: "0.00%", flat: true });
    expect(formatChangePercent(0.006)).toEqual({ text: "+0.01%", flat: false });
    expect(formatChangePercent(-0.006)).toEqual({
      text: "-0.01%",
      flat: false,
    });
  });

  // w23-routine/263: Math.round(pct * 100) / 100 rounded negative half-hundredth
  // percentages toward +∞ (-75.125% -> -75.12%, -0.005% -> 0.00% flat) and
  // drifted on binary midpoints like 1.005 * 100 = 100.49999999999999.
  it("rounds negative and binary half-hundredth midpoints half away from zero", () => {
    expect(formatChangePercent(-75.125)).toEqual({
      text: "-75.13%",
      flat: false,
    });
    expect(formatChangePercent(75.125)).toEqual({
      text: "+75.13%",
      flat: false,
    });
    expect(row(200, 49.75)).toEqual({ text: "-75.13%", flat: false });
    expect(row(200, 350.25)).toEqual({ text: "+75.13%", flat: false });
    expect(formatChangePercent(-0.005)).toEqual({
      text: "-0.01%",
      flat: false,
    });
    expect(formatChangePercent(0.005)).toEqual({
      text: "+0.01%",
      flat: false,
    });
    expect(formatChangePercent(1.005)).toEqual({
      text: "+1.01%",
      flat: false,
    });
    expect(formatChangePercent(-1.005)).toEqual({
      text: "-1.01%",
      flat: false,
    });
    expect(formatChangePercent(-0.004)).toEqual({ text: "0.00%", flat: true });
    expect(formatChangePercent(-0)).toEqual({ text: "0.00%", flat: true });
    expect(formatChangePercent(-1e-70)).toEqual({ text: "0.00%", flat: true });
    expect(formatChangePercent(1e-70)).toEqual({ text: "0.00%", flat: true });
    expect(formatChangePercent(Number.NaN)).toEqual({
      text: "0.00%",
      flat: true,
    });
  });

  // w21/752: "−$15,000.00 (−10471.20%)", the amount grouped and its
  // percentage not.
  it("groups a large percentage in thousands, as the amount beside it", () => {
    expect(formatChangePercent(-10471.2)).toEqual({
      text: "-10,471.20%",
      flat: false,
    });
    expect(formatChangePercent(300000)).toEqual({
      text: "+300,000.00%",
      flat: false,
    });
    expect(formatChangePercent(999.994).text).toBe("+999.99%");
  });
});

describe("the change row", () => {
  it("shows the rounded percentage and reads a flat change in the neutral colour", () => {
    const chart = fs
      .readFileSync(
        path.join(__dirname, "..", "d3", "interactive-line-chart.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(chart.includes("formatChangePercent(changePct)")).toBe(true);
    // The colour follows `describeChange`, which defers to the percentage when
    // there is one (w21/416).
    expect(chart.includes("changeFlat?neutralColor:color")).toBe(true);
    // No percentage is built from the raw change any more.
    expect(chart.includes('change>=0?"+":""')).toBe(false);
  });
});

// w21/416: a change of exactly zero from a zero baseline has no percentage, and
// "+$0.00" was drawn in the gain colour.
describe("describeChange", () => {
  const { describeChange } = require("../d3/change-percent");
  const { formatSignedMoneyWithCurrency } = require("../number-utils");
  const money = (value: number, includePlus?: boolean) =>
    formatSignedMoneyWithCurrency(value, "USD", includePlus);

  it("reads a zero change from a zero baseline as flat and unsigned", () => {
    expect(describeChange(0, null, money)).toEqual({
      amount: "$0.00",
      flat: true,
    });
  });

  it("reads a change that rounds to nothing as flat, with or without a percentage", () => {
    expect(describeChange(0.001, null, money)).toEqual({
      amount: "$0.00",
      flat: true,
    });
    expect(describeChange(-0.002, null, money).flat).toBe(true);
    // The percentage's own verdict stands when there is one.
    expect(describeChange(5, { flat: true }, money).flat).toBe(true);
    expect(describeChange(0, { flat: false }, money).flat).toBe(false);
  });

  it("keeps a real change signed and in colour", () => {
    expect(describeChange(1904.4, null, money)).toEqual({
      amount: "+$1,904.40",
      flat: false,
    });
    expect(describeChange(-12, null, money)).toEqual({
      amount: "-$12.00",
      flat: false,
    });
  });

  // w23-routine/278: Persian amounts use U+06F0–U+06F9 digits, so testing
  // `/[1-9]/` directly collapsed every zero-baseline or sign-crossing change
  // to flat unsigned "$۰٫۰۰".
  it("keeps non-zero Persian changes signed and coloured while preserving genuine zeros", () => {
    setNumberLocale("fa");
    try {
      expect(describeChange(17108.51, null, money)).toEqual({
        amount: "+$۱۷٬۱۰۸٫۵۱",
        flat: false,
      });
      expect(describeChange(-49.75, null, money)).toEqual({
        amount: "-$۴۹٫۷۵",
        flat: false,
      });
      expect(describeChange(0, null, money)).toEqual({
        amount: "$۰٫۰۰",
        flat: true,
      });
      expect(describeChange(0.001, null, money)).toEqual({
        amount: "$۰٫۰۰",
        flat: true,
      });
      expect(describeChange(-0.002, null, money)).toEqual({
        amount: "$۰٫۰۰",
        flat: true,
      });
      expect(describeChange(3924, { flat: false }, money)).toEqual({
        amount: "+$۳٬۹۲۴٫۰۰",
        flat: false,
      });
      expect(describeChange(5, { flat: true }, money)).toEqual({
        amount: "+$۵٫۰۰",
        flat: true,
      });
    } finally {
      setNumberLocale("en");
    }
  });

  it("is what the change row uses for its colour and text", () => {
    const src = require("fs")
      .readFileSync(
        require("path").join(__dirname, "../d3/interactive-line-chart.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      src.includes(
        "const{amount:changeAmount,flat:changeFlat}=describeChange(change,shownPct,format,);",
      ),
    ).toBe(true);
    expect(src.includes("{color:changeFlat?neutralColor:color}")).toBe(true);
  });
});

// w21/750: the change row read a flat range grey while the line and its fill
// stayed green, or red for w21/237's near-flat drop.
describe("changeReadsFlat", () => {
  const { changeReadsFlat } = require("../d3/change-percent");
  const { formatSignedMoneyWithCurrency } = require("../number-utils");
  const money = (value: number, includePlus?: boolean) =>
    formatSignedMoneyWithCurrency(value, "USD", includePlus);

  it("is flat for an unmoved range and one that rounds to nothing", () => {
    expect(changeReadsFlat(-8000, -8000, money)).toBe(true);
    expect(changeReadsFlat(2500000, 2499988, money)).toBe(true);
    expect(changeReadsFlat(0, 0.001, money)).toBe(true);
  });

  it("keeps a real move coloured", () => {
    expect(changeReadsFlat(251635, 640480, money)).toBe(false);
    expect(changeReadsFlat(200, 150, money)).toBe(false);
    // -0.005% rounds to -0.01% half away from zero, matching +0.005% -> +0.01%.
    expect(changeReadsFlat(20000, 19999, money)).toBe(false);
    expect(changeReadsFlat(20000, 20001, money)).toBe(false);
  });

  // w23-routine/278: Persian zero-baseline and sign-crossing ranges read flat
  // and painted the chart line and fill neutral grey.
  it("keeps non-zero Persian moves coloured and genuine zeros flat", () => {
    setNumberLocale("fa");
    try {
      expect(changeReadsFlat(0, 17108.51, money)).toBe(false);
      expect(changeReadsFlat(0, -49.75, money)).toBe(false);
      expect(changeReadsFlat(-100, 50, money)).toBe(false);
      expect(changeReadsFlat(0, 0, money)).toBe(true);
      expect(changeReadsFlat(0, 0.001, money)).toBe(true);
    } finally {
      setNumberLocale("en");
    }
  });

  it("is what the chart's line colour follows at rest", () => {
    const chart = fs
      .readFileSync(
        path.join(__dirname, "..", "d3", "interactive-line-chart.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      chart.includes(
        'neutral||(scrubFavorable===null?restingFlat:scrubFavorable==="flat")?theme.black80',
      ),
    ).toBe(true);
    expect(chart.includes("constrestingFlat=changeReadsFlat(")).toBe(true);
  });
});
