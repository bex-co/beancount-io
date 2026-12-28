import { describe, expect, it } from "vitest";
import {
  commodityAxisDecimals,
  formatCommodityAxisTick,
  formatCommodityPriceLabel,
} from "../format-commodity-price";
import { buildCommodityChartLabels } from "../build-commodity-chart-labels";

const asWritten = (date: string) => date;

describe("formatCommodityPriceLabel", () => {
  it("preserves distinct low-price CUSDC quotes without 2dp rounding", () => {
    expect(formatCommodityPriceLabel("0.0225")).toBe("0.0225");
    expect(formatCommodityPriceLabel("0.0227")).toBe("0.0227");
    expect(formatCommodityPriceLabel("0.0230")).toBe("0.023");
  });

  it("keeps large BTC quotes readable", () => {
    expect(formatCommodityPriceLabel("59000.00")).toBe("59000");
    expect(formatCommodityPriceLabel("59000.50")).toBe("59000.5");
  });
});

describe("commodity axis formatting", () => {
  it("uses enough decimals for the CUSDC range so ticks stay distinct", () => {
    const values = [0.0225, 0.0227, 0.023];
    expect(commodityAxisDecimals(values)).toBeGreaterThan(2);
    expect(formatCommodityAxisTick(0.0225, values)).not.toBe(
      formatCommodityAxisTick(0.0227, values),
    );
  });

  it("keeps two decimals for large BTC-scale values", () => {
    const values = [58000, 59000, 60000];
    expect(commodityAxisDecimals(values)).toBe(2);
    expect(formatCommodityAxisTick(59000, values)).toBe("59000.00");
  });
});

describe("buildCommodityChartLabels", () => {
  it("writes the pair and the date as text in the HTML tooltip", () => {
    const labels = buildCommodityChartLabels(
      [{ date: "2026-08-21", value: "1.5" }],
      { base: "<b>A", quote: "U&S" },
      (date) => `<i>${date}`,
      "en",
    );
    expect(labels.formatTooltip(0)).toBe(
      "&lt;i&gt;2026-08-21<br/>&lt;b&gt;A/U&amp;S: 1.5",
    );
  });

  it("bounds an implied USD quote and preserves a recorded eight-place quote", () => {
    const labels = buildCommodityChartLabels(
      [
        { date: "2026-08-21", value: "1.386435147418715767393077730" },
        { date: "2026-08-22", value: "0.00000002" },
      ],
      { base: "QADQR", quote: "USD" },
      asWritten,
      "en",
    );
    expect(labels.formatTooltip(0)).toBe("2026-08-21<br/>QADQR/USD: 1.39");
    expect(labels.formatTooltip(1)).toBe(
      "2026-08-22<br/>QADQR/USD: 0.00000002",
    );
    expect(labels.numericPrices[0]).toBeCloseTo(1.3864351474187158, 12);
  });

  it("formats the reproduced CUSDC tooltips from source decimals", () => {
    const labels = buildCommodityChartLabels(
      [
        { date: "2024-01-01", value: "0.0225" },
        { date: "2024-06-01", value: "0.0227" },
        { date: "2024-12-31", value: "0.0230" },
      ],
      { base: "CUSDC", quote: "USD" },
      asWritten,
      "en",
    );

    expect(labels.formatTooltip(0)).toBe("2024-01-01<br/>CUSDC/USD: 0.0225");
    expect(labels.formatTooltip(1)).toBe("2024-06-01<br/>CUSDC/USD: 0.0227");
    expect(labels.formatTooltip(2)).toBe("2024-12-31<br/>CUSDC/USD: 0.023");
    expect(labels.formatAxisTick(0.0225)).not.toBe(
      labels.formatAxisTick(0.0227),
    );
  });

  it("keeps BTC tooltips aligned with source quotes", () => {
    const labels = buildCommodityChartLabels(
      [{ date: "2024-08-01", value: "59000.00" }],
      { base: "BTC", quote: "USD" },
      asWritten,
      "en",
    );

    expect(labels.formatTooltip(0)).toBe("2024-08-01<br/>BTC/USD: 59000");
    expect(labels.formatAxisTick(59000)).toBe("59000.00");
  });

  /**
   * The axis read 150.00 … 300.00 and the tooltip GLD/USD: 221.08 in German,
   * beside German tooltips on every report (w5/1257).
   */
  it("writes the reproduced GLD axis and tooltip in German", () => {
    const prices = [
      { date: "2016-01-01", value: "150.00" },
      { date: "2016-06-01", value: "221.08" },
      { date: "2016-12-01", value: "300.00" },
    ];
    const de = buildCommodityChartLabels(
      prices,
      { base: "GLD", quote: "USD" },
      asWritten,
      "de",
    );

    expect(de.formatTooltip(1)).toBe("2016-06-01<br/>GLD/USD: 221,08");
    expect([150, 250, 300].map(de.formatAxisTick)).toEqual([
      "150,00",
      "250,00",
      "300,00",
    ]);
    // Every source digit, never rounded to the axis' places.
    expect(
      buildCommodityChartLabels(
        [{ date: "2024-08-01", value: "59000.1234" }],
        { base: "BTC", quote: "EUR" },
        asWritten,
        "de",
      ).formatTooltip(0),
    ).toBe("2024-08-01<br/>BTC/EUR: 59000,1234");

    // English reads as before.
    const en = buildCommodityChartLabels(
      prices,
      { base: "GLD", quote: "USD" },
      asWritten,
      "en",
    );
    expect(en.formatTooltip(1)).toBe("2016-06-01<br/>GLD/USD: 221.08");
    expect(en.formatAxisTick(300)).toBe("300.00");
  });

  it("writes Persian ticks and tooltips in Persian digits", () => {
    const fa = buildCommodityChartLabels(
      [
        { date: "2016-01-01", value: "0.0225" },
        { date: "2016-06-01", value: "-0.0230" },
      ],
      { base: "CUSDC", quote: "USD" },
      asWritten,
      "fa",
    );

    expect(fa.formatTooltip(0)).toBe("2016-01-01<br/>CUSDC/USD: ۰٫۰۲۲۵");
    // `Intl`'s minus, marked left to right.
    expect(fa.formatTooltip(1)).toBe(
      "2016-06-01<br/>CUSDC/USD: \u{200e}−۰٫۰۲۳",
    );
    expect(fa.formatAxisTick(-0.02)).not.toMatch(/[0-9]/);
    expect(fa.formatAxisTick(-0.02)).toMatch(/^\u{200e}−۰٫۰۲/u);
  });

  it("keeps an exponent quote's form in the reader's separators", () => {
    const prices = [{ date: "2016-01-01", value: "2.50e-10" }];
    const tooltip = (language: string) =>
      buildCommodityChartLabels(
        prices,
        { base: "QAMICRO", quote: "USD" },
        asWritten,
        language,
      ).formatTooltip(0);
    expect(tooltip("en")).toBe("2016-01-01<br/>QAMICRO/USD: 2.5e-10");
    expect(tooltip("de")).toBe("2016-01-01<br/>QAMICRO/USD: 2,5e-10");
  });
});

