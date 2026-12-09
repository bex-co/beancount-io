import { Info } from "lucide-react";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { useTranslations } from "@/common/hooks/use-translations";

export function UnrootedAccountsNotice({
  accounts,
}: {
  accounts?: readonly string[] | null;
}) {
  const { t, i18n } = useTranslations();
  if (!accounts?.length) return null;

  // Isolate each account name from the direction of the notice and its list punctuation.
  const names = new Intl.ListFormat(i18n.language).format(
    accounts.map((account) => `\u2068${account}\u2069`),
  );
  return (
    <Alert>
      <Info aria-hidden="true" />
      <AlertDescription className="wrap-anywhere">
        {t("page.reports.unrootedAccounts", { accounts: names })}
      </AlertDescription>
    </Alert>
  );
}
