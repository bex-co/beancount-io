import { useState } from "react";
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useReactiveVar } from "@apollo/client";
import { selectCardLoadState } from "@/common/apollo/card-load-state";
import { contentColumn } from "@/common/content-column";
import { formatFeedDate } from "@/common/date-format";
import { isUnsupportedDocumentError } from "@/common/graphql-unsupported";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { contentPadding } from "@/common/screen-util";
import { space } from "@/common/theme";
import { localeVar } from "@/common/vars";
import { CardLoadFailure } from "@/components/card-load-failure";
import { LoadingTile } from "@/components/loading-tile";
import {
  usePlanScreenQuery,
  usePlanSheetQuery,
  usePlanSizeLimitsQuery,
  usePlanStoreBillingChangeQuery,
  usePlanStoreBillingQuery,
  usePlanStoreStatusQuery,
  useSubscriptionStatusQuery,
} from "@/generated-graphql/graphql";
import type { ColorTheme } from "@/types/theme-props";
import {
  planCard,
  statusPlan,
  tierOnlyCard,
  type PlanCardStatus,
  type PlanPlatform,
} from "./plan-card";
import { paysTwice, type PaysTwice } from "./pays-twice";
import { withSizeLimits } from "./plan-sheet/plan-offers";
import { ManageSubscriptionButton, PlanSheet } from "./plan-sheet/plan-sheet";
import {
  storeBillingProblem,
  type StoreBillingProblem,
} from "./store-billing-problem";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: { backgroundColor: theme.white, flex: 1 },
    body: { ...contentColumn, padding: contentPadding, gap: 8 },
    sheet: {
      ...contentColumn,
      paddingHorizontal: contentPadding,
      paddingBottom: contentPadding,
    },
    plan: {
      color: theme.text01,
      fontSize: 22,
      fontWeight: "700",
      lineHeight: 30,
      textAlign: LEADING_TEXT_ALIGN,
    },
    line: {
      color: theme.black80,
      fontSize: 16,
      lineHeight: 24,
      textAlign: LEADING_TEXT_ALIGN,
    },
    // Under the card, whose own padding already separates the two.
    problemBody: {
      ...contentColumn,
      paddingHorizontal: contentPadding,
      paddingBottom: contentPadding,
      gap: 8,
    },
    problem: {
      color: theme.errorText,
      fontSize: 16,
      lineHeight: 24,
      textAlign: LEADING_TEXT_ALIGN,
    },
    paysTwiceColumn: {
      ...contentColumn,
      paddingHorizontal: contentPadding,
      paddingTop: contentPadding,
    },
    paysTwice: {
      backgroundColor: theme.controlFill,
      borderColor: theme.controlBorder,
      borderRadius: 8,
      borderStartColor: theme.warning,
      borderStartWidth: 4,
      borderWidth: 1,
      gap: space.md,
      padding: space.md,
    },
    paysTwiceText: {
      color: theme.text01,
      fontSize: 16,
      lineHeight: 24,
      textAlign: LEADING_TEXT_ALIGN,
    },
  });

function PlanSkeleton() {
  const styles = useThemeStyle(getStyles);
  return (
    <View style={styles.body}>
      <LoadingTile height={22} mx={0} width={120} />
      <LoadingTile height={16} mx={0} width={220} />
      <LoadingTile height={16} mx={0} width={180} />
    </View>
  );
}

const statusText = (
  status: PlanCardStatus,
  t: (key: string, options?: Record<string, string>) => string,
  locale: string,
) => {
  const plan = statusPlan(status, t);
  return t(status.key, {
    date: formatFeedDate(status.date, locale),
    ...(plan ? { plan } : {}),
  });
};

