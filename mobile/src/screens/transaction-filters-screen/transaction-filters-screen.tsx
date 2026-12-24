import { useGuest } from "@/common/guest/guest-context";
import { LEADING_TEXT_ALIGN } from "@/common/rtl";
import { useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { getFormatDate, parseFormatDate } from "@/common/format-util";
import { pushAccountPicker } from "@/screens/account-picker-screen/push-account-picker";
import { useThemeStyle } from "@/common/hooks";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  fontSizes,
  fontWeights,
  headerActionMaxFontSizeMultiplier,
  useTheme,
} from "@/common/theme";
import { iconActionSize } from "@/common/theme/spacing";
import { contentColumn } from "@/common/content-column";
import { Button, DatePickerModal } from "@/components";
import { ListItem } from "@/screens/multi-postings-transaction/list-item";
import { ColorTheme } from "@/types/theme-props";
import {
  DATE_RANGE_KEYS,
  DATE_RANGE_LABEL_KEYS,
  DateRangeKey,
  NO_FILTERS,
  TRANSACTION_STATUSES,
  TransactionFilters,
  TransactionStatus,
} from "@/screens/transactions-screen/filters/types";
import {
  isDateRangeValid,
  MAX_FILTER_DAY,
  calendarMonthsStart,
  selectFiltersForLedger,
} from "@/screens/transactions-screen/filters/select-filter-query";
import { transactionFiltersVar } from "@/screens/transactions-screen/filters/var";
import { useLedgerGuard } from "@/components/ledger-guard";

type PickerTarget = "start" | "end";

/** The latest day the server can query past (w21/307). */
const MAX_FILTER_DATE = parseFormatDate(MAX_FILTER_DAY);

/**
 * A chip is drawn 30 pt tall at the default text size: its 13 pt label's 16 pt
 * line, 6 pt of padding and a 1 pt edge above and below.
 */
const CHIP_HEIGHT = 16 + (6 + 1) * 2;
/**
 * Makes a chip a 44 pt target without moving it (w23-routine/472). Nothing at
 * the sides: neighbouring chips are 8 pt apart.
 */
const CHIP_SLOP_V = (iconActionSize - CHIP_HEIGHT) / 2;
const CHIP_HIT_SLOP = { top: CHIP_SLOP_V, bottom: CHIP_SLOP_V };

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.white,
    },
    scrollContent: {
      // Capped centered column on iPad; a no-op on phones (w21/m2).
      ...contentColumn,
      paddingBottom: 24,
    },
    section: {
      paddingTop: 20,
    },
    sectionTitle: {
      fontSize: fontSizes.sm,
      fontWeight: fontWeights.medium,
      color: theme.black80,
      textTransform: "uppercase",
      paddingHorizontal: 16,
      marginBottom: 10,
      textAlign: LEADING_TEXT_ALIGN,
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      columnGap: 8,
      // Chips on a second line keep clear of the first line's slop.
      rowGap: CHIP_SLOP_V * 2,
      paddingHorizontal: 16,
    },
    // Pill metrics shared by the status and date rows, so the two read as one
    // control set rather than two sizes stacked on each other.
    chip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.controlBorder,
      backgroundColor: theme.white,
    },
    chipActive: {
      backgroundColor: theme.primary,
      borderColor: theme.primary,
    },
    chipPressed: {
      opacity: 0.7,
    },
    chipText: {
      fontSize: fontSizes.sm,
      fontWeight: fontWeights.medium,
      color: theme.black90,
    },
    chipTextActive: {
      color: theme.white,
    },
    // Full-bleed list block, matching the account/date rows elsewhere in the app.
    rows: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black20,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.black20,
    },
    // The chip row sits directly above the custom rows and needs breathing room.
    rowsUnderChips: {
      marginTop: 12,
    },
    rangeError: {
      paddingHorizontal: 16,
      marginTop: 8,
      fontSize: fontSizes.sm,
      color: theme.error,
      textAlign: LEADING_TEXT_ALIGN,
    },
    accountRow: {
      flexDirection: "row",
      alignItems: "center",
    },
    accountRowItem: {
      flex: 1,
    },
    clearAccount: {
      paddingHorizontal: 16,
    },
    headerAction: {
      fontSize: fontSizes.lg,
      color: theme.primary,
    },
    footer: {
      // Never squeezed by the growing Apply button above the safe area: the
      // footer keeps whatever height its button needs and the ScrollView body
      // above it gives up the space instead (RN's default flexShrink is 0;
      // stated here because that is the behaviour this layout depends on).
      flexShrink: 0,
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black20,
      backgroundColor: theme.white,
    },
  });

