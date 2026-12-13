import type { ReactNode } from "react";
import { usePartSeparator } from "@/common/hooks/use-part-separator";

export function DescriptionParts({
  primary,
  detail,
  compact,
}: {
  primary: ReactNode;
  detail?: ReactNode;
  compact?: boolean;
}) {
  // A compact row's detail can open with an amount (a custom directive's
  // values): Persian's "، ", not a middle dot that read as its zero `۰`
  // beside the digits (w23-routine/391).
  const separator = usePartSeparator();
  if (compact) {
    return (
      <>
        {primary}
        {detail && (
          <>
            {separator}
            {detail}
          </>
        )}
      </>
    );
  }

  return (
    <div className="flex-1 overflow-hidden px-2">
      <div>{primary}</div>
      {detail && (
        <div className="text-sm break-words text-muted-foreground">
          {detail}
        </div>
      )}
    </div>
  );
}
