import { useCallback, useState } from "react";
import { isolateLtr } from "@/common/bidi";
import { AccountText } from "@/components/account-text";
import { journalChangeTone } from "@/screens/account-detail-screen/selectors/select-change-tone";
import {
  LayoutChangeEvent,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { ColorTheme } from "@/types/theme-props";
import {
  fontSizes,
  fontWeights,
  gutter,
  space,
  useTheme,
} from "@/common/theme";
import { AmountText } from "@/components/amount-text";
import { HERO_AMOUNT_FIT } from "@/components/amount-text/hero-amount-fit";
import {
  AccountTypeIcon,
  ROW_ICON_SPACE,
} from "@/components/account-type-icon";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  formatExactUnits,
  formatLedgerAmount,
  formatSignedMoneyWithCurrency,
  formatUnits,
  keepAmountWhole,
  type LedgerAmount,
} from "@/common/number-utils";
import {
  formatAccountJournalBalance,
  formatAccountJournalChange,
  formatUnitsChange,
} from "@/screens/account-detail-screen/utils/format-account-journal-balance";
import {
  AccountJournalRow,
  directiveTypeLabelKey,
  formatOtherChanges,
} from "@/screens/account-detail-screen/selectors/select-account-journal";
import { formatHolding } from "@/common/balance-display";
import { partSeparator } from "@/common/number-locale";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import {
  entryFlagBadge,
  entryFlagBadgeText,
} from "@/screens/transactions-screen/entry-row/entry-row-flag";
import { entryRowUpcomingLine } from "@/screens/transactions-screen/entry-row/entry-row-date";
import {
  amountOverflows,
  prefersStackedLayout,
  ROW_AMOUNT_SHARE,
} from "@/common/theme/dynamic-type";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: gutter,
      paddingVertical: 12,
      backgroundColor: theme.white,
    },
    // Accessibility text sizes (see `prefersStackedLayout`), or a change or
    // caption wider than its share of the row (`amountOverflows`) at any
    // size, as in the Transactions EntryRow: change, cost and balance move
    // under the icon and name, so the name keeps the full width instead of
    // shrinking to "Hoo…" at AX1 or to "qa-2026…" beside an 18-decimal ETH
    // change at the default size.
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
      marginStart: 0,
      marginTop: 4,
    },
    middleColumn: {
      flex: 1,
    },
    middle: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    detail: {
      marginTop: 2,
      fontSize: fontSizes.sm,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    title: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      flexShrink: 1,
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
    typeBadge: {
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 4,
      backgroundColor: theme.black10,
      flexShrink: 0,
    },
    typeBadgeText: {
      fontSize: fontSizes.xs,
      fontWeight: fontWeights.medium,
      color: theme.black80,
    },
    // Under the name, or under the figures where they have their own lines.
    badgeLine: {
      alignSelf: "flex-start",
      marginTop: 4,
      marginStart: ROW_ICON_SPACE,
    },
    badgeLineStacked: {
      marginStart: 0,
    },
    // Keeps a cut name, a chip or the "!" badge off the figures, by the gap
    // Transactions rows leave (w23-routine/460).
    trailing: {
      alignItems: "flex-end",
      marginStart: space.sm,
    },
    change: {
      fontSize: fontSizes.md,
    },
    balance: {
      marginTop: 2,
      fontSize: fontSizes.xs,
      color: theme.black80,
    },
  });

type AccountEntryRowProps = {
  row: AccountJournalRow;
  currency: string;
  onPress?: () => void;
  /**
   * Which way a change moves net worth: 1 for Assets and Liabilities, -1 for
   * Income, Expenses and Equity. The change keeps its ledger sign; only its
   * color follows this, so salary reads favorable and spending does not.
   */
  netWorthSign?: 1 | -1;
  /** Today as a ledger date: a row dated after it reads Upcoming. */
  today?: string;
};

