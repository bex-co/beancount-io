import { describe, expect, it } from "vitest";
import { formatDateAxis } from "@/common/lib/chart/chart";
import { CHART_INTERVALS } from "@/common/types/chart";
import {
  availableChartIntervals,
  END_OF_YEAR,
  fiscalPeriodStart,
  formatFiscalPeriod,
  type FiscalYearEnd,
} from "../fiscal-year";
import golden from "./fava-fiscal-periods.golden.json";

/**
 * Fava 1.31's own answers (`fava/util/date.py`): for each fiscal year end,
 * which of `fiscal_year` and `fiscal_quarter` `get_interval` accepts, and for
 * each date, `format_date` and `get_prev` of `FiscalYear(fye)` and
 * `FiscalQuarter(fye)`. Regenerate by running those calls on Fava 1.31 for
 * the year ends and dates listed here.
 */
const fye = (key: string): FiscalYearEnd => {
  const [month, day] = key.split("-").map(Number);
  return { month, day };
};

const civil = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return { year, month, day };
};

const iso = ({ year, month, day }: ReturnType<typeof civil>) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

type Row = [string, "fiscal_year" | "fiscal_quarter", string, string, string];

describe("availableChartIntervals", () => {
  it.each(Object.entries(golden.intervals))(
    "offers Fava's fiscal intervals for %s",
    (key, fiscal) => {
      const offered = availableChartIntervals(fye(key));
      expect(offered.filter((i) => i.startsWith("fiscal_"))).toEqual(fiscal);
      // Every calendar interval stays, in Fava's selector order.
      expect(offered).toEqual(
        CHART_INTERVALS.filter(
          (i) => !i.startsWith("fiscal_") || fiscal.includes(i),
        ),
      );
    },
  );

  it("offers only the calendar intervals without a ledger option", () => {
    expect(availableChartIntervals(undefined)).toEqual([
      "yearly",
      "quarterly",
      "monthly",
      "weekly",
      "daily",
    ]);
    expect(availableChartIntervals(null)).toEqual(
      availableChartIntervals(END_OF_YEAR),
    );
  });
});

describe.each(golden.periods as Row[])(
  "under %s, %s holding %s",
  (key, interval, date, label, start) => {
    it(`is labelled ${label}`, () => {
      expect(formatFiscalPeriod(civil(date), interval, fye(key))).toBe(label);
      // The chart axis and tooltips read the bucket's date the same way.
      expect(formatDateAxis(date, interval, fye(key))).toBe(label);
    });

    it(`starts on ${start}`, () => {
      expect(iso(fiscalPeriodStart(civil(date), interval, fye(key)))).toBe(
        start,
      );
    });
  },
);
