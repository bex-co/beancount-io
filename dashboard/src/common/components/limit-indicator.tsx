import { Badge } from "@/common/components/ui/badge";
import { AlertCircle, Crown } from "lucide-react";
import { Button } from "@/common/components/ui/button";
import { useTranslations } from "@/common/hooks/use-translations";
import { cn } from "@/common/lib/utils/utils";
import type { UserTier } from "@/common/hooks/use-user-limits";
import { UpgradePromptLink } from "@/common/components/upgrade-prompt-link";
import { getNextTier } from "@/common/lib/subscription/tier-config";
import { useHidesBilling } from "@/common/hooks/use-hides-billing";
import { formatNumber } from "@/common/lib/format/format-number";

interface LimitIndicatorProps {
  used: number;
  max: number;
  limitType: "ledgers" | "collaborators";
  /** The user's tier, which the parent already has; the prompt offers the next. */
  tier: UserTier;
  /** The limit is the ledger owner's, so this reader has nothing to buy. */
  ownedByOther?: boolean;
  variant?: "alert" | "badge";
}

const LIMIT_KEYS = {
  ledgers: {
    normal: "common.ledgersLimit",
    reached: "common.ledgersLimitReached",
    usage: "common.ledgersUsage",
  },
  collaborators: {
    normal: "common.collaboratorsLimit",
    reached: "common.collaboratorsLimitReached",
    usage: "common.collaboratorsUsage",
  },
} as const;

export function LimitIndicator({
  used,
  max,
  limitType,
  tier,
  ownedByOther = false,
  variant = "alert",
}: LimitIndicatorProps) {
  const {
    t,
    i18n: { language },
  } = useTranslations();
  const hidesBilling = useHidesBilling();

  // An unlimited allowance (-1) has no limit to show or reach (w4/313).
  if (max === -1) return null;

  const keys = LIMIT_KEYS[limitType];
  const usage = t(keys.usage, {
    count: max,
    used: formatNumber(used, true, language),
    max: formatNumber(max, true, language),
  });

  // Calculate usage percentage
  const percentage = (used / max) * 100;

  // Determine if we should show upgrade prompt
  const isNearLimit = percentage >= 70;
  const isAtLimit = used >= max;

  if (variant === "badge") {
    return (
      <Badge
        variant={percentage >= 90 ? "destructive" : "secondary"}
        className="font-normal"
      >
        {usage}
      </Badge>
    );
  }

  // Alert variant
  const titleKey = isAtLimit ? keys.reached : keys.normal;

  const Icon = isAtLimit ? Crown : AlertCircle;

  return (
    <div
      role="alert"
      className={cn(
        "relative w-full rounded-lg border px-4 py-3 text-sm mb-4 flex items-start gap-3",
        isAtLimit ? "text-destructive bg-card" : "bg-card text-card-foreground",
      )}
    >
      <Icon className="h-4 w-4 shrink-0 text-current" />
      <div className="flex-1 flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-0">
        <div className="flex-1 flex flex-col gap-0.5 min-w-0">
          <div className="font-medium tracking-tight">{t(titleKey)}</div>
          <div
            className={cn(
              "text-sm",
              isAtLimit ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {usage}
            {isNearLimit && !isAtLimit && ` - ${t("common.nearLimit")}`}
          </div>
        </div>
        {isNearLimit &&
          !hidesBilling &&
          (ownedByOther ? (
            <div className="text-sm text-muted-foreground">
              {t("common.ownerCanRaiseLimit")}
            </div>
          ) : (
            <Button variant="default" size="sm" asChild>
              <UpgradePromptLink
                surface={`${limitType}_limit`}
                plan={getNextTier(tier)}
              >
                {t("common.upgradeToUnlock")}
              </UpgradePromptLink>
            </Button>
          ))}
      </div>
    </div>
  );
}
