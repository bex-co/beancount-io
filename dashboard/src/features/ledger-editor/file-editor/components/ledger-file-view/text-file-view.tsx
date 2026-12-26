import { editorText, type FileError } from "./text-editor-utils";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import type * as monaco from "monaco-editor";
import { toast } from "sonner";
import type { GetLedgerFileQuery } from "@/graphql/definitions";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import { hasLoneCarriageReturn } from "@/common/lib/beancount/served-entry-text";
import { base64Decode } from "@/common/lib/utils/encode";
import { cn } from "@/common/lib/utils/utils";
import { useTranslations } from "@/common/hooks/use-translations";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import {
  mayHaveBeenWritten,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import {
  isPlatformShortcut,
  shortcutOverlay,
} from "@/common/lib/keyboard-shortcuts";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { Button } from "@/common/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import { getFileLanguage, getFilename } from "../../../shared/lib/utils";
import { useNormalizedLineNumber } from "../../hooks/use-normalized-line-number";
import LedgerFileBreadcrumb from "../../../shared/components/ledger-file-breadcrumb";
import { FilePaneHeader } from "../../../shared/components/files-workspace";
import { useFinePointer, useMediaQuery } from "@/common/hooks/use-media-query";
import {
  insertTransaction,
  type BeancountSuggestions,
} from "@/common/lib/editor/monaco-beancount-completion";
import { FileErrorsStrip } from "./file-errors-strip";
import {
  useFileDraft,
  useFileViewState,
} from "../../../shared/hooks/use-file-drafts";
import { FileMetadataBar } from "../non-text-file-views";
import { TextEditor } from "./text-editor";
import { ViewModeActions } from "./file-view-mode";
import { EditActionBar, EditModeToolbar } from "./file-edit-mode";
import { isFileGone, isSaveConflict } from "./save-conflict";
import {
  encodeFileEdit,
  FileWriteUnconfirmedError,
  verifyFileWrite,
  type FileWriteCheck,
} from "../../../shared/lib/file-write";

type FileRevision = NonNullable<GetLedgerFileQuery["getLedgerFile"]>;

export interface TextFileViewProps {
  filePath: string;
  fileContent: FileRevision;
  /**
   * Saves `content` against `base`, the revision it was edited from, and
   * answers the revision that save made.
   */
  onSave: (
    content: string,
    base: FileRevision,
  ) => Promise<FileRevision | undefined>;
  /** Reads the current revision for Load latest or for save verification. */
  onLoadLatest?: (check?: FileWriteCheck) => Promise<FileRevision | undefined>;
  /**
   * Creates the file again at its path with `content`, edited from `base`,
   * once it was deleted elsewhere, and answers the revision that made.
   */
  onSaveAsNew?: (
    content: string,
    base: FileRevision,
  ) => Promise<FileRevision | undefined>;
  /**
   * The file's own read found it gone while this view held a draft: it was
   * deleted elsewhere (w5/1396).
   */
  deleted?: boolean;
  /** Absent when the file cannot be deleted (the ledger's root main.bean). */
  onDelete?: () => void | Promise<void>;
  isEditMode?: boolean;
  readOnly?: boolean;
  overEditLimit?: boolean;
  lineNumber?: number;
  errors?: FileError[];
  /** Names to complete in a Beancount file. */
  suggestions?: BeancountSuggestions;
  onEnterEditMode: () => void;
  onExitEditMode: () => void;
}

/**
 * A text file, open for editing or for reading.
 *
 * Someone who can write edits it straight away with a mouse or trackpad. On
 * touch it opens for reading (a tap must not bring up the keyboard) until
 * Edit, a link that asks for editing (`?editMode=true`) or a draft already
 * there. Saving stays in the editor.
 *
 * The text lives in the file's draft (`useFileDraft`), which outlasts this
 * view: another file can be opened and this one resumed. One Monaco instance
 * serves both modes, so switching keeps its scroll, folding and caret.
 */
export const TextFileView = ({
  filePath,
  fileContent,
  onSave,
  onLoadLatest,
  onSaveAsNew,
  deleted: readFoundDeleted = false,
  onDelete,
  isEditMode,
  readOnly = false,
  overEditLimit = false,
  lineNumber,
  errors,
  suggestions,
  onEnterEditMode,
  onExitEditMode,
}: TextFileViewProps) => {
  const { t } = useTranslations();
  const formatError = useErrorMessage("file-write");
  const { canWrite } = useLedgerPermission();
  const canEdit = canWrite && !readOnly && !overEditLimit;
  const finePointer = useFinePointer();
  const phone = useMediaQuery("(max-width: 639px)");

  const [storedDraft, setDraft] = useFileDraft(filePath);
  const viewState = useFileViewState(filePath);
  // Right after a save the draft holds what was saved, until the file's own
  // read has moved past the revisions that save replaced. Then the read,
  // whose revision is the same or newer, takes over.
  const settled =
    storedDraft !== undefined &&
    !storedDraft.dirty &&
    !storedDraft.superseded?.includes(fileContent.sha);
  const draft = settled ? undefined : storedDraft;
  useEffect(() => {
    if (settled) {
      setDraft((current) =>
        current === storedDraft ? null : (current ?? null),
      );
    }
  }, [settled, storedDraft, setDraft]);

  // Touch stays in the editor once a draft has been resumed or saved there.
  const [editing, setEditing] = useState(() => storedDraft?.dirty === true);
  // A URL request cannot enable editing for a content-sniffed preview.
  const requestedEditMode = Boolean(isEditMode);
  const effectiveEditMode =
    canEdit && (finePointer || requestedEditMode || editing);

  // Decode base64 content once per revision, not on every keystroke.
  const plainContent = useMemo(
    () =>
      fileContent.content ? editorText(base64Decode(fileContent.content)) : "",
    [fileContent.content],
  );

  // Extract filename once
  const filename = getFilename(filePath);

  // The revision the text was edited against. Without a draft the text is
  // the file as last read, so outside changes (an AI edit, Out of date →
  // Refresh) show at once. A draft keeps its base: Save sends that
  // revision's SHA, and the server refuses a stale write rather than
  // overwriting the newer file (w4/m46). The draft also survives write
  // access being lost mid-edit.
  const base = draft?.base ?? fileContent;
  const [basePlain, losesCarriageReturn] = useMemo(() => {
    const text = base.content ? base64Decode(base.content) : "";
    return [editorText(text), hasLoneCarriageReturn(text)] as const;
  }, [base.content]);
  const editedContent = draft?.content ?? plainContent;
  const hasUnsavedChanges = draft?.dirty === true;
  const savePending = draft?.saving === true;

  // Shared editor instance ref - set on mount, read by the edit-mode toolbar
  // actions (align amounts, toggle comment, fold/unfold).
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);

  // Normalize the deep-link line number using custom hook. It only changes when
  // the URL line changes (not on a mode toggle), so passing it straight through
  // reveals the line on navigation without disturbing scroll when toggling.
  const normalizedLineNumber = useNormalizedLineNumber(
    lineNumber,
    plainContent,
  );

  // A save another write overtook keeps its draft on its old base: saving
  // again would be refused the same way (w2/110). The notice stays until the
  // reader saves, discards, or loads the latest revision, which replaces the
  // draft.
  const conflict = draft?.conflict === true;
  // A file deleted elsewhere cannot take a save, nor load a latest revision:
  // the draft stays, with a way to keep it as a file (w5/1396). This notice
  // stands in for the conflict one.
  const fileDeleted =
    draft !== undefined && (readFoundDeleted || draft.deleted === true);
  const loadLatestRef = useRef<HTMLButtonElement>(null);
  const [confirmLoadLatest, setConfirmLoadLatest] = useState(false);
  const [loadingLatest, setLoadingLatest] = useState(false);

  const handleEditorMount = useCallback(
    (editor: monaco.editor.IStandaloneCodeEditor) => {
      editorRef.current = editor;
    },
    [],
  );

  // The view toolbar unmounts when editing starts. Hand off focus to the
  // existing editor without moving its caret.
  const wasEditing = useRef(effectiveEditMode);
  useEffect(() => {
    const enteringEditMode = effectiveEditMode && !wasEditing.current;
    wasEditing.current = effectiveEditMode;
    if (enteringEditMode) editorRef.current?.focus();
  }, [effectiveEditMode]);

  // Strip unauthorized or preview-only ?editMode= without a navigation loop.
  useEffect(() => {
    if (requestedEditMode && !canEdit) {
      onExitEditMode();
    }
  }, [requestedEditMode, canEdit, onExitEditMode]);

  // Enter edit mode by updating the URL.
  const handleEditClick = useCallback(() => {
    if (!canEdit) return;
    onEnterEditMode();
  }, [canEdit, onEnterEditMode]);

  // Handle Cmd+E / Ctrl+E keyboard shortcut to enter edit mode
  useEffect(() => {
    if (effectiveEditMode || !canEdit) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isPlatformShortcut(event, "e")) return;

      // Keep Edit available from the file's action menu.
      const overlay = shortcutOverlay(event.target);
      if (overlay && !overlay.matches('[role="menu"]')) return;

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.matches("input, textarea") || target.isContentEditable) &&
        !editorRef.current?.getDomNode()?.contains(target)
      ) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      handleEditClick();
    };

    document.addEventListener("keydown", handleKeyDown, { capture: true });

    return () =>
      document.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [effectiveEditMode, canEdit, handleEditClick]);

  // Save and keep editing. Keyboard ⌘S and the toolbar share this; the
  // draft's own `saving` flag blocks a second save before React re-renders,
  // and still does when this file is left and reopened during the write.
  //
  // While the write is pending the editor takes no typing (w4/241). Once it
  // lands, the draft moves onto the revision it made, so the next save is
  // against that one. The setter outlives this view, so a save that lands
  // after another file was opened still settles its own draft.
  const [justSaved, setJustSaved] = useState(false);
  const saveInFlightRef = useRef(false);
  // `write` sends the text: an ordinary save against `base`, or creating the
  // file again once it was deleted elsewhere.
  const runSave = useCallback(
    async (
      content: string,
      write: (
        content: string,
        base: FileRevision,
      ) => Promise<FileRevision | undefined>,
    ) => {
      if (!canEdit || savePending || saveInFlightRef.current) return;
      saveInFlightRef.current = true;
      setEditing(true);
      setJustSaved(false);
      setDraft((current) => ({
        ...current,
        content,
        base,
        dirty: true,
        saving: true,
        failure: undefined,
      }));
      try {
        const saved = await write(content, base).catch((error: unknown) => {
          if (
            !onLoadLatest ||
            !(isSaveConflict(error) || mayHaveBeenWritten(error))
          ) {
            throw error;
          }
          return verifyFileWrite(
            {
              content: encodeFileEdit(content, base.content),
              base: base.sha,
              error,
            },
            onLoadLatest,
          );
        });
        // A save with no revision leaves the draft ready for another try.
        if (!saved) {
          setDraft((current) =>
            current
              ? { ...current, saving: false, failure: formatError(undefined) }
              : null,
          );
          return;
        }
        setDraft((current) =>
          current
            ? {
                content,
                base: saved,
                dirty: false,
                superseded: [
                  ...(current.superseded ?? []),
                  base.sha,
                  fileContent.sha,
                ].filter((sha) => sha !== saved.sha),
              }
            : null,
        );
        setJustSaved(true);
      } catch (error) {
        // Keep the draft so the reader can retry, and say why beside Save. A
        // session that ended has its own notice, and so do a conflict and a
        // file deleted elsewhere.
        const conflicted = isSaveConflict(error);
        const gone = isFileGone(error);
        const unconfirmed = error instanceof FileWriteUnconfirmedError;
        setDraft((current) =>
          current
            ? {
                ...current,
                saving: false,
                conflict: !unconfirmed && (current.conflict || conflicted),
                deleted: gone,
                failure: unconfirmed
                  ? null
                  : conflicted || gone || isDraftSessionError(error)
                    ? undefined
                    : formatError(error),
              }
            : null,
        );
      } finally {
        saveInFlightRef.current = false;
      }
    },
    [
      canEdit,
      savePending,
      base,
      fileContent.sha,
      setDraft,
      formatError,
      onLoadLatest,
    ],
  );

  const handleSaveClick = useCallback(
    async (contentOverride?: string) => {
      const content = contentOverride ?? editedContent;
      if (content === basePlain) return;
      await runSave(content, onSave);
    },
    [editedContent, basePlain, runSave, onSave],
  );

  // A refused copy must say so before the reader chooses Load latest, which
  // replaces the draft.
  const copyEdit = () =>
    void navigator.clipboard.writeText(editedContent).then(
      () => toast.success(t("common.copied")),
      () => toast.error(t("common.copyFailed")),
    );

  // Discarding is the explicit decision to take the current file instead.
  const handleDiscardEdit = useCallback(() => setDraft(null), [setDraft]);

  // Only touch, where a file opens for reading, has reading to go back to.
  const handleDone = useCallback(() => {
    setEditing(false);
    if (requestedEditMode) onExitEditMode();
  }, [requestedEditMode, onExitEditMode]);

  const handleLoadLatest = async () => {
    if (loadingLatest) return;
    setLoadingLatest(true);
    try {
      const latest = (await onLoadLatest?.()) ?? fileContent;
      // Shown from the answer itself: the file's own read may still return
      // an older revision for a moment.
      setDraft({
        content: latest.content ? editorText(base64Decode(latest.content)) : "",
        base: latest,
        dirty: false,
        superseded: [base.sha, fileContent.sha].filter(
          (sha) => sha !== latest.sha,
        ),
      });
    } catch {
      // The refresh-failed toast reports it; the draft and notice stay.
    } finally {
      setConfirmLoadLatest(false);
      setLoadingLatest(false);
    }
  };

  const handleEditorContentChange = useCallback(
    (content: string) => {
      if (!effectiveEditMode) return;
      setJustSaved(false);
      setDraft((current) => {
        if (current?.saving) return current;
        const dirty = content !== basePlain;
        // Back to the saved text: nothing to keep, unless the file's own
        // read has yet to catch up with the last save.
        if (!dirty && !current?.superseded?.includes(fileContent.sha)) {
          return null;
        }
        return { ...current, content, base, dirty };
      });
    },
    [effectiveEditMode, base, basePlain, fileContent.sha, setDraft],
  );

  const handleNewTransaction =
    getFileLanguage(filePath) === "beancount" && suggestions
      ? (editor: monaco.editor.IStandaloneCodeEditor) =>
          insertTransaction(editor, suggestions)
      : undefined;
  const actionBar = phone && effectiveEditMode;
  // It stays until the next try, beside the Save that failed: a passing toast
  // is missed, and on a phone covers that button.
  const saveFailure = draft?.failure !== undefined && (
    <p
      role="alert"
      className={cn(
        "shrink-0 bg-destructive/5 px-3 py-2 text-base text-destructive wrap-anywhere md:text-sm dark:bg-destructive/10",
        actionBar ? "border-t" : "border-b",
      )}
    >
      {draft.failure === null
        ? t("ledgerEditor.fileSaveUnconfirmed", { filename })
        : t("ledgerEditor.fileNotSaved", { filename, reason: draft.failure })}
    </p>
  );

  // Focus a pointer brought into the editor is not announced with the
  // keyboard ring: Chrome calls any focus in a text input "visible". What
  // counts is how the last interaction anywhere began, since a click outside
  // the editor (the error strip's "Line 157", a link) also moves focus in.
  // Arriving with no interaction yet (a linked line) counts as a pointer.
  const frameRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let byPointer = true;
    const onPointerDown = () => {
      byPointer = true;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!["Shift", "Control", "Alt", "Meta"].includes(event.key)) {
        byPointer = false;
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      // Moving within the editor keeps how focus first arrived.
      if (frame.contains(event.relatedTarget as Node | null)) return;
      if (byPointer) frame.dataset.pointerFocus = "";
      else delete frame.dataset.pointerFocus;
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!frame.contains(event.relatedTarget as Node | null)) {
        delete frame.dataset.pointerFocus;
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    frame.addEventListener("focusin", onFocusIn);
    frame.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      frame.removeEventListener("focusin", onFocusIn);
      frame.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  // The file's errors sit at the lines they name; this strip says how many
  // there are and moves the editor to each one (an error far from the end a
  // ledger opens at would otherwise go unseen).
  const goToLine = (line: number) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.revealLineInCenter(line);
    // At the line's end, as a linked line opens: on its first word, the
    // caret lit up every match of that word (a date) on screen.
    const model = editor.getModel();
    editor.setPosition({
      lineNumber: line,
      column: model ? model.getLineMaxColumn(line) : 1,
    });
    editor.focus();
  };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <FilePaneHeader
        title={
          <LedgerFileBreadcrumb
            type="file"
            path={filePath}
            icon={false}
            dirty={hasUnsavedChanges}
          />
        }
        actions={
          effectiveEditMode ? (
            <EditModeToolbar
              editorRef={editorRef}
              filename={filename}
              fileContent={fileContent}
              isDirty={hasUnsavedChanges}
              isSaving={savePending}
              onSave={() => void handleSaveClick()}
              onDiscard={handleDiscardEdit}
              onDone={finePointer ? undefined : handleDone}
              onNewTransaction={handleNewTransaction}
              currencyColumn={suggestions?.currencyColumn}
              compact={actionBar}
              onDelete={onDelete}
            />
          ) : (
            <ViewModeActions
              filename={filename}
              fileContent={fileContent}
              onEdit={handleEditClick}
              onDelete={onDelete}
              canEdit={canEdit}
            />
          )
        }
      />
      {/* Save's own label changes silently; this says the save landed. */}
      <span role="status" className="sr-only">
        {justSaved && !hasUnsavedChanges ? t("ledgerEditor.saved") : ""}
      </span>
      {overEditLimit && (
        <p
          role="status"
          className="shrink-0 border-b bg-muted/40 px-3 py-2 text-base md:text-sm"
        >
          {t("ledgerEditor.fileOverEditLimit")}
        </p>
      )}
      {canEdit && losesCarriageReturn && (
        <p
          role="status"
          className="shrink-0 border-b bg-amber-50 px-3 py-2 text-base text-amber-700 md:text-sm dark:bg-amber-900/20 dark:text-amber-400"
        >
          {t("ledgerEditor.fileCarriageReturn")}
        </p>
      )}
      {!actionBar && saveFailure}
      {fileDeleted && (
        <div className="shrink-0 p-3">
          <Alert variant="destructive">
            <AlertDescription className="space-y-3 text-base md:text-sm">
              <p>{t("ledgerEditor.fileDeletedElsewhere")}</p>
              <div className="flex flex-wrap gap-2 pointer-coarse:[&_button]:min-h-11">
                <Button type="button" size="sm" onClick={copyEdit}>
                  {t("ledgerEditor.copyMyEdit")}
                </Button>
                {canEdit && onSaveAsNew && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    loading={savePending}
                    // A path that exists again by now is refused as a
                    // conflict, not overwritten: the conflict notice then
                    // offers the file as it is.
                    onClick={() => void runSave(editedContent, onSaveAsNew)}
                  >
                    {t("ledgerEditor.saveAsNewFile")}
                  </Button>
                )}
              </div>
            </AlertDescription>
          </Alert>
        </div>
      )}
      {effectiveEditMode && conflict && !fileDeleted && (
        <div className="shrink-0 p-3">
          <Alert variant="destructive">
            <AlertDescription className="space-y-3 text-base md:text-sm">
              <p>{t("ledgerEditor.saveConflict")}</p>
              <div className="flex flex-wrap gap-2 pointer-coarse:[&_button]:min-h-11">
                <Button
                  type="button"
                  // Keeping the edit comes first and is the safe step, as in
                  // every other prompt; replacing it is the cautious one.
                  size="sm"
                  onClick={copyEdit}
                >
                  {t("ledgerEditor.copyMyEdit")}
                </Button>
                <Button
                  ref={loadLatestRef}
                  type="button"
                  variant="outline"
                  className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  size="sm"
                  onClick={() => setConfirmLoadLatest(true)}
                >
                  {t("ledgerEditor.loadLatest")}
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        </div>
      )}
      {errors && errors.length > 0 && (
        <FileErrorsStrip errors={errors} onGoToLine={goToLine} />
      )}
      <Dialog
        open={confirmLoadLatest}
        onOpenChange={(open) => !open && setConfirmLoadLatest(false)}
      >
        <DialogContent
          className="sm:max-w-md"
          busy={loadingLatest}
          onCloseAutoFocus={(event) => {
            if (loadLatestRef.current) {
              restoreFocusOnDialogClose(event, loadLatestRef.current);
              return;
            }
            // Loading the latest revision removes the notice that opened
            // this; the editor is where the reader continues.
            event.preventDefault();
            editorRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("ledgerEditor.loadLatestTitle")}</DialogTitle>
            <DialogDescription>
              {t("ledgerEditor.loadLatestDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              variant="outline"
              onClick={() => setConfirmLoadLatest(false)}
              disabled={loadingLatest}
              className="w-full sm:w-auto"
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleLoadLatest()}
              loading={loadingLatest}
              className="w-full sm:w-auto"
            >
              {t("ledgerEditor.loadLatestConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* The editor gets whatever height the rows around it do not need, and
          can shrink (min-h-0) when the viewport does. Without this the
          library's own 100%-height wrapper keeps the allocation it was first
          given, so shrinking the viewport pushes the footer out of this
          clipped box instead of resizing the editor. */}
      <div
        ref={frameRef}
        data-slot="editor-frame"
        // A read-only editor hides its caret, so keyboard focus in it marks
        // this frame instead (w4/1053; style.css, "editor-frame").
        // A save's brief lock is not reading, so it shows no ring.
        data-read-only={!effectiveEditMode || undefined}
        // Line numbers keep a margin from the pane's edge (and, on a phone,
        // the screen's).
        className="relative min-h-0 flex-1 overflow-hidden ps-3 md:ps-2"
      >
        <TextEditor
          content={readOnly ? plainContent : editedContent}
          filename={filePath}
          setEditedContent={handleEditorContentChange}
          lineNumber={normalizedLineNumber}
          readOnly={!effectiveEditMode}
          locked={savePending}
          // Opening a file to look at it leaves focus alone; a link that
          // asks to edit starts in the text.
          autoFocus={requestedEditMode && canEdit}
          suggestions={suggestions}
          viewState={viewState}
          onSave={(content) => void handleSaveClick(content)}
          onEditorMount={handleEditorMount}
          errors={errors}
        />
      </div>
      {actionBar && saveFailure}
      {actionBar ? (
        <EditActionBar
          editorRef={editorRef}
          isDirty={hasUnsavedChanges}
          isSaving={savePending}
          onSave={() => void handleSaveClick()}
          onNewTransaction={handleNewTransaction}
        />
      ) : (
        <div className="shrink-0 border-t px-3 py-2">
          <FileMetadataBar fileContent={fileContent} />
        </div>
      )}
    </div>
  );
};
