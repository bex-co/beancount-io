import { Fragment, useState } from "react";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { disclosureAccessibility } from "@/common/accessibility";
import { Ionicons } from "@expo/vector-icons";
import { ColorTheme } from "@/types/theme-props";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import {
  fontSizes,
  fontWeights,
  gutter,
  prefersStackedLayout,
  rowMinHeight,
  rowPaddingVertical,
  sectionHeaderPaddingVertical,
  space,
  useTheme,
} from "@/common/theme";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  formatPercentWhole,
  formatSignedMoneyWithCurrency,
} from "@/common/number-utils";
import { AccountText } from "@/components/account-text";
import { AmountText } from "@/components/amount-text";
import { HERO_AMOUNT_FIT } from "@/components/amount-text/hero-amount-fit";
import { DashboardCard } from "@/components/dashboard-card";
import { LoadingTile } from "@/components/loading-tile";
import { AccountNode } from "@/components/account-list/select-account-list";
import {
  breakdownRowAccessibilityValue,
  breakdownShare,
  roundedShares,
  shareBase,
} from "../selectors/select-breakdown-rows";
import { LEADING_TEXT_ALIGN, directionalIcon } from "@/common/rtl";

/** One step of tree indent for expanded sub-rows (matches AccountListPage). */
const INDENT_STEP = 18;

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    header: {
      paddingHorizontal: gutter,
      marginBottom: sectionHeaderPaddingVertical,
    },
    label: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    headline: {
      fontSize: fontSizes.display,
      fontWeight: fontWeights.medium,
      color: theme.text01,
    },
    // Top-level category row: name + amount on line 1, proportion bar on line 2.
    topRow: {
      paddingHorizontal: gutter,
      paddingVertical: rowPaddingVertical,
      minHeight: rowMinHeight,
      justifyContent: "center",
    },
    topLine: {
      flexDirection: "row",
      alignItems: "center",
    },
    topName: {
      flex: 1,
      marginEnd: space.md,
      textAlign: LEADING_TEXT_ALIGN,
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.text01,
    },
    topValue: {
      fontSize: fontSizes.md,
      color: theme.text01,
    },
    chevron: {
      marginStart: space.xs,
    },
    // Accessibility-text-size variant of both row kinds: the name gets the whole
    // row width and wraps, and the amount moves onto its own line beneath it.
    // `rowMinHeight` is already a minimum, so the taller row is safe. Several
    // distinct categories share a prefix (compressed single-child chains are
    // named `${path}:${node.name}`), so truncating the name is what made rows
    // indistinguishable — wrapping keeps them apart. Such a name is drawn
    // breakable (as on the Accounts tree), so it wraps at its colons, never
    // inside a word ("Entertainment:Streami" / "ng", w23-routine/383).
    stackedColumn: {
      flex: 1,
      marginEnd: space.md,
    },
    stackedName: {
      textAlign: LEADING_TEXT_ALIGN,
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.text01,
    },
    stackedValue: {
      marginTop: 2,
      textAlign: LEADING_TEXT_ALIGN,
      fontSize: fontSizes.md,
      color: theme.text01,
    },
    stackedChildName: {
      textAlign: LEADING_TEXT_ALIGN,
      fontSize: fontSizes.md,
      color: theme.black80,
    },
    stackedChildValue: {
      marginTop: 2,
      textAlign: LEADING_TEXT_ALIGN,
      fontSize: fontSizes.md,
      color: theme.black80,
    },
    barLine: {
      flexDirection: "row",
      alignItems: "center",
      marginTop: space.xs,
    },
    track: {
      flex: 1,
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.black20,
      overflow: "hidden",
    },
    fill: {
      height: 6,
      borderRadius: 3,
    },
    pctLabel: {
      flexShrink: 0,
      marginStart: space.sm,
      minWidth: 34,
      textAlign: "right",
      fontSize: fontSizes.xs,
      color: theme.black80,
    },
    // Expanded sub-account row: indented name + amount, no bar.
    childRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingEnd: gutter,
      paddingVertical: rowPaddingVertical,
      minHeight: rowMinHeight,
    },
    childName: {
      flex: 1,
      marginEnd: space.md,
      textAlign: LEADING_TEXT_ALIGN,
      fontSize: fontSizes.md,
      color: theme.black80,
    },
    childValue: {
      fontSize: fontSizes.md,
      color: theme.black80,
    },
    leaf: {
      width: INDENT_STEP,
    },
    separator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.black20,
      marginHorizontal: gutter,
    },
    note: {
      marginTop: space.xs,
      textAlign: LEADING_TEXT_ALIGN,
      fontSize: fontSizes.sm,
      color: theme.black80,
    },
    empty: {
      paddingHorizontal: gutter,
      fontSize: fontSizes.md,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
  });

