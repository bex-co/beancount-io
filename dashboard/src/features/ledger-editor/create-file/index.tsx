import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  Link,
  useBlocker,
  useHydrated,
  useNavigate,
  useParams,
} from "@tanstack/react-router";
import { isLanguageOnlyTransition } from "@/common/lib/router/language-only-transition";
import { useApolloClient, useMutation } from "@apollo/client/react";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import { useWriteOutcome } from "@/common/hooks/use-write-outcome";
import { useRefreshDirectory } from "@/features/ledger-editor/shared/hooks/use-refresh-directory";
import { Button } from "@/common/components/ui/button";
import { Label } from "@/common/components/ui/label";
import { Switch } from "@/common/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import { useMediaQuery } from "@/common/hooks/use-media-query";
import { MonacoEditor as Editor } from "@/common/components/monaco-editor";
import { FilePlus } from "lucide-react";
import type * as monaco from "monaco-editor";
import { CreateLedgerFileDocument } from "@/graphql/definitions";
import { attachBeancountSuggestions } from "@/common/lib/editor/monaco-beancount-completion";
import { registerBeancountLanguage } from "@/common/lib/editor/monaco-beancount-language-vscode";
import { useBeancountEditorTheme } from "@/common/lib/editor/beancount-editor-theme";
import { createLedgerId, base64Encode } from "@/common/lib/utils/encode";
import { cn } from "@/common/lib/utils/utils";
import { useTranslations } from "@/common/hooks/use-translations";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { matchesShortcutLetter } from "@/common/lib/keyboard/matches-shortcut-letter";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { toast } from "sonner";
import { getFileLanguage } from "@/features/ledger-editor/shared/lib/utils";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import { WriteAccessRequired } from "@/features/ledger-editor/shared/components/write-access-required";
import { FolderNamesStatus } from "@/features/ledger-editor/shared/components/folder-names-status";
import { LedgerFileLoadWarning } from "../shared/components/ledger-file-load-warning";
import {
  FilePaneHeader,
  FilesWorkspace,
  NameFileButton,
} from "../shared/components/files-workspace";
import LedgerFileBreadcrumb from "../shared/components/ledger-file-breadcrumb";
import { useBeancountSuggestions } from "@/features/ledger-editor/shared/hooks/use-beancount-suggestions";
import {
  EditorKeyboardHint,
  EditorSaveShortcutHint,
} from "@/features/ledger-editor/shared/components/editor-keyboard-hint";
import { useEditorKeyboardExit } from "@/features/ledger-editor/shared/hooks/use-editor-keyboard-exit";
import { useFileEditorOptions } from "@/features/ledger-editor/shared/hooks/use-file-editor-options";
import { useFolderNames } from "@/features/ledger-editor/shared/hooks/use-folder-names";
import { useIsMac } from "../file-editor/hooks/use-platform";
import { createFileNameIssue } from "./validate-create-file-name";
import {
  canIncludeNewFile,
  ENTRY_POINT,
  includeNewFile,
  isFileIncluded,
} from "./include-new-file";
import { recoverCreatedFile } from "./recover-created-file";
import { FileWriteUnconfirmedError } from "../shared/lib/file-write";
import { FileNameTakenError } from "../shared/lib/find-created-file";
import {
  filePathIssueMessage,
  filePathRefusalMessage,
} from "../shared/lib/file-path-issue";
import {
  existingNameFor,
  portableTwinOf,
} from "../shared/lib/portable-path-key";

/**
 * Create File, VS Code style, in the Files workspace: the new file is named
 * in the tree, in its folder; Enter opens its draft in the editor beside it,
 * and saving creates it. The URL (`files/new/main/<folder>`) still names the
 * folder it goes in.
 */
