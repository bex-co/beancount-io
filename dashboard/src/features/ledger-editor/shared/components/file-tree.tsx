import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useQuery } from "@apollo/client/react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  ChevronRight,
  File,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
} from "lucide-react";
import { GetLedgerDirContentDocument } from "@/graphql/definitions";
import { Button } from "@/common/components/ui/button";
import { Skeleton } from "@/common/components/ui/skeleton";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { useTranslations } from "@/common/hooks/use-translations";
import { isPlainClick } from "@/common/lib/navigation/is-plain-click";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { cn } from "@/common/lib/utils/utils";
import { isMissingDirectory } from "../lib/surviving-directory";
import { compareDirEntries, getFileType } from "../lib/utils";
import {
  ancestorFolders,
  useFileTreeState,
} from "../hooks/use-file-tree-state";
import { ErrorCount } from "./error-count";
import { useErrorCounts } from "../hooks/use-error-counts";
import { useHasFileDraft } from "../hooks/use-file-drafts";

/**
 * A file being created from the tree, as in VS Code: first a name field in
 * its folder, then (Enter) a draft row while the editor holds its text. The
 * Create File page owns this state; the file exists once it is saved.
 */
export interface NewFileState {
  /** The folder it goes in ("" is the ledger's root). */
  dir: string;
  phase: "naming" | "editing";
  name: string;
  onNameChange: (name: string) => void;
  /** Enter: start the draft, if the name is usable. */
  onConfirm: () => void;
  /** Escape: stop naming. */
  onCancel: () => void;
  /** Enter or F2 on the draft row: name it again. */
  onRename: () => void;
  /** Why the name cannot be used yet, under the field. */
  message?: ReactNode;
  invalid?: boolean;
  /** Whether the name can be used, so the draft can begin. */
  canConfirm?: boolean;
  readOnly?: boolean;
  hydrationPending?: boolean;
}

interface FileTreeProps {
  ledgerId: string;
  /** The open file, or the folder shown ("" is the ledger's root). */
  currentPath: string;
  currentType: "file" | "dir";
  /** After a file link is followed (a sheet closes itself here). */
  onNavigate?: (pathname: string) => void;
  newFile?: NewFileState;
}

/** Rows the arrow keys move between; the new file's name field is not one. */
const NAVIGABLE = '[role="treeitem"]:not([data-new-file])';

const ROW = cn(
  "group/row relative flex w-full min-w-0 items-center gap-1.5 rounded-md pe-2 text-start text-base outline-none md:text-sm",
  "h-8 pointer-coarse:h-11",
  "text-foreground/85 hover:bg-accent hover:text-foreground",
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
  "forced-colors:focus-visible:outline-2 forced-colors:focus-visible:-outline-offset-2 forced-colors:focus-visible:outline-[CanvasText]",
);

/** Indent per level, so nested rows line up under their folder's name. */
const indent = (depth: number) => ({ paddingInlineStart: 6 + depth * 16 });

/**
 * The ledger's files as a tree beside the editor (WAI-ARIA navigation
 * treeview): files are links, folders open in place and load their entries
 * when first opened. One row takes Tab; the arrow keys move between rows,
 * Horizontal arrows open and close folders in reading direction, and Home
 * and End jump to the ends.
 * A file that holds ledger errors shows how many, and a closed folder sums
 * the errors inside it, so the way to a problem is visible before it is open.
 */
