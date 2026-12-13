import type { UserTier } from "@/common/hooks/use-user-limits";
import {
  SUPPORT_URL,
  planLabelKey,
} from "@/common/lib/subscription/tier-config";
import {
  isStoreSource,
  type PlanBillingStatus,
} from "@/features/user-settings/hooks/use-subscription-status";
import { BillingSource } from "@/graphql/definitions";
import { storeCopy } from "@/common/lib/subscription/store-copy";
import type { Translate } from "./plan-change-format";
import { useBillingDateFormat } from "./use-money-format";

type StorePlan = NonNullable<PlanBillingStatus["store"]>;

/** "Monthly" or "Yearly", or null for a cycle the store did not report. */
function cycleLabel(interval: string | null, t: Translate): string | null {
  if (!interval) return null;
  return t(
    interval === "year" ? "userSettings.yearly" : "userSettings.monthly",
  );
}

/** The plan's state as its store reports it, or null with no end date. */
function useStorePlanStatus(store: StorePlan, t: Translate): string | null {
  const formatDate = useBillingDateFormat();
  if (!store.accessEndsAt) return null;
  const date = formatDate(store.accessEndsAt);
  if (!store.willRenew) return t("userSettings.planEndsOn", { date });
  const change = store.scheduledChange;
  if (!change) return `${t("userSettings.renewsOn")} ${date}`;
  // "Growth · Monthly", as a Stripe change names its plan: an App Store cycle
  // change keeps the tier, so the cycle is what changes (w7/m9/t014).
  const plan = [
    t(planLabelKey(change.tier as UserTier)),
    cycleLabel(change.interval, t),
  ]
    .filter(Boolean)
    .join(" · ");
  return t("userSettings.planChangesOn", { plan, date });
}

function StorePlanSource({
  tier,
  store,
  t,
}: {
  tier: UserTier;
  store: StorePlan;
  t: Translate;
}) {
  const status = useStorePlanStatus(store, t);
  // A Stripe plan beside it grants a higher tier, so the card's name is not
  // the store's plan: name the plan this line describes (ADR 001 D14).
  const storeTier = store.tier as UserTier | null;
  const name =
    storeTier && storeTier !== tier ? t(planLabelKey(storeTier)) : null;
  const cycle = cycleLabel(store.interval, t);
  const line = [name, cycle, status].filter(Boolean).join(" · ");
  const isAppStore = store.provider === BillingSource.AppStore;

  return (
    <>
      {line && <p data-testid="store-plan-status">{line}</p>}
      <p>{t(storeCopy(store.provider).billedBy)}</p>
      {isAppStore ? (
        <p>{t("userSettings.appStoreManagePath")}</p>
      ) : (
        store.managementUrl && (
          <a
            href={store.managementUrl}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-primary hover:underline"
          >
            {t("userSettings.manageOnGooglePlay")}
          </a>
        )
      )}
    </>
  );
}

/** Who bills the plan and where it is managed (ADR 001 D14). */
export function PlanBillingSource({
  tier,
  billing,
  deferredStart = false,
  selfHost = false,
  t,
}: {
  tier: UserTier;
  billing: PlanBillingStatus | null;
  /** The Stripe plan starts when the store plan ends (D15). */
  deferredStart?: boolean;
  /**
   * A self-hosted stack bills nobody: its top tier is not a contract with
   * beancount.io, so the hosted service's contact link is left out (ADR029).
   */
  selfHost?: boolean;
  t: Translate;
}) {
  const formatDate = useBillingDateFormat();
  let content;
  if (tier === "ENTERPRISE") {
    if (selfHost) return null;
    content = (
      <a
        href={SUPPORT_URL}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-primary hover:underline"
      >
        {t("userSettings.contactUs")}
      </a>
    );
  } else if (isStoreSource(billing) && billing?.store) {
    content = <StorePlanSource tier={tier} store={billing.store} t={t} />;
  } else if (billing?.source === BillingSource.Stripe) {
    const store = billing.store;
    content = (
      <>
        <p>{t("userSettings.billedByStripe")}</p>
        {deferredStart && store?.accessEndsAt && (
          <p data-testid="deferred-start">
            {t(storeCopy(store.provider).deferredStart, {
              date: formatDate(store.accessEndsAt),
            })}
          </p>
        )}
      </>
    );
  } else {
    return null;
  }

  return (
    <div
      data-testid="plan-billing-source"
      className="mt-1 space-y-1 text-xs text-muted-foreground"
    >
      {content}
    </div>
  );
}
