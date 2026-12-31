/**
 * Route `headers` for a page no other page may show in a frame.
 *
 * The OAuth consent, sign-in, sign-up, welcome, sign-out, password recovery,
 * CLI device approval, account settings, ledger list (`/ledger/`) and ledger
 * settings pages work only top-level (an embedded ledger's sign-in link offers
 * a new tab), so nothing legitimate frames them.
 * Nor does anything frame a ledger's write pages: bank connections, import,
 * receipts, file create and upload, and pull requests. A visitor inside an
 * embed still reaches those, because in-app navigation reads no headers.
 * A route's headers also reach every page below it. `frame-ancestors` is the
 * current control and `X-Frame-Options` covers browsers that predate it.
 * Ledger read pages do not use this: owners embed them with the Embed Code.
 */
export function denyFramingHeaders(): Record<string, string> {
  return {
    "Content-Security-Policy": "frame-ancestors 'none'",
    "X-Frame-Options": "DENY",
  };
}
