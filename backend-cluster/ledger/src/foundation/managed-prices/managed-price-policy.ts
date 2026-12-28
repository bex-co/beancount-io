/**
 * Which `include` URLs the ledger service treats as managed price feeds
 * (ADR 015 section 2). A target is a managed price include only when its
 * origin is allowlisted, its path is exactly `/prices/<ALIAS>`, and it carries
 * no user info, query string, or fragment. Everything else keeps the existing
 * "not a repository path" behavior, so the allowlist is the only way a remote
 * host can ever be fetched.
 */

const PRICES_PATH_RE = /^\/prices\/([A-Za-z0-9._-]{1,64})$/u;

type ManagedPriceUrlDecision =
  | { allowed: true; url: string; alias: string }
  | { allowed: false; detail: string };

/** Decide whether an include target is an allowed managed price URL. */
export function parseManagedPriceUrl(
  target: string,
  origins: readonly string[],
): ManagedPriceUrlDecision {
  if (origins.length === 0) {
    return {
      allowed: false,
      detail: "managed price includes are disabled on this server",
    };
  }
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return { allowed: false, detail: "not a valid URL" };
  }
  if (url.username !== "" || url.password !== "") {
    return {
      allowed: false,
      detail: "a managed price URL must not carry credentials",
    };
  }
  if (!origins.includes(url.origin)) {
    // `URL.origin` is the opaque string "null" for non-http schemes such as
    // `s3://`; name what the user wrote instead.
    return {
      allowed: false,
      detail: `origin ${url.protocol}//${url.host} is not an allowed managed price source`,
    };
  }
  if (url.search !== "" || url.hash !== "") {
    return {
      allowed: false,
      detail: "a managed price URL must not carry a query string or fragment",
    };
  }
  const match = PRICES_PATH_RE.exec(url.pathname);
  if (!match) {
    return {
      allowed: false,
      detail: "the path must be /prices/<ALIAS> (letters, digits, . _ -)",
    };
  }
  return {
    allowed: true,
    url: `${url.origin}${url.pathname}`,
    alias: match[1],
  };
}

/**
 * Whether `url` is a price page behind `gateHost`'s login gate, which answers
 * a request without a credential with a redirect to its login page. An empty
 * `gateHost` gates nothing (the relay is off, as on every self-hosted target).
 *
 * The path half reuses `PRICES_PATH_RE`, so this decision and the "is this a
 * managed price URL" decision cannot drift apart. The host half is matched on
 * `hostname`, deliberately looser than the origin allowlist above: every scheme
 * and port of the gate's host is behind the same login. Attaching the cookie
 * takes more than this (`managedPriceCookieFor`).
 *
 * The scheme, credential, and query checks restate `parseManagedPriceUrl`'s,
 * which today every caller has already passed. That is deliberate rather than
 * redundant: `managedPriceCookieFor` hands out a live credential on this
 * answer, and a decision of that kind should not rest on a caller two layers
 * up having checked first.
 */
export function isGatedManagedPriceUrl(url: string, gateHost: string): boolean {
  if (gateHost === "") return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    (parsed.protocol === "https:" || parsed.protocol === "http:") &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.search === "" &&
    parsed.hash === "" &&
    parsed.hostname === gateHost &&
    PRICES_PATH_RE.test(parsed.pathname)
  );
}

/**
 * The `Cookie` header for a feed request, or null to send none.
 *
 * The value is the caller's own token, relayed from backend-v2 through the
 * forwarded-context envelope (ADR 016 §7) — this service holds no credential of
 * its own and mints nothing. Whatever kind of credential the caller presented
 * is passed through unchanged: beancount.io resolves an OAuth token, a `bcio_`
 * API key, and a session JWT from this one cookie alike, so narrowing by shape
 * here would only break the cases that work.
 *
 * Only a gated URL (`isGatedManagedPriceUrl`) gets the cookie, and only over
 * https on the default port. Redirects are never followed, so the credential
 * cannot travel to another host.
 */
export function managedPriceCookieFor(
  url: string,
  sessionToken: string | undefined,
  gate: { host: string; cookieName: string },
): string | null {
  if (!sessionToken || !isGatedManagedPriceUrl(url, gate.host)) return null;
  const { protocol, port } = new URL(url);
  if (protocol !== "https:" || port !== "") return null;
  return `${gate.cookieName}=${sessionToken}`;
}
