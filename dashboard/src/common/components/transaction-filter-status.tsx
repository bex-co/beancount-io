import { useFormatCount } from "@/common/hooks/use-format-count";
import { useTranslations } from "@/common/hooks/use-translations";

export function TransactionFilterStatus({
  shown,
  total,
  emptyMessage,
}: {
  shown: number;
  total: number;
  emptyMessage?: string;
}) {
  const { t } = useTranslations();
  const formatCount = useFormatCount();

  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true">
      <p>
        {t("common.filteredTransactions", {
          shown: formatCount(shown),
          count: total,
        })}
      </p>
      {shown === 0 && emptyMessage && <p>{emptyMessage}</p>}
    </div>
  );
}
