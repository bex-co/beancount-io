import { useId, type Ref } from "react";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { ApprovePaymentButton } from "./approve-payment-button";
import { planLabel } from "./plan-change-format";
import { planForPrice } from "./stripe-config";
import type { HeldChange } from "./use-held-change";
import { useMoneyFormat } from "./use-money-format";

/**
 * A plan change that the customer's bank has yet to approve: which plan, how
 * much, by when, and the way to Stripe's page for it.
 */
export function HeldChangePanel({
  change,
  refreshRef,
  onRefresh,
}: {
  change: HeldChange;
  refreshRef: Ref<HTMLButtonElement>;
  onRefresh: () => void;
}) {
  const { t, i18n } = useTranslations();
  const formatMoney = useMoneyFormat();
  const headingId = useId();
  const target = planForPrice(change.priceId);
  return (
    <section
      aria-labelledby={headingId}
      className="space-y-2 rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm dark:border-yellow-800 dark:bg-yellow-900/10"
      data-testid="held-change-panel"
    >
      <h3 id={headingId} className="font-semibold">
        {t("userSettings.planChangeTitle", {
          plan: target
            ? planLabel(t, target.tier, target.cycle)
            : t("userSettings.unknownPlan"),
        })}
      </h3>
      <p>{t("userSettings.planChangeRequiresAction")}</p>
      <p>
        {t("userSettings.heldChangeDeadline", {
          amount: formatMoney(change.amountDue, change.currency),
          // Stripe holds a change for less than a day, so the hour counts.
          date: new Intl.DateTimeFormat(i18n.language, {
            dateStyle: "medium",
            timeStyle: "short",
          }).format(new Date(change.expiresAt)),
        })}
      </p>
      <div className="flex flex-wrap gap-2 pt-1">
        {change.hostedInvoiceUrl && (
          <ApprovePaymentButton size="sm" url={change.hostedInvoiceUrl} />
        )}
        <Button
          size="sm"
          variant="outline"
          ref={refreshRef}
          onClick={onRefresh}
        >
          {t("userSettings.refresh")}
        </Button>
      </div>
    </section>
  );
}
