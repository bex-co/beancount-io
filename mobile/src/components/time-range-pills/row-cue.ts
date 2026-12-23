/** Half the gap between neighbouring pills; each carries it on both sides. */
export const PILL_MARGIN = 3;
/** Room beside a pill's label, unless {@link pillPaddingWithCue} moves it. */
export const PILL_PADDING_H = 10;

/** How much of a label must show for it to read as one, in its font size. */
const LABEL_PEEK = 0.5;
/** How much of a label must be hidden for it to look cut, likewise. */
const LABEL_CUT = 0.125;

/** Search for a padding in half points, this far from the usual one. */
const PADDING_STEP = 0.5;
const PADDING_REACH = 6;

type PillRow = {
  /** Label widths from the row's start: from the right in RTL. */
  labels: number[];
  /** Padding on both sides of each label. */
  padding: number;
  viewport: number;
  /** The row's own padding before its first pill, and after its last. */
  inset: number;
  fontSize: number;
};

/**
 * Whether a row at its start looks complete while a pill is out of view. The
 * row hides its scroll indicator, so a label cut by the edge is the only sign
 * of more. English at AX2 on Home had its edge in the gap after "1Y", and
 * nothing showed that "ALL" exists (w23-routine/470).
 */
export function rowEndsBetweenLabels({
  labels,
  padding,
  viewport,
  inset,
  fontSize,
}: PillRow): boolean {
  const gap = 2 * (padding + PILL_MARGIN);
  const content =
    2 * inset + labels.reduce((sum, width) => sum + width + gap, 0);
  if (content <= viewport) return false;
  let end = inset - gap / 2;
  return labels.some((width, index) => {
    const start = end + gap;
    const between =
      index > 0 &&
      viewport > end - LABEL_CUT * fontSize &&
      viewport < start + LABEL_PEEK * fontSize;
    end = start + width;
    return between;
  });
}

/**
 * The padding nearest the usual one that lets the row show it goes on. A row
 * that fits, or whose edge already cuts a label, keeps the usual padding.
 */
export function pillPaddingWithCue(row: Omit<PillRow, "padding">): number {
  for (let by = 0; by <= PADDING_REACH; by += PADDING_STEP) {
    for (const padding of [PILL_PADDING_H - by, PILL_PADDING_H + by]) {
      if (!rowEndsBetweenLabels({ ...row, padding })) return padding;
    }
  }
  return PILL_PADDING_H;
}

/**
 * How far past a revealed pill to scroll: far enough for part of the next
 * label. A fixed 16 pt was the pill's own padding and gap, so a tapped pill
 * that had another after it always came to rest with that one out of sight
 * (w23-routine/470).
 */
export function pillRevealGutter(padding: number, fontSize: number): number {
  return 2 * PILL_MARGIN + padding + LABEL_PEEK * fontSize;
}
