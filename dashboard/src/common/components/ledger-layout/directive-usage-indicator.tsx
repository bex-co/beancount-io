import { memo, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@apollo/client/react";
import { Gauge, HardDrive } from "lucide-react";
import {
  GetLedgerEntriesCountPerTypeDocument,
  GetLedgerSizeDocument,
} from "@/graphql/definitions.ts";
import { Button } from "@/common/components/ui/button.tsx";
import { useTranslations } from "@/common/hooks/use-translations.ts";
import { useUserLimits } from "@/common/hooks/use-user-limits.ts";
import { useIsLedgerOwner } from "@/common/hooks/use-is-ledger-owner.ts";
import { useHidesBilling } from "@/common/hooks/use-hides-billing";
import { cn } from "@/common/lib/utils/utils.ts";
import { UpgradePromptLink } from "@/common/components/upgrade-prompt-link";
import { useFormatCount } from "@/common/hooks/use-format-count";
import { useFormatLedgerSize } from "@/common/hooks/use-format-ledger-size";
import { KB } from "@/common/lib/format/format-ledger-size";
import { getNextTier } from "@/common/lib/subscription/tier-config";

/** A usage against its limit, and how close it is. */
type Usage = {
  used: number;
  max: number;
  percentage: number;
  isAtLimit: boolean;
  isNear: boolean;
};

function usageOf(used: number, max: number): Usage {
  const percentage = Math.min((used / max) * 100, 100);
  const isAtLimit = used >= max;
  // The prompt shows from 90%, before the write is actually blocked.
  const isNear = isAtLimit || percentage >= 90;
  return { used, max, percentage, isAtLimit, isNear };
}

/**
 * Usage card for the ledger sidebar footer: the open ledger's directives
 * against the account's free-tier limit (`maxDirectives`), and its size
 * against its owner's plan limit (`getLedgerSize`, w7/m10). Each row shows
 * only where its limit is finite and its figure has arrived; with neither,
 * the card renders nothing. An upgrade prompt shows once a usage reaches
 * 90%, before the write is actually blocked, not just at the wall.
 *
 * The directive row is the owner's alone: its limit is the reader's own plan,
 * which is the ledger's only for its owner. The size row's limit is the
 * owner's plan whoever reads it, so a collaborator sees it too, and at the
 * limit is told that only the owner can raise it, with nothing to buy.
 *
 * Hitting a limit is an upgrade nudge, not an error, so the whole component
 * stays in amber/muted tones — no destructive/red, which is reserved
 * elsewhere for actual failures (sync errors, invalid data).
 *
 * No collapsed/icon-only variant: the sidebar collapses to an icon rail, and
 * this usage card can't shrink to that width, so its wrapper in
 * `ledger-sidebar.tsx` hides it (`rail:hidden`) when
 * collapsed rather than rendering a cramped partial state here.
 */
export const DirectiveUsageIndicator = memo(
  ({ ledgerId }: { ledgerId: string }) => {
    // Mounted from the first effect, not the first render. Until hydrated the
    // sidebar renders its desktop version even on a phone, then swaps it for
    // the closed mobile sheet in the same effect pass; mounted at once, these
    // reads started and were cancelled on every phone load. The card shows
    // nothing until its figures arrive either way.
    const [mounted, setMounted] = useState(false);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Intentional for hydration tracking: the same effect pass as the sidebar's own switch, which useHydrated's earlier re-render would precede
    useEffect(() => setMounted(true), []);
    return mounted ? <LedgerUsage ledgerId={ledgerId} /> : null;
  },
);

DirectiveUsageIndicator.displayName = "DirectiveUsageIndicator";

function LedgerUsage({ ledgerId }: { ledgerId: string }) {
  const { t } = useTranslations();
  const hidesBilling = useHidesBilling();
  const { limits, tier } = useUserLimits();
  const isOwner = useIsLedgerOwner();
  const formatCount = useFormatCount();
  const formatSize = useFormatLedgerSize();

  const entries = useQuery(GetLedgerEntriesCountPerTypeDocument, {
    variables: { ledgerId },
    skip: !ledgerId || !isOwner,
  });
  const size = useQuery(GetLedgerSizeDocument, {
    variables: { ledgerId },
    skip: !ledgerId,
  });

  // Wait for a real count before showing the row — `max` alone (from
  // useUserLimits, usually already cached) resolves well before this
  // ledger-scoped query does, so gating on `max` alone would flash a fake
  // "0 / max" for a moment before the real count arrives.
  const max = limits?.maxDirectives;
  const entriesByType = entries.data?.getLedgerEntriesCountPerType;
  const directives =
    isOwner && max != null && max >= 0 && !entries.loading && entriesByType
      ? usageOf(
          entriesByType.reduce((sum, entry) => sum + entry.number, 0),
          max,
        )
      : null;

  // A failed or unknown reading hides the size row alone; -1 is unlimited.
  const bytes = size.data?.getLedgerSize.bytes;
  const limitKb = size.data?.getLedgerSize.maxRepoSizeKb;
  const ledgerSize =
    bytes != null && bytes >= 0 && limitKb != null && limitKb > 0
      ? usageOf(bytes, limitKb * KB)
      : null;

  if (!directives && !ledgerSize) return null;

  return (
    <div className="p-2">
      <div className="flex flex-col gap-2 rounded-lg bg-sidebar-accent p-3">
        {directives && (
          <UsageRow
            icon={Gauge}
            label={t("common.directives")}
            labelClassName="capitalize"
            value={`${formatCount(directives.used)} / ${formatCount(directives.max)}`}
            usage={directives}
          />
        )}
        {ledgerSize && (
          <UsageRow
            icon={HardDrive}
            label={t("common.ledgerSize")}
            value={t("common.ledgerSizeUsage", {
              // A size rounds away from its limit (`SizeRounding`).
              used: formatSize(
                ledgerSize.used,
                ledgerSize.isAtLimit ? "up" : "down",
              ),
              limit: formatSize(ledgerSize.max),
            })}
            usage={ledgerSize}
          />
        )}
        {directives?.isNear && !hidesBilling ? (
          <UpgradePrompt
            note={t(
              directives.isAtLimit
                ? "common.directivesLimitReached"
                : "common.directivesLimitApproaching",
            )}
          >
            <UpgradePromptLink
              surface="directive_usage"
              plan={getNextTier(tier)}
            >
              {t("common.upgradeToPro")}
            </UpgradePromptLink>
          </UpgradePrompt>
        ) : ledgerSize?.isNear ? (
          isOwner ? (
            <UpgradePrompt
              note={t(
                ledgerSize.isAtLimit
                  ? "common.ledgerSizeLimitReached"
                  : "common.ledgerSizeLimitApproaching",
              )}
            >
              {!hidesBilling && (
                <UpgradePromptLink
                  surface="ledger_size"
                  plan={getNextTier(tier)}
                >
                  {t("common.upgradeForSpace")}
                </UpgradePromptLink>
              )}
            </UpgradePrompt>
          ) : (
            <span className="pt-0.5 text-xs text-muted-foreground">
              {t("common.ownerLedgerSizeLimit", {
                limit: formatSize(ledgerSize.max),
              })}
            </span>
          )
        ) : null}
      </div>
    </div>
  );
}

function UsageRow({
  icon: Icon,
  label,
  labelClassName,
  value,
  usage,
}: {
  icon: typeof Gauge;
  label: string;
  labelClassName?: string;
  value: string;
  usage: Usage;
}) {
  // Amber from 80%: a color-only threshold, below the prompt's.
  const barColor = usage.percentage >= 80 ? "bg-amber-500" : "bg-primary";
  return (
    <div className="flex flex-col gap-2">
      {/* Neither half breaks mid-phrase: a value too long for the row
          moves under its label, still at the end. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
        <span
          className={cn(
            "flex items-center gap-1.5 text-sm font-medium whitespace-nowrap",
            labelClassName,
          )}
        >
          <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          {label}
        </span>
        <span className="ms-auto text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          {value}
        </span>
      </div>
      <div className="h-1 w-full rounded-full bg-sidebar-border">
        <div
          className={cn("h-full rounded-full transition-all", barColor)}
          style={{ width: `${usage.percentage}%` }}
        />
      </div>
    </div>
  );
}

/** The owner's note at a limit, above the upgrade button when there is one. */
function UpgradePrompt({
  note,
  children,
}: {
  note: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5 pt-0.5">
      <span className="text-xs text-muted-foreground">{note}</span>
      {children && (
        <Button variant="default" size="sm" asChild className="w-full">
          {children}
        </Button>
      )}
    </div>
  );
}
