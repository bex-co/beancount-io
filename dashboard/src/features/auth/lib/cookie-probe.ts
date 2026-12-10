const PROBE = "beancount-cookie-probe";

/**
 * Whether this page can keep a cookie it sets. A browser told to block a
 * site's data drops the session cookie a sign-in sets while
 * `navigator.cookieEnabled` still reads true, so ask the cookie jar itself
 * (w5/1536).
 */
export function browserKeepsCookies(): boolean {
  try {
    document.cookie = `${PROBE}=1; path=/; max-age=60; SameSite=Lax`;
    const kept = document.cookie.split("; ").includes(`${PROBE}=1`);
    document.cookie = `${PROBE}=; path=/; max-age=0; SameSite=Lax`;
    return kept;
  } catch {
    // An opaque origin (a sandboxed frame) throws on any cookie access.
    return false;
  }
}
