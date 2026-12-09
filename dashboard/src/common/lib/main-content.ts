/** Stable target for the dashboard/ledger shell skip link. */
export const MAIN_CONTENT_ID = "main-content";

/** Move keyboard focus to the main content region. */
export function focusMainContent({ scroll = true } = {}): void {
  const main = document.getElementById(MAIN_CONTENT_ID);
  if (!main) return;
  main.focus({ preventScroll: true });
  if (scroll) main.scrollIntoView({ block: "start" });
}
