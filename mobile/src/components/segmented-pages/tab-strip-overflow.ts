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
 * (w23-routine/297). `gutter` leaves a little of the strip beyond it, and
 * `clearLeft` and `clearRight` say how much a tab between two others needs there
 * to count as in place.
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
  clearLeft = 0,
  clearRight = 0,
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
  /**
   * Room wanted beside a middle tab on each physical side. A tab that is whole
   * can still lie under the fade, with the next one out of sight
   * (w23-routine/471).
   */
  clearLeft?: number;
  clearRight?: number;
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
  } else if (
    tabX - clearLeft >= clampedOffset &&
    tabX + tabWidth + clearRight <= clampedOffset + viewportWidth
  ) {
    return null;
  } else if (tabX - clearLeft < clampedOffset) {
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

/** The end inset beside a trailing action, which brings its own. */
export const STRIP_INSET_BESIDE_TRAILING = 8;

/** Width of the fade over the strip's trailing edge while more tabs follow. */
export const STRIP_FADE_WIDTH = 28;

/** Room between two tabs. */
export const TAB_GAP = 4;
/** Room beside a tab's label, unless {@link tabPaddingWithCue} moves it. */
export const TAB_PADDING_H = 12;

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

/** A row of labelled pills that scrolls. Everything is read from its start. */
type LabelRow = {
  /** Label widths, first to last: from the right in RTL. */
  labels: number[];
  viewport: number;
  /** Room before the first pill, between two of them, and after the last. */
  before: number;
  gap: number;
  after: number;
  /** How much of the viewport's end is too faded to read. */
  fade?: number;
  /** How much of a label must show for it to read as one. */
  peek: number;
  /** How much of a label must be hidden for it to look cut. */
  cut: number;
};

/**
 * Whether a row at its start looks complete while a pill is out of view. These
 * rows hide their scroll indicator, so a label cut by the edge is the only sign
 * of more (w23-routine/470). `padding` is the room on both sides of a label.
 */
export function endsBetweenLabels(
  { labels, viewport, before, gap, after, fade = 0, peek, cut }: LabelRow,
  padding: number,
): boolean {
  const between = gap + 2 * padding;
  const content =
    before + after - gap + labels.reduce((sum, w) => sum + w + between, 0);
  if (content <= viewport) return false;
  const edge = viewport - fade;
  let end = before + padding - between;
  return labels.some((width, index) => {
    const start = end + between;
    const hidesPill = index > 0 && edge > end - cut && edge < start + peek;
    end = start + width;
    return hidesPill;
  });
}

/** How far a row's padding may move for its cue: up to 6 pt, in half points. */
export const PADDING_STEPS = Array.from({ length: 12 }, (_, i) => (i + 1) / 2);

/** The first of `paddings` that lets the row show it goes on, or its first. */
export function paddingWithCue(row: LabelRow, paddings: number[]): number {
  return (
    paddings.find((padding) => !endsBetweenLabels(row, padding)) ?? paddings[0]
  );
}

/** The outer half of the fade covers a label to where it cannot be read. */
const UNREADABLE_FADE = STRIP_FADE_WIDTH / 2;
/**
 * How much of a label must come before that point to be read, in points:
 * English at AX2 opens with 7 pt of "Assets" there, and its "A" reads.
 */
const LABEL_PEEK = 6;
/**
 * How much must lie past it for the label to look cut, in its font size. The
 * fade is as wide at every text size, so it hides less of a larger letter.
 */
const LABEL_CUT = 0.375;

/**
 * Tighter first: wherever both would do, a tighter strip shows part of the
 * hidden tab, and a wider one only cuts the tab before it.
 */
const TAB_PADDINGS = [
  TAB_PADDING_H,
  ...PADDING_STEPS.map((by) => TAB_PADDING_H - by),
  ...PADDING_STEPS.map((by) => TAB_PADDING_H + by),
];

/** Width of a strip whose labels have their usual padding. */
export function tabStripWidth(labels: number[], endInset: number): number {
  return labels.reduce(
    (sum, width) => sum + width + 2 * TAB_PADDING_H + TAB_GAP,
    STRIP_INSET + endInset,
  );
}

/**
 * The padding beside each tab's label. Ukrainian and Slovak opened with their
 * second tab whole and the fade over the empty gap after it, so nothing showed
 * that Liabilities exists (w23-routine/471). A strip that fits, or already cuts
 * a label, keeps {@link TAB_PADDING_H}.
 */
export function tabPaddingWithCue({
  labels,
  viewportWidth,
  endInset,
  fontSize,
}: {
  labels: number[];
  viewportWidth: number;
  endInset: number;
  fontSize: number;
}): number {
  return paddingWithCue(
    {
      labels,
      viewport: viewportWidth,
      before: STRIP_INSET,
      gap: TAB_GAP,
      after: TAB_GAP + endInset,
      fade: UNREADABLE_FADE,
      peek: LABEL_PEEK,
      cut: LABEL_CUT * fontSize,
    },
    TAB_PADDINGS,
  );
}

/**
 * How far past a revealed tab to scroll for part of the next label to show. A
 * fixed 12 pt ended 4 pt short of that label in every language, with the tab's
 * own end under the fade (w23-routine/471).
 */
export function tabRevealGutter(padding: number): number {
  return TAB_GAP + padding + UNREADABLE_FADE + LABEL_PEEK;
}
