import { useTranslations } from "@/common/hooks/use-translations";
import type en from "@/i18n/locales/en";

export function ConsentPageTitle({ titleKey }: { titleKey: keyof typeof en }) {
  const { t } = useTranslations();
  return (
    <title>
      {t("auth.oauthPageTitle", {
        step: t(titleKey),
        brand: "Beancount.io",
      })}
    </title>
  );
}
