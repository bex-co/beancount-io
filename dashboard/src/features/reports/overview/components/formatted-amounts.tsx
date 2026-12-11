import { useFormatNumber } from "@/common/hooks/use-format-number";
import { fractionDigitsOf } from "@/common/lib/format/format-number";
import { cn } from "@/common/lib/utils/utils";
import type { CurrencyAmount } from "../lib/overview-utils";

export function FormattedAmounts({
  amounts,
  showPositiveSign = false,
  quietUnit,
  className,
}: {
  amounts: CurrencyAmount[];
  showPositiveSign?: boolean;
  /**
   * The unit a total nearby already names: amounts in it show the figure
   * alone (still read with its unit), so a column of them is not six "USD".
   * Any other unit keeps its name.
   */
  quietUnit?: string;
  className?: string;
}) {
  const formatNumber = useFormatNumber();

  if (amounts.length === 0) {
    return <span className={cn("text-muted-foreground", className)}>—</span>;
  }

  return (
    <span translate="no" className={cn("space-y-0.5 tabular-nums", className)}>
      {amounts.map((amount) => {
        // The ledger's own decimal: exact, and a commodity keeps the digits
        // it was recorded with, so 4.00995 ETH is not 4.01 (w4/1015).
        const value = amount.exact ?? amount.value;
        const sign = showPositiveSign && amount.value > 0 ? "+" : "";
        const number = formatNumber(
          value,
          amount.currency,
          fractionDigitsOf(value),
        );
        const formatted = `${sign}${number}`;
        return (
          <span key={amount.currency} className="block whitespace-nowrap">
            {/* An element with one string can replace browser-translated text. */}
            {amount.currency === quietUnit ? (
              <>
                <span>{formatted}</span>
                <span className="sr-only">{` ${amount.currency}`}</span>
              </>
            ) : (
              `${formatted} ${amount.currency}`
            )}
          </span>
        );
      })}
    </span>
  );
}