export function FileTree({
  ledgerId,
  currentPath,
  currentType,
  onNavigate,
  newFile,
}: FileTreeProps) {
  const { t, i18n } = useTranslations();
  const treeRef = useRef<HTMLUListElement>(null);
  const { open, revealed, setOpen, reveal } = useFileTreeState(ledgerId);

  // Arriving at a file (a journal link, a search result) opens the folders
  // on the way to it; the reader's other open folders stay open, and any of
  // them closes again on request. Until the store has opened them (the
  // server's render and hydration), they show open from here.
  const revealPath = currentType === "dir" ? `${currentPath}/x` : currentPath;
  useEffect(() => reveal(revealPath), [reveal, revealPath]);
  const openFolders = useMemo(
    () =>
      revealed === revealPath
        ? open
        : new Set([...open, ...ancestorFolders(revealPath)]),
    [open, revealed, revealPath],
  );

  const errorCounts = useErrorCounts(ledgerId);

  // The current row scrolls into view when the tree mounts or the file
  // changes, without moving the page.
  useEffect(() => {
    const current = treeRef.current?.querySelector<HTMLElement>(
      '[aria-current="page"]',
    );
    current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [currentPath]);

  const items = () =>
    Array.from(treeRef.current?.querySelectorAll<HTMLElement>(NAVIGABLE) ?? []);

  const moveFocus = (to: HTMLElement | undefined) => {
    if (!to) return;
    for (const item of items()) item.tabIndex = item === to ? 0 : -1;
    to.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    // Typing a new file's name is not tree navigation.
    if ((event.target as HTMLElement).closest("input, button")) return;
    const item = (event.target as HTMLElement).closest<HTMLElement>(
      '[role="treeitem"]',
    );
    if (!item) return;
    if (
      item.dataset.draftFile !== undefined &&
      (event.key === "Enter" || event.key === "F2")
    ) {
      event.preventDefault();
      newFile?.onRename();
      return;
    }
    const all = items();
    const index = all.indexOf(item);
    const folder = item.dataset.folder;
    const expanded = item.getAttribute("aria-expanded") === "true";
    const parent = item
      .closest('[role="group"]')
      ?.closest("li")
      ?.querySelector<HTMLElement>(':scope > [role="treeitem"]');
    const rtl = i18n.dir() === "rtl";
    switch (event.key) {
      case "ArrowDown":
        moveFocus(all[index + 1]);
        break;
      case "ArrowUp":
        moveFocus(all[index - 1]);
        break;
      case "Home":
        moveFocus(all[0]);
        break;
      case "End":
        moveFocus(all.at(-1));
        break;
      case rtl ? "ArrowLeft" : "ArrowRight":
        if (folder === undefined) return;
        if (!expanded) setOpen(folder, true);
        else moveFocus(all[index + 1]);
        break;
      case rtl ? "ArrowRight" : "ArrowLeft":
        if (folder !== undefined && expanded) setOpen(folder, false);
        else moveFocus(parent ?? undefined);
        break;
      case "Enter":
      case " ":
        if (folder === undefined) {
          if (event.key === " ") item.click();
          else return; // A link follows itself.
        } else {
          setOpen(folder, !expanded);
        }
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  // Exactly one row takes Tab: the focused row, else the current file or
  // folder, else the one that had it, else the first. Folders load on their
  // own, so each one re-runs this after it renders its rows.
  const syncTabStop = useCallback(() => {
    const all = Array.from(
      treeRef.current?.querySelectorAll<HTMLElement>(NAVIGABLE) ?? [],
    );
    const target =
      all.find((item) => item === document.activeElement) ??
      all.find((item) => item.getAttribute("aria-current") === "page") ??
      all.find((item) => item.tabIndex === 0) ??
      all[0];
    for (const item of all) item.tabIndex = item === target ? 0 : -1;
  }, []);

  return (
    <ul
      ref={treeRef}
      role="tree"
      aria-label={t("ledgerEditor.files")}
      onKeyDown={handleKeyDown}
      className="flex flex-col gap-px p-1.5"
    >
      <FolderEntries
        ledgerId={ledgerId}
        dirPath=""
        depth={0}
        currentPath={currentType === "file" ? currentPath : null}
        currentDir={currentType === "dir" ? currentPath : null}
        openFolders={openFolders}
        onToggle={setOpen}
        errorCounts={errorCounts}
        onNavigate={onNavigate}
        onRendered={syncTabStop}
        newFile={newFile}
      />
    </ul>
  );
}

interface FolderEntriesProps {
  ledgerId: string;
  dirPath: string;
  depth: number;
  currentPath: string | null;
  currentDir: string | null;
  openFolders: ReadonlySet<string>;
  onToggle: (folder: string, open: boolean) => void;
  errorCounts: ReadonlyMap<string, number>;
  onNavigate?: (pathname: string) => void;
  onRendered: () => void;
  newFile?: NewFileState;
  /** Whether the listing that names this folder has yet to be read again. */
  listingIsOld?: boolean;
}

function FolderEntries(props: FolderEntriesProps) {
  const { ledgerId, dirPath, depth, onRendered, newFile, listingIsOld } = props;
  const { t } = useTranslations();
  const { data, loading, error, refetch } = useQuery(
    GetLedgerDirContentDocument,
    {
      variables: { ledgerId, dirPath: dirPath || null },
      fetchPolicy: "cache-first",
    },
  );
  // Deleted or renamed elsewhere: reading it again cannot help. Its row leaves
  // with its parent's new listing.
  const gone = dirPath !== "" && isMissingDirectory(error);
  const entries = gone ? undefined : data?.getLedgerDirContent;
  // A failed refresh keeps the rows.
  useRefreshFailedToast(entries ? error : undefined, () => void refetch(), {
    reading: loading && Boolean(entries),
  });
  // A new listing that still names it says that it is back.
  const readIfGone = useEffectEvent(() => {
    if (gone) void refetch();
  });
  useEffect(() => {
    if (!listingIsOld) readIfGone();
  }, [listingIsOld]);
  const sorted = useMemo(
    () => (entries ? [...entries].sort(compareDirEntries) : []),
    [entries],
  );
  useEffect(() => onRendered());

  // A file being created leads its folder's rows. When its folder is not in
  // the tree (a new folder, or one not read yet), it leads the deepest folder
  // that is, after the rest of the path, so the name field is never missing.
  const below =
    newFile && dirPath && newFile.dir.startsWith(`${dirPath}/`)
      ? newFile.dir.slice(dirPath.length + 1)
      : newFile && !dirPath && newFile.dir
        ? newFile.dir
        : null;
  const next = below?.split("/")[0];
  const placed =
    newFile && newFile.dir === dirPath
      ? ""
      : below !== null &&
          (!entries ||
            !entries.some(
              (entry) => entry.type === "dir" && entry.name === next,
            ))
        ? below
        : null;
  const newRow = newFile && placed !== null && (
    <NewFileRow
      key="new-file"
      depth={depth}
      newFile={newFile}
      folderPrefix={placed || undefined}
    />
  );

  if (!entries && loading) {
    return (
      <>
        {newRow}
        <li role="none" aria-hidden="true" className="flex flex-col gap-px">
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              className="flex h-8 items-center"
              style={indent(depth)}
            >
              <Skeleton className="ms-5 h-3.5 w-28" />
            </div>
          ))}
        </li>
      </>
    );
  }
  if (!entries) {
    return (
      <>
        {newRow}
        <li role="none" style={indent(depth)} className="py-1 pe-2">
          <p
            role={error ? "alert" : undefined}
            className="ms-5 text-xs wrap-anywhere text-muted-foreground"
          >
            {gone
              ? t("ledgerEditor.folderNotFound", { path: dirPath })
              : t("ledgerEditor.failedToLoadDirectory")}
          </p>
          {!gone && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="ms-5 h-6 px-0"
              onClick={() => void refetch()}
            >
              {t("common.tryAgain")}
            </Button>
          )}
        </li>
      </>
    );
  }
  if (sorted.length === 0) {
    return (
      newRow ?? (
        <li role="none" style={indent(depth)} className="py-1.5">
          <p className="ms-5 text-xs text-muted-foreground">
            {t("ledgerEditor.thisDirectoryIsEmpty")}
          </p>
        </li>
      )
    );
  }
  return [
    newRow,
    ...sorted.map((entry) =>
      entry.type === "dir" ? (
        <FolderRow
          key={entry.path}
          {...props}
          name={entry.name}
          path={entry.path}
          listingIsOld={loading || Boolean(error)}
        />
      ) : (
        <FileRow
          key={entry.path}
          {...props}
          name={entry.name}
          path={entry.path}
        />
      ),
    ),
  ];
}

