import { budgetPanelEmptyKey } from "../selectors/budget-panel-empty";
import { isolateAccountPath } from "@/common/bidi";
import { AccountText } from "@/components/account-text";
import { WholeWords } from "@/components/whole-words";
import { useMemo } from "react";
import { BudgetSkeleton } from "./home-skeletons";
import { selectCardLoadState } from "@/common/apollo/card-load-state";
import { CardLoadFailure } from "@/components/card-load-failure";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { useRouter } from "expo-router";
import { ColorTheme } from "@/types/theme-props";
import {
  fontSizes,
  prefersStackedLayout,
  rowMinHeight,
  space,
} from "@/common/theme";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  formatMoneyWithCurrency,
  formatSignedMoneyWithCurrency,
} from "@/common/number-utils";
import { AmountText, DashboardCard } from "@/components";
import { FadeInView } from "@/components/crossfade";
import { BudgetMeter } from "@/screens/budget-screen/components/budget-meter";
import { statusTone } from "@/screens/budget-screen/selectors/select-budget-card-stats";
import { notInTotalNotes } from "@/common/balance-display";
import { useAccountCloseDates } from "@/common/hooks/use-account-close-dates";
import { closedBefore } from "@/common/account-close-dates";
import { useToday } from "@/common/hooks/use-today";
import { useBudgetGroups } from "@/screens/budget-screen/hooks/use-budget-groups";
import {
  budgetRoute,
  type BudgetFocus,
} from "@/screens/budget-screen/budget-focus";
import { useBudgetPanel } from "@/screens/home-screen/hooks/use-budget-panel";
import {
  budgetPanelRowAccessibilityValue,
  type BudgetPanelRow,
} from "@/screens/home-screen/selectors/select-budget-panel";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { useGuest } from "@/common/guest/guest-context";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    // Each row is a 44 pt target, its drawing centred in it. A 27 pt row 12 pt
    // from the next took no tap a little above or below it, and a slop could
    // not reach 44 pt without stealing the neighbour's taps, so the gap moved
    // into the rows (w23-routine/417).
    row: {
      minHeight: rowMinHeight,
      paddingVertical: space.sm,
      justifyContent: "center",
    },
    // Amounts that leave too little room for a word of the account take a line of
    // their own, trailing: beside two rial amounts at xxxLarge the row had no
    // name at all (w23-routine/591).
    rowHeader: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "baseline",
      justifyContent: "flex-end",
      marginBottom: space.xs,
    },
    // At large text sizes the account takes the row and the amounts sit under
    // it, trailing: beside them both "Housing:Rent" and "Housing:Utilities" read
    // "Housing…" (w21/685).
    rowHeaderStacked: {
      flexDirection: "column",
      flexWrap: "nowrap",
      alignItems: "stretch",
    },
    amountsStacked: {
      alignSelf: "flex-end",
    },
    account: {
      fontSize: fontSizes.md,
      color: theme.text01,
      marginEnd: space.sm,
      textAlign: LEADING_TEXT_ALIGN,
    },
    // Two amounts too long for one line break at their slash, the second under
    // the end of the first.
    amounts: {
      fontSize: fontSizes.sm,
      color: theme.black80,
      textAlign: "right",
    },
    notInTotal: {
      marginTop: space.xs,
      fontSize: fontSizes.xs,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    // One line and its padding are 33 pt, short of a target (w23-routine/472).
    emptyRow: {
      minHeight: rowMinHeight,
      paddingVertical: space.sm,
      justifyContent: "center",
    },
    emptyText: {
      fontSize: fontSizes.md,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
  });

type BudgetCardProps = {
  /** Whether the viewer may set a budget; a reader is not asked to (w21/868). */
  canWrite?: boolean;
  ledgerId?: string;
  refreshSignal?: number;
};

/**
 * Home panel: the few budgets closest to their limit, each as a progress row.
 * Taps through to the full budget page.
 */