const CreateFilePage = () => {
  const params = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/files/new/$branch/$",
  });
  const { ledgerOwner, ledgerName } = params;
  // The wildcard parameter captures the directory path after /new/{branch}/
  // TanStack Router uses "_splat" as the key for splat parameters
  const dirPath = params._splat || "";

  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const scope = `${ledgerId}\0${dirPath}`;
  const navigate = useNavigate();
  const client = useApolloClient();
  const refreshAfterWrite = useLedgerWriteRefresh();
  const writeOutcome = useWriteOutcome(ledgerId);
  const editorTheme = useBeancountEditorTheme();
  const isMac = useIsMac();
  const { t } = useTranslations();
  const formatError = useErrorMessage("file-write");
  // False for anonymous readers and while permissions are unresolved.
  const { canWrite } = useLedgerPermission();

  const [filename, setFilename] = useState("");
  // Naming happens in the tree; Enter with a usable name starts the draft.
  // A name confirmed once is what Escape returns to while renaming.
  const [phase, setPhase] = useState<"naming" | "editing">("naming");
  const [confirmedName, setConfirmedName] = useState<string | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  // The mounted editor, for effects that follow it (Monaco can remount it).
  const [mountedEditor, setMountedEditor] =
    useState<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [content, setContent] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  // Why the last try failed, until the next one or another name.
  const [failure, setFailure] = useState<{
    path: string;
    reason: string | null;
  } | null>(null);
  const [addInclude, setAddInclude] = useState(true);
  // The creates that may have made their file, or may still (w23-routine/554).
  const [unconfirmed, setUnconfirmed] = useState<
    readonly { ledgerId: string; path: string; content: string }[]
  >([]);
  const [completedCreate, setCompletedCreate] = useState<{
    scope: string;
    paths: string[];
    failedIncludePath?: string;
    unconfirmedPath?: string;
  } | null>(null);
  const warning = completedCreate?.scope === scope ? completedCreate : null;
  // Escape can dismiss an unconfirmed name without a second prompt.
  const allowCancelNavigationRef = useRef(false);
  const savedDraftRef = useRef<{
    scope: string;
    path: string;
    content: string;
  } | null>(null);
  const savingRef = useRef(false);
  // Stay, Escape and an outside dismissal keep the draft, so they hand focus
  // back to whatever asked to leave, or to the filename when nothing here did
  // (browser Back). A confirmed departure leaves focus to its destination
  // (w4/1035).
  const hydrated = useHydrated();
  const departureOpenerRef = useRef<HTMLElement | null>(null);
  const leavingRef = useRef(false);
  // Leaving this page or its folder ends the creation journey, so an older
  // save's late success cannot take the reader away from where they went
  // (w4/304). The write itself still lands.
  const journeyRef = useRef(0);
  useEffect(
    () => () => {
      journeyRef.current += 1;
    },
    [ledgerId, dirPath],
  );

  const refreshDirectory = useRefreshDirectory(ledgerId, dirPath);
  const [createFileMutation] = useMutation(CreateLedgerFileDocument);
  const folder = useFolderNames(ledgerId, dirPath);
  const suggestions = useBeancountSuggestions(ledgerId);
  // As in an open file's editor, completion follows the current settings
  // (the list's length on touch, the language's label).
  useEffect(() => {
    if (mountedEditor) attachBeancountSuggestions(mountedEditor, suggestions);
  }, [mountedEditor, suggestions]);

  // Construct full file path
  const normalizedFilename = filename.trim();
  const { options: editorOptions, watchWidth } = useFileEditorOptions(
    getFileLanguage(normalizedFilename),
  );
  const { tabLeaves, hintId, watchKeys } = useEditorKeyboardExit(true);
  const phone = useMediaQuery("(max-width: 639px)");
  const fullPath = dirPath
    ? `${dirPath}/${normalizedFilename}`
    : normalizedFilename;
  const offersInclude = canIncludeNewFile(fullPath);
  const isThisFile = (sent: { ledgerId: string; path: string }) =>
    sent.ledgerId === ledgerId && sent.path === fullPath;
  const earlier = unconfirmed.filter(isThisFile).map(({ content }) => content);

  const listedIssue = createFileNameIssue(
    normalizedFilename,
    folder.names,
    dirPath,
  );
  // The listed file may be the one this page sent. Create File finds out, and
  // is the way to its include.
  const nameIssue =
    listedIssue === "exists" && earlier.length > 0 ? null : listedIssue;
  let filenameError: string | null = null;
  switch (nameIssue) {
    case "exists":
      filenameError = t("ledgerEditor.fileAlreadyExists");
      break;
    case "twin":
      filenameError = t("ledgerEditor.fileExistsAs", {
        name: existingNameFor(normalizedFilename, folder.names ?? []) ?? "",
      });
      break;
    case "empty":
    case "unchecked":
    case null:
      break;
    default:
      filenameError = filePathIssueMessage(nameIssue, t);
  }

  const nameCheckShown = Boolean(folder.failure) || nameIssue === "unchecked";

  // Save button should be disabled if filename is empty/invalid, its clash
  // check is unresolved, or saving, or if this reader cannot write at all.
  const isSaveDisabled = !canWrite || nameIssue !== null || isSaving;

  const hasDraft =
    !warning && (normalizedFilename !== "" || content.trim() !== "");
  const isSavedDraft = () => {
    const saved = savedDraftRef.current;
    return (
      saved?.scope === scope &&
      saved.path === fullPath &&
      saved.content === content
    );
  };

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => {
      if (isLanguageOnlyTransition(current, next) || isSavedDraft())
        return false;
      if (allowCancelNavigationRef.current) {
        allowCancelNavigationRef.current = false;
        return false;
      }
      return hasDraft;
    },
    enableBeforeUnload: () => hasDraft && !isSavedDraft(),
    withResolver: true,
  });

  const treeDestination = {
    to: "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$" as const,
    params: { ledgerOwner, ledgerName, branch: "main", _splat: dirPath },
  };
  const navigateToTree = () => {
    void navigate(treeDestination);
  };

  /**
   * Handle save button click - create new file
   */
  const handleSave = async () => {
    // Fail closed: the button is already disabled, but a permission change
    // mid-draft must stop the write here too, without discarding the draft.
    if (isSaveDisabled || savingRef.current || warning) return;

    // From here until the write and directory refetch settle, the draft is
    // read-only: the success path leaves with exactly this snapshot, so it
    // must not accept a newer name or text it would discard (w4/247).
    savingRef.current = true;
    setIsSaving(true);
    setFailure(null);
    const journey = journeyRef.current;
    const before = writeOutcome.snapshot();
    const encoded = base64Encode(content);
    const sentAt = Date.now();
    try {
      let recovered = false;
      const created = await createFileMutation({
        variables: {
          ledgerId: ledgerId,
          path: fullPath,
          content: encoded,
          message: t("ledgerEditor.createFileCommit", { path: fullPath }),
        },
      })
        .then((result) => result?.data?.createLedgerFile)
        .catch(async (error: unknown) => {
          await recoverCreatedFile({
            client,
            ledgerId,
            path: fullPath,
            content: encoded,
            sentAt,
            earlier,
            error,
            message: t("ledgerEditor.updateFileCommit", { path: fullPath }),
          });
          recovered = true;
          return { notLoaded: null };
        });
      setUnconfirmed((sent) => sent.filter((item) => !isThisFile(item)));

      let paths = created?.notLoaded ?? [];
      let failedIncludePath: string | undefined;
      let unconfirmedPath: string | undefined;
      // Only the answer to a write says which files nothing includes.
      let unknown = recovered && offersInclude;
      if (created && offersInclude && addInclude) {
        unknown = false;
        try {
          await includeNewFile({
            client,
            ledgerId,
            path: fullPath,
            notLoaded: paths,
            message: t("ledgerEditor.updateFileCommit", { path: ENTRY_POINT }),
          });
        } catch (error) {
          unknown = true;
          if (error instanceof FileWriteUnconfirmedError) {
            unconfirmedPath = ENTRY_POINT;
          } else {
            failedIncludePath = fullPath;
          }
        }
        paths = paths.filter((path) => path !== fullPath);
      }
      if (unknown) {
        // The include can be there all the same, when its answer was lost or
        // it was sent twice. One the reader declined is only warned about.
        const included = await isFileIncluded(client, ledgerId, fullPath).catch(
          () => undefined,
        );
        if (included) {
          failedIncludePath = undefined;
          unconfirmedPath = undefined;
        } else if (included === false && !failedIncludePath) {
          paths = [fullPath];
        }
      }
      // The new file is a commit even when nothing includes it: Out of date
      // takes it, and the include, as the reader's own (w5/1230).
      if (created) refreshAfterWrite();

      // Finish the error check before navigation can unmount its query.
      await Promise.all([
        refreshDirectory(),
        created && !failedIncludePath && !paths.includes(fullPath)
          ? writeOutcome.report(before)
          : undefined,
      ]);
      if (journey !== journeyRef.current) return;
      // View errors can open another page while this saved form is unmounting.
      savedDraftRef.current = { scope, path: fullPath, content };
      if (paths.length || failedIncludePath || unconfirmedPath) {
        setCompletedCreate({
          scope,
          paths,
          failedIncludePath,
          unconfirmedPath,
        });
        return;
      }
      // The new file opens where it now lives; the tree beside it marks it.
      void navigate({
        to: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
        params: { ledgerOwner, ledgerName, branch: "main", _splat: fullPath },
        // Writing goes on where it was, in the editor.
        search: { editMode: true },
      });
    } catch (error) {
      if (isDraftSessionError(error)) return;
      console.error("Failed to create file:", error);
      // A twin the folder listing did not show yet (a nested path, or a
      // write since): refreshing cannot fix it, so say what it collides with.
      const twin = portableTwinOf(error);
      const open = error instanceof FileWriteUnconfirmedError;
      const taken = error instanceof FileNameTakenError;
      const reason = open
        ? null
        : taken
          ? t("ledgerEditor.fileAlreadyExists")
          : twin
            ? t("ledgerEditor.fileExistsAs", { name: twin })
            : (filePathRefusalMessage(error, t) ?? formatError(error));
      if (open) {
        const sent = { ledgerId, path: fullPath, content: encoded };
        setUnconfirmed((others) => [...others, sent]);
      } else if (taken) {
        setUnconfirmed((sent) => sent.filter((item) => !isThisFile(item)));
      }
      // Said beside Create File, and kept there; a toast, only once this
      // page is closed.
      if (journey === journeyRef.current) {
        setFailure({ path: fullPath, reason });
      } else {
        toast.error(
          reason === null
            ? t("ledgerEditor.fileSaveUnconfirmed", {
                filename: normalizedFilename,
              })
            : t("ledgerEditor.fileNotCreated", {
                filename: normalizedFilename,
                reason,
              }),
        );
      }
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSaveShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      !(event.metaKey || event.ctrlKey) ||
      event.altKey ||
      event.shiftKey ||
      !matchesShortcutLetter(event, "s")
    )
      return;

    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && blocker.status !== "blocked") void handleSave();
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleSaveShortcut(event);
    // Capture before Monaco handles its own keys, including when its editor
    // is read-only during a pending save.
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const nameField = () =>
    Array.from(
      document.querySelectorAll<HTMLInputElement>("input[data-new-file-name]"),
    ).find((input) => input.getClientRects().length > 0) ?? null;

  const newFile = {
    dir: dirPath,
    phase,
    name: phase === "naming" ? filename : normalizedFilename,
    readOnly: isSaving || !hydrated,
    hydrationPending: !hydrated,
    invalid: Boolean(filenameError),
    canConfirm: nameIssue === null && !isSaving && hydrated,
    message: filenameError ? (
      <span role="alert" className="text-destructive">
        {filenameError}
      </span>
    ) : nameCheckShown ? (
      <FolderNamesStatus
        id="create-file-name-check"
        checking={nameIssue === "unchecked"}
        failure={folder.failure}
        retrying={folder.retrying}
        onRetry={folder.retry}
      />
    ) : undefined,
    onNameChange: (name: string) => {
      if (!savingRef.current) setFilename(name);
    },
    onConfirm: () => {
      if (nameIssue !== null) return;
      setConfirmedName(normalizedFilename);
      setPhase("editing");
    },
    onCancel: () => {
      if (confirmedName !== null) {
        setFilename(confirmedName);
        setPhase("editing");
        return;
      }
      // Nothing written yet: Escape leaves for the folder, as Cancel does.
      allowCancelNavigationRef.current = true;
      navigateToTree();
    },
    onRename: () => {
      if (!savingRef.current) setPhase("naming");
    },
  } as const;

  // A reader who cannot write never gets the form. Someone who loses access
  // while drafting keeps what they typed — the guards above stop the write.
  if (warning || (!canWrite && !hasDraft)) {
    return (
      <FilesWorkspace
        ledgerId={ledgerId}
        currentPath={dirPath}
        currentType="dir"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Nothing left to name here; the way on is the button below. */}
          <FilePaneHeader
            title={t("ledgerEditor.createFile")}
            treeButton={false}
          />
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
            {warning ? (
              <>
                <LedgerFileLoadWarning {...warning} />
                <div>
                  <Button variant="outline" onClick={navigateToTree}>
                    {t("common.relatedLinks.files")}
                  </Button>
                </div>
              </>
            ) : (
              <WriteAccessRequired
                ledgerOwner={ledgerOwner}
                ledgerName={ledgerName}
                dirPath={dirPath}
              />
            )}
          </div>
        </div>
      </FilesWorkspace>
    );
  }

  const cancelButton = (
    <Button
      asChild
      variant="ghost"
      size="sm"
      className="pointer-coarse:min-h-11"
    >
      <Link {...treeDestination} disabled={isSaving}>
        {t("common.cancel")}
      </Link>
    </Button>
  );

  const createButton = (className?: string) => (
    <Button
      variant="default"
      size="sm"
      onClick={handleSave}
      disabled={isSaveDisabled}
      aria-keyshortcuts={isMac ? "Meta+S" : "Control+S"}
      className={cn("gap-1.5 pointer-coarse:min-h-11", className)}
    >
      <FilePlus aria-hidden="true" className="h-4 w-4" />
      {isSaving ? t("ledgerEditor.creatingFile") : t("ledgerEditor.createFile")}
      {!isSaveDisabled && <EditorSaveShortcutHint isMac={isMac} />}
    </Button>
  );
  // A name that is taken has its own line, which says all there is to say.
  const createFailure = failure?.path === fullPath &&
    nameIssue !== "exists" && (
      <p
        role="alert"
        className={cn(
          "shrink-0 bg-destructive/5 px-3 py-2 text-base text-destructive wrap-anywhere md:text-sm dark:bg-destructive/10",
          phone ? "border-t" : "border-b",
        )}
      >
        {failure.reason === null
          ? t("ledgerEditor.fileSaveUnconfirmed", {
              filename: normalizedFilename,
            })
          : t("ledgerEditor.fileNotCreated", {
              filename: normalizedFilename,
              reason: failure.reason,
            })}
      </p>
    );

  return (
    <FilesWorkspace
      ledgerId={ledgerId}
      currentPath={dirPath}
      currentType="dir"
      newFile={newFile}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        {phase === "naming" ? (
          <>
            <FilePaneHeader
              title={t("ledgerEditor.createFile")}
              actions={cancelButton}
            />
            {/* The name is typed in the tree, in the folder it goes in; this
                sits beside that field, not across the page from it. */}
            <div className="hidden flex-1 items-start gap-3 p-6 text-muted-foreground lg:flex">
              <FilePlus aria-hidden="true" className="size-5 shrink-0" />
              <p className="text-sm">{t("ledgerEditor.nameNewFileHint")}</p>
            </div>
            {/* Narrower, the field is in the tree's sheet; with that closed,
                this is the way back to it. */}
            <div className="flex flex-1 items-center justify-center p-6 lg:hidden">
              <NameFileButton />
            </div>
          </>
        ) : (
          <>
            <FilePaneHeader
              title={
                <LedgerFileBreadcrumb
                  type="file"
                  path={fullPath}
                  icon={false}
                  dirty={hasDraft}
                />
              }
              actions={
                <>
                  {cancelButton}
                  {!phone && createButton("pointer-coarse:px-4")}
                </>
              }
            />
            {!phone && createFailure}
            {filenameError && (
              <p
                role="alert"
                className="shrink-0 border-b bg-destructive/5 px-3 py-2 text-base text-destructive md:text-sm dark:bg-destructive/10"
              >
                {filenameError}
              </p>
            )}
            {offersInclude && (
              <div className="flex shrink-0 items-center gap-3 border-b px-3 py-2">
                <Switch
                  id="create-file-include"
                  checked={addInclude}
                  onCheckedChange={setAddInclude}
                  disabled={isSaving || !canWrite}
                />
                <Label
                  htmlFor="create-file-include"
                  className="text-base font-normal md:text-sm"
                >
                  {t("ledgerEditor.addFileInclude", { main: ENTRY_POINT })}
                </Label>
              </div>
            )}
            {hasDraft && (
              <div className="shrink-0 px-3 pt-3 empty:hidden">
                <DraftSessionNotice />
              </div>
            )}
            {/* The same editor as an existing file's: the page's surface,
                13px text, wrapped postings indented under themselves. */}
            <div
              data-slot="new-file-editor"
              className="relative min-h-0 flex-1 overflow-hidden ps-3 md:ps-2"
            >
              <Editor
                ariaLabel={t("ledgerEditor.fileContentsLabel", {
                  path: fullPath,
                })}
                height="100%"
                language={getFileLanguage(normalizedFilename)}
                value={content}
                onChange={(value) => {
                  if (!savingRef.current) setContent(value || "");
                }}
                theme={editorTheme}
                beforeMount={(monaco) => {
                  registerBeancountLanguage(monaco);
                }}
                onMount={(editor, monaco) => {
                  editorRef.current = editor;
                  setMountedEditor(editor);
                  watchWidth(editor, monaco);
                  watchKeys(editor);
                  editor.focus();
                }}
                options={{
                  ...editorOptions,
                  tabFocusMode: tabLeaves,
                  tabSize: 2,
                  insertSpaces: true,
                  readOnly: isSaving,
                  domReadOnly: isSaving,
                }}
              />
              <EditorKeyboardHint id={hintId} shown={tabLeaves} />
            </div>
            {/* As in an open file, a phone's main action is under the text,
                above the keyboard. */}
            {phone && (
              <>
                {createFailure}
                <div className="flex shrink-0 border-t px-3 py-2">
                  {createButton("h-11 flex-1")}
                </div>
              </>
            )}
          </>
        )}
      </div>

      <Dialog
        open={blocker.status === "blocked"}
        onOpenChange={(open) => !open && blocker.reset?.()}
      >
        <DialogContent
          className="sm:max-w-md"
          onOpenAutoFocus={() => {
            leavingRef.current = false;
            const opener = document.activeElement;
            departureOpenerRef.current =
              opener instanceof HTMLElement && opener !== document.body
                ? opener
                : null;
          }}
          onCloseAutoFocus={(event) => {
            if (leavingRef.current) return;
            // Back to what asked to leave, else to where the draft is
            // written: the name field, or the editor.
            restoreFocusOnDialogClose(
              event,
              departureOpenerRef.current,
              phase === "naming"
                ? nameField()
                : document.querySelector<HTMLElement>(
                    '[data-slot="new-file-editor"] :is(textarea, .native-edit-context)',
                  ),
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("ledgerEditor.unsavedChanges")}</DialogTitle>
            <DialogDescription>
              {normalizedFilename
                ? t("ledgerEditor.unsavedChangesInFile", {
                    filename: normalizedFilename,
                  })
                : t("ledgerEditor.unsavedChangesMessage")}
            </DialogDescription>
          </DialogHeader>
          {/* Keeping the draft is the safe, likely choice and leads. */}
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              variant="default"
              onClick={() => blocker.reset?.()}
              className="w-full sm:w-auto"
            >
              {t("ledgerEditor.stay")}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                leavingRef.current = true;
                blocker.proceed?.();
              }}
              className="w-full border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive sm:w-auto"
            >
              {t("ledgerEditor.leaveWithoutSaving")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </FilesWorkspace>
  );
};

export default CreateFilePage;
