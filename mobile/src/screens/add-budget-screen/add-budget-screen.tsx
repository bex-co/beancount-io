import { formatLedgerDate } from "@/common/date-format";
import { takesBudget } from "@/common/account-root";
import { isolateAccountPath } from "@/common/bidi";
import { AccountText } from "@/components/account-text";
import { useAccountCloseDates } from "@/common/hooks/use-account-close-dates";
import { closedBeforeDate, datesOn } from "@/common/account-close-dates";
import { useAccountOpenCurrencies } from "@/common/hooks/use-account-open-currencies";
import { refusesCurrency } from "@/common/account-currencies";
import {
  accountOnlyCurrency,
  heldCurrenciesOf,
} from "@/components/account-list/held-currencies";
import { useTrialBalance } from "@/screens/accounts-screen/hooks/use-trial-balance";
import {
  budgetCurrencyOptions,
  budgetStartCurrency,
  defaultBudgetCurrency,
} from "./currency-options";
import { TextInputModal } from "@/components/text-input-modal";
import { typedCurrencyCode } from "@/screens/open-account-screen/account-name";
import { useEffect, useMemo, useRef, useState } from "react";
import { InlineError } from "@/components/inline-error";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Stack, useRouter } from "expo-router";
import { budgetAmountPlaceholder } from "./amount-placeholder";
import { SafeAreaView } from "react-native-safe-area-context";
import { haptics } from "@/common/haptics";
import { useLedgerMeta } from "@/common/hooks/use-ledger-meta";
import { useLedgerRootNames } from "@/common/hooks/use-ledger-root-names";
import { useSession } from "@/common/hooks/use-session";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  fontSizes,
  fontWeights,
  gutter,
  headerActionMaxFontSizeMultiplier,
  headerActionStyle,
  prefersStackedLayout,
  space,
  useTheme,
} from "@/common/theme";
import { contentColumn } from "@/common/content-column";
import { pushAccountPicker } from "@/screens/account-picker-screen/push-account-picker";
import { useUnsavedChangesGuard } from "@/common/hooks/use-unsaved-changes-guard";
import { isDraftDirty } from "@/common/draft-dirty";
import { updateBudgetDates } from "./update-date";
import { budgetRoute } from "@/screens/budget-screen/budget-focus";
import { useBudgetGroups } from "@/screens/budget-screen/hooks/use-budget-groups";
import {
  budgetInEffectDate,
  type BudgetGroup,
} from "@/screens/budget-screen/selectors/budget-selectors";
import { DatePickerModal } from "@/components/date-picker-modal";
import { LedgerGuard, useLedgerGuard } from "@/components/ledger-guard";
import { FormLedgerName } from "@/components/form-ledger-name";
import { LoadingTile } from "@/components/loading-tile";
import { Picker } from "@/components/picker";
import type { ColorTheme } from "@/types/theme-props";
import { useEarlierSave } from "@/common/hooks/use-earlier-save";
import { useSingleEntryWrite } from "@/common/hooks/use-single-entry-write";
import {
  buildBudgetEntry,
  readBudgetAmount,
} from "@/screens/budget-screen/build-budget-entry";
import { AmountReadingNote } from "@/screens/multi-postings-transaction/amount-reading-note";
import { recordedAmountNote } from "@/screens/multi-postings-transaction/postings-utils";
import { currencyMinorUnits } from "@/common/currency-util";
import { writesDecimalComma } from "@/common/number-locale";
import {
  intervalLabelKey,
  type WritableBudgetInterval,
} from "@/screens/budget-screen/selectors/budget-labels";
import { useLedgerFiscalYearEndQuery } from "@/generated-graphql/graphql";
import {
  budgetIntervalChoice,
  initialBudgetInterval,
  olderServerRefusedFiscal,
} from "./interval-choice";
import { getFormatDate } from "@/common/format-util";
import {
  LEADING_TEXT_ALIGN,
  directionalIcon,
  trailingInputTextAlign,
} from "@/common/rtl";
import { useFocusedFieldInView } from "@/common/hooks/use-focused-field-in-view";
import { useIsHere } from "@/common/hooks/use-is-here";
import { useRouteParams } from "@/common/hooks/use-route-params";

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.white,
    },
    doneButton: headerActionStyle(theme),
    doneButtonDisabled: {
      color: theme.black60,
    },
    content: {
      // Capped centered column on iPad; a no-op on phones (w21/1005).
      ...contentColumn,
      paddingHorizontal: gutter,
      paddingTop: space.md,
      paddingBottom: space.xl,
      gap: space.md,
    },
    card: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.black20,
      borderRadius: 12,
      backgroundColor: theme.white,
      overflow: "hidden",
    },
    row: {
      minHeight: 58,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      flexDirection: "row",
      alignItems: "center",
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black20,
    },
    label: {
      flex: 1,
      color: theme.black80,
      fontSize: fontSizes.md,
      textAlign: LEADING_TEXT_ALIGN,
    },
    value: {
      maxWidth: "58%",
      color: theme.text01,
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      textAlign: "right",
    },
    valueMuted: {
      color: theme.controlPlaceholder,
    },
    // The Account row (w23-routine/410). Its label keeps its own width and
    // holds only the room the account leaves; the account takes the rest of
    // the row instead of 58% of it, sits at the trailing edge while it fits on
    // one line, and wraps from the leading edge when it does not.
    accountLabel: {
      flex: 0,
      flexGrow: 1,
      marginEnd: space.md,
    },
    accountValue: {
      maxWidth: "100%",
      flexShrink: 1,
      textAlign: LEADING_TEXT_ALIGN,
    },
    // From the shared threshold the account goes under its label, with the
    // row's whole width, as on New Transaction.
    accountStacked: {
      flex: 1,
      gap: space.xxs,
    },
    chevron: {
      marginStart: space.xs,
    },
    amountInput: {
      flex: 1,
      minHeight: 44,
      paddingHorizontal: space.sm,
      color: theme.text01,
      fontSize: fontSizes.lg,
      textAlign: trailingInputTextAlign(),
    },
    help: {
      paddingHorizontal: space.xs,
      color: theme.black80,
      fontSize: fontSizes.sm,
      lineHeight: 20,
      textAlign: LEADING_TEXT_ALIGN,
    },
    error: {
      paddingHorizontal: space.xs,
      color: theme.error,
      fontSize: fontSizes.sm,
      lineHeight: 20,
      textAlign: LEADING_TEXT_ALIGN,
    },
    amountNote: {
      paddingHorizontal: space.xs,
    },
  });

