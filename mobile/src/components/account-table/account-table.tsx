import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReactiveVar } from "@apollo/client";
import {
  revealAccountVar,
  type AccountReveal,
} from "@/common/vars/reveal-account";
import { ledgerVar } from "@/common/vars";
import { useScrollToTop } from "expo-router";
import {
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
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
import { contentColumn } from "@/common/content-column";
import { iconActionSize } from "@/common/theme/spacing";
import { useTranslations } from "@/common/hooks/use-translations";
import { formatSignedMoneyWithCurrency } from "@/common/number-utils";
import {
  formatHolding,
  isUnitsHeldAtCost,
  type BalanceDisplay,
} from "@/common/balance-display";
import { balanceNotes } from "@/common/valuation";
import { breakableAccount } from "@/common/account-util";
import { isolateAccountPath } from "@/common/bidi";
import { AmountText } from "@/components/amount-text";
import { HERO_AMOUNT_FIT } from "@/components/amount-text/hero-amount-fit";
import { ThemedRefreshControl } from "@/components/dashboard-scroll-view";
import {
  CATEGORY_SIGN,
  type AccountCategory,
} from "@/components/account-list/select-account-list";
import {
  categoryRowLabel,
  flattenRows,
  revealAccountOverrides,
  rowDisclosure,
  type TableRow,
} from "./flatten-rows";
import { LEADING_TEXT_ALIGN, directionalIcon } from "@/common/rtl";

/**
 * One step of tree indent, and — deliberately the same number — the width of the
 * chevron slot every row reserves. Keeping them equal is what makes a child's
 * chevron land exactly under its parent's label: a child sits one step right of
 * its parent, and its chevron slot occupies precisely that step. Let the two
 * diverge and every level drifts by the difference.
 */
const INDENT_STEP = 18;
/** The chevron glyph's size; its slot is `INDENT_STEP` wide. */
const CHEVRON_SIZE = 14;
/**
 * Slop that makes the chevron's target 44 by 44 pt: the 18 by 14 slot with 12
 * pt of slop was about 42 by 38, and a near miss opened Account detail instead
 * (w21/1000).
 */
const CHEVRON_HIT_SLOP = {
  top: (iconActionSize - CHEVRON_SIZE) / 2,
  bottom: (iconActionSize - CHEVRON_SIZE) / 2,
  left: (iconActionSize - INDENT_STEP) / 2,
  right: (iconActionSize - INDENT_STEP) / 2,
};
/** Left gutter before the first chevron slot — the app-wide screen inset. */
const GUTTER = gutter;
/** Track a row's magnitude bar fills at 100% of its widest sibling. */
const BAR_TRACK_WIDTH = 72;

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    list: {
      flex: 1,
    },
    // Fills the frame even when the table is empty, so the whole area — not just
    // the short "no accounts" text — sits inside the scrollable content and stays
    // pull-to-refreshable.
    listContent: {
      // Capped centered column on iPad; a no-op on phones (w21/m2).
      ...contentColumn,
      flexGrow: 1,
    },
    columnHeader: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: GUTTER,
      paddingVertical: sectionHeaderPaddingVertical,
    },
    columnLabel: {
      flex: 1,
      fontSize: fontSizes.sm,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    columnLabelRight: {
      fontSize: fontSizes.sm,
      color: theme.black80,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingEnd: GUTTER,
      paddingVertical: rowPaddingVertical,
      // Pins every row to the same height regardless of depth, and to the same
      // rhythm as the app's list rows. `minHeight` rather than a fixed
      // `lineHeight`: line heights don't scale with Dynamic Type, so pinning one
      // would clip large text — this lets the row grow instead.
      minHeight: rowMinHeight,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.black20,
    },
    rowStacked: {
      flexDirection: "column",
      alignItems: "stretch",
    },
    rowMain: {
      flexDirection: "row",
      alignItems: "center",
      width: "100%",
    },
    stackedColumn: {
      flex: 1,
      marginEnd: 12,
    },
    stackedName: {
      textAlign: LEADING_TEXT_ALIGN,
    },
    stackedNameCategory: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      color: theme.text01,
    },
    stackedNameTop: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.text01,
    },
    stackedNameChild: {
      fontSize: fontSizes.md,
      color: theme.black80,
    },
    stackedAmounts: {
      marginTop: 2,
      alignItems: "flex-start",
      maxWidth: "100%",
    },
    categoryRow: {
      // Tints the five roots so the groups stay legible once collapsed.
      backgroundColor: theme.black10,
    },
    // Faint vertical rule marking each level of nesting, so depth 2 reads as
    // deeper than depth 1 without measuring the indent by eye. Centered in its
    // step, which lands it directly beneath the parent row's chevron.
    guide: {
      width: INDENT_STEP,
      alignSelf: "stretch",
      alignItems: "center",
    },
    guideRule: {
      width: StyleSheet.hairlineWidth,
      flex: 1,
      backgroundColor: theme.black20,
    },
    chevron: {
      width: INDENT_STEP,
    },
    leaf: {
      width: INDENT_STEP,
    },
    // The name, and under it "Closed · <date>" when the account is closed.
    name: {
      flex: 1,
      marginEnd: 12,
    },
    nameText: {
      textAlign: LEADING_TEXT_ALIGN,
    },
    // Read as a note on the name, like the amount notes on the figure.
    closedMark: {
      marginTop: 2,
      fontSize: fontSizes.xs,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    nameCategory: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      color: theme.text01,
    },
    nameTop: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.text01,
    },
    nameChild: {
      fontSize: fontSizes.md,
      color: theme.black80,
    },
    valueCategory: {
      fontSize: fontSizes.lg,
      color: theme.text01,
    },
    value: {
      fontSize: fontSizes.md,
      color: theme.text01,
    },
    valueChild: {
      fontSize: fontSizes.md,
      color: theme.black80,
    },
    // The figure, then any note on what it is: its cost, or what a total leaves
    // out. Capped so a long note wraps under the figure instead of squeezing the
    // account name away.
    amounts: {
      alignItems: "flex-end",
      maxWidth: "55%",
    },
    amountNote: {
      fontSize: fontSizes.xs,
      color: theme.black80,
      textAlign: "right",
    },
    amountNoteStacked: {
      textAlign: LEADING_TEXT_ALIGN,
    },
    // Magnitude bar, aligned under the row's own label. Short and fixed-width by
    // design: given the full row to grow into, the widest sibling's bar spans the
    // screen and reads as a rule under the row rather than a measurement. Held
    // clear of the bottom hairline for the same reason. The track itself is
    // transparent — a visible one on every row would read as stripes.
    barTrack: {
      position: "absolute",
      bottom: 3,
      height: 2,
      width: BAR_TRACK_WIDTH,
      flexDirection: "row",
    },
    bar: {
      height: 2,
      backgroundColor: theme.primary,
      opacity: 0.4,
    },
    empty: {
      paddingHorizontal: GUTTER,
      paddingVertical: space.md,
      fontSize: fontSizes.md,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
  });

