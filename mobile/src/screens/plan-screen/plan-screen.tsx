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
import { localeVar } from "@/common/vars";
import { CardLoadFailure } from "@/components/card-load-failure";
import { LoadingTile } from "@/components/loading-tile";
import {
  usePlanScreenQuery,
  usePlanSheetQuery,
  usePlanStoreStatusQuery,
  useSubscriptionStatusQuery,
} from "@/generated-graphql/graphql";
import type { ColorTheme } from "@/types/theme-props";
import {
  planCard,
  statusPlan,
  type PlanCardStatus,
  type PlanPlatform,
} from "./plan-card";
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
 * from `SubscriptionStatus`.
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
  // A store plan's payment problem (D15.7). Its own document, so a server
  // without the store status answers only it with a refusal; read past the
  // cache, where the plan's other documents keep their own selection.
  const hasStorePlan = Boolean(data?.subscriptionStatus.billing?.store);
  const storeStatus = usePlanStoreStatusQuery({
    skip: !hasStorePlan,
    fetchPolicy: "no-cache",
  });
  const problem = storeBillingProblem(
    platform,
    storeStatus.data?.subscriptionStatus.billing?.store ?? null,
  );
  const state = selectCardLoadState({
    loading,
    hasData: Boolean(data),
    error,
  });

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      <ScrollView>
        {state === "loading" && <PlanSkeleton />}
        {state === "failed" && <CardLoadFailure onRetry={refetch} />}
        {data && (
          <PlanDetails
            card={planCard(
              data.userProfile?.tier ?? "FREE",
              data.subscriptionStatus,
              platform,
            )}
            statusLine={(status) => statusText(status, t, locale)}
          />
        )}
        {problem && <BillingProblem problem={problem} />}
        {sheetData && (
          <View style={styles.sheet}>
            <PlanSheet
              data={{
                tier: sheetData.userProfile?.tier ?? "FREE",
                billing: sheetData.subscriptionStatus.billing,
                subscriptions: sheetData.subscriptionStatus.subscriptions,
                quotas: sheetData.allTierQuotas,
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
function BillingProblem({ problem }: { problem: StoreBillingProblem }) {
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
          platform={problem.store === "APP_STORE" ? "ios" : "android"}
          productId={problem.productId}
          testID="plan-billing-problem-manage"
        />
      )}
    </View>
  );
}
