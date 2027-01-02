import type { TextProps } from "react-native";

/**
 * Text props for a hero-sized money figure: the transaction detail headline,
 * the chart headline on Home and the account drill-down, and the account
 * table balance (whose 21+ character figures wrapped mid-number at the
 * default text size — w1/034), the Money flow posting amount
 * (w23-routine/327), the transaction list row amount (w23-routine/328), the
 * account journal row change (w23-routine/336), the amount read off a receipt
 * (w23-routine/570), the Budget card's three amounts and the Expenses and
 * Income totals in Reports (w23-routine/586), and the amount of a budget's dated
 * entry (w23-routine/591).
 *
 * A hero amount must stay one visual unit. Left to wrap, `-$26,560,000,000.00`
 * broke after its leading minus and `$640,480,000,000.00` broke inside a digit
 * group, so the first line read as a different number. It must not ellipsize
 * either — a truncated figure is also a different number — so a value too wide
 * for its row shrinks instead. The floor leaves room for the longest realistic
 * figure at the largest text size amounts allow.
 *
 * Never give a text that shrinks (`adjustsFontSizeToFit`) a `lineHeight`. React
 * Native shrinks it when its line is any fraction higher than its box, which
 * rounding to the pixel grid can cause, and no smaller font lowers a fixed line:
 * New Transaction's "DATE" was drawn at 4 pt (w23-routine/569). To keep a row's
 * height use `minHeight`, which also leaves the line room to spare.
 */
export const HERO_AMOUNT_FIT = {
  numberOfLines: 1,
  adjustsFontSizeToFit: true,
  minimumFontScale: 0.35,
} as const satisfies Pick<
  TextProps,
  "numberOfLines" | "adjustsFontSizeToFit" | "minimumFontScale"
>;
