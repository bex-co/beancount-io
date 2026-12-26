import {
  LEDGER_ERROR_QUERIES,
  refetchNamedQueries,
} from "@/common/apollo/refresh-named-queries";
import { isolatePath } from "@/common/bidi";
import { breakablePath } from "@/common/breakable-path";
import { routeText } from "@/common/route-text";
import { isConflictFailure } from "@/common/ledger-conflict";
import {
  isLedgerWriteUnconfirmed,
  ledgerWriteFailureMessage,
} from "@/common/ledger-refusal";
import { useGuest } from "@/common/guest/guest-context";
import { useLedgerAccess } from "@/common/hooks/use-ledger-access";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApolloClient } from "@apollo/client";
import {
  Alert,
  BackHandler,
  type FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import {
  router,
  useFocusEffect,
  useNavigation,
  useScrollToTop,
} from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { ColorTheme } from "@/types/theme-props";
import {
  fontSizes,
  gutter,
  prefersStackedLayout,
  relaxLineHeights,
  rowMinHeight,
  rowPaddingVertical,
  sectionHeaderPaddingVertical,
  space,
  useTheme,
} from "@/common/theme";
import { contentColumn } from "@/common/content-column";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import { useToast } from "@/common/hooks/use-toast";
import {
  GetLedgerDirContentDocument,
  type GetLedgerDirContentQuery,
  useCreateLedgerFileMutation,
  useDeleteLedgerFileMutation,
  useGetLedgerDirContentQuery,
} from "@/generated-graphql/graphql";
import { LoadingTile } from "@/components/loading-tile";
import { FadeInView } from "@/components/crossfade";
import { ThemedRefreshControl } from "@/components/dashboard-scroll-view";
import { LedgerDrawerHeader } from "@/components/ledger-drawer";
import { LedgerOpening, useLedgerGuard } from "@/components/ledger-guard";
import { TextInputModal } from "@/components/text-input-modal";
import { invalidateLedgerData } from "@/common/apollo/invalidate-ledger";
import { MAY_LAND_FOR_MS } from "@/common/apollo/unconfirmed-writes";
import { LONGEST_WRITE_MS } from "@/common/apollo/write-limit";
import { haptics } from "@/common/haptics";
import { settleWithin, waitForReadBack } from "@/common/settle-within";
import { CONNECTION_TIMEOUT_MS } from "@/common/oauth/discovery";
import { encodeLedgerFileContent } from "@/common/ledger-file-content";
import { FolderList } from "./folder-list";
import {
  canIncludeNewFile,
  includeInEntryPoint,
  isFileLoaded,
} from "./include-new-file";
import {
  createMessage,
  lookForCreated,
  type NewFile,
} from "./unconfirmed-create";
import { isOpenableTextEntry } from "@/common/ledger-file-types";
import {
  buildLedgerFilePath,
  canDeleteLedgerFile,
  deleteRefusalIncluders,
  checkLedgerFileName,
  createClash,
  deleteEmptiesFolder,
  isolateFileName,
  listingHasFile,
  listingSegmentVerdict,
  parentDirectory,
  isFolderGone,
  popPathStack,
  popPathStackFrom,
  pushPathStack,
  sortEntries,
  pathStackForLedger,
  type LedgerPathStack,
} from "./utils";
import { LEADING_TEXT_ALIGN, directionalIcon } from "@/common/rtl";
import { ledgerVar } from "@/common/vars";
import { useIsHere } from "@/common/hooks/use-is-here";
import { iconActionSize } from "@/common/theme/spacing";

// ─── Types ────────────────────────────────────────────────────────────────────

type DirEntry = {
  name: string;
  path: string;
  type: string;
  size: number;
  sha: string;
};

// ─── Styles ──────────────────────────────────────────────────────────────────

const SKELETON_WIDTHS = [160, 220, 140, 200, 170, 110, 190];

const getStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.white,
    },
    breadcrumbRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: gutter,
      paddingVertical: sectionHeaderPaddingVertical,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.black40,
      backgroundColor: theme.white,
      gap: space.xs,
    },
    // A 44 pt target around the 20 pt icon, not 28 (w21/485).
    breadcrumbBack: {
      minWidth: iconActionSize,
      minHeight: iconActionSize,
      alignItems: "center",
      justifyContent: "center",
    },
    breadcrumbText: {
      flex: 1,
      fontSize: 13,
      color: theme.black80,
      fontWeight: "500",
      textAlign: LEADING_TEXT_ALIGN,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: theme.white,
    },
    rowContent: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: gutter,
      paddingVertical: rowPaddingVertical,
      minHeight: rowMinHeight,
    },
    rowDim: {
      opacity: 0.4,
    },
    // The glyph sits at the box's start edge, not its physical left: an icon
    // font has no right-to-left letters, so a stretched Text aligned it left
    // in Persian, against the file name with the 8 pt of the box left outside
    // it (w22/011). `flex-start` follows the layout direction.
    rowIcon: {
      width: 28,
      alignItems: "flex-start",
    },
    rowText: {
      flex: 1,
    },
    rowLabel: {
      fontSize: 15,
      color: theme.black,
      lineHeight: 20,
      textAlign: LEADING_TEXT_ALIGN,
    },
    rowNote: {
      fontSize: fontSizes.sm,
      color: theme.black80,
      lineHeight: 18,
      textAlign: LEADING_TEXT_ALIGN,
    },
    rowAction: {
      paddingHorizontal: gutter,
      paddingVertical: rowPaddingVertical,
    },
    rowActionDisabled: {
      opacity: 0.35,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.black40,
      // Indented to the row's text start: gutter + the icon slot width.
      marginStart: gutter + 28,
    },
    skeletonRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: gutter,
      paddingVertical: rowPaddingVertical,
      minHeight: rowMinHeight,
      gap: space.md,
    },
    emptyContainer: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 40,
      gap: space.sm,
    },
    emptyText: {
      fontSize: 15,
      color: theme.black80,
    },
    errorText: {
      fontSize: 14,
      color: theme.error,
      paddingHorizontal: gutter,
      paddingVertical: space.xl,
      textAlign: "center",
    },
    stateHint: {
      maxWidth: 280,
      paddingHorizontal: space.xl,
      fontSize: 13,
      lineHeight: 18,
      textAlign: "center",
      color: theme.black80,
    },
    emptyAction: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: space.sm,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: space.sm,
      backgroundColor: theme.primary,
    },
    emptyActionText: {
      fontSize: 14,
      fontWeight: "600",
      color: theme.white,
    },
    listContent: {
      // Capped centered column on iPad; a no-op on phones (w21/m2).
      ...contentColumn,
      flexGrow: 1,
    },
  });

