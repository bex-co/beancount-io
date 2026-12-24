import fs from "fs";
import path from "path";
import vm from "vm";
import { iconActionSize, rowMinHeight, space } from "../common/theme/spacing";

// w23-routine/417: six controls on Home, Budget and New Transaction took taps
// in a box 21 to 34 pt tall, and a tap a little above or below one did
// nothing. Their styles read tokens getStyles cannot evaluate outside the app,
// so each box is computed from its source, as the range pills' is (w21/998,
// w23-routine/418). w23-routine/472 added the three that 417 did not measure.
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
      source.includes("active&&styles.tabActive,]}hitSlop={TAB_HIT_SLOP}"),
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

  it("the Home budget card's one row when no budget is set", () => {
    const source = read("screens/home-screen/components/budget-card.tsx");
    expect(style(source, "emptyRow").includes("minHeight:rowMinHeight")).toBe(
      true,
    );
    expect(
      source.includes("style={styles.emptyRow}onPress={openAllBudgets}"),
    ).toBe(true);
  });

  it("the Filters chips, clear of the next line's", () => {
    const source = read(
      "screens/transaction-filters-screen/transaction-filters-screen.tsx",
    );
    // The drawing the height models: a 13 pt label's 16 pt line, 6 pt of
    // padding and a 1 pt edge above and below.
    const chip = style(source, "chip");
    expect(chip.includes("paddingVertical:6")).toBe(true);
    expect(chip.includes("borderWidth:1")).toBe(true);
    expect(style(source, "chipText").includes("fontSize:fontSizes.sm")).toBe(
      true,
    );
    const height = constant(source, "CHIP_HEIGHT");
    const slop = constant(source, "CHIP_SLOP_V", { CHIP_HEIGHT: height });
    const hitSlop = constant(source, "CHIP_HIT_SLOP", { CHIP_SLOP_V: slop });
    expect(height).toBe(30);
    expect(Object.keys(hitSlop).join()).toBe("top,bottom");
    expect(height + hitSlop.top + hitSlop.bottom >= 44).toBe(true);
    // Chips wrap, and a slop past half the gap would take the next line's taps.
    expect(style(source, "chipRow").includes("rowGap:CHIP_SLOP_V*2")).toBe(
      true,
    );
    expect(source.includes("onPress={onPress}hitSlop={CHIP_HIT_SLOP}")).toBe(
      true,
    );
  });

  it("the plan sheet's Terms and Privacy, short of the button under them", () => {
    const source = read("screens/plan-screen/plan-sheet/plan-sheet.tsx");
    const link = style(source, "link");
    expect(link.includes("lineHeight:20")).toBe(true);
    expect(link.includes("paddingVertical:space.md")).toBe(true);
    expect(20 + space.md * 2 >= 44).toBe(true);
    // The row reaches over the sheet's gaps, never past them.
    expect(style(source, "links").includes("marginVertical:-space.sm")).toBe(
      true,
    );
    expect(source.includes("body:{gap:space.md}")).toBe(true);
    expect(space.sm <= space.md).toBe(true);
    expect(source.split("style={styles.link}").length - 1).toBe(2);
  });

  describe("the range pills", () => {
    const source = read("components/time-range-pills/index.tsx");
    const metrics = () => {
      const padding = constant(source, "PILL_PADDING_V");
      const height = constant(source, "PILL_HEIGHT", {
        PILL_PADDING_V: padding,
      });
      return {
        height,
        slop: constant(source, "PILL_SLOP_V", { PILL_HEIGHT: height }),
      };
    };

    it("take taps 8 pt above and below their 28 pt drawing", () => {
      const { height, slop } = metrics();
      // The drawing the height models: 6 pt of padding above and below a
      // label of 16 pt type.
      expect(
        style(source, "pill").includes("paddingVertical:PILL_PADDING_V"),
      ).toBe(true);
      expect(style(source, "label").includes("fontSize:fontSizes.sm")).toBe(
        true,
      );
      expect(height).toBe(28);
      const hitSlop = constant(source, "PILL_HIT_SLOP", { PILL_SLOP_V: slop });
      // Nothing at the sides: neighbouring pills are 6 pt apart.
      expect(Object.keys(hitSlop).join()).toBe("top,bottom");
      expect(hitSlop.top).toBe(slop);
      expect(hitSlop.bottom).toBe(slop);
      expect(height + slop * 2 >= 44).toBe(true);
      expect(
        source.includes(
          "style={[styles.pill,{paddingHorizontal:padding}]}hitSlop={PILL_HIT_SLOP}",
        ),
      ).toBe(true);
    });

    it("lie inside their strip, slop and all", () => {
      // A ScrollView takes no touch outside its bounds: a strip that ended at
      // the pills' bottom edge left the slop below them dead.
      expect(style(source, "row").includes("paddingVertical:PILL_SLOP_V")).toBe(
        true,
      );
      for (const variant of ["fitRow", "scrollRow"]) {
        expect(
          /padding(Top|Bottom|Vertical)/.test(style(source, variant)),
        ).toBe(false);
      }
      expect(
        source.includes(
          "contentContainerStyle={[styles.row,scrollable?styles.scrollRow:styles.fitRow,]}",
        ),
      ).toBe(true);
      // Only a row that ends its card gives the band back, over the card's
      // bottom padding.
      expect(
        style(source, "endsCard").includes("marginBottom:-PILL_SLOP_V"),
      ).toBe(true);
      expect(
        source.includes(
          "style={[styles.scrollView,endsCard&&styles.endsCard]}",
        ),
      ).toBe(true);
      expect(source.includes("endsCard=false,")).toBe(true);
      const card = read("components/dashboard-card/index.tsx");
      expect(style(card, "card").includes("paddingVertical:space.lg")).toBe(
        true,
      );
      expect(space.lg >= metrics().slop).toBe(true);
    });

    it("keep the band clear of what follows them on every screen", () => {
      const callers: string[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const file = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (entry.name !== "__tests__") walk(file);
          } else if (
            /\.tsx$/.test(entry.name) &&
            fs.readFileSync(file, "utf8").includes("<TimeRangePills")
          ) {
            callers.push(path.relative(path.join(__dirname, ".."), file));
          }
        }
      };
      walk(path.join(__dirname, ".."));
      // A new caller decides here whether its row ends a card.
      expect(callers.sort()).toEqual([
        "components/balance-chart-card/index.tsx",
        "screens/account-picker-screen/account-picker-screen.tsx",
        "screens/budget-screen/budget-screen.tsx",
        "screens/home-screen/components/account-charts-card.tsx",
        "screens/reports-screen/reports-screen.tsx",
      ]);

      // Home's chart card and account detail end with the row: the band lies
      // over the card's bottom padding and nothing moves.
      expect(
        read("screens/home-screen/components/account-charts-card.tsx").includes(
          "onChange={setRange}endsCard/></FadeInView></DashboardCard>",
        ),
      ).toBe(true);
      expect(
        read("components/balance-chart-card/index.tsx").includes(
          "onChange={setRange}endsCard/></DashboardCard>",
        ),
      ).toBe(true);

      // On Reports and Budget a list follows the row and would be drawn over
      // the band, so the band stays in the layout and the list's top gutter
      // gives up as much: the first card stays 16 pt below the pills.
      const reports = read("screens/reports-screen/reports-screen.tsx");
      expect(
        reports.includes(
          "<TimeRangePillsvalue={timeRange}options={rangeOptions}onChange={setTimeRange}/>",
        ),
      ).toBe(true);
      expect(
        reports.includes("contentContainerStyle={reportScrollStyles.content}"),
      ).toBe(true);
      expect(
        read(
          "screens/reports-screen/components/report-scroll-style.ts",
        ).includes("content:{paddingTop:space.lg-PILL_SLOP_V,}"),
      ).toBe(true);

      const budget = read("screens/budget-screen/budget-screen.tsx");
      expect(budget.includes("onChange={changeSpan}/>")).toBe(true);
      expect(budget.includes("endsCard")).toBe(false);
      expect(
        style(budget, "listUnderPills").includes(
          "paddingTop:space.lg-PILL_SLOP_V",
        ),
      ).toBe(true);
      expect(style(budget, "list").includes("paddingTop:space.lg,")).toBe(true);
      // Under the pills, and only there: they show exactly when hasContent.
      expect(budget.includes("{hasContent&&(<TimeRangePills")).toBe(true);
      expect(
        budget.includes(
          "constlistStyle=[styles.list,hasContent&&styles.listUnderPills];",
        ),
      ).toBe(true);
      expect(budget.includes("<Viewstyle={listStyle}>")).toBe(true);
      expect(budget.includes("contentContainerStyle={listStyle}")).toBe(true);
      expect(budget.includes("styles.list}")).toBe(false);

      // The account picker's chips scroll and are followed by their list, so
      // they keep the band in the layout too.
      const picker = read(
        "screens/account-picker-screen/account-picker-screen.tsx",
      );
      expect(picker.includes("endsCard")).toBe(false);
    });
  });
});
