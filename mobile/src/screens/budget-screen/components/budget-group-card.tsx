import { isolateAccountPath } from "@/common/bidi";
import { formatLedgerDate } from "@/common/date-format";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { AccountText } from "@/components/account-text";
import { FadeInView } from "@/components/crossfade";
import { ColorTheme } from "@/types/theme-props";
import {
  fontSizes,
  fontWeights,
  gutter,
  prefersStackedLayout,
  space,
  useTheme,
} from "@/common/theme";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  formatMoneyWithCurrency,
  formatPercentWhole,
  formatSignedMoneyWithCurrency,
  wholeProgressPercent,
} from "@/common/number-utils";
import { AmountText, DashboardCard, StaleDataBanner } from "@/components";
import { HERO_AMOUNT_FIT } from "@/components/amount-text/hero-amount-fit";
import { LoadingTile } from "@/components/loading-tile";
import {
  BudgetBarChartD3,
  LEGEND_HEIGHT,
} from "@/common/d3/budget-bar-chart-d3";
import { useToday } from "@/common/hooks/use-today";
import { useAccountCloseDates } from "@/common/hooks/use-account-close-dates";
import { budgetEndsOn, budgetHasEnded } from "@/common/account-close-dates";
import { useBudgetActuals } from "@/screens/budget-screen/hooks/use-budget-actuals";
import {
  groupDirection,
  budgetDisplayScale,
  type BudgetGroup,
} from "@/screens/budget-screen/selectors/budget-selectors";
import {
  selectBudgetCardStats,
  selectBudgetedPeriods,
  selectPointFavorability,
  statusTone,
} from "@/screens/budget-screen/selectors/select-budget-card-stats";
import {
  budgetChartSummary,
  intervalLabelKey,
  periodAxisLabel,
  timeWindowEnd,
  STATUS_LABEL_KEYS,
} from "@/screens/budget-screen/selectors/budget-labels";
import { withYearMarks } from "@/common/d3/axis-year-marks";
import { BudgetHistoryRows } from "@/screens/budget-screen/components/budget-history-rows";
import { BudgetMeter } from "@/screens/budget-screen/components/budget-meter";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { notInTotalNotes } from "@/common/balance-display";
import { iconActionSize } from "@/common/theme/spacing";

const CHART_HEIGHT = 190;
/**
 * "Update Budget" is drawn 21 pt tall at the default text size: its 14 pt
 * label's 17 pt line with 2 pt of padding above and below.
 */
const UPDATE_HEIGHT = 17 + space.xxs * 2;
/**
 * A 44 pt target without moving the header: a tap a little above or below the
 * button missed it (w23-routine/417). Above is the card's padding, below the
 * badges, neither of them a control.
 */
