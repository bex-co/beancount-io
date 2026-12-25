import fs from "fs";
import path from "path";
import ts from "typescript";

// A Text that its parents stretch past its words starts at the physical left in
// Persian unless a style aligns it (LEADING_TEXT_ALIGN in common/rtl.ts). That
// was found one screen at a time (w0/049, w21/019, w21/037, w23-routine/279 to
// 304) until w23-routine/527 read every screen's source for it, as this does.
//
// It reports only what one file proves: every parent up to the component's root
// is known to stretch its child. Not seen: a Text beside others in a row or in a
// centred column, which is as wide as its words until it wraps, and a style that
// comes from another file. `leading-text-align.test.ts` pins such ones by name.
const sourceRoot = path.join(__dirname, "..");
// AmountText aligns itself; these draw with the style they are given.
const TEXTS = new Set(["Text", "AccountText", "InlineError"]);

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

function tsxFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return ["__tests__", "generated-graphql"].includes(entry.name)
        ? []
        : tsxFiles(full);
    }
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

/** The stretched texts of a source, and those of them that nothing aligns. */
function stretchedTexts(code: string): { all: number; unaligned: string[] } {
  const source = ts.createSourceFile(
    "screen.tsx",
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const blocks = new Map<string, ts.Expression[]>();
  const variables = new Map<string, ts.Expression[]>();
  const add = (
    map: Map<string, ts.Expression[]>,
    name: string,
    value: ts.Expression,
  ) => map.set(name, [...(map.get(name) ?? []), value]);
  (function collect(node: ts.Node) {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      add(blocks, node.name.getText(), node.initializer);
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isIdentifier(node.name)
    ) {
      add(variables, node.name.text, node.initializer);
    }
    ts.forEachChild(node, collect);
  })(source);

  /** Every style object an expression can give; null marks one not found. */
  function styleObjects(
    node: ts.Node,
    depth = 0,
  ): (ts.ObjectLiteralExpression | null)[] {
    if (depth > 8) return [null];
    const follow = (next: ts.Node) => styleObjects(next, depth + 1);
    if (ts.isObjectLiteralExpression(node)) {
      return [
        node,
        ...node.properties
          .filter(ts.isSpreadAssignment)
          .flatMap((spread) => follow(spread.expression)),
      ];
    }
    if (ts.isPropertyAccessExpression(node)) {
      const found = blocks.get(node.name.text);
      if (found) return found.flatMap(follow);
      return /styles$/i.test(node.expression.getText()) ? [null] : [];
    }
    if (ts.isElementAccessExpression(node)) {
      const names = (node.argumentExpression.getText().match(/"\w+"/g) ?? [])
        .map((name) => name.slice(1, -1))
        .flatMap((name) => blocks.get(name) ?? []);
      return names.length ? names.flatMap(follow) : [null];
    }
    if (ts.isIdentifier(node)) {
      return (variables.get(node.text) ?? []).flatMap(follow);
    }
    const found: (ts.ObjectLiteralExpression | null)[] = [];
    ts.forEachChild(node, (child) => void found.push(...follow(child)));
    return found;
  }
  const attribute = (element: Opening, name: string) => {
    const found = element.attributes.properties.find(
      (attr): attr is ts.JsxAttribute =>
        ts.isJsxAttribute(attr) && attr.name.getText() === name,
    );
    return found?.initializer && ts.isJsxExpression(found.initializer)
      ? found.initializer.expression
      : undefined;
  };
  const values = (element: Opening, name: string, prop = "style") => {
    const style = attribute(element, prop);
    return (style ? styleObjects(style) : [])
      .flatMap((block) => [...(block?.properties ?? [])])
      .filter(ts.isPropertyAssignment)
      .filter((property) => property.name.getText() === name)
      .map((property) => property.initializer.getText());
  };

  /** Whether the last element is as wide as the component around it. */
  function isStretched(chain: Opening[]): boolean {
    for (let i = chain.length - 1; i >= 0; i--) {
      const element = chain[i];
      if (
        values(element, "position").length ||
        values(element, "alignSelf").some((value) => value !== '"stretch"')
      ) {
        return false;
      }
      if (i === 0) break;
      if (values(element, "width").length) return true;
      const parent = chain[i - 1];
      const prop = attribute(parent, "contentContainerStyle")
        ? "contentContainerStyle"
        : "style";
      if (values(parent, "flexDirection", prop).some((v) => /row/.test(v))) {
        if (!values(element, "flex").length) return false;
      } else if (
        values(parent, "alignItems", prop).some((v) => v !== '"stretch"')
      ) {
        return false;
      }
    }
    // A lone Text, a button or an element kept in a variable is placed by
    // whatever mounts it, as a header places its Done.
    let root: ts.Node = chain[0];
    while (!ts.isStatement(root) && !ts.isFunctionLike(root)) {
      if (ts.isVariableDeclaration(root)) return false;
      root = root.parent;
    }
    return (
      chain.length > 1 &&
      !/Pressable|Touchable/.test(chain[0].tagName.getText())
    );
  }

  let all = 0;
  const unaligned: string[] = [];
  (function visit(node: ts.Node, chain: Opening[]) {
    // What a prop renders is not laid out by the element that takes it.
    if (ts.isJsxAttribute(node)) chain = [];
    const opening = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : null;
    if (opening) {
      chain = [...chain, opening];
      if (TEXTS.has(opening.tagName.getText())) {
        const style = attribute(opening, "style");
        // Source keeps its own left edge (LTR_SOURCE), and so do the file names
        // and line numbers set in the same face (w22/041).
        const isSource =
          values(opening, "fontFamily").some((v) => /mono/.test(v)) ||
          chain.some((element) =>
            attribute(element, "style")?.getText().includes("LTR_"),
          );
        if (isStretched(chain) && !isSource) {
          all++;
          if (
            !values(opening, "textAlign").length &&
            !(style && styleObjects(style).includes(null))
          ) {
            const at = source.getLineAndCharacterOfPosition(opening.getStart());
            unaligned.push(`${at.line + 1} ${style?.getText() ?? "no style"}`);
          }
        }
        return;
      }
    }
    ts.forEachChild(node, (child) => visit(child, chain));
  })(source, []);
  return { all, unaligned };
}

