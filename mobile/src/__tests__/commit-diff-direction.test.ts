import fs from "fs";
import path from "path";
import ts from "typescript";

// Under a Persian (RTL) layout, the commit diff's horizontal scroller opened
// at its right end, 95 points past every `diff --git` and `+` prefix. The
// scroller and its content are pinned left-to-right. The initial viewport is a
// native behavior verified on the simulator; this guards the wiring that
// produces it.
const file = path.join(
  __dirname,
  "..",
  "screens/commit-detail-screen/commit-detail-screen.tsx",
);
const source = ts.createSourceFile(
  file,
  fs.readFileSync(file, "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const scrollers: ts.JsxOpeningElement[] = [];
(function visit(node: ts.Node) {
  if (
    ts.isJsxOpeningElement(node) &&
    node.tagName.getText() === "ScrollView" &&
    node.attributes.properties.some(
      (attr) => ts.isJsxAttribute(attr) && attr.name.getText() === "horizontal",
    )
  ) {
    scrollers.push(node);
  }
  ts.forEachChild(node, visit);
})(source);
function styleObject(name: string): ts.ObjectLiteralExpression | undefined {
  let found: ts.ObjectLiteralExpression | undefined;
  (function visit(node: ts.Node) {
    if (
      !found &&
      ts.isPropertyAssignment(node) &&
      node.name.getText() === name &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      found = node.initializer;
      return;
    }
    ts.forEachChild(node, visit);
  })(source);
  return found;
}

function styleProps(name: string): Map<string, string> {
  const style = styleObject(name);
  expect(style !== undefined).toBe(true);
  return new Map(
    style!.properties
      .filter(ts.isPropertyAssignment)
      .map((prop) => [prop.name.getText(), prop.initializer.getText()]),
  );
}

function jsxAttrExpression(
  element: ts.JsxOpeningElement,
  name: string,
): ts.Expression | undefined {
  const init = element.attributes.properties
    .filter(ts.isJsxAttribute)
    .find((attr) => attr.name.getText() === name)?.initializer;
  if (init && ts.isJsxExpression(init)) {
    return init.expression;
  }
  return undefined;
}

function styleTokens(expr: ts.Expression | undefined): string[] {
  if (!expr) return [];
  if (ts.isArrayLiteralExpression(expr)) {
    return expr.elements.map((el) => el.getText());
  }
  return [expr.getText()];
}

const contains = (element: ts.JsxOpeningElement, text: string) =>
  (element.parent as ts.JsxElement).getText().includes(text);

describe("commit diff source direction and fill", () => {
  it("pins the diff scroller and its content left-to-right and stretches narrow diffs edge-to-edge", () => {
    const diff = scrollers.filter((scroller) =>
      contains(scroller, "DiffLineView"),
    );
    expect(diff.length).toBe(1);
    expect(styleTokens(jsxAttrExpression(diff[0], "style"))).toEqual([
      "LTR_SOURCE",
    ]);

    const contentStyle = styleTokens(
      jsxAttrExpression(diff[0], "contentContainerStyle"),
    );
    expect(contentStyle.includes("LTR_SOURCE")).toBe(true);
    expect(contentStyle.includes("styles.diffScrollContent")).toBe(true);

    // w23-routine/310: without flexGrow: 1 on both the horizontal ScrollView's
    // content container and diffContainer, narrow diffs shrink to the longest
    // line and leave an unfilled strip along the right edge in LTR and RTL.
    const scrollContent = styleProps("diffScrollContent");
    expect(scrollContent.get("flexGrow")).toBe("1");

    const container = styleProps("diffContainer");
    expect(container.get("flexGrow")).toBe("1");
    // flex: 1 would set flexBasis: 0 and flexShrink: 1, risking wide-diff
    // truncation inside the horizontal scroller and height collapse on the
    // empty-diff panel.
    expect(container.has("flex")).toBe(false);
  });

  it("keeps the interface around the source in the app's direction", () => {
    // rtl.ts imports react-native, so read the constant from its source.
    const rtl = fs.readFileSync(
      path.join(__dirname, "..", "common/rtl.ts"),
      "utf8",
    );
    expect(
      rtl.includes('export const LTR_SOURCE = { direction: "ltr" } as const;'),
    ).toBe(true);
    const pinned = source.getText().split("LTR_SOURCE").length - 1;
    // The import plus the two scroller props: nothing else is pinned.
    expect(pinned).toBe(3);
  });
});
