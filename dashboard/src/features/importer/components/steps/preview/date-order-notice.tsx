import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { formatLedgerDate } from "@/common/lib/format/ledger-date";
import { readBankDate } from "../../../utils/csv-validator";
import type { DateOrder } from "../../../types";

/**
 * No date in the file has a day over 12, so its day/month order was the app
 * language's. Name that order with one of the file's own dates written out,
 * so the reader can tell at a glance, and offer the other order (w5/1481).
 */
export function DateOrderNotice({
  order,
  example,
  onOrderChange,
}: {
  order: DateOrder;
  /** A date cell as the file wrote it that the two orders read differently. */
  example: string;
  onOrderChange: (order: DateOrder) => void;
}) {
  const { t, i18n } = useTranslations();
  const other: DateOrder = order === "dmy" ? "mdy" : "dmy";
  const iso = readBankDate(example, order);
  const date =
    formatLedgerDate(iso, i18n.language, { dateStyle: "long" }) ?? iso;

  return (
    <div className="mb-4 flex flex-col gap-3 rounded-lg border bg-muted/50 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p aria-live="polite">
        {t(
          order === "dmy"
            ? "importer.preview.dateOrder.dayFirst"
            : "importer.preview.dateOrder.monthFirst",
          { example, date },
        )}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0"
        onClick={() => onOrderChange(other)}
      >
        {t(
          other === "dmy"
            ? "importer.preview.dateOrder.readDayFirst"
            : "importer.preview.dateOrder.readMonthFirst",
        )}
      </Button>
    </div>
  );
}
