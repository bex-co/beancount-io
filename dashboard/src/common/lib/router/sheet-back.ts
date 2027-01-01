interface OpenSheet {
  close: () => void;
  /** While this holds, Back is the router's, whose blocker asks about it. */
  hasDraft?: () => boolean;
  /** A question such as "Delete entry", which nothing covers. */
  isQuestion?: boolean;
}

const sheets = new Set<OpenSheet>();

/** Back closes this sheet and keeps the page, until the returned call. */
export function closeOnBack(sheet: OpenSheet) {
  sheets.add(sheet);
  return () => void sheets.delete(sheet);
}

/** Whether a dialog lies over the sheet. A popover counts as part of it. */
function isBehindDialog() {
  const open = document.querySelectorAll(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
  );
  return (
    [...open].filter(
      (dialog) => !dialog.closest("[data-radix-popper-content-wrapper]"),
    ).length > 1
  );
}

/**
 * The open sheet that Back closes, as it closes what lies on top elsewhere on
 * a phone (w31-routine/731). `createAppHistory` then keeps the step from the
 * router, whose blockers would ask about typed text on a page that nobody
 * leaves.
 */
export function sheetClosedByBack(stepsBack: number) {
  const sheet = [...sheets].at(-1);
  if (!sheet || stepsBack !== 1) return undefined;
  // One thing at a time: the question first, and the sheet stays
  // (w31-routine/748). Over a page alone, Back leaves the page with it.
  if (sheet.isQuestion) return sheets.size > 1 ? sheet : undefined;
  // With a dialog in front, Back is the dialog's (w31-routine/730).
  return sheet.hasDraft?.() || isBehindDialog() ? undefined : sheet;
}
