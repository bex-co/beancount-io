import { useMemo } from "react";
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  useWindowDimensions,
} from "react-native";
import {
  fontSizes,
  fontWeights,
  gutter,
  prefersStackedLayout,
  relaxLineHeights,
  rowMinHeight,
  rowPaddingVertical,
  space,
} from "@/common/theme";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import { useToday } from "@/common/hooks/use-today";
import { LEADING_TEXT_ALIGN, letterSpacing } from "@/common/rtl";
import { AccountTypeIcon } from "@/components/account-type-icon";
import { ColorTheme } from "@/types/theme-props";
import { type MerchantListItem } from "./selectors/merchant-sections";
import { merchantRowText } from "./merchant-row-text";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: gutter,
      paddingVertical: rowPaddingVertical,
      minHeight: rowMinHeight,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.black20,
    },
    middle: {
      flex: 1,
      marginEnd: space.sm,
    },
    // Accessibility-text-size variant: the trailing date/amount block moves
    // under the icon+name column instead of competing with it for width. The
    // recurring amount is a plain Text (not AmountText), so it has no 1.4x cap
    // of its own and used to render as `$1,8…`.
    rowStacked: {
      flexDirection: "column",
      alignItems: "stretch",
    },
    stackedMain: {
      flexDirection: "row",
      alignItems: "center",
    },
    trailingStacked: {
      alignItems: "flex-start",
      maxWidth: "100%",
      marginTop: 2,
    },
    dateStacked: {
      marginTop: 2,
      textAlign: LEADING_TEXT_ALIGN,
    },
    amountStacked: {
      textAlign: LEADING_TEXT_ALIGN,
    },
    metaStacked: {
      textAlign: LEADING_TEXT_ALIGN,
    },
    nameRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
    },
    nameColumn: {
      flex: 1,
      gap: space.xs,
    },
    badgeStacked: {
      alignSelf: "flex-start",
    },
    name: {
      flexShrink: 1,
      fontSize: fontSizes.lg,
      lineHeight: 22,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      textAlign: LEADING_TEXT_ALIGN,
    },
    badge: {
      flexShrink: 0,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.controlBorder,
      backgroundColor: theme.black10,
    },
    badgeText: {
      fontSize: fontSizes.xs,
      lineHeight: 14,
      fontWeight: fontWeights.medium,
      color: theme.black80,
      textTransform: "uppercase",
      letterSpacing: letterSpacing(0.3),
    },
    subtitle: {
      marginTop: 2,
      fontSize: fontSizes.sm,
      lineHeight: 18,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    trailing: {
      alignItems: "flex-end",
      flexShrink: 0,
      maxWidth: "42%",
    },
    amount: {
      fontSize: fontSizes.sm,
      lineHeight: 18,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      fontVariant: ["tabular-nums"],
      textAlign: "right",
    },
    meta: {
      marginTop: 2,
      fontSize: fontSizes.sm,
      lineHeight: 18,
      color: theme.black80,
      fontVariant: ["tabular-nums"],
      textAlign: "right",
    },
    overdueMeta: {
      color: theme.error,
      fontWeight: fontWeights.medium,
    },
    date: {
      fontSize: fontSizes.sm,
      lineHeight: 18,
      color: theme.black80,
      fontVariant: ["tabular-nums"],
      flexShrink: 0,
    },
  });

interface MerchantRowProps {
  item: MerchantListItem;
  onPress: () => void;
  /** The ledger's own currency (w21/719). */
  primaryCurrency?: string;
}

/**
 * Directory row: brand logo, payee, count (or recurring cadence/amount/next),
 * optional RECURRING badge on general-list rows, overdue tint on the next date.
 */
export function MerchantRow({
  item,
  onPress,
  primaryCurrency,
}: MerchantRowProps) {
  const baseStyles = useThemeStyle(getStyles);
  const { t, locale } = useTranslations();
  const today = useToday();
  const { fontScale } = useWindowDimensions();
  const styles = useMemo(
    () => relaxLineHeights(baseStyles, fontScale),
    [baseStyles, fontScale],
  );
  const stacked = prefersStackedLayout(fontScale);
  const { merchant, inRecurringSection } = item;
  const {
    showBadge,
    subtitle,
    lastDate,
    trailingAmount,
    trailingMeta,
    trailingOverdue,
    accessibilityLabel,
  } = merchantRowText(item, t, locale, today, primaryCurrency);

  const leading = (
    <>
      <AccountTypeIcon postings={[]} payee={merchant.payee} />
      <View style={styles.middle}>
        {showBadge && stacked ? (
          <View style={styles.nameColumn}>
            <Text key={`name-stacked-${fontScale}`} style={styles.name}>
              {merchant.payee}
            </Text>
            <View
              style={[styles.badge, styles.badgeStacked]}
              testID="merchant-recurring-badge"
            >
              <Text key={`badge-stacked-${fontScale}`} style={styles.badgeText}>
                {t("merchantsRecurringBadge")}
              </Text>
            </View>
          </View>
        ) : (
          <View style={styles.nameRow}>
            <Text
              key={`name-${fontScale}`}
              style={styles.name}
              numberOfLines={stacked ? undefined : 1}
            >
              {merchant.payee}
            </Text>
            {showBadge ? (
              <View style={styles.badge} testID="merchant-recurring-badge">
                <Text key={`badge-${fontScale}`} style={styles.badgeText}>
                  {t("merchantsRecurringBadge")}
                </Text>
              </View>
            ) : null}
          </View>
        )}
        <Text
          key={`subtitle-${fontScale}`}
          style={styles.subtitle}
          numberOfLines={1}
        >
          {subtitle}
        </Text>
      </View>
    </>
  );

  const trailing = inRecurringSection ? (
    <View style={[styles.trailing, stacked && styles.trailingStacked]}>
      {trailingAmount ? (
        <Text
          key={`amount-${fontScale}`}
          style={[styles.amount, stacked && styles.amountStacked]}
          numberOfLines={stacked ? undefined : 1}
        >
          {trailingAmount}
        </Text>
      ) : null}
      {trailingMeta ? (
        <Text
          key={`meta-${fontScale}`}
          style={[
            styles.meta,
            trailingOverdue && styles.overdueMeta,
            stacked && styles.metaStacked,
          ]}
          // Stacked, the line has the row's full width but must still reflow:
          // "Next Aug 31, 2027" otherwise loses its year at the largest sizes.
          numberOfLines={stacked ? undefined : 1}
        >
          {trailingMeta}
        </Text>
      ) : null}
    </View>
  ) : lastDate ? (
    <Text
      key={`date-${fontScale}`}
      style={[styles.date, stacked && styles.dateStacked]}
      numberOfLines={1}
    >
      {lastDate}
    </Text>
  ) : null;

  return (
    <TouchableOpacity
      style={[styles.row, stacked && styles.rowStacked]}
      testID={`merchant-row-${merchant.payee}`}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      {stacked ? <View style={styles.stackedMain}>{leading}</View> : leading}
      {trailing}
    </TouchableOpacity>
  );
}
