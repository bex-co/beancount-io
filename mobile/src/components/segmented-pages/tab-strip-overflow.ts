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
 * `null` when it already does. A tab cut off at the trailing edge stayed cut
 * off after it was selected ("Liabilitie" under the fade) (w21/886), and an
 * RTL strip or live text-size resize pushed the active tab past the edge
 * (w23-routine/297). `gutter` leaves a little of the strip beyond it.
 */
export function tabRevealScrollX({
  tabX,
  tabWidth,
  viewportWidth,
  offset,
  contentWidth,
  gutter = 12,
}: {
  tabX: number;
  tabWidth: number;
  viewportWidth: number;
  offset: number;
  contentWidth?: number;
  gutter?: number;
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
  if (
    tabX >= clampedOffset &&
    tabX + tabWidth <= clampedOffset + viewportWidth
  ) {
    return null;
  }
  const raw =
    tabX < clampedOffset
      ? Math.max(0, tabX - gutter)
      : tabX + tabWidth - viewportWidth + gutter;
  const target =
    maxOffset !== undefined
      ? Math.max(0, Math.min(raw, maxOffset))
      : Math.max(0, raw);
  return target === clampedOffset ? null : target;
}

/**
 * Narrowest tab viewport worth keeping beside the trailing action, even when
 * every label is short: below this the strip is a sliver nobody can aim at.
 */
const MIN_TAB_VIEWPORT = 160;

/**
 * Whether the trailing action ("See all") should move to its own row. It shares
 * the tab row while the remaining viewport can still show the widest tab whole
 * (and at least {@link MIN_TAB_VIEWPORT}), so scrolling reveals every label.
 * Enlarged or long translated text breaks that, and then the tabs get the full
 * width. A strip whose labels all fit in less never needs more. Widths are the
 * header row's and the action's natural width, so the answer holds once the
 * action has moved.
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
  const wanted = Math.max(MIN_TAB_VIEWPORT, widestTabWidth);
  const needed =
    tabsContentWidth > 0 ? Math.min(tabsContentWidth, wanted) : wanted;
  return rowWidth - trailingWidth < needed;
}
