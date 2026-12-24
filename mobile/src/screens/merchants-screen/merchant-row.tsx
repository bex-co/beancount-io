import { useMemo, useRef, useState } from "react";
import {
  LayoutChangeEvent,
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

/**
 * The least of its name a row keeps beside the date, at the default text size:
 * about nine characters. A plain date beside a badge leaves more in every
 * language on a 390 pt screen: 76 pt for "28 de mar. de 2026", the widest.
 */
const MIN_NAME_WIDTH = 72;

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
    },
    // Two texts at the ends of one line while both fit whole; the second moves
    // to a line of its own, under the first, when they do not
    // (w23-routine/476).
    line: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      columnGap: space.sm,
    },
    // The name's share beside the amount. With the icon it is half of the row,
    // as on Transactions (`ROW_AMOUNT_SHARE`).
    nameBesideAmount: {
      flexGrow: 1,
      flexBasis: "42%",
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
      marginTop: 2,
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
    amount: {
      fontSize: fontSizes.sm,
      lineHeight: 18,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      fontVariant: ["tabular-nums"],
      textAlign: LEADING_TEXT_ALIGN,
    },
    date: {
      marginTop: 2,
      fontSize: fontSizes.sm,
      lineHeight: 18,
      color: theme.black80,
      fontVariant: ["tabular-nums"],
      textAlign: LEADING_TEXT_ALIGN,
    },
    overdue: {
      color: theme.error,
      fontWeight: fontWeights.medium,
    },
    // Centered on both lines of the row, not under one of them.
    dateBesideName: {
      flexShrink: 0,
      marginTop: 0,
      marginStart: space.sm,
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
 * No date is ever cut: what does not fit beside another text goes under it.
 */
export function MerchantRow({
  item,
  onPress,
  primaryCurrency,
}: MerchantRowProps) {
  const baseStyles = useThemeStyle(getStyles);
  const { t, locale } = useTranslations();
  const today = useToday();
  const { fontScale, width: windowWidth } = useWindowDimensions();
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

  const dateText = inRecurringSection ? trailingMeta : lastDate;

  // An All merchants date stands beside the name and badge, unless that cuts
  // the name to less than its least share: Russian "Запланировано на 1 янв.
  // 2027 г." left no name at all. It then goes beside the count. The journal
  // rows count the characters of their mono amounts to decide this; the system
  // face has no fixed advance, so the row looks at how wide its name came out
  // and remembers the contents that crowded it (w23-routine/476).
  const contents = [
    windowWidth,
    fontScale,
    locale,
    merchant.payee,
    showBadge,
    dateText,
  ].join("|");
  const [crowdedBy, setCrowdedBy] = useState("");
  const dateBesideName =
    !inRecurringSection && !stacked && crowdedBy !== contents;
  const widths = useRef<Partial<Record<"line" | "name" | "badge", number>>>({});
  const measure = (box: "line" | "name" | "badge") =>
    inRecurringSection || stacked
      ? undefined
      : (event: LayoutChangeEvent) => {
          widths.current[box] = event.nativeEvent.layout.width;
          const { line, name } = widths.current;
          const badge = showBadge ? widths.current.badge : 0;
          if (line === undefined || name === undefined || badge === undefined) {
            return;
          }
          // A cut name leaves nothing of its line, give or take a point for
          // frames rounded to whole pixels.
          const gap = showBadge ? space.xs : 0;
          const cut = name + gap + badge > line - 1;
          if (dateBesideName && cut && name < MIN_NAME_WIDTH * fontScale) {
            setCrowdedBy(contents);
          }
        };

  const name = (
    <Text
      key={`name-${fontScale}`}
      style={[
        styles.name,
        inRecurringSection && !stacked && styles.nameBesideAmount,
      ]}
      onLayout={measure("name")}
      numberOfLines={stacked ? undefined : 1}
    >
      {merchant.payee}
    </Text>
  );
  const badge = showBadge ? (
    <View
      style={[styles.badge, stacked && styles.badgeStacked]}
      onLayout={measure("badge")}
      testID="merchant-recurring-badge"
    >
      <Text
        key={`badge-${fontScale}`}
        style={styles.badgeText}
        numberOfLines={stacked ? undefined : 1}
      >
        {t("merchantsRecurringBadge")}
      </Text>
    </View>
  ) : null;
  // Neither is ever cut: one wider than a whole line wraps.
  const amount =
    inRecurringSection && trailingAmount ? (
      <Text key={`amount-${fontScale}`} style={styles.amount}>
        {trailingAmount}
      </Text>
    ) : null;
  const date = dateText ? (
    <Text
      key={`date-${fontScale}`}
      style={[
        styles.date,
        trailingOverdue && styles.overdue,
        dateBesideName && styles.dateBesideName,
      ]}
    >
      {dateText}
    </Text>
  ) : null;

  const icon = <AccountTypeIcon postings={[]} payee={merchant.payee} />;
  const count = (
    <Text
      key={`subtitle-${fontScale}`}
      style={styles.subtitle}
      numberOfLines={1}
    >
      {subtitle}
    </Text>
  );

  return (
    <TouchableOpacity
      style={[styles.row, stacked && styles.rowStacked]}
      testID={`merchant-row-${merchant.payee}`}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      {stacked ? (
        <>
          <View style={styles.stackedMain}>
            {icon}
            <View style={styles.middle}>
              <View style={styles.nameColumn}>
                {name}
                {badge}
              </View>
              {count}
            </View>
          </View>
          <View style={styles.trailingStacked}>
            {amount}
            {date}
          </View>
        </>
      ) : (
        <>
          {icon}
          <View style={styles.middle}>
            {inRecurringSection ? (
              <View style={styles.line}>
                {name}
                {amount}
              </View>
            ) : (
              <View style={styles.nameRow} onLayout={measure("line")}>
                {name}
                {badge}
              </View>
            )}
            <View style={styles.line}>
              {count}
              {dateBesideName ? null : date}
            </View>
          </View>
          {dateBesideName ? date : null}
        </>
      )}
    </TouchableOpacity>
  );
}
