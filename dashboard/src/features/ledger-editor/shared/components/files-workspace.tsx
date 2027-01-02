import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Link,
  trimPathRight,
  useRouter,
  useRouterState,
  type AnyRouter,
} from "@tanstack/react-router";
import { FilePlus, FolderTree, Plus, Upload } from "lucide-react";
import { LedgerPage } from "@/common/components/ledger-page";
import { LedgerWritePermission } from "@/common/components/ledger-permission/write";
import { Button } from "@/common/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/common/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/common/components/ui/tooltip";
import { useTranslations } from "@/common/hooks/use-translations";
import { isPlainClick } from "@/common/lib/navigation/is-plain-click";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { cn } from "@/common/lib/utils/utils";
import { getParentPath } from "../lib/utils";
import { FileDraftGuard } from "./file-draft-guard";
import { FileTree, type NewFileState } from "./file-tree";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { registerProtectedDraft } from "@/common/lib/auth/draft-session";
import { destinationMatch } from "@/common/lib/router/destination-match";
import { isInFilesWorkspace } from "@/common/lib/router/files-workspace-path";
import { useIsMobile } from "@/common/hooks/use-mobile";
import { useHydrated } from "@/common/hooks/use-hydrated";
import { useHasUnsavedFiles } from "../hooks/use-file-drafts";
import {
  FilesWorkspaceContext,
  type FilesWorkspaceScope,
} from "../hooks/use-files-workspace";

type WorkspaceScope = FilesWorkspaceScope;
const WorkspaceContext = FilesWorkspaceContext;

/** The tree sheet below 1024px, and a file being created in the tree. */
const TreeSheetContext = createContext<{
  router: AnyRouter;
  pathname: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  newFile?: NewFileState;
  /**
   * Whether the sheet is closing because the new file's draft has begun;
   * answered once.
   */
  takeStartedDraft: () => boolean;
} | null>(null);

interface PaneFocusRequest {
  from: string;
  to: string;
}

// The source pane and its sheet can unmount before the destination mounts.
// Keep the handoff with the router so it survives either order.
const pendingFileFocus = new WeakMap<AnyRouter, PaneFocusRequest>();
const mountedFileTargets = new WeakMap<
  AnyRouter,
  { pathname: string; element: HTMLElement }
>();

function focusDestinationPane(router: AnyRouter) {
  const request = pendingFileFocus.get(router);
  const target = mountedFileTargets.get(router);
  if (!request || !target) return;
  if (target.pathname === request.from && target.pathname !== request.to)
    return;
  pendingFileFocus.delete(router);
  if (
    target.pathname === request.to &&
    !document.activeElement?.closest('[data-slot="editor-frame"]')
  ) {
    target.element.focus({ preventScroll: true });
  }
}

function usePaneFocusTarget(
  ref: RefObject<HTMLElement | null>,
  enabled = true,
) {
  const sheet = useContext(TreeSheetContext);
  const router = sheet?.router;
  const pathname = sheet?.pathname;
  const hydrated = useHydrated();
  useLayoutEffect(() => {
    const element = ref.current;
    if (!router || !hydrated || !enabled || !element || !pathname) return;
    const target = { pathname, element };
    mountedFileTargets.set(router, target);
    focusDestinationPane(router);
    return () => {
      if (mountedFileTargets.get(router) === target)
        mountedFileTargets.delete(router);
    };
  }, [enabled, hydrated, pathname, ref, router]);
  return hydrated;
}

/**
 * The Files workspace: the ledger's file tree beside the folder or file
 * being worked on, in one frame. From 1024px the tree stays open beside the
 * pane (the sidebar rests as its rail, `LedgerLayout`); narrower, the file
 * pane's header opens it as a sheet. The layout keeps this mounted while
 * another file of the same ledger loads, so the pane says it is loading
 * instead of the whole page blanking.
 */
