import { routeText } from "@/common/route-text";
import { useGuest } from "@/common/guest/guest-context";
import { useLedgerAccess } from "@/common/hooks/use-ledger-access";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useRouter } from "expo-router";
import { CardLoadFailure } from "@/components/card-load-failure";
import { useApolloClient, useReactiveVar } from "@apollo/client";
import { Ionicons } from "@expo/vector-icons";
import { ColorTheme } from "@/types/theme-props";
import {
  fonts,
  fontSizes,
  fontWeights,
  gutter,
  space,
  useTheme,
  withAlpha,
} from "@/common/theme";
import { iconActionSize } from "@/common/theme/spacing";
import { contentColumn } from "@/common/content-column";
import { AmountText } from "@/components/amount-text";
import { AccountTypeIcon } from "@/components/account-type-icon";
import { entryRowTitle } from "@/screens/transactions-screen/entry-row/entry-row-secondary";
import { LoadingTile } from "@/components/loading-tile";
import { HeaderTapArea } from "@/components/header-tap-area";
import { MenuButton, type MenuButtonItem } from "@/components/menu-button";
import { useThemeStyle, useToast } from "@/common/hooks";
import { useEntrySourceWrite } from "@/common/entry-source-write";
import { useLedgerWrite } from "@/common/hooks/use-ledger-write";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  LedgerGuard,
  LedgerOpening,
  useLedgerGuard,
} from "@/components/ledger-guard";
import { waitForReadBack } from "@/common/settle-within";
import { useDeleteLedgerEntrySourceSliceMutation } from "@/generated-graphql/graphql";
import {
  invalidateLedgerData,
  ledgerRevisionVar,
} from "@/common/apollo/invalidate-ledger";
import { EntryContext } from "@/screens/transactions-screen/entry-context";
import { entrySourceText } from "@/screens/transactions-screen/entry-context/source-text";
import { openEditTransaction } from "@/screens/edit-transaction-screen";
import {
  JournalDirectiveType,
  JournalTransaction,
  isJournalTransaction,
} from "@/screens/transactions-screen/types";
import { formatLedgerDate } from "@/common/date-format";
import {
  selectStashedTransaction,
  selectedTransactionVar,
} from "./open-transaction-detail";
import { bindRouteLedger } from "@/common/route-ledger";
import { RouteLedgerUnavailable } from "@/components/route-ledger-unavailable";
import {
  selectEntrySource,
  selectHeroAmount,
  selectPostingRows,
  selectTransactionMenuActions,
  selectTransactionSubtitle,
  selectTransactionTitle,
  type TransactionMenuAction,
  userMetadataLines,
} from "./selectors/select-transaction-detail";
import {
  holdGeneratedEntry,
  selectOwnEntry,
} from "./selectors/select-own-entry";
import { selectSourceSlice, sourceKind } from "./selectors/select-source-slice";
import {
  forgetSavedChecksum,
  isSavedChecksum,
  isShownEntryReplaced,
  nextShownChecksum,
} from "./selectors/select-shown-checksum";
import { isPluginCopy } from "./selectors/select-plugin-copy";
import { selectHeroBadges } from "./selectors/select-hero-badges";
import { useTransactionContext } from "./use-transaction-context";
import { shouldShowTransactionWriteActions } from "./selectors/select-transaction-write-actions";
import {
  createRevisionCheck,
  isEntryGone,
} from "./selectors/select-entry-gone";
import { useRemovedState } from "./use-removed-state";
import { selectEntryErrors } from "./selectors/select-entry-errors";
import { useLedgerErrors } from "@/common/hooks/use-ledger-errors";
import type { LedgerError } from "@/common/new-ledger-error";
import { useLedgerRootNames } from "@/common/hooks/use-ledger-root-names";
import { useOperatingCurrency } from "@/common/hooks/use-operating-currency";
import { useToday } from "@/common/hooks/use-today";
import { deleteTransaction } from "./delete-transaction";
import { ledgerWriteFailureMessage } from "@/common/ledger-refusal";
import { i18n } from "@/translations";
import { PostingRow } from "./components/posting-row";
import { buildLedgerUrl } from "@/common/app-links/build-ledger-url";
import {
  copyLedgerUrl,
  shareLedgerUrl,
} from "@/common/app-links/ledger-url-actions";
import { getServerUrl } from "@/common/vars/server-url";
import { HERO_AMOUNT_FIT } from "@/components/amount-text/hero-amount-fit";
import { LEADING_TEXT_ALIGN, letterSpacing, LTR_SOURCE } from "@/common/rtl";
import { createSingleFlight } from "@/common/single-flight";
import { useRouteParams } from "@/common/hooks/use-route-params";
import { setTransactionSearchForLedger } from "@/screens/transactions-screen/filters/var";
import { exampleRoutes } from "@/screens/examples/example-routes";

