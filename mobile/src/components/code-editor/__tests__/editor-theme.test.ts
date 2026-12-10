import fs from "fs";
import { themes } from "../../../common/theme/palette";
import { editorThemeSpec, isSameEditorTheme } from "../editor-theme";
import type { EditorTheme } from "@/types/theme-props";

const light: EditorTheme = {
  dark: false,
  background: "#fff",
  foreground: "#111",
  selection: "#cce",
  cursor: "#000",
  lineHighlight: "#eee",
  gutterBackground: "#fafafa",
  gutterForeground: "#888",
  gutterBorder: "#ddd",
  comment: "#999",
  keyword: "#00f",
  string: "#080",
  number: "#808",
  account: "#048",
  tag: "#840",
  currency: "#480",
};

describe("isSameEditorTheme", () => {
  it("treats a re-serialized copy of the same theme as equal", () => {
    // The DOM bridge hands the editor a fresh object on every native render.
    expect(isSameEditorTheme(light, JSON.parse(JSON.stringify(light)))).toBe(
      true,
    );
  });

  it("detects a real theme change", () => {
    expect(
      isSameEditorTheme(light, { ...light, dark: true, background: "#000" }),
    ).toBe(false);
    expect(isSameEditorTheme(light, { ...light, keyword: "#f00" })).toBe(false);
  });
});

/**
 * The selectors CodeMirror's base theme paints `.cm-selectionBackground`
 * with, `&light`/`&dark` scope and all, read from the installed
 * `@codemirror/view` so an upgrade that changes them fails here.
 */
function baseSelectionSelectors(): string[] {
  const source = fs.readFileSync(require.resolve("@codemirror/view"), "utf8");
  return [
    ...source.matchAll(
      /"(&(?:light|dark)[^"]*\.cm-selectionBackground)":\s*\{\s*background:/gu,
    ),
  ].map((match) => match[1]);
}

describe("editorThemeSpec selection (w23-routine/341)", () => {
  it("reads CodeMirror's focused selection rule from the installed package", () => {
    const focused = baseSelectionSelectors().filter((selector) =>
      selector.includes(".cm-focused"),
    );
    expect(focused.length).toBe(2);
  });

  it("paints the palette's selection under every base selection rule, focused included", () => {
    for (const theme of [
      themes.light.colorTheme.editor,
      themes.dark.colorTheme.editor,
    ]) {
      const spec = editorThemeSpec(theme, 14);
      for (const base of baseSelectionSelectors()) {
        // `&light` and `&dark` scope to one class, as `&` does, so the same
        // selector ties on specificity and the later-mounted theme wins. A
        // part without `&` is scoped as `& <part>`, as `EditorView.theme` does.
        const wanted = base.replace(/^&(?:light|dark)/u, "&");
        const keys = Object.keys(spec).filter((key) =>
          key
            .split(",")
            .map((part) => part.trim())
            .some(
              (part) => (part.includes("&") ? part : `& ${part}`) === wanted,
            ),
        );
        expect([base, keys.length]).toEqual([base, 1]);
        expect([base, spec[keys[0]].backgroundColor]).toEqual([
          base,
          theme.selection,
        ]);
      }
    }
  });
});
