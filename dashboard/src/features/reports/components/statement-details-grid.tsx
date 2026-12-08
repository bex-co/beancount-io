import type { ReactNode } from "react";

export function StatementDetailsGrid({
  primary,
  secondary,
  summary,
}: {
  primary: ReactNode;
  secondary: ReactNode;
  summary: ReactNode;
}) {
  return (
    // The summary follows both detail sections in reading order. On wide
    // screens the first track takes the height of the primary card alone.
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:grid-rows-[max-content_1fr] lg:gap-y-0">
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">{primary}</div>
      <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        {secondary}
      </div>
      {summary != null && (
        <div className="min-w-0 lg:col-start-1 lg:row-start-2 lg:pt-4">
          {summary}
        </div>
      )}
    </div>
  );
}
