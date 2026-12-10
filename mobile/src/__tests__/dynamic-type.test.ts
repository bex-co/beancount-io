// Value imports must be relative: the jest-lite runner resolves "@/" only for
// type imports. dynamic-type.ts is deliberately react-native-free so it loads
// under plain Node.
import {
  STACKED_LAYOUT_FONT_SCALE,
  amountOverflows,
  prefersStackedLayout,
} from "../common/theme/dynamic-type";

// The iOS Dynamic Type ladder, as React Native reports `fontScale`
// (React/CoreModules/RCTAccessibilityManager.mm): seven ordinary sizes, then
// the five accessibility sizes AX1 to AX5.
const IOS_NON_ACCESSIBILITY_SCALES = [
  0.823, // xSmall
  0.882, // Small
  0.941, // Medium
  1, // Large (the default)
  1.118, // xLarge
  1.235, // xxLarge
  1.353, // xxxLarge, the largest ordinary size
];
const IOS_ACCESSIBILITY_SCALES = [
  1.786, // AX1
  2.143, // AX2
  2.643, // AX3
  3.143, // AX4
  3.571, // AX5
];

describe("prefersStackedLayout", () => {
  it("keeps the side-by-side row at the default text size", () => {
    expect(prefersStackedLayout(1)).toBe(false);
  });

  it("keeps the side-by-side row at every ordinary larger size", () => {
    // The contract the nine Dynamic Type fixes are built on: geometry below the
    // threshold must be untouched, so nothing here may stack.
    for (const scale of IOS_NON_ACCESSIBILITY_SCALES) {
      expect(prefersStackedLayout(scale)).toBe(false);
    }
  });

  it("stacks at every accessibility text size", () => {
    for (const scale of IOS_ACCESSIBILITY_SCALES) {
      expect(prefersStackedLayout(scale)).toBe(true);
    }
  });

  it("switches exactly at the threshold", () => {
    expect(prefersStackedLayout(STACKED_LAYOUT_FONT_SCALE)).toBe(true);
    expect(prefersStackedLayout(STACKED_LAYOUT_FONT_SCALE - 0.001)).toBe(false);
  });

  it("keeps the largest ordinary size side by side and stacks the first accessibility size", () => {
    // 1.353 (xxxLarge) must not stack and 1.786 (AX1) must: the rule the module
    // documents, which the threshold broke while the ladder here had xxxLarge as
    // a second 1.235 (w22/032).
    expect(prefersStackedLayout(1.353)).toBe(false);
    expect(prefersStackedLayout(1.786)).toBe(true);
  });

  it("sits between the largest ordinary size and the first accessibility size", () => {
    // Otherwise an ordinary "larger text" setting would restyle rows that fit,
    // or an accessibility size would keep rows that do not.
    expect(STACKED_LAYOUT_FONT_SCALE > 1.353).toBeTruthy();
    expect(STACKED_LAYOUT_FONT_SCALE < 1.786).toBeTruthy();
  });

  it("reads an unknown scale as the default size", () => {
    expect(prefersStackedLayout(undefined)).toBe(false);
    expect(prefersStackedLayout(Number.NaN)).toBe(false);
    expect(prefersStackedLayout(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe("amountOverflows", () => {
  // Money flow on a 390 pt iPhone: the posting row's line is 324 pt wide
  // (gutters, card border and row padding), and the amount may take 60% of it
  // beside the account, in 14 pt JetBrains Mono (8.4 pt a character).
  const room = 324 * 0.6;
  const billion = "-$1,234,567,890.12";
  const quotient = "+$3.333333333333333333333333333";

  it("keeps an 18-character amount beside the account up to xxLarge", () => {
    for (const scale of [0.823, 1, 1.118, 1.235]) {
      expect(amountOverflows(billion, 14, scale, room)).toBe(false);
    }
  });

  it("moves it off at xxxLarge, where it wrapped after its sign (w23-routine/327)", () => {
    expect(amountOverflows(billion, 14, 1.353, room)).toBe(true);
  });

  it("moves a 28-digit quotient off at the default size", () => {
    expect(amountOverflows(quotient, 14, 1, room)).toBe(true);
  });

  it("never moves a short amount off, at any size", () => {
    for (const scale of [
      ...IOS_NON_ACCESSIBILITY_SCALES,
      ...IOS_ACCESSIBILITY_SCALES,
    ]) {
      expect(amountOverflows("-$23.50", 14, scale, room)).toBe(false);
    }
  });

  it("grows the amount only to the amount cap", () => {
    // 16 characters: 188.2 pt at the 1.4 cap, which AX5's 3.571 would take to
    // 480 pt; 17 come to 199.9 pt.
    expect(amountOverflows("-$123,456,789.01", 14, 3.571, room)).toBe(false);
    expect(amountOverflows("-$123,456,789.012", 14, 3.571, room)).toBe(true);
  });

  it("does not count bidi isolates as characters", () => {
    // 23 characters at 8.4 pt fill 193.2 of the 194.4 pt; 24 do not fit.
    expect(amountOverflows("-0.0023456789012345 ETH", 14, 1, room)).toBe(false);
    expect(
      amountOverflows("\u2066-0.0023456789012345 ETH\u2069", 14, 1, room),
    ).toBe(false);
    expect(amountOverflows("-0.00234567890123456 ETH", 14, 1, room)).toBe(true);
  });

  it("reads room not measured yet as fitting, and an unknown scale as the default", () => {
    expect(amountOverflows(quotient, 14, 1, 0)).toBe(false);
    expect(amountOverflows(quotient, 14, 1, Number.NaN)).toBe(false);
    expect(amountOverflows(billion, 14, undefined, room)).toBe(false);
    expect(amountOverflows(quotient, 14, Number.NaN, room)).toBe(true);
  });
});
