import { useTranslations } from "@/common/hooks/use-translations";
import { formatLedgerDate } from "@/common/lib/format/ledger-date";
import type { BudgetNoTargetReason } from "./budget-snapshot";

/** Why a period has no target: its first one comes later, or the budget ended at its account's close. */
export function BudgetNoTarget({ reason }: { reason: BudgetNoTargetReason }) {
  const { t, i18n } = useTranslations();
  const date =
    formatLedgerDate(reason.date, i18n.language, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }) ?? reason.date;
  return (
    <p className="text-xs leading-4 text-muted-foreground">
      {reason.ended
        ? t("page.budget.budgetEndedAtClose", { date })
        : t("page.budget.budgetNoTargetYet", { date })}
    </p>
  );
}
