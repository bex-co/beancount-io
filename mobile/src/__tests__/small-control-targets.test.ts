import fs from "fs";
import path from "path";
import vm from "vm";
import { iconActionSize, rowMinHeight, space } from "../common/theme/spacing";

// w23-routine/417: six controls on Home, Budget and New Transaction took taps
// in a box 21 to 34 pt tall, and a tap a little above or below one did
// nothing. Their styles read tokens getStyles cannot evaluate outside the app,
// so each box is computed from its source, as the range pills' is (w21/998).
const read = (file: string) =>
  fs.readFileSync(path.join(__dirname, "..", file), "utf8").replace(/\s+/g, "");

/** The value of `const <name> = …;` in a source, over the given names. */
const constant = (
  source: string,
  name: string,
  scope: Record<string, unknown> = {},
): any => {
  const match = new RegExp(`const${name}=(.+?);`).exec(source);
  expect(match !== null).toBe(true);
  return vm.runInNewContext(`(${match![1]})`, {
    iconActionSize,
    rowMinHeight,
    space,
    ...scope,
  });
};

/** The `<key>: { … }` block of a StyleSheet in a source. */
const style = (source: string, key: string) => {
  const start = source.indexOf(`${key}:{`);
  expect(start > -1).toBe(true);
  return source.slice(start, source.indexOf("},", start));
};

describe("small controls take taps in a 44 pt box", () => {
  it("uses the shared 44 pt sizes", () => {
    expect(iconActionSize).toBe(44);
    expect(rowMinHeight).toBe(44);
  });

  it("the Home chart tabs", () => {
    const source = read("components/segmented-pages/index.tsx");
    // The drawing the height models: 5 pt of padding and a 1 pt edge above
    // and below a 16 pt label.
    expect(style(source, "tab").includes("paddingVertical:6-TAB_BORDER")).toBe(
      true,
    );
    expect(style(source, "label").includes("fontSize:fontSizes.lg")).toBe(true);
    const height = constant(source, "TAB_HEIGHT");
    const slop = constant(source, "TAB_SLOP_V", { TAB_HEIGHT: height });
    const hitSlop = constant(source, "TAB_HIT_SLOP", { TAB_SLOP_V: slop });
    // Nothing at the sides: neighbouring tabs are 4 pt apart.
    expect(Object.keys(hitSlop).join()).toBe("top,bottom");
    expect(hitSlop.top).toBe(slop);
    expect(hitSlop.bottom).toBe(slop);
    expect(height + slop * 2 >= 44).toBe(true);
    expect(
      source.includes(
        "style={[styles.tab,active&&styles.tabActive]}hitSlop={TAB_HIT_SLOP}",
      ),
    ).toBe(true);
    // A ScrollView takes no touch outside its bounds, so the strip itself
    // spans the slop, and its negative margin keeps the row's layout.
    expect(
      style(source, "tabsContent").includes("paddingVertical:TAB_SLOP_V"),
    ).toBe(true);
    expect(
      style(source, "tabsScroll").includes("marginVertical:-TAB_SLOP_V"),
    ).toBe(true);
  });

  it("the cards' See all, without reaching the card's first row", () => {
    const source = read("components/dashboard-card/index.tsx");
    expect(style(source, "seeAllText").includes("fontSize:fontSizes.md")).toBe(
      true,
    );
    const height = constant(source, "SEE_ALL_HEIGHT");
    const slop = constant(source, "SEE_ALL_HIT_SLOP", {
      SEE_ALL_HEIGHT: height,
    });
    expect(height + slop.top + slop.bottom >= 44).toBe(true);
    expect(style(source, "header").includes("marginBottom:space.md")).toBe(
      true,
    );
    expect(slop.bottom <= space.md).toBe(true);
    expect(
      source.includes(
        "style={styles.seeAll}onPress={onSeeAll}hitSlop={SEE_ALL_HIT_SLOP}",
      ),
    ).toBe(true);
  });

  it("the Home budget rows, edge to edge", () => {
    const source = read("screens/home-screen/components/budget-card.tsx");
    const row = style(source, "row");
    expect(row.includes("minHeight:rowMinHeight")).toBe(true);
    // A margin between 44 pt rows is fine; a slop past one would overlap.
    expect(row.includes("margin")).toBe(false);
    expect(source.includes("hitSlop")).toBe(false);
    expect(
      source.includes(
        "testID={`budget-row-${row.account}-${row.currency}`}style={styles.row}",
      ),
    ).toBe(true);
  });

  it("the New Transaction auto switch, short of the amount beside it", () => {
    const source = read(
      "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    );
    expect(
      style(source, "postingAutoTag").includes("fontSize:fontSizes.xs"),
    ).toBe(true);
    expect(style(source, "postingAutoTag").includes("paddingVertical:1")).toBe(
      true,
    );
    const height = constant(source, "AUTO_TAG_HEIGHT");
    const slop = constant(source, "AUTO_TAG_HIT_SLOP", {
      AUTO_TAG_HEIGHT: height,
    });
    expect(height + slop.top + slop.bottom >= 44).toBe(true);
    // Inside the posting row, which is the sign toggle plus its padding.
    const row =
      constant(source, "SIGN_TOGGLE_SIZE") +
      constant(source, "POSTING_ROW_PADDING_V") * 2;
    expect(height + slop.top + slop.bottom <= row).toBe(true);
    // The sides stop at the gap to the amount field.
    expect(style(source, "postingAmountWrap").includes("gap:8")).toBe(true);
    expect(slop.left <= 8 && slop.right <= 8).toBe(true);
    expect(
      source.includes(
        "onPress={onToggleAuto}disabled={locked}hitSlop={AUTO_TAG_HIT_SLOP}",
      ),
    ).toBe(true);
  });

  it("Update Budget", () => {
    const source = read(
      "screens/budget-screen/components/budget-group-card.tsx",
    );
    expect(
      style(source, "updateButton").includes("paddingVertical:space.xxs"),
    ).toBe(true);
    expect(style(source, "updateText").includes("fontSize:fontSizes.md")).toBe(
      true,
    );
    const height = constant(source, "UPDATE_HEIGHT");
    const slop = constant(source, "UPDATE_HIT_SLOP", { UPDATE_HEIGHT: height });
    expect(height + slop.top + slop.bottom >= 44).toBe(true);
    expect(
      source.includes("onPress={()=>onUpdate(group)}hitSlop={UPDATE_HIT_SLOP}"),
    ).toBe(true);
  });

  it("the budget history toggle", () => {
    const source = read(
      "screens/budget-screen/components/budget-history-rows.tsx",
    );
    expect(style(source, "toggle").includes("minHeight:rowMinHeight")).toBe(
      true,
    );
    expect(
      source.includes(
        "style={styles.toggle}onPress={()=>setExpanded((value)=>!value)}",
      ),
    ).toBe(true);
  });
});
