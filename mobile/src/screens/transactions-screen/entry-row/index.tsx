import React, { useCallback, useState } from "react";
import {
  LayoutChangeEvent,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import type { RootNames } from "@/common/account-root";
import { useLedgerRootNames } from "@/common/hooks/use-ledger-root-names";
import { useOperatingCurrency } from "@/common/hooks/use-operating-currency";
import {
  amountOverflows,
  fontSizes,
  fontWeights,
  gutter,
  prefersStackedLayout,
  ROW_AMOUNT_SHARE,
  rowMinHeight,
  rowPaddingVertical,
  space,
  useTheme,
  withAlpha,
} from "@/common/theme";
import { AmountText } from "@/components/amount-text";
import { HERO_AMOUNT_FIT } from "@/components/amount-text/hero-amount-fit";
import {
  AccountTypeIcon,
  ROW_ICON_SPACE,
} from "@/components/account-type-icon";
import { ColorTheme } from "@/types/theme-props";
import {
  JournalDirectiveType,
  isJournalTransaction,
  isJournalOpen,
  isJournalClose,
} from "../types";
import { getEntryPostings } from "../utils/entry-utils";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { selectEntryRowAmount } from "./format-entry-row-amount";
import { entryRowSecondaryText, entryRowTitle } from "./entry-row-secondary";
import { entryRowDateLine, entryRowUpcomingLine } from "./entry-row-date";
import { entryFlagBadge } from "./entry-row-flag";
import { entryRowAccessibilityLabel } from "./entry-row-accessibility-label";

/** Opacity of the neutral chip's black80 tint (the icon tiles' light tint). */
const NEUTRAL_BADGE_TINT = 0.14;

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: gutter,
      paddingVertical: rowPaddingVertical,
      minHeight: rowMinHeight,
      // No background: rows inherit their container's color so they sit on the
      // DashboardCard (theme.controlFill) in the home/reports cards and on the
      // screen (theme.white) in the transactions and journal lists. Hardcoding theme.white
      // made rows punch a page-colored hole through the cards in both themes.
    },
    // Accessibility text sizes (see `prefersStackedLayout`), or an amount
    // wider than its share of the row (`amountOverflows`) at any size: the
    // amount moves under the icon and name instead of taking the width the
    // name needs, so a payee beside a 19-character amount at AX1, or beside an
    // 18-decimal ETH quantity at the default size, is no longer cut to "Q2…".
    rowStacked: {
      flexDirection: "column",
      alignItems: "stretch",
    },
    stackedMain: {
      flexDirection: "row",
      alignItems: "center",
    },
    middle: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    name: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      flexShrink: 1,
      textAlign: LEADING_TEXT_ALIGN,
    },
    nameColumn: {
      flexShrink: 1,
    },
    secondary: {
      fontSize: fontSizes.sm,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    badge: {
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 4,
      backgroundColor: theme.warning,
    },
    badgeText: {
      fontSize: fontSizes.xs,
      fontWeight: fontWeights.medium,
      color: theme.onWarning,
    },
    // A forecast, a pad or another flag: noted, not a warning. The row has no
    // background, so the chip is a tint of whatever it sits on rather than a
    // fill of its own: an opaque black10 was exactly the DashboardCard's
    // controlFill, and on Home and Reports "Pad" read as bare text against
    // the amount (w23-routine/342). The tint stands 1.19:1 or more off the
    // page and the card in both themes; its label is black90, because no
    // visible fill over the light card keeps black80 at 4.5:1.
    neutralBadge: {
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 4,
      backgroundColor: withAlpha(theme.black80, NEUTRAL_BADGE_TINT),
    },
    neutralBadgeText: {
      fontSize: fontSizes.xs,
      fontWeight: fontWeights.medium,
      color: theme.black90,
    },
    // Under the name, or under the amount where that has a line of its own.
    badgeLine: {
      alignSelf: "flex-start",
      marginTop: 4,
      marginStart: ROW_ICON_SPACE,
    },
    badgeLineStacked: {
      marginStart: 0,
    },
    typeLabel: {
      fontSize: fontSizes.xs,
      color: theme.black80,
      flexShrink: 1,
    },
    amount: {
      fontSize: fontSizes.md,
      marginStart: space.sm,
      flexShrink: 0,
    },
    amountStacked: {
      marginStart: 0,
      marginTop: 2,
      alignSelf: "flex-start",
      textAlign: LEADING_TEXT_ALIGN,
    },
    amountPositive: {
      color: theme.successText,
    },
    amountNeutral: {
      color: theme.black90,
    },
  });

