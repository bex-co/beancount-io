import { useRef, useState, type RefObject } from "react";
import type * as monaco from "monaco-editor";
import { Button } from "@/common/components/ui/button";
import { cn } from "@/common/lib/utils/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@/common/components/ui/dropdown-menu";
import {
  AlignLeft,
  Check,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Plus,
  Save,
  Undo2,
} from "lucide-react";
import type { GetLedgerFileQuery } from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";
import { downloadFile, downloadableContent } from "../../../shared/lib/utils";
import { useIsMac } from "../../hooks/use-platform";
import { FileActionButtons } from "../non-text-file-views";
import {
  alignAmounts,
  toggleComment,
  foldAll,
  unfoldAll,
} from "./text-editor-utils";

interface SaveButtonProps {
  /** Whether there are edits to save. */
  isDirty: boolean;
  isSaving: boolean;
  onSave: () => void;
  className?: string;
}

/**
 * One button through all three states, at one width, so nothing beside it
 * moves and a press never loses focus: `aria-disabled` keeps it focusable
 * while there is nothing to save.
 */
function SaveButton({ isDirty, isSaving, onSave, className }: SaveButtonProps) {
  const { t } = useTranslations();
  const isMac = useIsMac();
  const canSave = isDirty && !isSaving;
  const label = isSaving
    ? t("common.saving")
    : isDirty
      ? t("common.save")
      : t("ledgerEditor.saved");
  const Icon = isDirty || isSaving ? Save : Check;
  return (
    <Button
      variant={isDirty ? "default" : "ghost"}
      size="sm"
      aria-disabled={!canSave || undefined}
      onClick={() => {
        if (canSave) onSave();
      }}
      className={cn(
        "min-w-28 gap-1.5 pointer-coarse:min-h-11",
        !isDirty &&
          "cursor-default text-muted-foreground hover:bg-transparent hover:text-muted-foreground dark:hover:bg-transparent",
        isSaving && "cursor-progress",
        className,
      )}
      aria-label={label}
      aria-keyshortcuts={isMac ? "Meta+S" : "Control+S"}
    >
      <Icon aria-hidden="true" className="h-4 w-4" />
      <span aria-hidden="true">{label}</span>
      {canSave && (
        <span
          aria-hidden="true"
          className="hidden text-xs tracking-widest text-primary-foreground lg:inline pointer-coarse:hidden"
        >
          {isMac ? "⌘S" : "Ctrl+S"}
        </span>
      )}
    </Button>
  );
}

type RunInEditor = (
  editor: monaco.editor.IStandaloneCodeEditor,
) => void | Promise<void>;

/**
 * A phone's two main actions while editing, full width under the text and
 * above the keyboard, where a thumb reaches them. Wider screens have them in
 * the title row.
 */
export function EditActionBar({
  editorRef,
  onNewTransaction,
  ...save
}: SaveButtonProps & {
  editorRef: RefObject<monaco.editor.IStandaloneCodeEditor | null>;
  onNewTransaction?: RunInEditor;
}) {
  const { t } = useTranslations();
  return (
    <div className="flex shrink-0 gap-2 border-t px-3 py-2">
      {onNewTransaction && (
        <Button
          variant="outline"
          size="sm"
          className="h-11 flex-1"
          aria-disabled={save.isSaving || undefined}
          onClick={() => {
            if (editorRef.current && !save.isSaving) {
              void onNewTransaction(editorRef.current);
            }
          }}
        >
          <Plus aria-hidden="true" className="h-4 w-4" />
          {t("ledgerEditor.newTransaction")}
        </Button>
      )}
      <SaveButton {...save} className="h-11 flex-1" />
    </div>
  );
}

export interface EditModeToolbarProps {
  editorRef: RefObject<monaco.editor.IStandaloneCodeEditor | null>;
  filename: string;
  fileContent: NonNullable<GetLedgerFileQuery["getLedgerFile"]>;
  /** Whether there are edits to save. */
  isDirty: boolean;
  isSaving: boolean;
  onSave: () => void;
  /** Put the saved text back, once confirmed. */
  onDiscard: () => void;
  /** Back to reading; absent where the file is always open for editing. */
  onDone?: () => void;
  /** Start a transaction; absent for a file that holds none. */
  onNewTransaction?: RunInEditor;
  /**
   * The ledger's currency column (Fava's `currency-column`), read each time
   * Align Amounts runs; absent or undefined keeps Fava's default.
   */
  currencyColumn?: () => number | undefined;
  /** Save and New Transaction are in `EditActionBar` instead. */
  compact?: boolean;
  /** Absent when the file cannot be deleted (the ledger's root main.bean). */
  onDelete?: () => void | Promise<void>;
}

/**
 * The toolbar of a file open for editing. Saving keeps it open; Save says
 * whether anything is left to save. Leaving the Files workspace with unsaved
 * edits is asked about there (`FileDraftGuard`).
 */