export function AccountEntryRow({
  row,
  currency,
  onPress,
  netWorthSign = 1,
  today,
}: AccountEntryRowProps): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const { fontScale } = useWindowDimensions();
  // Accessibility text sizes stack every row and let its name wrap.
  const largeText = prefersStackedLayout(fontScale);
  const [rowWidth, setRowWidth] = useState(0);
  const onRowLayout = useCallback(
    (event: LayoutChangeEvent) => setRowWidth(event.nativeEvent.layout.width),
    [],
  );
  const theme = useTheme().colorTheme;
  const { t, locale } = useTranslations();

  // Pending warns; a forecast, a pad or another flag is noted, and a row
  // dated after today reads Upcoming, as on Transactions. Only "!" was
  // marked, so a planned grocery run read as money spent (w21/781).
  const badge = entryFlagBadge(row.flag, row.notBooked === true);
  // A sentence, not a mark: it cut the name to "Br…", so it gets a line of its
  // own under the row, as on Transactions (w23-routine/543).
  const notBooked = badge?.kind === "notBooked";
  const flagLabel =
    badge === null
      ? null
      : entryFlagBadgeText(badge, {
          pending: t("pending"),
          forecast: t("entryForecast"),
          pad: t("pad"),
          notBooked: t("entryNotBooked"),
        });
  // A commodity account's rows read in its units, with what each change cost.
  const { units } = row;
  // Moved only other currencies: show them, not a zero, and say they are
  // outside the running total (w21/100). Moved both: the other leg goes on a
  // line of its own under the shown change (w21/421), then Persian's "، ": a
  // middle dot beside its digits read as its zero `۰` (w23-routine/391).
  const otherChanges = row.otherChanges ?? [];
  const onlyOthers = otherChanges.length > 0 && row.change === 0;
  // As the ledger wrote them when a double cannot hold them (w21/782).
  const exactUnits = (exact: string | undefined) =>
    units && exact !== undefined
      ? formatExactUnits(exact, units.currency, false, units.heldAtCost)
      : null;
  const changeText = onlyOthers
    ? formatOtherChanges(otherChanges)
    : units
      ? formatUnitsChange(
          row.change,
          units.currency,
          units.scale,
          row.changeExact,
          units.heldAtCost,
        )
      : formatAccountJournalChange(
          row.change,
          currency,
          row.moneyScale ?? 2,
          row.changeExact,
        );
  const notInTotalText =
    otherChanges.length === 0
      ? null
      : onlyOthers
        ? t("valuationNotInTotalTag")
        : `${formatOtherChanges(otherChanges)}${partSeparator(locale)}${t("valuationNotInTotalTag")}`;
  // Each amount kept whole, so a "Balance:" line that wraps never leaves
  // "-5,570.00" or German "1.045,00" at the end of one line and "EUR" or "$"
  // at the start of the next (w23-routine/405).
  const balanceText = units
    ? keepAmountWhole(
        exactUnits(row.balanceExact) ??
          formatUnits(
            row.balance,
            units.currency,
            units.scale,
            false,
            units.heldAtCost,
          ),
      )
    : row.otherBalances
      ? row.otherBalances
          .map((holding) => keepAmountWhole(formatHolding(holding)))
          .join(", ")
      : keepAmountWhole(
          formatAccountJournalBalance(
            row.balance,
            currency,
            row.moneyScale ?? 2,
            row.balanceExact,
          ),
        );
  // Open / Balance / Pad / … rows read as plain transactions otherwise: the
  // title falls back to the directive's own account name.
  const typeLabelKey = directiveTypeLabelKey(row.directiveType);
  // A split's units read neutral, not as a gain (w21/713). The neutral is
  // text, so it is the secondary-text stone, not the placeholder grey.
  const tone = journalChangeTone(
    row.change,
    netWorthSign,
    units?.cost,
    units ? units.scale : (row.moneyScale ?? 2),
  );
  const changeColor =
    tone === "up"
      ? theme.success
      : tone === "down"
        ? theme.error
        : theme.black80;

  const title = row.title || t("transaction");
  // Kept whole where the caption wraps: "+" then "$1,045.00", or German
  // "1.045,00" then "$", on two lines (w22/014, w23-routine/404).
  const costText =
    units && units.cost !== null
      ? t("atCost", {
          amount: isolateLtr(
            keepAmountWhole(
              formatSignedMoneyWithCurrency(units.cost, currency, true),
            ),
          ),
        })
      : null;
  // Amounts are isolated so a Persian label cannot reorder their signs and
  // symbols (w21/095).
  const balanceLine = `${t("balance")}: ${isolateLtr(balanceText)}`;
  // A row whose widest trailing line, the change or a caption under it, is
  // wider than its share stacks at any size, as Transactions rows do
  // (w23-routine/328): an 18-decimal ETH change cut the payee to "qa-2026…"
  // (w23-routine/336). The gap before the figures comes out of their share, so
  // the icon and name keep their half of the row. Until the row is measured it
  // keeps the side-by-side geometry.
  const room = (rowWidth - 2 * gutter) * ROW_AMOUNT_SHARE - space.sm;
  const stacked =
    largeText ||
    amountOverflows(changeText, fontSizes.md, fontScale, room) ||
    [notInTotalText, costText, balanceLine].some(
      (line) =>
        line !== null && amountOverflows(line, fontSizes.xs, fontScale, room),
    );
  const detail = row.detail;
  // A Balance row's assertion and its "Off by" wrap in the narrow middle
  // column; each amount stays whole there (w23-routine/405).
  const ledgerAmount = (amount: LedgerAmount) =>
    isolateLtr(keepAmountWhole(formatLedgerAmount(amount)));
  const directiveDetail =
    detail === undefined
      ? null
      : detail.kind === "balance"
        ? `${t("balance")} ${ledgerAmount(detail.amount)}`
        : detail.text;
  const detailText =
    today === undefined
      ? directiveDetail
      : entryRowUpcomingLine({
          date: row.date,
          today,
          upcomingLabel: t("entryUpcoming"),
          secondary: directiveDetail,
        });
  const offByText =
    detail?.kind === "balance" && detail.offBy
      ? t("balanceOffBy", { amount: ledgerAmount(detail.offBy) })
      : null;
  // Only a transaction's narration keeps two lines below the accessibility
  // sizes: its row opens the transaction, which shows the rest. A Note,
  // Document or Balance row does not open, so its text wraps in full; a note
  // cut at "the float…" could not be read anywhere else (w23-routine/344).
  const detailLines = largeText || detail?.kind !== "narration" ? undefined : 2;

  const flagBadge =
    badge && badge.kind !== "pending" ? (
      <View
        style={[
          styles.typeBadge,
          notBooked && styles.badgeLine,
          notBooked && stacked && styles.badgeLineStacked,
        ]}
      >
        <Text key={`flag-${fontScale}`} style={styles.typeBadgeText}>
          {flagLabel}
        </Text>
      </View>
    ) : null;

  const leading = (
    <>
      {/* Decorative: its glyph was a focus stop of its own (w21/141). */}
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <AccountTypeIcon postings={row.postings} payee={row.payee} />
      </View>

      <View style={styles.middleColumn}>
        <View style={styles.middle}>
          {/* An account name is cut in the middle, as on the Accounts tab: cut
              at its end, a parent's Open rows all read "Expenses:Qa202612…"
              (w23-routine/348). A payee or narration keeps its tail cut.
              Where the title wraps, an account wraps at its colons, as the
              header above does: unbroken, the Open row read "Expenses:Ente" /
              "rtainment:Stre" / "aming" at AX2 (w23-routine/413). A payee or
              narration is drawn as it is (`breaks` false). */}
          <AccountText
            key={`title-${fontScale}`}
            style={styles.title}
            numberOfLines={largeText ? undefined : 1}
            ellipsizeMode={row.titleIsAccount ? "middle" : "tail"}
            account={title}
            breaks={largeText && row.titleIsAccount === true}
          />
          {typeLabelKey && (
            <View style={styles.typeBadge}>
              <Text key={`type-${fontScale}`} style={styles.typeBadgeText}>
                {t(typeLabelKey)}
              </Text>
            </View>
          )}
          {badge?.kind === "pending" && (
            <View style={styles.badge}>
              <Text key={`pending-${fontScale}`} style={styles.badgeText}>
                !
              </Text>
            </View>
          )}
          {notBooked ? null : flagBadge}
        </View>
        {detailText !== null ? (
          <Text
            key={`detail-${fontScale}`}
            testID="account-entry-detail"
            style={styles.detail}
            numberOfLines={detailLines}
          >
            {detailText}
          </Text>
        ) : null}
        {offByText !== null ? (
          <AmountText
            testID="account-entry-off-by"
            style={[styles.detail, { color: theme.error }]}
          >
            {offByText}
          </AmountText>
        ) : null}
      </View>
    </>
  );

  const content = (
    <>
      {stacked ? <View style={styles.stackedMain}>{leading}</View> : leading}
      <View style={[styles.trailing, stacked && styles.trailingStacked]}>
        {/* One line: its sign and digits never split. Only a change wider
            than the whole row on its own line shrinks; it never ellipsizes. */}
        <AmountText
          mono="medium"
          {...HERO_AMOUNT_FIT}
          style={[styles.change, { color: changeColor }]}
        >
          {changeText}
        </AmountText>
        {notInTotalText !== null ? (
          <Text key={`not-in-total-${fontScale}`} style={styles.balance}>
            {notInTotalText}
          </Text>
        ) : null}
        {costText !== null ? (
          <AmountText style={styles.balance}>{costText}</AmountText>
        ) : null}
        <AmountText style={styles.balance}>{balanceLine}</AmountText>
      </View>
    </>
  );

  const body = notBooked ? (
    <>
      <View style={!stacked && styles.stackedMain}>{content}</View>
      {flagBadge}
    </>
  ) : (
    content
  );
  const rowStyle = [styles.row, (stacked || notBooked) && styles.rowStacked];

  // One name for the whole row, read from the visible text. The label also
  // keeps the type icon's glyph out of the name.
  // The type chip (Open, Close, Pad, Note, Balance) is part of it: Open, Pad and
  // Close rows read alike without it (w21/559).
  const accessibilityLabel = [
    title,
    typeLabelKey ? t(typeLabelKey) : null,
    detailText,
    offByText,
    changeText,
    notInTotalText,
    costText,
    balanceLine,
    flagLabel,
  ]
    .filter((part): part is string => Boolean(part))
    .join(", ");

  if (onPress) {
    return (
      <TouchableOpacity
        style={rowStyle}
        onLayout={onRowLayout}
        onPress={onPress}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
      >
        {body}
      </TouchableOpacity>
    );
  }

  return (
    <View
      style={rowStyle}
      onLayout={onRowLayout}
      accessible
      accessibilityLabel={accessibilityLabel}
    >
      {body}
    </View>
  );
}
