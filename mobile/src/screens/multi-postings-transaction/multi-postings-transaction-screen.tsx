import { CardLoadFailure } from "@/components/card-load-failure";
import { AccountText } from "@/components/account-text";
import { isolateAccountPath } from "@/common/bidi";
import { accountLine, type AccountLine } from "@/common/account-util";
import { formatLedgerDate } from "@/common/date-format";
import {
  currencyMinorUnits,
  ledgerPrimaryCurrency,
} from "@/common/currency-util";
import {
  LEADING_TEXT_ALIGN,
  isRtlLayout,
  trailingInputTextAlign,
} from "@/common/rtl";
import { routeText } from "@/common/route-text";
import { InlineError } from "@/components/inline-error";
import { memo, useEffect, useRef, useState } from "react";
import { useReactiveVar } from "@apollo/client";
import { ledgerVar } from "@/common/vars";
import { createSingleFlight, type SingleFlight } from "@/common/single-flight";
import { useAccountCloseDatesState } from "@/common/hooks/use-account-close-dates";
import { isOpenOn, isSeedableOn } from "@/common/account-close-dates";
import { isZeroDecimal } from "@/common/decimal-number";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { Stack, useIsFocused, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Swipeable } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";
import { DatePickerModal } from "@/components/date-picker-modal";
import {
  amountMaxFontSizeMultiplier,
  amountStyle,
  fontSizes,
  fontWeights,
  headerActionMaxFontSizeMultiplier,
  headerActionStyle,
  prefersStackedLayout,
  useTheme,
} from "@/common/theme";
import { iconActionSize } from "@/common/theme/spacing";
import { contentColumn } from "@/common/content-column";
import { AmountText } from "@/components/amount-text";
import { useThemeStyle, useToast } from "@/common/hooks";
import { useFocusedFieldInView } from "@/common/hooks/use-focused-field-in-view";
import { useTranslations } from "@/common/hooks/use-translations";
import { useUnsavedChangesGuard } from "@/common/hooks/use-unsaved-changes-guard";
import { getFormatDate, parseFormatDate } from "@/common/format-util";
import { cleanFreeText } from "@/common/clean-free-text";
import {
  prefilledCurrency,
  receiptDate,
} from "@/screens/receipt-capture-screen/receipt-utils";
import { ColorTheme } from "@/types/theme-props";
import { LedgerGuard, useLedgerGuard } from "@/components/ledger-guard";
import { FormLedgerName } from "@/components/form-ledger-name";
import { LoadingTile } from "@/components/loading-tile";
import { FadeInView } from "@/components/crossfade";
import { SelectedNarration, SelectedPayee } from "@/common/globalFnFactory";
import { pushAccountPicker } from "@/screens/account-picker-screen/push-account-picker";
import { useLedgerWrite } from "@/common/hooks/use-ledger-write";
import { useSession } from "@/common/hooks/use-session";
import { useLedgerMeta } from "@/common/hooks/use-ledger-meta";
import { useOperatingCurrency } from "@/common/hooks/use-operating-currency";
import { EarlierSaveError } from "@/common/entry-write";
import { useEarlierSave } from "@/common/hooks/use-earlier-save";
import { useAddEntriesToRemote } from "@/screens/multi-postings-transaction/hooks/use-add-entries-to-remote";
import { useOpeningAccounts } from "@/screens/multi-postings-transaction/hooks/use-opening-accounts";
import { ListItem } from "@/screens/multi-postings-transaction/list-item";
import {
  type Posting,
  addPosting,
  buildEntryInput,
  choosePostingReading,
  createInitialPostings,
  emptyRowStartsNegative,
  createRootForPosting,
  createPrefilledPostings,
  fillOpeningPostings,
  formatRemainderAmount,
  hasNonZeroAmount,
  hasUnparsedAmount,
  hasUnsettledAmount,
  lastPostingAutoToggle,
  makePosting,
  postingAmountAccessibility,
  postingDateProblems,
  recordedAmountNote,
  removePosting,
  remainder,
  shouldReseed,
  splitAmountSign,
  toggleLastPostingAuto,
  updatePostingAccount,
  updatePostingAmount,
  validatePostings,
  signedAmountInput,
  typedAmountInput,
} from "./postings-utils";
import { AmountReadingNote } from "./amount-reading-note";
import { writesDecimalComma } from "@/common/number-locale";
import { isTransactionDraftDirty, TransactionDraft } from "./draft-dirty";
import { inlineSaveError } from "./inline-save-error";
import { NO_PAYEE_HISTORY, seedPostingsFromPayee } from "./payee-seed";
import { useTwoPostingSuggestions } from "@/screens/add-transaction-screen/hooks/use-two-posting-suggestions";
import { useIsHere } from "@/common/hooks/use-is-here";
import { useRouteParams } from "@/common/hooks/use-route-params";

const AMOUNT_PLACEHOLDER = "0.00";
const SIGN_TOGGLE_SIZE = 28;
const POSTING_ROW_PADDING_V = 14;
/**
 * The "auto" tag is drawn 18 pt tall at the default text size: its 12 pt
 * label's line with 1 pt of padding and 1 pt of border above and below.
 */
const AUTO_TAG_HEIGHT = 18;
/**
 * A 44 pt target, inside the posting row's own 56 pt: with 8 pt of slop a tap
 * a little above or below the tag missed it (w23-routine/417). The sides keep
 * 8 pt, the gap to the amount field beside it.
 */
