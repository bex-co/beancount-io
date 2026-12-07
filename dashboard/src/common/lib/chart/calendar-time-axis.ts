import { formatDateISO } from "@/common/lib/format/format-date-iso";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A ledger date as the UTC midnight that starts it, or `null` when it is not
 * one. Plotted with the option's `useUTC`, a day the browser's zone skipped
 * still sits at its own date.
 */
export function ledgerDateToUtcMs(value: string): number | null {
  const date = formatDateISO(value);
  return date === null ? null : Date.parse(`${date}T00:00:00.000Z`);
}

/**
 * An x-axis on which ledger dates are time: each point sits at its date and a
 * gap is as wide as the days in it (w5/1188, w5/1216). Use it with
 * `useUTC: true` on the option and x values from `ledgerDateToUtcMs`. Ticks
 * never fall between days, and the axis pointer names the day it rests on.
 */
export function calendarTimeAxis() {
  return {
    type: "time" as const,
    minInterval: DAY_MS,
    axisPointer: {
      label: {
        formatter: ({ value }: { value: unknown }) =>
          typeof value === "number" && Number.isFinite(value)
            ? new Date(value).toISOString().slice(0, 10)
            : String(value),
      },
    },
  };
}