/** Whether an element is laid out (a CSS-hidden tree's field is not). */
function isRendered(element: HTMLElement): boolean {
  for (
    let node: HTMLElement | null = element;
    node;
    node = node.parentElement
  ) {
    if (getComputedStyle(node).display === "none") return false;
  }
  return true;
}

/**
 * While the tree reads the folders on a new file's path, its name field moves
 * one folder deeper with each listing, and each move is a new field. The name
 * moves with it (it is the page's state); this carries the caret across.
 */
let movedField: {
  value: string;
  start: number | null;
  end: number | null;
} | null = null;

/**
 * The new file in its folder: a name field until Enter, then the draft row
 * (in italics, marked unsaved) that Enter or F2 names again.
 */
export function NewFileRow({
  depth,
  newFile,
  folderPrefix,
}: {
  depth: number;
  newFile: NewFileState;
  /** The folders on its path that the tree does not show yet. */
  folderPrefix?: string;
}) {
  const { t } = useTranslations();
  const inputRef = useRef<HTMLInputElement>(null);
  const messageId = useId();
  const naming = newFile.phase === "naming";

  // Only the tree on screen takes the focus: below 1024px the one beside
  // the editor is hidden and the sheet's is shown. Starting to name selects
  // the name, so typing replaces it; a field that only moved keeps its caret.
  // A layout effect: its cleanup runs while the field is still in the page.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!naming || !input) return;
    const moved = movedField?.value === input.value ? movedField : null;
    movedField = null;
    if (isRendered(input)) {
      input.focus();
      if (moved) input.setSelectionRange(moved.start, moved.end);
      else input.select();
    }
    return () => {
      if (document.activeElement !== input) return;
      movedField = {
        value: input.value,
        start: input.selectionStart,
        end: input.selectionEnd,
      };
      // A move mounts the next field in this same commit; anything later
      // starts afresh.
      queueMicrotask(() => {
        movedField = null;
      });
    };
  }, [naming]);

  if (naming) {
    return (
      <li role="none">
        <div
          role="treeitem"
          data-new-file=""
          aria-label={t("ledgerEditor.nameYourFile")}
          className={cn(ROW, "bg-accent hover:bg-accent")}
          style={indent(depth)}
        >
          <span
            aria-hidden="true"
            className="size-3.5 shrink-0 pointer-coarse:hidden"
          />
          <FileText
            aria-hidden="true"
            className="size-4 shrink-0 text-foreground"
          />
          {folderPrefix && (
            <span
              dir="auto"
              className="max-w-[45%] shrink-0 truncate text-muted-foreground"
            >
              {folderPrefix} /
            </span>
          )}
          <input
            ref={inputRef}
            data-new-file-name=""
            // A path reads left to right on any page; the placeholder is a
            // sentence and keeps the page's direction.
            dir={newFile.name ? "ltr" : undefined}
            // Server-rendered with the page, so typing starts here once it
            // is ready (w4/1100); read-only until then.
            autoFocus
            value={newFile.name}
            readOnly={newFile.readOnly}
            onChange={(event) => newFile.onNameChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                newFile.onConfirm();
              } else if (event.key === "Escape") {
                event.preventDefault();
                newFile.onCancel();
              }
            }}
            placeholder={t("ledgerEditor.nameYourFile")}
            aria-label={t("ledgerEditor.nameYourFile")}
            aria-busy={newFile.hydrationPending || undefined}
            aria-invalid={newFile.invalid || undefined}
            aria-describedby={newFile.message ? messageId : undefined}
            autoComplete="off"
            spellCheck={false}
            className="h-6 min-w-0 flex-1 rounded-sm border border-ring bg-background px-1.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40 rtl:text-right pointer-coarse:h-9 pointer-coarse:text-base aria-busy:cursor-wait aria-busy:opacity-50 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/30"
          />
          {/* Enter's visible twin. Touch has it in words under the field,
              which keeps the row's width for the name. */}
          <button
            type="button"
            onClick={newFile.onConfirm}
            disabled={!newFile.canConfirm}
            aria-label={t("common.next")}
            title={t("common.next")}
            className="-me-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm bg-primary text-primary-foreground outline-none hover:bg-[color-mix(in_oklab,var(--primary)_90%,black)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-default disabled:bg-muted disabled:text-muted-foreground pointer-coarse:hidden"
          >
            <ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" />
          </button>
        </div>
        {newFile.message && (
          <div
            id={messageId}
            className="mt-0.5 mb-1 me-2 rounded-sm border border-destructive/30 bg-destructive/5 px-2 py-1 text-base text-foreground md:text-sm dark:bg-destructive/10"
            style={{ marginInlineStart: 6 + depth * 16 + 22 }}
          >
            {newFile.message}
          </div>
        )}
        <div className="hidden py-1 ps-2 pe-2 pointer-coarse:block">
          <Button
            type="button"
            className="h-11 w-full"
            disabled={!newFile.canConfirm}
            onClick={newFile.onConfirm}
          >
            {t("common.next")}
            <ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" />
          </Button>
        </div>
      </li>
    );
  }
  return (
    <li role="none">
      <div
        role="treeitem"
        data-draft-file=""
        aria-current="page"
        tabIndex={-1}
        title={t("ledgerEditor.unsavedChanges")}
        onDoubleClick={newFile.onRename}
        className={cn(
          ROW,
          "cursor-default bg-accent font-medium text-foreground before:absolute before:inset-y-1.5 before:start-0 before:w-0.5 before:rounded-full before:bg-primary",
        )}
        style={indent(depth)}
      >
        <span aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="relative flex shrink-0">
          <FileText aria-hidden="true" className="size-4 shrink-0" />
          <span
            aria-hidden="true"
            className="absolute -end-1 -top-1 size-2 rounded-full bg-amber-500 ring-2 ring-background"
          />
        </span>
        <span dir="auto" className="min-w-0 truncate italic">
          {folderPrefix ? `${folderPrefix}/${newFile.name}` : newFile.name}
        </span>
        <span className="sr-only">
          {", "}
          {t("ledgerEditor.unsavedChanges")}
        </span>
      </div>
    </li>
  );
}

