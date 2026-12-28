import fs from "fs";
import path from "path";
import ts from "typescript";

/**
 * `importantForAccessibility="no-hide-descendants"` is Android-only: React
 * Native's iOS view never reads it, and `accessible={false}` only stops the
 * wrapper itself from being an element. The transaction hero icon and the
 * merchant header icon hid their glyph this way, so VoiceOver still stopped on
 * an unnamed icon-font character before the title (w23-routine/440, against
 * w21/605 and w21/848). iOS hides a subtree only with
 * `accessibilityElementsHidden`, so every element that hides its descendants
 * on Android must carry it too, and a dynamic value must mirror the condition.
 */
const MOBILE = path.join(__dirname, "..", "..");
const HIDE = "no-hide-descendants";

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" || entry.name === "generated-graphql"
        ? []
        : sourceFiles(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const compact = (node: ts.Node) => node.getText().replace(/\s+/g, "");

const isHide = (node: ts.Node) =>
  ts.isStringLiteralLike(node) && node.text === HIDE;

const attribute = (element: ts.JsxOpeningLikeElement, name: string) =>
  element.attributes.properties
    .filter(ts.isJsxAttribute)
    .find((attr) => attr.name.getText() === name);

/** The `accessibilityElementsHidden` value that matches an Android value. */
function expectedHidden(value: ts.Expression): string | undefined {
  if (isHide(value)) return "true";
  if (ts.isParenthesizedExpression(value))
    return expectedHidden(value.expression);
  if (ts.isConditionalExpression(value)) {
    if (isHide(value.whenTrue)) return compact(value.condition);
    if (isHide(value.whenFalse)) return `!${compact(value.condition)}`;
  }
  return undefined;
}

/** Problems with one element's pairing, or none. */
function pairing(element: ts.JsxOpeningLikeElement): string | undefined {
  const android = attribute(element, "importantForAccessibility")?.initializer;
  if (android === undefined) return undefined;
  const value = ts.isJsxExpression(android) ? android.expression : android;
  if (value === undefined) return undefined;
  const mentionsHide = (node: ts.Node): boolean =>
    isHide(node) || ts.forEachChild(node, mentionsHide) === true;
  if (!mentionsHide(value)) return undefined;
  const expected = expectedHidden(value);
  if (expected === undefined) {
    return `importantForAccessibility=${compact(android)} has no recognised iOS mirror`;
  }
  const hidden = attribute(element, "accessibilityElementsHidden");
  if (hidden === undefined) return "no accessibilityElementsHidden";
  const actual =
    hidden.initializer === undefined
      ? "true"
      : ts.isJsxExpression(hidden.initializer) &&
          hidden.initializer.expression !== undefined
        ? compact(hidden.initializer.expression).replace(/^\((.*)\)$/, "$1")
        : compact(hidden.initializer);
  return actual === expected
    ? undefined
    : `accessibilityElementsHidden={${actual}}, expected {${expected}}`;
}

function audit(file: string) {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const where = (node: ts.Node) =>
    `${path.relative(MOBILE, file)}:${
      source.getLineAndCharacterOfPosition(node.getStart()).line + 1
    }`;
  const unpaired: string[] = [];
  const stray: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const problem = pairing(node);
      if (problem !== undefined) unpaired.push(`${where(node)} ${problem}`);
    }
    if (isHide(node)) {
      // Only a JSX importantForAccessibility attribute is checked above; a
      // props object or spread carrying the value would escape the check.
      let up: ts.Node = node.parent;
      while (!ts.isJsxAttribute(up) && !ts.isSourceFile(up)) up = up.parent;
      if (
        !ts.isJsxAttribute(up) ||
        up.name.getText() !== "importantForAccessibility"
      ) {
        stray.push(where(node));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { unpaired, stray };
}

const files = [
  ...sourceFiles(path.join(MOBILE, "src")),
  ...sourceFiles(path.join(MOBILE, "app")),
];
const audits = files.map(audit);

describe("hiding a subtree from assistive technology", () => {
  it("scans the screens that hide subtrees", () => {
    const hiding = files.filter((file) =>
      fs.readFileSync(file, "utf8").includes(HIDE),
    );
    expect(hiding.length >= 10).toBe(true);
  });

  it("pairs every no-hide-descendants with accessibilityElementsHidden for iOS", () => {
    expect(audits.flatMap((found) => found.unpaired)).toEqual([]);
  });

  it("sets no-hide-descendants only as a JSX attribute this check reads", () => {
    expect(audits.flatMap((found) => found.stray)).toEqual([]);
  });
});
