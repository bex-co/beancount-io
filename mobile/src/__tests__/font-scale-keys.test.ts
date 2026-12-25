import fs from "fs";
import path from "path";
import ts from "typescript";

const sourceRoot = path.join(__dirname, "..");

/**
 * Keying a Text on `fontScale` remounts it on a live text-size change. Two
 * siblings keyed on the same expression share a key, which React rejects:
 * Transaction Filters logged "two children with the same key, `1`" as soon as
 * its range error appeared beside the section title (w21/026). Every scale key
 * among one parent's children must differ.
 */
function tsxFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" || entry.name === "generated-graphql"
        ? []
        : tsxFiles(full);
    }
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

/** JSX elements a parent renders directly, looking through `{cond ? … : …}`. */
function childElements(node: ts.Node): ts.JsxOpeningLikeElement[] {
  if (ts.isJsxElement(node)) return [node.openingElement];
  if (ts.isJsxSelfClosingElement(node)) return [node];
  if (ts.isJsxFragment(node)) return node.children.flatMap(childElements);
  const found: ts.JsxOpeningLikeElement[] = [];
  ts.forEachChild(node, (child) => {
    found.push(...childElements(child));
  });
  return found;
}

const keyOf = (element: ts.JsxOpeningLikeElement) =>
  element.attributes.properties
    .filter(ts.isJsxAttribute)
    .find((attr) => attr.name.getText() === "key")
    ?.initializer?.getText();

const TEXTS = new Set(["Text", "Animated.Text", "AccountText"]);
/** Keys the label it is given. */
const KEYED_HOSTS = new Set(["Button"]);
const UNKEYED: Record<string, string> = {
  "components/account-text/index.tsx": "drawn under its callers' keys",
  "components/ledger-tabs/index.tsx": "Android's tab bar; iOS draws its own",
};

/**
 * iOS keeps a Text's size when the text size changes while the app is open,
 * unless the Text mounts again, and then cuts it. That was found one screen at
 * a time (w21/015 to w23-routine/529). This lists every Text of a source which
 * has no key on `fontScale` at or above it in that source. AmountText,
 * InlineError and Button key their own.
 */
function scaledTexts(code: string): { all: number; unkeyed: string[] } {
  const source = ts.createSourceFile(
    "screen.tsx",
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  // `fontScale`, and the variables that spell it out (`captionScope`).
  const names = new Set(["fontScale"]);
  // A choice made from the scale (`stacked`) is not the scale: it stays the
  // same through most changes, and so does an element keyed on it.
  const holdsScale = (node: ts.Node): boolean => {
    if (ts.isIdentifier(node)) return names.has(node.text);
    if (ts.isPropertyAccessExpression(node)) return holdsScale(node.name);
    const isSpelledOut =
      ts.isTemplateExpression(node) ||
      ts.isTemplateSpan(node) ||
      ts.isArrayLiteralExpression(node) ||
      ts.isJsxExpression(node) ||
      (ts.isCallExpression(node) &&
        node.expression.getText() === "JSON.stringify");
    return isSpelledOut && Boolean(ts.forEachChild(node, holdsScale));
  };
  const attribute = (element: ts.JsxOpeningLikeElement, name: string) =>
    element.attributes.properties
      .filter(ts.isJsxAttribute)
      .find((attr) => attr.name.getText() === name)?.initializer;

  let all = 0;
  const unkeyed: string[] = [];
  (function visit(node: ts.Node, keyed: boolean) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      holdsScale(node.initializer)
    ) {
      names.add(node.name.text);
    }
    const element = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : null;
    if (element) {
      const tag = element.tagName.getText();
      const key = attribute(element, "key");
      keyed ||= KEYED_HOSTS.has(tag) || Boolean(key && holdsScale(key));
      const isFixed = attribute(element, "allowFontScaling")
        ?.getText()
        .includes("false");
      if (TEXTS.has(tag) && !isFixed) {
        all++;
        if (!keyed) {
          const at = source.getLineAndCharacterOfPosition(element.getStart());
          unkeyed.push(`${at.line + 1} ${node.getText().slice(0, 60)}`);
        }
        // A Text inside it is measured with it.
        return;
      }
    }
    ts.forEachChild(node, (child) => visit(child, keyed));
  })(source, false);
  return { all, unkeyed };
}