const UPDATE_HIT_SLOP = {
  top: (iconActionSize - UPDATE_HEIGHT) / 2,
  bottom: (iconActionSize - UPDATE_HEIGHT) / 2,
  left: space.sm,
  right: space.sm,
};

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    header: {
      paddingHorizontal: gutter,
      marginBottom: space.md,
    },
    titleRow: {
      flexDirection: "row",
      alignItems: "center",
    },
    // Accessibility text sizes: the account gets the full width and Update
    // Budget moves under it, as DashboardCard stacks its title and action.
    titleStacked: {
      flexDirection: "column",
      alignItems: "flex-start",
    },
    // `flex: 1` sizes the row's title; in a column it would collapse it.
    accountStacked: {
      flex: 0,
      alignSelf: "stretch",
    },
    updateButtonStacked: {
      marginStart: 0,
      marginTop: space.xxs,
    },
    account: {
      flex: 1,
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      color: theme.text01,
      textAlign: LEADING_TEXT_ALIGN,
    },
    updateButton: {
      marginStart: space.sm,
      paddingVertical: space.xxs,
    },
    // Matches DashboardCard's "see all" action, the card-level affordance this
    // sits in place of.
    updateText: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.primary,
    },
    badgeRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      marginTop: space.xs,
    },
    badge: {
      borderRadius: 6,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.black40,
      paddingHorizontal: space.sm,
      paddingVertical: 2,
      marginEnd: space.xs,
      marginTop: space.xxs,
    },
    badgeText: {
      fontSize: fontSizes.xs,
      color: theme.black80,
    },
    // The fill is the page's quiet grey and the text is the primary text colour,
    // both 4.5:1 or better in both themes; the status shows in the border, not
    // in text that failed contrast ("Above target" was 2.22:1 in dark)
    // (w21/482).
    statusBadge: {
      backgroundColor: theme.black20,
      borderWidth: 1,
      borderRadius: 6,
      paddingHorizontal: space.sm,
      paddingVertical: 2,
      marginEnd: space.xs,
      marginTop: space.xxs,
    },
    statusText: {
      fontSize: fontSizes.xs,
      fontWeight: fontWeights.medium,
      color: theme.text01,
    },
    // An amount that does not fit beside the others takes a new line, at its full
    // size. In fixed thirds a million dollars broke at the default size
    // ("$1,250,000.0" / "0"), and shrunk to a third, a billion rupiah would be
    // drawn smaller than its label (w23-routine/586).
    stats: {
      flexDirection: "row",
      flexWrap: "wrap",
      rowGap: space.sm,
      paddingHorizontal: gutter,
      marginBottom: space.md,
    },
    // As wide as its amount and a gap need; small amounts share the card in
    // equal thirds. Never `flex: 1` here: such a stat has no width of its own to
    // wrap by, and Yoga caches its basis, so after a live AX2 → large change a
    // Variance mounted later (LY → 1Y) was squeezed (w23-routine/419).
    stat: {
      flexGrow: 1,
      minWidth: "25%",
      paddingEnd: space.sm,
    },
    // From the stacking threshold a long label ("Abweichung", "Отклонение")
    // needs the card's whole width (w22/034): the stats take a line each, label
    // above amount.
    statsStacked: {
      flexDirection: "column",
      flexWrap: "nowrap",
    },
    statLabel: {
      fontSize: fontSizes.xs,
      color: theme.black80,
      marginBottom: space.xxs,
      textAlign: LEADING_TEXT_ALIGN,
    },
    statValue: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      color: theme.text01,
    },
    progressWrap: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: gutter,
      marginBottom: space.md,
    },
    meter: {
      flex: 1,
    },
    // The share of target, written beside the meter as the dashboard writes
    // it: "In progress" reads with how far along it is (w23-routine/315).
    percent: {
      flexShrink: 0,
      marginStart: space.sm,
      fontSize: fontSizes.xs,
      color: theme.black80,
    },
    notInTotal: {
      fontSize: fontSizes.xs,
      color: theme.black80,
      paddingHorizontal: gutter,
      marginBottom: space.md,
      textAlign: LEADING_TEXT_ALIGN,
    },
    chartWrap: {
      paddingHorizontal: gutter,
    },
    errorText: {
      paddingHorizontal: gutter,
      fontSize: fontSizes.md,
      color: theme.errorText,
      textAlign: LEADING_TEXT_ALIGN,
    },
  });

type BudgetGroupCardProps = {
  group: BudgetGroup;
  ledgerId: string;
  /** Fava time filter for the actuals query; undefined means all time. */
  time?: string;
  /** Opens the form pre-filled to add a newer-dated entry for this budget. */
  onUpdate?: (group: BudgetGroup) => void;
  /** Currencies its account budgets on cards of their own (w21/806). */
  budgetedCurrencies?: readonly string[];
};

/**
 * One card per account+currency budget: the numbers that answer "am I on
 * track?" up top, then the period-by-period chart behind them.
 */