const AUTO_TAG_HIT_SLOP = {
  top: (iconActionSize - AUTO_TAG_HEIGHT) / 2,
  bottom: (iconActionSize - AUTO_TAG_HEIGHT) / 2,
  left: 8,
  right: 8,
};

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
    // Cards bring their own 12px bottom margin; match it at the top so the
    // header-to-card gap equals the card-to-card gap.
    scrollContent: {
      // Capped centered column on iPad; a no-op on phones (w21/1005).
      ...contentColumn,
      paddingTop: 12,
    },
    ledgerName: {
      marginHorizontal: 16,
      marginBottom: 12,
    },
    card: {
      marginHorizontal: 16,
      marginBottom: 12,
      borderWidth: 1,
      borderColor: theme.controlBorder,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: theme.white,
    },
    postingRow: {
      backgroundColor: theme.white,
      paddingVertical: POSTING_ROW_PADDING_V,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    // Accessibility text sizes: the account takes its own lines and the amount
    // controls sit under it at the trailing edge.
    postingRowStacked: {
      flexDirection: "column",
      alignItems: "stretch",
    },
    postingAmountWrapStacked: {
      alignSelf: "flex-end",
    },
    postingRowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black10,
    },
    // A row with a note under its amount hands it the bottom padding.
    postingRowNoted: {
      paddingBottom: 8,
    },
    postingNote: {
      backgroundColor: theme.white,
      paddingHorizontal: 16,
      paddingBottom: POSTING_ROW_PADDING_V,
    },
    // The amount's note follows with its own padding.
    postingNoteFollowed: {
      paddingBottom: 8,
    },
    postingDateNotice: {
      fontSize: fontSizes.sm,
      color: theme.error,
      lineHeight: 18,
      textAlign: LEADING_TEXT_ALIGN,
    },
    postingAccountWrap: {
      flex: 1,
    },
    postingAccount: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      color: theme.text01,
      textAlign: LEADING_TEXT_ALIGN,
    },
    // The input placeholder token, not the hairline one (1.34:1, w21/128).
    postingAccountPlaceholder: {
      color: theme.controlPlaceholder,
      fontWeight: fontWeights.regular,
    },
    postingAmountWrap: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    // Keep the sign button to the physical left of its digits (− 23.50) even in
    // RTL, while autoToggle stays outside in the mirrored row so the auto badge
    // remains on the trailing edge (w23-routine/282).
    postingSignedAmount: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      direction: "ltr",
      minHeight: SIGN_TOGGLE_SIZE,
    },
    signToggle: {
      width: SIGN_TOGGLE_SIZE,
      height: SIGN_TOGGLE_SIZE,
      borderRadius: SIGN_TOGGLE_SIZE / 2,
      alignItems: "center",
      justifyContent: "center",
    },
    signTogglePlaceholder: {
      width: SIGN_TOGGLE_SIZE,
      height: SIGN_TOGGLE_SIZE,
    },
    // No fixed lineHeight: with a scaled glyph inside the 28pt circle, a fixed
    // lineHeight pushes −/+ onto the bottom rim at AX2 (w23-routine/277).
    signToggleText: {
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      includeFontPadding: false,
    },
    // As tall as its row, with the text centred in it: hugging the text, it was
    // rounded to pixels on its own and put the digits a pixel lower at XXL.
    postingAmountField: {
      minWidth: 88,
      alignSelf: "stretch",
      justifyContent: "center",
    },
    postingAmountRoom: {
      opacity: 0,
    },
    postingAmountInputAuto: {
      position: "absolute",
      left: 0,
      right: 0,
    },
    // TextInput can't be an AmountText; compose the tokens directly.
    postingAmountInput: {
      ...amountStyle,
      fontSize: fontSizes.lg,
      fontWeight: fontWeights.medium,
      textAlign: trailingInputTextAlign(),
      padding: 0,
    },
    // The final row's automatic-balance switch is always mounted, so the two
    // states have to be told apart by more than colour: the enabled tag is
    // filled and weighted, the disabled one a plain outline.
    postingAutoTag: {
      fontSize: fontSizes.xs,
      // Secondary text: the hairline colour read 1.34:1 (w21/128).
      color: theme.black80,
      marginStart: 2,
      paddingHorizontal: 4,
      paddingVertical: 1,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: theme.controlBorder,
    },
    postingAutoTagActive: {
      color: theme.black,
      fontWeight: fontWeights.medium,
      backgroundColor: theme.controlSelected,
    },
    deleteAction: {
      backgroundColor: theme.error,
      justifyContent: "center",
      alignItems: "center",
      width: 72,
    },
    addPostingRow: {
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black10,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    addPostingText: {
      fontSize: fontSizes.lg,
      color: theme.primary,
      fontWeight: fontWeights.medium,
    },
    saveError: {
      fontSize: fontSizes.sm,
      color: theme.error,
      lineHeight: 18,
      marginHorizontal: 20,
      marginBottom: 12,
      textAlign: LEADING_TEXT_ALIGN,
    },
    balanceRow: {
      marginHorizontal: 20,
      marginBottom: 12,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    balanceLabel: {
      fontSize: fontSizes.sm,
      color: theme.black80,
    },
    currencyNote: {
      fontSize: fontSizes.sm,
      color: theme.black80,
      lineHeight: 18,
      marginHorizontal: 20,
      marginBottom: 12,
      textAlign: LEADING_TEXT_ALIGN,
    },
    balanceAmount: {
      fontSize: fontSizes.sm,
      fontWeight: fontWeights.medium,
    },
    skeletonPostingRow: {
      paddingVertical: POSTING_ROW_PADDING_V,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      // Real posting rows always contain the sign-toggle circle (or its
      // placeholder); match it so rows don't grow when data lands.
      minHeight: SIGN_TOGGLE_SIZE + 2 * POSTING_ROW_PADDING_V,
    },
    skeletonAccountTile: {
      height: 14,
      borderRadius: 7,
    },
    skeletonAmountTile: {
      height: 16,
      width: 72,
      borderRadius: 8,
    },
  });

