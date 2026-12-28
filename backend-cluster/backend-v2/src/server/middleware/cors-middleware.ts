import cors from "@koa/cors";
import {
  isAllowedOrigin,
  isCredentialedOrigin,
  type CredentialedOriginConfig,
} from "@/server/api/allowed-origin";
import { PAGE_RESPONSE_HEADERS } from "@/server/rest/page-headers";

/**
 * Response headers a cross-origin browser client may read.
 *
 * The has-more headers are for paginated reads (w23-routine/m28). `WWW-Authenticate`
 * carries the `resource_metadata` pointer on an MCP 401: a browser-hosted MCP
 * client reads it to learn where to sign in, and cross-origin JavaScript
 * cannot see a header that is not listed here (w23-routine/m32).
 */
const EXPOSED_RESPONSE_HEADERS: string[] = [
  ...PAGE_RESPONSE_HEADERS,
  "WWW-Authenticate",
];

/**
 * CORS for browser clients. An allowed origin (`isAllowedOrigin`) is echoed
 * back and anything else gets no `Access-Control-Allow-Origin` at all. Only
 * credentialed origins (`isCredentialedOrigin`, read per request) also get
 * `Access-Control-Allow-Credentials`, so only they can use the sign-in cookie;
 * the other allowed origins authenticate with a bearer token or API key.
 */
export function corsMiddleware(
  cfg: CredentialedOriginConfig,
): ReturnType<typeof cors> {
  return cors({
    origin: (ctx) => {
      const origin = ctx.get("Origin");

      // If no origin header (same-origin request), allow it
      if (!origin) {
        return "*";
      }

      // A rejected origin gets an empty string, which keeps the
      // Access-Control-Allow-Origin header from being set
      return isAllowedOrigin(origin, cfg) ? origin : "";
    },
    credentials: (ctx) => {
      const origin = ctx.get("Origin");
      // No Origin (same-origin or non-browser request): headers as before.
      return !origin || isCredentialedOrigin(origin, cfg);
    },
    exposeHeaders: EXPOSED_RESPONSE_HEADERS,
  });
}
