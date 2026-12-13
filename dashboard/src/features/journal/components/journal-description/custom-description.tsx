import { Fragment } from "react";
import type { JournalCustom } from "@/common/types/journal";
import { LedgerAmount } from "@/common/components/ledger-amount";
import { usePartSeparator } from "@/common/hooks/use-part-separator";
import { readCustomValue } from "@/features/journal/lib/custom-value";
import { DescriptionParts } from "./description-parts";

interface CustomDescriptionProps {
  directive: JournalCustom;
  compact?: boolean;
}

function BudgetDescription({ directive, compact }: CustomDescriptionProps) {
  // Before the amount: Persian's "، ", not a middle dot that read as its zero
  // `۰` beside the amount's digits (w23-routine/391).
  const separator = usePartSeparator();
  const [account, interval, amount] = directive.values as [
    string,
    string,
    { number: string; currency: string } | undefined,
  ];
  return (
    <DescriptionParts
      compact={compact}
      primary={<span className="font-mono text-sm break-all">{account}</span>}
      detail={
        (interval || amount) && (
          <span className={compact ? undefined : "inline-flex gap-2"}>
            {interval && <span>{interval}</span>}
            {compact && interval && amount && separator}
            {amount && <LedgerAmount {...amount} className="font-mono" />}
          </span>
        )
      }
    />
  );
}

export function CustomDescription({
  directive,
  compact,
}: CustomDescriptionProps) {
  if (directive.type === "budget") {
    return <BudgetDescription directive={directive} compact={compact} />;
  }
  const values = directive.values
    .map(readCustomValue)
    .filter((value) => value !== null);
  return (
    <DescriptionParts
      compact={compact}
      primary={<span className="font-medium">{directive.type}</span>}
      detail={
        values.length > 0 && (
          <span>
            {values.map((value, index) => (
              <Fragment key={index}>
                {index > 0 && " "}
                {typeof value === "string" ? (
                  value
                ) : (
                  <LedgerAmount {...value} className="font-mono" />
                )}
              </Fragment>
            ))}
          </span>
        )
      }
    />
  );
}
