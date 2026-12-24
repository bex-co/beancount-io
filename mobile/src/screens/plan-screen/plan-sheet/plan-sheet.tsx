import { useState } from "react";
import { useReactiveVar } from "@apollo/client";
import * as WebBrowser from "expo-web-browser";
import {
  beginRefundRequestIOS,
  deepLinkToSubscriptions,
  showManageSubscriptionsIOS,
} from "expo-iap";
import {
  Alert,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { formatFeedDate } from "@/common/date-format";
import { useThemeStyle, useToast } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { formatLedgerSize } from "@/common/ledger-size";
import { shortNumber } from "@/common/number-utils";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import {
  PRIVACY_POLICY_URL,
  TERMS_OF_SERVICE_URL,
  withAppMarker,
} from "@/common/site-url";
import { space } from "@/common/theme";
import type {
  CurrentStorePlan,
  PurchaseNotice,
} from "@/common/store-purchase/purchase-rules";
import {
  PLAY_PACKAGE,
  type StorePlan,
  type StorePlatform,
} from "@/common/store-purchase/store-catalog";
import {
  buyStorePlan,
  restoreStorePurchases,
  waitingPurchaseVar,
} from "@/common/store-purchase/store-purchases";
import { useStoreSheet } from "@/common/store-purchase/use-store-sheet";
import { localeVar } from "@/common/vars";
import { Button } from "@/components/button";
import { CardLoadFailure } from "@/components/card-load-failure";
import { LoadingTile } from "@/components/loading-tile";
import { planKey } from "../plan-card";
import type { ColorTheme } from "@/types/theme-props";
import {
  currentHomePlan,
  type OfferBilling,
  offeredPlans,
  type OfferSubscription,
  overlapEndDate,
  type PlanOffer,
  pricedOffers,
  priceKey,
  purchaseSwitchOn,
  quotaRows,
  storeActions,
  type TierOffers,
  type TierQuota,
} from "./plan-offers";
import { useStoreProducts } from "./use-store-products";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    body: { gap: space.md },
    heading: {
      color: theme.text01,
      fontSize: 18,
      fontWeight: "700",
      lineHeight: 24,
      textAlign: LEADING_TEXT_ALIGN,
    },
    card: {
      backgroundColor: theme.controlFill,
      borderColor: theme.controlBorder,
      borderRadius: 8,
      borderWidth: 1,
      gap: space.xs,
      padding: space.md,
    },
    tier: {
      color: theme.text01,
      fontSize: 16,
      fontWeight: "600",
      lineHeight: 22,
      textAlign: LEADING_TEXT_ALIGN,
    },
    price: {
      color: theme.text01,
      fontSize: 16,
      lineHeight: 22,
      textAlign: LEADING_TEXT_ALIGN,
    },
    offer: { gap: space.xs, paddingBottom: space.xs },
    row: {
      columnGap: space.md,
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
    },
    line: {
      color: theme.black80,
      fontSize: 14,
      lineHeight: 20,
      textAlign: LEADING_TEXT_ALIGN,
    },
    // Each link's box is 44 pt tall (w23-routine/472). The row gives the extra
    // height back over the sheet's gaps, so the links are drawn where they were.
    links: {
      columnGap: space.lg,
      flexDirection: "row",
      flexWrap: "wrap",
      marginVertical: -space.sm,
    },
    link: {
      color: theme.primary,
      fontSize: 14,
      lineHeight: 20,
      paddingVertical: space.md,
    },
  });

/**
 * What the sheet reads from the `PlanSheet` document, with the quotas' size
 * limits from `PlanSizeLimits` where the server serves them.
 */
export interface PlanSheetData {
  tier: string;
  billing: OfferBilling;
  subscriptions: readonly OfferSubscription[];
  quotas: readonly TierQuota[];
  flags: unknown;
}

/**
 * The plan sheet (ADR 001 D14): the plans this app may sell the account, at
 * the store's prices, with the pricing page's rows and the guideline 3.1.2
 * disclosures, each with its purchase; Restore Purchases; and, for a
 * subscriber of this app's store, the store's own management and (on iOS)
 * refund request sheets. It sells nothing while the server's switch for this
 * store is off, or while another source renews.
 */
export function PlanSheet({
  data,
  platform,
}: {
  data: PlanSheetData;
  platform: StorePlatform;
}) {
  const styles = useThemeStyle(getStyles);
  const plans = offeredPlans({
    platform,
    tier: data.tier,
    billing: data.billing,
    switchOn: purchaseSwitchOn(data.flags, platform),
  });
  const { manageProductId, refundProductId } = storeActions(
    platform,
    data.billing,
  );
  if (plans.length === 0 && !manageProductId && !refundProductId) return null;
  return (
    <View style={styles.body}>
      {plans.length > 0 && (
        <Offers
          plans={plans}
          platform={platform}
          quotas={data.quotas}
          current={currentHomePlan(platform, data.billing)}
          billing={data.billing}
          subscriptions={data.subscriptions}
        />
      )}
      <StoreActions
        platform={platform}
        manageProductId={manageProductId}
        refundProductId={refundProductId}
      />
    </View>
  );
}

