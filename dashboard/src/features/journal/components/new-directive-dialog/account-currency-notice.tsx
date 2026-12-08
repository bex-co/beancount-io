import { useTranslations } from "@/common/hooks/use-translations";
import { cn } from "@/common/lib/utils/utils";

/**
 * The notice under a posting whose account refuses its currency
 * (`refusesCurrency`). It warns before Create; the reader may still send any
 * currency.
 */
export function AccountCurrencyNotice({
  id,
  account,
  allowed,
  currency,
  className,
}: {
  id: string;
  account: string;
  allowed: readonly string[];
  currency: string;
  className?: string;
}) {
  const { t, i18n } = useTranslations();
  const currencies = new Intl.ListFormat(i18n.language).format(allowed);
  return (
    <p
      id={id}
      role="status"
      className={cn("text-sm text-destructive", className)}
    >
      {t("journal.currencyNotAllowed", {
        account: account.trim(),
        currencies,
        currency: currency.trim(),
      })}
    </p>
  );
}
