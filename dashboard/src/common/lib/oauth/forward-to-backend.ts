import { forwardedForHeader } from "@/common/lib/http/forwarded-for";
import { serverConfig } from "@/config/config.server";
import { isOauthInteractionUid } from "./interaction-uid";

export function backendBaseFromApiUrl(apiUrl: string): string {
  const url = new URL(apiUrl);
  const marker = "/api-gateway";
  const markerIndex = url.pathname.lastIndexOf(marker);
  if (markerIndex === -1) {
    throw new Error("OAuth backend URL must contain /api-gateway");
  }
  const publicPrefix = url.pathname.slice(0, markerIndex).replace(/\/$/, "");
  return `${url.origin}${publicPrefix}`;
}

/**
 * The in-cluster backend address, never the public one.
 *
 * This must come from `config.server.ts` rather than the isomorphic `config`:
 * that module's values are baked in from `import.meta.env` for the browser, and
 * the SSR server dialling the backend over its own public URL hairpins through
 * the ingress it was served from — blocked outright on platforms that deny
 * pod->node egress, and simply the wrong container in a compose network.
 */
export function getBackendBase(): string {
  return backendBaseFromApiUrl(serverConfig.apiUrl);
}

/**
 * The headers that let the backend resolve a forwarded OAuth interaction: the
 * browser's interaction cookie, the public host and scheme it pins the issuer
 * from, and the visitor's address it rate-limits the anonymous login by.
 */
export function interactionForwardHeaders(
  request: Request,
): Record<string, string> {
  const url = new URL(request.url);
  return {
    cookie: request.headers.get("cookie") ?? "",
    "x-forwarded-host": url.host,
    "x-forwarded-proto": url.protocol.replace(":", ""),
    ...forwardedForHeader(request.headers.get("x-forwarded-for")),
  };
}

// The consent form is a handful of small fields; capping the proxied body
// keeps an unauthenticated client from buffering arbitrary memory here.
const MAX_CONSENT_BODY_BYTES = 64 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function readBodyWithinLimit(
  request: Request,
  maxBytes: number,
): Promise<string | null> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (!Number.isInteger(declared) || declared < 0 || declared > maxBytes) {
      return null;
    }
  }

  if (!request.body) {
    return "";
  }

  // Content-Length can be absent or wrong, so bound the actual stream too.
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function consentFailureResponse(headers = new Headers()): Response {
  headers.set("cache-control", "no-store");
  headers.set("location", "/oauth/request-failed");
  return new Response(null, { status: 303, headers });
}

/**
 * Whether the browser reports that this consent POST came from a page on
 * another origin. `Sec-Fetch-Site` decides when present: the browser computes
 * it against the address it really sent the form to, and no page can set it.
 *
 * Only browsers without it fall back to comparing hosts, because this server
 * may not see its public host: a reverse proxy can rewrite `Host` to an
 * internal name (beancount.io's does), so `X-Forwarded-Host` counts too. A
 * cross-site form cannot set that header either. Schemes are not compared, as
 * a proxy that ends TLS may not send `X-Forwarded-Proto`. A POST carrying
 * neither header is allowed. `Origin: null` names no page to compare, so it is
 * refused unless `Sec-Fetch-Site` says same-origin: the consent form sends
 * its real origin. backend-v2 asks the same of writes its cookie signs in
 * (`isForeignPageRequest` in its `allowed-origin.ts`): change them together.
 */
function isForeignConsentPost(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site")?.toLowerCase() ?? null;
  if (site === "same-origin") return false;
  if (site === "cross-site") return true;
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  const forwardedHosts = (request.headers.get("x-forwarded-host") ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase());
  try {
    const originHost = new URL(origin).host;
    return (
      originHost !== new URL(request.url).host &&
      !forwardedHosts.includes(originHost)
    );
  } catch {
    return true;
  }
}

/** Proxies the OIDC login POST, preserving cookies, the form, and Set-Cookie headers. */
export async function proxyOauthInteractionLogin(
  request: Request,
): Promise<Response> {
  if (isForeignConsentPost(request)) {
    return consentFailureResponse();
  }
  const uid = new URL(request.url).searchParams.get("uid") ?? "";
  if (!isOauthInteractionUid(uid)) {
    return consentFailureResponse();
  }
  const backendBase = getBackendBase();

  const body = await readBodyWithinLimit(request, MAX_CONSENT_BODY_BYTES);
  if (body === null) {
    return consentFailureResponse();
  }

  const upstream = await fetch(
    `${backendBase}/api-gateway/oauth/interaction/${uid}/login`,
    {
      method: "POST",
      headers: {
        "content-type":
          request.headers.get("content-type") ??
          "application/x-www-form-urlencoded",
        ...interactionForwardHeaders(request),
        ...(request.headers.get("authorization")
          ? { authorization: request.headers.get("authorization")! }
          : {}),
      },
      body,
      redirect: "manual",
    },
  ).catch(() => null);
  if (!upstream) return consentFailureResponse();

  const responseHeaders = new Headers({ "cache-control": "no-store" });
  const setCookies =
    "getSetCookie" in upstream.headers
      ? (
          upstream.headers as unknown as {
            getSetCookie: () => string[];
          }
        ).getSetCookie()
      : [(upstream.headers as unknown as Headers).get("set-cookie")].filter(
          (c): c is string => c !== null,
        );
  for (const c of setCookies) responseHeaders.append("set-cookie", c);

  const location = upstream.headers.get("location");
  if (!location || !REDIRECT_STATUSES.has(upstream.status)) {
    return consentFailureResponse(responseHeaders);
  }
  responseHeaders.set("location", location);
  return new Response(null, {
    status: upstream.status,
    headers: responseHeaders,
  });
}
