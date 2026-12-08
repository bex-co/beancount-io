import { gutter } from "../../common/theme/spacing";

/**
 * Where to scroll a row so its selected pill is visible on first paint, or
 * `null` to leave it. A pill already inside the viewport stays put — scrolling
 * it to the edge would be a visible jolt — and an overflowing one is brought
 * in with a gutter of context before it.
 */
export function selectedPillRevealOffset(
  pill: { x: number; width: number },
  viewport: number,
): number | null {
  if (viewport <= 0 || (pill.x >= 0 && pill.x + pill.width <= viewport)) {
    return null;
  }
  return Math.max(0, pill.x - gutter);
}

/**
 * Where to scroll a row that is already scrolled to `offset` so the pill shows
 * whole, or `null` when it does. The first-paint reveal above assumes offset 0;
 * a chip tapped, a range set from outside, or an RTL row anchored at its right
 * edge is judged against where the row actually is, cut off at either edge
 * (w21/891, w23-routine/296).
 */
export function pillScrollTarget(
  pill: { x: number; width: number },
  viewport: number,
  offset: number,
  contentWidth?: number,
): number | null {
  if (viewport <= 0 || pill.width <= 0) return null;
  const maxOffset =
    contentWidth !== undefined && contentWidth > 0
      ? Math.max(0, contentWidth - viewport)
      : undefined;
  const clampedOffset =
    maxOffset !== undefined
      ? Math.max(0, Math.min(offset, maxOffset))
      : Math.max(0, offset);
  if (
    pill.x >= clampedOffset &&
    pill.x + pill.width <= clampedOffset + viewport
  ) {
    return null;
  }
  const raw =
    pill.x < clampedOffset
      ? Math.max(0, pill.x - gutter)
      : pill.x + pill.width - viewport + gutter;
  const target =
    maxOffset !== undefined
      ? Math.max(0, Math.min(raw, maxOffset))
      : Math.max(0, raw);
  return target === clampedOffset ? null : target;
}