type CategoryBreakdownProps = {
  /** Section caption above the total, e.g. t("expenses"). */
  label: string;
  /** Numeric section total (sum of `items`), rendered as the headline. */
  total: number;
  /** Top-level category rows, already sorted by magnitude descending. */
  items: AccountNode[];
  currency: string;
  /** Bar fill accent, echoing the chart legend (expenses=error, income=success). */
  tone: (theme: ColorTheme) => string;
  /**
   * What the total leaves out, e.g. "Not in total: 50 EUR (Travel)", shown
   * under the headline (w21/038).
   */
  note?: string | null;
  /** What an empty section says, e.g. "No expenses in this period". */
  emptyMessage: string;
  /** What a row's spoken share is of: the section's spending or earnings. */
  shareOf: "spending" | "earnings";
};

/**
 * Ranked horizontal-bar breakdown of one income-statement category: each
 * top-level account is a row with a proportional bar (its share of the section
 * total) and a % label; tapping a row with sub-accounts expands them as indented
 * name+amount rows. Pure `View`s (no SVG). Colors come from theme tokens and the
 * caller-supplied `tone`, so it reads as one system with the combined chart.
 */
export function CategoryBreakdown({
  label,
  total,
  items,
  currency,
  tone,
  note,
  emptyMessage,
  shareOf,
}: CategoryBreakdownProps): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  const stacked = prefersStackedLayout(fontScale);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const base = shareBase(items);
  // The whole percents the labels print, adding up to 100 (w21/373).
  const shares = roundedShares(items);

  const toggle = (account: string, currentlyExpanded: boolean) => {
    setOverrides((prev) => ({ ...prev, [account]: !currentlyExpanded }));
  };

  const renderChild = (node: AccountNode, depth: number): JSX.Element => {
    const hasChildren = node.children.length > 0;
    // A parent's own postings, beside its sub-accounts (w21/174).
    const name = node.own
      ? t("accountOwnPostings", { name: node.name })
      : node.name;
    const isExpanded = overrides[node.account] ?? false;
    const paddingStart = gutter + depth * INDENT_STEP;

    const chevron = hasChildren ? (
      <Ionicons
        style={styles.leaf}
        name={isExpanded ? "chevron-down" : directionalIcon("chevron-forward")}
        size={14}
        color={theme.black80}
      />
    ) : (
      <View style={styles.leaf} />
    );

    const amountText = formatSignedMoneyWithCurrency(
      node.value,
      currency,
      false,
    );
    // Every row is one element that reads "name, amount", whether it expands
    // or not: a plain View let VoiceOver stop on its Texts one by one
    // (w23-routine/444).
    const rowAccessibility = {
      accessibilityLabel: name,
      accessibilityValue: {
        text: breakdownRowAccessibilityValue(amountText, null, t),
      },
    };

    const rowContent = stacked ? (
      <>
        {chevron}
        <View style={styles.stackedColumn}>
          <AccountText
            key={`stacked-child-name-${fontScale}`}
            style={styles.stackedChildName}
            account={name}
          />
          <AmountText style={styles.stackedChildValue}>{amountText}</AmountText>
        </View>
      </>
    ) : (
      <>
        {chevron}
        <Text
          key={`child-name-${fontScale}`}
          style={styles.childName}
          numberOfLines={1}
        >
          {name}
        </Text>
        <AmountText style={styles.childValue}>{amountText}</AmountText>
      </>
    );

    return (
      <Fragment key={node.account}>
        {hasChildren ? (
          <TouchableOpacity
            testID={`category-row-${node.account}${node.own ? "-own" : ""}`}
            style={[styles.childRow, { paddingStart }]}
            onPress={() => toggle(node.account, isExpanded)}
            accessibilityRole="button"
            {...rowAccessibility}
            {...disclosureAccessibility(isExpanded, t)}
          >
            {rowContent}
          </TouchableOpacity>
        ) : (
          <View
            testID={`category-row-${node.account}${node.own ? "-own" : ""}`}
            style={[styles.childRow, { paddingStart }]}
            accessible
            {...rowAccessibility}
          >
            {rowContent}
          </View>
        )}
        {hasChildren &&
          isExpanded &&
          node.children.map((child) => renderChild(child, depth + 1))}
      </Fragment>
    );
  };

  const renderTop = (node: AccountNode): JSX.Element => {
    const hasChildren = node.children.length > 0;
    const isExpanded = overrides[node.account] ?? false;
    // Share of the section's positive rows, which add up to 100%. Negative rows
    // (a net-refunded category) have none: the bar is hidden and no percentage
    // is printed or spoken, but the amount still shows (w21/039, w21/370).
    const pct = breakdownShare(node.value, base);
    const printed = shares.get(node.account) ?? null;

    const amountText = formatSignedMoneyWithCurrency(
      node.value,
      currency,
      false,
    );
    // One element per row, expandable or not, read "Housing:Rent, $3,600.00,
    // 88% of spending": a leaf row's three Texts were three stops ending in a
    // bare "88%" (w23-routine/444).
    const rowAccessibility = {
      accessibilityLabel: node.name,
      accessibilityValue: {
        text: breakdownRowAccessibilityValue(amountText, printed, t, shareOf),
      },
    };

    const topChevron = hasChildren && (
      <Ionicons
        style={styles.chevron}
        name={isExpanded ? "chevron-down" : directionalIcon("chevron-forward")}
        size={14}
        color={theme.black80}
      />
    );

    const line1 = stacked ? (
      <View style={styles.topLine}>
        <View style={styles.stackedColumn}>
          <AccountText
            key={`stacked-name-${fontScale}`}
            style={styles.stackedName}
            account={node.name}
          />
          <AmountText mono="medium" style={styles.stackedValue}>
            {amountText}
          </AmountText>
        </View>
        {topChevron}
      </View>
    ) : (
      <View style={styles.topLine}>
        <Text
          key={`top-name-${fontScale}`}
          style={styles.topName}
          numberOfLines={1}
        >
          {node.name}
        </Text>
        <AmountText mono="medium" style={styles.topValue}>
          {amountText}
        </AmountText>
        {topChevron}
      </View>
    );

    const line2 = (
      <View style={styles.barLine}>
        <View style={styles.track}>
          <View
            style={[
              styles.fill,
              { width: `${pct ?? 0}%`, backgroundColor: tone(theme) },
            ]}
          />
        </View>
        <Text key={`pct-${fontScale}`} style={styles.pctLabel}>
          {printed === null ? "" : formatPercentWhole(printed)}
        </Text>
      </View>
    );

    return (
      <Fragment key={node.account}>
        {hasChildren ? (
          <TouchableOpacity
            testID={`category-row-${node.account}`}
            style={styles.topRow}
            onPress={() => toggle(node.account, isExpanded)}
            accessibilityRole="button"
            {...rowAccessibility}
            {...disclosureAccessibility(isExpanded, t)}
          >
            {line1}
            {line2}
          </TouchableOpacity>
        ) : (
          <View
            testID={`category-row-${node.account}`}
            style={styles.topRow}
            accessible
            {...rowAccessibility}
          >
            {line1}
            {line2}
          </View>
        )}
        {hasChildren &&
          isExpanded &&
          node.children.map((child) => renderChild(child, 1))}
      </Fragment>
    );
  };

  return (
    <View>
      <View style={styles.header}>
        <Text key={`label-${fontScale}`} style={styles.label}>
          {label}
        </Text>
        <AmountText style={styles.headline} {...HERO_AMOUNT_FIT}>
          {formatSignedMoneyWithCurrency(total, currency, false)}
        </AmountText>
        {note ? (
          <Text
            key={`note-${fontScale}`}
            testID="category-breakdown-not-in-total"
            style={styles.note}
          >
            {note}
          </Text>
        ) : null}
      </View>
      {items.length === 0 ? (
        // "No accounts" was wrong for a quiet period and for one whose activity
        // is all in other currencies, which the note under the headline names
        // (w21/372).
        note ? null : (
          <Text key={`empty-${fontScale}`} style={styles.empty}>
            {emptyMessage}
          </Text>
        )
      ) : (
        items.map((node, index) => (
          <Fragment key={`group-${node.account}`}>
            {index > 0 && <View style={styles.separator} />}
            {renderTop(node)}
          </Fragment>
        ))
      )}
    </View>
  );
}

