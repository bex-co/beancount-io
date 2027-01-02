import type { ComponentProps } from "react";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";

/**
 * Opens Stripe's page for a payment the bank must approve, in a new tab. Not a
 * link: whoever has its address can open that page, and Google Analytics may
 * report the address of a clicked link that leaves the site (w31-routine/705).
 */
export function ApprovePaymentButton({
  url,
  size,
}: { url: string } & Pick<ComponentProps<typeof Button>, "size">) {
  const { t } = useTranslations();
  return (
    <Button
      size={size}
      onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
    >
      {t("userSettings.planChangeApprovePayment")}
    </Button>
  );
}
