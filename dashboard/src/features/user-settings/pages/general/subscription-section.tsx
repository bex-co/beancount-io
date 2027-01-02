import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type Ref,
  type RefObject,
} from "react";
import { CreditCard, Loader2, AlertCircle } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/common/components/ui/card";
import { Separator } from "@/common/components/ui/separator";
import { ReadErrorAction } from "@/common/components/read-error-action";
import { useTranslations } from "@/common/hooks/use-translations";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { useUserLimits } from "@/common/hooks/use-user-limits";
import { useAiCfoUsage } from "@/common/hooks/use-ai-cfo-usage";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { refetchAll, useReadFailure } from "@/common/hooks/use-read-failure";
import { useDeploymentInfo } from "@/common/hooks/use-deployment-info";
import { useCreateSubscriptionSession } from "@/features/user-settings/hooks/use-create-subscription-session";
import {
  isBilledByStore,
  isStoreSource,
  useSubscriptionStatus,
} from "@/features/user-settings/hooks/use-subscription-status";
import { useSubscriptionPortal } from "@/features/user-settings/hooks/use-subscription-portal";
import { useStripeRedirect } from "@/features/user-settings/hooks/use-stripe-redirect";
import { useSubscriptionCancel } from "@/features/user-settings/hooks/use-subscription-cancel";
import { useSubscriptionResume } from "@/features/user-settings/hooks/use-subscription-resume";
import {
  cyclePrice,
  LEGACY_PRICE_IDS,
  stripePlanConfig,
  type BillingCycle,
} from "./stripe-config";
import {
  getTierInfo,
  planLabelKey,
  getUpgradeTiers,
  tierInfoByKey,
} from "@/common/lib/subscription/tier-config";
import {
  useAllTierQuotas,
  type TierQuota,
} from "@/common/hooks/use-all-tier-quotas";
import { CurrentPlanBanner } from "./subscription-plan-banner";
import { describeTierQuota } from "./tier-quota-summary";
import { CheckoutConfirmation } from "./checkout-confirmation";
import { useCheckoutConfirmation } from "./use-checkout-confirmation";
import { useBillingDateFormat, useMoneyFormat } from "./use-money-format";
import { useFormatCount } from "@/common/hooks/use-format-count";
import { useFormatLedgerSize } from "@/common/hooks/use-format-ledger-size";
import { usePartSeparator } from "@/common/hooks/use-part-separator";
import {
  rememberReturnPath,
  takeReturnPath,
} from "@/features/user-settings/lib/billing-return";
import { celebrate } from "@/features/user-settings/lib/celebrate";
import { announcePlanLanded } from "@/features/user-settings/lib/plan-landed";
import {
  claimCelebration,
  isFreshCheckoutInvoice,
  recordPurchase,
} from "@/features/user-settings/lib/purchase";
import { CheckoutReturnTo } from "@/graphql/definitions";
import { UsageOverview } from "./subscription-usage-overview";
import { PlanPicker } from "./subscription-plan-picker";
import { PayYearlyOffer } from "./subscription-pay-yearly";
import { PlanChangeSheet, type PlanChangeTarget } from "./plan-change-sheet";
import { CancelSheet } from "./cancel-sheet";
import { ScheduledPanel } from "./scheduled-panel";
import { HeldChangePanel } from "./held-change-panel";
import { useHeldChange } from "./use-held-change";
import { useKeepCurrentPlan } from "@/features/user-settings/hooks/use-keep-current-plan";
import { planValue } from "@/common/lib/subscription/plan-change";
import { track, type CancelReason } from "@/common/analytics";
import type { PlanInterval } from "@/common/lib/subscription/plan-change";
import { BillingSection } from "./subscription-billing-section";
import { ResumeSubscriptionDialog } from "./subscription-dialogs";
import { isPendingCancellation } from "./subscription-state";

function SubscriptionSkeleton() {
  return (
    <div className="flex items-center justify-center py-8">
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
    </div>
  );
}

function SubscriptionError({
  message,
  ...retry
}: { message: string } & Pick<
  ComponentProps<typeof ReadErrorAction>,
  "error" | "onRetry" | "retrying"
>) {
  return (
    <div className="flex items-center justify-center py-8">
      <div className="text-center">
        <AlertCircle className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
        <p className="text-sm text-muted-foreground">{message}</p>
        <ReadErrorAction {...retry} className="mt-3" />
      </div>
    </div>
  );
}

