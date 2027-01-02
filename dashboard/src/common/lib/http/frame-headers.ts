import { hasAuthSessionCookie } from "@/common/lib/auth/session-cookie";
import { isHtmlResponse, withHeaders } from "./response-headers";

/**
 * Route `headers` for a page no other page may show in a frame.
 *
 * The OAuth consent, sign-in, sign-up, welcome, sign-out, password recovery,
 * CLI device approval, account settings, ledger list (`/ledger/`) and ledger
 * settings pages work only top-level (an embedded ledger's sign-in link offers
 * a new tab), so nothing legitimate frames them.
 * Nor does anything frame a ledger's write pages: bank connections, import,
 * receipts, file create and upload, and pull requests. A visitor inside an
 * embed still reaches those, because in-app navigation reads no headers, but
 * is signed out there: a framed page has no session (`framed.ts`).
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

/**
 * Keeps a page that is drawn for a signed-in user out of frames when the
 * browser did not say where it shows the page. It says so (`Sec-Fetch-Dest`)
 * over HTTPS and on localhost, and the server then draws a framed page for
 * nobody (`getRequestSession`). Over plain HTTP it does not, and the frame
 * would get a signed-in page whose reads are refused, sign in, and get the
 * same page again, without end.
 */
export function applyFramingPolicy(
  request: Request,
  response: Response,
): Response {
  if (
    request.headers.has("Sec-Fetch-Dest") ||
    !hasAuthSessionCookie(request.headers.get("Cookie")) ||
    !isHtmlResponse(response)
  ) {
    return response;
  }
  return withHeaders(response, denyFramingHeaders());
}
