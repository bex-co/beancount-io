import { useState } from "react";
import { useReactiveVar } from "@apollo/client";
import * as WebBrowser from "expo-web-browser";
import {
  beginRefundRequestIOS,
  deepLinkToSubscriptions,
  initConnection,
  showManageSubscriptionsIOS,
} from "expo-iap";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useThemeStyle, useToast } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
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
  waitingPurchaseVar,
} from "@/common/store-purchase/store-purchases";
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
    links: { columnGap: space.lg, flexDirection: "row", flexWrap: "wrap" },
    link: {
      color: theme.primary,
      fontSize: 14,
      lineHeight: 20,
      paddingVertical: space.xs,
    },
  });

/** What the sheet reads from the `PlanSheet` document. */
export interface PlanSheetData {
  tier: string;
  billing: OfferBilling;
  quotas: readonly TierQuota[];
  flags: unknown;
}

/**
 * The plan sheet (ADR 001 D14): the plans this app may sell the account, at
 * the store's prices, with the pricing page's rows and the guideline 3.1.2
 * disclosures, each with its purchase; and, for a subscriber of this app's
 * store, the store's own management and (on iOS) refund request sheets. It
 * sells nothing while the server's switch for this store is off, or while
 * another source renews.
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

function Offers({
  plans,
  platform,
  quotas,
  current,
}: {
  plans: readonly StorePlan[];
  platform: StorePlatform;
  quotas: readonly TierQuota[];
  current: CurrentStorePlan | null;
}) {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const toast = useToast();
  const { fontScale } = useWindowDimensions();
  const { products, retry } = useStoreProducts(platform, true);
  const waiting = useReactiveVar(waitingPurchaseVar);
  // The offer being bought; every purchase button waits while one runs.
  const [buying, setBuying] = useState<StorePlan | null>(null);

  const buy = async ({ plan, offerToken }: PlanOffer) => {
    setBuying(plan);
    let notice: PurchaseNotice | null;
    try {
      notice = await buyStorePlan({ platform, plan, offerToken, current });
    } finally {
      setBuying(null);
    }
    if (!notice) return;
    if (notice.waiting) waitingPurchaseVar(true);
    toast.showToast({
      message: t(notice.key, notice.params),
      type: notice.type,
    });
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
          actionKey={current ? "planChangeToThis" : "planSubscribe"}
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
      {quotaRows(quota).map(({ labelKey, limit }) => (
        <View key={labelKey} style={styles.row}>
          <Text key={`label-${fontScale}`} style={styles.line}>
            {t(labelKey)}
          </Text>
          <Text key={`limit-${fontScale}`} style={styles.line}>
            {limit === -1 ? t("planUnlimited") : shortNumber(limit, locale)}
          </Text>
        </View>
      ))}
    </View>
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
  const toast = useToast();
  // The store's own sheets; a failure to open one says so instead of
  // leaving the tap without an answer.
  const run = async (open: () => Promise<unknown>) => {
    try {
      await initConnection();
      await open();
    } catch {
      toast.showToast({ message: t("planStoreActionFailed"), type: "error" });
    }
  };
  return (
    <>
      {manageProductId && (
        <Button
          type="outline"
          onPress={() =>
            run(() =>
              platform === "ios"
                ? showManageSubscriptionsIOS()
                : deepLinkToSubscriptions({
                    skuAndroid: manageProductId,
                    packageNameAndroid: PLAY_PACKAGE,
                  }),
            )
          }
          testID="plan-sheet-manage"
        >
          {t("planManageSubscription")}
        </Button>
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