type PickerKind = "interval" | "currency" | null;

const OTHER_CURRENCY = "__other_currency__";
const EXAMPLE_CURRENCY = "EUR";

type FormRowProps = {
  label: string;
  /** What the row shows; on the account row, until an account is chosen. */
  value: string;
  /** Omitted for a fixed field: no chevron, no tap target. */
  onPress?: () => void;
  muted?: boolean;
  first?: boolean;
  /** What VoiceOver reads when it differs from what is shown: an example is not a choice (w21/925). */
  spokenValue?: string;
  /** Held still while Done's write is on its way (w23-routine/402). */
  locked: boolean;
  /**
   * What the row chooses from is still being read: its picker offered a euro
   * ledger "USD" until then (w23-routine/532).
   */
  pending?: boolean;
  /**
   * Set on the account row: the chosen account, or "" before one is chosen.
   * It is drawn through `AccountText`: it wraps at its colons onto up to three
   * lines and, out of room, loses its head, never its leaf, as on New
   * Transaction, transaction detail and Budget (w23-routine/379, /380, /382).
   * On one head-cut line capped at 58% of the row it read "…od:Groceries" at
   * AX2, and at the default size a long one lost its head beside an empty
   * label column (w23-routine/410).
   */
  account?: string;
};

/** One labelled disclosure row of the form card. */
function FormRow({
  label,
  value,
  onPress,
  muted,
  first,
  spokenValue,
  locked,
  pending = false,
  account,
}: FormRowProps): JSX.Element {
  const styles = useThemeStyle(getStyles);
  const chevronColor = useTheme().colorTheme.black60;
  // Keys re-measure the Texts after a live text-size change (w22/024).
  const { fontScale } = useWindowDimensions();
  const wraps = account !== undefined;
  const labelText = (
    <Text
      key={`label-${fontScale}`}
      style={[styles.label, wraps && styles.accountLabel]}
    >
      {label}
    </Text>
  );
  const valueStyle = [
    styles.value,
    wraps && styles.accountValue,
    muted && styles.valueMuted,
  ];
  const valueText = account ? (
    <AccountText
      key={`value-${fontScale}`}
      style={valueStyle}
      numberOfLines={3}
      ellipsizeMode="head"
      account={account}
      format={isolateAccountPath}
    />
  ) : pending && !value ? (
    <LoadingTile width={44} height={16} />
  ) : (
    <Text
      key={`value-${fontScale}`}
      style={valueStyle}
      numberOfLines={wraps ? 3 : 1}
      ellipsizeMode="head"
    >
      {value}
    </Text>
  );
  return (
    <TouchableOpacity
      style={[styles.row, !first && styles.rowDivider]}
      onPress={onPress}
      disabled={!onPress || locked || pending}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: pending }}
      accessibilityValue={{ text: spokenValue ?? value }}
    >
      {wraps && prefersStackedLayout(fontScale) ? (
        <View style={styles.accountStacked}>
          {labelText}
          {valueText}
        </View>
      ) : (
        <>
          {labelText}
          {valueText}
        </>
      )}
      {onPress && (
        <Ionicons
          style={styles.chevron}
          name={directionalIcon("chevron-forward")}
          size={16}
          color={chevronColor}
        />
      )}
    </TouchableOpacity>
  );
}