export function FilesWorkspace({
  ledgerId,
  currentPath,
  currentType,
  newFile,
  children,
}: WorkspaceScope & {
  /** A new file being named in, or drafted from, the tree (Create File). */
  newFile?: NewFileState;
  children: ReactNode;
}) {
  const { t } = useTranslations();
  const router = useRouter();
  // A pending navigation changes the URL before the destination pane mounts.
  const pathname = useRouterState({
    select: (state) =>
      trimPathRight(state.matches.at(-1)?.pathname ?? state.location.pathname),
  });
  // A new file is named in the tree, as in VS Code. Below 1024px the tree is
  // a sheet: it opens for the name and closes once the draft begins.
  const narrow = useIsMobile(1024);
  const phase = newFile?.phase;
  const [sheetOpen, setSheetOpen] = useState(
    () => phase === "naming" && narrow,
  );
  // Adjusted while rendering, as the phase or the width changes.
  const [seen, setSeen] = useState({ phase, narrow });
  if (seen.phase !== phase || seen.narrow !== narrow) {
    setSeen({ phase, narrow });
    if (phase === "naming" && narrow) setSheetOpen(true);
    else if (seen.phase === "naming" && phase !== "naming") {
      setSheetOpen(false);
    }
  }
  const startedDraft = useRef(false);
  const lastPhase = useRef(phase);
  useEffect(() => {
    startedDraft.current =
      lastPhase.current === "naming" && phase === "editing";
    lastPhase.current = phase;
  }, [phase]);
  const takeStartedDraft = () => {
    const started = startedDraft.current;
    startedDraft.current = false;
    return started;
  };
  const hasUnsavedFiles = useHasUnsavedFiles(ledgerId);
  // Wherever `FileDraftGuard` does not ask, the files' drafts go along.
  useLayoutEffect(() => {
    if (!hasUnsavedFiles) return;
    return registerProtectedDraft((next) => isInFilesWorkspace(next, ledgerId));
  }, [hasUnsavedFiles, ledgerId]);
  const pending = useRouterState({
    select: (state) => {
      if (!state.isLoading) return false;
      const next = destinationMatch(router, state.location)?.pathname;
      return next !== undefined && next !== state.matches.at(-1)?.pathname;
    },
  });

  return (
    <WorkspaceContext.Provider value={{ ledgerId, currentPath, currentType }}>
      <TreeSheetContext.Provider
        value={{
          router,
          pathname,
          open: sheetOpen,
          setOpen: setSheetOpen,
          newFile,
          takeStartedDraft,
        }}
      >
        <LedgerPage variant="workspace">
          {/* On a phone the workspace is the screen: it gives the page gutter
            back, so the file's name and a ledger line get its width. */}
          <div className="grid h-full min-h-0 min-w-0 grid-cols-1 overflow-hidden rounded-lg border bg-background max-sm:-m-4 max-sm:h-[calc(100%+2rem)] max-sm:rounded-none max-sm:border-0 lg:grid-cols-[15rem_minmax(0,1fr)] 2xl:grid-cols-[17rem_minmax(0,1fr)]">
            <div className="hidden min-h-0 min-w-0 flex-col border-e lg:flex">
              <FileTreeHeader />
              <nav
                aria-label={t("ledgerEditor.files")}
                tabIndex={-1}
                className="min-h-0 flex-1 overflow-y-auto outline-none"
              >
                <FileTree
                  ledgerId={ledgerId}
                  currentPath={currentPath}
                  currentType={currentType}
                  newFile={newFile}
                />
              </nav>
            </div>
            <section
              aria-busy={pending || undefined}
              className="relative flex min-h-0 min-w-0 flex-col"
            >
              {pending && (
                <div
                  aria-hidden="true"
                  className="absolute inset-x-0 top-0 z-20 h-0.5 bg-primary motion-safe:animate-pulse"
                />
              )}
              {/* Any file's draft keeps the page open when the session ends,
                  not only the open file's. A new file's draft brings its
                  own notice. */}
              {hasUnsavedFiles && phase !== "editing" && (
                <div className="shrink-0 px-3 pt-3 empty:hidden">
                  <DraftSessionNotice />
                </div>
              )}
              {children}
            </section>
          </div>
        </LedgerPage>
        <FileDraftGuard ledgerId={ledgerId} />
      </TreeSheetContext.Provider>
    </WorkspaceContext.Provider>
  );
}

/** The folder new files and uploads go to: the shown folder or the file's. */
function targetFolder(scope: WorkspaceScope): string {
  return scope.currentType === "dir"
    ? scope.currentPath
    : getParentPath(scope.currentPath);
}

