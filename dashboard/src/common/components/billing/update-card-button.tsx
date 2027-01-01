import { useImperativeHandle, type Ref } from "react";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { useSubscriptionPortal } from "@/features/user-settings/hooks/use-subscription-portal";

/** The failed-renewal banner's way to the card, on Stripe's billing portal. */
export function UpdateCardButton({
  clientId,
  stayRef,
}: {
  clientId: string;
  /** Gets what drops a redirect that is under way. */
  stayRef: Ref<() => void>;
}) {
  const { t } = useTranslations();
  const { handleManageBilling, loading, stay } = useSubscriptionPortal();
  useImperativeHandle(stayRef, () => stay, [stay]);

  return (
    <Button
      size="sm"
      disabled={loading}
      onClick={() => void handleManageBilling(clientId)}
    >
      {t("common.failedRenewalUpdate")}
    </Button>
  );
}
