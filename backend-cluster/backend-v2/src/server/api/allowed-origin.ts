import {
  DEFAULT_EXTERNAL_GITEA_HOST,
  type AppConfig,
  type GiteaConfig,
} from "@/config/config";
import { isNodeEnvProduction } from "@/config/node-env";

/**
 * `EXTRA_ALLOWED_ORIGINS` (comma-separated, exact origins such as
 * `https://app.example.com`): browser origins the operator trusts besides the
 * `DASHBOARD_URL` origin and, on beancount.io itself, the `beancount.io` hosts.
 */
function extraAllowedOrigins(): string[] {
  return (process.env.EXTRA_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

function isBeancountHost(hostname: string): boolean {
  return (
    hostname === "beancount.io" ||
    (hostname.endsWith(".beancount.io") &&
      !hostname.startsWith(".") &&
      !hostname.includes(".."))
  );
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

/** What `isAllowedOrigin` reads besides `EXTRA_ALLOWED_ORIGINS`. */
export interface AllowedOriginConfig {
  dashboard: Pick<AppConfig["dashboard"], "url">;
}

/** The origin of `DASHBOARD_URL`, which may carry a path prefix. */
function dashboardOrigin(cfg: AllowedOriginConfig): string {
  return new URL(cfg.dashboard.url).origin;
}

/**
 * Whether this deployment is served on beancount.io. Only there are the other
 * `beancount.io` hosts the operator's own; to a self-hosted server they are
 * someone else's sites.
 */
function isOnBeancount(cfg: AllowedOriginConfig): boolean {
  return isBeancountHost(new URL(cfg.dashboard.url).hostname);
}

/**
 * The one rule for which browser origins the gateway trusts:
 *
 * - the `DASHBOARD_URL` origin, so the operator's own dashboard can call the
 *   API from any domain it is served on;
 * - each `EXTRA_ALLOWED_ORIGINS` entry;
 * - when `DASHBOARD_URL` is itself on `beancount.io`, any HTTPS `beancount.io`
 *   host (apex or subdomain, so a sibling subdomain such as the repository
 *   host counts as trusted). A self-hosted server lists the ones it wants in
 *   `EXTRA_ALLOWED_ORIGINS`;
 * - `localhost` / `127.0.0.1` over HTTP or HTTPS on any port.
 *
 * Only canonical origins (`parsed.origin === origin`) are accepted, so paths,
 * queries, fragments, userinfo, and non-HTTP schemes are refused. The CORS
 * middleware answers response headers from it and the MCP route answers 403
 * from it (ADR 0007 D12), so the two can never disagree.
 *
 * Trusted is not the same as credentialed: `isCredentialedOrigin` below picks
 * the subset that may call the API with the sign-in cookie.
 */
export function isAllowedOrigin(
  origin: string,
  cfg: AllowedOriginConfig,
): boolean {
  if (origin === dashboardOrigin(cfg)) return true;
  if (extraAllowedOrigins().includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== origin) return false;
    const { protocol, hostname } = parsed;
    if (isBeancountHost(hostname)) {
      return protocol === "https:" && isOnBeancount(cfg);
    }
    if (isLoopbackHost(hostname)) {
      return protocol === "http:" || protocol === "https:";
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * What `isCredentialedOrigin` reads besides NODE_ENV and
 * `EXTRA_ALLOWED_ORIGINS`, which it takes from the environment. `gitea.hostname`
 * is read on every call because a self-hosted stack learns its Git host after
 * the server starts (`learnExternalGitHost`).
 */
export interface CredentialedOriginConfig extends AllowedOriginConfig {
  gitea: Pick<GiteaConfig, "hostname">;
}

/**
 * Which trusted origins also get `Access-Control-Allow-Credentials`, so a
 * browser page there may call the API with the sign-in cookie. Always a subset
 * of `isAllowedOrigin`; the rest of the trusted set still reads responses but
 * has to authenticate with a bearer token or API key (ADR 0007 D12).
 *
 * - The `DASHBOARD_URL` origin and each `EXTRA_ALLOWED_ORIGINS` entry: named
 *   by the operator, so always credentialed.
 * - `localhost` / `127.0.0.1` on any port, unless NODE_ENV is exactly
 *   `production` (`isNodeEnvProduction`, the placeholder-secrets check's own
 *   switch). So a plain local `yarn dev` / `yarn start`, which sets no NODE_ENV,
 *   and the docker-mac stack, whose dashboard and API sit on different
 *   localhost ports, keep the cookie; `config.env` would read unset as
 *   production.
 * - Every `beancount.io` host `isAllowedOrigin` admits, except the Git host.
 */
export function isCredentialedOrigin(
  origin: string,
  cfg: CredentialedOriginConfig,
): boolean {
  if (!isAllowedOrigin(origin, cfg)) return false;
  if (
    origin === dashboardOrigin(cfg) ||
    extraAllowedOrigins().includes(origin)
  ) {
    return true;
  }
  const { hostname } = new URL(origin);
  if (isLoopbackHost(hostname)) return !isNodeEnvProduction();
  // Keep the whole beancount.io family credentialed: first-party pages outside
  // the dashboard, such as https://beancount.io/prices, call the API with the
  // sign-in cookie. Do not narrow this to the dashboard origin. Only the Git
  // host is left out: it serves pages built from users' repositories, not
  // first-party pages.
  const gitHosts = [
    DEFAULT_EXTERNAL_GITEA_HOST,
    cfg.gitea.hostname.toLowerCase(),
  ];
  return isBeancountHost(hostname) && !gitHosts.includes(hostname);
}