function SubscriptionHeader({
  t,
  titleRef,
}: {
  t: (key: string) => string;
  titleRef: Ref<HTMLHeadingElement>;
}) {
  return (
    <CardHeader>
      <div className="flex items-center gap-2">
        <CreditCard className="h-5 w-5" />
        <CardTitle>
          <h2 ref={titleRef} tabIndex={-1}>
            {t("userSettings.subscription")}
          </h2>
        </CardTitle>
      </div>
      <CardDescription>{t("userSettings.manageSubscription")}</CardDescription>
    </CardHeader>
  );
}

export function SubscriptionSection({
  checkoutReturned = false,
  returnTo,
  onCheckoutDismiss,
  initialTarget = null,
  onSheetClose,
}: {
  /** A deep link's plan and cycle: the change sheet opens on it. */
  initialTarget?: PlanChangeTarget | null;
  /** The sheet closed; a deep link's plan should leave the URL. */
  onSheetClose?: () => void;
  /** Stripe Checkout just returned here with `checkout=success`. */
  checkoutReturned?: boolean;
  /** Where the purchase began, a safe same-origin path, offered back after. */
  returnTo?: string;
  onCheckoutDismiss?: () => void;
} = {}) {
  const { t } = useTranslations();
  const {
    tier,
    limits,
    isLoading: limitsLoading,
    error: limitsError,
    refetch: refetchUserLimits,
  } = useUserLimits();
  const {
    usage: aiCfoUsage,
    aiCfoTokensUsed,
    aiCfoTokensMax,
    isLoading: aiCfoLoading,
    error: aiCfoError,
    refetch: refetchAiCfoUsage,
  } = useAiCfoUsage();
  // Usage is unknown only while no read has succeeded: a failed refresh
  // keeps the counts an earlier read returned (w4/312).
  const aiCfoRetry = useQueryRetry(aiCfoError, refetchAiCfoUsage);
  const { selfHost } = useDeploymentInfo();
  const aiUsageUnavailable =
    !aiCfoUsage && aiCfoRetry.failure
      ? { retrying: aiCfoRetry.retrying, onRetry: aiCfoRetry.retry }
      : null;
  const { quotas: tierQuotas, isLoading: quotasLoading } = useAllTierQuotas();

  const {
    loading: subscriptionLoading,
    error: subscriptionError,
    refetch: refetchSubscription,
    hasActiveStripeSubscription,
    renewalDate,
    subscriptions,
    planBilling,
    hasDeferredSubscription,
  } = useSubscriptionStatus();
  // A failed refresh keeps the plan, and the shared toast says that it is old.
  const planReads = [
    {
      data: limits,
      loading: limitsLoading,
      error: limitsError,
      refetch: refetchUserLimits,
    },
    {
      data: subscriptions,
      loading: subscriptionLoading,
      error: subscriptionError,
      refetch: refetchSubscription,
    },
  ];
  const usageReads = [
    {
      data: aiCfoUsage,
      loading: aiCfoLoading,
      error: aiCfoError,
      refetch: refetchAiCfoUsage,
    },
  ];
  const planRead = useReadFailure(planReads, { optional: usageReads });

  // A store renews the plan, so Stripe can sell nothing over it (ADR 001 D5).
  // An existing Stripe subscription keeps its cancel: that account pays twice.
  const billedByStore = isBilledByStore(planBilling);
  // A contract arranged with us: the tab is read-only, and the plan card's
  // "Contact us" is the way to change it (D14). No change, checkout or cancel.
  const enterprise = tier === "ENTERPRISE";
  // Nothing more to sell: a store renews, a plan waits to start, or a
  // contract covers the account.
  const noStripeSale = billedByStore || hasDeferredSubscription || enterprise;
  // A Stripe plan the account holds, paid or waiting to start.
  const holdsStripePlan =
    hasActiveStripeSubscription || hasDeferredSubscription;

  const portal = useSubscriptionPortal();
  const checkout = useStripeRedirect();
  const {
    loading: cancelLoading,
    cancelTarget,
    openCancelSheet,
    closeCancelSheet,
    handleCancelConfirm,
  } = useSubscriptionCancel(refetchSubscription);
  const {
    loading: resumeLoading,
    showResumeDialog,
    setShowResumeDialog,
    selectedResumeSubscription,
    handleResumeClick,
    handleResumeConfirm,
  } = useSubscriptionResume(refetchSubscription);

  const { createSubscriptionSession, loading: checkoutLoading } =
    useCreateSubscriptionSession();
  const [sheetTarget, setSheetTarget] = useState<PlanChangeTarget | null>(
    initialTarget,
  );
  // The bank is asked to approve a payment, with the sheet out of the way.
  const [approving, setApproving] = useState(false);
  // The price of a change that the sheet saw take effect.
  const [landedPriceId, setLandedPriceId] = useState<string | null>(null);
  const planOpener = useRef<HTMLButtonElement | null>(null);
  const cancelOpener = useRef<HTMLButtonElement | null>(null);
  const resumeOpener = useRef<HTMLButtonElement | null>(null);
  const scheduledAction = useRef<HTMLButtonElement | null>(null);
  const heldRefresh = useRef<HTMLButtonElement | null>(null);
  const subscriptionTitle = useRef<HTMLHeadingElement | null>(null);

  const upgradeTiers = useMemo(() => getUpgradeTiers(tier), [tier]);

  const quotaByUserTier = useMemo(() => {
    const map: Record<string, TierQuota> = {};
    for (const q of tierQuotas ?? []) {
      map[q.tier] = q;
    }
    return map;
  }, [tierQuotas]);

  const startCheckout = (target: PlanChangeTarget) => {
    track("checkout_started", {
      surface: target.surface,
      target_tier: tierInfoByKey(target.tier).userTier,
    });
    return checkout.redirect({
      createSession: async () => {
        const response = await createSubscriptionSession({
          variables: {
            clientId: stripePlanConfig.clientId,
            priceId: cyclePrice(target.tier, target.cycle).priceId,
            returnTo: CheckoutReturnTo.Billing,
          },
        });
        return response.data?.createSubscriptionSession;
      },
      failure: t("userSettings.failedToCreateCheckoutSession"),
      onLeave: () => rememberReturnPath(returnTo),
    });
  };

  const currentSubscription = hasActiveStripeSubscription
    ? (subscriptions?.find(
        (subscription) =>
          subscription.status === "active" ||
          (subscription.status === "past_due" &&
            subscription.nextPaymentAttempt),
      ) ?? subscriptions?.[0])
    : undefined;
  const currentPrice = currentSubscription?.items[0]?.price;
  // What the renewal charges: a discount can make it less than the price's
  // list amount, down to $0 (w1/183).
  const renewalAmount =
    currentSubscription?.nextChargeAmount ?? currentPrice?.amount ?? 0;
  const currentInterval: PlanInterval | null =
    currentPrice?.interval === "year"
      ? "year"
      : currentPrice?.interval === "month"
        ? "month"
        : null;
  const currentTierKey = getTierInfo(tier)?.key ?? null;
  const currentCycle: BillingCycle | null =
    currentInterval === "year"
      ? "yearly"
      : currentInterval === "month"
        ? "monthly"
        : null;
  const currentPlanValue = planValue(tier, currentCycle);

  const { keepCurrent, loading: keepingCurrent } =
    useKeepCurrentPlan(refetchSubscription);
  const formatDate = useBillingDateFormat();

  const openPlanSheet = (
    target: PlanChangeTarget,
    opener: HTMLButtonElement | null,
  ) => {
    planOpener.current = opener;
    setLandedPriceId(null);
    setSheetTarget(target);
  };

  const handleCancelClick = (
    subscription: NonNullable<typeof currentSubscription>,
    opener: HTMLButtonElement,
  ) => {
    cancelOpener.current = opener;
    track("cancel_started", { from: currentPlanValue });
    openCancelSheet({
      id: subscription.id,
      clientId: subscription.clientId,
      endsAt: subscription.currentPeriodEnd,
    });
  };

  const restoreDialogFocus = (
    event: Event,
    opener: HTMLButtonElement | null,
  ) => {
    // The alternative sheet or a bank approval prompt may already have focus.
    if (document.activeElement !== document.body) {
      event.preventDefault();
      return;
    }
    const action = scheduledAction.current;
    restoreFocusOnDialogClose(
      event,
      opener?.disabled ? null : opener,
      action && !action.disabled ? action : subscriptionTitle.current,
    );
  };

  const isLoading =
    limitsLoading ||
    subscriptionLoading ||
    (aiCfoLoading && !aiUsageUnavailable) ||
    quotasLoading;

  // "Keep current" is disabled while it runs, and gone once it has worked. The
  // held change's "Refresh" is away while the plan is read, and gone with the
  // change. Focus waits on the section's title, and goes back if the button is
  // still there.
  const focusReturnsTo = useRef<RefObject<HTMLButtonElement | null>>(null);
  const parkFocus = (button: RefObject<HTMLButtonElement | null>) => {
    focusReturnsTo.current = button;
    subscriptionTitle.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const button = focusReturnsTo.current;
    if (isLoading || keepingCurrent || !button) return;
    focusReturnsTo.current = null;
    if (document.activeElement === subscriptionTitle.current)
      button.current?.focus();
  }, [isLoading, keepingCurrent]);

  // A read that fails reports itself.
  const refreshPlan = () =>
    void refetchAll([...planReads, ...usageReads]).catch(() => {});
  const refreshHeldChange = () => {
    const panel = heldRefresh.current?.closest("section");
    if (panel?.contains(document.activeElement)) parkFocus(heldRefresh);
    refreshPlan();
  };

  const formatMoney = useMoneyFormat();
  const formatCount = useFormatCount();
  const formatSize = useFormatLedgerSize();
  const separator = usePartSeparator();
  const [checkoutReturnPath] = useState(() =>
    checkoutReturned ? takeReturnPath() : null,
  );
  const confirmation = useCheckoutConfirmation(
    checkoutReturned,
    holdsStripePlan,
    () => {
      void refetchSubscription();
      void refetchUserLimits();
    },
  );
  // Checkout's first invoice, counted and celebrated once it is confirmed,
  // whatever it charged.
  const latestInvoice = currentSubscription?.latestInvoice;
  const checkoutInvoice =
    checkoutReturned &&
    confirmation === "done" &&
    latestInvoice?.billingReason === "subscription_create" &&
    isFreshCheckoutInvoice(latestInvoice.created)
      ? latestInvoice
      : null;
  const heldChange = useHeldChange(
    billedByStore || enterprise ? undefined : currentSubscription,
    {
      sheetOpen: sheetTarget !== null,
      landedPriceId,
      onApproved: (priceId) => {
        const invoice =
          latestInvoice?.billingReason === "subscription_update"
            ? latestInvoice
            : null;
        announcePlanLanded(
          {
            invoiceId: invoice?.id,
            amountCharged: invoice?.amountPaid,
            currency: invoice?.currency,
            priceId,
          },
          t,
          returnTo,
        );
      },
      onExpired: refreshHeldChange,
    },
  );
  const checkoutPriceId = currentPrice?.id;
  useEffect(() => {
    if (!checkoutInvoice || !checkoutPriceId) return;
    recordPurchase({
      invoiceId: checkoutInvoice.id,
      amount: checkoutInvoice.amountPaid,
      currency: checkoutInvoice.currency,
      priceId: checkoutPriceId,
    });
    // Celebrated even when analytics cannot report it.
    if (claimCelebration(checkoutInvoice.id)) void celebrate();
  }, [checkoutInvoice, checkoutPriceId]);
  const planLabel = [
    t(planLabelKey(tier)),
    currentInterval
      ? t(
          currentInterval === "year"
            ? "userSettings.yearly"
            : "userSettings.monthly",
        )
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  let freeDowngrade:
    | { hint: string; onChoose?: (opener: HTMLButtonElement) => void }
    | undefined;
  if (currentSubscription && isPendingCancellation(currentSubscription)) {
    freeDowngrade = {
      hint: t("userSettings.scheduledEnds", {
        plan: planLabel,
        date: formatDate(
          currentSubscription.cancelAt ?? currentSubscription.currentPeriodEnd,
        ),
      }),
    };
  } else if (
    currentSubscription?.status === "active" &&
    !currentSubscription.canceledAt
  ) {
    freeDowngrade = {
      hint: t("userSettings.planChangeAtRenewal"),
      onChoose: cancelLoading
        ? undefined
        : (opener) => handleCancelClick(currentSubscription, opener),
    };
  }

  const aiPercentage =
    aiCfoTokensMax > 0
      ? Math.min((aiCfoTokensUsed / aiCfoTokensMax) * 100, 100)
      : 0;
  // Short of the limit the nudge never says 100%: 99.6% of the tokens reads
  // 99%, as every share does (w23-routine/372).
  const aiPercentShown =
    aiPercentage < 100 ? Math.min(99, Math.round(aiPercentage)) : 100;
  const ledgerPercentage =
    limits && limits.ledgersMax > 0
      ? Math.min((limits.ledgersUsed / limits.ledgersMax) * 100, 100)
      : 0;
  const showUpgradeNudge =
    upgradeTiers.length > 0 && (aiPercentage >= 80 || ledgerPercentage >= 100);

  return (
    <Card>
      <SubscriptionHeader t={t} titleRef={subscriptionTitle} />
      <CardContent className="space-y-6">
        {checkoutReturned && (
          <CheckoutConfirmation
            state={confirmation}
            planLabel={planLabel}
            planName={t(planLabelKey(tier))}
            renewal={
              renewalDate && currentPrice
                ? {
                    date: renewalDate,
                    amount: formatMoney(renewalAmount, currentPrice.currency),
                  }
                : null
            }
            unlocked={
              quotaByUserTier[tier]
                ? describeTierQuota(
                    quotaByUserTier[tier],
                    t,
                    formatCount,
                    formatSize,
                    separator,
                  )
                : null
            }
            returnTo={checkoutReturnPath}
            t={t}
            onRefresh={() => {
              void refetchSubscription();
              void refetchUserLimits();
            }}
            onDismiss={() => onCheckoutDismiss?.()}
          />
        )}
        {planRead.failure ? (
          <SubscriptionError
            message={t("userSettings.failedToLoadSubscription")}
            error={planRead.failure}
            onRetry={planRead.retry}
            retrying={planRead.retrying}
          />
        ) : isLoading ? (
          <SubscriptionSkeleton />
        ) : (
          <>
            <CurrentPlanBanner
              tier={tier}
              renewalDate={renewalDate}
              tierQuota={quotaByUserTier[tier] ?? null}
              t={t}
              planBilling={planBilling}
              deferredStart={hasDeferredSubscription}
              selfHost={selfHost}
              // A store bills the plan: Stripe's price and card are the
              // billing section's, not the plan card's (ADR 001 D14).
              billing={
                currentPrice && !isStoreSource(planBilling)
                  ? {
                      interval: currentInterval,
                      amount: renewalAmount,
                      currency: currentPrice.currency,
                      isLegacyPrice: LEGACY_PRICE_IDS.has(currentPrice.id),
                      paymentMethod: currentSubscription?.paymentMethod ?? null,
                    }
                  : null
              }
            />

            {heldChange && (
              <HeldChangePanel
                change={heldChange}
                refreshRef={heldRefresh}
                onRefresh={refreshHeldChange}
              />
            )}

            {currentSubscription && !billedByStore && !enterprise && (
              <ScheduledPanel
                subscription={currentSubscription}
                currentName={planLabel}
                busy={resumeLoading || keepingCurrent}
                t={t}
                actionRef={scheduledAction}
                onResume={(opener) => {
                  resumeOpener.current = opener;
                  handleResumeClick(
                    currentSubscription.id,
                    currentSubscription.clientId,
                    formatDate(currentSubscription.currentPeriodEnd),
                  );
                }}
                onKeepCurrent={(scheduledPlan) => {
                  parkFocus(scheduledAction);
                  void keepCurrent().then((kept) => {
                    if (kept && scheduledPlan) {
                      track("plan_change_reverted", {
                        from: currentPlanValue,
                        to: planValue(
                          tierInfoByKey(scheduledPlan.tier).userTier,
                          scheduledPlan.cycle,
                        ),
                      });
                    }
                  });
                }}
              />
            )}

            {!billedByStore &&
              currentInterval === "month" &&
              currentTierKey &&
              currentPrice && (
                <PayYearlyOffer
                  tier={currentTierKey}
                  monthlyAmount={currentPrice.amount}
                  t={t}
                  busy={checkoutLoading || approving}
                  onSwitch={(opener) =>
                    openPlanSheet(
                      {
                        tier: currentTierKey,
                        cycle: "yearly",
                        surface: "pay_yearly_offer",
                      },
                      opener,
                    )
                  }
                />
              )}

            {limits && (
              <>
                <Separator />
                <UsageOverview
                  limits={limits}
                  aiCfoTokensUsed={aiCfoTokensUsed}
                  aiCfoTokensMax={aiCfoTokensMax}
                  aiUsageUnavailable={aiUsageUnavailable}
                  t={t}
                />
              </>
            )}

            <Separator />
            {showUpgradeNudge && (
              <div className="flex items-start gap-2 p-3 rounded-md bg-yellow-50 dark:bg-yellow-900/10 border border-yellow-200 dark:border-yellow-800 text-xs text-yellow-800 dark:text-yellow-200">
                <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-yellow-600 dark:text-yellow-400" />
                <span>
                  {ledgerPercentage >= 100
                    ? t("page.dashboard.ledgerLimitReached")
                    : t("userSettings.aiUsageUpgradeNudge", {
                        percentage: formatCount(aiPercentShown),
                      })}
                </span>
              </div>
            )}
            {/* A self-hosted stack sells nothing: every account already has
                the top tier, and the plans below are the managed service's. */}
            {!noStripeSale && !selfHost && (
              <PlanPicker
                tier={tier}
                currentInterval={currentInterval}
                quotaByUserTier={quotaByUserTier}
                t={t}
                busy={checkoutLoading || approving}
                onChoose={(tier, cycle, opener) =>
                  openPlanSheet(
                    { tier, cycle, surface: "settings_billing" },
                    opener,
                  )
                }
                freeDowngrade={freeDowngrade}
              />
            )}

            {holdsStripePlan && subscriptions && !enterprise && (
              <>
                <Separator />
                <BillingSection
                  subscriptions={subscriptions}
                  t={t}
                  portalLoading={portal.loading}
                  cancelLoading={cancelLoading || approving}
                  onManageBilling={portal.handleManageBilling}
                  onCancelClick={handleCancelClick}
                  showsPendingEnd={billedByStore}
                />
              </>
            )}
          </>
        )}
      </CardContent>

      <PlanChangeSheet
        key={sheetTarget ? `${sheetTarget.tier}-${sheetTarget.cycle}` : "none"}
        // A deep link waits for the plan: while it loads, the tier reads Free
        // and no store or contract is known yet.
        target={isLoading || noStripeSale ? null : sheetTarget}
        currentTier={tier}
        currentCycle={currentCycle}
        currentPriceId={currentPrice?.id}
        currentPlanLabel={planLabel}
        checkoutPending={checkoutLoading}
        ledgersUsed={limits?.ledgersUsed ?? null}
        quotaByUserTier={quotaByUserTier}
        t={t}
        returnTo={returnTo}
        onClose={() => {
          checkout.stay();
          portal.stay();
          setSheetTarget(null);
          onSheetClose?.();
        }}
        onCloseAutoFocus={(event) =>
          restoreDialogFocus(event, planOpener.current)
        }
        onCheckout={startCheckout}
        onManageBilling={() =>
          portal.handleManageBilling(stripePlanConfig.clientId)
        }
        onChanged={refreshPlan}
        onApproving={setApproving}
        onLanded={setLandedPriceId}
      />

      {cancelTarget && (
        <CancelSheet
          planName={t(planLabelKey(tier))}
          tier={billedByStore ? null : currentTierKey}
          cycle={currentCycle}
          endsAt={cancelTarget.endsAt}
          freeQuota={quotaByUserTier.FREE}
          busy={cancelLoading}
          t={t}
          onConfirm={(reason) =>
            void handleCancelConfirm(reason).then((cancelled) => {
              if (cancelled) {
                track("cancel_confirmed", {
                  from: currentPlanValue,
                  ...(reason
                    ? { reason: reason.toLowerCase() as CancelReason }
                    : {}),
                });
              }
            })
          }
          onKeep={closeCancelSheet}
          onCloseAutoFocus={(event) =>
            restoreDialogFocus(event, cancelOpener.current)
          }
          onAlternative={(target) => {
            closeCancelSheet();
            openPlanSheet(
              { ...target, surface: "cancel_sheet" },
              cancelOpener.current,
            );
          }}
        />
      )}

      <ResumeSubscriptionDialog
        open={showResumeDialog}
        onOpenChange={setShowResumeDialog}
        onCloseAutoFocus={(event) =>
          restoreDialogFocus(event, resumeOpener.current)
        }
        selectedSubscription={selectedResumeSubscription}
        resumeLoading={resumeLoading}
        t={t}
        onConfirm={() =>
          void handleResumeConfirm().then((resumed) => {
            if (resumed) {
              track("subscription_resumed", { from: currentPlanValue });
            }
          })
        }
      />
    </Card>
  );
}
