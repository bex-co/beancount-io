import { CardLoadFailure } from "@/components/card-load-failure";
import { useLedgerAccess } from "@/common/hooks/use-ledger-access";
import { useCallback, useMemo, useState } from "react";
import {
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useApolloClient } from "@apollo/client";
import { ColorTheme } from "@/types/theme-props";
import {
  fontSizes,
  fontWeights,
  gutter,
  relaxLineHeights,
  space,
  useTheme,
} from "@/common/theme";
import { contentColumn } from "@/common/content-column";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { GetLedgerIntervalTotalsDocument } from "@/generated-graphql/graphql";
import { LoadingTile } from "@/components/loading-tile";
import { FadeInView } from "@/components/crossfade";
import { HeaderTapArea } from "@/components/header-tap-area";
import {
  Button,
  DashboardCard,
  PILL_SLOP_V,
  TimeRangePills,
} from "@/components";
import { rangePillText } from "@/common/series-util";
import {
  LedgerGuard,
  LedgerOpening,
  useLedgerGuard,
} from "@/components/ledger-guard";
import { ThemedRefreshControl } from "@/components/dashboard-scroll-view";
import { useBudgetGroups } from "@/screens/budget-screen/hooks/use-budget-groups";
import { useScrollToBudget } from "@/screens/budget-screen/hooks/use-scroll-to-budget";
import {
  budgetFocusFromParams,
  budgetFocusIndex,
} from "@/screens/budget-screen/budget-focus";
import { useRouteParams } from "@/common/hooks/use-route-params";
import { BudgetGroupCard } from "@/screens/budget-screen/components/budget-group-card";
import {
  BUDGET_TIME_SPANS,
  DEFAULT_BUDGET_SPAN,
  TIME_SPAN_LABEL_KEYS,
  timeSpanToFilter,
  type BudgetTimeSpan,
} from "@/screens/budget-screen/selectors/budget-labels";
import {
  budgetCurrenciesByAccount,
  budgetInEffectDate,
  type BudgetGroup,
} from "@/screens/budget-screen/selectors/budget-selectors";

const ADD_HIT_SLOP = 8;

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.white,
    },
    // Matches the dashboard screens: side gutters, a top gutter because cards
    // only carry a bottom margin, and flexGrow so the empty and error states
    // stay inside the scrollable area and remain pull-to-refreshable.
    list: {
      // Capped centered column on iPad; a no-op on phones (w21/m2).
      ...contentColumn,
      paddingHorizontal: gutter,
      paddingTop: space.lg,
      paddingBottom: space.xxl,
      flexGrow: 1,
    },
    // The range pills' row already ends in the band that takes their taps, so
    // the first card keeps its 16 pt from the pills' drawing (w23-routine/418).
    listUnderPills: {
      paddingTop: space.lg - PILL_SLOP_V,
    },
    stateContainer: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: space.xl,
      paddingVertical: 40,
    },
    emptyIcon: {
      marginBottom: space.lg,
    },
    emptyTitle: {
      fontSize: fontSizes.xl,
      fontWeight: fontWeights.medium,
      color: theme.text01,
      marginBottom: space.sm,
      textAlign: "center",
    },
    emptyBody: {
      fontSize: fontSizes.md,
      color: theme.black80,
      textAlign: "center",
      marginBottom: space.xl,
      lineHeight: 22,
    },
    cta: {
      paddingHorizontal: space.xl,
    },
  });

/** Roughly a loaded card: header, stats, meter, chart. */
const CARD_SKELETON_HEIGHT = 320;

/** Skeleton in the same card the loaded state uses, so nothing shifts. */
function BudgetCardsSkeleton(): JSX.Element {
  return (
    <>
      <DashboardCard bleed>
        <LoadingTile height={CARD_SKELETON_HEIGHT} mx={gutter} />
      </DashboardCard>
      <DashboardCard bleed>
        <LoadingTile height={CARD_SKELETON_HEIGHT} mx={gutter} />
      </DashboardCard>
    </>
  );
}