// ─── Sub-components ───────────────────────────────────────────────────────────

function SkeletonList(): JSX.Element {
  const styles = useThemeStyle(getStyles);
  return (
    <>
      {SKELETON_WIDTHS.map((w, i) => (
        <View key={i} style={styles.skeletonRow}>
          <LoadingTile height={18} width={18} />
          <LoadingTile height={16} width={w} />
        </View>
      ))}
    </>
  );
}

/** The first load, for the Files tab's `LedgerGuard`. */
export function LedgerFileBrowserOpening(): JSX.Element {
  const { t } = useTranslations();
  return (
    <LedgerOpening tab title={t("files")}>
      <SkeletonList />
    </LedgerOpening>
  );
}

function FileRow({
  entry,
  onPress,
  onDelete,
  deleting,
  canWrite,
}: {
  entry: DirEntry;
  onPress: () => void;
  onDelete: () => void;
  deleting: boolean;
  canWrite: boolean;
}): JSX.Element {
  const { t } = useTranslations();
  const theme = useTheme().colorTheme;
  const baseStyles = useThemeStyle(getStyles);
  // A row's name and note keep their first native measurement when the text
  // size changes while the screen is open (w22/008); keying only the Texts
  // remounts them without touching the list's scroll or selection.
  const { fontScale } = useWindowDimensions();
  const styles = useMemo(
    () => relaxLineHeights(baseStyles, fontScale),
    [baseStyles, fontScale],
  );
  const largeText = prefersStackedLayout(fontScale);
  const isDir = entry.type === "dir";
  const editable = !isDir && isOpenableTextEntry(entry);
  const isLink = entry.type === "symlink" || entry.type === "submodule";
  const tappable = isDir || editable;
  const protectedFile = !isDir && !canDeleteLedgerFile(entry.path);

  const iconName = isDir
    ? "folder-outline"
    : isLink
      ? "link-outline"
      : editable
        ? "code-slash-outline"
        : "document-outline";

  const iconColor = isDir
    ? theme.primary
    : editable
      ? theme.black80
      : theme.black40;

  return (
    <View style={styles.row}>
      <TouchableOpacity
        style={[styles.rowContent, !tappable && styles.rowDim]}
        activeOpacity={0.7}
        disabled={!tappable}
        onPress={onPress}
        accessibilityRole={tappable ? "button" : undefined}
        // The kind tells a folder from a file of the same name (w21/142).
        accessibilityLabel={t(
          isDir ? "ledgerFilesFolderLabel" : "ledgerFilesFileLabel",
          { name: entry.name },
        )}
        accessibilityState={{ disabled: !tappable }}
        accessibilityHint={tappable ? undefined : t("ledgerFileNotText")}
      >
        <View style={styles.rowIcon}>
          <Ionicons
            accessibilityElementsHidden
            importantForAccessibility="no"
            name={iconName}
            size={20}
            color={iconColor}
          />
        </View>
        <View style={styles.rowText}>
          {/* Cut in the middle, as the editor's path line and a commit's
              files are: cut at its end, `…-statement-2026-01.bean` read the
              same as `…-02.bean`, each beside its own Delete. About 16
              letters fit at AX2, where even that cut left `.beancount`
              statements alike ("chase-c…ancount"), so there the whole name
              wraps (w23-routine/522). */}
          <Text
            key={`label-${fontScale}`}
            style={styles.rowLabel}
            numberOfLines={largeText ? undefined : 1}
            ellipsizeMode="middle"
          >
            {largeText ? breakablePath(entry.name) : entry.name}
          </Text>
          {/* A dimmed row said nothing of why it would not open (w21/771). */}
          {!tappable && (
            <Text
              key={`note-${fontScale}`}
              style={styles.rowNote}
              numberOfLines={1}
            >
              {t("ledgerFileNotText")}
            </Text>
          )}
        </View>
        {tappable && (
          <Ionicons
            accessibilityElementsHidden
            importantForAccessibility="no"
            name={directionalIcon("chevron-forward")}
            size={18}
            color={theme.black40}
          />
        )}
      </TouchableOpacity>

      {canWrite &&
        !isDir &&
        (protectedFile ? (
          <TouchableOpacity
            style={styles.rowAction}
            accessibilityRole="button"
            accessibilityLabel={t("ledgerMainFileProtected")}
            activeOpacity={0.6}
            onPress={() => Alert.alert(t("ledgerMainFileProtected"))}
          >
            {/* A button of its own: the hairline grey was 1.34:1 (w21/702). */}
            <Ionicons
              accessibilityElementsHidden
              importantForAccessibility="no"
              name="lock-closed-outline"
              size={19}
              color={theme.black80}
            />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.rowAction, deleting && styles.rowActionDisabled]}
            accessibilityRole="button"
            accessibilityLabel={t("ledgerDeleteFile", { name: entry.name })}
            accessibilityState={{ disabled: deleting }}
            activeOpacity={0.6}
            disabled={deleting}
            onPress={onDelete}
          >
            <Ionicons
              accessibilityElementsHidden
              importantForAccessibility="no"
              name="trash-outline"
              size={20}
              color={theme.error}
            />
          </TouchableOpacity>
        ))}
    </View>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export function LedgerFileBrowserScreen(): JSX.Element {
  const listRef = useRef<FlatList<DirEntry>>(null);
  useScrollToTop(listRef);

  const { t } = useTranslations();
  const theme = useTheme().colorTheme;
  const baseStyles = useThemeStyle(getStyles);
  const { fontScale } = useWindowDimensions();
  const styles = useMemo(
    () => relaxLineHeights(baseStyles, fontScale),
    [baseStyles, fontScale],
  );
  const ledgerId = useLedgerGuard();
  const guest = useGuest();
  const { canWrite } = useLedgerAccess();
  const toast = useToast();
  const client = useApolloClient();

  // Internal directory navigation stack (root = ""), scoped to its ledger so a
  // ledger switch starts at the new ledger's root, never in the old folder.
  const [pathState, setPathState] = useState<LedgerPathStack>(() => ({
    ledgerId,
    stack: [""],
  }));
  const pathStack = pathStackForLedger(pathState, ledgerId);
  const updatePathStack = (next: (stack: string[]) => string[]) =>
    setPathState((prev) => ({
      ledgerId,
      stack: next(pathStackForLedger(prev, ledgerId)),
    }));
  const currentPath = pathStack[pathStack.length - 1];
  const inSubDir = pathStack.length > 1;

  // How far each folder's list is scrolled. Opening a folder drops its own
  // place, so only going up finds one; another ledger or text size, which moves
  // every row, drops them all.
  const [places] = useState(() => new Map<string, number>());
  useEffect(() => places.clear(), [places, ledgerId, fontScale]);
  const listKey = `${ledgerId}/${currentPath}`;

  // Android's Back goes up a folder before it leaves the tab, and tapping the
  // Files tab again goes back to the root (w21/274). The folder stack is
  // component state, so without this Back left the tab from any depth.
  const goUp = useCallback(
    () =>
      setPathState((prev) => ({
        ledgerId,
        stack: popPathStack(pathStackForLedger(prev, ledgerId)),
      })),
    [ledgerId],
  );
  useFocusEffect(
    useCallback(() => {
      if (!inSubDir) return undefined;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          goUp();
          return true;
        },
      );
      return () => subscription.remove();
    }, [goUp, inSubDir]),
  );
  const navigation = useNavigation();
  useEffect(() => {
    if (!inSubDir) return undefined;
    return navigation.addListener("tabPress" as never, () => {
      if (navigation.isFocused()) {
        places.clear();
        setPathState({ ledgerId, stack: [""] });
      }
    });
  }, [inSubDir, ledgerId, navigation, places]);

  const [refreshing, setRefreshing] = useState(false);
  // The ledger New Ledger File was opened on, null while it is closed. It shows
  // only there: left up while a link switched ledgers, it created its file in
  // the new one (w23-routine/457).
  const [createLedger, setCreateLedger] = useState<string | null>(null);
  // Names into other folders found to exist already, shown as "already exists".
  const [knownExisting, setKnownExisting] = useState<string[]>([]);
  // Files a typed path goes through as if they were folders, at any depth,
  // spelled as they are there (w21/988): the same "already exists" refusal.
  const [knownFiles, setKnownFiles] = useState<string[]>([]);
  // Whether the new file is added to main.bean, which the ledger reads from:
  // a file nothing includes never counts (w21/588). On each time the dialog
  // opens.
  const [includeNew, setIncludeNew] = useState(true);
  const openCreateDialog = useCallback(() => {
    setKnownExisting([]);
    setKnownFiles([]);
    setIncludeNew(true);
    setCreateLedger(ledgerId);
  }, [
    ledgerId,
    setKnownExisting,
    setKnownFiles,
    setIncludeNew,
    setCreateLedger,
  ]);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const isHere = useIsHere();
  const createInFlightRef = useRef(false);
  // From the dialog closing until the editor opens or a toast says what failed.
  // The create mutation's own `loading` ends before main.bean is written, which
  // turned "+" back on while a second create was still ignored (w23-routine/485).
  const [creating, setCreating] = useState(false);
  // The files whose create lost its answer, until it is known what became of
  // them (w23-routine/551).
  const unconfirmedRef = useRef<readonly NewFile[]>([]);
  // The file main.bean is getting an include for. Deleted meanwhile, it would
  // leave the include of a file that is not there.
  const [includingPath, setIncludingPath] = useState<string | null>(null);
  // Which Create attempt is current. Cancel moves it on, so an attempt still
  // waiting on the folder lookup finds itself void and writes nothing (w21/376).
  const createAttemptRef = useRef(0);
  const [lookingUp, setLookingUp] = useState(false);
  const cancelCreate = useCallback(() => {
    createAttemptRef.current += 1;
    createInFlightRef.current = false;
    setLookingUp(false);
    setCreateLedger(null);
  }, [setLookingUp, setCreateLedger]);
  // A ledger switch is a Cancel: it voids a lookup still running, and the
  // dialog does not come back with the ledger.
  useEffect(() => {
    if (createLedger !== null && createLedger !== ledgerId) cancelCreate();
  }, [cancelCreate, createLedger, ledgerId]);
  const deleteInFlightRef = useRef(false);

  const { data, loading, error, refetch } = useGetLedgerDirContentQuery({
    variables: { ledgerId, dirPath: currentPath || undefined },
    fetchPolicy: "cache-and-network",
  });

  const entries: DirEntry[] = useMemo(
    () =>
      (data?.getLedgerDirContent ?? []).map((entry) => ({
        name: entry.name,
        path: entry.path,
        type: entry.type,
        size: entry.size,
        sha: entry.sha,
      })),
    [data?.getLedgerDirContent],
  );

  const sorted = useMemo(() => sortEntries(entries), [entries]);

  // A folder removed by another client, or by our own delete, steps up to the
  // nearest folder that still lists (w21/088).
  const folderGone = isFolderGone(error, pathStack);
  useEffect(() => {
    if (folderGone) updatePathStack(popPathStack);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- updatePathStack is rebuilt each render
  }, [folderGone, currentPath]);

  const isFirstLoad = loading && !data;

  const [createLedgerFile] = useCreateLedgerFileMutation();
  const [deleteLedgerFile] = useDeleteLedgerFileMutation();

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refetch(),
        refetchNamedQueries(client, LEDGER_ERROR_QUERIES),
      ]);
    } catch {
      // A read: the generic load failure, not the transport's text (w21/117).
      toast.showToast({ message: t("ledgerLoadError"), type: "error" });
    } finally {
      setRefreshing(false);
    }
  }, [client, currentPath, refetch, t, toast]);

  // One listing read for every name check: the dialog's live validator and
  // the create handler check against the same names — the entries on screen
  // plus the clashes the server has reported since (w21/564, w21/989).
  const nameCheckLists = useMemo(
    () => ({
      names: [...entries.map((entry) => entry.name), ...knownExisting],
      files: [
        ...entries
          .filter((entry) => entry.type !== "dir")
          .map((entry) => entry.name),
        ...knownFiles,
      ],
      folders: entries
        .filter((entry) => entry.type === "dir")
        .map((entry) => entry.name),
    }),
    [entries, knownExisting, knownFiles],
  );

  // Create is disabled with the reason under the field, never silently.
  const validateNewFilename = useCallback(
    (input: string): boolean | string => {
      const check = checkLedgerFileName(input, nameCheckLists.names, {
        files: nameCheckLists.files,
        folders: nameCheckLists.folders,
      });
      if (check.ok) return true;
      switch (check.issue) {
        case "empty":
          return false;
        case "exists":
          return t("ledgerFileNameExists", {
            name: isolateFileName(check.existing ?? check.filename ?? ""),
          });
        case "folderExists":
          return t("ledgerFolderNameExists", {
            name: isolateFileName(check.existing ?? ""),
          });
        case "extension":
          return t("ledgerFileNameExtension");
        case "git":
          return t("ledgerFileNameGit");
        case "path":
          return t("ledgerFileNamePath");
        case "portable":
          return t("ledgerFileNamePortable");
      }
    },
    [nameCheckLists, t],
  );

  /**
   * What follows once a new file is there: its include, the message and, right
   * after Create, the editor. A file that may not be this screen's own gets no
   * include, and the message says so unless the ledger loads it already.
   */
  const finishCreate = async (
    { ledgerId, path: createdPath, filename, include }: NewFile,
    { mine, open }: { mine: boolean; open: boolean },
  ) => {
    let included: boolean | null = null;
    if (include) {
      setIncludingPath(createdPath);
      included = mine
        ? await includeInEntryPoint(client, ledgerId, createdPath)
        : await isFileLoaded(client, ledgerId, createdPath);
      setIncludingPath(null);
    }
    haptics.success();
    // The editor opens the *selected* ledger's file. Switched, or left,
    // during the create, the file exists in the ledger it was made in
    // and opening that path elsewhere could edit another ledger's file
    // of the same name (w21/196): say where, and open nothing.
    const stayedHere = ledgerVar() === ledgerId && isHere();
    toast.showToast({
      message:
        included === false
          ? t("ledgerCreateFileIncludeFailed", {
              name: isolateFileName(filename),
            })
          : stayedHere
            ? t("ledgerCreateFileSuccess", { name: isolateFileName(filename) })
            : t("ledgerCreateFileSuccessIn", {
                name: isolateFileName(filename),
                ledger: isolateFileName(ledgerId),
              }),
      type: included === false ? "error" : "success",
    });
    if (included) void invalidateLedgerData(client, "entries");
    // Not awaited: the user is on their way into the editor, and the
    // listing behind them repaints as soon as the refetch lands.
    void invalidateLedgerData(client, "file");
    if (!open || !stayedHere) return;
    router.push({
      pathname: guest
        ? "/examples/ledger-file-editor"
        : "/(app)/ledger-file-editor",
      params: { path: routeText(createdPath), ledger: ledgerId },
    });
  };

  // A create without an answer can land up to 90 seconds later. The app reads
  // the list again meanwhile (`unconfirmed-writes.ts`), and the file cannot
  // show in it without this running: it finishes what Create began. Only while
  // Files is shown, so main.bean never changes under its own editor.
  const finishUnconfirmed = async () => {
    for (const file of unconfirmedRef.current) {
      if (file.ledgerId !== ledgerId || !file.include) continue;
      const lookedAt = Date.now();
      const found = await lookForCreated(client, file);
      if (found === null) continue;
      if (found === "absent" && lookedAt < file.settledBy) continue;
      // Left meanwhile: coming back looks again.
      if (!isHere()) return;
      // Another look, or the same name sent again, may have taken it over.
      if (!unconfirmedRef.current.includes(file)) continue;
      unconfirmedRef.current = unconfirmedRef.current.filter(
        (other) => other !== file,
      );
      if (found === "absent") continue;
      await finishCreate(file, { mine: found === "made", open: false });
    }
  };
  useFocusEffect(
    useCallback(() => {
      if (!creating) void finishUnconfirmed();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- finishUnconfirmed is rebuilt each render; `data` is the list it follows
    }, [creating, data, ledgerId]),
  );

  const handleCreate = useCallback(
    async (input: string) => {
      const check = checkLedgerFileName(input, nameCheckLists.names, {
        files: nameCheckLists.files,
        folders: nameCheckLists.folders,
      });
      if (!check.ok || !canWrite || createInFlightRef.current) return;
      const { filename } = check;

      const filePath = buildLedgerFilePath(currentPath, filename);
      createInFlightRef.current = true;
      const attempt = (createAttemptRef.current += 1);
      // A name into another folder is checked against that folder's listing
      // while the dialog is still open, so a clash shows under the field with
      // the typed name kept, instead of a failed create after it closed
      // (w21/222). The walk goes level by level, descending by the spelling
      // actually there, as the server walks every depth for a twin: listing
      // the typed parent alone never sees a folder spelled another way
      // below the first level. If a listing cannot be read, the server
      // stays the judge.
      if (filename.includes("/")) {
        setLookingUp(true);
        try {
          const segments = filename.split("/");
          const relativeToCurrent = (path: string): string =>
            currentPath && path.startsWith(`${currentPath}/`)
              ? path.slice(currentPath.length + 1)
              : path;
          // Bounded: a hung server must not hold the dialog open for the OS
          // request timeout. Past the bound the server stays the judge.
          const fetchListing = async (dirPath: string) => {
            const lookup = await settleWithin(
              client.query<GetLedgerDirContentQuery>({
                query: GetLedgerDirContentDocument,
                variables: { ledgerId, dirPath: dirPath || undefined },
                fetchPolicy: "network-only",
              }),
              CONNECTION_TIMEOUT_MS,
            );
            return lookup.status === "done"
              ? (lookup.value.data?.getLedgerDirContent ?? null)
              : null;
          };
          let listing: readonly { path: string; type: string }[] = entries;
          let relDir = "";
          let walked = true;
          for (
            let depth = 0;
            depth < segments.length - 1 && walked;
            depth += 1
          ) {
            const wanted = buildLedgerFilePath(
              currentPath,
              segments.slice(0, depth + 1).join("/"),
            );
            const verdict = listingSegmentVerdict(listing, wanted);
            if (verdict.kind === "absent") {
              walked = false;
              break;
            }
            if (verdict.kind === "clash") {
              const existing = relativeToCurrent(verdict.path);
              if (verdict.file) {
                setKnownFiles((known) => [...known, existing]);
              } else {
                setKnownExisting((known) => [...known, existing]);
              }
              createInFlightRef.current = false;
              setLookingUp(false);
              return;
            }
            const actualDir = buildLedgerFilePath(currentPath, relDir);
            const segment =
              actualDir && verdict.path.startsWith(`${actualDir}/`)
                ? verdict.path.slice(actualDir.length + 1)
                : (verdict.path.split("/").pop() ?? verdict.path);
            relDir = relDir ? `${relDir}/${segment}` : segment;
            const next = await fetchListing(
              buildLedgerFilePath(currentPath, relDir),
            );
            // Cancelled meanwhile: create nothing, open nothing (w21/376).
            if (createAttemptRef.current !== attempt) return;
            if (next === null) {
              walked = false;
              break;
            }
            listing = next;
          }
          if (walked && listingHasFile(listing, filePath)) {
            setKnownExisting((known) => [...known, filename]);
            createInFlightRef.current = false;
            setLookingUp(false);
            return;
          }
        } catch {
          // Unreadable or absent folder: nothing to clash with, or the server
          // will say so.
        }
        if (createAttemptRef.current !== attempt) return;
        setLookingUp(false);
      }
      // The same name sent before, without an answer, may have made the file.
      const isSame = (other: NewFile) =>
        other.ledgerId === ledgerId && other.path === filePath;
      const earlier = unconfirmedRef.current.find(isSame);
      unconfirmedRef.current = unconfirmedRef.current.filter(
        (other) => !isSame(other),
      );
      const file: NewFile = {
        ledgerId,
        path: filePath,
        filename,
        include: includeNew && canIncludeNewFile(filePath),
        sentAt: earlier?.sentAt ?? Date.now(),
        settledBy: earlier?.settledBy ?? 0,
      };
      const dismissSaving = toast.showToast({
        message: t("saving"),
        type: "loading",
        // Two writes in a row, the file and its include, and short reads around
        // them. Those have no time limit, so this toast needs one.
        duration: 2 * LONGEST_WRITE_MS + 30_000,
      });
      setCreating(true);
      setCreateLedger(null);
      try {
        const result = await createLedgerFile({
          variables: {
            ledgerId,
            path: filePath,
            content: encodeLedgerFileContent(""),
            message: createMessage(filePath),
          },
        });
        const path = result.data?.createLedgerFile.path ?? filePath;
        // The entry point is written after the file exists, so a failure here
        // leaves a created file, and says so.
        await finishCreate({ ...file, path }, { mine: true, open: true });
      } catch (createError: unknown) {
        const conflict = isConflictFailure(createError);
        const unconfirmed = isLedgerWriteUnconfirmed(createError);
        if (unconfirmed) file.settledBy = Date.now() + MAY_LAND_FOR_MS;
        const found =
          file.include && file.settledBy > 0 && (unconfirmed || conflict)
            ? await lookForCreated(client, file)
            : null;
        if (found === "made" || found === "doubtful") {
          await finishCreate(file, { mine: found === "made", open: true });
          return;
        }
        if (file.settledBy > 0 && found !== "taken") {
          unconfirmedRef.current = [...unconfirmedRef.current, file];
        }
        haptics.error();
        // A file of that name is there already (another device made it, or the
        // list was stale): say so by name, remember it, and refresh the list,
        // where the generic failure toast told the user nothing (w21/564).
        if (conflict || found === "taken") {
          const clash = createClash(createError, filename, filePath);
          const existing = clash.name;
          void invalidateLedgerData(client, "file");
          // A folder twin below the first level: named as the folder it is,
          // and not remembered as a name of this folder (w21/989).
          if (clash.folder) {
            toast.showToast({
              message: t("ledgerFolderNameExists", {
                name: isolateFileName(existing),
              }),
              type: "error",
            });
            return;
          }
          setKnownExisting((known) => [...known, existing]);
          toast.showToast({
            message: t("ledgerFileNameExists", {
              name: isolateFileName(existing),
            }),
            type: "error",
          });
          return;
        }
        const message =
          ledgerWriteFailureMessage(createError, { t }) ??
          t("ledgerCreateFileFailed");
        toast.showToast({ message, type: "error" });
      } finally {
        dismissSaving();
        createInFlightRef.current = false;
        setCreating(false);
      }
    },
    [
      client,
      canWrite,
      createLedgerFile,
      finishCreate,
      includeNew,
      currentPath,
      entries,
      nameCheckLists,
      ledgerId,
      refetch,
      t,
      toast,
    ],
  );

  const confirmDelete = useCallback(
    async (
      entry: DirEntry,
      removeIncludes = false,
    ): Promise<string[] | undefined> => {
      if (
        !canWrite ||
        !canDeleteLedgerFile(entry.path) ||
        deleteInFlightRef.current
      )
        return undefined;

      deleteInFlightRef.current = true;
      setDeletingPath(entry.path);
      // The folder this delete was tapped in; Back may move on before it ends.
      const tappedIn = pathStack[pathStack.length - 1]!;
      try {
        await deleteLedgerFile({
          variables: {
            ledgerId,
            path: entry.path,
            sha: entry.sha,
            message: `delete ${entry.path}`,
            ...(removeIncludes ? { removeIncludes: true } : {}),
          },
        });
        haptics.success();
        toast.showToast({
          message: t("ledgerDeleteFileSuccess", {
            name: isolateFileName(entry.name),
          }),
          type: "success",
        });
        // The folder's last file takes the folder with it: list its parent.
        if (deleteEmptiesFolder(pathStack, sorted.length)) {
          updatePathStack((stack) => popPathStackFrom(stack, tappedIn));
        }
        // Awaited: the delete buttons stay disabled until the row is actually
        // gone, so a second tap can't resend the sha we just spent. After the
        // limit the server refuses that sha.
        await waitForReadBack(invalidateLedgerData(client, "file"));
        return undefined;
      } catch (deleteError: unknown) {
        haptics.error();
        // Another file still includes this one: say which, and offer to drop
        // those lines in the same commit (w21/587).
        const includers = removeIncludes
          ? null
          : deleteRefusalIncluders(deleteError, entry.path);
        if (includers) return includers;
        // The file changed elsewhere, so the sha in hand is spent and every
        // retry would send it again: refresh the list and say so, instead of
        // the server's "sha does not match [given: …]" (w21/380).
        const changed = isConflictFailure(deleteError);
        if (changed) {
          await waitForReadBack(invalidateLedgerData(client, "file"));
        }
        const message = changed
          ? t("ledgerDeleteFileChanged")
          : (ledgerWriteFailureMessage(
              deleteError,
              { t },
              undefined,
              "delete",
            ) ?? t("ledgerDeleteFileFailed"));
        toast.showToast({ message, type: "error" });
        return undefined;
      } finally {
        deleteInFlightRef.current = false;
        setDeletingPath(null);
      }
    },
    [
      canWrite,
      client,
      deleteLedgerFile,
      ledgerId,
      pathStack,
      refetch,
      sorted.length,
      t,
      toast,
      updatePathStack,
    ],
  );

  const handleDelete = useCallback(
    (entry: DirEntry) => {
      if (!canWrite || !canDeleteLedgerFile(entry.path)) return;
      Alert.alert(
        t("ledgerDeleteFileTitle"),
        t("ledgerDeleteFileMessage", { name: isolateFileName(entry.name) }),
        [
          { text: t("cancel"), style: "cancel" },
          {
            text: t("ledgerDeleteFileConfirm"),
            style: "destructive",
            onPress: () => {
              void (async () => {
                const includers = await confirmDelete(entry);
                if (!includers) return;
                Alert.alert(
                  t("ledgerDeleteFileTitle"),
                  t("ledgerDeleteFileIncludedMessage", {
                    name: isolateFileName(entry.name),
                    includers: includers.map(isolateFileName).join(", "),
                  }),
                  [
                    { text: t("cancel"), style: "cancel" },
                    {
                      text: t("ledgerDeleteFileRemoveInclude"),
                      style: "destructive",
                      onPress: () => void confirmDelete(entry, true),
                    },
                  ],
                );
              })();
            },
          },
        ],
      );
    },
    [canWrite, confirmDelete, t],
  );

  const handleEntryPress = (entry: DirEntry) => {
    if (entry.type === "dir") {
      places.delete(`${ledgerId}/${entry.path}`);
      updatePathStack((stack) => pushPathStack(stack, entry.path));
    } else if (isOpenableTextEntry(entry)) {
      router.push({
        pathname: guest
          ? "/examples/ledger-file-editor"
          : "/(app)/ledger-file-editor",
        params: { path: routeText(entry.path), ledger: ledgerId },
      });
    }
  };

  const handleBack = () => {
    updatePathStack(popPathStack);
  };

  const breadcrumbLabel = inSubDir ? currentPath : "";
  // The up button names the folder it goes to; the root has no folder name
  // (w21/277).
  const parentFolder = parentDirectory(currentPath).split("/").pop() ?? "";

  return (
    <View style={styles.container}>
      <LedgerDrawerHeader
        title={t("files")}
        action={
          canWrite && {
            accessibilityLabel: t("ledgerCreateFile"),
            onPress: openCreateDialog,
            icon: (
              <Ionicons
                accessibilityElementsHidden
                importantForAccessibility="no"
                name="add-circle-outline"
                size={26}
                color={creating ? theme.black40 : theme.primary}
              />
            ),
            disabled: creating,
          }
        }
      />

      {inSubDir && (
        <View style={styles.breadcrumbRow}>
          <TouchableOpacity
            style={styles.breadcrumbBack}
            onPress={handleBack}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={
              parentFolder
                ? t("ledgerNavigateUpTo", { folder: parentFolder })
                : t("ledgerNavigateUp")
            }
          >
            <Ionicons
              accessibilityElementsHidden
              importantForAccessibility="no"
              name={directionalIcon("chevron-back")}
              size={20}
              color={theme.primary}
            />
          </TouchableOpacity>
          <Text
            key={`breadcrumb-${fontScale}`}
            style={styles.breadcrumbText}
            numberOfLines={1}
            ellipsizeMode="head"
          >
            {isolatePath(breadcrumbLabel)}
          </Text>
        </View>
      )}

      {isFirstLoad ? (
        <SkeletonList />
      ) : (
        <FadeInView fill>
          <FolderList
            key={listKey}
            listRef={listRef}
            places={places}
            placeKey={listKey}
            data={sorted}
            contentContainerStyle={styles.listContent}
            contentInsetAdjustmentBehavior="automatic"
            alwaysBounceVertical
            keyExtractor={(item) => item.path}
            renderItem={({ item, index }) => (
              <View>
                <FileRow
                  entry={item}
                  canWrite={canWrite}
                  deleting={
                    deletingPath !== null || includingPath === item.path
                  }
                  onPress={() => handleEntryPress(item)}
                  onDelete={() => handleDelete(item)}
                />
                {index < sorted.length - 1 && <View style={styles.divider} />}
              </View>
            )}
            ListEmptyComponent={
              <View style={styles.emptyContainer}>
                <Ionicons
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                  name={error ? "cloud-offline-outline" : "folder-open-outline"}
                  size={40}
                  color={error ? theme.error : theme.black40}
                />
                <Text
                  key={`state-title-${fontScale}`}
                  style={error ? styles.errorText : styles.emptyText}
                >
                  {error ? t("ledgerLoadError") : t("ledgerEmpty")}
                </Text>
                <Text key={`state-hint-${fontScale}`} style={styles.stateHint}>
                  {error
                    ? t("ledgerRefreshHint")
                    : t(canWrite ? "ledgerEmptyHint" : "ledgerEmptyHintReader")}
                </Text>
                {!error && canWrite && (
                  <TouchableOpacity
                    style={[
                      styles.emptyAction,
                      creating && styles.rowActionDisabled,
                    ]}
                    activeOpacity={0.7}
                    disabled={creating}
                    onPress={openCreateDialog}
                    accessibilityRole="button"
                    accessibilityLabel={t("ledgerCreateFile")}
                    accessibilityState={{ disabled: creating }}
                  >
                    <Ionicons
                      accessibilityElementsHidden
                      importantForAccessibility="no"
                      name="add"
                      size={18}
                      color={theme.white}
                    />
                    <Text
                      key={`empty-action-${fontScale}`}
                      style={styles.emptyActionText}
                    >
                      {t("ledgerCreateFile")}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            }
            refreshControl={
              <ThemedRefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
              />
            }
          />
        </FadeInView>
      )}

      <TextInputModal
        visible={createLedger === ledgerId}
        title={t("ledgerCreateFileTitle")}
        message={t("ledgerCreateFileMessage")}
        placeholder={t("ledgerCreateFilePlaceholder")}
        confirmButtonText={t("ledgerCreateFile")}
        cancelButtonText={t("cancel")}
        validateInput={validateNewFilename}
        busy={lookingUp}
        toggle={{
          label: t("ledgerCreateFileInclude"),
          value: includeNew,
          onValueChange: setIncludeNew,
        }}
        onConfirm={(input) => void handleCreate(input)}
        onCancel={cancelCreate}
      />
    </View>
  );
}