/** The tree's title row: back to the ledger's root, new file, upload. */
function FileTreeHeader({
  inSheet = false,
  onNavigate,
}: {
  inSheet?: boolean;
  onNavigate?: (pathname: string) => void;
}) {
  const scope = useContext(WorkspaceContext);
  const { t } = useTranslations();
  if (!scope) return null;
  const { ledgerOwner, ledgerName } = decodeLedgerId(scope.ledgerId);
  const folder = targetFolder(scope);
  const followLink = (event: MouseEvent<HTMLAnchorElement>) => {
    if (isPlainClick(event)) onNavigate?.(event.currentTarget.pathname);
  };
  const action = (label: string, link: ReactNode) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          asChild
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground hover:text-foreground pointer-coarse:size-11"
        >
          {link}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );

  return (
    <div
      className={cn(
        // As tall as the pane's title row beside it, whose controls grow for
        // touch, so their rules meet.
        "flex h-12 shrink-0 items-center gap-0.5 border-b ps-3 pe-1.5 pointer-coarse:h-[3.5625rem]",
        inSheet && "pe-12",
      )}
    >
      <Link
        to="/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$"
        params={{ ledgerOwner, ledgerName, branch: "main", _splat: "" }}
        onClick={onNavigate ? followLink : undefined}
        className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md text-sm font-semibold text-foreground outline-none hover:underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <FolderTree
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span dir="auto" translate="no" className="truncate">
          {ledgerName}
        </span>
      </Link>
      {/* A folder's own pane leads with Create File and Upload; beside a
          file the tree header carries them. */}
      {(scope.currentType === "file" || inSheet) && (
        <LedgerWritePermission>
          {action(
            t("ledgerEditor.createFile"),
            <Link
              to="/ledger/$ledgerOwner/$ledgerName/files/new/$branch/$"
              params={{
                ledgerOwner,
                ledgerName,
                branch: "main",
                _splat: folder,
              }}
              aria-label={t("ledgerEditor.createFile")}
            >
              <Plus aria-hidden="true" className="size-4" />
            </Link>,
          )}
          {action(
            t("ledgerEditor.uploadFiles"),
            <Link
              to="/ledger/$ledgerOwner/$ledgerName/files/upload/$branch/$"
              params={{
                ledgerOwner,
                ledgerName,
                branch: "main",
                _splat: folder,
              }}
              search={{}}
              aria-label={t("ledgerEditor.uploadFiles")}
              onClick={onNavigate ? followLink : undefined}
            >
              <Upload aria-hidden="true" className="size-4" />
            </Link>,
          )}
        </LedgerWritePermission>
      )}
    </div>
  );
}

/**
 * Below 1024px the tree is not on screen: this opens it as a sheet from the
 * start edge. Nothing outside the Files workspace renders it.
 */
function FilesTreeButton() {
  const scope = useContext(WorkspaceContext);
  const sheetState = useContext(TreeSheetContext);
  const router = sheetState?.router;
  const { t } = useTranslations();
  const [localOpen, setLocalOpen] = useState(false);
  const open = sheetState ? sheetState.open : localOpen;
  const setOpen = sheetState ? sheetState.setOpen : setLocalOpen;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hydrated = usePaneFocusTarget(triggerRef);
  const selectedPane = useRef<PaneFocusRequest | null>(null);
  const followFromSheet = (pathname: string) => {
    if (sheetState) {
      selectedPane.current = {
        from: sheetState.pathname,
        to: trimPathRight(pathname),
      };
    }
    setOpen(false);
  };
  if (!scope) return null;
  return (
    <Sheet
      open={open}
      closeOnBack={sheetState?.newFile?.phase !== "naming"}
      onOpenChange={(open) => {
        if (open && router) pendingFileFocus.delete(router);
        setOpen(open);
      }}
    >
      <SheetTrigger asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 text-muted-foreground hover:text-foreground lg:hidden pointer-coarse:size-11"
          aria-label={t("ledgerEditor.files")}
          disabled={!hydrated}
        >
          <FolderTree aria-hidden="true" className="size-4" />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="left"
        aria-describedby={undefined}
        className="w-[min(85vw,20rem)] gap-0 p-0 sm:max-w-[20rem]"
        onCloseAutoFocus={(event) => {
          // A confirmed name goes on in its draft, not back to this button.
          // An editor still loading takes focus itself once it is ready.
          if (sheetState?.takeStartedDraft()) {
            event.preventDefault();
            document
              .querySelector<HTMLElement>(
                '[data-slot="new-file-editor"] :is(textarea, .native-edit-context)',
              )
              ?.focus();
            return;
          }
          const request = selectedPane.current;
          if (!router || !request) return;
          selectedPane.current = null;
          event.preventDefault();
          pendingFileFocus.set(router, request);
          focusDestinationPane(router);
          // A slow load can leave this pane in place while the sheet closes.
          // Keep a focus target until the destination pane's header renders.
          if (document.activeElement === document.body) {
            triggerRef.current?.focus({ preventScroll: true });
          }
        }}
        onOpenAutoFocus={(event) => {
          const sheet = event.currentTarget;
          if (!(sheet instanceof HTMLElement)) return;
          // A new file's name field first, then the open file or folder.
          const nameField = sheet.querySelector<HTMLElement>(
            "input[data-new-file-name]",
          );
          if (nameField) {
            event.preventDefault();
            nameField.focus({ preventScroll: true });
            nameField.scrollIntoView({ block: "nearest" });
            return;
          }
          const row =
            sheet.querySelector<HTMLElement>(
              '[role="treeitem"][aria-current="page"]',
            ) ?? sheet.querySelector<HTMLElement>('[role="treeitem"]');
          if (!row) return;
          event.preventDefault();
          row.focus({ preventScroll: true });
          row.scrollIntoView({ block: "nearest" });
        }}
      >
        {sheetState?.newFile?.phase === "naming" ? (
          // The sheet covers the page, so it says what it is for and how to
          // go on, in place of its own new-file and upload links.
          <div className="flex shrink-0 flex-col gap-1 border-b py-3 ps-3 pe-12">
            <SheetTitle className="text-base font-semibold">
              {t("ledgerEditor.createFile")}
            </SheetTitle>
            <p className="text-base text-muted-foreground md:text-sm">
              {t("ledgerEditor.nameNewFileHint")}
            </p>
          </div>
        ) : (
          <>
            <SheetHeader className="sr-only">
              <SheetTitle>{t("ledgerEditor.files")}</SheetTitle>
            </SheetHeader>
            <FileTreeHeader inSheet onNavigate={followFromSheet} />
          </>
        )}
        <nav
          aria-label={t("ledgerEditor.files")}
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto outline-none"
        >
          <FileTree
            ledgerId={scope.ledgerId}
            currentPath={scope.currentPath}
            currentType={scope.currentType}
            newFile={sheetState?.newFile}
            onNavigate={followFromSheet}
          />
        </nav>
      </SheetContent>
    </Sheet>
  );
}

