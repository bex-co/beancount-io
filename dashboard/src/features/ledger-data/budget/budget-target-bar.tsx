import { useFormatPercent } from "@/common/hooks/use-format-percent";
import { cn } from "@/common/lib/utils/utils";
import type { BudgetVarianceStatus } from "./budget-snapshot";

/** The track's full width, as a share of target: room to show how far over. */
const SCALE = 150;

/**
 * How far the actual has come against its target, on one scale for every
 * budget: the track runs to 150% of target with the target marked, so 121%
 * and 109% read differently, and the share is written beside it.
 */
export function BudgetTargetBar({
  percent,
  status,
  favorable,
  className,
}: {
  percent: number | null;
  status: BudgetVarianceStatus | null;
  favorable: boolean;
  className?: string;
}) {
  // "100%" only on target and "0%" only for nothing: $10.00 of $9.96 reads
  // "101%" beside Above target, $10 of $2,500 "<1%" (w23-routine/372).
  const formatPercent = useFormatPercent();
  const share = percent === null ? null : formatPercent(percent / 100, 0);
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
        {percent !== null && (
          <div
            className={cn(
              "h-full rounded-full",
              status === "progress"
                ? "bg-muted-foreground/50"
                : favorable
                  ? "bg-emerald-600"
                  : "bg-destructive",
            )}
            style={{ width: `${(Math.min(percent, SCALE) / SCALE) * 100}%` }}
          />
        )}
        {/* The target itself. */}
        <span
          aria-hidden="true"
          className="absolute top-0 h-full w-0.5 bg-foreground/70"
          style={{ insetInlineStart: `${(100 / SCALE) * 100}%` }}
        />
      </div>
      {share !== null && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {share}
        </span>
      )}
    </div>
  );
}