const PostingRow = ({
  posting,
  index,
  isLast,
  canRemove,
  currency,
  minorUnits,
  commaDecimal,
  onPickAccount,
  onChangeAmount,
  onChooseReading,
  onToggleAuto,
  onRemove,
  locked,
  dateNotice,
}: {
  posting: Posting;
  index: number;
  isLast: boolean;
  canRemove: boolean;
  /** Spoken with the amount, which otherwise reads as a bare number. */
  currency: string;
  minorUnits: number;
  /** Whether the app language writes `1,25` (`writesDecimalComma`). */
  commaDecimal: boolean;
  onPickAccount: () => void;
  onChangeAmount: (input: string) => void;
  onChooseReading: (decimal: string) => void;
  onToggleAuto: () => void;
  onRemove: () => void;
  /** Held still while Done's write is on its way (w23-routine/402). */
  locked: boolean;
  /** Why the account takes no entry on the form's date (w23-routine/430). */
  dateNotice: AccountLine | null;
}) => {
  const theme = useTheme().colorTheme;
  const styles = useThemeStyle(getStyles);
  // At AX2 the account shared its row with the amount controls and read
  // "Asse…cking" / "Ex…ries" (w21/029).
  const { fontScale } = useWindowDimensions();
  const stacked = prefersStackedLayout(fontScale);
  const { t } = useTranslations();

  // The sign is read from the trimmed text, as the parser reads it: a pasted
  // " -12.50" was saved as negative but shown positive, and the toggle then
  // wrote a second minus (w21/232).
  const { negative: isNegative, absolute: absValue } = splitAmountSign(
    posting.amountInput,
  );
  const hasAmount = hasNonZeroAmount(posting);
  const unparsed = hasUnparsedAmount(posting);
  // German "1.250" asks which amount it is before anything is booked; a lone
  // group the language decided says what is booked (w23-routine/384).
  const recordedAs = recordedAmountNote(
    posting.amountInput,
    posting.amount,
    minorUnits,
    commaDecimal,
  );
  const amountNoted = Boolean(posting.readings) || recordedAs !== null;
  const amountColor = hasUnsettledAmount(posting)
    ? theme.error
    : !hasAmount
      ? theme.black60
      : isNegative
        ? theme.error
        : theme.success;
  const toggleBg = !hasAmount
    ? theme.black10
    : isNegative
      ? "rgba(229,73,55,0.12)"
      : "rgba(7,163,90,0.12)";

  const autoToggle = lastPostingAutoToggle({
    isLast,
    isAuto: posting.isAuto,
  });

  const amountA11y = postingAmountAccessibility({
    account: posting.account,
    amountInput: posting.amountInput,
    index,
    currency,
    t,
  });

  // The sign chosen while the field is empty: clearing a negative amount
  // stores nothing, and the next digits are negative again (w21/728).
  const emptyNegative = useRef(emptyRowStartsNegative(index));
  const shownNegative = absValue === "" ? emptyNegative.current : isNegative;

  const handleAbsValueChange = (input: string) => {
    if (input.trim() === "") emptyNegative.current = shownNegative;
    onChangeAmount(typedAmountInput(input, shownNegative));
  };

  const handleToggleSign = () => {
    if (absValue === "") emptyNegative.current = !shownNegative;
    onChangeAmount(signedAmountInput(absValue, !shownNegative));
  };

  const renderDeleteAction = () => (
    <TouchableOpacity
      style={styles.deleteAction}
      onPress={onRemove}
      accessibilityRole="button"
      accessibilityLabel={t("removePosting")}
    >
      <Ionicons name="trash-outline" size={20} color="white" />
    </TouchableOpacity>
  );

  return (
    <Swipeable
      renderRightActions={canRemove ? renderDeleteAction : undefined}
      overshootRight={false}
    >
      <View
        style={[
          styles.postingRow,
          stacked && styles.postingRowStacked,
          index > 0 && styles.postingRowDivider,
          (amountNoted || dateNotice) && styles.postingRowNoted,
        ]}
      >
        <TouchableOpacity
          // A new button when the row stacks or unstacks. Laid out in the
          // stacked column, it caches its height as its flex basis, and React
          // Native restyles it to `flex: 1` without clearing that cache. After
          // AX2 → large, a long account beside a wide amount kept a basis
          // wider than the room left, which pushed the amount right and cut
          // the "auto" switch at the card edge (w23-routine/421; 419, 420).
          // It holds only the account's label: the amount field beside it is
          // kept, with its text and focus.
          key={stacked ? "account-stacked" : "account-row"}
          style={stacked ? undefined : styles.postingAccountWrap}
          activeOpacity={0.6}
          onPress={onPickAccount}
          disabled={locked}
          accessibilityRole="button"
          accessibilityLabel={posting.account || t("postingAccount")}
          // The swipe-to-remove has no VoiceOver equivalent: a swipe moves
          // focus there. The row offers it as an action instead (w21/557).
          accessibilityActions={
            canRemove
              ? [{ name: "delete", label: t("removePosting") }]
              : undefined
          }
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "delete") onRemove();
          }}
        >
          {/* At every size the account wraps at its colons and, out of room on
              the last line, loses its head: the leaf is what tells two
              accounts apart. One middle-ellipsized line cut
              `Expenses:Food:Groceries` to "Expense...roceries" at the default
              size beside blank space, and two lines beside the last row's
              auto tag still cut `Expenses:Entertainment:Streaming` to
              "Expenses:" / "...nment:Streaming" (w23-routine/379). The
              placeholder keeps the same box. */}
          {posting.account ? (
            <AccountText
              // Remeasured on a live size change (mobile/AGENTS.md).
              key={`posting-account-${fontScale}`}
              style={styles.postingAccount}
              numberOfLines={3}
              ellipsizeMode="head"
              account={posting.account}
              format={isolateAccountPath}
            />
          ) : (
            <Text
              key={`posting-placeholder-${fontScale}`}
              style={[styles.postingAccount, styles.postingAccountPlaceholder]}
              numberOfLines={3}
              ellipsizeMode="head"
            >
              {t("postingAccount")}
            </Text>
          )}
        </TouchableOpacity>

        <View
          style={[
            styles.postingAmountWrap,
            stacked && styles.postingAmountWrapStacked,
          ]}
        >
          <View style={styles.postingSignedAmount}>
            {hasAmount ? (
              <TouchableOpacity
                style={[styles.signToggle, { backgroundColor: toggleBg }]}
                onPress={handleToggleSign}
                disabled={locked}
                hitSlop={8}
                accessibilityRole="button"
                // Which posting, and the sign it has now as a value: every toggle
                // sounded alike, and "Selected" was the only clue that the sign
                // was negative (w21/561).
                accessibilityLabel={
                  posting.account
                    ? t("postingSignToggle", { account: posting.account })
                    : t("toggleAmountSign")
                }
                accessibilityValue={{
                  text: isNegative ? t("signMinus") : t("signPlus"),
                }}
              >
                <Text
                  key={`sign-${fontScale}`}
                  // Matches the adjacent amount input so −/+ stays centered
                  // inside the 28pt circle at AX2 (w23-routine/277).
                  maxFontSizeMultiplier={amountMaxFontSizeMultiplier}
                  style={[styles.signToggleText, { color: amountColor }]}
                >
                  {isNegative ? "−" : "+"}
                </Text>
              </TouchableOpacity>
            ) : !isRtlLayout() ? (
              <View style={styles.signTogglePlaceholder} />
            ) : null}
            <View style={styles.postingAmountField}>
              {/* React Native sizes a field one change late when code sets its
                  text: the automatic 25000000 had room for 2500000 and lost its
                  last digit (w23-routine/587). The same text, unseen, makes the
                  room. A typed field sizes itself: it holds its new digit
                  before React does. */}
              {posting.isAuto ? (
                <AmountText
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  numberOfLines={1}
                  ellipsizeMode="clip"
                  style={[styles.postingAmountInput, styles.postingAmountRoom]}
                >
                  {absValue || AMOUNT_PLACEHOLDER}
                </AmountText>
              ) : null}
              <TextInput
                style={[
                  styles.postingAmountInput,
                  posting.isAuto && styles.postingAmountInputAuto,
                  { color: amountColor },
                ]}
                maxFontSizeMultiplier={amountMaxFontSizeMultiplier}
                value={absValue}
                onChangeText={handleAbsValueChange}
                editable={!locked}
                keyboardType="decimal-pad"
                autoCorrect={false}
                placeholder={AMOUNT_PLACEHOLDER}
                placeholderTextColor={theme.controlPlaceholder}
                selectTextOnFocus
                accessibilityLabel={amountA11y.label}
                accessibilityValue={{ text: amountA11y.value }}
                accessibilityHint={
                  unparsed
                    ? t("multiPostingsAmountFormat")
                    : posting.readings
                      ? t("amountAmbiguous", { text: absValue })
                      : t("postingAmountHint")
                }
              />
            </View>
          </View>
          {/* Mounted for the whole life of the final row, not only while it is
              automatic: gating the mount on `isAuto` made the switch vanish the
              moment it was turned off, so the reverse transition
              `toggleLastPostingAuto` implements was unreachable. */}
          {autoToggle.rendered ? (
            <TouchableOpacity
              onPress={onToggleAuto}
              disabled={locked}
              hitSlop={AUTO_TAG_HIT_SLOP}
              accessibilityRole="button"
              accessibilityLabel={t("autoLabel")}
              accessibilityState={{ selected: autoToggle.selected }}
            >
              <Text
                key={`auto-${fontScale}`}
                style={[
                  styles.postingAutoTag,
                  autoToggle.selected && styles.postingAutoTagActive,
                ]}
              >
                {t("autoLabel")}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
      {/* The account's, so above the amount's note. Add Budget's words for
          the same case (w21/877, w21/948). */}
      {dateNotice ? (
        <View
          style={[
            styles.postingNote,
            amountNoted && styles.postingNoteFollowed,
          ]}
        >
          <InlineError
            style={styles.postingDateNotice}
            message={dateNotice}
            testID={`new-transaction-account-date-${index}`}
          />
        </View>
      ) : null}
      <AmountReadingNote
        style={styles.postingNote}
        typed={absValue}
        readings={posting.readings}
        recordedAs={recordedAs}
        onChoose={onChooseReading}
        testID={`new-transaction-amount-note-${index}`}
      />
    </Swipeable>
  );
};

