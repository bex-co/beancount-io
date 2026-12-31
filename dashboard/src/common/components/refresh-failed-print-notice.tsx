import { useTranslations } from "@/common/hooks/use-translations";

/**
 * The line at the top of a printout whose figures could not be refreshed. On
 * screen the toast of `useRefreshFailedToast` says so, which is not printed.
 */
export function RefreshFailedPrintNotice() {
  const { t } = useTranslations();
  return (
    <p className="mb-4 hidden text-sm font-medium in-data-refresh-failed:print:block">
      {t("common.printoutOutOfDate")}
    </p>
  );
}