function AddBudgetScreenImpl(): JSX.Element {
  const { t, locale } = useTranslations();
  // Keys re-measure the Texts, the header's Done included, after a live
  // text-size change (w22/024).
  const { fontScale } = useWindowDimensions();
  const fieldInView = useFocusedFieldInView();
  const router = useRouter();
  const theme = useTheme().colorTheme;
  const styles = useThemeStyle(getStyles);
  const ledgerId = useLedgerGuard();
  const { userId } = useSession();
  const {
    data: ledgerMeta,
    currencies,
    loading: metaLoading,
    error: metaError,
  } = useLedgerMeta(userId, ledgerId);
  const {
    writeEntry: saveBudget,
    loading,
    startAnother,
  } = useSingleEntryWrite(ledgerId, buildBudgetEntry);
  const askAboutEarlierSave = useEarlierSave(startAnother);
  const isHere = useIsHere();
  const roots = useLedgerRootNames();

  const params = useRouteParams<{
    account?: string;
    interval?: string;
    currency?: string;
    currentAmount?: string;
    currentDate?: string;
  }>();
  // Reached from a card, the account is fixed: a budget's history belongs to
  // one account+currency pair, so changing it here would silently start a
  // different budget instead of updating this one.
  const lockedAccount = params.account;
  const isUpdate = Boolean(lockedAccount);

  const [account, setAccount] = useState(lockedAccount ?? "");
  // An Update keeps the card's cadence, a fiscal one included, when the
  // ledger's `fiscal-year-end` permits it; Add offers the fiscal cadences the
  // same way. One the ledger or an older server cannot take is named, explained
  // before Done and never sent (w23-routine/314, w23-routine/335).
  const startInterval = initialBudgetInterval(params.interval);
  const [interval, setInterval] =
    useState<WritableBudgetInterval>(startInterval);
  const fiscalYearEnd = useLedgerFiscalYearEndQuery({
    variables: { ledgerId },
    skip: !ledgerId,
  });
  const [fiscalRefused, setFiscalRefused] = useState(false);
  const intervalChoice = budgetIntervalChoice(interval, {
    yearEnd: fiscalYearEnd.data?.getLedger.favaOptions.fiscalYearEnd,
    settled:
      fiscalYearEnd.data !== undefined || fiscalYearEnd.error !== undefined,
    refused: fiscalRefused,
  });
  const [amount, setAmount] = useState("");
  // The reading picked for an `amount` the app language reads two ways
  // (German "1.250"); cleared with each edit (w23-routine/384).
  const [amountPick, setAmountPick] = useState<string | null>(null);
  const startPicked = params.currency ?? "";
  const [pickedCurrency, setPickedCurrency] = useState(startPicked);
  // An Update starts no earlier than the entry it replaces (w21/623).
  const dates = updateBudgetDates(params.currentDate, new Date());
  const [date, setDate] = useState(() => dates.initial);
  // The day the form opened on, kept: `dates.initial` is today, so a form left
  // open past midnight would otherwise count as changed.
  const startDate = useRef(getFormatDate(date));
  const [picker, setPicker] = useState<PickerKind>(null);
  const [typedCurrencies, setTypedCurrencies] = useState<string[]>([]);
  const [otherCurrencyVisible, setOtherCurrencyVisible] = useState(false);
  const [datePickerVisible, setDatePickerVisible] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // A committed save disables submit: a cold-link form that fails to leave
  // must never invite a duplicate resubmit (w1/032).
  const [saved, setSaved] = useState(false);
  // Set as the save lands, before it navigates away: leaving after a save is not
  // a discard.
  const savedOutRef = useRef(false);

  // Empty means "not chosen yet" — the picker only ever sets a non-empty value,
  // so the ledger's default fills in until then without an effect to sync it.
  // An account opened for other currencies starts the budget in its own
  // (w23-routine/319), and one that holds one currency starts it in that
  // (w21/946), until one is chosen by hand.
  const closeDates = useAccountCloseDates(ledgerId);
  const openCurrencies = useAccountOpenCurrencies(ledgerId);
  const accountAllows = openCurrencies.get(account.trim()) ?? NO_CURRENCIES;
  // From the trial balance in units, which holds every root's accounts.
  const { data: heldData } = useTrialBalance(ledgerId, undefined, "units");
  const held = useMemo(() => heldCurrenciesOf(heldData), [heldData]);
  const unpickedCurrency = budgetStartCurrency(
    accountAllows,
    accountOnlyCurrency(account, held),
    metaLoading
      ? ""
      : defaultBudgetCurrency(currencies, ledgerMeta?.currencies ?? []),
  );
  const currency = pickedCurrency || unpickedCurrency;

  // Back asks before it drops any change, as on Open Account: a typed amount
  // (w21/631), and a picked account, interval, date or currency too
  // (w23-routine/368). The currency counts only where it differs from the one
  // the form shows unpicked, so the ledger's default settling never does. It
  // waits while Done's write is on its way, and every field takes no edits
  // (`loading` below): the form closes when the write lands, with the budget
  // it sent, so a change made meanwhile was dropped without a word
  // (w23-routine/402). A failed write frees them again.
  useUnsavedChangesGuard(
    !saved &&
      isDraftDirty(
        {
          account,
          interval,
          amount: amount.trim(),
          currency,
          date: getFormatDate(date),
        },
        {
          account: lockedAccount ?? "",
          interval: startInterval,
          amount: "",
          currency: startPicked || unpickedCurrency,
          date: startDate.current,
        },
      ),
    savedOutRef,
    loading,
  );
  // Said before Done, which still sends it: the server's refusal was the first
  // word, and the currency the account needs was not on the wheel.
  const currencyRefused = refusesCurrency(accountAllows, currency);

  // Adding for an account and currency that already have a budget is an
  // Update by another road: it keeps the Update's earliest date, shows the
  // current amount, and says it replaces it (w21/947).
  const { groups: budgets } = useBudgetGroups(isUpdate ? undefined : ledgerId);
  // Held from Done on: the ledger is read again before the form closes, and
  // the new budget in it replaces nothing. A failed save lets go of it
  // (w23-routine/564).
  const [atDone, setAtDone] = useState<{ existing?: BudgetGroup } | null>(null);
  const existing = isUpdate
    ? undefined
    : atDone
      ? atDone.existing
      : budgets.find(
          (group) =>
            group.account === account.trim() && group.currency === currency,
        );
  const existingDates = existing
    ? updateBudgetDates(budgetInEffectDate(existing), new Date())
    : null;
  const minimumDate = existingDates?.minimum ?? dates.minimum;
  useEffect(() => {
    if (minimumDate && date < minimumDate) setDate(minimumDate);
  }, [minimumDate, date]);

  // Written verbatim into the directive, so only a number may pass (w0/038).
  // A lone `1,250` or `1.250` is read by the app language, as New Transaction
  // reads it; where the language could mean either, the reader picks
  // (w23-routine/384).
  const commaDecimal = writesDecimalComma(locale);
  const minorUnits = currencyMinorUnits(currency);
  const amountReading = readBudgetAmount(amount, minorUnits, commaDecimal);
  const amountNumber =
    amountReading.kind === "decimal"
      ? amountReading.decimal
      : amountReading.kind === "ambiguous"
        ? amountPick
        : null;
  const amountOk = amountNumber !== null;
  const amountInvalid =
    amount.trim().length > 0 && amountReading.kind === "invalid";
  // The income sign comes from the ledger's options, which an update from a
  // card does not otherwise wait for: saved before they landed, an income
  // target went out positive and read as a spending cap (w21/303). A failed
  // read stops the wait; the amount then goes as typed.
  const metaSettled = ledgerMeta !== undefined || Boolean(metaError);
  // A budget dated after its account closed never applies (w21/877).
  const closedAt = closedBeforeDate(account, getFormatDate(date), closeDates);
  // And before the account exists: the card would judge months it had no
  // account for (w21/948). Only declared accounts have an open date, so a
  // parent rolled up from its children is never refused.
  const { openedAt } = datesOn(account.trim(), getFormatDate(date), closeDates);
  const opensLater =
    openedAt !== undefined && getFormatDate(date) < openedAt
      ? openedAt
      : undefined;
  const canSubmit =
    closedAt === undefined &&
    opensLater === undefined &&
    intervalChoice.sendable &&
    account.trim().length > 0 &&
    amountOk &&
    currency.trim().length > 0 &&
    metaSettled &&
    !loading &&
    !saved;

  const pickAccount = () => {
    pushAccountPicker(router, {
      type: "budget",
      current: account,
      // The accounts open on the budget's own date are listed (w21/877).
      entryDate: getFormatDate(date),
      onSelect: (selected) => {
        // The picker and its Open Account offer no other account, but a link to
        // either page resets it in place, as one that knows of no budget, and
        // it still hands its account here.
        if (!takesBudget(selected, roots)) {
          setSubmitError(t("budgetAccountsOnly"));
          return;
        }
        setAccount(selected);
        setSubmitError(null);
      },
    });
  };

  const handleSubmit = async () => {
    if (!canSubmit) {
      return;
    }
    setSubmitError(null);
    setAtDone({ existing });

    const result = await saveBudget({
      account,
      interval,
      number: amountNumber,
      currency,
      date,
      // Settings that failed to load leave the default root, not none: with
      // none an income target went in as a positive number and the card
      // switched to spending rules (w21/878).
      incomeRoot: ledgerMeta?.options.name_income ?? DEFAULT_INCOME_ROOT,
    });

    // A save was already running: this press did nothing (w21/193).
    if (!result) {
      return;
    }

    if (result.ok) {
      haptics.success();
      savedOutRef.current = true;
      setSaved(true);
      // Left during the save: leave the screen they are on alone (w21/194).
      if (!isHere()) {
        return;
      }
      if (router.canGoBack()) {
        router.back();
      } else {
        // A cold deep link leaves no back stack: land on the owning screen
        // instead of raising an unhandled GO_BACK (w1/032).
        router.replace("/(app)/budget");
      }
      return;
    }

    haptics.error();
    setAtDone(null);
    // A server older than fiscal budget writes refused the cadence before
    // running anything: from here the form offers only the calendar ones, and
    // the Interval row's explanation, not a failed save, says why.
    if (olderServerRefusedFiscal(interval, result.error)) {
      setFiscalRefused(true);
      return;
    }
    setSubmitError(result.message || t("budgetSaveFailed"));
    askAboutEarlierSave(
      result.error,
      [budgetRoute({ account, currency })],
      handleSubmit,
    );
  };

  const intervalItems = intervalChoice.options.map((value) => ({
    value: value as string,
    label: t(intervalLabelKey(value)),
  }));

  // The current value is always an option, so the wheel never falls back to
  // the first one and switches a non-operating currency silently (w21/121).
  const currencyItems = [
    ...budgetCurrencyOptions(
      currencies,
      currency,
      ledgerMeta?.currencies ?? [],
      typedCurrencies,
      accountAllows,
    ).map((value) => ({ value, label: value })),
    // A commodity the ledger has not posted yet is typed, not picked (w21/234).
    { value: OTHER_CURRENCY, label: t("openAccountOtherCurrency") },
  ];

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      <Stack.Screen
        options={{
          headerTitle: isUpdate ? t("budgetUpdate") : t("budgetAdd"),
          headerRight: () => (
            <Pressable
              testID="add-budget-submit"
              onPress={handleSubmit}
              disabled={!canSubmit}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSubmit, busy: loading }}
            >
              <Text
                key={fontScale}
                style={[
                  styles.doneButton,
                  !canSubmit && styles.doneButtonDisabled,
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={headerActionMaxFontSizeMultiplier}
              >
                {/* Says the write is on its way, as Open Account's "Opening…"
                    does: Back waits and the fields hold still meanwhile, so a
                    grey Done alone read as a frozen form (w23-routine/403). */}
                {loading ? t("saving") : t("done")}
              </Text>
            </Pressable>
          ),
        }}
      />

      <ScrollView
        {...fieldInView}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <FormLedgerName />
        <View style={styles.card}>
          <FormRow
            first
            label={t("date")}
            value={getFormatDate(date)}
            onPress={() => setDatePickerVisible(true)}
            locked={loading}
          />

          <FormRow
            label={t("account")}
            value={t("budgetAccountPlaceholder")}
            account={account}
            muted={!account}
            spokenValue={account || t("budgetAccountNotSelected")}
            onPress={isUpdate ? undefined : pickAccount}
            locked={loading}
          />

          <FormRow
            label={t("budgetInterval")}
            value={t(intervalLabelKey(interval))}
            onPress={() => setPicker("interval")}
            locked={loading}
          />

          <View style={[styles.row, styles.rowDivider]}>
            <Text key={`amount-${fontScale}`} style={styles.label}>
              {t("budgetAmount")}
            </Text>
            <TextInput
              testID="add-budget-amount-input"
              accessibilityLabel={t("budgetAmount")}
              editable={!loading}
              value={amount}
              onChangeText={(value) => {
                setAmount(value);
                setAmountPick(null);
                setSubmitError(null);
              }}
              style={styles.amountInput}
              placeholder={budgetAmountPlaceholder(
                isUpdate || existing !== undefined,
                params.currentAmount ?? existing?.amount,
                commaDecimal,
              )}
              placeholderTextColor={theme.controlPlaceholder}
              keyboardType={
                Platform.OS === "ios" ? "numbers-and-punctuation" : "numeric"
              }
              autoCorrect={false}
              returnKeyType="done"
              accessibilityHint={
                amountInvalid ? t("budgetAmountInvalid") : undefined
              }
            />
          </View>

          <FormRow
            label={t("currency")}
            value={currency}
            spokenValue={metaSettled || currency ? undefined : t("loading")}
            // Locked with the account: the currency is the other half of the
            // budget's identity, so changing it started a second budget and
            // left this one as it was (w21/121).
            onPress={isUpdate ? undefined : () => setPicker("currency")}
            locked={loading}
            pending={!metaSettled}
          />
        </View>

        {intervalChoice.notWritable ? (
          <InlineError
            style={styles.error}
            message={t("budgetIntervalNotWritable")}
          />
        ) : null}
        {amountInvalid ? (
          <InlineError
            style={styles.error}
            message={t("budgetAmountInvalid")}
          />
        ) : null}
        <AmountReadingNote
          style={styles.amountNote}
          typed={amount}
          readings={
            amountReading.kind === "ambiguous" && amountPick === null
              ? amountReading
              : undefined
          }
          recordedAs={recordedAmountNote(
            amount,
            amountNumber,
            minorUnits,
            commaDecimal,
          )}
          onChoose={setAmountPick}
          testID="add-budget-amount-note"
        />
        {currencyRefused ? (
          <InlineError
            testID="add-budget-currency-refused"
            style={styles.error}
            message={t("budgetCurrencyNotAllowed", {
              name: account.trim(),
              currencies: accountAllows.join(", "),
              currency,
            })}
          />
        ) : null}
        <Text key={`help-${fontScale}`} style={styles.help}>
          {t("budgetAccountHelp")}
        </Text>
        {existing ? (
          <Text key={`replaces-${fontScale}`} style={styles.help}>
            {t("budgetReplacesCurrent")}
          </Text>
        ) : null}
        {closedAt !== undefined && (
          <InlineError
            style={styles.error}
            message={t("accountPickerClosedOn", {
              name: account,
              date: formatLedgerDate(closedAt, locale),
            })}
          />
        )}
        {opensLater !== undefined && (
          <InlineError
            style={styles.error}
            message={t("accountPickerOpensOn", {
              name: account,
              date: formatLedgerDate(opensLater, locale),
            })}
          />
        )}
        {submitError && (
          <InlineError style={styles.error} message={submitError} />
        )}
      </ScrollView>

      <DatePickerModal
        isVisible={datePickerVisible}
        mode="date"
        date={date}
        minimumDate={minimumDate}
        onConfirm={(picked: Date) => {
          setDatePickerVisible(false);
          setDate(picked);
        }}
        onCancel={() => setDatePickerVisible(false)}
      />

      {/* One instance driven by `picker`, as in open-account-screen. Two
          instances sharing this state fight each other: the hidden one re-runs
          its hide animation on every render and resolves it into `onCancel`,
          which closes the picker the user just opened. */}
      <Picker
        visible={picker !== null}
        title={
          picker === "interval" ? t("budgetSelectInterval") : t("currency")
        }
        selectedValue={
          picker === "interval" ? intervalChoice.pickerValue : currency
        }
        items={picker === "interval" ? intervalItems : currencyItems}
        onSelect={(item) => {
          if (picker === "interval") {
            setInterval(item.value as WritableBudgetInterval);
          } else if (item.value === OTHER_CURRENCY) {
            setPicker(null);
            setOtherCurrencyVisible(true);
          } else {
            setPickedCurrency(item.value);
          }
          setSubmitError(null);
        }}
        onCancel={() => setPicker(null)}
        confirmButtonText={t("done")}
        cancelButtonText={t("cancel")}
      />
      <TextInputModal
        visible={otherCurrencyVisible}
        title={t("openAccountOtherCurrencyTitle")}
        message={t("openAccountOtherCurrencyMessage")}
        placeholder={EXAMPLE_CURRENCY}
        confirmButtonText={t("done")}
        cancelButtonText={t("cancel")}
        validateInput={(input) =>
          input.trim() === ""
            ? false
            : typedCurrencyCode(input) !== null ||
              t("openAccountCurrencyInvalid")
        }
        onConfirm={(input) => {
          const code = typedCurrencyCode(input);
          if (code === null) return;
          setTypedCurrencies((known) =>
            known.includes(code) ? known : [...known, code],
          );
          setPickedCurrency(code);
          setSubmitError(null);
          setOtherCurrencyVisible(false);
        }}
        onCancel={() => setOtherCurrencyVisible(false)}
      />
    </SafeAreaView>
  );
}

/** The income root a ledger has unless its settings say otherwise. */
const DEFAULT_INCOME_ROOT = "Income";

/** An account whose `open` names no currency, or that has none to read yet. */
const NO_CURRENCIES: readonly string[] = [];

export function AddBudgetScreen(): JSX.Element {
  return (
    <LedgerGuard>
      <AddBudgetScreenImpl />
    </LedgerGuard>
  );
}