/** A notice's link is drawn 16 pt tall at the default text size: its 13 pt label. */
const NOTICE_LINK_HEIGHT = 16;
/**
 * A 44 pt target without moving the notice: a tap a little above or below the
 * link missed it (w23-routine/472). Above, the slop stops at the gap to the
 * message, whose text can be selected; the rest goes below, over the notice's
 * padding, and ends inside its bottom margin.
 */
const NOTICE_LINK_HIT_SLOP = {
  top: space.sm,
  bottom: iconActionSize - NOTICE_LINK_HEIGHT - space.sm,
};

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.white,
    },
    scrollContent: {
      // Capped centered column on iPad; a no-op on phones (w21/m2).
      ...contentColumn,
      paddingHorizontal: gutter,
      paddingBottom: 40,
    },
    stateContainer: {
      flex: 1,
      backgroundColor: theme.white,
      paddingHorizontal: gutter,
      paddingTop: 32,
    },
    stateText: {
      fontSize: fontSizes.md,
      color: theme.black80,
      textAlign: "center",
    },
    // Starts where a state does and ends clear of the bottom like a transaction.
    sourceContent: {
      paddingHorizontal: gutter,
      paddingTop: 32,
      paddingBottom: 40,
    },
    // As far above the source as Edit entry is below it.
    sourceErrors: {
      marginBottom: space.lg,
    },
    // The page's own action, so it reads as one (Back on a missing entry's page
    // is drawn the same). The padding keeps it clear of the source at every text
    // size and makes one line of label a tap box over 44 pt (w23-routine/467).
    sourceEdit: {
      paddingVertical: space.lg,
    },
    sourceEditText: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.primary,
      textAlign: "center",
    },
    sourceSlice: {
      fontSize: fontSizes.sm,
      fontFamily: fonts.mono,
      color: theme.text01,
      writingDirection: "ltr",
    },
    hero: {
      alignItems: "center",
      paddingTop: 24,
      paddingBottom: 20,
    },
    heroIcon: {
      marginBottom: 12,
    },
    heroTitle: {
      maxWidth: "92%",
      fontSize: fontSizes.xxl,
      fontWeight: fontWeights.medium,
      color: theme.black90,
      textAlign: "center",
    },
    heroAmount: {
      marginTop: 10,
      fontSize: fontSizes.heroSm,
      fontWeight: fontWeights.medium,
      // AmountText aligns to the leading edge; the hero is centred, and a
      // shrunk amount would otherwise sit against one side.
      textAlign: "center",
    },
    heroSubtitle: {
      marginTop: 6,
      fontSize: fontSizes.lg,
      color: theme.black80,
      textAlign: "center",
      maxWidth: "92%",
    },
    // The date and its badges wrap at large text sizes; a wrapped row spans
    // the hero, so its lines are centred like the rest of the hero.
    heroMeta: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "center",
      alignItems: "center",
      gap: space.sm,
      marginTop: 12,
    },
    // The calendar icon and the date wrap as one item, so the icon never ends
    // a line on its own.
    heroDateGroup: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      flexShrink: 1,
    },
    heroDate: {
      flexShrink: 1,
      fontSize: fontSizes.sm,
      color: theme.black80,
    },
    statusBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: withAlpha(theme.warning, 0.14),
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: withAlpha(theme.warning, 0.5),
    },
    statusDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.warning,
    },
    statusText: {
      fontSize: fontSizes.xs,
      fontWeight: fontWeights.medium,
      color: theme.warningText,
    },
    // A forecast, a pad or a future date: noted, not a warning.
    noteBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: theme.black10,
    },
    noteText: {
      fontSize: fontSizes.xs,
      fontWeight: fontWeights.medium,
      color: theme.black80,
    },
    sectionTitle: {
      fontSize: fontSizes.md,
      fontWeight: fontWeights.medium,
      color: theme.black80,
      marginTop: 8,
      marginBottom: 8,
      textAlign: LEADING_TEXT_ALIGN,
    },
    errorBanner: {
      borderWidth: 1,
      borderColor: theme.error,
      borderRadius: 12,
      padding: 12,
      gap: 8,
      marginBottom: 8,
    },
    errorRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    errorText: {
      flex: 1,
      fontSize: fontSizes.sm,
      lineHeight: 20,
      color: theme.error,
      textAlign: LEADING_TEXT_ALIGN,
    },
    errorAction: {
      fontSize: fontSizes.sm,
      fontWeight: fontWeights.medium,
      color: theme.primary,
      textAlign: LEADING_TEXT_ALIGN,
    },
    copyNotice: {
      borderWidth: 1,
      borderColor: theme.controlBorder,
      borderRadius: 12,
      padding: 12,
      gap: 8,
      marginBottom: 8,
    },
    copyNoticeText: {
      fontSize: fontSizes.sm,
      lineHeight: 20,
      color: theme.text01,
      textAlign: LEADING_TEXT_ALIGN,
    },
    card: {
      borderWidth: 1,
      borderColor: theme.controlBorder,
      borderRadius: 12,
      overflow: "hidden",
      backgroundColor: theme.white,
    },
    flowCard: {
      backgroundColor: theme.controlFill,
    },
    metadataRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 12,
    },
    metadataRowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.black10,
    },
    metadataIcon: {
      width: 20,
      marginTop: 1,
    },
    metadataBody: {
      flex: 1,
      minWidth: 0,
    },
    metadataLine: {
      fontSize: fontSizes.sm,
      fontFamily: fonts.mono,
      color: theme.text01,
      textAlign: LEADING_TEXT_ALIGN,
    },
    metadataLabel: {
      fontSize: fontSizes.xs,
      fontWeight: fontWeights.medium,
      color: theme.black80,
      marginBottom: 5,
      textTransform: "uppercase",
      letterSpacing: letterSpacing(0.4),
      textAlign: LEADING_TEXT_ALIGN,
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
    },
    chip: {
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: theme.controlFill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.controlBorder,
    },
    chipPressed: {
      opacity: 0.7,
    },
    chipText: {
      fontSize: fontSizes.sm,
      color: theme.primary,
    },
    detailSkeleton: {
      alignItems: "center",
      paddingTop: 24,
    },
    skeletonIcon: {
      width: 48,
      height: 48,
      borderRadius: 14,
    },
    skeletonTitle: {
      width: 150,
      height: 22,
      marginTop: 12,
    },
    skeletonAmount: {
      width: 118,
      height: 38,
      marginTop: 14,
    },
    skeletonMeta: {
      width: 170,
      height: 14,
      marginTop: 12,
    },
    skeletonSection: {
      alignSelf: "stretch",
      height: 120,
      marginTop: 32,
      borderRadius: 12,
    },
    headerActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingEnd: 4,
    },
    headerIconButton: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
    },
  });

