/**
 * Opening the Budget screen at one budget (w23-routine/373).
 *
 * Home ranks its budget rows by risk; the Budget screen lists every budget by
 * account, then currency. A Home row names one budget, so its tap carries that
 * budget and the screen brings its card to the top. "See all" carries nothing
 * and opens at the top.
 *
 * Import-free so the jest-lite runner can require it.
 */

/** One budget card: the Budget list keys its cards on exactly this pair. */
export type BudgetFocus = { account: string; currency: string };

/** Where a Home budget control goes: one budget's card, or the whole list. */
export function budgetRoute(focus?: BudgetFocus): {
  pathname: "/budget";
  params?: BudgetFocus;
} {
  return focus
    ? {
        pathname: "/budget",
        params: { account: focus.account, currency: focus.currency },
      }
    : { pathname: "/budget" };
}

/** The budget a route asks for, or null when it names none. */
export function budgetFocusFromParams(params: {
  account?: string;
  currency?: string;
}): BudgetFocus | null {
  const { account, currency } = params;
  return account && currency ? { account, currency } : null;
}

/**
 * The list index of the asked-for card, or -1 when there is none to scroll
 * to: no budget asked for, or one the list no longer holds (deleted, or not
 * loaded yet).
 */
export function budgetFocusIndex(
  groups: readonly BudgetFocus[],
  focus: BudgetFocus | null,
): number {
  if (!focus) {
    return -1;
  }
  return groups.findIndex(
    (group) =>
      group.account === focus.account && group.currency === focus.currency,
  );
}

/**
 * Whether a scroll that reached the card at `index` can have put it at the top
 * (w23-routine/374). Without item layouts the list's content ends at the
 * furthest card it has measured, and iOS stops a scroll at the content's end.
 * So a card that is itself the furthest one measured stops short of the top
 * until a card after it is laid out, unless it is the last card, which can
 * only ever rest at the list's end.
 */
export function budgetScrollLanded(
  index: number,
  itemCount: number,
  highestMeasuredIndex: number,
): boolean {
  return index >= itemCount - 1 || highestMeasuredIndex > index;
}