describe("tiny and exponent quotes (w4/1003)", () => {
  it("trims only the mantissa of an exponent quote", () => {
    expect(formatCommodityPriceLabel("1.25e-10")).toBe("1.25e-10");
    expect(formatCommodityPriceLabel("2.5e-10")).toBe("2.5e-10");
    expect(formatCommodityPriceLabel("5e-10")).toBe("5e-10");
    expect(formatCommodityPriceLabel("1.250E-10")).toBe("1.25E-10");
    expect(formatCommodityPriceLabel("2.0e+20")).toBe("2e+20");
    expect(formatCommodityPriceLabel("0.000000002")).toBe("0.000000002");
    expect(formatCommodityPriceLabel("0.000000000")).toBe("0");
  });

  it("keeps a nano-price series' ticks distinct and nonzero", () => {
    const { formatAxisTick } = buildCommodityChartLabels(
      [
        { date: "2016-01-01", value: "0.000000001" },
        { date: "2016-02-01", value: "0.000000002" },
        { date: "2016-03-01", value: "0.000000003" },
      ],
      { base: "QAMICRO", quote: "USD" },
      asWritten,
      "en",
    );
    // ECharts' nice ticks for this series, float noise included.
    const ticks = [0, 5e-10, 1e-9, 1.5000000000000002e-9, 2e-9, 2.5e-9, 3e-9];
    expect(ticks.map(formatAxisTick)).toEqual([
      "0",
      "5e-10",
      "1e-9",
      "1.5e-9",
      "2e-9",
      "2.5e-9",
      "3e-9",
    ]);
  });

  it("keeps constant tiny series' padded ticks distinct (w4/1066)", () => {
    for (const constant of [1e-9, -1e-9]) {
      const values = [constant, constant, constant];
      // The chart pads a constant series by a tenth of the quote each side
      // and rounds out to a step; neighbouring padded ticks must not collapse.
      const ticks = [0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1].map(
        (factor) => constant * factor,
      );
      const shown = ticks.map((tick) => formatCommodityAxisTick(tick, values));
      expect(new Set(shown).size).toBe(shown.length);
      expect(shown).not.toContain("0");
    }
    // Half-step crossing a power of ten keeps its resolution.
    const near = [9.5e-10, 9.5e-10];
    const crossing = [9.5e-10, 9.75e-10, 1e-9, 1.025e-9].map((tick) =>
      formatCommodityAxisTick(tick, near),
    );
    expect(new Set(crossing).size).toBe(crossing.length);
  });

  it("keeps a constant tiny price nonzero", () => {
    const values = [2e-9, 2e-9];
    expect(formatCommodityAxisTick(2e-9, values)).toBe("2e-9");
    expect(formatCommodityAxisTick(2.2e-9, values)).toBe("2.2e-9");
  });

  it("writes a fine series above 1e-6 in plain decimals", () => {
    const values = [0.000001, 0.00000102];
    expect(formatCommodityAxisTick(0.000001005, values)).toBe("0.000001005");
  });

  it("keeps ordinary quotes and genuine zero as before", () => {
    const cusdc = [0.0225, 0.0227, 0.023];
    expect(
      [0.018, 0.0225, 0.025].map((tick) =>
        formatCommodityAxisTick(tick, cusdc),
      ),
    ).toEqual(["0.01800", "0.02250", "0.02500"]);
    expect(formatCommodityAxisTick(0.4, [0, 0, 0])).toBe("0.40");
    expect(formatCommodityAxisTick(59000, [58000, 60000])).toBe("59000.00");
  });
});
