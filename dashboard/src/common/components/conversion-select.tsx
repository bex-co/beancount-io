import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/common/components/ui/select.tsx";
import { useTranslations } from "@/common/hooks/use-translations.ts";
import type { ConversionOption } from "@/common/types/chart";

interface ConversionSelectProps {
  value: ConversionOption;
  onValueChange: (value: ConversionOption) => void;
  placeholder?: string;
  className?: string;
  /**
   * Every currency the selector offers to convert to, in display order —
   * the ledger's `conversion-currencies`, else its operating currencies.
   * Duplicates are shown once.
   */
  currencies?: readonly string[];
}

/**
 * Conversion selector component for choosing how to display financial data
 * Used across balance sheet, income statement, and account pages
 */
export function ConversionSelect({
  value,
  onValueChange,
  placeholder,
  className = "w-fit",
  currencies = ["USD"],
}: ConversionSelectProps) {
  const offered = [...new Set(currencies)];
  const { t } = useTranslations();
  const defaultPlaceholder =
    placeholder || t("component.conversionSelect.placeholder");

  return (
    <Select value={value} onValueChange={onValueChange}>
      {/* The trigger shows the selected value, so the placeholder never
          renders once a value exists and the control is left nameless. The
          same localized string names it. */}
      <SelectTrigger
        className={className}
        size="sm"
        aria-label={defaultPlaceholder}
      >
        <SelectValue placeholder={defaultPlaceholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="at_cost">
          {t("component.conversionSelect.atCost")}
        </SelectItem>
        <SelectItem value="at_value">
          {t("component.conversionSelect.atMarketValue")}
        </SelectItem>
        <SelectItem value="units">
          {t("component.conversionSelect.units")}
        </SelectItem>
        {offered.map((offeredCurrency) => (
          <SelectItem key={offeredCurrency} value={offeredCurrency}>
            {t("component.conversionSelect.convertedTo")} {offeredCurrency}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
