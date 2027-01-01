import type { RouterHistory } from "@tanstack/react-router";

interface OpenSheet {
  history: RouterHistory;
  close: () => void;
  /** While this holds, Back is the router's, whose blocker asks about it. */
  hasDraft: () => boolean;
}

const sheets = new Set<OpenSheet>();
/** The entry of the page, while the browser is on its way back to it. */
let returningTo: number | undefined;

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

function onPopState(event: PopStateEvent) {
  const entry: number | undefined = event.state?.__TSR_index;
  const returned = returningTo !== undefined && entry === returningTo;
  returningTo = undefined;
  if (returned) {
    event.stopImmediatePropagation();
    return;
  }
  const sheet = [...sheets].at(-1);
  if (!sheet) return;
  const page = sheet.history.location.state.__TSR_index;
  // With a dialog in front, Back is the dialog's (w31-routine/730).
  if (entry !== page - 1 || sheet.hasDraft() || isBehindDialog()) return;
  event.stopImmediatePropagation();
  returningTo = page;
  window.history.forward();
  sheet.close();
}

/**
 * Lets Back close an open sheet, as it closes what lies on top elsewhere on a
 * phone (w31-routine/731). The browser has already left the entry when it
 * says so. This steps forward again and keeps both steps from the router,
 * whose blockers would ask about typed text on a page that nobody leaves.
 *
 * Call it before the router is created. Chromium runs the window's `popstate`
 * listeners in the order they were added, also those that ask for capture.
 */
export function listenForSheetBack() {
  if (typeof window === "undefined") return;
  window.addEventListener("popstate", onPopState);
}