/**
 * The plan card in Settings, and below it the plan sheet: the plans this app
 * may sell and the store's management (ADR 001 D14). Each document falls back
 * to the one before it when a server rejects it: `PlanScreen` to `PlanSheet`,
 * which names no plan a Stripe change moves to, and that to the card alone
 * from `SubscriptionStatus`. The sheet's ledger size row reads its own
 * document, `PlanSizeLimits`, and a server that rejects it shows the sheet
 * without that row. Above the card, a banner names both sources of an account
 * that pays twice (D15.9).
 */
export function PlanScreen() {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const locale = useReactiveVar(localeVar);
  const platform = Platform.OS as PlanPlatform;
  const screen = usePlanScreenQuery();
  const noChangePlan = isUnsupportedDocumentError(screen.error);
  const sheet = usePlanSheetQuery({ skip: !noChangePlan });
  const olderServer = isUnsupportedDocumentError(sheet.error);
  const fallback = useSubscriptionStatusQuery({ skip: !olderServer });
  const { data, loading, error, refetch } = olderServer
    ? fallback
    : noChangePlan
      ? sheet
      : screen;
  const sheetData = noChangePlan ? sheet.data : screen.data;
  // Each plan's ledger size limit (w7/m10), past the cache, where the plan
  // documents keep their own selection of the quotas. A refusal, or any other
  // failure, leaves the sheet without the size row; the sheet waits for it so
  // the row does not appear under a sheet already shown.
  const sizeLimits = usePlanSizeLimitsQuery({ fetchPolicy: "no-cache" });
  // A refetch reports no loading, so the sheet waits on this instead while
  // Try again reads the sizes.
  const [sizesRetrying, setSizesRetrying] = useState(false);
  // Try again reads the sizes too while it has none: they failed with the
  // plan, and left failed the sheet dropped its "Ledger size" row until the
  // screen was opened again (w23-routine/364). A refusal is not asked again.
  // Settles once every read has, so the tile stays busy until then.
  const retryPlan = () => {
    if (sizeLimits.data || isUnsupportedDocumentError(sizeLimits.error)) {
      return refetch();
    }
    setSizesRetrying(true);
    return Promise.all([
      refetch(),
      sizeLimits.refetch().finally(() => setSizesRetrying(false)),
    ]);
  };
  // A store plan's payment problem (D15.7), whether the account pays twice,
  // which needs a store plan (D5), and the cycle a scheduled store change
  // moves to (w7/m9/t014), in one billing read. Their own documents, so a
  // server without those fields answers each with a refusal, and the screen
  // falls back from `PlanStoreBillingChange` to `PlanStoreBilling`, which
  // names no cycle, and then to the store status alone; read past the cache,
  // where the plan's other documents keep their own selection.
  const hasStorePlan = Boolean(data?.subscriptionStatus.billing?.store);
  const storeChange = usePlanStoreBillingChangeQuery({
    skip: !hasStorePlan,
    fetchPolicy: "no-cache",
  });
  const storeBilling = usePlanStoreBillingQuery({
    skip: !hasStorePlan || !isUnsupportedDocumentError(storeChange.error),
    fetchPolicy: "no-cache",
  });
  const storeStatus = usePlanStoreStatusQuery({
    skip: !hasStorePlan || !isUnsupportedDocumentError(storeBilling.error),
    fetchPolicy: "no-cache",
  });
  const billingRead = storeChange.data ?? storeBilling.data;
  const problem = storeBillingProblem(
    platform,
    (billingRead ?? storeStatus.data)?.subscriptionStatus.billing?.store ??
      null,
  );
  // A refusal, or any other failure, leaves the card as the plan documents
  // describe it, with no banner.
  const twice = paysTwice(
    platform,
    billingRead?.subscriptionStatus.billing ?? null,
  );
  const state = selectCardLoadState({
    loading,
    hasData: Boolean(data),
    error,
  });
  // The card waits for it, so a store plan is never shown as the account's
  // whole plan and then replaced by the tier both sources grant.
  const settling =
    hasStorePlan && (storeChange.loading || storeBilling.loading);
  const tier = data?.userProfile?.tier ?? "FREE";

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      <ScrollView>
        {(state === "loading" || settling) && <PlanSkeleton />}
        {state === "failed" && <CardLoadFailure onRetry={retryPlan} />}
        {twice && <PaysTwiceBanner banner={twice} />}
        {data && !settling && (
          <PlanDetails
            card={
              twice
                ? tierOnlyCard(tier)
                : planCard(
                    tier,
                    data.subscriptionStatus,
                    platform,
                    storeChange.data?.subscriptionStatus.billing.store
                      ?.scheduledChange ?? null,
                  )
            }
            statusLine={(status) => statusText(status, t, locale)}
          />
        )}
        {problem && !settling && (
          <BillingProblem problem={problem} platform={platform} />
        )}
        {sheetData && !settling && !sizeLimits.loading && !sizesRetrying && (
          <View style={styles.sheet}>
            <PlanSheet
              data={{
                tier: sheetData.userProfile?.tier ?? "FREE",
                billing: sheetData.subscriptionStatus.billing,
                subscriptions: sheetData.subscriptionStatus.subscriptions,
                quotas: withSizeLimits(
                  sheetData.allTierQuotas,
                  sizeLimits.data?.allTierQuotas,
                ),
                flags: sheetData.featureFlags,
              }}
              platform={platform}
            />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function PlanDetails({
  card,
  statusLine,
}: {
  card: ReturnType<typeof planCard>;
  statusLine: (status: PlanCardStatus) => string;
}) {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  // Keys re-measure the Texts after a live text-size change (w22/025).
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.body}>
      <Text key={`plan-${fontScale}`} style={styles.plan}>
        {t(card.planKey)}
      </Text>
      {card.cycleKey && (
        <Text key={`cycle-${fontScale}`} style={styles.line}>
          {t(card.cycleKey)}
        </Text>
      )}
      {card.status && (
        <Text key={`status-${fontScale}`} style={styles.line}>
          {statusLine(card.status)}
        </Text>
      )}
      {card.sourceKey && (
        <Text key={`source-${fontScale}`} style={styles.line}>
          {t(card.sourceKey)}
        </Text>
      )}
      {card.managedOnKey && (
        <Text key={`managed-${fontScale}`} style={styles.line}>
          {t(card.managedOnKey)}
        </Text>
      )}
    </View>
  );
}

/**
 * Two sources bill the account (D15.9): both named in text, and the cancel
 * this app may offer, its own store's management. Stripe gets no link.
 */
function PaysTwiceBanner({ banner }: { banner: PaysTwice }) {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.paysTwiceColumn}>
      <View style={styles.paysTwice} testID="plan-pays-twice">
        <Text key={`pays-twice-${fontScale}`} style={styles.paysTwiceText}>
          {t(banner.key)}
        </Text>
        {banner.manage && (
          <ManageSubscriptionButton
            platform={banner.manage.platform}
            productId={banner.manage.productId}
            testID="plan-pays-twice-manage"
          />
        )}
      </View>
    </View>
  );
}

const PROBLEM_KEY = {
  grace: {
    APP_STORE: "planBillingGraceAppStore",
    GOOGLE_PLAY: "planBillingGraceGooglePlay",
  },
  hold: {
    APP_STORE: "planBillingHoldAppStore",
    GOOGLE_PLAY: "planBillingHoldGooglePlay",
  },
} as const;

/**
 * The store's payment problem, as the store's own message states it, with
 * its management on the plan's own platform (D15.7).
 */
function BillingProblem({
  problem,
  platform,
}: {
  problem: StoreBillingProblem;
  platform: PlanPlatform;
}) {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.problemBody} testID="plan-billing-problem">
      <Text key={`problem-${fontScale}`} style={styles.problem}>
        {t(PROBLEM_KEY[problem.kind][problem.store])}
      </Text>
      {problem.home && (
        <ManageSubscriptionButton
          platform={platform}
          productId={problem.productId}
          testID="plan-billing-problem-manage"
        />
      )}
    </View>
  );
}
