import { useTranslations } from "@/common/hooks/use-translations";

/**
 * The line at the top of a printout whose figures may be old. On screen a
 * toast or the header says so, and neither is printed.
 * `use-out-of-date-notice.ts` decides when, as for files.
 */
export function RefreshFailedPrintNotice() {
  const { t } = useTranslations();
  return (
    <p className="mb-4 hidden text-sm font-medium in-data-refresh-failed:print:block">
      {t("common.printoutOutOfDate")}
    </p>
  );
}