const FilterChip = ({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) => {
  const styles = useThemeStyle(getStyles);
  const { fontScale } = useWindowDimensions();
  return (
    <Pressable
      style={({ pressed }) => [
        styles.chip,
        active && styles.chipActive,
        pressed && styles.chipPressed,
      ]}
      onPress={onPress}
      hitSlop={CHIP_HIT_SLOP}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Text
        key={`chip-${fontScale}`}
        style={[styles.chipText, active && styles.chipTextActive]}
      >
        {label}
      </Text>
    </Pressable>
  );
};

/**
 * Filter sheet for the transactions tab: status, date range and account.
 *
 * Edits a draft — nothing reaches `transactionFiltersVar` (and so nothing
 * refetches) until Apply, and dismissing the modal drops the draft.
 *
 * The draft belongs to the ledger it was seeded from. An app link can select
 * another ledger while this sheet stays in the history behind it, and native
 * Back then revives the sheet; keying the sheet by ledger remounts it there,
 * discarding the old draft (and making an outstanding picker callback inert)
 * and seeding only the new ledger's own saved filters. Without the boundary,
 * Apply would stamp one ledger's account onto another's saved filter. See
 * `TransactionFiltersScreen` below.
 */
const TransactionFiltersSheet = ({
  ledgerId,
}: {
  ledgerId: string;
}): JSX.Element => {
  const router = useRouter();
  const guest = useGuest();
  const styles = useThemeStyle(getStyles);
  // Keys the sheet's labels on the live text scale so a size change while it
  // is open remeasures them (see DateSectionHeader); the draft is state of
  // this sheet and survives.
  const { fontScale } = useWindowDimensions();
  const theme = useTheme().colorTheme;
  const { t } = useTranslations();

  const filtersVar = guest?.transactionFilters ?? transactionFiltersVar;

  const [draft, setDraft] = useState<TransactionFilters>(() =>
    selectFiltersForLedger(filtersVar(), ledgerId),
  );
  const [pickerTarget, setPickerTarget] = useState<PickerTarget | null>(null);

  const toggleStatus = (status: TransactionStatus) => {
    setDraft((prev) => ({
      ...prev,
      statuses: prev.statuses.includes(status)
        ? prev.statuses.filter((s) => s !== status)
        : [...prev.statuses, status],
    }));
  };

  const changeRange = (range: DateRangeKey) => {
    setDraft((prev) => {
      if (range !== "custom") {
        return { ...prev, range };
      }
      // Seed a usable window so a half-filled custom range never silently
      // filters nothing: the 1M pill's window, this month through today.
      const today = new Date();
      return {
        ...prev,
        range,
        startDate:
          prev.startDate ?? getFormatDate(calendarMonthsStart(today, 1)),
        endDate: prev.endDate ?? getFormatDate(today),
      };
    });
  };

  const pickAccount = () => {
    pushAccountPicker(router, {
      type: "filter",
      preview: !!guest,
      current: draft.account,
      onSelect: (account) => setDraft((prev) => ({ ...prev, account })),
    });
  };

  // A reversed custom window cannot be serialized, so Apply stays blocked
  // rather than writing a draft the journal would fail on. The draft keeps both
  // dates as typed — nothing is swapped or dropped — and Cancel still leaves
  // the last applied filter in place.
  const isRangeValid = isDateRangeValid(draft);

  const apply = () => {
    if (!isRangeValid) return;
    filtersVar({ ledgerId, filters: draft });
    router.back();
  };

  const pickerDate = (() => {
    const value = pickerTarget === "end" ? draft.endDate : draft.startDate;
    return value ? parseFormatDate(value) : new Date();
  })();

  const confirmDate = (date: Date) => {
    const value = getFormatDate(date);
    setDraft((prev) =>
      pickerTarget === "end"
        ? { ...prev, endDate: value }
        : { ...prev, startDate: value },
    );
    setPickerTarget(null);
  };

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      <Stack.Screen
        options={{
          headerTitle: t("filters"),
          headerLeft: () => (
            <Pressable
              onPress={() => router.back()}
              hitSlop={10}
              accessibilityRole="button"
            >
              <Text
                key={`header-reset-${fontScale}`}
                style={styles.headerAction}
                numberOfLines={1}
                maxFontSizeMultiplier={headerActionMaxFontSizeMultiplier}
              >
                {t("cancel")}
              </Text>
            </Pressable>
          ),
          headerRight: () => (
            <Pressable
              onPress={() => setDraft(NO_FILTERS)}
              hitSlop={10}
              accessibilityRole="button"
            >
              <Text
                key={`header-close-${fontScale}`}
                style={styles.headerAction}
                numberOfLines={1}
                maxFontSizeMultiplier={headerActionMaxFontSizeMultiplier}
              >
                {t("reset")}
              </Text>
            </Pressable>
          ),
        }}
      />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.section}>
          <Text
            key={`status-title-${fontScale}`}
            style={styles.sectionTitle}
            accessibilityRole="header"
          >
            {t("filterStatus")}
          </Text>
          <View style={styles.chipRow}>
            {TRANSACTION_STATUSES.map((status) => (
              <FilterChip
                key={status}
                label={t(status)}
                active={draft.statuses.includes(status)}
                onPress={() => toggleStatus(status)}
              />
            ))}
          </View>
        </View>

        <View style={styles.section}>
          <Text
            key={`range-title-${fontScale}`}
            style={styles.sectionTitle}
            accessibilityRole="header"
          >
            {t("filterDateRange")}
          </Text>
          <View style={styles.chipRow}>
            {DATE_RANGE_KEYS.map((key) => (
              <FilterChip
                key={key}
                label={t(DATE_RANGE_LABEL_KEYS[key])}
                active={draft.range === key}
                onPress={() => changeRange(key)}
              />
            ))}
          </View>
          {draft.range === "custom" && (
            <View style={[styles.rows, styles.rowsUnderChips]}>
              <ListItem
                key={`start-${fontScale}`}
                title={t("startDate").toUpperCase()}
                content={draft.startDate ?? ""}
                onPress={() => setPickerTarget("start")}
              />
              <ListItem
                key={`end-${fontScale}`}
                title={t("endDate").toUpperCase()}
                content={draft.endDate ?? ""}
                showDivider
                onPress={() => setPickerTarget("end")}
              />
            </View>
          )}
          {draft.range === "custom" && !isRangeValid ? (
            <Text
              key={`range-error-${fontScale}`}
              style={styles.rangeError}
              testID="filter-range-error"
            >
              {t("filterDateRangeInvalid")}
            </Text>
          ) : null}
        </View>

        <View style={styles.section}>
          <Text
            key={`account-title-${fontScale}`}
            style={styles.sectionTitle}
            accessibilityRole="header"
          >
            {t("filterAccount")}
          </Text>
          <View style={[styles.rows, styles.accountRow]}>
            <View style={styles.accountRowItem}>
              <ListItem
                key={`account-row-${fontScale}`}
                // title={t("account").toUpperCase()}
                // The chosen account wraps at its colons; without one the row
                // reads "All accounts" on one line (w23-routine/412).
                account={draft.account}
                content={t("allAccounts")}
                onPress={pickAccount}
              />
            </View>
            {draft.account ? (
              <TouchableOpacity
                style={styles.clearAccount}
                onPress={() =>
                  setDraft((prev) => ({ ...prev, account: undefined }))
                }
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={t("clearAccount")}
              >
                <Ionicons
                  name="close-circle"
                  size={20}
                  // 3:1 on the sheet; black60 was 1.78:1 (w22/027).
                  color={theme.controlBorder}
                />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Button
          key={`apply-${fontScale}`}
          onPress={apply}
          disabled={!isRangeValid}
        >
          {t("apply")}
        </Button>
      </View>

      <DatePickerModal
        isVisible={pickerTarget !== null}
        mode="date"
        date={pickerDate}
        maximumDate={MAX_FILTER_DATE}
        onConfirm={confirmDate}
        onCancel={() => setPickerTarget(null)}
      />
    </SafeAreaView>
  );
};

/**
 * The sheet, keyed by the selected ledger: a ledger switch while the sheet is
 * retained remounts it, so a draft (or a pending account-picker callback) from
 * the previous ledger can never be applied under the new one.
 */
export const TransactionFiltersScreen = (): JSX.Element => {
  const ledgerId = useLedgerGuard();
  return <TransactionFiltersSheet key={ledgerId} ledgerId={ledgerId} />;
};