// Skeleton rows sized to the loaded breakdown's rhythm.
const SKELETON_ROWS = [
  { labelWidth: 110, valueWidth: 84 },
  { labelWidth: 150, valueWidth: 70 },
  { labelWidth: 92, valueWidth: 96 },
];

const skeletonStyles = StyleSheet.create({
  header: {
    paddingHorizontal: gutter,
    marginBottom: sectionHeaderPaddingVertical,
  },
  label: {
    marginBottom: 6,
  },
  row: {
    paddingHorizontal: gutter,
    paddingVertical: rowPaddingVertical,
    minHeight: rowMinHeight,
    justifyContent: "center",
  },
  topLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  bar: {
    marginTop: space.xs,
    width: "100%",
  },
});

/** First-load skeleton mirroring one DashboardCard + CategoryBreakdown. */
export function CategoryBreakdownSkeleton(): JSX.Element {
  return (
    <DashboardCard bleed>
      <View style={skeletonStyles.header}>
        <LoadingTile width={90} height={14} style={skeletonStyles.label} />
        <LoadingTile width={120} height={26} />
      </View>
      {SKELETON_ROWS.map((row, index) => (
        <View key={index} style={skeletonStyles.row}>
          <View style={skeletonStyles.topLine}>
            <LoadingTile width={row.labelWidth} height={14} />
            <LoadingTile width={row.valueWidth} height={14} />
          </View>
          <LoadingTile height={6} style={skeletonStyles.bar} />
        </View>
      ))}
    </DashboardCard>
  );
}