export function BudgetGroupCard({
  group,
  ledgerId,
  time,
  onUpdate,
  budgetedCurrencies,
}: BudgetGroupCardProps): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const { t, locale } = useTranslations();
  // At AX2 the row left the account a few letters — "Ex…ing", "Ex…ries" —
  // so budgets could not be told apart (w21/027).
  const { fontScale } = useWindowDimensions();
  const stacked = prefersStackedLayout(fontScale);

  const direction = groupDirection(group);
  const { currency } = group;
  // The day a budget dated after it has not started on (w21/301).
  const today = useToday();

  // A budget on a closed account ends with it (w21/398).
  const closeDates = useAccountCloseDates(ledgerId);
  const endsOn = budgetEndsOn(group.account, closeDates);
  const { series, loading, error, stale, settled } = useBudgetActuals({
    ledgerId,
    group,
    currency,
    time,
    direction,
    endsOn,
    budgetedCurrencies,
  });

  // While the current period's read is pending or failed there is nothing to
  // judge: the budget alone, never a $0 actual and a green "Below target".
  // The period still running reads "In progress" until it is above target,
  // as on the dashboard (w23-routine/315).
  const stats = selectBudgetCardStats(
    group,
    settled ? series : [],
    today,
    endsOn,
  );
  const favorables = selectPointFavorability(
    series,
    direction,
    group.budgetHistory,
    today,
    group.currency,
    endsOn,
  );

  // One object so the chart and its spoken summary can never describe different
  // series.
  // A window that ended before today ends its last period with it (w21/764);
  // one running through today keeps the period's own end (w21/219).
  const windowEnd = timeWindowEnd(time, today);
  const periodLabels = series.map((point) =>
    periodAxisLabel(
      point.date,
      group.interval,
      t,
      locale,
      windowEnd !== undefined && windowEnd < today ? windowEnd : undefined,
      group.fiscalYearEnd,
    ),
  );
  const periodDates = series.map((point) => point.date);
  const chartSeries = {
    // A year where it changes, so a 12-month window's two Octobers differ
    // (w21/497); the spoken summary names its own years.
    labels: withYearMarks(periodLabels, periodDates, locale),
    actuals: series.map((point) => point.actual),
    budgets: series.map((point) => point.budget),
    favorables,
    currency,
  };

  const scale = budgetDisplayScale(group.budgetHistory);
  // The figures as the ledger's decimals, so 9007199254740993 keeps its last
  // digit (w4/1039).
  const formatAmount = (value: string) =>
    formatMoneyWithCurrency(value, currency, scale);

  // Spending in another currency could turn the status around: none is
  // given, and the variance and meter read neutral (w21/709), as they do
  // while the period is in progress.
  const tone = statusTone(stats);
  const statusColor =
    tone === null ? theme.text01 : tone ? theme.successText : theme.errorText;
  const [notInTotalNote] = notInTotalNotes(stats.notInTotal, t);

  // Each stat is one accessibility element read "Budget, $40.00", with the
  // strings it draws. As separate Texts the row read its three labels and
  // then three bare amounts, the red Variance fifth (w23-routine/441).
  const budgetText = formatAmount(stats.budgetExact);
  const actualText =
    stats.actualExact === null
      ? null
      : formatSignedMoneyWithCurrency(
          stats.actualExact,
          currency,
          false,
          scale,
        );
  const varianceText =
    stats.varianceExact === null
      ? null
      : formatSignedMoneyWithCurrency(
          stats.varianceExact,
          currency,
          true,
          scale,
        );
  const statLabel = (label: string, value: string) => `${label}, ${value}`;
  // Never "100%" beside "Above target", nor "0%" beside a spend
  // (w23-routine/370): what Home's row speaks.
  const wholePercent =
    stats.progressPercent !== null && stats.budget > 0
      ? wholeProgressPercent(stats.progressPercent)
      : null;

  return (
    // `bleed`: every section below applies its own gutter so the chart and the
    // history rows can run edge to edge.
    <DashboardCard bleed>
      <View style={styles.header}>
        <View style={[styles.titleRow, stacked && styles.titleStacked]}>
          <AccountText
            // Remeasured on a live size change (mobile/AGENTS.md).
            key={`account-${fontScale}`}
            style={[styles.account, stacked && styles.accountStacked]}
            // As on New Transaction and transaction detail (w23-routine/379,
            // /380): at every size the account wraps at its colons and, out of
            // room on the last line, loses its head, never its leaf. One
            // middle-ellipsized line made two budgets that differ in a middle
            // segment read the same at the default size, and two unbreakable
            // lines split a word at AX2 (w23-routine/382).
            numberOfLines={3}
            ellipsizeMode="head"
            account={group.account}
            format={isolateAccountPath}
          />
          {onUpdate && !budgetHasEnded(endsOn, today) && (
            <TouchableOpacity
              style={[
                styles.updateButton,
                stacked && styles.updateButtonStacked,
              ]}
              onPress={() => onUpdate(group)}
              hitSlop={UPDATE_HIT_SLOP}
              accessibilityRole="button"
              // Which budget: every card's button read "Update" (w21/142).
              accessibilityLabel={t("budgetUpdateNamed", {
                account: group.account,
                currency,
              })}
            >
              <Text key={`update-${fontScale}`} style={styles.updateText}>
                {t("budgetUpdate")}
              </Text>
            </TouchableOpacity>
          )}
        </View>
        <View style={styles.badgeRow}>
          <View style={styles.badge}>
            <Text key={`interval-${fontScale}`} style={styles.badgeText}>
              {t(intervalLabelKey(group.interval))}
            </Text>
          </View>
          <View style={styles.badge}>
            <Text key={`currency-${fontScale}`} style={styles.badgeText}>
              {currency}
            </Text>
          </View>
          {stats.startsOn !== null && (
            // Not yet in effect: neutral, never "Above target" (w21/101).
            <View style={[styles.statusBadge, { borderColor: theme.black60 }]}>
              <Text key={`starts-on-${fontScale}`} style={styles.statusText}>
                {t("budgetStartsOn", {
                  date: formatLedgerDate(stats.startsOn, locale),
                })}
              </Text>
            </View>
          )}
          {stats.status !== null && (
            <View
              style={[
                styles.statusBadge,
                { borderColor: tone === null ? theme.black60 : statusColor },
              ]}
            >
              <Text key={`status-${fontScale}`} style={styles.statusText}>
                {t(STATUS_LABEL_KEYS[stats.status])}
              </Text>
            </View>
          )}
        </View>
      </View>

      <View style={[styles.stats, stacked && styles.statsStacked]}>
        <View
          style={styles.stat}
          accessible
          accessibilityLabel={statLabel(t("budget"), budgetText)}
        >
          <Text key={`budget-${fontScale}`} style={styles.statLabel}>
            {t("budget")}
          </Text>
          <AmountText style={styles.statValue} {...HERO_AMOUNT_FIT}>
            {budgetText}
          </AmountText>
        </View>
        {actualText !== null && (
          <View
            style={styles.stat}
            accessible
            accessibilityLabel={statLabel(t("budgetActual"), actualText)}
          >
            <Text key={`actual-${fontScale}`} style={styles.statLabel}>
              {t("budgetActual")}
            </Text>
            <AmountText style={styles.statValue} {...HERO_AMOUNT_FIT}>
              {actualText}
            </AmountText>
          </View>
        )}
        {varianceText !== null && (
          <View
            style={styles.stat}
            accessible
            accessibilityLabel={statLabel(t("budgetVariance"), varianceText)}
          >
            <Text key={`variance-${fontScale}`} style={styles.statLabel}>
              {t("budgetVariance")}
            </Text>
            <AmountText
              style={[styles.statValue, { color: statusColor }]}
              {...HERO_AMOUNT_FIT}
            >
              {varianceText}
            </AmountText>
          </View>
        )}
      </View>

      {stats.progressPercent !== null && (
        <View
          style={styles.progressWrap}
          // One stop, "25% used" as Home's row says it: the meter is no
          // element, so "25%" alone said nothing of what (w23-routine/441).
          // An income target is reached, not used up (w21/790).
          accessible={wholePercent !== null}
          accessibilityLabel={
            wholePercent === null
              ? undefined
              : t(
                  direction === -1
                    ? "budgetPercentReached"
                    : "budgetPercentUsed",
                  { percent: wholePercent },
                )
          }
        >
          <View style={styles.meter}>
            <BudgetMeter percent={stats.progressPercent} favorable={tone} />
          </View>
          {wholePercent !== null && (
            <Text key={`percent-${fontScale}`} style={styles.percent}>
              {formatPercentWhole(wholePercent)}
            </Text>
          )}
        </View>
      )}
      {notInTotalNote !== undefined && (
        <Text key={`not-in-total-${fontScale}`} style={styles.notInTotal}>
          {notInTotalNote}
        </Text>
      )}

      {stale ? <StaleDataBanner /> : null}
      <View style={styles.chartWrap}>
        {loading && series.length === 0 ? (
          <LoadingTile height={CHART_HEIGHT + LEGEND_HEIGHT} />
        ) : error ? (
          <Text key={`error-${fontScale}`} style={styles.errorText}>
            {t("budgetLoadFailed")}
          </Text>
        ) : (
          <FadeInView>
            <BudgetBarChartD3
              {...chartSeries}
              accessibilityLabel={budgetChartSummary(
                {
                  ...chartSeries,
                  labels: periodLabels,
                  dates: periodDates,
                  direction,
                  budgeted: selectBudgetedPeriods(
                    series,
                    group.budgetHistory,
                    today,
                  ),
                },
                t,
              )}
              height={CHART_HEIGHT}
            />
          </FadeInView>
        )}
      </View>

      <BudgetHistoryRows group={group} ledgerId={ledgerId} />
    </DashboardCard>
  );
}
