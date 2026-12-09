import { afterEach, describe, it, expect } from "vitest";
import {
  formatDateAxis,
  localizeNumberText,
  type ChartInterval,
} from "../chart";
import { yAxisTickFormatter } from "../y-axis-tick-formatter";

/** Every English case below reads exactly as before w5/1257. */
const formatYAxisNumber = yAxisTickFormatter("en");

describe("Chart Utils", () => {
  describe("yAxisTickFormatter in English", () => {
    it("should format large numbers with 'k' suffix", () => {
      expect(formatYAxisNumber(1000)).toBe("1.0k");
      expect(formatYAxisNumber(5000)).toBe("5.0k");
      expect(formatYAxisNumber(12500)).toBe("12.5k");
    });

    it("should format millions with 'm' suffix", () => {
      expect(formatYAxisNumber(1000000)).toBe("1.0m");
      expect(formatYAxisNumber(5000000)).toBe("5.0m");
      expect(formatYAxisNumber(12500000)).toBe("12.5m");
    });

    it("should format billions with 'b' suffix", () => {
      expect(formatYAxisNumber(1000000000)).toBe("1.0b");
      expect(formatYAxisNumber(5000000000)).toBe("5.0b");
    });

    it("should format small numbers without suffix", () => {
      expect(formatYAxisNumber(100)).toBe("100.0");
      expect(formatYAxisNumber(999)).toBe("999.0");
    });

    it("keeps spending ticks below a thousand in single units", () => {
      expect([0, 200, 400, 600, 800, 1000].map(formatYAxisNumber)).toEqual([
        "0.0",
        "200.0",
        "400.0",
        "600.0",
        "800.0",
        "1.0k",
      ]);
    });

    it("keeps net worth ticks below a million in thousands", () => {
      expect(
        [200_000, 400_000, 600_000, 800_000, 1_000_000].map(formatYAxisNumber),
      ).toEqual(["200.0k", "400.0k", "600.0k", "800.0k", "1.0m"]);
    });

    it("keeps account chart ticks in their magnitude's unit", () => {
      expect(
        [0, -300, -600, -900, -1200, -1500, -1800, -2100].map(
          formatYAxisNumber,
        ),
      ).toEqual([
        "0.0",
        "-300.0",
        "-600.0",
        "-900.0",
        "-1.2k",
        "-1.5k",
        "-1.8k",
        "-2.1k",
      ]);
    });

    it("keeps hundreds of billions in billions", () => {
      expect(formatYAxisNumber(-600e9)).toBe("-600.0b");
      expect(formatYAxisNumber(-1.2e12)).toBe("-1.2t");
    });

    it("should handle negative numbers", () => {
      expect(formatYAxisNumber(-1000)).toBe("-1.0k");
      expect(formatYAxisNumber(-1000000)).toBe("-1.0m");
    });

    it("should handle zero", () => {
      expect(formatYAxisNumber(0)).toBe("0.0");
    });

    /**
     * The abbreviated pattern keeps one mantissa digit, so every tick below
     * one rendered as "0.0" — a 0.04 BTC axis read as six identical zeros.
     */
    it("keeps the reproduced BTC ticks distinct", () => {
      const ticks = [0, 0.01, 0.02, 0.03, 0.04, 0.044].map(formatYAxisNumber);

      expect(ticks).toEqual(["0.0", "0.01", "0.02", "0.03", "0.04", "0.044"]);
      expect(new Set(ticks).size).toBe(ticks.length);
    });

    it("keeps the reproduced fractional USD ticks distinct", () => {
      const ticks = [0.003, 0.006, 0.009, 0.012, 0.015, 0.018].map(
        formatYAxisNumber,
      );

      expect(ticks).toEqual([
        "0.003",
        "0.006",
        "0.009",
        "0.012",
        "0.015",
        "0.018",
      ]);
      expect(ticks.every((tick) => tick !== "0.0")).toBe(true);
    });

    it("keeps a small negative fraction signed and nonzero", () => {
      expect(formatYAxisNumber(-0.003)).toBe("-0.003");
      expect(formatYAxisNumber(-0.04)).toBe("-0.04");
    });

    it("reads a fractional string the same way", () => {
      expect(formatYAxisNumber("0.003")).toBe("0.003");
      expect(formatYAxisNumber("0.01663")).toBe("0.017");
    });

    it("falls back to exponential only below a readable magnitude", () => {
      expect(formatYAxisNumber(0.0001)).toBe("0.0001");
      expect(formatYAxisNumber(0.00001)).toBe("1.0e-5");
      expect(formatYAxisNumber(-0.00001)).toBe("-1.0e-5");
    });

    it("uses the next suffix at full unit thresholds", () => {
      expect(formatYAxisNumber(1)).toBe("1.0");
      expect(formatYAxisNumber(1000)).toBe("1.0k");
      expect(formatYAxisNumber(999900)).toBe("999.9k");
      expect(formatYAxisNumber(1000000)).toBe("1.0m");
      expect(formatYAxisNumber(1000000000)).toBe("1.0b");
    });

    it("should handle string numbers", () => {
      expect(formatYAxisNumber("1000")).toBe("1.0k");
      expect(formatYAxisNumber("5000000")).toBe("5.0m");
    });

    it("should handle decimal numbers", () => {
      expect(formatYAxisNumber(1234.56)).toBe("1.2k");
      expect(formatYAxisNumber(999.9)).toBe("999.9");
    });
  });

  /**
   * numbro wrote English in every language: a German Income Statement read
   * "-3.0k" over a "-3.125,74" tooltip, Japanese "8.0k" where Overview says
   * "8万", Persian Latin digits beside Persian tooltips (w5/1257).
   */
  describe("yAxisTickFormatter in the reader's language", () => {
    const NBSP = "\u{a0}";
    const LRM = "\u{200e}";

    it("writes German with Overview's notation", () => {
      const de = yAxisTickFormatter("de");
      // The reproduced Net Profit and net worth axes.
      expect([0, -1000, -3000, -7000].map(de)).toEqual([
        "0",
        "-1000",
        "-3000",
        "-7000",
      ]);
      expect([20_000, 100_000, 117_500].map(de)).toEqual([
        "20.000",
        "100.000",
        "117.500",
      ]);
      expect(de(1_000_000)).toBe(`1${NBSP}Mio.`);
      expect(de(-1_500_000)).toBe(`-1,5${NBSP}Mio.`);
      expect(de(1e9)).toBe(`1${NBSP}Mrd.`);
    });

    it("rounds a balance line's padded ends as English does", () => {
      // The example ledger's Balance Sheet, 80% and 110% of its net worth:
      // English reads 7.9k and 117.5k.
      expect(
        [7857.289416, 117508.654384].map(yAxisTickFormatter("de")),
      ).toEqual(["7857", "117.500"]);
      expect(yAxisTickFormatter("ja")(117508.654384)).toBe("11.75万");
      expect(yAxisTickFormatter("fa")(117508.654384)).toBe(`۱۱۷٫۵${NBSP}هزار`);
      // A double's own noise: 117500 × 1.1.
      expect(yAxisTickFormatter("de")(117500 * 1.1)).toBe("129.300");
    });

    it("keeps German's full-unit boundaries (w5/1175)", () => {
      const de = yAxisTickFormatter("de");
      expect([999, 1000, 999_900, 1_000_000].map(de)).toEqual([
        "999",
        "1000",
        "999.900",
        `1${NBSP}Mio.`,
      ]);
    });

    it("writes Japanese in 万 the way Overview does", () => {
      const ja = yAxisTickFormatter("ja");
      expect([0, 166, 2000, 8800].map(ja)).toEqual([
        "0",
        "166",
        "2000",
        "8800",
      ]);
      expect([20_000, 72_000, 80_000, -20_000].map(ja)).toEqual([
        "2万",
        "7.2万",
        "8万",
        "-2万",
      ]);
      expect(ja(999_900)).toBe("99.99万");
      expect(ja(1_000_000)).toBe("100万");
      expect(ja(1e8)).toBe("1億");
    });

    it("writes Persian digits with the minus before them", () => {
      const fa = yAxisTickFormatter("fa");
      expect(fa(0)).toBe("۰");
      expect(fa(20_000)).toBe(`۲۰${NBSP}هزار`);
      expect(fa(999_900)).toBe(`۹۹۹٫۹${NBSP}هزار`);
      expect(fa(1_000_000)).toBe(`۱${NBSP}میلیون`);
      // `Intl`'s own minus, marked left to right as Overview's ticks are.
      expect(fa(-6000)).toBe(`${LRM}−۶${NBSP}هزار`);
      expect(fa(-0.003)).toBe(`${LRM}−۰٫۰۰۳`);
      for (const tick of [-6000, -1_000_000, -0.04, 0.003, 1e-5]) {
        expect(fa(tick)).not.toMatch(/[0-9]/);
      }
    });

    it("keeps fractional and exponential ticks distinct (w4/117)", () => {
      const de = yAxisTickFormatter("de");
      expect([0.003, 0.006, 0.009, 0.01663].map(de)).toEqual([
        "0,003",
        "0,006",
        "0,009",
        "0,017",
      ]);
      expect(de(-0.04)).toBe("-0,04");
      expect(de(0.00001)).toBe("1,0e-5");
      expect(yAxisTickFormatter("ja")(0.04)).toBe("0.04");
      expect(yAxisTickFormatter("fa")(0.00001)).toBe("۱٫۰e\u{200e}−۵");
    });

    it("reads a tick given as a string the same way", () => {
      expect(yAxisTickFormatter("de")("20000")).toBe("20.000");
      expect(yAxisTickFormatter("de")("0.003")).toBe("0,003");
    });
  });

  describe("localizeNumberText", () => {
    it("leaves English as JavaScript wrote it", () => {
      for (const text of ["-0.003", "300.00", "2.5e-9", "2e+20", "0"]) {
        expect(localizeNumberText(text, "en")).toBe(text);
      }
    });

    it("rewrites separators, digits and minus without rounding", () => {
      expect(localizeNumberText("300.00", "de")).toBe("300,00");
      expect(localizeNumberText("0.000001005", "de")).toBe("0,000001005");
      expect(localizeNumberText("-2.5e-9", "de")).toBe("-2,5e-9");
      expect(localizeNumberText("221.08", "fa")).toBe("۲۲۱٫۰۸");
      expect(localizeNumberText("-0.40", "fa")).toBe("\u{200e}−۰٫۴۰");
      expect(localizeNumberText("59000.00", "ja")).toBe("59000.00");
    });
  });

  describe("formatDateAxis", () => {
    describe("yearly interval", () => {
      it("should return year only (YYYY)", () => {
        expect(formatDateAxis("2024-01-15", "yearly")).toBe("2024");
        expect(formatDateAxis("2023-12-31", "yearly")).toBe("2023");
      });

      it("should ignore month and day", () => {
        expect(formatDateAxis("2024-01-01", "yearly")).toBe("2024");
        expect(formatDateAxis("2024-06-15", "yearly")).toBe("2024");
        expect(formatDateAxis("2024-12-31", "yearly")).toBe("2024");
      });
    });

    describe("quarterly interval", () => {
      it("should return YYYY-Q1 format for Q1", () => {
        expect(formatDateAxis("2024-01-15", "quarterly")).toBe("2024-Q1");
        expect(formatDateAxis("2024-02-28", "quarterly")).toBe("2024-Q1");
        expect(formatDateAxis("2024-03-31", "quarterly")).toBe("2024-Q1");
      });

      it("should return YYYY-Q2 format for Q2", () => {
        expect(formatDateAxis("2024-04-15", "quarterly")).toBe("2024-Q2");
        expect(formatDateAxis("2024-05-15", "quarterly")).toBe("2024-Q2");
        expect(formatDateAxis("2024-06-30", "quarterly")).toBe("2024-Q2");
      });

      it("should return YYYY-Q3 format for Q3", () => {
        expect(formatDateAxis("2024-07-15", "quarterly")).toBe("2024-Q3");
        expect(formatDateAxis("2024-08-15", "quarterly")).toBe("2024-Q3");
        expect(formatDateAxis("2024-09-30", "quarterly")).toBe("2024-Q3");
      });

      it("should return YYYY-Q4 format for Q4", () => {
        expect(formatDateAxis("2024-10-15", "quarterly")).toBe("2024-Q4");
        expect(formatDateAxis("2024-11-15", "quarterly")).toBe("2024-Q4");
        expect(formatDateAxis("2024-12-31", "quarterly")).toBe("2024-Q4");
      });
    });

    describe("monthly interval", () => {
      it("should return YYYY-MM format", () => {
        expect(formatDateAxis("2024-01-15", "monthly")).toBe("2024-01");
        expect(formatDateAxis("2024-12-15", "monthly")).toBe("2024-12");
      });

      it("should zero-pad single digit months", () => {
        expect(formatDateAxis("2024-03-15", "monthly")).toBe("2024-03");
        expect(formatDateAxis("2024-09-15", "monthly")).toBe("2024-09");
      });

      it("should ignore day of month", () => {
        expect(formatDateAxis("2024-05-01", "monthly")).toBe("2024-05");
        expect(formatDateAxis("2024-05-15", "monthly")).toBe("2024-05");
        expect(formatDateAxis("2024-05-31", "monthly")).toBe("2024-05");
      });
    });

    describe("weekly interval", () => {
      it("should return YYYY-WXX format", () => {
        // Jan 1, 2024 (Monday) is in ISO week 2024-W01
        const result = formatDateAxis("2024-01-01", "weekly");
        expect(result).toBe("2024-W01");
      });

      it("should pad week numbers with leading zero", () => {
        const result = formatDateAxis("2024-01-08", "weekly");
        expect(result).toMatch(/2024-W0[1-9]/);
      });

      it("should handle end of year weeks correctly", () => {
        const result = formatDateAxis("2024-12-30", "weekly");
        expect(result).toMatch(/202[45]-W\d{2}/);
      });

      it("should calculate ISO week numbers correctly", () => {
        // January 4th is always in week 1
        const week1 = formatDateAxis("2024-01-04", "weekly");
        expect(week1).toBe("2024-W01");
      });

      it("should include hyphen separator", () => {
        const result = formatDateAxis("2024-06-15", "weekly");
        expect(result).toContain("-W");
      });
    });

    describe("daily interval", () => {
      it("should return YYYY-MM-DD format", () => {
        expect(formatDateAxis("2024-01-15", "daily")).toBe("2024-01-15");
        expect(formatDateAxis("2024-12-31", "daily")).toBe("2024-12-31");
      });

      it("should zero-pad single digit months and days", () => {
        expect(formatDateAxis("2024-03-05", "daily")).toBe("2024-03-05");
        expect(formatDateAxis("2024-09-08", "daily")).toBe("2024-09-08");
      });

      it("should format different dates correctly", () => {
        expect(formatDateAxis("2024-06-01", "daily")).toBe("2024-06-01");
        expect(formatDateAxis("2024-02-29", "daily")).toBe("2024-02-29");
      });
    });

    describe("edge cases", () => {
      it("should handle leap year dates", () => {
        expect(formatDateAxis("2024-02-29", "daily")).toBe("2024-02-29");
        expect(formatDateAxis("2024-02-29", "monthly")).toBe("2024-02");
        expect(formatDateAxis("2024-02-29", "quarterly")).toBe("2024-Q1");
      });

      it("should handle start of year", () => {
        expect(formatDateAxis("2024-01-01", "yearly")).toBe("2024");
        expect(formatDateAxis("2024-01-01", "quarterly")).toBe("2024-Q1");
        expect(formatDateAxis("2024-01-01", "monthly")).toBe("2024-01");
        expect(formatDateAxis("2024-01-01", "daily")).toBe("2024-01-01");
      });

      it("should handle end of year", () => {
        expect(formatDateAxis("2024-12-31", "yearly")).toBe("2024");
        expect(formatDateAxis("2024-12-31", "quarterly")).toBe("2024-Q4");
        expect(formatDateAxis("2024-12-31", "monthly")).toBe("2024-12");
        expect(formatDateAxis("2024-12-31", "daily")).toBe("2024-12-31");
      });

      it("should handle dates with different years", () => {
        expect(formatDateAxis("2023-06-15", "yearly")).toBe("2023");
        expect(formatDateAxis("2024-06-15", "yearly")).toBe("2024");
        expect(formatDateAxis("2025-06-15", "yearly")).toBe("2025");
      });

      it("should handle ISO 8601 format with timezone", () => {
        expect(formatDateAxis("2024-06-15T00:00:00Z", "daily")).toBe(
          "2024-06-15",
        );
        expect(formatDateAxis("2024-06-15T12:30:45Z", "monthly")).toBe(
          "2024-06",
        );
      });
    });

    describe("interval type safety", () => {
      it("should accept all valid interval types", () => {
        const intervals: ChartInterval[] = [
          "yearly",
          "quarterly",
          "monthly",
          "weekly",
          "daily",
        ];

        intervals.forEach((interval) => {
          const result = formatDateAxis("2024-06-15", interval);
          expect(result).toBeDefined();
          expect(typeof result).toBe("string");
        });
      });
    });
  });
});