function OffersSkeleton({ count }: { count: number }) {
  const styles = useThemeStyle(getStyles);
  return (
    <>
      <LoadingTile height={24} mx={0} width={160} />
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={styles.card}>
          <LoadingTile height={22} mx={0} width={100 + (index % 3) * 20} />
          <LoadingTile height={22} mx={0} width={150} />
          <LoadingTile height={20} mx={0} width={220} />
          <LoadingTile height={20} mx={0} width={180} />
        </View>
      ))}
    </>
  );
}

/**
 * Asks before a purchase that overlaps a plan from another source, which
 * stays until `endsAt` while the store charges today (ADR 001 D15.4); true to
 * go on.
 */
function confirmOverlap({
  endsAt,
  platform,
  locale,
  confirmLabel,
  t,
}: {
  endsAt: string;
  platform: StorePlatform;
  locale: string;
  confirmLabel: string;
  t: (key: string, params?: Record<string, string>) => string;
}): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      "",
      t(platform === "ios" ? "planOverlapAppStore" : "planOverlapGooglePlay", {
        date: formatFeedDate(endsAt, locale),
      }),
      [
        { text: t("cancel"), style: "cancel", onPress: () => resolve(false) },
        { text: confirmLabel, onPress: () => resolve(true) },
      ],
      // Android's back button or a tap outside dismisses it: not a yes.
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

function Offers({
  plans,
  platform,
  quotas,
  current,
  billing,
  subscriptions,
}: {
  plans: readonly StorePlan[];
  platform: StorePlatform;
  quotas: readonly TierQuota[];
  current: CurrentStorePlan | null;
  billing: OfferBilling;
  subscriptions: readonly OfferSubscription[];
}) {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const showNotice = useShowNotice();
  const locale = useReactiveVar(localeVar);
  const { fontScale } = useWindowDimensions();
  const { products, retry } = useStoreProducts(platform);
  const waiting = useReactiveVar(waitingPurchaseVar);
  // The offer being bought; every purchase button waits while one runs.
  const [buying, setBuying] = useState<StorePlan | null>(null);
  const actionKey = current ? "planChangeToThis" : "planSubscribe";

  const buy = async ({ plan, offerToken }: PlanOffer) => {
    // A plan from Stripe or the other store that will not renew still runs,
    // and the store charges now: say so first (D15.4).
    const endsAt = overlapEndDate({
      platform,
      billing,
      subscriptions,
      now: new Date(),
    });
    if (
      endsAt &&
      !(await confirmOverlap({
        endsAt,
        platform,
        locale,
        confirmLabel: t(actionKey),
        t,
      }))
    ) {
      return;
    }
    setBuying(plan);
    let notice: PurchaseNotice | null;
    try {
      notice = await buyStorePlan({ platform, plan, offerToken, current });
    } finally {
      setBuying(null);
    }
    showNotice(notice);
  };

  if (products.state === "failed") return <CardLoadFailure onRetry={retry} />;
  if (products.state !== "ready") {
    return (
      <OffersSkeleton count={new Set(plans.map((plan) => plan.tier)).size} />
    );
  }
  const groups = pricedOffers(plans, products.products, platform);
  if (groups.length === 0) return null;
  return (
    <>
      <Text
        key={`heading-${fontScale}`}
        accessibilityRole="header"
        style={styles.heading}
      >
        {t("planSheetHeading")}
      </Text>
      {waiting && (
        <Text
          key={`waiting-${fontScale}`}
          style={styles.line}
          testID="plan-sheet-waiting"
        >
          {t("planPurchaseWaiting")}
        </Text>
      )}
      {groups.map((group) => (
        <TierCard
          key={group.tier}
          group={group}
          quota={quotas.find((quota) => quota.tier === group.tier)}
          actionKey={actionKey}
          buying={buying}
          onBuy={buy}
        />
      ))}
      <Text key={`renewal-${fontScale}`} style={styles.line}>
        {t(
          platform === "ios" ? "planRenewalAppStore" : "planRenewalGooglePlay",
        )}
      </Text>
      <View style={styles.links}>
        <Text
          key={`terms-${fontScale}`}
          accessibilityRole="link"
          onPress={() =>
            void WebBrowser.openBrowserAsync(
              withAppMarker(TERMS_OF_SERVICE_URL),
            )
          }
          style={styles.link}
          testID="plan-sheet-terms"
        >
          {t("planTermsOfUse")}
        </Text>
        <Text
          key={`privacy-${fontScale}`}
          accessibilityRole="link"
          onPress={() =>
            void WebBrowser.openBrowserAsync(withAppMarker(PRIVACY_POLICY_URL))
          }
          style={styles.link}
          testID="plan-sheet-privacy"
        >
          {t("planPrivacyPolicy")}
        </Text>
      </View>
    </>
  );
}

