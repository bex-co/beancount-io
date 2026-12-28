import fs from "fs";
import path from "path";
import ts from "typescript";

// A Text with `adjustsFontSizeToFit` must not have a `lineHeight` as well. React
// Native shrinks it when its line is any fraction higher than its box, which
// rounding to the pixel grid can cause, and no smaller font lowers a fixed line,
// so it ends at 4 pt: New Transaction's "DATE" on every ledger whose name fits on
// one line (w23-routine/569). Whether that happens depends on where the text lies
// on the page, so this reads the source of every one instead.
const sourceRoot = path.join(__dirname, "..");
const FIT = "adjustsFontSizeToFit";

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return ["__tests__", "generated-graphql"].includes(entry.name)
        ? []
        : sourceFiles(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const parse = (code: string) =>
  ts.createSourceFile(
    "screen.tsx",
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

const push = <T>(map: Map<string, T[]>, name: string, value: T) =>
  map.set(name, [...(map.get(name) ?? []), value]);

/** The constants a file declares at its top level, such as HERO_AMOUNT_FIT. */
function topLevelConstants(source: ts.SourceFile) {
  return source.statements
    .filter(ts.isVariableStatement)
    .flatMap(({ declarationList }) => [...declarationList.declarations])
    .flatMap(({ name, initializer }) =>
      ts.isIdentifier(name) && initializer
        ? [[name.text, initializer] as const]
        : [],
    );
}

/**
 * The texts of a source that shrink to fit, and what is wrong with their
 * styles: a line height, or a style this cannot read. `shared` holds the
 * constants of the other files.
 */
function shrinkingTexts(
  code: string,
  shared: Map<string, ts.Expression[]>,
): { all: number; wrong: string[] } {
  const source = parse(code);
  const blocks = new Map<string, ts.Expression[]>();
  const variables = new Map<string, ts.Expression[]>();
  (function collect(node: ts.Node) {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      push(blocks, node.name.getText(), node.initializer);
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer
    ) {
      push(variables, node.name.text, node.initializer);
    }
    ts.forEachChild(node, collect);
  })(source);

  /** The names set by every object an expression can give; "?" is unreadable. */
  function namesIn(node: ts.Expression, depth = 0): string[] {
    const all = (nodes: readonly ts.Expression[] | undefined) =>
      nodes && depth < 8
        ? nodes.flatMap((next) => namesIn(next, depth + 1))
        : ["?"];
    if (ts.isObjectLiteralExpression(node)) {
      return node.properties.flatMap((property) =>
        ts.isSpreadAssignment(property)
          ? all([property.expression])
          : [property.name.getText()],
      );
    }
    if (ts.isArrayLiteralExpression(node)) return all(node.elements);
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node)
    ) {
      return all([node.expression]);
    }
    if (ts.isConditionalExpression(node)) {
      return all([node.whenTrue, node.whenFalse]);
    }
    if (ts.isBinaryExpression(node)) {
      return node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
        ? all([node.right])
        : all([node.left, node.right]);
    }
    if (ts.isPropertyAccessExpression(node)) {
      return all(blocks.get(node.name.text));
    }
    if (ts.isIdentifier(node)) {
      return node.text === "undefined"
        ? []
        : all(variables.get(node.text) ?? shared.get(node.text));
    }
    return node.kind === ts.SyntaxKind.NullKeyword ? [] : ["?"];
  }

  /** What an element's props set, its spreads included. */
  const props = ({ attributes }: ts.JsxOpeningLikeElement) =>
    attributes.properties.flatMap((attribute) =>
      ts.isJsxSpreadAttribute(attribute)
        ? namesIn(attribute.expression)
        : attribute.initializer?.getText() === "{false}"
          ? []
          : [attribute.name.getText()],
    );
  const styleOf = ({ attributes }: ts.JsxOpeningLikeElement) =>
    attributes.properties.flatMap((attribute) =>
      ts.isJsxAttribute(attribute) &&
      attribute.name.getText() === "style" &&
      attribute.initializer &&
      ts.isJsxExpression(attribute.initializer) &&
      attribute.initializer.expression
        ? namesIn(attribute.initializer.expression)
        : [],
    );

  let all = 0;
  const wrong: string[] = [];
  (function visit(node: ts.Node, shrinks: boolean) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const own = props(node).includes(FIT);
      if (own) all++;
      if (own || shrinks) {
        const names = styleOf(node);
        const reason = names.includes("lineHeight")
          ? "lineHeight"
          : names.includes("?")
            ? "unreadable style"
            : null;
        if (reason) {
          const at = source.getLineAndCharacterOfPosition(node.getStart());
          wrong.push(`${at.line + 1} ${reason}`);
        }
      }
    }
    // The texts inside a shrinking one are lines of the same paragraph.
    const inside =
      shrinks ||
      (ts.isJsxElement(node) && props(node.openingElement).includes(FIT));
    ts.forEachChild(node, (child) => visit(child, inside));
  })(source, false);
  return { all, wrong };
}

