import { useTranslations } from "@/common/hooks/use-translations";

/**
 * Shown when the client scripts never arrive.
 *
 * Sign-in needs JavaScript to check a consent request and submit a form.
 * The notice itself renders without hydration.
 */
export function ScriptRequiredNotice() {
  const { t } = useTranslations();
  return (
    <noscript>
      <p className="text-sm text-destructive" role="alert">
        {t("auth.scriptRequired")}
      </p>
    </noscript>
  );
}