/**
 * Below 1024px a new file is named in the tree's sheet. This opens it again
 * once it has been closed.
 */
export function NameFileButton() {
  const hydrated = useHydrated();
  const sheetState = useContext(TreeSheetContext);
  const { t } = useTranslations();
  return (
    <Button
      type="button"
      className="pointer-coarse:min-h-11 lg:hidden"
      onClick={() => sheetState?.setOpen(true)}
      disabled={!hydrated}
    >
      <FilePlus aria-hidden="true" className="size-4" />
      {t("ledgerEditor.nameYourFile")}
    </Button>
  );
}

/**
 * A file or folder pane's title row: the tree button where the tree is not
 * on screen, the page's one heading, and the pane's actions.
 */
export function FilePaneHeader({
  title,
  actions,
  treeButton = true,
  heading = true,
  folder: shownFolder,
  className,
}: {
  title: ReactNode;
  actions?: ReactNode;
  /**
   * The title is the page's h1, unless the pane's body says what happened
   * (a missing file) and carries the h1 itself.
   */
  heading?: boolean;
  /** The folder a page works in, when its title does not say it. */
  folder?: string;
  /** A folder pane lists its own entries, so it needs no tree button. */
  treeButton?: boolean;
  className?: string;
}) {
  const scope = useContext(WorkspaceContext);
  // Where the tree (and its ledger title) is off screen, the row names the
  // ledger above the title, and on a phone, where the title is the file's
  // name alone, the folder too.
  const ledgerName = scope ? decodeLedgerId(scope.ledgerId).ledgerName : null;
  // A new file's folder is where Create File will put it.
  const newFile = useContext(TreeSheetContext)?.newFile;
  const folder =
    shownFolder !== undefined
      ? shownFolder
      : scope?.currentType === "file"
        ? getParentPath(scope.currentPath)
        : newFile
          ? getParentPath([newFile.dir, newFile.name].filter(Boolean).join("/"))
          : "";
  const Title = heading ? "h1" : "div";
  const titleRef = useRef<HTMLElement>(null);
  const focusTitle = heading && !treeButton;
  usePaneFocusTarget(titleRef, focusTitle);
  return (
    <div
      className={cn(
        // Its actions shorten by the pane's width (`@container`), which the
        // tree and sidebar make much less than the screen's.
        "@container/pane flex min-h-12 shrink-0 items-center gap-1 border-b py-1.5 sm:gap-2 sm:px-3 pointer-coarse:min-h-[3.5625rem]",
        // The tree button's own padding stands in for the gutter on a phone;
        // without it the title keeps the list's 12px edge.
        treeButton ? "px-1.5" : "px-3",
        className,
      )}
    >
      {treeButton && <FilesTreeButton />}
      <div className="min-w-0 flex-1">
        {ledgerName && (
          <div className="flex min-w-0 items-center gap-1 text-xs leading-4 text-muted-foreground lg:hidden">
            <span dir="auto" translate="no" className="truncate">
              {ledgerName}
            </span>
            {folder && (
              <span
                dir="auto"
                className={cn(
                  "min-w-0 shrink truncate",
                  // A wide pane's title has the folders itself.
                  shownFolder === undefined && "@2xl/pane:hidden",
                )}
              >
                {"/ "}
                {folder.split("/").join(" / ")}
              </span>
            )}
          </div>
        )}
        <Title
          ref={
            focusTitle
              ? (element) => {
                  titleRef.current = element;
                }
              : undefined
          }
          tabIndex={focusTitle ? -1 : undefined}
          className="min-w-0 text-base font-semibold"
        >
          {title}
        </Title>
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}
