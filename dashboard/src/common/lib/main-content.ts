/** Stable target for the dashboard/ledger shell skip link. */
export const MAIN_CONTENT_ID = "main-content";

/** Move keyboard focus to the main content region. */
export function focusMainContent({ scroll = true } = {}): void {
  const main = document.getElementById(MAIN_CONTENT_ID);
  const target = main?.querySelector<HTMLElement>("[data-main-scroll]") ?? main;
  if (!target) return;
  target.focus({ preventScroll: true });
  if (scroll) target.scrollIntoView({ block: "start" });
}
