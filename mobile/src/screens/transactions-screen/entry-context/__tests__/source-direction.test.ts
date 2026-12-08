import fs from "fs";
import path from "path";
import ts from "typescript";

// w23-routine/306: under Persian RTL (I18nManager.isRTL = true), EntryContext's
// horizontal ScrollView for Source Code omitted LTR_SOURCE, anchoring narrow
// entries to the physical right edge and opening wide entries scrolled to their
// right-hand tail. In addition, backgroundColor: theme.controlFill lived only
// on styles.sourceText instead of styles.sourceContainer, leaving a white
// unfilled strip inside the rounded border on narrow entries in both LTR and
// RTL. Pin the scroller and its content left-to-right with LTR_SOURCE and paint
// theme.controlFill on styles.sourceContainer.
const file = path.join(__dirname, "..", "index.tsx");
const source = ts.createSourceFile(
  file,
  fs.readFileSync(file, "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);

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

function horizontalScrollers(): ts.JsxOpeningElement[] {
  const scrollers: ts.JsxOpeningElement[] = [];
  (function visit(node: ts.Node) {
    if (
      ts.isJsxOpeningElement(node) &&
      node.tagName.getText() === "ScrollView" &&
      node.attributes.properties.some(
        (attr) =>
          ts.isJsxAttribute(attr) && attr.name.getText() === "horizontal",
      )
    ) {
      scrollers.push(node);
    }
    ts.forEachChild(node, visit);
  })(source);
  return scrollers;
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

describe("EntryContext source code direction and fill", () => {
  it("pins the source horizontal ScrollView and its content left-to-right", () => {
    const scrollers = horizontalScrollers().filter((scroller) =>
      (scroller.parent as ts.JsxElement).getText().includes("entrySourceText"),
    );
    expect(scrollers.length).toBe(1);

    const style = styleTokens(jsxAttrExpression(scrollers[0], "style"));
    const contentStyle = styleTokens(
      jsxAttrExpression(scrollers[0], "contentContainerStyle"),
    );
    expect(style.includes("LTR_SOURCE")).toBe(true);
    expect(contentStyle.includes("LTR_SOURCE")).toBe(true);
    expect(contentStyle.includes("styles.sourceScrollContent")).toBe(true);
  });

  it("keeps the interface around the source viewport in the app's direction", () => {
    const rtl = fs.readFileSync(
      path.join(__dirname, "..", "..", "..", "..", "common/rtl.ts"),
      "utf8",
    );
    expect(
      rtl.includes('export const LTR_SOURCE = { direction: "ltr" } as const;'),
    ).toBe(true);
    const pinned = source.getText().split("LTR_SOURCE").length - 1;
    // The import plus the two scroller props: nothing else is pinned.
    expect(pinned).toBe(3);
  });

  it("fills sourceContainer with controlFill and keeps sourceText LTR without textAlign", () => {
    const container = styleProps("sourceContainer");
    expect(container.get("backgroundColor")).toBe("theme.controlFill");

    const scrollContent = styleProps("sourceScrollContent");
    expect(scrollContent.get("flexGrow")).toBe("1");

    const text = styleProps("sourceText");
    expect(text.get("writingDirection")).toBe('"ltr"');
    expect(text.has("textAlign")).toBe(false);
  });
});
