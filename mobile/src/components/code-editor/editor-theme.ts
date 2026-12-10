import type { EditorTheme } from "@/types/theme-props";

/**
 * Whether two editor themes paint identically.
 *
 * The editor runs in an Expo DOM component, and the bridge re-serializes every
 * prop on each native render, so `editorTheme` arrives as a NEW object every
 * time the host screen re-renders (keyboard, dirty flag, …). Reference
 * equality would reconfigure CodeMirror's theme compartment on each of those
 * renders, appending dead style modules to the WebView and re-highlighting the
 * document; comparing by value keeps reconfiguration to real theme changes.
 */
export function isSameEditorTheme(a: EditorTheme, b: EditorTheme): boolean {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof EditorTheme)[];
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => a[key] === b[key]);
}

/**
 * The spec the editor hands `EditorView.theme` for one editor theme.
 *
 * `drawSelection()` paints the selection as `.cm-selectionBackground` boxes,
 * and while the editor has focus CodeMirror's base theme colours them with
 * `&light|&dark.cm-focused > .cm-scroller > .cm-selectionLayer
 * .cm-selectionBackground`. A bare `.cm-selectionBackground` rule loses to
 * that, so the palette's selection never showed under focus (w23-routine/341).
 * Keying the rule with the same selector ties it, and the view mounts its base
 * theme before this one, so this one wins. No `::selection` rule:
 * `drawSelection()` hides the native selection with `!important`.
 */
export function editorThemeSpec(
  c: EditorTheme,
  fontSize: number,
): Record<string, Record<string, string>> {
  return {
    "&": {
      color: c.foreground,
      backgroundColor: c.background,
      height: "100%",
    },
    ".cm-content": {
      caretColor: c.cursor,
      fontFamily: "Menlo, Monaco, 'Courier New', monospace",
      fontSize: `${fontSize}px`,
      lineHeight: "1.6",
      padding: "4px 8px",
    },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: c.cursor },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
      { backgroundColor: c.selection },
    ".cm-activeLine": { backgroundColor: c.lineHighlight },
    ".cm-gutters": {
      fontSize: `${fontSize}px`,
      backgroundColor: c.gutterBackground,
      color: c.gutterForeground,
      borderRight: `1px solid ${c.gutterBorder}`,
    },
    ".cm-activeLineGutter": { color: c.foreground },
    ".cm-scroller": { overflow: "auto" },
    ".cm-editor": { height: "100%" },
  };
}