describe("fontScale keys", () => {
  const files = [sourceRoot, path.join(sourceRoot, "..", "app")].flatMap(
    tsxFiles,
  );

  it("never repeat among one parent's children", () => {
    const collisions: string[] = [];
    for (const file of files) {
      const source = ts.createSourceFile(
        file,
        fs.readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node)) {
          const keys = node.children
            .flatMap(childElements)
            .map(keyOf)
            .filter((key): key is string =>
              Boolean(key?.includes("fontScale")),
            );
          const repeated = keys.filter((key, i) => keys.indexOf(key) !== i);
          for (const key of new Set(repeated)) {
            collisions.push(
              `${path.relative(sourceRoot, file)}:${
                source.getLineAndCharacterOfPosition(node.getStart()).line + 1
              } ${key}`,
            );
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(collisions).toEqual([]);
  });

  const screens = files.map((file) => ({
    file: path.relative(sourceRoot, file),
    ...scaledTexts(fs.readFileSync(file, "utf8")),
  }));

  it("stand on or above every text", () => {
    // Add key={`<name>-${fontScale}`} to each Text listed, with fontScale from
    // useWindowDimensions(). Never key a TextInput or a block that holds one:
    // the remount would drop its focus and the keyboard.
    expect(
      screens
        .filter(({ file }) => !(file in UNKEYED))
        .flatMap(({ file, unkeyed }) =>
          unkeyed.map((text) => `${file}:${text}`),
        ),
    ).toEqual([]);
  });

  it("are looked for on the app's texts", () => {
    // 409 when written: finding none would pass the test above.
    expect(screens.reduce((sum, { all }) => sum + all, 0) > 200).toBe(true);
    for (const file of Object.keys(UNKEYED)) {
      expect(
        screens.find((screen) => screen.file === file)?.unkeyed.length,
      ).toBe(1);
    }
  });

  const unkeyed = (body: string) =>
    scaledTexts(
      `const Screen = () => {
         const { fontScale } = useWindowDimensions();
         const stacked = prefersStackedLayout(fontScale);
         const scope = JSON.stringify([\`\${ledger}|\${fontScale}\`, null]);
         return <View>${body}</View>;
       };`,
    ).unkeyed.length;

  it("are missed on a text without one, or with one that a change can leave as it is", () => {
    expect(unkeyed("<Text>a</Text>")).toBe(1);
    expect(unkeyed('<Text key="a">a</Text>')).toBe(1);
    expect(unkeyed('<AccountText account="a" />')).toBe(1);
    expect(unkeyed("<Animated.Text>a</Animated.Text>")).toBe(1);
    expect(
      unkeyed('<View key={stacked ? "a" : "b"}><Text>a</Text></View>'),
    ).toBe(1);
    expect(
      unkeyed("<Text key={prefersStackedLayout(fontScale)}>a</Text>"),
    ).toBe(1);
    expect(unkeyed("<Text key={`a-${fontScale}`}>a</Text><Text>b</Text>")).toBe(
      1,
    );
    expect(unkeyed("<List empty={<Text>a</Text>} />")).toBe(1);
  });

  it("are seen on the text, on a parent and through a variable", () => {
    expect(unkeyed("<Text key={fontScale}>a</Text>")).toBe(0);
    expect(unkeyed("<Text key={`a-${fontScale}`}>a<Text>b</Text></Text>")).toBe(
      0,
    );
    expect(unkeyed("<View key={`a-${fontScale}`}><Text>a</Text></View>")).toBe(
      0,
    );
    expect(unkeyed("<View key={scope}><Text>a</Text></View>")).toBe(0);
    expect(unkeyed("<Button><Text>a</Text></Button>")).toBe(0);
    expect(unkeyed("<Text allowFontScaling={false}>a</Text>")).toBe(0);
  });
});
