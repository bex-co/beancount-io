import fs from "fs";
import path from "path";
import ts from "typescript";

// w23-routine/338: at XXXL and above, a pending entry dated after today wraps
// its hero meta row ("📅 December 31, 2026 • Pending" over "Upcoming"). A
// wrapped row spans the centred hero, and with no justifyContent its lines
// started at the leading edge under a centred payee, amount and narration.
// Source check (the screen needs the native runtime).
const file = path.join(__dirname, "..", "transaction-detail-screen.tsx");
const source = ts.createSourceFile(
  file,
  fs.readFileSync(file, "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);

function styleProps(name: string): Map<string, string> {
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
  expect(found !== undefined).toBe(true);
  return new Map(
    found!.properties
      .filter(ts.isPropertyAssignment)
      .map((prop) => [prop.name.getText(), prop.initializer.getText()]),
  );
}

function jsxAttr(
  element: ts.JsxOpeningLikeElement,
  name: string,
): string | undefined {
  return element.attributes.properties
    .filter(ts.isJsxAttribute)
    .find((attr) => attr.name.getText() === name)
    ?.initializer?.getText();
}

function viewsStyled(style: string): ts.JsxElement[] {
  const found: ts.JsxElement[] = [];
  (function visit(node: ts.Node) {
    if (
      ts.isJsxElement(node) &&
      node.openingElement.tagName.getText() === "View" &&
      jsxAttr(node.openingElement, "style") === `{${style}}`
    ) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  })(source);
  return found;
}

function elementChildren(element: ts.JsxElement): ts.JsxChild[] {
  return element.children.filter((child) => !ts.isJsxText(child));
}

function tagOf(child: ts.JsxChild): string | undefined {
  if (ts.isJsxElement(child)) return child.openingElement.tagName.getText();
  if (ts.isJsxSelfClosingElement(child)) return child.tagName.getText();
  return undefined;
}

describe("the transaction detail hero's date and badges", () => {
  it("centre their lines when the row wraps", () => {
    const meta = styleProps("heroMeta");
    expect(meta.get("flexDirection")).toBe('"row"');
    expect(meta.get("flexWrap")).toBe('"wrap"');
    expect(meta.get("justifyContent")).toBe('"center"');
  });

  it("keep the calendar icon and the date together as one wrapping item", () => {
    const metas = viewsStyled("styles.heroMeta");
    expect(metas.length).toBe(1);
    const first = elementChildren(metas[0])[0];
    expect(ts.isJsxElement(first)).toBe(true);
    const group = first as ts.JsxElement;
    expect(jsxAttr(group.openingElement, "style")).toBe(
      "{styles.heroDateGroup}",
    );

    const inside = elementChildren(group);
    expect(inside.length).toBe(2);
    expect(tagOf(inside[0])).toBe("Ionicons");
    expect(
      jsxAttr(inside[0] as ts.JsxSelfClosingElement, "name") ===
        '"calendar-outline"',
    ).toBe(true);
    expect(tagOf(inside[1])).toBe("Text");
    expect(jsxAttr((inside[1] as ts.JsxElement).openingElement, "style")).toBe(
      "{styles.heroDate}",
    );

    const groupStyle = styleProps("heroDateGroup");
    expect(groupStyle.get("flexDirection")).toBe('"row"');
    expect(groupStyle.has("flexWrap")).toBe(false);
  });

  it("let a date too wide for the hero wrap beside its icon instead of overflowing", () => {
    expect(styleProps("heroDateGroup").get("flexShrink")).toBe("1");
    expect(styleProps("heroDate").get("flexShrink")).toBe("1");
  });
});
