import { useCallback, useEffect, useId, useRef, useState } from "react";
import type * as monaco from "monaco-editor";
import { isCompositionKey } from "@/common/lib/keyboard/is-composition-key";
import { isEscapeForEditor } from "../../file-editor/components/ledger-file-view/text-editor-utils";

/**
 * The keyboard's way out of an editor, where Tab indents (WCAG 2.1.2): Escape
 * hands the next Tab (or Shift+Tab) back to the page, and any other key takes
 * it back. Every editor that can be typed in needs it: call `watchKeys` when
 * it mounts, pass `tabLeaves` as its `tabFocusMode`, and render
 * `EditorKeyboardHint` beside it, which says so.
 */
export function useEditorKeyboardExit(enabled: boolean) {
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  // Monaco's composition lifecycle, which also covers its native EditContext
  // host, whose Escape arrives with isComposing=false (w4/291).
  const composingRef = useRef(false);
  // The editor to describe: a page can close one and open another.
  const [described, setDescribed] =
    useState<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [tabLeaves, setTabLeaves] = useState(false);
  const hintId = useId();

  // Escape is heard after Monaco, not before: its suggestions, Go to Line,
  // Find and parameter hints handle their own Escape and stop it there, so
  // only an Escape no editor widget claimed counts (w4/968).
  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // An input method's Escape cancels its composition.
      if (composingRef.current || isCompositionKey(e)) return;
      if (!editorRef.current?.hasTextFocus?.()) return;
      if (!isEscapeForEditor(editorRef.current, e.target)) return;
      setTabLeaves(true);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      setTabLeaves(false);
    };
  }, [enabled]);

  // Monaco's own input names the way out for a screen reader.
  useEffect(() => {
    const input = described
      ?.getDomNode?.()
      ?.querySelector(".native-edit-context, textarea.inputarea");
    if (enabled) input?.setAttribute("aria-describedby", hintId);
    else input?.removeAttribute("aria-describedby");
  }, [enabled, described, hintId]);

  const watchKeys = useCallback(
    (editor: monaco.editor.IStandaloneCodeEditor) => {
      // Once per editor, however often its mount is reported.
      if (editorRef.current === editor) return;
      editorRef.current = editor;
      composingRef.current = false;
      editor.onDidCompositionStart?.(() => {
        composingRef.current = true;
      });
      editor.onDidCompositionEnd?.(() => {
        composingRef.current = false;
      });
      // Any other key, or leaving, makes Tab indent again. Monaco stops many
      // keys before the document hears them, so the editor reports its own.
      editor.onKeyDown?.(({ browserEvent }) => {
        if (!["Escape", "Tab", "Shift"].includes(browserEvent.key)) {
          setTabLeaves(false);
        }
      });
      editor.onDidBlurEditorText?.(() => setTabLeaves(false));
      setDescribed(editor);
    },
    [],
  );

  return { tabLeaves, hintId, watchKeys };
}
