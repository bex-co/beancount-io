import { Info } from "lucide-react";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { useTranslations } from "@/common/hooks/use-translations";
import { unrootedAccountsNotice } from "../lib/unrooted-accounts";

export function UnrootedAccountsNotice({
  accounts,
}: {
  accounts?: readonly string[] | null;
}) {
  const { t, i18n } = useTranslations();
  if (!accounts?.length) return null;
  const notice = unrootedAccountsNotice(accounts, i18n.language, t);
  return (
    <Alert>
      <Info aria-hidden="true" />
      <AlertDescription className="wrap-anywhere">{notice}</AlertDescription>
    </Alert>
  );
}