const spanOptions = (t: ReturnType<typeof useTranslations>["t"]) =>
  BUDGET_TIME_SPANS.map((key) => ({
    key,
    ...rangePillText(t, TIME_SPAN_LABEL_KEYS[key]),
  }));

/** The first load, for `LedgerGuard`: pills and skeleton cards. */
function BudgetOpening(): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  return (
    <LedgerOpening title={t("budget")}>
      <TimeRangePills
        value={DEFAULT_BUDGET_SPAN}
        options={spanOptions(t)}
        onChange={() => undefined}
      />
      <View style={[styles.list, styles.listUnderPills]}>
        <BudgetCardsSkeleton />
      </View>
    </LedgerOpening>
  );
}

function BudgetScreenImpl(): JSX.Element {
  const baseStyles = useThemeStyle(getStyles);
  const { fontScale } = useWindowDimensions();
  const styles = useMemo(
    () => relaxLineHeights(baseStyles, fontScale),
    [baseStyles, fontScale],
  );
  // `.name` is the *resolved* theme — `themeVar` itself can hold "system".
  const { colorTheme: theme, name: themeName } = useTheme();
  const isDark = themeName === "dark";
  const { t } = useTranslations();
  const router = useRouter();
  const ledgerId = useLedgerGuard();
  const { canWrite } = useLedgerAccess();
  const client = useApolloClient();

  const [span, setSpan] = useState<BudgetTimeSpan>(DEFAULT_BUDGET_SPAN);
  const [refreshing, setRefreshing] = useState(false);
  const time = timeSpanToFilter(span);

  const { groups, loaded, loading, error, refetch } = useBudgetGroups(ledgerId);

  // A Home row opens the screen at its own budget's card (w23-routine/373).
  const { account: focusAccount, currency: focusCurrency } = useRouteParams<{
    account?: string;
    currency?: string;
  }>();
  const focusIndex = useMemo(
    () =>
      budgetFocusIndex(
        groups,
        budgetFocusFromParams({
          account: focusAccount,
          currency: focusCurrency,
        }),
      ),
    [groups, focusAccount, focusCurrency],
  );
  const { listRef, onScrollToIndexFailed, onCardLayout, release } =
    useScrollToBudget<BudgetGroup>(
      focusIndex,
      groups.length,
      loaded && !loading,
    );
  // A range change is the user's: the cards may change height, and the list
  // stays where they have it rather than being pulled back to the card.
  const changeSpan = (next: BudgetTimeSpan) => {
    release();
    setSpan(next);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      // The cards read actuals `cache-first`, so refreshing the directives
      // alone would leave the charts on stale numbers.
      await Promise.all([
        refetch(),
        client.refetchQueries({
          include: [GetLedgerIntervalTotalsDocument],
        }),
      ]);
    } catch {
      // The list shows its own failure with a Retry (w21/862).
    } finally {
      setRefreshing(false);
    }
  };

  // Stable across renders so the FlatList doesn't re-render every visible card
  // each time `refreshing` or the span toggles.
  const openAdd = useCallback(
    (group?: BudgetGroup) => {
      router.push({
        pathname: "/add-budget",
        params: group
          ? {
              ledger: ledgerId,
              account: group.account,
              // As the directive spells it: the form decides how, or whether,
              // the schema can write it (w23-routine/314).
              interval: group.interval,
              currency: group.currency,
              // Shown as the Amount placeholder, never prefilled (w21/034).
              currentAmount: group.amount,
              // An Update cannot be dated before it (w21/623).
              currentDate: budgetInEffectDate(group),
            }
          : {},
      });
    },
    [router, ledgerId],
  );

  // An account budgeted in two currencies: each card's spending in the other
  // is that card's, not "Not in total" here (w21/806).
  const budgetedByAccount = useMemo(
    () => budgetCurrenciesByAccount(groups),
    [groups],
  );
  const renderItem = useCallback(
    ({ item, index }: { item: BudgetGroup; index: number }) => (
      // Each card's layout tells the scroll to a Home row's card when it can
      // rest at the top, and when a card above has moved it (w23-routine/374).
      <View onLayout={() => onCardLayout(index)}>
        <BudgetGroupCard
          group={item}
          ledgerId={ledgerId}
          time={time}
          onUpdate={canWrite ? openAdd : undefined}
          budgetedCurrencies={budgetedByAccount.get(item.account)}
        />
      </View>
    ),
    [canWrite, ledgerId, time, openAdd, budgetedByAccount, onCardLayout],
  );

  const isFirstLoad = loading && groups.length === 0;
  const hasContent = isFirstLoad || groups.length > 0;
  const listStyle = [styles.list, hasContent && styles.listUnderPills];

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      <Stack.Screen
        options={{
          title: t("budget"),
          headerRight: () =>
            canWrite ? (
              <TouchableOpacity
                onPress={() => openAdd()}
                hitSlop={ADD_HIT_SLOP}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={t("budgetAdd")}
              >
                <Ionicons
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                  name="add"
                  size={26}
                  color={theme.black}
                />
                <HeaderTapArea hitSlop={ADD_HIT_SLOP} />
              </TouchableOpacity>
            ) : null,
        }}
      />

      {/* Kept mounted through the first load so the list doesn't shift when
          the skeleton gives way to real cards. */}
      {hasContent && (
        <TimeRangePills
          value={span}
          options={spanOptions(t)}
          onChange={changeSpan}
        />
      )}

      {isFirstLoad ? (
        <View style={listStyle}>
          <BudgetCardsSkeleton />
        </View>
      ) : (
        <FadeInView fill>
          <FlatList
            ref={listRef}
            data={groups}
            keyExtractor={(group) => `${group.account}::${group.currency}`}
            contentContainerStyle={listStyle}
            alwaysBounceVertical
            showsVerticalScrollIndicator={false}
            indicatorStyle={isDark ? "white" : "default"}
            refreshControl={
              <ThemedRefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
              />
            }
            // Cards fetch their own actuals on mount, so an off-screen budget
            // costs nothing until it scrolls into view.
            initialNumToRender={3}
            windowSize={5}
            onScrollToIndexFailed={onScrollToIndexFailed}
            onScrollBeginDrag={release}
            onScrollToTop={release}
            renderItem={renderItem}
            ListEmptyComponent={
              error ? (
                // One message with its retry under it, leading at the top of
                // the list as on Accounts; the list's gutter is its inset
                // (w23-routine/352).
                <CardLoadFailure
                  flush
                  message={t("budgetLoadFailed")}
                  onRetry={() => onRefresh()}
                />
              ) : (
                <View style={styles.stateContainer}>
                  <Ionicons
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    name="wallet-outline"
                    size={48}
                    color={theme.black60}
                    style={styles.emptyIcon}
                  />
                  <Text
                    key={`empty-title-${fontScale}`}
                    style={styles.emptyTitle}
                  >
                    {t("budgetNoBudgetsFound")}
                  </Text>
                  <Text
                    key={`empty-body-${fontScale}`}
                    style={styles.emptyBody}
                  >
                    {t(
                      canWrite
                        ? "budgetNoBudgetsFoundDescription"
                        : "budgetNoBudgetsFoundReader",
                    )}
                  </Text>
                  {canWrite && (
                    <Button style={styles.cta} onPress={() => openAdd()}>
                      {t("budgetEmptyStateCta")}
                    </Button>
                  )}
                </View>
              )
            }
          />
        </FadeInView>
      )}
    </SafeAreaView>
  );
}

export function BudgetScreen(): JSX.Element {
  return (
    <LedgerGuard opening={<BudgetOpening />}>
      <BudgetScreenImpl />
    </LedgerGuard>
  );
}
