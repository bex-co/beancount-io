import fs from "fs";
import path from "path";
import { prefersStackedLayout } from "../../../../common/theme/dynamic-type";

/**
 * At AX2 a Budget card's account shared its row with Update Budget and was
 * middle-ellipsized to "Ex…ing" / "Ex…ries" (w21/027). From the shared stacking
 * threshold the account takes its own lines and Update Budget moves under it.
 * At every size the account wraps at its colons, head-ellipsized so the leaf
 * survives (w23-routine/382). Checked on the source: the card runs queries the
 * unit runner cannot execute.
 */
const source = fs.readFileSync(
  path.join(__dirname, "..", "budget-group-card.tsx"),
  "utf8",
);
const block = (name: string) => {
  const start = source.indexOf(`    ${name}: {`);
  return start < 0 ? "" : source.slice(start, source.indexOf("},", start));
};

describe("Budget card title at large text sizes", () => {
  it("stacks from the shared threshold, which AX2 crosses", () => {
    expect(
      source.includes("const stacked = prefersStackedLayout(fontScale);"),
    ).toBe(true);
    // AX2 (accessibility-large) is about 2x body text.
    expect(prefersStackedLayout(2)).toBe(true);
    expect(prefersStackedLayout(1)).toBe(false);
  });

  it("gives the account its own lines and keeps its leaf", () => {
    expect(block("titleStacked").includes('flexDirection: "column"')).toBe(
      true,
    );
    expect(
      source.includes("[styles.titleRow, stacked && styles.titleStacked]"),
    ).toBe(true);
    // A flex: 1 title would collapse to nothing in the column.
    expect(block("accountStacked").includes("flex: 0")).toBe(true);
  });

  // w23-routine/382: beside Update Budget one middle-ellipsized line made
  // `…:Household:Maintenance:Appliances` and `…:Household:Insurance:Appliances`
  // both read "Expenses:Qa…ce:Appliances" at the default size, and stacked, two
  // lines with no break opportunity split "Expenses:Entertainm" / "ent:Streaming"
  // at AX2. As on New Transaction and transaction detail (w23-routine/379,
  // /380), it wraps at its colons onto up to three lines and loses its head,
  // never its middle.
  it("keeps the account's leaf on up to three lines at every size", () => {
    const keyIdx = source.indexOf("key={`account-${fontScale}`}");
    expect(keyIdx >= 0).toBe(true);
    const title = source.slice(
      source.lastIndexOf("<AccountText", keyIdx),
      source.indexOf("/>", keyIdx),
    );
    expect(title.includes("numberOfLines={3}")).toBe(true);
    expect(title.includes('ellipsizeMode="head"')).toBe(true);
    expect(title.includes('"middle"')).toBe(false);
    expect(title.includes("numberOfLines={stacked")).toBe(false);
    // Drawn with its breaks, labelled without them (w23-routine/414).
    expect(title.includes("account={group.account}")).toBe(true);
    expect(title.includes("format={isolateAccountPath}")).toBe(true);
  });

  it("moves Update Budget under the account and remeasures live", () => {
    expect(source.includes("stacked && styles.updateButtonStacked")).toBe(true);
    expect(source.includes("key={`account-${fontScale}`}")).toBe(true);
  });
});

/**
 * The stat row is three `flex: 1` columns, a third of the card each. At AX2 a
 * label wider than that ("Abweichung", "Отклонение", "Відхилення") broke by
 * character ("Abweich" / "ung") and pushed its amount a line lower than the
 * other two (w22/034). From the same stacking threshold the stats take a line
 * each, label above amount, so a label has the card's whole width.
 */
describe("Budget card stats at large text sizes", () => {
  it("lays the three stats out as a column from the shared threshold", () => {
    expect(block("statsStacked").includes('flexDirection: "column"')).toBe(
      true,
    );
    // A wrapping column is only as wide as its widest stat.
    expect(block("statsStacked").includes('flexWrap: "nowrap"')).toBe(true);
    expect(
      source.includes("style={[styles.stats, stacked && styles.statsStacked]}"),
    ).toBe(true);
    // Budget, Actual and Variance.
    expect(source.split("style={styles.stat}").length).toBe(4);
  });

  // w23-routine/586: in fixed thirds `$1,250,000.00` broke into "$1,250,000.0"
  // over "0" at the default size, and at xxLarge `€18,500.00` touched the
  // amount after it.
  it("keeps three columns at ordinary sizes, as wide as their amounts need", () => {
    for (const scale of [1, 1.235, 1.353]) {
      expect(prefersStackedLayout(scale)).toBe(false);
    }
    // An amount that does not fit beside the others takes a new line.
    expect(block("stats").includes('flexWrap: "wrap"')).toBe(true);
    expect(block("stats").includes("rowGap: space.sm")).toBe(true);
    expect(block("stat").includes("paddingEnd: space.sm")).toBe(true);
    // Amounts under a quarter of the card share it in equal thirds. A flex: 1
    // stat has no width of its own, so it would never wrap.
    expect(block("stat").includes("flexGrow: 1")).toBe(true);
    expect(block("stat").includes('minWidth: "25%"')).toBe(true);
    expect(/flex: |flexBasis|flexShrink/.test(block("stat"))).toBe(false);
  });
});
