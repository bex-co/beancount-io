import type { JournalPrice } from "@/common/types/journal";
import { LedgerAmount } from "@/common/components/ledger-amount";
import { formatDerivedDecimal } from "@/common/lib/format/format-derived-decimal";
import { DescriptionParts } from "./description-parts";

interface PriceDescriptionProps {
  directive: JournalPrice;
  compact?: boolean;
}

export function PriceDescription({
  directive,
  compact,
}: PriceDescriptionProps) {
  return (
    <DescriptionParts
      compact={compact}
      primary={
        <LedgerAmount
          number={formatDerivedDecimal(
            directive.amount.number,
            directive.amount.currency,
          )}
          currency={`${directive.amount.currency}/${directive.currency}`}
          className="font-mono text-sm whitespace-nowrap"
        />
      }
    />
  );
}
