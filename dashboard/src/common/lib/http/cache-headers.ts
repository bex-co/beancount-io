import { hasAuthSessionCookie } from "@/common/lib/auth/session-cookie";
import { isHtmlResponse, withHeaders } from "./response-headers";

/** Where Vite emits hashed build assets (`build.assetsDir`). */
const BUILD_ASSETS_PREFIX = "/lgassets/";

/**
 * Addresses that carry a one-time credential. Not all of `/auth/`: `no-store`
 * keeps a page out of the back/forward cache, so pressing Back after reading
 * the mailed code in the same tab would lose the sign-up code step.
 */
const ONE_TIME_CREDENTIAL_PATH =
  /^\/(?:auth\/(?:callback|reset-password)|reset-password)\/?$/i;

function withCacheControl(response: Response, value: string): Response {
  return withHeaders(response, { "Cache-Control": value });
}

/**
 * Cache policy for server-rendered responses.
 *
 * Every deploy replaces the hashed build assets, so a page opened before the
 * deploy asks for files that are gone. Left without a policy, that 404 is
 * stored by the CDN and the browser for hours, and a normal reload — which
 * reuses fresh subresources — keeps replaying it. A missing build asset is
 * therefore never stored. Anonymous pages revalidate so a reload picks up the
 * current asset names. Pages rendered with a session can contain private data
 * in their HTML and must stay out of the browser cache, as must the pages and
 * redirects whose address carries a one-time credential.
 */
export function applyCacheHeaders(
  request: Request,
  response: Response,
): Response {
  const { pathname } = new URL(request.url);

  if (pathname.startsWith(BUILD_ASSETS_PREFIX)) {
    return response.status === 404
      ? withCacheControl(response, "no-store")
      : response;
  }

  if (response.headers.has("Cache-Control")) return response;

  const isHtml = isHtmlResponse(response);
  const isRedirect =
    response.status >= 300 &&
    response.status < 400 &&
    response.headers.has("Location");
  if (isHtml || isRedirect) {
    if (hasAuthSessionCookie(request.headers.get("Cookie"))) {
      return withCacheControl(response, "private, no-store");
    }
    if (ONE_TIME_CREDENTIAL_PATH.test(pathname)) {
      return withCacheControl(response, "no-store");
    }
  }
  return isHtml ? withCacheControl(response, "no-cache") : response;
}
