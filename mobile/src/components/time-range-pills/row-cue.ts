import {
  PADDING_STEPS,
  endsBetweenLabels,
  paddingWithCue,
} from "../segmented-pages/tab-strip-overflow";

/** Half the gap between neighbouring pills; each carries it on both sides. */
export const PILL_MARGIN = 3;
/** Room beside a pill's label, unless {@link pillPaddingWithCue} moves it. */
export const PILL_PADDING_H = 10;

/** How much of a label must show for it to read as one, in its font size. */
const LABEL_PEEK = 0.5;
/** How much of a label must be hidden for it to look cut, likewise. */
const LABEL_CUT = 0.125;

/** Nearest to the usual one first. */
const PILL_PADDINGS = [
  PILL_PADDING_H,
  ...PADDING_STEPS.flatMap((by) => [PILL_PADDING_H - by, PILL_PADDING_H + by]),
];

type PillRow = {
  /** Label widths from the row's start: from the right in RTL. */
  labels: number[];
  viewport: number;
  /** The row's own padding before its first pill, and after its last. */
  inset: number;
  fontSize: number;
};

const labelRow = ({ labels, viewport, inset, fontSize }: PillRow) => ({
  labels,
  viewport,
  before: inset + PILL_MARGIN,
  gap: 2 * PILL_MARGIN,
  after: inset + PILL_MARGIN,
  peek: LABEL_PEEK * fontSize,
  cut: LABEL_CUT * fontSize,
});

/**
 * Whether a row at its start looks complete while a pill is out of view.
 * English at AX2 on Home had its edge in the gap after "1Y", and nothing showed
 * that "ALL" exists (w23-routine/470).
 */
export function rowEndsBetweenLabels({
  padding,
  ...row
}: PillRow & {
  /** Padding on both sides of each label. */
  padding: number;
}): boolean {
  return endsBetweenLabels(labelRow(row), padding);
}

/**
 * The padding nearest the usual one that lets the row show it goes on. A row
 * that fits, or whose edge already cuts a label, keeps the usual padding.
 */
export function pillPaddingWithCue(row: PillRow): number {
  return paddingWithCue(labelRow(row), PILL_PADDINGS);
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
