import { useHydrated } from "@tanstack/react-router";
import { UpgradePromptLink } from "@/common/components/upgrade-prompt-link";
import { useTranslations } from "@/common/hooks/use-translations";
import { getNextTier } from "@/common/lib/subscription/tier-config";

export function ApiKeyUpgradeLink() {
  const { t } = useTranslations();
  const hydrated = useHydrated();
  // App sessions can be identified only once the browser reads the marker.
  if (!hydrated) return null;

  return (
    <UpgradePromptLink
      surface="personal_access_tokens"
      plan={getNextTier("FREE")}
      className="font-medium underline underline-offset-4"
    >
      {t("common.upgradeToUnlock")}
    </UpgradePromptLink>
  );
}
