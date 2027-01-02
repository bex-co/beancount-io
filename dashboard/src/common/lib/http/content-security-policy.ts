import { isHtmlResponse, withHeaders } from "./response-headers";

/** Where browsers send the policy's violation reports (`src/routes/csp-report.ts`). */
export const CSP_REPORT_PATH = "/csp-report";

/**
 * The Content-Security-Policy of one page, for that response's nonce.
 *
 * It is a script policy: it decides which scripts run, so that markup a
 * rendering bug lets into a page cannot run any. A new inline `<script>` needs
 * the request's nonce (ShellComponent passes it on), and a new frame host goes
 * in `frame-src` below.
 *
 * Left out on purpose:
 * - `style-src`: chart tooltips and React `style` attributes set inline styles.
 * - `connect-src`: uploads go straight to the deployment's file storage, a
 *   host only the API's configuration names. Script that cannot run cannot
 *   connect anywhere either.
 * - `img-src`, `font-src`, `default-src`: not needed to stop script.
 * - `frame-ancestors`: owners embed public ledgers on their own sites (Embed
 *   Code). The consent, sign-in and settings pages send their own
 *   `frame-ancestors 'none'` (`frame-headers.ts`).
 */
export function contentSecurityPolicy(nonce: string): string {
  return [
    // Only scripts the server wrote into this page with its nonce run, and
    // the scripts those add ('strict-dynamic'): the app's own chunks,
    // Stripe.js, Plaid Link, gtag.js and the editor's loader. An attribute
    // handler or a <script> that arrives in page content has no nonce.
    // Browsers that know 'strict-dynamic' ignore `https:`; it only keeps
    // older ones, which ignore nonces too, from blocking every script.
    `script-src 'nonce-${nonce}' 'strict-dynamic' https:`,
    // No plugins.
    "object-src 'none'",
    // A <base> cannot send the page's relative URLs to another host.
    "base-uri 'self'",
    // Frames: this site; the PDF preview (a blob: URL); Stripe.js, its bank
    // approval (3D Secure) and its Link wallet, which a customer may have paid
    // with at checkout; Plaid Link; the Google tag, where the Analytics
    // property is linked to Google Ads.
    "frame-src 'self' blob: https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://link.com https://*.link.com https://cdn.plaid.com https://www.googletagmanager.com",
    // Without worker-src, a worker would be checked against script-src, and a
    // worker cannot carry a nonce.
    "worker-src 'self' blob:",
    // `report-uri`, not `report-to`: a browser that knows both uses only
    // `report-to`, which ignores an endpoint that is not HTTPS, so a self-host
    // on plain HTTP would get no reports at all.
    `report-uri ${CSP_REPORT_PATH}`,
  ].join("; ");
}

/**
 * Add the page's policy to a server-rendered page; data, files and redirects
 * pass unchanged.
 *
 * Browsers block what it does not allow, and report it (`report-uri`): a host
 * or script the policy misses is broken for users until it is listed above.
 *
 * A route may already name who may frame it (`frame-headers.ts`). Both
 * policies are sent, separated by a comma, and a browser applies each.
 */
export function applyContentSecurityPolicy(
  response: Response,
  nonce: string,
): Response {
  if (!isHtmlResponse(response)) return response;
  const policies = [
    response.headers.get("Content-Security-Policy"),
    contentSecurityPolicy(nonce),
  ];
  return withHeaders(response, {
    "Content-Security-Policy": policies.filter(Boolean).join(", "),
  });
}
