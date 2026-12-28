import fs from "fs";
import path from "path";
import ts from "typescript";

/**
 * Static guardrail: merchant header totals keep every digit and their currency
 * at accessibility text sizes. A plain one-line Text scaled without limit and
 * ellipsized "51,230.00 MSEK" to "51,230.00…". The unit runner cannot lay text
 * out, so this checks that each total renders through AmountText (the amount
 * Dynamic Type cap) with the shared shrink-to-fit policy, never an ellipsis.
 */

const SCREEN = fs.readFileSync(
  path.join(
    __dirname,
    "..",
    "screens",
    "merchant-detail-screen",
    "merchant-detail-screen.tsx",
  ),
  "utf8",
);

/** The JSX element (opening tag through children) rendering each total. */
function totalElement(): { tag: string; openingTag: string } {
  const usage = SCREEN.indexOf("style={styles.totalLine}");
  if (usage === -1) {
    throw new Error("merchant total line not found");
  }
  const start = SCREEN.lastIndexOf("<", usage);
  const end = SCREEN.indexOf(">", usage);
  const openingTag = SCREEN.slice(start, end);
  const tag = openingTag.match(/^<([A-Za-z]+)/)?.[1] ?? "";
  return { tag, openingTag };
}

describe("merchant header totals at enlarged text sizes", () => {
  it("renders each total with the capped amount component", () => {
    expect(totalElement().tag).toBe("AmountText");
    expect(
      SCREEN.includes('import { AmountText } from "@/components/amount-text";'),
    ).toBe(true);
  });

  it("shrinks a too-wide total instead of truncating its currency", () => {
    const { openingTag } = totalElement();
    expect(openingTag.includes("{...HERO_AMOUNT_FIT}")).toBe(true);
    expect(openingTag.includes("numberOfLines=")).toBe(false);
    expect(openingTag.includes("ellipsizeMode")).toBe(false);
    expect(openingTag.includes("maxFontSizeMultiplier")).toBe(false);
  });
});

type SentenceElement = { tag: string; attributes: Record<string, string> };

/** The one JSX element whose children call `t(key, …)`. */
function sentenceElement(key: string): SentenceElement {
  const file = ts.createSourceFile(
    "merchant-detail-screen.tsx",
    SCREEN,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const callsT = (child: ts.Node): boolean =>
    ts.isJsxExpression(child) &&
    child.expression !== undefined &&
    ts.isCallExpression(child.expression) &&
    child.expression.expression.getText(file) === "t" &&
    child.expression.arguments[0]?.getText(file) === JSON.stringify(key);
  const found: SentenceElement[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) && node.children.some(callsT)) {
      const attributes: Record<string, string> = {};
      for (const attribute of node.openingElement.attributes.properties) {
        if (ts.isJsxAttribute(attribute) && attribute.initializer) {
          attributes[attribute.name.getText(file)] =
            attribute.initializer.getText(file);
        }
      }
      found.push({
        tag: node.openingElement.tagName.getText(file),
        attributes,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (found.length !== 1) {
    throw new Error(`expected one ${key} line, found ${found.length}`);
  }
  return found[0];
}

// w23-routine/406: "… scheduled" and "… at the recorded rates" are sentences
// that wrap. As AmountTexts they stopped growing at 1.4×, while the date line
// under them, in the same style, reached 2.1× at AX2.
describe("merchant header sentences at enlarged text sizes", () => {
  for (const key of [
    "merchantScheduledTotal",
    "merchantTotalAtRates",
    "merchantTotalAsPaid",
  ]) {
    it(`draws ${key} as plain Text in the date line's style`, () => {
      const { tag, attributes } = sentenceElement(key);
      expect(tag).toBe("Text");
      expect(attributes.style).toBe("{styles.dateRange}");
      expect("maxFontSizeMultiplier" in attributes).toBe(false);
    });

    it(`re-measures ${key} after a live text-size change`, () => {
      const { attributes } = sentenceElement(key);
      expect(attributes.key.includes("${fontScale}")).toBe(true);
    });
  }
});
