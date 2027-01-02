import { useState } from "react";
import {
  Alert,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { disclosureAccessibility } from "@/common/accessibility";
import { Ionicons } from "@expo/vector-icons";
import { ColorTheme } from "@/types/theme-props";
import {
  fontSizes,
  fontWeights,
  gutter,
  rowMinHeight,
  space,
  useTheme,
} from "@/common/theme";
import { formatLedgerDate, formatLedgerDateShort } from "@/common/date-format";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import { AmountText } from "@/components";
import { HERO_AMOUNT_FIT } from "@/components/amount-text/hero-amount-fit";
import { WholeWords } from "@/components/whole-words";
import { useLedgerAccess } from "@/common/hooks/use-ledger-access";
import { useToday } from "@/common/hooks/use-today";
import { journalRowKeys } from "@/screens/transactions-screen/utils/merge-journal-page";
import { useDeleteBudgetEntry } from "@/screens/budget-screen/hooks/use-delete-budget-entry";
import { selectBudgetEntryActions } from "@/screens/budget-screen/selectors/select-budget-write-actions";
import {
  historyCountLabel,
  intervalAdjectiveKey,
  intervalLabelKey,
} from "@/screens/budget-screen/selectors/budget-labels";
import {
  formatBudgetEntryAmount,
  selectHistoryRows,
  type BudgetGroup,
  type BudgetHistoryRow,
} from "@/screens/budget-screen/selectors/budget-selectors";
import { isolateLtr } from "@/common/bidi";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { InlineError } from "@/components/inline-error";
import { iconActionSize } from "@/common/theme/spacing";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    // A full-width row, so a 44 pt target by its own height: at 33 pt a tap a
    // little above or below it missed (w23-routine/417).
    toggle: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: rowMinHeight,
      paddingHorizontal: gutter,
      paddingVertical: space.sm,
      marginTop: space.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black20,
    },
    toggleText: {
      flex: 1,
      fontSize: fontSizes.sm,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: rowMinHeight,
      paddingHorizontal: gutter,
      paddingVertical: space.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black20,
    },
    rowCurrent: {
      backgroundColor: theme.black20,
    },
    // What does not fit beside the rest takes a new line, and the bin keeps its
    // column: a long amount broke the interval inside its word, or left it no
    // room at all (w23-routine/591).
    entry: {
      flex: 1,
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      columnGap: space.xs,
      marginEnd: space.sm,
    },
    date: {
      width: 96,
      marginEnd: space.xs,
      fontSize: fontSizes.sm,
      color: theme.text01,
      textAlign: LEADING_TEXT_ALIGN,
    },
    interval: {
      fontSize: fontSizes.sm,
      color: theme.black80,
      textAlign: LEADING_TEXT_ALIGN,
    },
    amount: {
      fontSize: fontSizes.sm,
      fontWeight: fontWeights.medium,
      color: theme.text01,
      // At the end of its line, alone on it or not.
      marginStart: "auto",
    },
    // A 44 pt target around the 18 pt bin: it is destructive, and was 26 pt
    // (w21/485).
    deleteButton: {
      minWidth: iconActionSize,
      minHeight: iconActionSize,
      alignItems: "center",
      justifyContent: "center",
    },
    error: {
      paddingHorizontal: gutter,
      paddingBottom: space.sm,
      fontSize: fontSizes.sm,
      color: theme.error,
      textAlign: LEADING_TEXT_ALIGN,
    },
  });

type BudgetHistoryRowsProps = {
  group: BudgetGroup;
  ledgerId: string;
};

/**
 * A budget's dated entries, collapsed by default — most budgets have exactly
 * one, and the history is management detail rather than something to read at a
 * glance. Deleting removes a single dated entry, not the whole budget.
 */
export function BudgetHistoryRows({
  group,
  ledgerId,
}: BudgetHistoryRowsProps): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const { t, locale } = useTranslations();
  // Each Text below is keyed on it to re-measure after a live size change.
  const { fontScale } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { deleteBudgetEntry, deleting } = useDeleteBudgetEntry(ledgerId);
  const { canWrite } = useLedgerAccess();
  const { showDelete, deleteDisabled } = selectBudgetEntryActions(
    canWrite,
    deleting,
  );

  const today = useToday();
  const rows = selectHistoryRows(group, today);
  // Twin entries share a hash: their keys carry the ordinal (w21/910).
  const keys = journalRowKeys(rows);

  const confirmDelete = ({
    entry_hash: entryHash,
    date,
    interval,
    amount,
  }: BudgetHistoryRow) => {
    Alert.alert(
      t("budgetDeleteTitle"),
      t("budgetDeleteMessage", {
        interval: t(intervalAdjectiveKey(interval)),
        amount: isolateLtr(formatBudgetEntryAmount(amount, group.currency)),
        account: group.account,
        // In the reader's language, not ISO (w21/366).
        date: formatLedgerDate(date, locale),
      }),
      [
        { text: t("cancel"), style: "cancel" },
        {
          text: t("budgetDelete"),
          style: "destructive",
          onPress: async () => {
            setError(null);
            const result = await deleteBudgetEntry(entryHash);
            if (result.ok) {
              return;
            }
            setError(result.message || t("budgetDeleteFailed"));
          },
        },
      ],
    );
  };

  return (
    <View>
      <TouchableOpacity
        style={styles.toggle}
        onPress={() => setExpanded((value) => !value)}
        accessibilityRole="button"
        // Named by its text alone: the chevron glyph read as "U+F…" (w21/141).
        accessibilityLabel={historyCountLabel(rows.length, t, locale)}
        {...disclosureAccessibility(expanded, t)}
      >
        <Text key={`toggle-${fontScale}`} style={styles.toggleText}>
          {historyCountLabel(rows.length, t, locale)}
        </Text>
        <Ionicons
          name={expanded ? "chevron-up" : "chevron-down"}
          size={16}
          // The toggle's only visual cue, so 3:1 (black60 was 1.62:1, w22/027).
          color={theme.black80}
        />
      </TouchableOpacity>

      {expanded &&
        rows.map((row) => (
          <View
            key={keys.get(row)}
            style={[styles.row, row.isCurrent && styles.rowCurrent]}
          >
            <View style={styles.entry}>
              <Text key={`date-${fontScale}`} style={styles.date}>
                {formatLedgerDateShort(row.date, locale)}
              </Text>
              <WholeWords
                text={t(intervalLabelKey(row.interval))}
                style={styles.interval}
              >
                <Text key={`interval-${fontScale}`} style={styles.interval}>
                  {t(intervalLabelKey(row.interval))}
                </Text>
              </WholeWords>
              <AmountText style={styles.amount} {...HERO_AMOUNT_FIT}>
                {formatBudgetEntryAmount(row.amount, group.currency)}
              </AmountText>
            </View>
            {showDelete && (
              <TouchableOpacity
                style={styles.deleteButton}
                disabled={deleteDisabled}
                onPress={() => confirmDelete(row)}
                accessibilityRole="button"
                // Which entry: every row's button read "Delete" (w21/142).
                accessibilityLabel={t("budgetDeleteNamed", {
                  date: formatLedgerDate(row.date, locale),
                  amount: formatBudgetEntryAmount(row.amount, group.currency),
                })}
              >
                <Ionicons
                  name="trash-outline"
                  size={18}
                  color={deleteDisabled ? theme.black60 : theme.error}
                />
              </TouchableOpacity>
            )}
          </View>
        ))}

      {error && <InlineError style={styles.error} message={error} />}
    </View>
  );
}
