import { defineHandler, proxyRequest } from "nitro/h3";

// What the API serves on the public host: its own gateway, and the well-known
// documents (OAuth and MCP discovery, app links), whose issuer is this host.
// The docker deployment's Caddyfile routes the same two prefixes to the backend.
const PROXIED_PREFIXES = ["/api-gateway/", "/.well-known/"];

export function isProxiedPath(pathname: string): boolean {
  return PROXIED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Opt-in same-origin API: forward `/api-gateway/*` and `/.well-known/*` to the
 * backend so the browser talks to the dashboard host alone.
 *
 * A deployment whose dashboard and API sit on hostnames with no shared parent
 * domain they own (a PaaS-assigned `*.example-paas.app` pair) cannot share the
 * sign-in cookie across them. Serving the API from the dashboard's own origin
 * needs no shared parent and no CORS.
 *
 * Inert unless API_PROXY_URL is set at runtime (e.g.
 * `http://beancount-api:4104`), so every other deployment, where the browser
 * reaches the API directly, is unchanged: the handler returns without
 * touching the request and the app serves it as before.
 */
export default defineHandler((event) => {
  const target = process.env.API_PROXY_URL?.trim();
  if (!target || !isProxiedPath(event.url.pathname)) return;

  // Parsing resolves the path, so the result is checked as well as the input.
  const base = new URL(target);
  const url = new URL(event.url.pathname + event.url.search, base);
  if (url.origin !== base.origin || !isProxiedPath(url.pathname)) return;

  return proxyRequest(event, url.toString(), {
    // Hand a redirect to the browser instead of following it here. The OAuth
    // authorization endpoint answers 303 to the sign-in or consent page, with
    // the cookies that carry the request across; followed server-side, the
    // browser is left on /api-gateway/oauth/auth holding that page's HTML and
    // none of the cookies, and the app shows "Page not found".
    fetchOptions: { redirect: "manual" },
    // h3 drops Accept from a proxied request by default. The MCP endpoint
    // answers 406 unless the client accepts both JSON and an event stream, so
    // without it no MCP client could use this host.
    forwardHeaders: ["accept"],
    // The browser's Accept-Encoding names what the browser decodes, but this
    // server's fetch decodes the upstream's response and h3 then drops its
    // Content-Encoding. Forwarded, Chromium's `zstd` let a compressing reverse
    // proxy answer in an encoding Node 22's fetch cannot decode, and the
    // browser got raw zstd labelled as JSON. Without it, fetch asks only for
    // the encodings it decodes.
    filterHeaders: ["accept-encoding"],
    headers: {
      "x-forwarded-host": event.url.host,
      "x-forwarded-proto":
        event.req.headers.get("x-forwarded-proto") ?? "https",
    },
  });
});
