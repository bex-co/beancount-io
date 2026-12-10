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
  useSubscriptionStatusQuery,
} from "@/generated-graphql/graphql";
import type { ColorTheme } from "@/types/theme-props";
import {
  planCard,
  statusPlan,
  type PlanCardStatus,
  type PlanPlatform,
} from "./plan-card";
import { PlanSheet } from "./plan-sheet/plan-sheet";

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
        {sheetData && (
          <View style={styles.sheet}>
            <PlanSheet
              data={{
                tier: sheetData.userProfile?.tier ?? "FREE",
                billing: sheetData.subscriptionStatus.billing,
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
