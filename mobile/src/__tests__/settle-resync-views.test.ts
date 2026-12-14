import fs from "fs";
import path from "path";
import ts from "typescript";

// w23-routine/436: after a JS stall, Reanimated 4.5.1 can lose a view's resting
// style, and the next React commit paints the one it mounted with. Home's
// headline then read `$00,000.00` and the range fill sat under the old pill.
// `useSettleResync` re-sends the resting style (common/settle-resync.ts, whose
// watch is tested in ledger-drawer-settle-resync.test.ts). These tests check
// the wiring each view needs for that to happen.

const SRC = path.join(__dirname, "..");

function parse(relative: string): ts.SourceFile {
  return ts.createSourceFile(
    relative,
    fs.readFileSync(path.join(SRC, relative), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

function descendants(root: ts.Node): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

function calls(root: ts.Node, callee: string): ts.CallExpression[] {
  const source = root.getSourceFile();
  return descendants(root).filter(
    (node): node is ts.CallExpression =>
      ts.isCallExpression(node) && node.expression.getText(source) === callee,
  );
}

function functionNamed(source: ts.SourceFile, name: string): ts.Node {
  const found = descendants(source).find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === name,
  );
  if (!found) throw new Error(`no function ${name}`);
  return found;
}

function initializerOf(root: ts.Node, name: string): string {
  const source = root.getSourceFile();
  const found = descendants(root).find(
    (node): node is ts.VariableDeclaration =>
      ts.isVariableDeclaration(node) &&
      node.name.getText(source) === name &&
      node.initializer !== undefined,
  );
  return found?.initializer?.getText(source) ?? "";
}

/** The block run when `animate` is off: a shared value set outright. */
function notAnimatedBranch(root: ts.Node): string {
  const source = root.getSourceFile();
  const found = descendants(root).find(
    (node): node is ts.IfStatement =>
      ts.isIfStatement(node) && node.expression.getText(source) === "!animate",
  );
  return found?.thenStatement.getText(source) ?? "";
}

/** Whether a `withTiming`/`withSpring` call reports its finish to `onSettled`. */
function reportsSettle(call: ts.CallExpression): boolean {
  const callback = call.arguments[2];
  return (
    callback !== undefined &&
    /\bfinished\b/.test(callback.getText()) &&
    /runOnJS\(onSettled\)\(\)/.test(callback.getText())
  );
}

const SETTLED_CALL = /\bonSettled\(\)/;
const READS_RESYNC = /\bresync\.value\b/;

test("Home's headline digits report every rest and re-send their column", () => {
  const source = parse("components/amount-text/rolling-amount.tsx");
  const slot = functionNamed(source, "DigitSlot");
  const row = functionNamed(source, "RollingAmount");

  // One watch for the row, handed to every slot.
  expect(calls(row, "useSettleResync").length).toBe(1);
  const slotElements = descendants(row).filter(
    (node): node is ts.JsxSelfClosingElement =>
      ts.isJsxSelfClosingElement(node) &&
      node.tagName.getText(source) === "DigitSlot",
  );
  expect(slotElements.length).toBe(1);
  const attributes = slotElements[0].attributes.getText(source);
  expect(/\bresync=\{resync\}/.test(attributes)).toBe(true);
  expect(/\bonSettled=\{onSettled\}/.test(attributes)).toBe(true);

  // The roll, the outright set and a new cell height each come to rest.
  const rolls = calls(slot, "withTiming");
  expect(rolls.length).toBe(1);
  expect(reportsSettle(rolls[0])).toBe(true);
  expect(SETTLED_CALL.test(notAnimatedBranch(slot))).toBe(true);
  expect(SETTLED_CALL.test(initializerOf(slot, "onLayout"))).toBe(true);

  const columnStyle = initializerOf(slot, "columnStyle");
  expect(READS_RESYNC.test(columnStyle)).toBe(true);
  expect(/\bposition\.value\b/.test(columnStyle)).toBe(true);
});

test("the range fill reports every rest and re-sends its style", () => {
  const source = parse("components/time-range-pills/index.tsx");

  expect(calls(source, "useSettleResync").length).toBe(1);
  const moveTo = initializerOf(source, "moveTo");
  expect(SETTLED_CALL.test(notAnimatedBranch(source))).toBe(true);
  // `x` and `width` run the same timing; the one on `x` reports the rest.
  const slide = calls(source, "withTiming").filter(
    (call) => call.arguments[0].getText(source) === "layout.x",
  );
  expect(slide.length).toBe(1);
  expect(reportsSettle(slide[0])).toBe(true);
  expect(moveTo.includes(slide[0].getText(source))).toBe(true);

  const indicatorStyle = initializerOf(source, "indicatorStyle");
  expect(READS_RESYNC.test(indicatorStyle)).toBe(true);
  expect(/\bx\.value\b/.test(indicatorStyle)).toBe(true);
  expect(/\bwidth\.value\b/.test(indicatorStyle)).toBe(true);
});

// Reanimated 4.5.1 sends a style again only when the worklet's output is not
// shallow-equal to the last one (`styleUpdater` in useAnimatedStyle.ts). A
// fresh `transform` array never is; an output of plain numbers or strings
// always is, so reading `resync` there would send nothing.
test("every style that reads resync returns a transform, so the bump is sent", () => {
  const users = [
    "components/ledger-drawer/ledger-drawer.tsx",
    "components/amount-text/rolling-amount.tsx",
    "components/time-range-pills/index.tsx",
  ];
  let readers = 0;
  for (const file of users) {
    const source = parse(file);
    expect(calls(source, "useSettleResync").length).toBe(1);
    expect(
      calls(source, "useAnimatedProps").some((call) =>
        READS_RESYNC.test(call.getText(source)),
      ),
    ).toBe(false);
    for (const style of calls(source, "useAnimatedStyle")) {
      const body = style.getText(source);
      if (!READS_RESYNC.test(body)) continue;
      readers += 1;
      expect(/\btransform:\s*\[/.test(body)).toBe(true);
    }
  }
  expect(readers).toBe(users.length);
});
