import fs from "fs";
import path from "path";
import ts from "typescript";

// w23-routine/303: in Persian RTL (I18nManager.isRTL = true), styles.sourceSlice
// set `textAlign: "left"` alongside `writingDirection: "ltr"`. React Native on
// iOS swaps `textAlign: "left"` to physical right under an RTL layout, pulling
// wrapped Beancount directives (such as a `pad` source opened from a generated
// padding entry) flush to the physical right edge. Pin the source container
// left-to-right with LTR_SOURCE, drop `textAlign: "left"`, and format the slice
// through `entrySourceText` just like EntryContext.
const file = path.join(__dirname, "..", "transaction-detail-screen.tsx");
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

function jsxAttr(
  element: ts.JsxOpeningLikeElement,
  name: string,
): string | undefined {
  return element.attributes.properties
    .filter(ts.isJsxAttribute)
    .find((attr) => attr.name.getText() === name)
    ?.initializer?.getText();
}

function findSourceSliceTexts(): ts.JsxElement[] {
  const found: ts.JsxElement[] = [];
  (function visit(node: ts.Node) {
    if (
      ts.isJsxElement(node) &&
      node.openingElement.tagName.getText() === "Text" &&
      jsxAttr(node.openingElement, "style") === "{styles.sourceSlice}"
    ) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  })(source);
  return found;
}

describe("transaction detail non-transaction source slice in RTL", () => {
  it("omits textAlign from styles.sourceSlice and keeps writingDirection ltr", () => {
    const style = styleObject("sourceSlice");
    expect(style !== undefined).toBe(true);
    const props = new Map(
      style!.properties
        .filter(ts.isPropertyAssignment)
        .map((prop) => [prop.name.getText(), prop.initializer.getText()]),
    );
    expect(props.has("textAlign")).toBe(false);
    expect(props.get("writingDirection")).toBe('"ltr"');
  });

  it("pins the source slice container left-to-right with LTR_SOURCE without pinning the edit button", () => {
    const rtl = fs.readFileSync(
      path.join(__dirname, "..", "..", "..", "common/rtl.ts"),
      "utf8",
    );
    expect(
      rtl.includes('export const LTR_SOURCE = { direction: "ltr" } as const;'),
    ).toBe(true);

    const texts = findSourceSliceTexts();
    expect(texts.length).toBe(1);

    const parent = texts[0].parent;
    expect(ts.isJsxElement(parent)).toBe(true);
    const parentEl = parent as ts.JsxElement;
    expect(parentEl.openingElement.tagName.getText()).toBe("View");
    expect(jsxAttr(parentEl.openingElement, "style")).toBe("{LTR_SOURCE}");
    expect(parentEl.getText().includes("handleEdit")).toBe(false);
  });

  it("formats the non-transaction source slice through entrySourceText", () => {
    const texts = findSourceSliceTexts();
    expect(texts.length).toBe(1);
    const body = texts[0].children
      .map((child) => child.getText().trim())
      .filter(Boolean)
      .join("");
    expect(body).toBe("{entrySourceText(sourceSlice)}");
  });
});
