import { ReportErrorState } from "@/common/components/state-components";
import { useTranslations } from "@/common/hooks/use-translations";

export function RouteChunkError() {
  const { t } = useTranslations();
  return (
    <ReportErrorState
      className="p-4"
      message={t("common.errors.network")}
      // Browsers can remember a failed import for the lifetime of the document.
      onRetry={() => {
        if (navigator.onLine !== false) window.location.reload();
      }}
    />
  );
}
