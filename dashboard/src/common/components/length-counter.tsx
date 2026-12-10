import { useFormatCount } from "@/common/hooks/use-format-count";
import { cn } from "@/common/lib/utils/utils";

/** How close to the limit the count appears. */
const NEAR = 0.9;

/**
 * Shows the count and limit when the text is close to the cap. The form
 * retains over-limit text so the reader can shorten it before saving.
 */
export function LengthCounter({
  length,
  max,
}: {
  length: number;
  max: number;
}) {
  return length < max * NEAR ? null : <Count length={length} max={max} />;
}

function Count({ length, max }: { length: number; max: number }) {
  const formatCount = useFormatCount();
  return (
    <p
      dir="ltr"
      className={cn(
        "text-xs tabular-nums text-end",
        length > max ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {formatCount(length)} / {formatCount(max)}
    </p>
  );
}
