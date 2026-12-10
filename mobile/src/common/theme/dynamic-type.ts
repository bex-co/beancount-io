/**
 * Dynamic Type layout policy — the one place that decides when enlarged text
 * stops fitting a side-by-side row.
 *
 * Rows that pair a leading label with a trailing value (merchant rows, report
 * breakdown rows) work fine at the default text size and start fighting for
 * width as the user's text size grows: the label truncates to an ambiguous
 * `RealEst…` while the amount keeps its own cap. Above the threshold below,
 * those rows stack the trailing block under the label instead.
 *
 * This module is pure (no react-native import) so the unit-test runner can load
 * it under plain Node; callers read the live scale from
 * `useWindowDimensions().fontScale`.
 */

import { amountMaxFontSizeMultiplier } from "./typography";

/**
 * Font scale at or above which a label+value row stacks.
 *
 * React Native reports iOS Dynamic Type as these `fontScale`s
 * (`RCTAccessibilityManager.mm`, which nothing in this app overrides): xxLarge
 * 1.235, xxxLarge 1.353 — the largest *non*-accessibility size — and
 * accessibility-medium (AX1) 1.786. 1.5 sits between the last two, so the default
 * and every ordinary larger setting keep the existing single-line geometry byte
 * for byte, and only the accessibility sizes (AX1 and up) switch to the stacked
 * variant. It was 1.3, written as "the first step past xxxLarge ≈ 1.235" with the
 * ladder one step off, which put xxxLarge on the stacked side (w22/032).
 */
export const STACKED_LAYOUT_FONT_SCALE = 1.5;

/**
 * Whether label+value rows should stack at this text size.
 *
 * Defensive about the input because `fontScale` comes from the platform: a
 * missing or non-finite value means "unknown", which must read as the default
 * size rather than silently restyling every row.
 */
export function prefersStackedLayout(fontScale: number | undefined): boolean {
  if (typeof fontScale !== "number" || !Number.isFinite(fontScale)) {
    return false;
  }
  return fontScale >= STACKED_LAYOUT_FONT_SCALE;
}

/**
 * Share of a list row, inside its padding, that its trailing figures may take
 * beside the icon and name (`amountOverflows`'s `room`). Wider figures move to
 * their own line, so they cannot squeeze the payee and date to "q." over "S."
 * on Transactions (w23-routine/328) or an account journal's payee to
 * "qa-2026…" (w23-routine/336).
 */
export const ROW_AMOUNT_SHARE = 0.5;

/**
 * JetBrains Mono, the face row amounts are set in, advances every glyph
 * 600/1000 em.
 */
const MONO_ADVANCE_EM = 0.6;

/** Bidi isolates and combining marks take no width of their own. */
const ZERO_ADVANCE = /[\p{Cf}\p{Mn}]/u;

/**
 * Whether `amount`, on one line in the mono face at `fontSize` and grown with
 * the text size up to the amount cap, is wider than `room` points.
 *
 * The other reason a label+value row stacks, at any text size. An amount has
 * no break inside its digits, so one wider than its column wrapped after its
 * sign and read as "-" above "$1,234,567,890.12" at xxxLarge, or cut a
 * 28-digit quotient between digits at the default size (w23-routine/327).
 * The face is monospaced, so a character count gives the exact width.
 *
 * Room that is not known yet (0 before the row's first layout) reads as
 * fitting, so a row keeps its side-by-side geometry until it is measured.
 */
export function amountOverflows(
  amount: string,
  fontSize: number,
  fontScale: number | undefined,
  room: number,
): boolean {
  if (!(room > 0)) return false;
  const scale =
    typeof fontScale === "number" && Number.isFinite(fontScale)
      ? Math.min(fontScale, amountMaxFontSizeMultiplier)
      : 1;
  let cells = 0;
  for (const char of amount) {
    if (!ZERO_ADVANCE.test(char)) cells += 1;
  }
  return cells * MONO_ADVANCE_EM * fontSize * scale > room;
}

/**
 * `styles` with each fixed `lineHeight` dropped once text is enlarged, so the
 * platform's natural line height applies. React Native already multiplies a
 * point `lineHeight` by the text size on iOS, so growing it here as well made
 * every line about twice as tall at AX2 (24 pt became 111 pt) and split a
 * wrapped name far apart (w21/247); no pre-scaling is needed, and the natural
 * line height can neither clip a glyph nor double the spacing. The default and
 * smaller sizes keep their line heights exactly.
 */
export function relaxLineHeights<T extends Record<string, object>>(
  styles: T,
  fontScale: number | undefined,
): T {
  if (typeof fontScale !== "number" || !Number.isFinite(fontScale)) {
    return styles;
  }
  if (fontScale <= 1) return styles;
  const relaxed: Record<string, object> = {};
  for (const [name, style] of Object.entries(styles)) {
    if (typeof (style as { lineHeight?: unknown }).lineHeight !== "number") {
      relaxed[name] = style;
      continue;
    }
    const { lineHeight: _lineHeight, ...rest } = style as {
      lineHeight: number;
    };
    relaxed[name] = rest;
  }
  return relaxed as T;
}