function FolderRow({
  name,
  path,
  depth,
  openFolders,
  onToggle,
  errorCounts,
  currentDir,
  ...rest
}: FolderEntriesProps & { name: string; path: string }) {
  const isOpen = openFolders.has(path);
  const errors = errorCounts.get(`${path}/`) ?? 0;
  const Icon = isOpen ? FolderOpen : Folder;
  return (
    <li role="none">
      <div
        role="treeitem"
        aria-expanded={isOpen}
        aria-current={currentDir === path ? "page" : undefined}
        tabIndex={-1}
        data-folder={path}
        onClick={() => onToggle(path, !isOpen)}
        className={cn(
          ROW,
          "cursor-pointer select-none",
          currentDir === path && "bg-accent font-medium text-foreground",
        )}
        style={indent(depth)}
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
            // Open points down in either direction. A mirror under the turn
            // would point up (CSS scales before it rotates).
            isOpen ? "rotate-90" : "rtl:rotate-180",
          )}
        />
        <Icon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span dir="auto" className="min-w-0 truncate">
          {name}
        </span>
        {!isOpen && <ErrorCount count={errors} />}
      </div>
      {isOpen && (
        <ul role="group" className="flex flex-col gap-px">
          <FolderEntries
            {...rest}
            dirPath={path}
            depth={depth + 1}
            openFolders={openFolders}
            onToggle={onToggle}
            errorCounts={errorCounts}
            currentDir={currentDir}
          />
        </ul>
      )}
    </li>
  );
}

