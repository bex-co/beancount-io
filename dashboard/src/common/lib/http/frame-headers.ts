/**
 * Route `headers` for a page no other page may show in a frame.
 *
 * The OAuth consent pages are only ever opened top-level (the system browser,
 * or the mobile app's auth session), so nothing legitimate frames them.
 * `frame-ancestors` is the current control and `X-Frame-Options` covers
 * browsers that predate it. Public ledger pages do not use this: owners embed
 * them with the Embed Code.
 */
export function denyFramingHeaders(): Record<string, string> {
  return {
    "Content-Security-Policy": "frame-ancestors 'none'",
    "X-Frame-Options": "DENY",
  };
}
