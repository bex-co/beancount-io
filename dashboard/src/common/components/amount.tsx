import type { ReactNode } from "react";
import { cn } from "@/common/lib/utils/utils";

/** Keep the sign, number, and unit in their source order inside RTL layouts. */
export function Amount({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <bdi
      dir="ltr"
      translate="no"
      className={cn("[unicode-bidi:isolate]", className)}
    >
      {children}
    </bdi>
  );
}

/** The class can move the currency off the figure's line on a phone. */
export function AmountCurrency({
  currency,
  className,
}: {
  currency: string;
  className?: string;
}) {
  if (!className) return ` ${currency}`;

  return (
    <>
      {/* Keep the separator in native copy when the unit is off the line. */}
      <span className="whitespace-pre max-sm:text-[0px]"> </span>
      <span className={className}>{currency}</span>
    </>
  );
}
