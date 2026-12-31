/**
 * Document-level navigation for destinations outside this SPA router —
 * cross-app pages like the marketing site's /pricing, which the dashboard's
 * route tree cannot resolve (the router would 404 at the catch-all).
 *
 * Also a test seam: jsdom marks `window.location` unforgeable, so call sites
 * that invoke `window.location.assign` directly cannot be unit-tested.
 *
 * `replace` takes the current page's place in the tab's history, for a page
 * that Back should not return to.
 */
export function hardNavigate(
  href: string,
  { replace = false }: { replace?: boolean } = {},
): void {
  if (replace) window.location.replace(href);
  else window.location.assign(href);
}

/** Loads the address on screen as a new document. A test seam, as above. */
export function reloadPage(): void {
  window.location.reload();
}
