import fs from "fs";
import path from "path";
import ts from "typescript";

// Add Budget's amount offered words, and "12+3=15" for a typed sum, above the
// iOS keyboard, which suggests on a keyboard with letters unless the field turns
// autocorrect off (w23-routine/499). Spell check follows autocorrect.
const sourceRoot = path.join(__dirname, "..");
const NUMBER_KEYBOARD =
  /"(numeric|number-pad|decimal-pad|numbers-and-punctuation)"/;

/** Each TextInput with a number keyboard, and whether autocorrect is off. */
function numberFields(): { file: string; off: boolean }[] {
  const found: { file: string; off: boolean }[] = [];
  const files = fs
    .readdirSync(sourceRoot, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && !file.includes("__tests__"));
  for (const file of files) {
    const text = fs.readFileSync(path.join(sourceRoot, file), "utf8");
    if (!text.includes("<TextInput")) continue;
    (function visit(node: ts.Node) {
      if (
        ts.isJsxSelfClosingElement(node) &&
        node.tagName.getText() === "TextInput"
      ) {
        const props = new Map(
          node.attributes.properties
            .filter(ts.isJsxAttribute)
            .map((attr) => [
              attr.name.getText(),
              attr.initializer?.getText() ?? "",
            ]),
        );
        if (NUMBER_KEYBOARD.test(props.get("keyboardType") ?? "")) {
          found.push({ file, off: props.get("autoCorrect") === "{false}" });
        }
      }
      ts.forEachChild(node, visit);
    })(
      ts.createSourceFile(
        file,
        text,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      ),
    );
  }
  return found.sort((a, b) => a.file.localeCompare(b.file));
}

test("every number field turns autocorrect off", () => {
  expect(numberFields()).toEqual([
    { file: "screens/add-budget-screen/add-budget-screen.tsx", off: true },
    {
      file: "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
      off: true,
    },
  ]);
});