export function EditModeToolbar({
  editorRef,
  filename,
  fileContent,
  isDirty,
  isSaving,
  onSave,
  onDiscard,
  onDone,
  onNewTransaction,
  currencyColumn,
  compact = false,
  onDelete,
}: EditModeToolbarProps) {
  const { t } = useTranslations();
  const isMac = useIsMac();
  const canSave = isDirty && !isSaving;

  // What to do once the reader agrees to lose their edits.
  const [confirming, setConfirming] = useState<(() => void) | null>(null);
  const discardThen = (next?: () => void) => {
    if (isSaving) return;
    if (!isDirty) {
      next?.();
      return;
    }
    setConfirming(() => () => {
      onDiscard();
      next?.();
    });
  };

  // A tool that works on the text hands focus to it when the menu closes.
  const ranInEditor = useRef(false);
  const runInEditor = (
    action: (editor: monaco.editor.IStandaloneCodeEditor) => void,
  ) => {
    if (!editorRef.current) return;
    ranInEditor.current = true;
    action(editorRef.current);
  };
  const focusEditor = () => editorRef.current?.focus();

  return (
    <>
      <FileActionButtons
        filename={filename}
        fileContent={fileContent}
        onDownload={() => {
          const content = downloadableContent(fileContent);
          if (content !== null) downloadFile(filename, content);
        }}
        onDelete={onDelete}
        onMenuCloseAutoFocus={(event) => {
          if (!ranInEditor.current) return;
          ranInEditor.current = false;
          event.preventDefault();
          focusEditor();
        }}
        menuItems={
          <>
            <DropdownMenuItem
              onClick={() =>
                runInEditor((editor) =>
                  alignAmounts(editor, currencyColumn?.()),
                )
              }
            >
              <AlignLeft className="h-4 w-4" />
              {t("ledgerEditor.alignAmounts")}
              <DropdownMenuShortcut className="pointer-coarse:hidden">
                {isMac ? "⌘D" : "Ctrl+D"}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => runInEditor(toggleComment)}>
              <MessageSquare className="h-4 w-4" />
              {t("ledgerEditor.toggleComment")}
              <DropdownMenuShortcut className="pointer-coarse:hidden">
                {isMac ? "⌘/" : "Ctrl+/"}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => runInEditor(foldAll)}>
              <ChevronUp className="h-4 w-4" />
              {t("ledgerEditor.foldAll")}
              <DropdownMenuShortcut className="pointer-coarse:hidden">
                {isMac ? "⌘⌥[" : "Ctrl+Alt+["}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => runInEditor(unfoldAll)}>
              <ChevronDown className="h-4 w-4" />
              {t("ledgerEditor.unfoldAll")}
              <DropdownMenuShortcut className="pointer-coarse:hidden">
                {isMac ? "⌘⌥]" : "Ctrl+Alt+]"}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={!canSave}
              onClick={() => {
                discardThen();
              }}
            >
              <Undo2 className="h-4 w-4" />
              {t("ledgerEditor.discardChanges")}
            </DropdownMenuItem>
          </>
        }
        actions={
          <>
            {!compact && onNewTransaction && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (editorRef.current && !isSaving) {
                    void onNewTransaction(editorRef.current);
                  }
                }}
                aria-disabled={isSaving || undefined}
                // In a narrow pane the file's name needs the width more.
                className="pointer-coarse:min-h-11 @max-[40rem]/pane:size-8 @max-[40rem]/pane:px-0 @max-[40rem]/pane:pointer-coarse:size-11"
                // The visible label hides in a narrow pane; the name must
                // not depend on CSS breakpoints (w4/240).
                aria-label={t("ledgerEditor.newTransaction")}
                title={t("ledgerEditor.newTransaction")}
              >
                <Plus aria-hidden="true" className="h-4 w-4" />
                <span
                  className="hidden @[40rem]/pane:inline"
                  aria-hidden="true"
                >
                  {t("ledgerEditor.newTransaction")}
                </span>
              </Button>
            )}
            {!compact && (
              <SaveButton
                isDirty={isDirty}
                isSaving={isSaving}
                onSave={onSave}
              />
            )}
            {onDone && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => discardThen(onDone)}
                aria-disabled={isSaving || undefined}
                className="pointer-coarse:min-h-11"
              >
                {t("ledgerEditor.doneEditing")}
              </Button>
            )}
          </>
        }
      />
      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
      >
        <DialogContent
          className="sm:max-w-md"
          // Kept or discarded, the reader goes on in the editor.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusEditor();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("ledgerEditor.discardChangesTitle")}</DialogTitle>
            <DialogDescription className="wrap-break-word">
              {t("ledgerEditor.discardChangesDescription", { filename })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            <Button
              onClick={() => setConfirming(null)}
              className="w-full sm:w-auto"
            >
              {t("common.keepEditing")}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                confirming?.();
                setConfirming(null);
              }}
              className="w-full border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive sm:w-auto"
            >
              {t("common.discardDraft")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