const getDisplayInfo = (
  entry: JournalDirectiveType,
  mixedLabel: string,
  untitledLabel: string,
  operatingCurrency: string | undefined,
  roots: RootNames,
  accountFilter: string | undefined,
): { name: string; amountStr: string; isPositive: boolean | null } => {
  if (isJournalOpen(entry)) {
    const currencies = entry.currencies?.join(", ") ?? "";
    return { name: entry.account, amountStr: currencies, isPositive: null };
  }

  if (isJournalClose(entry)) {
    return { name: entry.account, amountStr: "", isPositive: null };
  }

  if (!isJournalTransaction(entry)) {
    return {
      name: entry.directive_type,
      amountStr: "",
      isPositive: null,
    };
  }

  // A bare transaction is titled in the app's language, not by its English
  // directive type (w21/241).
  const name = entryRowTitle(entry) ?? untitledLabel;

  return {
    name,
    ...selectEntryRowAmount(
      entry,
      mixedLabel,
      operatingCurrency,
      roots,
      accountFilter,
    ),
  };
};

interface EntryRowProps {
  entry: JournalDirectiveType;
  onPress?: () => void;
  /**
   * Show the entry's date under its name, judged against this day (the cards
   * that list recent entries have no date headers; w21/261).
   */
  dateToday?: string;
  /**
   * Mark an entry dated after this day "Upcoming", on a list whose date
   * headers already name the day (Transactions; w21/746).
   */
  upcomingAfter?: string;
  /**
   * Active account filter on the list (e.g. `Assets:Cash`). When set, the row
   * shows the signed net change of the matching postings rather than the whole
   * transaction's headline amount (w23-routine/245).
   */
  accountFilter?: string;
}