type AccountTableRowProps = {
  row: TableRow;
  label: string;
  currency: string;
  /** How the row's balance reads; a plain money figure when absent. */
  display?: BalanceDisplay;
  /** "Closed · <date>" for a closed account (`closedAccountMark`). */
  closedMark?: string | null;
  stacked: boolean;
  fontScale: number;
  onToggle: (row: TableRow) => void;
  onPressAccount?: (account: string) => void;
};

const AccountTableRow = memo(function AccountTableRow({
  row,
  label,
  currency,
  display,
  closedMark,
  stacked,
  fontScale,
  onToggle,
  onPressAccount,
}: AccountTableRowProps): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const { t, locale } = useTranslations();
  const isCategory = row.depth === 0;
  const disclosure = rowDisclosure(row, label, t);

  const nameStyle = [
    styles.nameText,
    isCategory
      ? styles.nameCategory
      : row.depth === 1
        ? styles.nameTop
        : styles.nameChild,
  ];
  // Balances read exactly as the ledger holds them, so Liabilities, Equity and
  // Income are normally negative — colouring every negative red would paint three
  // categories as problems. Flag only a balance running *against* its category:
  // an overdrawn asset, a refunded expense, a credit-balance card. Same error red
  // the journal and posting rows use.
  const units = display?.kind === "units" ? display.units : null;
  const signed = units ? units.number : row.value;
  const againstType =
    signed !== 0 && Math.sign(signed) !== CATEGORY_SIGN[row.category];
  const valueStyle = [
    isCategory
      ? styles.valueCategory
      : row.depth === 1
        ? styles.value
        : styles.valueChild,
    againstType && { color: theme.error },
  ];

  const chevronIcon = row.hasChildren ? (
    <Ionicons
      style={styles.chevron}
      name={row.expanded ? "chevron-down" : directionalIcon("chevron-forward")}
      size={CHEVRON_SIZE}
      // Lighter than the label's black90, so the chevron does not compete with
      // the account name, but still 3:1 against its surface (WCAG 1.4.11): it is
      // the only cue that the row expands. black60 was 1.62:1 (w22/027).
      color={theme.black80}
    />
  ) : (
    <View style={styles.leaf} />
  );

  // When rows navigate, the chevron owns the toggle so a nested tap collapses
  // without triggering the row's drill-down. Category rows included: they carry a
  // real root account, so tapping one opens the whole category's detail.
  // The own row is not one: it carries the parent's account, and account detail
  // reads that account with its children, so it opened the parent's page ($28,100
  // for a $10,000 own row) (w21/612).
  const navigates = Boolean(onPressAccount) && row.account !== "" && !row.own;
  const chevron =
    navigates && row.hasChildren ? (
      <TouchableOpacity
        onPress={() => onToggle(row)}
        accessibilityRole="button"
        accessibilityLabel={disclosure?.chevronLabel}
        accessibilityState={{ expanded: row.expanded }}
        // Widened to keep a comfortable target under the smaller glyph.
        hitSlop={CHEVRON_HIT_SLOP}
      >
        {chevronIcon}
      </TouchableOpacity>
    ) : (
      chevronIcon
    );

  // A 21+ character balance must stay one visual unit at the default size
  // too: left to wrap, the sign strands on its own line above the figure
  // (w1/034). Same fit props as the hero amounts — shrink, never wrap,
  // never ellipsize.
  const amountText =
    units && display
      ? formatHolding(units, false, isUnitsHeldAtCost(display))
      : formatSignedMoneyWithCurrency(row.value, currency);
  const notes = display ? balanceNotes(display, currency, t, locale) : [];
  const amountBlock = (
    <View style={[styles.amounts, stacked && styles.stackedAmounts]}>
      <AmountText
        mono={isCategory ? "medium" : "regular"}
        style={valueStyle}
        {...HERO_AMOUNT_FIT}
      >
        {amountText}
      </AmountText>
      {notes.map((note) => (
        <Text
          key={`note-${note}-${fontScale}`}
          style={[styles.amountNote, stacked && styles.amountNoteStacked]}
        >
          {note}
        </Text>
      ))}
    </View>
  );

  const guides = Array.from({ length: row.depth }, (_, level) => (
    <View key={level} style={styles.guide}>
      <View style={styles.guideRule} />
    </View>
  ));

  // A closed account that still holds money is listed, and read as a live one
  // (w23-routine/345).
  const closedNote = closedMark ? (
    <Text key={`closed-${fontScale}`} style={styles.closedMark}>
      {closedMark}
    </Text>
  ) : null;

  const content = stacked ? (
    <>
      <View style={styles.rowMain}>
        {guides}
        {chevron}
        <View style={styles.stackedColumn}>
          <Text
            key={`stacked-name-${fontScale}`}
            style={[
              styles.stackedName,
              isCategory
                ? styles.stackedNameCategory
                : row.depth === 1
                  ? styles.stackedNameTop
                  : styles.stackedNameChild,
            ]}
          >
            {breakableAccount(label)}
          </Text>
          {closedNote}
          {amountBlock}
        </View>
      </View>
      {row.share > 0 && (
        <View
          style={[
            styles.barTrack,
            { start: GUTTER + (row.depth + 1) * INDENT_STEP },
          ]}
        >
          <View style={[styles.bar, { width: `${row.share * 100}%` }]} />
        </View>
      )}
    </>
  ) : (
    <>
      {guides}
      {chevron}
      <View style={styles.name}>
        {/* Cut in the middle: a folded chain read "Brokerage:Fidelity:…" with
            the account the row opens, RothIRA, cut off (w21/879). */}
        <Text
          key={`name-${fontScale}`}
          style={nameStyle}
          numberOfLines={1}
          ellipsizeMode="middle"
        >
          {label}
        </Text>
        {closedNote}
      </View>
      {amountBlock}
      {row.share > 0 && (
        <View
          style={[
            styles.barTrack,
            { start: GUTTER + (row.depth + 1) * INDENT_STEP },
          ]}
        >
          <View style={[styles.bar, { width: `${row.share * 100}%` }]} />
        </View>
      )}
    </>
  );

  const rowStyle = [
    styles.row,
    { paddingStart: GUTTER },
    isCategory && styles.categoryRow,
    stacked && styles.rowStacked,
  ];

  if (navigates) {
    return (
      <TouchableOpacity
        style={rowStyle}
        onPress={() => onPressAccount?.(row.account)}
        accessibilityRole="button"
        // Named for what activating it does, opening this account. Left to
        // iOS, the name concatenated the children and began with the nested
        // chevron's "Expand"/"Collapse" command.
        accessibilityLabel={[
          isCategory ? label : row.account,
          ...(closedMark ? [closedMark] : []),
          amountText,
          ...notes,
        ].join(", ")}
        // Drill-down stays the default action; expanding is published as a
        // custom action because the nested chevron is grouped away on iOS.
        accessibilityActions={disclosure?.actions}
        onAccessibilityAction={
          disclosure
            ? (event) => {
                const action = event.nativeEvent.actionName;
                if (action === "expand" || action === "collapse") {
                  onToggle(row);
                }
              }
            : undefined
        }
      >
        {content}
      </TouchableOpacity>
    );
  }
  if (row.hasChildren) {
    return (
      <TouchableOpacity
        style={rowStyle}
        onPress={() => onToggle(row)}
        accessibilityRole="button"
        accessibilityState={{ expanded: row.expanded }}
      >
        {content}
      </TouchableOpacity>
    );
  }
  return <View style={rowStyle}>{content}</View>;
});