function TierCard({
  group,
  quota,
  actionKey,
  buying,
  onBuy,
}: {
  group: TierOffers;
  quota: TierQuota | undefined;
  actionKey: string;
  buying: StorePlan | null;
  onBuy: (offer: PlanOffer) => void;
}) {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const locale = useReactiveVar(localeVar);
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.card} testID={`plan-sheet-tier-${group.tier}`}>
      <Text key={`tier-${fontScale}`} style={styles.tier}>
        {t(planKey(group.tier))}
      </Text>
      {group.offers.map((offer) => {
        const { plan, price } = offer;
        const priceText = t(priceKey(plan.interval), { price });
        return (
          <View key={plan.interval} style={styles.offer}>
            <Text
              key={`price-${fontScale}`}
              style={styles.price}
              testID={`plan-sheet-price-${plan.tier}-${plan.interval}`}
            >
              {priceText}
            </Text>
            <Button
              loading={buying === plan}
              disabled={buying !== null}
              onPress={() => onBuy(offer)}
              accessibilityLabel={`${t(actionKey)}: ${t(planKey(plan.tier))}, ${priceText}`}
              testID={`plan-sheet-buy-${plan.tier}-${plan.interval}`}
            >
              {t(actionKey)}
            </Button>
          </View>
        );
      })}
      {quotaRows(quota).map(({ labelKey, limit, kind }) => (
        <View key={labelKey} style={styles.row}>
          <Text key={`label-${fontScale}`} style={styles.line}>
            {t(labelKey)}
          </Text>
          <Text key={`limit-${fontScale}`} style={styles.line}>
            {limit === -1
              ? t("planUnlimited")
              : kind === "size"
                ? formatLedgerSize(limit)
                : shortNumber(limit, locale)}
          </Text>
        </View>
      ))}
    </View>
  );
}

/**
 * Tells the user what a purchase or a restore came to, if anything; a purchase
 * that waits on the store also keeps the sheet's waiting line up (D15).
 */
function useShowNotice() {
  const { t } = useTranslations();
  const toast = useToast();
  return (notice: PurchaseNotice | null) => {
    if (!notice) return;
    if (notice.waiting) waitingPurchaseVar(true);
    toast.showToast({
      message: t(notice.key, notice.params),
      type: notice.type,
    });
  };
}

/**
 * The store's management for a plan it bills: StoreKit's manage-subscriptions
 * sheet on iOS, Play's subscriptions page on Android, opened on the product
 * when it is known.
 */
export function ManageSubscriptionButton({
  platform,
  productId,
  testID,
}: {
  platform: StorePlatform;
  productId: string | null;
  testID: string;
}) {
  const { t } = useTranslations();
  const run = useStoreSheet();
  return (
    <Button
      type="outline"
      onPress={() =>
        run(() =>
          platform === "ios"
            ? showManageSubscriptionsIOS()
            : deepLinkToSubscriptions({
                skuAndroid: productId,
                packageNameAndroid: PLAY_PACKAGE,
              }),
        )
      }
      testID={testID}
    >
      {t("planManageSubscription")}
    </Button>
  );
}

function StoreActions({
  platform,
  manageProductId,
  refundProductId,
}: {
  platform: StorePlatform;
  manageProductId: string | null;
  refundProductId: string | null;
}) {
  const { t } = useTranslations();
  const showNotice = useShowNotice();
  const [restoring, setRestoring] = useState(false);
  // A plan bought on another device, or before a reinstall, reaches this
  // account only through Restore, which sends the store's purchases to the
  // backend again (D9).
  const restorePurchases = async () => {
    setRestoring(true);
    let notice: PurchaseNotice | null;
    try {
      notice = await restoreStorePurchases(platform);
    } finally {
      setRestoring(false);
    }
    showNotice(notice);
  };
  const run = useStoreSheet();
  return (
    <>
      <Button
        type="outline"
        loading={restoring}
        disabled={restoring}
        onPress={() => void restorePurchases()}
        testID="plan-sheet-restore"
      >
        {t("planRestorePurchases")}
      </Button>
      {manageProductId && (
        <ManageSubscriptionButton
          platform={platform}
          productId={manageProductId}
          testID="plan-sheet-manage"
        />
      )}
      {refundProductId && (
        <Button
          type="outline"
          onPress={() => run(() => beginRefundRequestIOS(refundProductId))}
          testID="plan-sheet-refund"
        >
          {t("planRequestRefund")}
        </Button>
      )}
    </>
  );
}