const MultiPostingsTransactionScreenComponent = () => {
  const theme = useTheme().colorTheme;
  const styles = useThemeStyle(getStyles);
  const { t, locale } = useTranslations();
  // A lone `1,250` or `1.250` is read by the app language (w23-routine/384).
  const commaDecimal = writesDecimalComma(locale);
  // Keys re-measure the Texts, the header's Done included, after a live
  // text-size change (w22/024).
  const { fontScale } = useWindowDimensions();
  const fieldInView = useFocusedFieldInView();
  const router = useRouter();
  const toast = useToast();
  const isHere = useIsHere();
  const ledgerId = useLedgerGuard();
  const confirmWrite = useLedgerWrite(ledgerId);
  const { userId } = useSession();
  const {
    data: ledgerMeta,
    assets,
    currencies: operating,
    loading: metaLoading,
    error: metaError,
    refetch: metaRefetch,
  } = useLedgerMeta(userId, ledgerId);
  // A failed first read leaves no accounts and a blind currency: not an empty
  // ledger to save into (w21/861).
  const metaFailed = Boolean(metaError) && ledgerMeta === undefined;
  const { mutate, startAnother } = useAddEntriesToRemote();
  const askAboutEarlierSave = useEarlierSave(startAnother);

  // Optional prefill, currently supplied by the receipt scanner after the LLM
  // reads a photo. Absent for a plain "new transaction".
  const {
    prefillDate,
    prefillPayee,
    prefillNarration,
    prefillSourceAccount,
    prefillTargetAccount,
    prefillAmount,
    prefillCurrency,
  } = useRouteParams<{
    prefillDate?: string;
    prefillPayee?: string;
    prefillNarration?: string;
    prefillSourceAccount?: string;
    prefillTargetAccount?: string;
    prefillAmount?: string;
    prefillCurrency?: string;
  }>();

  // Right after a save the accounts are still being read back, and until they
  // landed a euro ledger's remainder read "$0.00": the ledger's own read, which
  // a save keeps, says it meanwhile (w23-routine/532).
  const keptCurrency = useOperatingCurrency();
  const currencies = !ledgerMeta && keptCurrency ? [keptCurrency] : operating;
  // A ledger without an operating currency is in the currency it holds, not
  // in USD (w21/415, w21/520).
  const ledgerCurrency = ledgerPrimaryCurrency(
    currencies,
    ledgerMeta?.currencies ?? [],
  );
  // A scanned receipt is written in the currency printed on it: a ¥3,800
  // receipt opened a USD ledger's form as 3800 USD (w3-routine/697).
  const { currency, unread: receiptCurrencyUnread } = prefilledCurrency(
    { amount: prefillAmount, currency: prefillCurrency },
    ledgerCurrency,
  );
  // Amounts are written at the currency's own minor unit (w21/231).
  const minorUnits = currencyMinorUnits(currency);

  const [postings, setPostings] = useState<Posting[]>(() => [
    makePosting({ isAuto: false }),
    makePosting({ isAuto: true }),
  ]);
  const [seeded, setSeeded] = useState(false);
  // Params are available on first render, so seeding these through the state
  // initializers avoids a visible flash of the empty form. A date that is no
  // day opens on today, and unseen characters go, as the payee and narration
  // editors drop them.
  const [date, setDate] = useState(() => receiptDate(prefillDate));
  const [payee, setPayee] = useState(() => cleanFreeText(prefillPayee ?? ""));
  const [narration, setNarration] = useState(() =>
    cleanFreeText(prefillNarration ?? ""),
  );
  // How the form opened, for the discard guard. Seeding replaces the postings
  // once accounts load, so the snapshot's postings follow it (below).
  const [initialDraft, setInitialDraft] = useState<TransactionDraft>(() => ({
    date,
    payee,
    narration,
    postings,
  }));
  const savedOutRef = useRef(false);
  // A committed save disables Done: a cold-link form that fails to leave must
  // never invite a duplicate resubmit (w1/032).
  const [saved, setSaved] = useState(false);
  // Closed from the first Done until the write settles, so a second tap
  // during "Saving…" cannot post the entry again (w21/044).
  const [saving, setSaving] = useState(false);
  const saveFlightRef = useRef<SingleFlight | null>(null);
  saveFlightRef.current ??= createSingleFlight(setSaving);
  // Why the last save failed, until the draft changes (w21/001): the toast
  // alone was gone before a refusal could be read.
  const [saveError, setSaveError] = useState<string | null>(null);
  useEffect(() => {
    setSaveError(null);
  }, [date, payee, narration, postings]);
  const [isDatePickerVisible, setDatePickerVisible] = useState(false);

  // A picked payee brings its usual accounts while the postings are still as
  // the form opened (w21/023). A receipt's parsed accounts are kept.
  // Null once handled; "" is a cleared payee, which drops the last fill too
  // (w21/922).
  const [seedPayee, setSeedPayee] = useState<string | null>(null);
  const { closeDates, settled: closeDatesSettled } =
    useAccountCloseDatesState(ledgerId);
  const payeeHistory = useTwoPostingSuggestions({
    ledgerId: ledgerId ?? "",
    payee: seedPayee ?? "",
  });
  // The accounts the last payee fill produced: picking another payee replaces
  // them unless the user changed one (w21/411).
  const lastPayeeSeedRef = useRef<string[] | null>(null);
  useEffect(() => {
    if (seedPayee === null || (seedPayee && payeeHistory.loading)) return;
    const seededPostings = seedPostingsFromPayee(
      postings,
      initialDraft.postings,
      seedPayee ? payeeHistory : NO_PAYEE_HISTORY,
      (account) => isOpenOn(account, date, closeDates),
      lastPayeeSeedRef.current,
    );
    if (seededPostings) {
      const filled = seedPayee ? payeeHistory.from.autoFill : null;
      lastPayeeSeedRef.current = filled
        ? seededPostings.map((p) => p.account)
        : null;
      setPostings(seededPostings);
    }
    setSeedPayee(null);
  }, [
    seedPayee,
    payeeHistory,
    postings,
    initialDraft.postings,
    date,
    closeDates,
  ]);

  // Waits for the close dates too, so a cold start cannot seed a closed
  // account (w21/103).
  const openingAccounts = useOpeningAccounts({
    ledgerId,
    accounts: assets,
    loaded: !metaLoading && closeDatesSettled,
    closeDates,
    date,
    currency,
  });
  // Only while the form is the page shown: a pick or a new account on its way
  // back from the picker lands first, and the rows are filled around it. Filled
  // behind the picker, the other row could already hold the account being
  // picked (w23-routine/519).
  const isFocused = useIsFocused();
  const pickedRef = useRef(false);
  useEffect(() => {
    if (!isFocused || openingAccounts === null) return;
    // The parser may return no account at all, a closed one or one the
    // ledger never opened: that side then opens as a blank entry's would.
    const usable = (account?: string) =>
      account && isSeedableOn(account, date, closeDates) ? account : "";
    const receipt = {
      source: usable(prefillSourceAccount),
      target: usable(prefillTargetAccount),
    };
    const { source, target } = openingAccounts(receipt);
    const opened = prefillAmount
      ? createPrefilledPostings(
          source,
          target,
          prefillAmount,
          minorUnits,
          commaDecimal,
        )
      : createInitialPostings(source, target, minorUnits);
    if (!seeded) {
      setPostings((current) =>
        fillOpeningPostings(
          current,
          opened,
          openingAccounts({
            source: current[0]!.account || receipt.source,
            target: current[1]!.account || receipt.target,
          }),
          minorUnits,
          commaDecimal,
        ),
      );
    } else if (
      // Seeded once, then again only while untouched: the first seed can come
      // from last session's persisted ranking (w21/110).
      !pickedRef.current &&
      shouldReseed(postings, initialDraft.postings, opened)
    ) {
      setPostings(opened);
    } else {
      return;
    }
    setInitialDraft((draft) => ({ ...draft, postings: opened }));
    setSeeded(true);
    // `postings` and the seed are read only to compare; a reseed is driven by
    // the ledger's ranking, the close dates and the date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    seeded,
    isFocused,
    openingAccounts,
    closeDates,
    date,
    prefillAmount,
    prefillSourceAccount,
    prefillTargetAccount,
    minorUnits,
    commaDecimal,
  ]);

  const rem = remainder(postings);
  const isBalanced = isZeroDecimal(rem);
  const validationError = validatePostings(postings);
  // Any row's, not the first problem's: a row with no account before it hid
  // an unreadable amount behind a green "✓ $0.00" (w21/793).
  const amountUnreadable = postings.some(hasUnparsedAmount);
  // An amount waiting for its reading to be picked counts as nothing too.
  const amountUnsettled = postings.some(hasUnsettledAmount);
  // An account picked for one date stays when the date changes: one closed or
  // not yet open on the new date says so under its row, and Done sends
  // nothing the server must refuse (w23-routine/430).
  const dateNotices = postingDateProblems(postings, date, closeDates).map(
    (problem, i) =>
      problem
        ? accountLine(postings[i]!.account, (path) =>
            t(
              problem.kind === "closed"
                ? "accountPickerClosedOn"
                : "accountPickerOpensOn",
              {
                name: isolateAccountPath(path),
                date: formatLedgerDate(problem.on, locale),
              },
            ),
          )
        : null,
  );
  const dateNotice = dateNotices.find((notice) => notice !== null) ?? null;
  const canSave =
    validationError === null && dateNotice === null && !saved && !metaFailed;
  const hasUnsavedChanges = isTransactionDraftDirty(initialDraft, {
    date,
    payee,
    narration,
    postings,
  });

  // Back on a dirty draft asks first, like the file and transaction editors,
  // and waits while Done's write is on its way. A successful Done leaves the
  // screen itself and is not a discard. Every field takes no edits while the
  // write runs (`saving` below): the form closes when it lands, with the entry
  // it sent, so a change made meanwhile was dropped without a word
  // (w23-routine/402). A failed write frees them again.
  useUnsavedChangesGuard(hasUnsavedChanges, savedOutRef, saving);

  const handleSave = async () => {
    if (metaFailed) {
      toast.showToast({ message: t("ledgerLoadError"), type: "error" });
      return;
    }
    // The write already committed, or is running; stay silent instead of
    // toasting a validation message or writing a second time.
    const flight = saveFlightRef.current!;
    if (savedOutRef.current || flight.busy()) {
      return;
    }
    if (!canSave) {
      let msg = t("multiPostingsInvalidBalance");
      if (dateNotice) msg = dateNotice.spoken;
      else if (validationError === "missingAccount")
        msg = t("multiPostingsMissingAccount");
      else if (validationError === "zeroAmount")
        msg = t("multiPostingsZeroAmount");
      else if (validationError === "invalidAmount")
        msg = t("multiPostingsAmountFormat");
      else if (validationError === "ambiguousAmount") {
        const asked = postings.find((posting) => posting.readings);
        msg = t("amountAmbiguous", {
          text: splitAmountSign(asked?.amountInput ?? "").absolute,
        });
      }
      toast.showToast({ message: msg, type: "error" });
      AccessibilityInfo.announceForAccessibility(msg);
      return;
    }

    const entry = buildEntryInput(postings, {
      date,
      payee,
      narration,
      currency,
    });

    const outcome = await flight.run(() =>
      confirmWrite({
        perform: () =>
          mutate({ variables: { entriesInput: [entry], ledgerId } }),
        // The mutation reports rejection in its payload. The hook's `error` field
        // is a render behind at this point, so a server-rejected split used to
        // toast success — branch on what the server actually returned.
        didSucceed: (result) => Boolean(result.data?.addEntries?.success),
        loadingMessage: t("saving"),
        successMessage: t("saveSuccess"),
        failureMessage: t("saveFailed"),
        // Asked about below instead.
        quietFailure: (error) => error instanceof EarlierSaveError,
        // No `afterSuccess`: `mutate` already re-reads the ledger, the screen
        // that opened this one included (w23-routine/400).
        goBackOnSuccess: false,
      }),
    );
    // Another press already owns the write.
    if (outcome === undefined) return;
    setSaveError(inlineSaveError(outcome));
    if (!outcome.ok) {
      askAboutEarlierSave(
        outcome.error,
        entry.postings.map(({ account }) => ({
          pathname: "/account-detail",
          params: { account, ledger: ledgerId },
        })),
        handleSave,
      );
    }
    if (outcome.ok) {
      // Mark the draft saved before leaving, so the discard guard stays quiet.
      savedOutRef.current = true;
      setSaved(true);
      // The user left during "Saving…": the toast says it saved, and the
      // screen they are on now stays put (w21/194).
      if (!isHere()) return;
      if (router.canGoBack()) {
        router.back();
      } else {
        // A cold deep link leaves no back stack: land on the owning tab
        // instead of raising an unhandled GO_BACK (w1/032).
        router.replace("/(app)/(tabs)/transactions");
      }
    }
  };

  const pickAccountForPosting = (index: number) => {
    pushAccountPicker(router, {
      type: "posting",
      current: postings[index]?.account,
      // A new account opens by this entry's date, not today (w21/008).
      entryDate: date,
      // A new account starts under the root this row calls for (w21/259).
      createRoot: createRootForPosting(postings, index),
      onSelect: (account) => {
        pickedRef.current = true;
        setPostings((prev) => updatePostingAccount(prev, index, account));
      },
    });
  };

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      <Stack.Screen
        options={{
          headerTitle: t("multiPostingsTitle"),
          headerRight: () => (
            <Pressable
              onPress={handleSave}
              // Still pressable on an invalid draft, which is how the form
              // says what is wrong; never while a save runs or after it.
              // `undefined`, not false: Pressable lets a `disabled` prop of any
              // value overwrite `accessibilityState.disabled`, so false made
              // VoiceOver never say "dimmed" over the grey Done (w21/849).
              disabled={saving || saved ? true : undefined}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t("done")}
              accessibilityState={{
                disabled: !canSave || saving,
                busy: saving,
              }}
            >
              <Text
                key={fontScale}
                style={[
                  styles.doneButton,
                  (!canSave || saving || metaFailed) &&
                    styles.doneButtonDisabled,
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={headerActionMaxFontSizeMultiplier}
              >
                {t("done")}
              </Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView
        {...fieldInView}
        keyboardShouldPersistTaps="handled"
        // With four or more postings the number pad covered Add posting, the
        // Remainder line and the save errors, and the form was too short to
        // scroll (w21/146). The inset makes it scroll; a downward drag puts
        // the pad, which has no return key, away.
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        keyboardDismissMode="interactive"
        contentContainerStyle={styles.scrollContent}
      >
        <FormLedgerName style={styles.ledgerName} />
        <View style={styles.card}>
          <ListItem
            title={t("date").toUpperCase()}
            content={date}
            onPress={() => setDatePickerVisible(true)}
            disabled={saving}
          />
          <ListItem
            title={t("payee").toUpperCase()}
            content={payee}
            showDivider
            disabled={saving}
            onPress={() => {
              SelectedPayee.setFn((v: string) => {
                setPayee(v);
                if (!prefillSourceAccount && !prefillTargetAccount) {
                  setSeedPayee(v);
                }
              });
              router.navigate({
                pathname: "/(app)/payee-input",
                params: { payee: routeText(payee) },
              });
            }}
          />
          <ListItem
            title={t("narration").toUpperCase()}
            content={narration}
            showDivider
            disabled={saving}
            onPress={() => {
              SelectedNarration.setFn((v: string) => setNarration(v));
              router.navigate({
                pathname: "/(app)/narration-input",
                params: { narration: routeText(narration) },
              });
            }}
          />
        </View>

        <View style={styles.card}>
          {metaFailed ? (
            <CardLoadFailure
              onRetry={() => void metaRefetch().catch(() => undefined)}
            />
          ) : (metaLoading || !closeDatesSettled) && !seeded ? (
            <>
              {[160, 120].map((w, i) => (
                <View
                  key={i}
                  style={[
                    styles.skeletonPostingRow,
                    i > 0 && styles.postingRowDivider,
                  ]}
                >
                  <LoadingTile style={styles.skeletonAccountTile} width={w} />
                  <LoadingTile style={styles.skeletonAmountTile} />
                  <View style={{ width: 30 }} />
                </View>
              ))}
            </>
          ) : (
            <FadeInView>
              {postings.map((posting, i) => (
                <PostingRow
                  key={posting.id}
                  posting={posting}
                  index={i}
                  isLast={i === postings.length - 1}
                  canRemove={postings.length > 2 && !saving}
                  locked={saving}
                  dateNotice={dateNotices[i] ?? null}
                  currency={currency}
                  minorUnits={minorUnits}
                  commaDecimal={commaDecimal}
                  onPickAccount={() => pickAccountForPosting(i)}
                  onChangeAmount={(input) =>
                    setPostings((prev) =>
                      updatePostingAmount(
                        prev,
                        i,
                        input,
                        minorUnits,
                        commaDecimal,
                      ),
                    )
                  }
                  onChooseReading={(decimal) =>
                    setPostings((prev) =>
                      choosePostingReading(
                        prev,
                        i,
                        decimal,
                        minorUnits,
                        commaDecimal,
                      ),
                    )
                  }
                  onToggleAuto={() =>
                    setPostings((prev) =>
                      toggleLastPostingAuto(prev, minorUnits, commaDecimal),
                    )
                  }
                  onRemove={() =>
                    setPostings((prev) =>
                      removePosting(prev, i, minorUnits, commaDecimal),
                    )
                  }
                />
              ))}
            </FadeInView>
          )}
          <TouchableOpacity
            style={styles.addPostingRow}
            activeOpacity={0.6}
            onPress={() =>
              setPostings((prev) => addPosting(prev, minorUnits, commaDecimal))
            }
            disabled={saving}
            accessibilityRole="button"
            accessibilityLabel={t("addPosting")}
          >
            <Ionicons
              name="add-circle-outline"
              size={18}
              color={theme.primary}
            />
            <Text
              key={`add-posting-${fontScale}`}
              style={styles.addPostingText}
            >
              {t("addPosting")}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.balanceRow}>
          <Text key={`remainder-${fontScale}`} style={styles.balanceLabel}>
            {t("remainderLabel")}
          </Text>
          {/* An unparsed or unpicked amount counts as nothing, so the sum is
              not a verdict: neutral, never a green check (w21/031). */}
          <AmountText
            style={[
              styles.balanceAmount,
              {
                color: amountUnsettled
                  ? theme.black60
                  : isBalanced
                    ? theme.success
                    : theme.error,
              },
            ]}
          >
            {amountUnsettled
              ? "—"
              : isBalanced
                ? `✓  ${formatRemainderAmount("0", currency, ledgerCurrency)}`
                : formatRemainderAmount(rem, currency, ledgerCurrency)}
          </AmountText>
        </View>
        {receiptCurrencyUnread ? (
          <Text
            key={`receipt-currency-${fontScale}`}
            style={styles.currencyNote}
            testID="new-transaction-receipt-currency"
          >
            {t("receiptCurrencyFromLedger", { currency })}
          </Text>
        ) : null}
        {amountUnreadable ? (
          <InlineError
            style={styles.saveError}
            testID="new-transaction-amount-format"
            message={t("multiPostingsAmountFormat")}
          />
        ) : null}
        {saveError ? (
          <InlineError
            style={styles.saveError}
            testID="new-transaction-save-error"
            message={saveError}
          />
        ) : null}
      </ScrollView>

      <DatePickerModal
        isVisible={isDatePickerVisible}
        mode="date"
        date={parseFormatDate(date)}
        onConfirm={(d) => {
          setDate(getFormatDate(d));
          setDatePickerVisible(false);
        }}
        onCancel={() => setDatePickerVisible(false)}
      />
    </SafeAreaView>
  );
};

export const MultiPostingsTransactionScreen = memo(function () {
  // Starts over on another ledger, as `OpenAccountScreen` does.
  const ledgerId = useReactiveVar(ledgerVar);
  return (
    <LedgerGuard>
      <MultiPostingsTransactionScreenComponent key={ledgerId} />
    </LedgerGuard>
  );
});

MultiPostingsTransactionScreen.displayName = "MultiPostingsTransactionScreen";
