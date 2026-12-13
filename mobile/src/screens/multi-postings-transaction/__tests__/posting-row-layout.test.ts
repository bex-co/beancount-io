import fs from "fs";
import path from "path";
import { prefersStackedLayout } from "../../../common/theme/dynamic-type";
import {
  amountMaxFontSizeMultiplier,
  fontSizes,
} from "../../../common/theme/typography";

/**
 * At AX2 a New Transaction posting shared its row with the amount controls and
 * its account read "Asse…cking" / "Ex…ries" (w21/029). From the shared stacking
 * threshold the account takes its own lines, head-ellipsized so the leaf
 * survives, with the amount controls under it at the trailing edge. Below the
 * threshold it keeps the same wrapped, head-ellipsized rule (w23-routine/379).
 * Checked on the source: the row lives in a screen the unit runner cannot
 * render.
 */
const source = fs.readFileSync(
  path.join(__dirname, "..", "multi-postings-transaction-screen.tsx"),
  "utf8",
);
const block = (name: string) => {
  const start = source.indexOf(`    ${name}: {`);
  return start < 0 ? "" : source.slice(start, source.indexOf("},", start));
};

describe("New Transaction posting row layout", () => {
  it("stacks from the shared threshold, which AX2 crosses", () => {
    expect(
      source.includes("const stacked = prefersStackedLayout(fontScale);"),
    ).toBe(true);
    expect(prefersStackedLayout(2)).toBe(true);
    expect(prefersStackedLayout(1)).toBe(false);
    expect(block("postingRowStacked").includes('flexDirection: "column"')).toBe(
      true,
    );
    expect(source.includes("stacked && styles.postingRowStacked")).toBe(true);
  });

  // w23-routine/379: below the threshold the account kept one middle-ellipsized
  // line, so at the default size the last row read "Expense...roceries" beside
  // blank space. Stacked or not, it wraps at its colons onto up to three lines
  // (two cut `Expenses:Entertainment:Streaming` beside the auto tag) and loses
  // its head, never its middle.
  it("keeps the account's leaf on up to three lines at every size", () => {
    const keyIdx = source.indexOf("key={`posting-account-${fontScale}`}");
    expect(keyIdx >= 0).toBe(true);
    const textStart = source.lastIndexOf("<AccountText", keyIdx);
    const textEnd = source.indexOf("/>", keyIdx);
    const accountText = source.slice(textStart, textEnd);
    expect(accountText.includes("numberOfLines={3}")).toBe(true);
    expect(accountText.includes('ellipsizeMode="head"')).toBe(true);
    expect(accountText.includes("stacked")).toBe(false);
    expect(accountText.includes('"middle"')).toBe(false);
    // Drawn with its breaks, labelled without them (w23-routine/414).
    expect(accountText.includes("account={posting.account}")).toBe(true);
    expect(accountText.includes("format={isolateAccountPath}")).toBe(true);
    // The placeholder keeps the same box.
    const placeholderIdx = source.indexOf(
      "key={`posting-placeholder-${fontScale}`}",
    );
    const placeholder = source.slice(
      placeholderIdx,
      source.indexOf("</Text>", placeholderIdx),
    );
    expect(placeholder.includes("numberOfLines={3}")).toBe(true);
    expect(placeholder.includes('ellipsizeMode="head"')).toBe(true);
    // The row's flex: 1 wrapper would collapse in the column.
    expect(
      source.includes(
        "style={stacked ? undefined : styles.postingAccountWrap}",
      ),
    ).toBe(true);
  });

  it("puts the amount controls under the account and remeasures live", () => {
    expect(
      block("postingAmountWrapStacked").includes('alignSelf: "flex-end"'),
    ).toBe(true);
    expect(source.includes("key={`posting-account-${fontScale}`}")).toBe(true);
  });

  // w23-routine/277: at AX2 the uncapped sign glyph + fixed lineHeight: 18
  // pushed −/+ down onto and past the bottom rim of the fixed 28×28 circle.
  it("caps the sign toggle glyph to the amount cap without a fixed lineHeight", () => {
    const keyIdx = source.indexOf("key={`sign-${fontScale}`}");
    expect(keyIdx >= 0).toBe(true);
    const tagStart = source.lastIndexOf("<Text", keyIdx);
    const tagEnd = source.indexOf(">", keyIdx);
    const signTextTag = source.slice(tagStart, tagEnd + 1);
    expect(
      signTextTag.includes(
        "maxFontSizeMultiplier={amountMaxFontSizeMultiplier}",
      ),
    ).toBe(true);

    const signStyle = block("signToggleText");
    expect(signStyle.includes("lineHeight")).toBe(false);

    const sizeMatch = source.match(/const SIGN_TOGGLE_SIZE = (\d+);/);
    expect(sizeMatch !== null).toBe(true);
    const circleSize = Number(sizeMatch![1]);
    expect(fontSizes.lg * amountMaxFontSizeMultiplier < circleSize).toBe(true);
    expect(block("signTogglePlaceholder").includes("SIGN_TOGGLE_SIZE")).toBe(
      true,
    );
  });

  // w23-routine/282: under Persian RTL, mirroring [signToggle, postingAmountInput]
  // placed (−)/(+) to the right of the digits and left a blank placeholder gap
  // before 0.00 at the trailing edge.
  it("keeps the sign button leading the amount in LTR while autoToggle stays trailing", () => {
    const signedStyle = block("postingSignedAmount");
    expect(signedStyle.includes('direction: "ltr"')).toBe(true);
    expect(signedStyle.includes("minHeight: SIGN_TOGGLE_SIZE")).toBe(true);

    const signedOpen = source.indexOf(
      "<View style={styles.postingSignedAmount}>",
    );
    expect(signedOpen >= 0).toBe(true);
    const autoMarker = source.indexOf("{autoToggle.rendered ?", signedOpen);
    expect(autoMarker > signedOpen).toBe(true);
    const signedBlock = source.slice(signedOpen, autoMarker);
    const toggleIdx = signedBlock.indexOf("styles.signToggle");
    const inputIdx = signedBlock.indexOf("styles.postingAmountInput");
    expect(toggleIdx >= 0 && inputIdx > toggleIdx).toBe(true);
    expect(signedBlock.includes("!isRtlLayout()")).toBe(true);
    expect(signedBlock.includes("</View>")).toBe(true);
  });
});
