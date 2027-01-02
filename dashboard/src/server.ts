import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { applyCacheHeaders } from "@/common/lib/http/cache-headers";
import { applyContentSecurityPolicy } from "@/common/lib/http/content-security-policy";
import { applyFramingPolicy } from "@/common/lib/http/frame-headers";
import { withRequestNonce } from "@/common/lib/http/request-nonce.server";
import { withHeaders } from "@/common/lib/http/response-headers";
// Before any render: every page's English, including what the browser loads
// with each page.
import "@/i18n/english-everywhere";

// Static files are served before this handler runs, so hashed build assets
// keep their own long-lived headers; only server-rendered responses (pages and
// the 404 for a build asset that no longer exists) pass through here. Each
// request gets its own nonce, which the router puts on the page's scripts and
// the page's Content-Security-Policy names.
//
// Every response tells the browser to trust its declared type. The route rule
// in vite.config.ts does the same for static files, but not for the redirects
// and errors answered here.
export default createServerEntry({
  fetch(request, ...rest) {
    return withRequestNonce(async (nonce) => {
      const response = await handler.fetch(request, ...rest);
      return withHeaders(
        applyContentSecurityPolicy(
          applyFramingPolicy(request, applyCacheHeaders(request, response)),
          nonce,
        ),
        { "X-Content-Type-Options": "nosniff" },
      );
    });
  },
});
