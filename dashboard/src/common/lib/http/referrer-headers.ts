/**
 * Route `headers` for a page whose address is itself a credential: a mailed or
 * one-time link. Nothing the page loads or leads to is told its address. A
 * header, unlike a `<meta name="referrer">`, is in force before any script.
 */
export function noReferrerHeaders(): Record<string, string> {
  return { "Referrer-Policy": "no-referrer" };
}