export const EntryRow: React.FC<EntryRowProps> = ({
  entry,
  onPress,
  dateToday,
  upcomingAfter,
  accountFilter,
}) => {
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const { fontScale } = useWindowDimensions();
  // Accessibility text sizes stack every row and let its name wrap.
  const largeText = prefersStackedLayout(fontScale);
  const [rowWidth, setRowWidth] = useState(0);
  const onRowLayout = useCallback(
    (event: LayoutChangeEvent) => setRowWidth(event.nativeEvent.layout.width),
    [],
  );

  const { t, locale } = useTranslations();
  const operatingCurrency = useOperatingCurrency();
  const roots = useLedgerRootNames();
  const { name, amountStr, isPositive } = getDisplayInfo(
    entry,
    t("multiplePostings"),
    t("transaction"),
    operatingCurrency,
    roots,
    accountFilter,
  );
  // A row whose amount is wider than its share stacks at any size; until the
  // row is measured it keeps the side-by-side geometry.
  const stacked =
    largeText ||
    amountOverflows(
      amountStr,
      fontSizes.md,
      fontScale,
      (rowWidth - 2 * gutter) * ROW_AMOUNT_SHARE,
    );
  const narration = isJournalTransaction(entry)
    ? entryRowSecondaryText(entry)
    : null;
  const secondary =
    dateToday !== undefined
      ? entryRowDateLine({
          date: entry.date,
          today: dateToday,
          locale,
          upcomingLabel: t("entryUpcoming"),
          secondary: narration,
        })
      : upcomingAfter !== undefined
        ? entryRowUpcomingLine({
            date: entry.date,
            today: upcomingAfter,
            upcomingLabel: t("entryUpcoming"),
            secondary: narration,
          })
        : narration;
  const badge = isJournalTransaction(entry)
    ? entryFlagBadge(entry.flag, entry.not_booked === true)
    : null;
  // "Not booked, not counted" is a sentence, not a mark: beside the name it
  // left a refused sale with no payee and no narration (w23-routine/543). That
  // row is laid out as if it had no badge, and the sentence gets a line of its
  // own below, as wide as the row, where it fits in every language.
  const notBooked = badge?.kind === "notBooked";
  const badgeText =
    badge === null
      ? null
      : badge.kind === "pending"
        ? "!"
        : badge.kind === "notBooked"
          ? t("entryNotBooked")
          : badge.kind === "forecast"
            ? t("entryForecast")
            : badge.kind === "padding"
              ? t("pad")
              : badge.flag;
  const flagLabel = badge?.kind === "pending" ? t("pending") : badgeText;
  // Brand text for the logo: payee/narration only (not the directive_type
  // fallback), so non-transactions match on their account instead.
  const brandText = isJournalTransaction(entry)
    ? entryRowTitle(entry)
    : undefined;

  const neutralBadge =
    badge && badge.kind !== "pending" ? (
      <View
        style={[
          styles.neutralBadge,
          notBooked && styles.badgeLine,
          notBooked && stacked && styles.badgeLineStacked,
        ]}
      >
        <Text key={`flag-${fontScale}`} style={styles.neutralBadgeText}>
          {badgeText}
        </Text>
      </View>
    ) : null;

  const leading = (
    <>
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <AccountTypeIcon postings={getEntryPostings(entry)} payee={brandText} />
      </View>

      <View style={styles.middle}>
        <View style={styles.nameColumn}>
          <Text
            key={`name-${fontScale}`}
            style={styles.name}
            numberOfLines={largeText ? undefined : 1}
          >
            {name}
          </Text>
          {secondary ? (
            <Text
              key={`secondary-${fontScale}`}
              style={styles.secondary}
              numberOfLines={largeText ? undefined : 1}
            >
              {secondary}
            </Text>
          ) : null}
        </View>
        {badge?.kind === "pending" && (
          <View style={styles.badge}>
            <Text key={`pending-${fontScale}`} style={styles.badgeText}>
              !
            </Text>
          </View>
        )}
        {notBooked ? null : neutralBadge}
      </View>
    </>
  );

  const content = (
    <>
      {stacked ? <View style={styles.stackedMain}>{leading}</View> : leading}
      {amountStr ? (
        // One line: its sign, symbol and digits never split. Only an amount
        // wider than the whole row on its own line shrinks; it never
        // ellipsizes.
        <AmountText
          mono="medium"
          {...HERO_AMOUNT_FIT}
          style={[
            styles.amount,
            stacked && styles.amountStacked,
            isPositive ? styles.amountPositive : styles.amountNeutral,
          ]}
        >
          {amountStr}
        </AmountText>
      ) : (
        <AmountText
          mono="medium"
          style={[
            styles.amount,
            stacked && styles.amountStacked,
            { color: theme.black80 },
          ]}
        >
          {isJournalTransaction(entry)
            ? t("transaction")
            : entry.directive_type}
        </AmountText>
      )}
    </>
  );

  const body = notBooked ? (
    <>
      <View style={!stacked && styles.stackedMain}>{content}</View>
      {neutralBadge}
    </>
  ) : (
    content
  );
  const rowStyle = [styles.row, (stacked || notBooked) && styles.rowStacked];

  if (onPress) {
    return (
      <TouchableOpacity
        style={rowStyle}
        onLayout={onRowLayout}
        onPress={onPress}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={entryRowAccessibilityLabel({
          name,
          secondary,
          amountStr,
          flagLabel,
        })}
      >
        {body}
      </TouchableOpacity>
    );
  }

  return (
    <View style={rowStyle} onLayout={onRowLayout}>
      {body}
    </View>
  );
};