export function BudgetCard({
  canWrite = true,
  ledgerId,
  refreshSignal = 0,
}: BudgetCardProps): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const { t, locale } = useTranslations();
  // Keyed on the text size: iOS keeps a Text's old measurement when it
  // changes with the app open (mobile/AGENTS.md; w21/015).
  const { fontScale } = useWindowDimensions();
  const stacked = prefersStackedLayout(fontScale);
  const router = useRouter();
  const guest = useGuest();

  const {
    groups,
    loaded: groupsLoaded,
    loading: groupsLoading,
    error: groupsError,
    refetch: refetchGroups,
  } = useBudgetGroups(ledgerId, refreshSignal);
  // A budget on an account that closed before today has nothing left to track:
  // a former job's income target read "Below target" every month and outranked
  // real overspends (w21/398).
  const closeDates = useAccountCloseDates(ledgerId);
  const today = useToday();
  const liveGroups = useMemo(
    () => groups.filter((g) => !closedBefore(g.account, today, closeDates)),
    [groups, today, closeDates],
  );
  const {
    rows,
    loading: rowsLoading,
    failed: rowsFailed,
    retry: retryRows,
  } = useBudgetPanel({
    ledgerId,
    groups: liveGroups,
    refreshSignal,
  });
  // A failed read is not "no budgets" and not "$0.00 spent" (w21/080).
  const groupsFailed =
    selectCardLoadState({
      loading: groupsLoading,
      hasData: groupsLoaded,
      error: groupsError,
    }) === "failed";

  // A row opens Budget at its own card; the two lists are in different orders,
  // so the top of Budget was rarely the budget tapped (w23-routine/373).
  const openBudget = (focus?: BudgetFocus) => {
    if (guest) {
      guest.requestSignIn();
      return;
    }
    router.push(budgetRoute(focus));
  };
  const openAllBudgets = () => openBudget();

  // `useBudgetPanel` settles to no rows for a ledger with no budgets, so an
  // empty `rows` with nothing in flight is the genuine empty state.
  const showSkeleton = (groupsLoading || rowsLoading) && rows.length === 0;

  const renderRow = (row: BudgetPanelRow) => (
    <TouchableOpacity
      key={`${row.account}::${row.currency}`}
      testID={`budget-row-${row.account}-${row.currency}`}
      style={styles.row}
      onPress={() => openBudget(row)}
      accessibilityRole="button"
      accessibilityLabel={row.account}
      accessibilityHint={guest ? t("guestSignInHint") : undefined}
      // The label collapses this subtree, so the amounts and the meter would
      // otherwise reach assistive tech not at all. `accessibilityValue.text` is
      // spoken after the label and repeats nothing from it.
      accessibilityValue={{
        text: budgetPanelRowAccessibilityValue(row, t, locale),
      }}
    >
      <View style={[styles.rowHeader, stacked && styles.rowHeaderStacked]}>
        <WholeWords text={row.shortAccount} style={styles.account}>
          <AccountText
            key={`account-${fontScale}`}
            style={styles.account}
            // The Budget card's rule (w23-routine/382): the account wraps at its
            // colons onto up to three lines and loses its head, never its leaf.
            // One tail-cut line read "Entertainment:Streami…" at AX2, and two
            // budgets under the same parent read the same.
            numberOfLines={3}
            ellipsizeMode="head"
            account={row.shortAccount}
            format={isolateAccountPath}
          />
        </WholeWords>
        <AmountText style={[styles.amounts, stacked && styles.amountsStacked]}>
          {`${formatSignedMoneyWithCurrency(row.actualExact ?? row.actual, row.currency, false, row.scale)} / ${formatMoneyWithCurrency(row.budgetExact ?? row.budget, row.currency, row.scale)}`}
        </AmountText>
      </View>
      {/* Neutral while the period is in progress, as on the Budget screen. */}
      <BudgetMeter percent={row.progressPercent} favorable={statusTone(row)} />
      {notInTotalNotes(row.notInTotal, t).map((note) => (
        <Text key={`${note}-${fontScale}`} style={styles.notInTotal}>
          {note}
        </Text>
      ))}
    </TouchableOpacity>
  );

  const renderBody = () => {
    if (showSkeleton) {
      return <BudgetSkeleton />;
    }
    // Flush: the card's content padding already lines it up with the title
    // (w23-routine/352).
    if (groupsFailed) {
      return <CardLoadFailure flush onRetry={() => refetchGroups()} />;
    }
    if (rowsFailed) {
      return <CardLoadFailure flush onRetry={retryRows} />;
    }
    if (rows.length === 0) {
      // A brand-new feature people won't look for: the panel keeps a row that
      // says what a budget is for rather than disappearing.
      return (
        <FadeInView>
          <TouchableOpacity
            style={styles.emptyRow}
            onPress={openAllBudgets}
            accessibilityRole="button"
            accessibilityHint={guest ? t("guestSignInHint") : undefined}
          >
            <Text key={`empty-${fontScale}`} style={styles.emptyText}>
              {t(budgetPanelEmptyKey(Boolean(guest), canWrite))}
            </Text>
          </TouchableOpacity>
        </FadeInView>
      );
    }
    return <FadeInView>{rows.map(renderRow)}</FadeInView>;
  };

  return (
    // A guest has no Budget screen to see: the tap would only open sign-in,
    // unlabelled (w21/293).
    <DashboardCard
      title={t("budget")}
      onSeeAll={guest ? undefined : openAllBudgets}
    >
      {renderBody()}
    </DashboardCard>
  );
}
