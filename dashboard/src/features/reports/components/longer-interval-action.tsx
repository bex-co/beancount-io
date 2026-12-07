import { ClientOnly } from "@tanstack/react-router";
import { IntervalSelect } from "@/common/components/interval-select";
import { isTooManyIntervalsError } from "@/common/lib/errors/error-message";
import type { ChartInterval } from "@/common/types/chart";

/**
 * The way out of a report the ledger refused for spanning too many intervals
 * (w31-routine/394). The refusal unmounts the report and the interval selector with
 * it, and sending the same read again is refused again, so the error view
 * offers that selector in place of Try Again: the message tells the reader to
 * pick a longer interval, and this is where they pick it. Renders nothing for
 * any other failure.
 */
export function LongerIntervalAction({
  failure,
  value,
  onValueChange,
}: {
  failure: unknown;
  value: ChartInterval;
  onValueChange: (value: ChartInterval) => void;
}) {
  if (!isTooManyIntervalsError(failure)) return null;
  return (
    <ClientOnly fallback={<div className="h-8" aria-hidden="true" />}>
      <div className="flex justify-center">
        <IntervalSelect value={value} onValueChange={onValueChange} />
      </div>
    </ClientOnly>
  );
}
