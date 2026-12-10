import { hasAuthSessionCookie } from "@/common/lib/auth/session-cookie";

/** Where Vite emits hashed build assets (`build.assetsDir`). */
const BUILD_ASSETS_PREFIX = "/lgassets/";

function withCacheControl(response: Response, value: string): Response {
  try {
    response.headers.set("Cache-Control", value);
    return response;
  } catch {
    // Some responses (redirects built by the platform) have immutable headers.
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", value);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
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
 * in their HTML and must stay out of the browser cache.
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

  const isHtml = response.headers
    .get("Content-Type")
    ?.toLowerCase()
    .includes("text/html");
  const isRedirect =
    response.status >= 300 &&
    response.status < 400 &&
    response.headers.has("Location");
  if (
    (isHtml || isRedirect) &&
    hasAuthSessionCookie(request.headers.get("Cookie"))
  ) {
    return withCacheControl(response, "private, no-store");
  }
  return isHtml ? withCacheControl(response, "no-cache") : response;
}
