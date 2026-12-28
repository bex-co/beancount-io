import fs from "fs";
import path from "path";
import ts from "typescript";
import { MODAL_ROUTES } from "../modal-routes";

/**
 * w23-routine/475: a link closes only the modal routes it knows by name, and
 * one it does not know turns the link's page into a second sheet.
 */
const MOBILE = path.join(__dirname, "../../../..");

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return /^(__tests__|generated-graphql)$/.test(entry.name)
        ? []
        : sourceFiles(full);
    }
    return /\.tsx$/.test(entry.name) ? [full] : [];
  });
}

/** The route each `presentation` option in a source file is for. */
function presentedRoutes(file: string, text: string): string[] {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: string[] = [];
  const visit = (node: ts.Node, route?: string) => {
    let current = route;
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const name = node.attributes.properties.find(
        (attribute): attribute is ts.JsxAttribute =>
          ts.isJsxAttribute(attribute) && attribute.name.getText() === "name",
      )?.initializer;
      current = name && ts.isStringLiteral(name) ? name.text : undefined;
    }
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText().replace(/["']/g, "") === "presentation"
    ) {
      found.push(current ?? `${path.relative(MOBILE, file)}: no route name`);
    }
    ts.forEachChild(node, (child) => visit(child, current));
  };
  visit(source);
  return found;
}

describe("the modal routes a link closes", () => {
  it("are all the routes a layout presents over the app", () => {
    const presented = ["app", "src"]
      .flatMap((root) => sourceFiles(path.join(MOBILE, root)))
      .flatMap((file) => presentedRoutes(file, fs.readFileSync(file, "utf8")));
    expect([...new Set(presented)].sort()).toEqual([...MODAL_ROUTES].sort());
  });

  it("would show a route added to a layout, or presented by its own screen", () => {
    const read = (text: string) => presentedRoutes(`${MOBILE}/app/x.tsx`, text);
    expect(
      read(`<Stack.Screen name="scan" options={{ presentation: "modal" }} />`),
    ).toEqual(["scan"]);
    expect(
      read(`<Stack.Screen options={{ presentation: "formSheet" }} />`),
    ).toEqual(["app/x.tsx: no route name"]);
  });
});
