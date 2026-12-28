import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "@/common/lib/utils/utils";
import { EditorLinesSkeleton } from "./file-loading-error-views";
import { MonacoEditor as Editor } from "@/common/components/monaco-editor";
import type * as monaco from "monaco-editor";
import { useTranslations } from "@/common/hooks/use-translations";
import { isPlatformShortcut } from "@/common/lib/keyboard-shortcuts";
import { matchesShortcutLetter } from "@/common/lib/keyboard/matches-shortcut-letter";
import { EditorKeyboardHint } from "../../../shared/components/editor-keyboard-hint";
import { useEditorKeyboardExit } from "../../../shared/hooks/use-editor-keyboard-exit";
import { useFileEditorOptions } from "../../../shared/hooks/use-file-editor-options";
import { getFileLanguage } from "../../../shared/lib/utils";
import { registerBeancountLanguage } from "@/common/lib/editor/monaco-beancount-language-vscode";
import { useBeancountEditorTheme } from "@/common/lib/editor/beancount-editor-theme";
import { registerEditorShortcuts } from "@/common/lib/editor/monaco-beancount-actions";
import {
  attachBeancountSuggestions,
  type BeancountSuggestions,
} from "@/common/lib/editor/monaco-beancount-completion";
import { beancountErrorsToMarkers, type FileError } from "./text-editor-utils";

export interface ContentEditorProps {
  content: string;
  filename: string;
  setEditedContent?: (content: string) => void;
  lineNumber?: number;
  readOnly?: boolean;
  /**
   * Refuses typing while a save is in flight. Unlike `readOnly` it keeps the
   * caret and the editor's look: the reader is still editing.
   */
  locked?: boolean;
  /** Focus the editor once it shows; off when a file is only opened. */
  autoFocus?: boolean;
  /** Names to complete in a Beancount file. */
  suggestions?: BeancountSuggestions;
  /** The scroll and caret this file was left at, and where to keep them. */
  viewState?: {
    read: () => monaco.editor.ICodeEditorViewState | null;
    write: (state: monaco.editor.ICodeEditorViewState | null) => void;
  };
  onSave?: (content: string) => void;
  onEditorMount?: (
    editor: monaco.editor.IStandaloneCodeEditor,
    monaco: typeof import("monaco-editor"),
  ) => void;
  onScrollChange?: (lineNumber: number) => void;
  errors?: FileError[];
}

/**
 * Show a linked line: centred, lit, with the caret at its end (on its first
 * word, the caret lit up every match of that word on screen). Returns the
 * highlight's decorations, which replace `previous`.
 */
function showLine(
  editor: monaco.editor.IStandaloneCodeEditor,
  monacoApi: typeof import("monaco-editor"),
  line: number,
  previous: string[],
): string[] {
  editor.revealLineInCenter(line);
  const model = editor.getModel();
  if (model) {
    editor.setPosition({
      lineNumber: line,
      column: model.getLineMaxColumn(line),
    });
  }
  return editor.deltaDecorations(previous, [
    {
      range: new monacoApi.Range(line, 1, line, 1),
      options: {
        isWholeLine: true,
        className: "highlighted-line",
        inlineClassName: "highlighted-line-inline",
      },
    },
  ]);
}

function pinInitialEnd(editor: monaco.editor.IStandaloneCodeEditor) {
  const domNode = editor.getDomNode();
  const interactions = ["wheel", "pointerdown", "keydown"] as const;
  let frame: number | undefined;

  const revealEnd = () => {
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      // Monaco clamps the position to the bottom, including a wrapped last line.
      editor.setScrollTop(editor.getScrollHeight());
    });
  };
  const stop = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    for (const listener of listeners) listener?.dispose();
    for (const event of interactions)
      domNode?.removeEventListener(event, stop, true);
  };
  const listeners = [
    editor.onDidLayoutChange?.(revealEnd),
    editor.onDidContentSizeChange?.(({ contentHeightChanged }) => {
      if (contentHeightChanged) revealEnd();
    }),
    editor.onDidChangeCursorPosition?.(stop),
    editor.onDidChangeModelContent?.(stop),
    editor.onDidChangeModel?.(stop),
    editor.onDidDispose?.(stop),
  ];
  // A scroll event can also come from Monaco moving the viewport during reflow.
  // Capture the reader's input before Monaco handles the gesture or key.
  for (const event of interactions) {
    domNode?.addEventListener(event, stop, { capture: true, passive: true });
  }
  return { dispose: stop };
}

