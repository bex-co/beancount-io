import { initConnection } from "expo-iap";
import { useToast } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";

/**
 * Opens one of the store's own sheets; a failure to open one says so instead
 * of leaving the tap without an answer.
 */
export function useStoreSheet() {
  const { t } = useTranslations();
  const toast = useToast();
  return async (open: () => Promise<unknown>) => {
    try {
      await initConnection();
      await open();
    } catch {
      toast.showToast({ message: t("planStoreActionFailed"), type: "error" });
    }
  };
}