/**
 * A ledger date is a civil day, labeled the same in every browser zone
 * (w4/1028). Kiritimati skipped 1994-12-31 and Apia 2011-12-30; a local
 * midnight on either rolls into the next day.
 */
describe("formatDateAxis in zones that skipped a day", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it.each(["UTC", "Pacific/Kiritimati"])(
    "keeps 1994-12-31 in December, Q4 and 1994 in %s",
    (zone) => {
      process.env.TZ = zone;
      expect(formatDateAxis("1994-12-31", "monthly")).toBe("1994-12");
      expect(formatDateAxis("1994-12-31", "quarterly")).toBe("1994-Q4");
      expect(formatDateAxis("1994-12-31", "yearly")).toBe("1994");
      // Neighbours and a timestamp's date part, as before.
      expect(formatDateAxis("1994-11-30", "monthly")).toBe("1994-11");
      expect(formatDateAxis("1995-01-31", "monthly")).toBe("1995-01");
      expect(formatDateAxis("1994-12-31T23:00:00Z", "monthly")).toBe("1994-12");
    },
  );

  it.each(["UTC", "Pacific/Apia"])(
    "keeps the daily label 2011-12-30 in %s",
    (zone) => {
      process.env.TZ = zone;
      expect(
        ["2011-12-29", "2011-12-30", "2011-12-31"].map((day) =>
          formatDateAxis(day, "daily"),
        ),
      ).toEqual(["2011-12-29", "2011-12-30", "2011-12-31"]);
    },
  );

  it.each(["UTC", "Pacific/Apia", "Pacific/Kiritimati"])(
    "keeps ISO week-years and leap days in %s",
    (zone) => {
      process.env.TZ = zone;
      expect(formatDateAxis("2021-01-01", "weekly")).toBe("2020-W53");
      expect(formatDateAxis("2011-12-30", "weekly")).toBe("2011-W52");
      expect(formatDateAxis("2024-02-29", "daily")).toBe("2024-02-29");
    },
  );
});
