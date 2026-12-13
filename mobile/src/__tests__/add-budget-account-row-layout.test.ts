import fs from "fs";
import path from "path";
import { breakableAccount } from "../common/account-util";
import { prefersStackedLayout } from "../common/theme/dynamic-type";

/**
 * Add Budget and Update Budget drew the account on one head-cut line capped
 * at 58% of the row, while the label's `flex: 1` kept the rest. At AX2
 * `Expenses:Food:Groceries` read "…od:Groceries", a long German account
 * "…arktbesuche", and at the default size a long one lost its head beside
 * about 90 pt of empty label column (w23-routine/410). Update Budget cannot
 * change the account, so that row is the only thing saying which budget is
 * being changed. It now follows New Transaction, transaction detail and Budget
 * (w23-routine/379, /380, /382). Checked on the source: the screen runs
 * queries the unit runner cannot execute.
 */
const source = fs.readFileSync(
  path.join(
    __dirname,
    "..",
    "screens",
    "add-budget-screen",
    "add-budget-screen.tsx",
  ),
  "utf8",
);
const squashed = source.replace(/\s+/g, "");
const block = (name: string) => {
  const start = source.indexOf(`    ${name}: {`);
  return start < 0 ? "" : source.slice(start, source.indexOf("},", start));
};
// The FormRow value: the chosen account (`AccountText`), or the value Text,
// both keyed `value-…`.
const valueTexts = (() => {
  const start = source.indexOf("const valueText =");
  return start < 0 ? "" : source.slice(start, source.indexOf(");", start));
})();
// The Account row: the FormRow that draws the account.
const accountRow = (() => {
  const labelIdx = source.indexOf('label={t("account")}');
  return labelIdx < 0
    ? ""
    : source.slice(
        source.lastIndexOf("<FormRow", labelIdx),
        source.indexOf("/>", labelIdx),
      );
})();
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);

describe("Add Budget's Account row", () => {
  it("draws the account so that it wraps at its colons", () => {
    expect(accountRow.includes("account={account}")).toBe(true);
    expect(squashed.includes("constwraps=account!==undefined;")).toBe(true);
    expect(
      valueTexts
        .replace(/\s+/g, "")
        .includes(
          'account?(<AccountTextkey={`value-${fontScale}`}style={valueStyle}numberOfLines={3}ellipsizeMode="head"account={account}format={isolateAccountPath}/>',
        ),
    ).toBe(true);
    // The zero-width space after each colon is the only break opportunity:
    // iOS does not break at a colon between letters.
    expect(breakableAccount("Expenses:Food:Groceries")).toBe(
      ["Expenses:", "Food:", "Groceries"].join(ZERO_WIDTH_SPACE),
    );
  });

  it("takes up to three lines and keeps the leaf, never the head", () => {
    expect(valueTexts.includes("numberOfLines={3}")).toBe(true);
    expect(valueTexts.includes("numberOfLines={wraps ? 3 : 1}")).toBe(true);
    expect(valueTexts.split('ellipsizeMode="head"').length - 1).toBe(2);
    expect(valueTexts.includes('"middle"')).toBe(false);
  });

  it("gives the account the room its label does not use, not 58% of the row", () => {
    expect(
      squashed.includes(
        "constvalueStyle=[styles.value,wraps&&styles.accountValue,muted&&styles.valueMuted,];",
      ),
    ).toBe(true);
    expect(valueTexts.split("style={valueStyle}").length - 1).toBe(2);
    expect(block("accountValue").includes('maxWidth: "100%"')).toBe(true);
    expect(block("accountValue").includes("flexShrink: 1")).toBe(true);
    // Wrapped lines start at the leading edge, in Persian too.
    expect(block("accountValue").includes("LEADING_TEXT_ALIGN")).toBe(true);
    // The label keeps its own width: `flex: 0` drops the `flex: 1` basis of 0
    // that would let the account squeeze it, and `flexGrow` gives it only the
    // room left over.
    expect(
      squashed.includes("style={[styles.label,wraps&&styles.accountLabel]}"),
    ).toBe(true);
    expect(block("accountLabel").includes("flex: 0")).toBe(true);
    expect(block("accountLabel").includes("flexGrow: 1")).toBe(true);
    expect(block("accountLabel").includes("flexShrink")).toBe(false);
  });

  it("goes under its label from the shared threshold, which AX2 crosses", () => {
    expect(
      squashed.includes(
        "{wraps&&prefersStackedLayout(fontScale)?(<Viewstyle={styles.accountStacked}>{labelText}{valueText}</View>",
      ),
    ).toBe(true);
    expect(block("accountStacked").includes("flex: 1")).toBe(true);
    // AX2 (accessibility-large) is about 2x body text.
    expect(prefersStackedLayout(2.143)).toBe(true);
    expect(prefersStackedLayout(1)).toBe(false);
  });

  it("keeps the other rows on one line and the spoken value plain", () => {
    // Date, Interval and Currency pass no `account`.
    const rows = source
      .split("<FormRow")
      .slice(1)
      .map((row) => row.slice(0, row.indexOf("/>")));
    expect(rows.length).toBe(4);
    expect(rows.filter((row) => row.includes("account=")).length).toBe(1);
    expect(block("value").includes('maxWidth: "58%"')).toBe(true);
    // VoiceOver reads the account as written, with no zero-width spaces.
    expect(
      accountRow.includes(
        'spokenValue={account || t("budgetAccountNotSelected")}',
      ),
    ).toBe(true);
    expect(
      squashed.includes("accessibilityValue={{text:spokenValue??value}}"),
    ).toBe(true);
  });
});
