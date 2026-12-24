import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as colorUtils from "../../../common/theme/color-utils";
import { themes, type ThemeName } from "../../../common/theme/palette";
import * as spacing from "../../../common/theme/spacing";
import * as typography from "../../../common/theme/typography";

// w23-routine/467: on an entry that is not a transaction (a price, an event),
// the page's one action was drawn as the "no data" sentence, grey and right
// under the source, in a tap box one line of text high (17 pt). The screen runs
// hooks this runner cannot execute, so the action is found in its source and
// measured with the screen's real styles.
const file = path.join(__dirname, "..", "transaction-detail-screen.tsx");
const text = fs.readFileSync(file, "utf8");

// Inert stand-in for every import getStyles does not need a value from.
const stub: any = new Proxy(function () {}, {
  get: (_target, key) =>
    key === "__esModule" ? true : key === Symbol.toPrimitive ? () => 0 : stub,
  apply: () => stub,
});
const modules: Record<string, unknown> = {
  "react-native": { StyleSheet: { create: (styles: unknown) => styles } },
  "@/common/theme": {
    ...colorUtils,
    ...spacing,
    ...typography,
    fonts: {},
  },
  "@/common/theme/spacing": spacing,
};
const sandbox: Record<string, any> = vm.createContext({
  exports: {},
  require: (id: string) => modules[id] ?? stub,
});
vm.runInContext(
  `${
    ts.transpileModule(text, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    }).outputText
  }\nexports.getStyles = getStyles;`,
  sandbox,
);
const stylesIn = (name: ThemeName): Record<string, any> =>
  sandbox.exports.getStyles(themes[name].colorTheme);

/** The one `<tag>` under `root` whose source includes `needle`. */
function element(root: ts.Node, tag: string, needle: string): ts.JsxElement {
  const found: ts.JsxElement[] = [];
  (function visit(node: ts.Node) {
    if (
      ts.isJsxElement(node) &&
      node.openingElement.tagName.getText() === tag &&
      node.getText().includes(needle)
    ) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  })(root);
  expect(found.length).toBe(1);
  return found[0];
}

/** The source of an element's `{…}` attribute, or "" for one it does not set. */
function attribute(node: ts.JsxElement, name: string): string {
  const found = node.openingElement.attributes.properties
    .filter(ts.isJsxAttribute)
    .find((attr) => attr.name.getText() === name);
  return /^\{([^]+)\}$/.exec(found?.initializer?.getText() ?? "")?.[1] ?? "";
}

/** The key in `style={styles.<key>}`, or "" for an element with no style. */
const styleKey = (node: ts.JsxElement, name = "style"): string =>
  /^styles\.(\w+)$/.exec(attribute(node, name))?.[1] ?? "";

const screen = ts.createSourceFile(
  file,
  text,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);

describe("the edit action under an entry's source", () => {
  const button = element(screen, "Pressable", "{editLabel}");
  const label = element(button, "Text", "{editLabel}");

  for (const name of ["light", "dark"] as ThemeName[]) {
    it(`is drawn as an action, not as the "no data" sentence, in ${name}`, () => {
      const theme = themes[name].colorTheme;
      const styles = stylesIn(name);
      const drawn = styles[styleKey(label)];
      expect(drawn.color).toBe(theme.primary);
      expect(drawn.fontWeight).toBe(typography.fontWeights.medium);
      expect(
        colorUtils.contrastRatio(
          drawn.color,
          styles.container.backgroundColor,
        ) >= 4.5,
      ).toBe(true);
      expect(styles.stateText.color).toBe(theme.black80);
    });
  }

  it("takes taps in a box of at least 44 pt, its label clear of the source", () => {
    const styles = stylesIn("light");
    const box = styles[styleKey(button)] ?? {};
    const padding = box.paddingVertical ?? 0;
    // A line of text is at least as tall as its type.
    const line = styles[styleKey(label)].fontSize;
    expect(line + padding * 2 >= spacing.iconActionSize).toBe(true);
    expect(padding >= spacing.space.lg).toBe(true);
  });
});

// w23-routine/468: the source was drawn in the box made for a skeleton or one
// sentence, which does not scroll, so a query longer than the screen lost its
// end and the edit action under it.
describe("an entry's source that is taller than the screen", () => {
  it("scrolls, with the edit action at its end", () => {
    const page = element(screen, "ScrollView", "{editLabel}");
    const source = page.getText().indexOf("{entrySourceText(sourceSlice)}");
    expect(source > 0).toBe(true);
    expect(source < page.getText().indexOf("{editLabel}")).toBe(true);

    const styles = stylesIn("light");
    const content = styles[styleKey(page, "contentContainerStyle")];
    // Content held to the height of the screen has nothing to scroll to.
    for (const key of ["flex", "height", "maxHeight"]) {
      expect(content[key]).toBe(undefined);
    }
    expect(content.paddingBottom).toBe(styles.scrollContent.paddingBottom);
  });

  it("starts where the page's skeleton and its one sentence do", () => {
    const styles = stylesIn("light");
    const page = element(screen, "ScrollView", "{editLabel}");
    const content = styles[styleKey(page, "contentContainerStyle")];
    const state = styles.stateContainer;
    expect(content.paddingTop).toBe(state.paddingTop);
    expect(content.paddingHorizontal).toBe(state.paddingHorizontal);
  });
});

// w23-routine/472: the two notices' links were bare Texts, so each took taps on
// its 16 pt line alone.
describe("a notice's link", () => {
  for (const [label, notice] of [
    ["transactionErrorOpenFile", "errorBanner"],
    ["pluginCopyOpenSource", "copyNotice"],
  ]) {
    it(`takes taps in a box of at least 44 pt around ${label}`, () => {
      const needle = `{t("${label}")}`;
      const button = element(screen, "Pressable", needle);
      const slop = vm.runInContext(
        `(${attribute(button, "hitSlop")})`,
        sandbox,
      );
      const styles = stylesIn("light");
      const drawn = styles[styleKey(element(button, "Text", needle))];
      // The drawing the slop is measured from: one 16 pt line of 13 pt type.
      expect(drawn.fontSize).toBe(13);
      expect(16 + slop.top + slop.bottom >= spacing.iconActionSize).toBe(true);
      // It stops short of the message above, whose text can be selected, and of
      // whatever follows the notice.
      const { gap, padding, borderWidth, marginBottom } = styles[notice];
      expect(slop.top <= gap).toBe(true);
      expect(slop.bottom <= padding + borderWidth + marginBottom).toBe(true);
    });
  }
});