export const TextEditor = ({
  content,
  filename,
  setEditedContent,
  lineNumber,
  readOnly = false,
  locked = false,
  autoFocus = true,
  suggestions,
  viewState,
  onSave,
  onEditorMount,
  onScrollChange,
  errors = [],
}: ContentEditorProps) => {
  const { t } = useTranslations();
  const decorationsRef = useRef<string[]>([]);
  // The linked line the editor last showed.
  const shownLineRef = useRef(lineNumber);
  const errorLinesRef = useRef<string[]>([]);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof import("monaco-editor") | null>(null);
  const [editorMounted, setEditorMounted] = useState(false);
  // The editor stays hidden (its space kept) until it has scrolled to where
  // it opens, a ledger's end or the linked line: shown at once, it painted
  // line 1 and then jumped, a layout shift on every open. Focus waits too,
  // since a hidden element cannot take it.
  const [shown, setShown] = useState(false);
  const focusWhenShownRef = useRef(false);
  const isProgrammaticScrollRef = useRef(false);
  const initialEndRef = useRef<monaco.IDisposable | null>(null);

  const language = getFileLanguage(filename);
  const theme = useBeancountEditorTheme();

  // Mark the errors, on the lines they name.
  const showErrors = useCallback(() => {
    const editor = editorRef.current;
    const monacoInstance = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monacoInstance || !model) return;

    const markers = beancountErrorsToMarkers(errors, monacoInstance);
    monacoInstance.editor.setModelMarkers(model, "beancount", markers);
    // Tint each error's line, gutter included, so it stands out when the
    // reader scrolls or jumps to it (the squiggle alone is easy to miss).
    const lines = [...new Set(errors.map((error) => error.lineno ?? 0))].filter(
      (line) => line > 0 && line <= model.getLineCount(),
    );
    errorLinesRef.current = editor.deltaDecorations(
      errorLinesRef.current,
      lines.map((line) => ({
        range: new monacoInstance.Range(line, 1, line, 1),
        options: {
          isWholeLine: true,
          className: "ledger-error-line",
          marginClassName: "ledger-error-line",
        },
      })),
    );
  }, [errors]);

  useEffect(() => {
    if (editorMounted) showErrors();
  }, [editorMounted, showErrors]);

  // Typing carries the marks along with their lines. Text replaced as a whole
  // (Discard, Load latest, another writer's change) sweeps them all to its
  // end, so they go back to the lines they name. The editor takes new text in
  // its own effect, which runs before this one. It keeps the line ending it
  // opened with, though, and would save the new text with that one.
  const typedRef = useRef(content);
  useEffect(() => {
    if (content === typedRef.current) return;
    typedRef.current = content;
    const model = editorRef.current?.getModel();
    if (model && monacoRef.current) {
      const { CRLF, LF } = monacoRef.current.editor.EndOfLineSequence;
      model.setEOL(content.includes("\r\n") ? CRLF : LF);
    }
    showErrors();
  }, [content, showErrors]);

  // Toggle the read-only cursor-hiding class reactively. A single editor
  // instance is shared across view/edit modes, so the caret must be hidden or
  // shown whenever `readOnly` flips rather than only once on mount.
  useEffect(() => {
    const domNode = editorRef.current?.getDomNode();
    if (!domNode) return;
    domNode.classList.toggle("hide-cursor", readOnly);
  }, [readOnly, editorMounted]);

  const { tabLeaves, hintId, watchKeys } = useEditorKeyboardExit(!readOnly);

  // Handle document-level keyboard shortcuts:
  //   Cmd+F  — open Monaco find widget (all modes; only when editor is focused)
  //   Cmd+S  — save file (edit mode only)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isPlatformShortcut(e, "f")) {
        if (!editorRef.current?.hasTextFocus()) return;
        e.preventDefault();
        e.stopPropagation();
        editorRef.current.trigger("keyboard", "actions.find", {});
        return;
      }

      if (readOnly) return;

      if ((e.ctrlKey || e.metaKey) && matchesShortcutLetter(e, "s") && onSave) {
        e.preventDefault();
        e.stopPropagation();
        const currentContent = editorRef.current?.getValue();
        if (currentContent !== undefined) onSave(currentContent);
        return;
      }
    };

    document.addEventListener("keydown", handleKeyDown, { capture: true });
    return () =>
      document.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [readOnly, onSave]);

  // Each editor says which ledger it completes from; the provider is shared.
  useEffect(() => {
    if (!editorMounted || !editorRef.current || !suggestions) return;
    attachBeancountSuggestions(editorRef.current, suggestions);
  }, [editorMounted, suggestions]);
  // ⌘D, registered once on mount, aligns at the ledger's column as it is now.
  const suggestionsRef = useRef(suggestions);
  useLayoutEffect(() => {
    suggestionsRef.current = suggestions;
  }, [suggestions]);

  // Keep the reader's place for when they come back to this file. A layout
  // effect's cleanup runs before the editor is disposed.
  const viewStateRef = useRef(viewState);
  useLayoutEffect(() => {
    viewStateRef.current = viewState;
  }, [viewState]);
  useLayoutEffect(
    () => () => {
      const editor = editorRef.current;
      if (editor) viewStateRef.current?.write(editor.saveViewState?.() ?? null);
    },
    [],
  );

  const handleEditorMount = (
    editor: monaco.editor.IStandaloneCodeEditor,
    monaco: typeof import("monaco-editor"),
  ) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    watchKeys(editor);

    if (onScrollChange) {
      editor.onDidScrollChange(() => {
        if (isProgrammaticScrollRef.current) return;
        const visibleRanges = editor.getVisibleRanges();
        if (visibleRanges.length > 0) {
          onScrollChange(visibleRanges[0].startLineNumber);
        }
      });
    }

    watchWidth(editor, monaco);

    // Register once on mount so the shortcuts are available in edit mode even
    // when the (persistent) editor first mounted in read-only mode. In
    // read-only mode the edit-oriented commands are effectively no-ops.
    registerEditorShortcuts(editor, monaco, () =>
      suggestionsRef.current?.currencyColumn(),
    );

    // Force-set language after mount for Beancount files
    if (language === "beancount") {
      const model = editor.getModel();
      if (model) monaco.editor.setModelLanguage(model, "beancount");
    }

    if (readOnly) {
      editor.getDomNode()?.classList.add("hide-cursor");
    }

    if (errors.length > 0) {
      const model = editor.getModel();
      if (model) {
        const markers = beancountErrorsToMarkers(errors, monaco);
        monaco.editor.setModelMarkers(model, "beancount", markers);
      }
    }

    // Monaco measured its box when it was created, before the page had given
    // it a height. Centred in that 5px view, a linked line went to the top,
    // under the sticky heading, and the resize that followed kept it there
    // (w5/1242). Measure the box first, and centre the line again if it is
    // resized before it shows.
    editor.layout();
    let stopCentring: monaco.IDisposable | undefined;
    const savedView = viewState?.read() ?? null;
    shownLineRef.current = lineNumber;
    if (lineNumber && lineNumber > 0) {
      decorationsRef.current = showLine(
        editor,
        monaco,
        lineNumber,
        decorationsRef.current,
      );
      stopCentring = editor.onDidLayoutChange(() =>
        editor.revealLineInCenter(lineNumber),
      );
      focusWhenShownRef.current = true;
    } else if (savedView) {
      // Opened before: continue where it was left.
      editor.restoreViewState(savedView);
      if (!readOnly && autoFocus) focusWhenShownRef.current = true;
    } else if (language === "beancount") {
      // No target line: a ledger is chronological, so scroll to the end where
      // the latest transactions are. Other text (a README, a config) reads
      // from the top and keeps Monaco's line-1 start.
      const model = editor.getModel();
      if (model) {
        const lastLine = model.getLineCount();
        editor.revealLine(lastLine);
        // Set while reading too: Edit then continues where new entries go.
        editor.setPosition({
          lineNumber: lastLine,
          column: model.getLineMaxColumn(lastLine),
        });
        initialEndRef.current = pinInitialEnd(editor);
        if (!readOnly) focusWhenShownRef.current = autoFocus;
      }
    } else if (!readOnly) {
      focusWhenShownRef.current = autoFocus;
    }

    onEditorMount?.(editor, monaco);
    setEditorMounted(true);
    // Monaco paints on the next frame; show it the frame after.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        stopCentring?.dispose();
        setShown(true);
      }),
    );
  };

  // A line linked while the file stays open (Back, a pasted link) shows the
  // same way. A mode switch keeps the line, so it never moves the view.
  useEffect(() => {
    const editor = editorRef.current;
    const monacoApi = monacoRef.current;
    if (!editor || !monacoApi || lineNumber === shownLineRef.current) return;
    shownLineRef.current = lineNumber;
    if (!lineNumber || lineNumber <= 0) return;
    initialEndRef.current?.dispose();
    initialEndRef.current = null;
    decorationsRef.current = showLine(
      editor,
      monacoApi,
      lineNumber,
      decorationsRef.current,
    );
  }, [lineNumber]);

  useEffect(() => {
    if (!shown || !focusWhenShownRef.current) return;
    focusWhenShownRef.current = false;
    editorRef.current?.focus();
  }, [shown]);

  const { options: baseOptions, watchWidth } = useFileEditorOptions(language);
  const editorOptions: monaco.editor.IStandaloneEditorConstructionOptions = {
    ...baseOptions,
    tabFocusMode: tabLeaves,
    readOnly: readOnly || locked,
    domReadOnly: readOnly || locked,
    cursorStyle: readOnly ? "line-thin" : "line",
    cursorWidth: readOnly ? 0 : undefined,
    renderLineHighlight: readOnly ? "none" : "all",
    occurrencesHighlight: readOnly ? "off" : "singleFile",
    selectionHighlight: !readOnly,
    renderValidationDecorations: "on",
  };

  return (
    <div className="relative h-full">
      {/* Grey lines hold the editor's place until it shows, under the
          editor so a load failure's alert still sits on top. */}
      {!shown && (
        <div className="absolute inset-0 flex">
          <EditorLinesSkeleton />
        </div>
      )}
      <div className="relative z-10 h-full">
        <Editor
          ariaLabel={t("ledgerEditor.fileContentsLabel", { path: filename })}
          // Only Monaco's own box hides until it is in place; the wrapper's
          // loading message and a failure's alert stay visible.
          className={cn(
            "h-full",
            readOnly && "[&_.monaco-editor_.cursor]:hidden!",
            !shown && "invisible",
          )}
          language={language}
          value={content}
          onChange={(value) => {
            typedRef.current = value || "";
            setEditedContent?.(value || "");
          }}
          theme={theme}
          loading={
            <span className="sr-only" role="status">
              {t("common.loadingData")}
            </span>
          }
          beforeMount={(monaco) => {
            registerBeancountLanguage(monaco);
            monaco.editor.setTheme(theme);
          }}
          onMount={handleEditorMount}
          options={editorOptions}
        />
      </div>
      {!readOnly && <EditorKeyboardHint id={hintId} shown={tabLeaves} />}
    </div>
  );
};