function FileRow({
  ledgerId,
  name,
  path,
  depth,
  currentPath,
  errorCounts,
  onNavigate,
}: FolderEntriesProps & { name: string; path: string }) {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = decodeLedgerId(ledgerId);
  const isCurrent = currentPath === path;
  // The editor marks a file it holds unsaved edits to.
  const dirty = useHasFileDraft(ledgerId, path);
  const type = getFileType(name);
  const Icon =
    type === "image" ? FileImage : type === "unknown" ? File : FileText;
  return (
    <li role="none">
      <Link
        role="treeitem"
        tabIndex={-1}
        to="/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$"
        params={{ ledgerOwner, ledgerName, branch: "main", _splat: path }}
        aria-current={isCurrent ? "page" : undefined}
        onClick={(event) => {
          if (isPlainClick(event)) onNavigate?.(event.currentTarget.pathname);
        }}
        className={cn(
          ROW,
          isCurrent &&
            "bg-accent font-medium text-foreground before:absolute before:inset-y-1.5 before:start-0 before:w-0.5 before:rounded-full before:bg-primary",
        )}
        // Files sit under their folder's name, past the chevron's column.
        style={indent(depth)}
      >
        <span aria-hidden="true" className="size-3.5 shrink-0" />
        {/* A draft marks the file's icon, costing the name no width. */}
        <span className="relative flex shrink-0">
          <Icon
            aria-hidden="true"
            className={cn(
              "size-4 shrink-0",
              isCurrent ? "text-foreground" : "text-muted-foreground",
            )}
          />
          {dirty && (
            <span
              aria-hidden="true"
              title={t("ledgerEditor.unsavedChanges")}
              className="absolute -end-1 -top-1 size-2 rounded-full bg-amber-500 ring-2 ring-background"
            />
          )}
        </span>
        <span dir="auto" className="min-w-0 truncate">
          {name}
        </span>
        {dirty && (
          <span className="sr-only">
            {", "}
            {t("ledgerEditor.unsavedChanges")}
          </span>
        )}
        <ErrorCount count={errorCounts.get(path) ?? 0} />
      </Link>
    </li>
  );
}
