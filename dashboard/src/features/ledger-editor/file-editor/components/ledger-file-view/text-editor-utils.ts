import type * as monaco from "monaco-editor";
import type { BeancountError } from "@/graphql/definitions";

/**
 * The parts of a ledger error the file view reads: where it is, what, and
 * the ledger's fix when it sent one.
 */
export type FileError = Pick<
  BeancountError,
  "filename" | "lineno" | "message" | "hint"
>;
export {
  alignAmounts,
  toggleComment,
  foldAll,
  unfoldAll,
} from "@/common/lib/editor/monaco-beancount-actions";

/**
 * A file's text the way the editor gives it back. Monaco keeps one kind of
 * line break per text and turns every other one, a lone carriage return
 * included, into it. Opened as it was, a file with several kinds never equalled
 * its own text again: an edit undone by hand left Save on, and ⌘S rewrote a
 * file nobody had changed (w23-routine/515).
 */
export function editorText(text: string): string {
  if (!text.includes("\r")) return text;
  const crlf = text.split("\r\n").length - 1;
  const lf = text.split("\n").length - 1 - crlf;
  return text.replace(/\r\n?|\n/g, crlf > lf ? "\r\n" : "\n");
}

/**
 * Transform Beancount errors to Monaco editor markers
 */
export const beancountErrorsToMarkers = (
  errors: FileError[],
  monaco: typeof import("monaco-editor"),
): monaco.editor.IMarkerData[] => {
  return errors
    .filter((error) => error.lineno != null)
    .map((error) => ({
      severity: monaco.MarkerSeverity.Error,
      startLineNumber: error.lineno!,
      startColumn: 1,
      endLineNumber: error.lineno!,
      endColumn: Number.MAX_VALUE,
      // The hover and View Problem show the fix on its own line (w5/1380).
      message: error.hint ? `${error.message}\n${error.hint}` : error.message,
      source: "beancount",
    }));
};

type FindControllerLike = {
  getState?: () => { isRevealed?: boolean };
};

/** True when Monaco's Find/Replace widget is open for this editor. */
export function isMonacoFindWidgetVisible(
  editor: { getContribution: (id: string) => unknown } | null | undefined,
): boolean {
  const contribution = editor?.getContribution(
    "editor.contrib.findController",
  ) as FindControllerLike | null | undefined;
  return contribution?.getState?.().isRevealed === true;
}

/** True when Escape belongs to a dialog/menu rather than the editor. */
export function isEscapeOwnedByOverlay(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest('[role="dialog"]') ||
    target.closest('[role="menu"]') ||
    target.closest("[data-radix-popper-content-wrapper]"),
  );
}

/**
 * Whether an Escape is the editor's own, neither Monaco Find's nor an open
 * dialog's or menu's.
 */
export function isEscapeForEditor(
  editor: { getContribution: (id: string) => unknown } | null | undefined,
  target: EventTarget | null,
): boolean {
  if (isMonacoFindWidgetVisible(editor)) return false;
  if (isEscapeOwnedByOverlay(target)) return false;
  return true;
}