describe("texts that shrink to fit", () => {
  const files = [sourceRoot, path.join(sourceRoot, "..", "app")]
    .flatMap(sourceFiles)
    .map((file) => ({
      file: path.relative(sourceRoot, file),
      code: fs.readFileSync(file, "utf8"),
    }));
  const shared = new Map<string, ts.Expression[]>();
  for (const { code } of files) {
    for (const [name, value] of topLevelConstants(parse(code))) {
      push(shared, name, value);
    }
  }
  const screens = files.map(({ file, code }) => ({
    file,
    ...shrinkingTexts(code, shared),
  }));

  it("have no line height", () => {
    // Use `minHeight` to keep a row's height. "unreadable style" means this test
    // cannot follow the style: write it in the same file.
    expect(
      screens.flatMap(({ file, wrong }) =>
        wrong.map((text) => `${file}:${text}`),
      ),
    ).toEqual([]);
  });

  it("are found on the screens", () => {
    // 12 when written: finding none would pass the test above.
    expect(screens.reduce((sum, { all }) => sum + all, 0) > 8).toBe(true);
  });

  it("get none from AmountText, which draws most of them", () => {
    const amountText = files.find(
      ({ file }) => file === "components/amount-text/amount-text.tsx",
    );
    expect(amountText?.code.includes("lineHeight")).toBe(false);
  });

  const [[, sharedTall]] = topLevelConstants(
    parse("const SHARED_TALL = { lineHeight: 16 };"),
  );
  const wrong = (body: string) =>
    shrinkingTexts(
      `const styles = StyleSheet.create({
         plain: { fontSize: 12, minHeight: 16 },
         tall: { fontSize: 12, lineHeight: 16 },
         mixed: { ...SHARED_TALL, fontSize: 12 },
       });
       const Screen = ({ style, on }) => {
         const chosen = [on ? styles.plain : styles.tall];
         return <View>${body}</View>;
       };`,
      new Map<string, ts.Expression[]>([
        ...shared,
        ["SHARED_TALL", [sharedTall]],
      ]),
    ).wrong.map((text) => text.replace(/^\d+ /, ""));

  it("are reported with one, wherever the two are written", () => {
    for (const text of [
      "<Text adjustsFontSizeToFit style={styles.tall}>a</Text>",
      "<Text adjustsFontSizeToFit={true} style={{ lineHeight: 16 }}>a</Text>",
      "<Text adjustsFontSizeToFit={on} style={styles.tall} />",
      "<AmountText {...HERO_AMOUNT_FIT} style={styles.tall}>1</AmountText>",
      "<AmountText style={styles.tall} {...HERO_AMOUNT_FIT}>1</AmountText>",
      "<Text {...{ adjustsFontSizeToFit: true }} style={styles.tall} />",
      "<Text adjustsFontSizeToFit style={[styles.plain, styles.tall]} />",
      "<Text adjustsFontSizeToFit style={[styles.plain, on && styles.tall]} />",
      "<Text adjustsFontSizeToFit style={[styles.plain, { lineHeight }]} />",
      "<Text adjustsFontSizeToFit style={chosen} />",
      "<Text adjustsFontSizeToFit style={styles.mixed} />",
      "<Text adjustsFontSizeToFit>a <Text style={styles.tall}>b</Text></Text>",
    ]) {
      expect(wrong(text)).toEqual(["lineHeight"]);
    }
  });

  it("are reported when their style cannot be read", () => {
    for (const style of ["style", "theirStyles.a", "lineStyle(16)"]) {
      expect(wrong(`<Text adjustsFontSizeToFit style={${style}} />`)).toEqual([
        "unreadable style",
      ]);
    }
  });

  it("are left alone without one, as a text that does not shrink is with one", () => {
    for (const text of [
      "<Text adjustsFontSizeToFit>a</Text>",
      "<Text adjustsFontSizeToFit style={[styles.plain, { color }]}>a</Text>",
      "<AmountText {...HERO_AMOUNT_FIT} style={styles.plain}>1</AmountText>",
      "<Text style={styles.tall}>a</Text>",
      "<Text adjustsFontSizeToFit={false} style={styles.tall}>a</Text>",
      "<View><Text adjustsFontSizeToFit>a</Text><Text style={styles.tall} /></View>",
    ]) {
      expect(wrong(text)).toEqual([]);
    }
  });
});
