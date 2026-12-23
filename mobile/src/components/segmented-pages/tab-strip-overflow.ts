/**
 * Current physical `contentOffset.x` of the tab strip. In LTR this is the
 * tracked `offset` clamped to the scrollable range once measured. In RTL, iOS
 * Fabric and Android anchor horizontal `ScrollView`s to the leading (physical
 * right) edge — starting at `maxOffset` without firing `onScroll`, and keeping
 * that right-edge distance when `contentWidth` or `viewportWidth` changes
 * (w23-routine/297).
 */
export function effectiveStripOffset({
  contentWidth,
  viewportWidth,
  offset,
  rtlOffsetFromRight,
  rtl = false,
}: {
  contentWidth: number;
  viewportWidth: number;
  offset: number;
  rtlOffsetFromRight: number;
  rtl?: boolean;
}): number {
  const maxOffset =
    viewportWidth > 0 ? Math.max(0, contentWidth - viewportWidth) : 0;
  if (!rtl) {
    return contentWidth > 0 && viewportWidth > 0
      ? Math.max(0, Math.min(offset, maxOffset))
      : Math.max(0, offset);
  }
  return Math.max(
    0,
    maxOffset - Math.max(0, Math.min(rtlOffsetFromRight, maxOffset)),
  );
}

/**
 * Whether the tab strip has labels past its trailing edge. The strip scrolls
 * instead of truncating tab names and hides its scroll indicator, so a fade at
 * that edge is the only sign a tab is out of view. Where the labels happen to
 * end on a word boundary at the edge (Russian's "Активы"), nothing else shows
 * that a third tab exists.
 */
export function tabStripHasMoreAfter({
  contentWidth,
  viewportWidth,
  offset,
  rtl = false,
}: {
  contentWidth: number;
  viewportWidth: number;
  offset: number;
  /**
   * An RTL ScrollView on iOS reports `contentOffset.x` as the distance still to
   * scroll toward the trailing (left) edge: largest at the visual start, 0 at
   * the end. Read from the start, as an LTR strip's is, the fade was false while
   * a tab was hidden and true once all showed (w21/887).
   */
  rtl?: boolean;
}): boolean {
  if (viewportWidth <= 0) return false;
  return rtl
    ? contentWidth > viewportWidth && offset > 1
    : contentWidth - viewportWidth - offset > 1;
}

/**
 * Where to scroll the tab strip so the tapped or active tab shows whole, or
 * `null` when it is in place. A tab cut off at the trailing edge stayed cut
 * off after it was selected ("Liabilitie" under the fade) (w21/886), and an
 * RTL strip or live text-size resize pushed the active tab past the edge
 * (w23-routine/297). `gutter` leaves a little of the strip beyond it.
 *
 * Beyond the first and last tabs there is only the strip's padding, so a
 * reveal there goes on to the end of the strip. Stopping a gutter short left
 * the first tab 4 pt into its 16 pt inset, out of line with the card below it
 * until relaunch (w23-routine/425). That holds for a first or last tab that is
 * already whole, too: Spanish's strip at AX1 is scrolled exactly its inset to
 * show the second tab, which left the first one whole against the card's edge
 * (w23-routine/465). `TimeRangePills` reveals its chips with this too: its own
 * copy left the account picker's first chip 3 pt into the row's inset
 * (w23-routine/426).
 */
export function tabRevealScrollX({
  tabX,
  tabWidth,
  viewportWidth,
  offset,
  contentWidth,
  gutter = 12,
  insetLeft = 0,
  insetRight = 0,
}: {
  tabX: number;
  tabWidth: number;
  viewportWidth: number;
  offset: number;
  contentWidth?: number;
  gutter?: number;
  /**
   * The strip content's padding at its physical left and right edges, in the
   * same x as `tabX` and `offset`: the leading inset is on the right in RTL.
   */
  insetLeft?: number;
  insetRight?: number;
}): number | null {
  if (viewportWidth <= 0 || tabWidth <= 0) return null;
  const maxOffset =
    contentWidth !== undefined && contentWidth > 0
      ? Math.max(0, contentWidth - viewportWidth)
      : undefined;
  const clampedOffset =
    maxOffset !== undefined
      ? Math.max(0, Math.min(offset, maxOffset))
      : Math.max(0, offset);
  const wholeAt = (x: number) =>
    tabX >= x && tabX + tabWidth <= x + viewportWidth;
  // A gutter before the first tab would hold nothing but padding, and likewise
  // after the last.
  const first = tabX - gutter < insetLeft;
  const last =
    maxOffset !== undefined &&
    tabX + tabWidth - viewportWidth + gutter > maxOffset - insetRight;
  let raw: number;
  if (first && wholeAt(0)) {
    raw = 0;
  } else if (last && wholeAt(maxOffset)) {
    raw = maxOffset;
  } else if (wholeAt(clampedOffset)) {
    return null;
  } else if (tabX < clampedOffset) {
    raw = first ? 0 : tabX - gutter;
  } else {
    raw = last ? maxOffset : tabX + tabWidth - viewportWidth + gutter;
  }
  const target =
    maxOffset !== undefined
      ? Math.max(0, Math.min(raw, maxOffset))
      : Math.max(0, raw);
  // Under a point is rounding between the tab's layout and the reported offset.
  return Math.abs(target - clampedOffset) < 1 ? null : target;
}

/**
 * Narrowest tab viewport worth keeping beside the trailing action, even when
 * every label is short: below this the strip is a sliver nobody can aim at.
 */
const MIN_TAB_VIEWPORT = 160;

/** The tab strip's inset before its first tab, and after its last. */
export const STRIP_INSET = 16;

/** Width of the fade over the strip's trailing edge while more tabs follow. */
export const STRIP_FADE_WIDTH = 28;

/**
 * Viewport that shows a tab whole at the strip's resting place: behind the
 * strip's inset, and clear of the fade over its far end.
 */
export function restingTabRoom(tabWidth: number): number {
  return STRIP_INSET + tabWidth + STRIP_FADE_WIDTH;
}

/**
 * Whether the trailing action ("See all") should move to its own row. It shares
 * the tab row while the remaining viewport has {@link restingTabRoom} for the
 * widest tab (and is at least {@link MIN_TAB_VIEWPORT}). Enlarged or long
 * translated text breaks that, and then the tabs get the full width. Room for
 * the tab alone is not enough: Spanish at AX1 opened with "Patrimonio neto"
 * scrolled out past the card's edge, and French with its end under the fade and
 * no other tab in sight (w23-routine/465). A strip whose labels all fit in less
 * never needs more. Widths are the header row's and the action's natural width,
 * so the answer holds once the action has moved.
 */
export function trailingNeedsOwnRow({
  rowWidth,
  trailingWidth,
  tabsContentWidth,
  widestTabWidth,
}: {
  rowWidth: number;
  trailingWidth: number;
  tabsContentWidth: number;
  widestTabWidth: number;
}): boolean {
  if (rowWidth <= 0 || trailingWidth <= 0) return false;
  const wanted = Math.max(MIN_TAB_VIEWPORT, restingTabRoom(widestTabWidth));
  const needed =
    tabsContentWidth > 0 ? Math.min(tabsContentWidth, wanted) : wanted;
  return rowWidth - trailingWidth < needed;
}