type AccountTableProps = {
  categories: AccountCategory[];
  currency: string;
  /** Per-row balance reading, keyed like the rows (`selectTrialBalanceDisplays`). */
  displays?: ReadonlyMap<string, BalanceDisplay>;
  /** "Closed · <date>" for an account closed by today, else null. */
  closedMarkOf?: (account: string) => string | null;
  refreshing: boolean;
  onRefresh: () => void;
  /** Tapping an account row drills into it; the chevron still toggles. */
  onPressAccount?: (account: string) => void;
};

/**
 * The whole chart of accounts as one table: the five beancount categories are
 * collapsible depth-0 rows, each account nested beneath its parent. Every value
 * is the rolled-up subtree total signed by its category, so children are a
 * breakdown *of* their parent and always sum back to it. This owns the screen's
 * scroll — it renders rows lazily, which a `ScrollView` full of nested trees
 * could not.
 */
export function AccountTable({
  categories,
  currency,
  displays,
  closedMarkOf,
  refreshing,
  onRefresh,
  onPressAccount,
}: AccountTableProps): JSX.Element {
  const listRef = useRef<FlatList<TableRow>>(null);
  useScrollToTop(listRef);

  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  const stacked = prefersStackedLayout(fontScale);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});

  const rows = useMemo(
    () => flattenRows(categories, overrides),
    [categories, overrides],
  );

  // A just-opened account: open its ancestors, then scroll to it once the
  // refreshed tree holds its row (w21/175).
  const reveal = useReactiveVar(revealAccountVar);
  const ledgerId = useReactiveVar(ledgerVar);
  // The reveal whose ancestors were opened. Opened once: a row the user then
  // collapses must stay collapsed, not be re-opened by every later change
  // (w21/363).
  const openedReveal = useRef<AccountReveal | null>(null);
  useEffect(() => {
    if (!reveal) return;
    // Opened in another ledger: nothing here to reveal.
    if (reveal.ledgerId !== ledgerId) {
      revealAccountVar(null);
      return;
    }
    const account = reveal.account;
    if (openedReveal.current !== reveal) {
      const opened = revealAccountOverrides(categories, account);
      if (!opened) return;
      openedReveal.current = reveal;
      const pending = Object.keys(opened).filter((key) => !overrides[key]);
      if (pending.length > 0) {
        setOverrides((prev) => ({ ...prev, ...opened }));
        return;
      }
    }
    const index = rows.findIndex((row) => row.account === account && !row.own);
    // Opened, yet the row is not there: the user collapsed an ancestor first.
    if (index < 0) {
      revealAccountVar(null);
      return;
    }
    revealAccountVar(null);
    listRef.current?.scrollToIndex({ index, viewPosition: 0.5 });
  }, [reveal, ledgerId, categories, overrides, rows]);

  const onToggle = useCallback((row: TableRow) => {
    setOverrides((prev) => ({ ...prev, [row.key]: !row.expanded }));
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: TableRow }) => (
      <AccountTableRow
        row={item}
        // Category rows label themselves from the i18n key they carry; account
        // rows already hold a display name built from the ledger.
        // Root first in every direction, however its segments are written
        // (w21/743).
        label={
          item.depth === 0
            ? categoryRowLabel(item.label, item.account, t(item.label))
            : item.own
              ? t("accountOwnPostings", {
                  name: isolateAccountPath(item.label),
                })
              : isolateAccountPath(item.label)
        }
        currency={currency}
        display={displays?.get(item.key)}
        // Not on an "(own)" row: it carries its parent's account, whose own
        // row already says so.
        closedMark={item.own ? null : closedMarkOf?.(item.account)}
        stacked={stacked}
        fontScale={fontScale}
        onToggle={onToggle}
        onPressAccount={onPressAccount}
      />
    ),
    [
      t,
      currency,
      displays,
      closedMarkOf,
      stacked,
      fontScale,
      onToggle,
      onPressAccount,
    ],
  );

  return (
    <FlatList
      ref={listRef}
      style={styles.list}
      contentContainerStyle={styles.listContent}
      contentInsetAdjustmentBehavior="automatic"
      alwaysBounceVertical
      data={rows}
      extraData={fontScale}
      renderItem={renderItem}
      keyExtractor={(row) => row.key}
      // A row not yet measured: land near it, then try again once laid out.
      onScrollToIndexFailed={({ index, averageItemLength }) => {
        listRef.current?.scrollToOffset({
          offset: index * averageItemLength,
        });
        setTimeout(
          () => listRef.current?.scrollToIndex({ index, viewPosition: 0.5 }),
          100,
        );
      }}
      ListHeaderComponent={
        <View style={styles.columnHeader}>
          {/* Each label is keyed on the live text scale so it re-measures
              when the size changes while the tab is open (w22/017). */}
          <Text key={`account-${fontScale}`} style={styles.columnLabel}>
            {t("account")}
          </Text>
          {/* The basis is each root's to state: roots that value holdings
              say so with their price date, cash-only ones say nothing. */}
          <Text key={`balance-${fontScale}`} style={styles.columnLabelRight}>
            {t("balance")}
          </Text>
        </View>
      }
      ListEmptyComponent={
        <Text key={`empty-${fontScale}`} style={styles.empty}>
          {t("noAccounts")}
        </Text>
      }
      refreshControl={
        <ThemedRefreshControl refreshing={refreshing} onRefresh={onRefresh} />
      }
      removeClippedSubviews
      maxToRenderPerBatch={20}
      windowSize={10}
    />
  );
}
