/**
 * The one rule for which browser origins the gateway trusts: any HTTPS
 * `beancount.io` host (apex or subdomain, so a sibling subdomain such as the
 * repository host counts as trusted), and `localhost` / `127.0.0.1` over HTTP
 * or HTTPS on any port. Only canonical origins (`parsed.origin === origin`)
 * are accepted, so paths, queries, fragments, userinfo, and non-HTTP schemes
 * are refused. The CORS middleware answers response headers from it and the
 * MCP route answers 403 from it (ADR 0007 D12), so the two can never disagree.
 *
 * `EXTRA_ALLOWED_ORIGINS` (comma-separated, exact origins such as
 * `https://app.example.com`) adds hosts outside `beancount.io`, for a
 * deployment whose dashboard lives on another domain (e.g. the bex target).
 */
function extraAllowedOrigins(): string[] {
  return (process.env.EXTRA_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

export function isAllowedOrigin(origin: string): boolean {
  if (extraAllowedOrigins().includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== origin) return false;
    const { protocol, hostname } = parsed;
    if (
      hostname === "beancount.io" ||
      (hostname.endsWith(".beancount.io") &&
        !hostname.startsWith(".") &&
        !hostname.includes(".."))
    ) {
      return protocol === "https:";
    }
    if (hostname === "localhost" || hostname === "127.0.0.1") {
      return protocol === "http:" || protocol === "https:";
    }
    return false;
  } catch {
    return false;
  }
}