const DetailSkeleton = (): JSX.Element => {
  const styles = useThemeStyle(getStyles);
  return (
    <View style={styles.detailSkeleton}>
      <LoadingTile style={styles.skeletonIcon} />
      <LoadingTile style={styles.skeletonTitle} />
      <LoadingTile style={styles.skeletonAmount} />
      <LoadingTile style={styles.skeletonMeta} />
      <LoadingTile style={styles.skeletonSection} />
    </View>
  );
};

/**
 * A `#tag` or `^link`, drawn in the accent colour of the screen's controls,
 * and one of them: it lists the entries that carry it (w23-routine/347).
 */
const MarkChip = ({
  mark,
  onPress,
}: {
  mark: string;
  onPress: (mark: string) => void;
}) => {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  return (
    <Pressable
      style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}
      onPress={() => onPress(mark)}
      accessibilityRole="button"
      accessibilityLabel={t("showMarkedTransactions", { mark })}
    >
      <Text key={`mark-${fontScale}`} style={styles.chipText}>
        {mark}
      </Text>
    </Pressable>
  );
};

/**
 * What the ledger reports wrong inside this entry's own lines, and the way to
 * the line in the file editor (w21/030). Nothing for a sound entry.
 */
const EntryErrorsBanner = ({
  errors,
  onOpen,
  style,
}: {
  errors: readonly LedgerError[];
  onOpen: (error: LedgerError) => void;
  style?: ViewStyle;
}) => {
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  const { t } = useTranslations();
  const { fontScale } = useWindowDimensions();
  if (errors.length === 0) return null;
  return (
    <View style={[styles.errorBanner, style]} testID="transaction-errors">
      {errors.map((error, index) => (
        <View key={`${error.lineno}-${index}`} style={styles.errorRow}>
          <Ionicons
            name="warning-outline"
            accessibilityElementsHidden
            importantForAccessibility="no"
            size={16}
            color={theme.error}
          />
          <Text key={`error-${fontScale}`} style={styles.errorText} selectable>
            {error.message}
          </Text>
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        onPress={() => onOpen(errors[0]!)}
        hitSlop={NOTICE_LINK_HIT_SLOP}
      >
        <Text key={`error-action-${fontScale}`} style={styles.errorAction}>
          {t("transactionErrorOpenFile")}
        </Text>
      </Pressable>
    </View>
  );
};

const TransactionDetailImpl = ({
  entryHash,
  originAccount,
}: {
  entryHash: string;
  originAccount?: string;
}): JSX.Element => {
  const ledgerId = useLedgerGuard();
  const operatingCurrency = useOperatingCurrency();
  const roots = useLedgerRootNames();
  const { canWrite } = useLedgerAccess();
  const router = useRouter();
  const guest = useGuest();
  const { t, locale } = useTranslations();
  const today = useToday();
  const toast = useToast();
  const styles = useThemeStyle(getStyles);
  const theme = useTheme().colorTheme;
  // Keys re-measure the Texts after a live text-size change (w22/022).
  const { fontScale } = useWindowDimensions();

  const confirmWrite = useLedgerWrite();
  const stashed = useReactiveVar(
    guest?.selectedTransaction ?? selectedTransactionVar,
  );
  const client = useApolloClient();
  const stashedEntry = selectStashedTransaction(stashed, {
    entryHash,
    ledgerId,
  });
  // A generated entry stays known after another transaction is stashed over
  // it (w21/444).
  const [heldGenerated, setHeldGenerated] = useState<JournalTransaction | null>(
    null,
  );
  const nextHeld = holdGeneratedEntry(heldGenerated, stashedEntry);
  if (nextHeld !== heldGenerated) setHeldGenerated(nextHeld);

  // Also serves as the fallback entry source when the stash is cold (deep
  // link or remount) — the context payload carries the full entry JSON.
  const {
    data,
    loading,
    error,
    refetch: refetchContext,
    generatedFrom,
  } = useTransactionContext({ entryHash, ledgerId }, !entryHash);
  // Read for a possibly generated entry too: only the read tells one written
  // with flag R from one a plugin made (w21/745).
  const [sourced, setSourced] = useState(false);
  if (!sourced && data?.getLedgerEntryContext) setSourced(true);
  const ownEntry = selectOwnEntry(stashedEntry, nextHeld, entryHash, sourced);
  // A write made from a screen above this one (a delete, an edit, an editor
  // fix) leaves this entry's context cached as it was. Recheck only when the
  // ledger was written meanwhile; a NOT_FOUND then shows the gone state below
  // (w21/094).
  const ledgerChangedSinceCheck = useMemo(
    () => createRevisionCheck(() => ledgerRevisionVar()),
    [],
  );
  // Following the revision, focused or not. The revision moves only once a
  // write's invalidation has settled, which can be after Back has landed here
  // (w21/527). And a screen still covered settles its removed state before Back
  // reveals it: rechecked on focus instead, it swapped its header actions out
  // during the pop, which closed the app (w23-routine/340).
  const ledgerRevision = useReactiveVar(ledgerRevisionVar);
  // The checksum of the slice first shown, which every write carries: a twin
  // entry's ID can come to answer with the other twin's slice (w21/672).
  const readSha = data?.getLedgerEntryContext?.sha256sum;
  const [pinnedSha, setPinnedSha] = useState<string | undefined>();
  // An Edit's own save legitimately changes the slice: a read that is the
  // slice that save returned is adopted. Anything else is not, so an Edit that
  // was cancelled leaves the guard on (w21/692).
  // Worked out while rendering, not after it: an effect adopting the saved
  // checksum ran after the frame that already compared the old one, painting
  // "changed or removed" for a frame and refetching the ledger a second time
  // (w21/906). The effect only stores it.
  const shownSha = nextShownChecksum(pinnedSha, readSha, {
    loading,
    adoptNext: isSavedChecksum(readSha),
  });
  useEffect(() => {
    if (shownSha !== pinnedSha) {
      if (isSavedChecksum(readSha)) forgetSavedChecksum();
      setPinnedSha(shownSha);
    }
  }, [shownSha, pinnedSha, readSha]);
  const entryReplaced = isShownEntryReplaced(shownSha, readSha, loading);
  useEffect(() => {
    if (!entryHash) return;
    if (ledgerChangedSinceCheck()) {
      void refetchContext().catch(() => undefined);
    }
    // `ledgerRevision` only re-runs this; the check reads the var itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryHash, ledgerChangedSinceCheck, refetchContext, ledgerRevision]);
  // Try again on a failed context read. Only this read carries the checksum,
  // so its success is what brings Edit and Delete back (w23-routine/355). The
  // promise keeps the tile busy until the read settles.
  const retryContext = useCallback(
    () => refetchContext().catch(() => undefined),
    [refetchContext],
  );

  const [deleteMutation] = useDeleteLedgerEntrySourceSliceMutation();
  const writeSource = useEntrySourceWrite();
  // One delete at a time: with no feedback a user repeated ⋯ → Delete, and
  // the second got "not found" after the first had succeeded (w21/197).
  const [deleting, setDeleting] = useState(false);
  const deleteFlight = useRef(createSingleFlight(setDeleting)).current;

  // None while the first read is on its way, so Edit and Delete wait for it: a
  // cached copy's checksum can belong to other text than the row's copy on
  // screen (w23-routine/494).
  const sha256sum = shownSha;

  // `kind` is a source's (a pad's), which the editor is titled after.
  const handleEdit = useCallback(
    (kind?: string) => {
      if (!canWrite || !sha256sum) return;
      openEditTransaction(router, {
        entryHash,
        ledgerId,
        originAccount,
        sha256sum,
        kind,
      });
    },
    [canWrite, sha256sum, entryHash, ledgerId, originAccount, router],
  );

  const handleDelete = useCallback(() => {
    if (!canWrite || !sha256sum || deleteFlight.busy()) return;
    const remove = () =>
      void deleteFlight.run(() =>
        deleteTransaction({
          confirmWrite,
          perform: () =>
            writeSource(
              { input: { entryHash, sha256sum }, ledgerId },
              (variables) => deleteMutation({ variables }),
            ),
          // The server's reason is more useful than "delete failed".
          describeFailure: (e) =>
            ledgerWriteFailureMessage(e, i18n, { anyway: "delete" }, "delete"),
          showRefusal: (title, message) => Alert.alert(title, message),
          askAnyway: (title, message) =>
            Alert.alert(title, `${message}\n\n${t("deleteAnywayHint")}`, [
              { text: t("cancel"), style: "cancel" },
              {
                text: t("deleteAnyway"),
                style: "destructive",
                onPress: () => {
                  writeSource.allowRefused();
                  remove();
                },
              },
            ]),
          messages: {
            loading: t("deleting"),
            success: t("deleteSuccess"),
            failure: t("deleteFailed"),
            changed: t("deleteTransactionChanged"),
          },
          afterSuccess: () => invalidateLedgerData(client, "entries"),
          // The entry moved on elsewhere: reload it, so a removed one
          // shows its state and a changed one deletes on the fresh copy
          // instead of failing the same way again (w21/250).
          onStale: async () => {
            void invalidateLedgerData(client, "entries");
            await waitForReadBack(refetchContext());
          },
        }),
      );
    Alert.alert(t("deleteTransactionTitle"), t("deleteTransactionMessage"), [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("deleteTransaction"),
        style: "destructive",
        onPress: remove,
      },
    ]);
  }, [
    canWrite,
    sha256sum,
    entryHash,
    ledgerId,
    writeSource,
    deleteMutation,
    client,
    refetchContext,
    t,
    confirmWrite,
    deleteFlight,
  ]);

  // The row's copy paints at once, but only until there is a checksum. The list
  // can be older than the read, so from then on the text shown is the text that
  // checksum is of: Delete would remove metadata never shown (w23-routine/494).
  const entry: JournalTransaction | null = useMemo(() => {
    const contextEntry = data?.getLedgerEntryContext?.entry as unknown as
      JournalDirectiveType | undefined;
    const readEntry =
      contextEntry && isJournalTransaction(contextEntry) ? contextEntry : null;
    return shownSha === undefined
      ? (ownEntry ?? readEntry)
      : (readEntry ?? ownEntry);
  }, [ownEntry, data, shownSha]);

  const sourceSlice = selectSourceSlice(
    data?.getLedgerEntryContext,
    entry !== null,
  );

  // Errors the ledger reports inside this entry's own lines (w21/030).
  const { errors: ledgerErrors } = useLedgerErrors(ledgerId);
  const contextSource = data?.getLedgerEntryContext;
  const sourceMeta = (
    contextSource?.entry as { meta?: { filename?: string; lineno?: number } }
  )?.meta;
  const entryErrors = selectEntryErrors(
    ledgerErrors,
    contextSource && sourceMeta?.filename && sourceMeta.lineno != null
      ? {
          filename: sourceMeta.filename,
          lineno: sourceMeta.lineno,
          slice: contextSource.slice,
        }
      : null,
  );
  const openErrorInEditor = useCallback(
    (error: { filename?: string | null; lineno?: number | null }) => {
      router.push({
        pathname: guest
          ? "/examples/ledger-file-editor"
          : "/(app)/ledger-file-editor",
        params: {
          path: routeText(error.filename ?? ""),
          ledger: ledgerId,
          ...(error.lineno != null
            ? { initialLine: String(error.lineno) }
            : {}),
        },
      });
    },
    [router, guest, ledgerId],
  );

  // Changed or removed elsewhere since the list loaded: refresh the lists
  // behind this screen so the stale row is gone when the user goes back.
  const { isGenerated, gone: entryGone } = selectEntrySource({
    entry,
    sourced,
    notFound: isEntryGone(error),
  });
  useEffect(() => {
    if (entryGone) void invalidateLedgerData(client, "entries");
  }, [entryGone, client]);
  useEffect(() => {
    if (entryReplaced) void invalidateLedgerData(client, "entries");
  }, [entryReplaced, client]);
  // Held while a pop or push still brings this screen on (w23-routine/340).
  const showRemoved = useRemovedState(
    entryGone || entryReplaced,
    entry !== null,
  );

  const handlePressAccount = useCallback(
    (account: string) => {
      if (originAccount && account === originAccount) {
        router.back();
        return;
      }
      // `ledger` binds the pushed entry to this ledger, so a later ledger
      // switch cannot revive it under a different one.
      router.push({
        pathname: guest ? "/examples/account-detail" : "/account-detail",
        params: { account, ledger: ledgerId },
      });
    },
    [router, originAccount, ledgerId, guest],
  );

  // A `#tag` or `^link` opens Transactions on that mark alone, the filters
  // cleared, so the list is the entries that carry it, as a mark narrows a
  // Fava journal (w23-routine/347). `dismissTo` pops back to the tabs rather
  // than stacking a second set of them.
  const handlePressMark = useCallback(
    (mark: string) => {
      setTransactionSearchForLedger(ledgerId, mark, guest ?? undefined);
      router.dismissTo(
        guest ? exampleRoutes.transactions : "/(app)/(tabs)/transactions",
      );
    },
    [router, ledgerId, guest],
  );

  // A generated entry (flag `P`, `S`, … and no source found) is synthesized by
  // a report or plugin, so it has no entry context to link to: the permalink
  // would land on "No entry context data available".

  const entryLinkUrl =
    entryHash && !isGenerated && ledgerId
      ? buildLedgerUrl(
          {
            kind: "entry",
            ledgerFullName: ledgerId,
            entryHash,
          },
          getServerUrl(),
        )
      : null;

  const handleShareLink = useCallback(() => {
    if (!entryLinkUrl) return;
    shareLedgerUrl(entryLinkUrl);
  }, [entryLinkUrl]);

  const handleCopyLink = useCallback(() => {
    if (!entryLinkUrl) return;
    copyLedgerUrl(entryLinkUrl, () => {
      toast.showToast({ message: t("copied"), type: "text" });
    });
  }, [entryLinkUrl, toast, t]);

  if (showRemoved) {
    // Gone: not the cached copy, and no Share or Copy link to an entry that no
    // longer exists (w21/013). Replaced: another entry's slice now answers this
    // ID (a twin moved onto it), and a Delete on it would remove the other
    // (w21/672).
    return (
      <RouteLedgerUnavailable
        title={t("transaction")}
        message={t("transactionDetailRemoved")}
      />
    );
  }

  if (!entry) {
    // A source that is not a transaction (a pad) is titled and edited as what it
    // is (w21/841).
    const kind = sourceSlice ? sourceKind(sourceSlice) : null;
    const editLabel =
      kind && kind !== "transaction" ? t("editEntry") : t("editTransaction");
    const sourceTitle =
      kind && kind !== "transaction" ? t(kind) : t("transaction");
    return (
      <SafeAreaView edges={["bottom"]} style={styles.container}>
        <Stack.Screen
          options={{
            title: sourceTitle,
            // No actions of the entry that was showing while this loads (w21/842).
            headerRight: () => null,
          }}
        />
        {sourceSlice && !error ? (
          // The plugin's source has no parsed entry, only its written text
          // (w21/660): show that, and let a writer edit it. It can be taller
          // than the screen, so it scrolls (w23-routine/468).
          <ScrollView
            contentContainerStyle={styles.sourceContent}
            showsVerticalScrollIndicator={false}
          >
            {/* A failed balance, an unused pad or a second open is reported on
                its own line too (w23-routine/469). */}
            <EntryErrorsBanner
              errors={entryErrors}
              onOpen={openErrorInEditor}
              style={styles.sourceErrors}
            />
            <View style={LTR_SOURCE}>
              <Text
                key={`source-slice-${fontScale}`}
                style={styles.sourceSlice}
                selectable
              >
                {entrySourceText(sourceSlice)}
              </Text>
            </View>
            {canWrite && sha256sum ? (
              <Pressable
                style={styles.sourceEdit}
                onPress={() => handleEdit(kind ?? undefined)}
                accessibilityRole="button"
                accessibilityLabel={editLabel}
              >
                <Text key={`edit-${fontScale}`} style={styles.sourceEditText}>
                  {editLabel}
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        ) : (
          <View style={styles.stateContainer}>
            {loading ? (
              <DetailSkeleton />
            ) : error ? (
              // A cold link whose read failed (not "gone": that returned above)
              // is not "no data": it can be retried (w21/296). `flush`: the
              // state container already insets it (w23-routine/352).
              <CardLoadFailure flush onRetry={retryContext} />
            ) : (
              <Text key={`no-data-${fontScale}`} style={styles.stateText}>
                {t("journalNoData")}
              </Text>
            )}
          </View>
        )}
      </SafeAreaView>
    );
  }

  const hero = selectHeroAmount(
    entry,
    t("multiplePostings"),
    operatingCurrency,
    roots,
  );
  const postingRows = selectPostingRows(entry, operatingCurrency);
  const title = selectTransactionTitle(entry) || t("transaction");
  const subtitle = selectTransactionSubtitle(entry);
  const heroBadges = selectHeroBadges(entry, today, {
    pending: t("pending"),
    forecast: t("entryForecast"),
    pad: t("pad"),
    upcoming: t("entryUpcoming"),
    notBooked: t("entryNotBooked"),
  });
  const formattedDate = formatLedgerDate(entry.date.slice(0, 10), locale);
  const iconPostings = entry.postings.map((posting) => ({
    account: posting.account,
    amount: Number.parseFloat(posting.units.number),
    currency: posting.units.currency,
  }));
  const entryMeta = userMetadataLines(entry.meta);
  const hasMetadata = Boolean(
    entry.tags?.length || entry.links?.length || entryMeta.length,
  );
  // Source and balance context is read-only, so any reader of a
  // source-backed entry sees it; only edit/delete need write access.
  const showEntryContext = !isGenerated;
  const pluginCopy = isPluginCopy(entry, contextSource?.slice, generatedFrom);
  const showWriteActions = shouldShowTransactionWriteActions(
    canWrite,
    sha256sum,
    pluginCopy,
  );
  const menuActions = selectTransactionMenuActions({
    isGenerated,
    showWriteActions,
    pluginCopy,
  });
  const menuItemFor: Record<TransactionMenuAction, MenuButtonItem> = {
    shareLink: {
      label: t("shareLink"),
      icon: <Ionicons name="share-outline" size={22} color={theme.black} />,
      onPress: handleShareLink,
    },
    copyLink: {
      label: t("copyLink"),
      icon: <Ionicons name="link-outline" size={22} color={theme.black} />,
      onPress: handleCopyLink,
    },
    deleteTransaction: {
      label: t("deleteTransaction"),
      icon: <Ionicons name="trash-outline" size={22} color={theme.error} />,
      onPress: handleDelete,
    },
  };
  const menuItems = menuActions.map((action) => menuItemFor[action]);

  return (
    <SafeAreaView edges={["bottom"]} style={styles.container}>
      <Stack.Screen
        options={{
          title: t("transaction"),
          headerRight:
            entryHash && (showWriteActions || menuItems.length > 0)
              ? () => (
                  <View style={styles.headerActions}>
                    {showWriteActions ? (
                      <Pressable
                        style={styles.headerIconButton}
                        onPress={() => handleEdit()}
                        disabled={deleting}
                        accessibilityRole="button"
                        accessibilityLabel={t("editTransaction")}
                      >
                        <Ionicons
                          name="pencil-outline"
                          size={22}
                          color={theme.primary}
                        />
                        <HeaderTapArea />
                      </Pressable>
                    ) : null}
                    {menuItems.length > 0 ? (
                      <MenuButton
                        accessibilityLabel={t("transactionActions")}
                        icon={
                          <Ionicons
                            name="ellipsis-horizontal"
                            size={22}
                            color={theme.black}
                          />
                        }
                        items={menuItems}
                      />
                    ) : null}
                  </View>
                )
              : undefined,
        }}
      />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          <View
            style={styles.heroIcon}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <AccountTypeIcon
              postings={iconPostings}
              payee={entryRowTitle(entry)}
            />
          </View>
          <Text key={`hero-title-${fontScale}`} style={styles.heroTitle}>
            {title}
          </Text>
          <AmountText
            {...HERO_AMOUNT_FIT}
            style={[
              styles.heroAmount,
              {
                color: hero.isPositive === true ? theme.success : theme.text01,
              },
            ]}
          >
            {hero.text}
          </AmountText>
          {subtitle ? (
            <Text
              key={`hero-subtitle-${fontScale}`}
              style={styles.heroSubtitle}
            >
              {subtitle}
            </Text>
          ) : null}
          <View style={styles.heroMeta}>
            <View style={styles.heroDateGroup}>
              <Ionicons
                name="calendar-outline"
                accessibilityElementsHidden
                importantForAccessibility="no"
                size={16}
                color={theme.black80}
              />
              <Text key={`hero-date-${fontScale}`} style={styles.heroDate}>
                {formattedDate}
              </Text>
            </View>
            {heroBadges.map((badge) =>
              badge.tone === "warning" ? (
                <View key={badge.key} style={styles.statusBadge}>
                  <View style={styles.statusDot} />
                  <Text key={`status-${fontScale}`} style={styles.statusText}>
                    {badge.text}
                  </Text>
                </View>
              ) : (
                <View key={badge.key} style={styles.noteBadge}>
                  <Text key={`note-${fontScale}`} style={styles.noteText}>
                    {badge.text}
                  </Text>
                </View>
              ),
            )}
          </View>
        </View>

        <EntryErrorsBanner errors={entryErrors} onOpen={openErrorInEditor} />

        {pluginCopy ? (
          // Edit and Delete are withheld from a copy, since they would change
          // its source and every other copy: say so, and open the source when
          // the ledger names it (w21/508).
          <View style={styles.copyNotice} testID="transaction-plugin-copy">
            <Text
              key={`copy-notice-${fontScale}`}
              style={styles.copyNoticeText}
            >
              {entry.flag === "P" ? t("paddingNotice") : t("pluginCopyNotice")}
            </Text>
            {generatedFrom ? (
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  router.push({
                    pathname: guest
                      ? "/examples/transaction-detail"
                      : "/transaction-detail",
                    params: { entry_hash: generatedFrom, ledger: ledgerId },
                  })
                }
                hitSlop={NOTICE_LINK_HIT_SLOP}
              >
                <Text
                  key={`copy-source-${fontScale}`}
                  style={styles.errorAction}
                >
                  {t("pluginCopyOpenSource")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {postingRows.length > 0 && (
          <>
            <Text
              key={`flow-title-${fontScale}`}
              style={styles.sectionTitle}
              accessibilityRole="header"
            >
              {t("moneyFlow")}
            </Text>
            <View style={[styles.card, styles.flowCard]}>
              {postingRows.map((posting, index) => (
                <PostingRow
                  key={`${posting.account}-${index}`}
                  posting={posting}
                  directionLabel={
                    posting.sign < 0
                      ? t("from")
                      : posting.sign > 0
                        ? t("to")
                        : undefined
                  }
                  showDivider={index > 0}
                  onPress={() => handlePressAccount(posting.account)}
                />
              ))}
            </View>
          </>
        )}

        {hasMetadata && (
          <>
            <Text
              key={`details-title-${fontScale}`}
              style={styles.sectionTitle}
              accessibilityRole="header"
            >
              {t("details")}
            </Text>
            <View style={styles.card}>
              {entry.tags?.length ? (
                <View style={styles.metadataRow}>
                  <Ionicons
                    name="pricetag-outline"
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    size={20}
                    color={theme.black80}
                    style={styles.metadataIcon}
                  />
                  <View style={styles.metadataBody}>
                    <Text
                      key={`tags-${fontScale}`}
                      style={styles.metadataLabel}
                    >
                      {t("tags")}
                    </Text>
                    <View style={styles.chipRow}>
                      {entry.tags.map((tag) => (
                        <MarkChip
                          key={tag}
                          mark={`#${tag}`}
                          onPress={handlePressMark}
                        />
                      ))}
                    </View>
                  </View>
                </View>
              ) : null}
              {entry.links?.length ? (
                <View
                  style={[
                    styles.metadataRow,
                    Boolean(entry.tags?.length) && styles.metadataRowDivider,
                  ]}
                >
                  <Ionicons
                    name="link-outline"
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    size={20}
                    color={theme.black80}
                    style={styles.metadataIcon}
                  />
                  <View style={styles.metadataBody}>
                    <Text
                      key={`links-${fontScale}`}
                      style={styles.metadataLabel}
                    >
                      {t("links")}
                    </Text>
                    <View style={styles.chipRow}>
                      {entry.links.map((link) => (
                        <MarkChip
                          key={link}
                          mark={`^${link}`}
                          onPress={handlePressMark}
                        />
                      ))}
                    </View>
                  </View>
                </View>
              ) : null}
              {entryMeta.length ? (
                <View
                  style={[
                    styles.metadataRow,
                    Boolean(entry.tags?.length || entry.links?.length) &&
                      styles.metadataRowDivider,
                  ]}
                >
                  <Ionicons
                    name="document-text-outline"
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    size={20}
                    color={theme.black80}
                    style={styles.metadataIcon}
                  />
                  <View style={styles.metadataBody}>
                    <Text
                      key={`metadata-${fontScale}`}
                      style={styles.metadataLabel}
                    >
                      {t("metadata")}
                    </Text>
                    {entryMeta.map((line) => (
                      <Text
                        style={styles.metadataLine}
                        key={`${line}-${fontScale}`}
                        selectable
                      >
                        {line}
                      </Text>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          </>
        )}

        {showEntryContext ? (
          <View>
            <EntryContext
              contextData={data?.getLedgerEntryContext}
              contextLoading={loading && !data}
              contextError={error}
              onRetryContext={retryContext}
            />
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
};

/** The first load, for `LedgerGuard`. */
const TransactionDetailOpening = (): JSX.Element => {
  const styles = useThemeStyle(getStyles);
  const { t } = useTranslations();
  return (
    <LedgerOpening title={t("transaction")}>
      <View style={styles.stateContainer}>
        <DetailSkeleton />
      </View>
    </LedgerOpening>
  );
};

const TransactionDetailRoute = ({
  entryHash,
  ledger,
  originAccount,
}: {
  entryHash: string;
  ledger?: string | string[];
  originAccount?: string;
}): JSX.Element => {
  const { t } = useTranslations();
  const binding = bindRouteLedger(ledger, useLedgerGuard());

  if (binding.status === "mismatch") {
    // A revived entry from another ledger: render nothing of it and query
    // nothing, so its postings cannot open accounts in the new ledger.
    return (
      <RouteLedgerUnavailable
        title={t("transaction")}
        message={t("transactionDetailUnavailable")}
      />
    );
  }
  return (
    <TransactionDetailImpl
      entryHash={entryHash}
      originAccount={originAccount}
    />
  );
};

export const TransactionDetailScreen = (): JSX.Element => {
  // `ledger` binds the entry to the ledger it was opened for; see
  // `common/route-ledger` for why the ambient selection is not enough.
  const params = useRouteParams<{
    entry_hash?: string;
    ledger?: string;
    origin_account?: string;
  }>();
  const entryHash =
    typeof params.entry_hash === "string" ? params.entry_hash : "";
  const originAccount =
    typeof params.origin_account === "string"
      ? params.origin_account
      : undefined;

  return (
    <LedgerGuard opening={<TransactionDetailOpening />}>
      <TransactionDetailRoute
        entryHash={entryHash}
        ledger={params.ledger}
        originAccount={originAccount}
      />
    </LedgerGuard>
  );
};
