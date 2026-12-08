import type { SupportedLanguage } from "./config";

/**
 * Keep `?lang=` aligned with an explicit user (or recovery) language choice.
 * Preserves pathname, other search params, and hash. No-ops when already set.
 */
export function buildUrlWithLanguage(
  href: string,
  language: SupportedLanguage,
): string | null {
  const url = new URL(href, "http://localhost");
  if (url.searchParams.get("lang") === language) {
    return null;
  }
  url.searchParams.set("lang", language);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Replace the visible URL without changing the current entry's state. */
export function syncLanguageInUrl(language: SupportedLanguage): void {
  if (typeof window === "undefined") return;
  const next = buildUrlWithLanguage(window.location.href, language);
  if (!next) return;
  window.history.replaceState(window.history.state, "", next);
  // replaceState does not fire popstate; notify listeners explicitly.
  window.dispatchEvent(
    new PopStateEvent("popstate", { state: window.history.state }),
  );
}