describe("texts wider than their words", () => {
  const screens = [sourceRoot, path.join(sourceRoot, "..", "app")]
    .flatMap(tsxFiles)
    .map((file) => ({
      file: path.relative(sourceRoot, file),
      ...stretchedTexts(fs.readFileSync(file, "utf8")),
    }));

  it("all say where they start, centre or end", () => {
    // Add `textAlign: LEADING_TEXT_ALIGN` to the style of each one listed.
    expect(
      screens.flatMap(({ file, unaligned }) =>
        unaligned.map((text) => `${file}:${text}`),
      ),
    ).toEqual([]);
  });

  it("are found on the screens", () => {
    // 177 when written: finding none would pass the test above.
    expect(screens.reduce((sum, { all }) => sum + all, 0) > 100).toBe(true);
  });

  const screen = (body: string, styles = "") =>
    stretchedTexts(
      `const styles = StyleSheet.create({ row: { flexDirection: "row" }, middle: { alignItems: "center" }, ${styles} });
       const Screen = () => <SafeAreaView>${body}</SafeAreaView>;`,
    ).unaligned.length;

  it("are reported without an alignment, wherever their style is written", () => {
    expect(screen("<Text>a</Text>")).toBe(1);
    expect(screen("<Text style={{ color }}>a</Text>")).toBe(1);
    expect(screen("<Text style={styles.a}>a</Text>", "a: { flex: 1 }")).toBe(1);
    expect(
      screen('<InlineError style={styles[tone ?? "a"]} />', "a: { color }"),
    ).toBe(1);
    expect(
      screen(
        "<Pressable><Text style={[styles.a]}>a</Text></Pressable>",
        "a: {}",
      ),
    ).toBe(1);
    expect(
      screen(
        "<View style={styles.row}><Text style={styles.a}>a</Text></View>",
        "a: { flex: 1 }",
      ),
    ).toBe(1);
  });

  it("are left alone when aligned, hugged by a row or a centred column, or placed by a header", () => {
    for (const align of ["LEADING_TEXT_ALIGN", '"center"', '"right"']) {
      expect(
        screen(
          "<Text style={[styles.a, { color }]}>a</Text>",
          `a: { textAlign: ${align} }`,
        ),
      ).toBe(0);
    }
    expect(screen("<View style={styles.row}><Text>a</Text></View>")).toBe(0);
    expect(screen("<View style={styles.middle}><Text>a</Text></View>")).toBe(0);
    expect(
      screen(
        "<Stack.Screen options={{ headerRight: () => <Pressable><Text>a</Text></Pressable> }} />",
      ),
    ).toBe(0);
    expect(
      stretchedTexts("const badge = <View><Text>a</Text></View>;").unaligned,
    ).toEqual([]);
    // Its alignment is in the other file.
    expect(screen("<Text style={sharedStyles.a}>a</Text>")).toBe(0);
    expect(screen("<View style={LTR_SOURCE}><Text>a</Text></View>")).toBe(0);
  });
});
