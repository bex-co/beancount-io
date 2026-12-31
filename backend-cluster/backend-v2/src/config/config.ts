import { isSelfHost } from "./self-host";
import { getOptionalJwks } from "./jwks";
import type { ScopeEnforcementMode } from "@/server/api/op-class";

// Type definitions for configuration
interface ServerConfig {
  /**
   * How many reverse proxies in front of this server append to
   * `X-Forwarded-For`. The client address is the entry the nearest trusted one
   * appended; every entry left of it is whatever the client sent. `0` means
   * nothing is in front: the socket address is the client.
   */
  trustedProxyHops: number;
  port: number;
  url: string;
}

/**
 * `TRUSTED_PROXY_HOPS`, defaulting to the one proxy (Caddy, Traefik) every
 * shipped deployment puts in front of the backend. Anything that is not a
 * non-negative integer falls back to that default rather than to trusting
 * every forwarded entry.
 */
export function parseTrustedProxyHops(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return 1;
  const hops = Number(value);
  return Number.isInteger(hops) && hops >= 0 ? hops : 1;
}

interface LoggerConfig {
  enabled: boolean;
  level: string;
}

interface PostgresConfig {
  uri: string;
}

interface SendGridConfig {
  apiKey: string;
}

interface JwtConfig {
  secret: string;
  /** Token lifetime in minutes. Default 525600 (365 days); override via AUTH_JWT_EXP_MINUTES for local testing. */
  expMins: number;
}

interface FavaAPIConfig {
  baseUrl: string;
  adminUser: string;
  adminPassword: string;
}

interface DashboardConfig {
  url: string;
}

/**
 * Native app-link vouchers for `/.well-known/apple-app-site-association` and
 * `/.well-known/assetlinks.json`. Unset when a self-host has no native build —
 * those routes then 404 rather than advertising someone else's app.
 */
/**
 * Domain proof for the official MCP Registry (registry.modelcontextprotocol.io):
 * the public record a `mcp-publisher login http` signature is verified against,
 * served at `/.well-known/mcp-registry-auth`. Unset on a self-host — serving
 * Beancount.io's key there would let Beancount.io publish under that domain's
 * registry namespace.
 */
interface McpRegistryConfig {
  /** `v=MCPv1; k=ed25519; p=<base64 public key>` (`k=ecdsap384` for P-384), or null. */
  authProof: string | null;
}

/**
 * Where beancount.io's own Git host lives: the external Gitea hostname when a
 * deployment sets none. A guess that is only right for the managed service.
 */
export const DEFAULT_EXTERNAL_GITEA_HOST = "git.beancount.io";

export interface GiteaConfig {
  hostname: string;
  internalHostname: string;
  httpPort: number;
  /**
   * Fully-qualified base URL for host->Gitea API calls, derived once from
   * internalHostname/httpPort/GITEA_PROTOCOL. Use this instead of rebuilding
   * `http://<host>:3000` at each call site: an off-cluster Gitea is reached
   * over https on 443, which a hardcoded scheme and port cannot express.
   */
  internalBaseUrl: string;
  externalHttpPort: number;
  /** Port advertised in clone URLs. */
  sshPort: number;
  /**
   * The public origin Gitea reported for itself (its ROOT_URL), learned at
   * start by a self-hosted stack that configured no EXTERNAL_GITEA_HOST_NAME
   * (`learnExternalGitHost`, which also sets `hostname` to its host). When
   * set, HTTP clone URLs are built from it instead of `hostname` and
   * `externalHttpPort`, so a stack never advertises the managed service's Git
   * host as its own.
   */
  externalBaseUrl?: string;
  /**
   * True when nothing on this deployment serves Git over SSH: a self-hosted
   * stack whose SSH proxy is off. Ledgers then carry no `sshUrl`, rather than
   * an address no listener answers. The managed service is never marked.
   */
  sshUnavailable?: boolean;
  /** Where Gitea's SSH listens inside the compose network. */
}

interface SshProxyConfig {
  enabled: boolean;
  port: number;
  hostKey: string;
}

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";

/**
 * `OPENAI_BASE_URL` without its trailing slashes, or OpenAI's own address when
 * it is unset or blank. (The AI SDK takes a blank value literally and then
 * calls an empty address; the proxy has no reason to.)
 */
export function parseOpenAIBaseUrl(value: string | undefined): string {
  return (value ?? "").trim().replace(/\/+$/, "") || DEFAULT_OPENAI_BASE_URL;
}

/**
 * The OpenAI-compatible endpoint behind the `bea ask` model proxy
 * (`POST /api-gateway/ai/openai/chat/completions`). The same two variables
 * configure the fallback model's OpenAI leg: it takes `apiKey` from here, and
 * the AI SDK reads `OPENAI_BASE_URL` itself.
 */
interface OpenAIConfig {
  /**
   * `OPENAI_API_KEY`, blank when unset. Blank skips the fallback model's
   * OpenAI leg and leaves the model proxy unconfigured.
   */
  apiKey: string;
  /** No trailing slash; `/chat/completions` is appended to it. */
  baseUrl: string;
}

/** The fallback model's primary, Anthropic leg (ADR 0011 Path B). */
interface AnthropicConfig {
  /** `ANTHROPIC_API_KEY`, blank when unset. Blank skips the Anthropic leg. */
  apiKey: string;
}

// The primary default is an undated id. It still names one model, which the
// provider retires on its own schedule, so bump it here when that happens.
const DEFAULT_LLM_MODEL = "claude-sonnet-5";
const DEFAULT_LLM_FALLBACK_MODEL = "gpt-4o";

/**
 * The provider models behind the Anthropic → OpenAI fallback model (ADR 0011
 * Path B), so an upgrade is config, not a code change. A blank value means
 * the default.
 */
interface LlmConfig {
  /** `LLM_MODEL`: the Anthropic model id, else `claude-sonnet-5`. */
  model: string;
  /**
   * `LLM_FALLBACK_MODEL`: the OpenAI model id, else `gpt-4o`. The `bea ask`
   * model proxy also forwards requests naming it (ADR 0011 Path C).
   */
  fallbackModel: string;
}

interface StripeConfig {
  webhookSecret: string;
  publicKey: string;
  privateKey: string;
}

interface RedisConfig {
  uri: string;
}

export interface AssetS3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  uploadUrlExpiration: number; // seconds
  downloadUrlExpiration: number; // seconds
}

interface LokiConfig {
  host: string;
}

type PlaidEnvironment = "sandbox" | "development" | "production";

export interface PlaidConfig {
  clientId: string;
  secret: string;
  environment: PlaidEnvironment;
  webhookUrl: string;
}

export type Environment = "production" | "development" | "test";

interface OAuthConfig {
  issuer: string;
  /** Public dashboard/front-door origin that serves OAuth interaction pages. */
  interactionUrl: string;
  /** Undefined means OAuth is unavailable but legacy login remains available. */
  jwks?: { keys: object[] };
  unavailableReason?: string;
  /**
   * Deployment secret for the static Discourse identity client. Its non-secret
   * metadata and every other OAuth client policy live together in
   * features/oauth/utils/oauth-config.ts. An empty value omits this optional client.
   */
  discourseClientSecret: string;
}

/**
 * The API suite's own settings (ADR 0006). Authorization policy stays
 * hard-coded; development-only test affordances are explicitly inert in every
 * other environment.
 */
interface ApiConfig {
  /**
   * Whether the op-class matrix denies or only records.
   *
   * Kept as reviewed code rather than an environment switch so deployments
   * cannot silently disagree about authorization. Shadow mode was used while
   * the matrix was brought up; the committed product policy is enforcement.
   */
  scopeEnforcement: ScopeEnforcementMode;
  /**
   * Explicit local test users that may exercise paid API-key minting without
   * contacting Stripe. Always empty outside development.
   */
  developmentPremiumUserIds: ReadonlySet<string>;
}

export function getDevelopmentPremiumUserIds(
  value: string | undefined,
  environment: Environment,
): ReadonlySet<string> {
  if (environment !== "development") {
    return new Set();
  }

  return new Set(
    (value ?? "")
      .split(",")
      .map((userId) => userId.trim())
      .filter(Boolean),
  );
}

/**
 * Whether Git over HTTPS still takes a password (w3-routine/m68).
 *
 * - `allow`: the account email + password and the generated Gitea credential
 *   both sign in, as they always did.
 * - `warn`: both still sign in, but each use is logged and counted
 *   (`git_http_password_auth_total{path}`), and a clone, fetch, or push prints a
 *   `remote:` line asking the user to switch to a personal access token.
 * - `deny`: both are refused with a 401 that names the token settings page.
 *
 * Personal access tokens work under all three. Like `api.scopeEnforcement`,
 * this is reviewed code rather than an environment variable: environment
 * variables carry credentials, and an authentication policy change goes
 * through a commit and a deploy.
 */
export type GitPasswordAuthPolicy = "allow" | "warn" | "deny";

interface GitHttpConfig {
  passwordAuth: GitPasswordAuthPolicy;
}

export interface StorePurchaseConfig {
  appStore: boolean;
  googlePlay: boolean;
}

/**
 * The App Store Server API's In-App Purchase key (ADR 001 D7), with which the
 * backend re-reads a subscription's current state from Apple. Empty when
 * unset: purchases and notifications are then verified from the signed data
 * they carry alone.
 */
export interface AppStoreApiConfig {
  /** The `.p8` file's contents. */
  privateKey: string;
  keyId: string;
  issuerId: string;
}

/**
 * An environment variable holds the `.p8` key on one line, with each newline
 * written as `\n`; this turns those back into newlines.
 */
export function parseAppStorePrivateKey(value: string | undefined): string {
  return (value ?? "").trim().replace(/\\n/g, "\n");
}

/**
 * The Google Play Developer API's service account (ADR 001 D7, D10), with
 * which the backend reads, acknowledges and cancels Android subscriptions.
 * Empty when unset: Google Play purchases and notifications are then refused
 * as unavailable.
 */
export interface GooglePlayApiConfig {
  /** The service account's JSON key, compacted onto one line. */
  serviceAccountKey: string;
  /**
   * The service account Pub/Sub signs notification pushes as. Empty: the
   * key's own account.
   */
  notificationServiceAccount: string;
}

export interface AppConfig {
  api: ApiConfig;
  gitHttp: GitHttpConfig;
  sshProxy: SshProxyConfig;
  env: Environment;
  project: string;
  server: ServerConfig;
  logger: LoggerConfig;
  sendGrid: SendGridConfig;
  postgres: PostgresConfig;
  redis: RedisConfig;
  jwt: JwtConfig;
  favaApi: FavaAPIConfig;
  dashboard: DashboardConfig;
  /**
   * SELF_HOST=true: the operator runs the stack for their own users. Sign-up
   * needs no email verification, no plan limits apply, and sign-up closes once
   * the first account exists. See `self-host.ts`.
   */
  selfHost: boolean;
  /**
   * Which stores the apps may sell plans through (ADR 001 D14). Off unless
   * `APP_STORE_PURCHASE` or `GOOGLE_PLAY_PURCHASE` is `true`; `readFeatureFlags`
   * keeps both off on a self-hosted stack, which has no plans to sell. Turning one off stops
   * new purchases only: verified store plans keep their access, and the apps
   * still confirm and restore purchases (ADR 001 Rollback).
   */
  storePurchase: StorePurchaseConfig;
  /**
   * Whether requests from the mobile app get the same plan limits as every
   * other client (ADR 001 D2). Off unless `MOBILE_PLAN_LIMITS` is `true`:
   * until then the app is exempt from the ledger, entry, ledger size and
   * assisted-AI limits. Turn it on only once the store release that sells the
   * plans is live in both stores; the owner decided on no grace period.
   */
  mobilePlanLimits: boolean;
  appStoreApi: AppStoreApiConfig;
  googlePlayApi: GooglePlayApiConfig;
  mcpRegistry: McpRegistryConfig;
  gitea: GiteaConfig;
  openai: OpenAIConfig;
  anthropic: AnthropicConfig;
  llm: LlmConfig;
  stripe: StripeConfig;
  tempAssetS3: AssetS3Config;
  /**
   * The largest temporary upload, in bytes, the API reads into memory: a
   * statement to parse, a receipt to store in git. Checked against the stored
   * size before the download and again while it streams. The upload URL signs
   * no length, so this is the only cap.
   */
  tempAssetMaxBytes: number;
  /**
   * Whether the receipts of deleted ledgers, and a deleted account's uploads,
   * are deleted from the bucket. Off unless `RECEIPT_DELETION` is `true`: two
   * stacks on one bucket would delete each other's receipts, which no check
   * here can see, so an operator turns it on for a bucket this stack has to
   * itself.
   */
  receiptDeletion: boolean;
  loki: LokiConfig;
  plaid: PlaidConfig;
  metricsApiToken: string;
  adminToken: string;
  oauth: OAuthConfig;
  /** Sign-in through an outside OpenID Connect provider; unset when off. */
  oidcLogin?: OidcLoginConfig;
}

export interface OidcLoginConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** The provider's name on the sign-in button. */
  name: string;
  /** Sign a new ID in to the account that has its verified email. */
  linkByEmail: boolean;
  /**
   * Verified emails that may sign in, link and sign up: `alice@example.com`,
   * `@example.com` or `@*.example.com`. Empty: no sign-up; sign-in and link are not checked.
   */
  allowedEmails: string[];
}

const OIDC_ALLOWED_EMAIL =
  /^(?:[^\s@,*]+@|@(?:\*\.)?)[a-z0-9-]+(?:\.[a-z0-9-]+)*$/;

export function parseOidcAllowedEmails(value: string | undefined): string[] {
  const entries = (value ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  const invalid = entries.find((entry) => !OIDC_ALLOWED_EMAIL.test(entry));
  if (invalid !== undefined) {
    throw new Error(
      `OIDC_ALLOWED_EMAILS entry "${invalid}" must be alice@example.com, @example.com or @*.example.com`,
    );
  }
  return entries;
}

function readOidcLogin(): OidcLoginConfig | undefined {
  const issuer = process.env.OIDC_ISSUER || "";
  const clientId = process.env.OIDC_CLIENT_ID || "";
  const clientSecret = process.env.OIDC_CLIENT_SECRET || "";
  if (!issuer || !clientId || !clientSecret) return undefined;
  return {
    issuer,
    clientId,
    clientSecret,
    name: process.env.OIDC_NAME || "SSO",
    linkByEmail: process.env.OIDC_LINK_BY_EMAIL === "true",
    allowedEmails: parseOidcAllowedEmails(process.env.OIDC_ALLOWED_EMAILS),
  };
}

/**
 * Whether this deployment delivers mail: a production server with a SendGrid
 * key. Without one (a self-hosted stack that set none, or any development or
 * test server, which only logs mail) nothing reaches an inbox. One fact for the
 * whole deployment, the same for every address, so publishing it says nothing
 * about which accounts exist.
 */
export function deliversEmail(c: Pick<AppConfig, "env" | "sendGrid">): boolean {
  return c.env === "production" && c.sendGrid.apiKey !== "";
}

function getEnvironment(env: unknown): Environment {
  if (typeof env !== "string") {
    return "production";
  }
  switch (env) {
    case "development":
      return "development";
    case "test":
      return "test";
    default:
      return "production";
  }
}

export function getOAuthPublicUrl(
  value: string | undefined,
  fallback: string,
  name: string,
  env: Environment,
): string {
  const configured = value === undefined ? fallback : value.trim();
  if (!configured) throw new Error(`${name} must be a non-empty absolute URL`);

  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error(`${name} must be a non-empty absolute URL`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} must not contain credentials, query, or fragment`);
  }
  const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(env !== "production" && isLoopback)) {
    throw new Error(
      `${name} must use HTTPS except on localhost in development`,
    );
  }
  return url.toString().replace(/\/$/, "");
}

/**
 * `GIT_PUBLIC_URL`: the address users clone from on a stack whose Gitea has no
 * public address of its own: the origin this API is served on, then `/git`
 * (where its Git proxy listens). Unset or blank means none. Anything that is
 * not an https URL (http only for localhost in development) without
 * credentials, a query or a fragment stops the server at start, as
 * `DASHBOARD_URL` does: a clone address that is silently wrong is found by a
 * user, not by the operator.
 */
export function parseGitPublicUrl(
  value: string | undefined,
  env: Environment,
): string | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  return getOAuthPublicUrl(value, "", "GIT_PUBLIC_URL", env);
}

/**
 * The registry's parser accepts `v=MCPv1;\s*k=<algo>;\s*p=<base64>`; we
 * require the exact spacing `mcp-publisher` emits so a value that "almost"
 * matches fails here, at startup, rather than as a generic signature error at
 * publish time.
 */
const MCP_REGISTRY_AUTH_PROOF_PATTERN =
  /^v=MCPv1; k=(ed25519|ecdsap384); p=[A-Za-z0-9+/]+={0,2}$/;

export function getMcpRegistryAuthProof(
  value: string | undefined,
): string | null {
  const record = value?.trim();
  if (!record) return null;
  if (!MCP_REGISTRY_AUTH_PROOF_PATTERN.test(record)) {
    throw new Error(
      "MCP_REGISTRY_AUTH_PROOF must be the whole proof record `v=MCPv1; k=<ed25519|ecdsap384>; p=<base64 public key>`",
    );
  }
  return record;
}

export function assertOAuthInteractionHost(
  issuer: string,
  interactionUrl: string,
): void {
  if (new URL(issuer).hostname !== new URL(interactionUrl).hostname) {
    throw new Error(
      "DASHBOARD_URL must use the issuer hostname so interaction cookies remain available",
    );
  }
}

function getPlaidEnvironment(env: unknown): PlaidEnvironment {
  if (typeof env !== "string") {
    return "sandbox";
  }
  switch (env) {
    case "sandbox":
      return "sandbox";
    case "development":
      return "development";
    case "production":
      return "production";
    default:
      return "sandbox";
  }
}

/**
 * Derive the internal Gitea base URL. Scheme comes from GITEA_PROTOCOL when
 * set, otherwise https on 443 and http elsewhere; the port suffix is omitted
 * for the scheme's default port so the URL stays canonical.
 */
function giteaInternalBaseUrl(hostname: string, port: number): string {
  const protocol =
    process.env.GITEA_PROTOCOL || (port === 443 ? "https" : "http");
  const defaultPort = protocol === "https" ? 443 : 80;
  const portSuffix = port === defaultPort ? "" : `:${port}`;
  return `${protocol}://${hostname}${portSuffix}`;
}

const giteaInternalHostname = process.env.GITEA_HOST_NAME || "gitea";
const giteaHttpPort = parseInt(process.env.GITEA_HTTP_PORT || "3000", 10);
const environment = getEnvironment(process.env.NODE_ENV);
const gitPublicUrl = parseGitPublicUrl(process.env.GIT_PUBLIC_URL, environment);
const sshProxyEnabled = process.env.SSH_PROXY_ENABLED === "true";
const sshProxyHostKey = process.env.SSH_PROXY_HOST_KEY || "";
const dashboardUrl = getOAuthPublicUrl(
  process.env.DASHBOARD_URL,
  "https://beancount.io",
  "DASHBOARD_URL",
  environment,
);
const developmentOAuthIssuer = getOAuthPublicUrl(
  process.env.SERVER_URL,
  environment === "production"
    ? "https://beancount.io"
    : "http://localhost:4104",
  "SERVER_URL",
  environment,
);
const oauthIssuer =
  environment === "production" ? dashboardUrl : developmentOAuthIssuer;
const oauthInteractionUrl = getOAuthPublicUrl(
  process.env.DASHBOARD_URL,
  environment === "production" ? dashboardUrl : "http://localhost:5173",
  "DASHBOARD_URL",
  environment,
);
assertOAuthInteractionHost(oauthIssuer, oauthInteractionUrl);
const oauthSigningKeys = getOptionalJwks(environment);

export const config: AppConfig = {
  api: {
    scopeEnforcement: "enforce",
    developmentPremiumUserIds: getDevelopmentPremiumUserIds(
      process.env.DEV_PREMIUM_USER_IDS,
      environment,
    ),
  },
  // `deny` is the owner's call once the `warn` counts are in (w3-routine/m68).
  gitHttp: { passwordAuth: "warn" },
  env: environment,
  project: "beancount-io",
  jwt: {
    secret: process.env.AUTH_SECRET || "",
    expMins: parseInt(process.env.AUTH_JWT_EXP_MINUTES || "525600", 10),
  },
  favaApi: {
    baseUrl: process.env.FAVA_API_URL || "",
    adminUser: process.env.FAVA_API_ADMIN_USER || "",
    adminPassword: process.env.FAVA_API_ADMIN_PASSWORD || "",
  },
  dashboard: {
    url: dashboardUrl,
  },
  selfHost: isSelfHost(),
  storePurchase: {
    appStore: process.env.APP_STORE_PURCHASE === "true",
    googlePlay: process.env.GOOGLE_PLAY_PURCHASE === "true",
  },
  mobilePlanLimits: process.env.MOBILE_PLAN_LIMITS === "true",
  appStoreApi: {
    privateKey: parseAppStorePrivateKey(process.env.APP_STORE_PRIVATE_KEY),
    keyId: process.env.APP_STORE_KEY_ID || "",
    issuerId: process.env.APP_STORE_ISSUER_ID || "",
  },
  googlePlayApi: {
    serviceAccountKey: (
      process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_KEY ?? ""
    ).trim(),
    notificationServiceAccount: (
      process.env.GOOGLE_PLAY_NOTIFICATION_SERVICE_ACCOUNT ?? ""
    ).trim(),
  },
  mcpRegistry: {
    authProof: getMcpRegistryAuthProof(process.env.MCP_REGISTRY_AUTH_PROOF),
  },
  gitea: {
    // An explicit host wins; otherwise the host of GIT_PUBLIC_URL, so a stack
    // that says where its Git proxy is never looks unconfigured (and is never
    // handed the managed service's host).
    hostname:
      process.env.EXTERNAL_GITEA_HOST_NAME ||
      (gitPublicUrl ? new URL(gitPublicUrl).hostname : undefined) ||
      DEFAULT_EXTERNAL_GITEA_HOST,
    externalBaseUrl: gitPublicUrl,
    internalHostname: giteaInternalHostname,
    httpPort: giteaHttpPort,
    internalBaseUrl: giteaInternalBaseUrl(giteaInternalHostname, giteaHttpPort),
    externalHttpPort: parseInt(
      process.env.EXTERNAL_GITEA_HTTP_PORT || "443",
      10,
    ),
    sshPort: parseInt(process.env.GITEA_SSH_PORT || "2222", 10),
    // Git over SSH on a self-hosted stack terminates only in the SSH proxy,
    // which starts only with both switches set (see sshProxy below).
    sshUnavailable: isSelfHost() && !(sshProxyEnabled && sshProxyHostKey),
  },

  /**
   * The SSH half of the git control plane (ADR 0004). Disabled unless a host
   * key is configured: starting a listener that presents a key nobody has seen
   * would break every existing client with a host-key warning.
   */
  sshProxy: {
    enabled: sshProxyEnabled,
    port: parseInt(process.env.SSH_PROXY_PORT || "2222", 10),
    // OpenSSH private key, PEM-encoded. Must be Gitea's own host key: any
    // other key gives every prior client a host-key-changed warning that is
    // indistinguishable from an attack (ADR 0004). Retrieve it with
    // _infra/print-ssh-host-key.sh.
    hostKey: sshProxyHostKey,
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY || "",
    baseUrl: parseOpenAIBaseUrl(process.env.OPENAI_BASE_URL),
  },
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY || "",
  },
  llm: {
    // `||`, not `??`: the Compose targets pass an unset variable as "".
    model: process.env.LLM_MODEL || DEFAULT_LLM_MODEL,
    fallbackModel: process.env.LLM_FALLBACK_MODEL || DEFAULT_LLM_FALLBACK_MODEL,
  },
  server: {
    trustedProxyHops: parseTrustedProxyHops(process.env.TRUSTED_PROXY_HOPS),
    port: parseInt(process.env.PORT || "4104", 10),
    url: process.env.SERVER_URL || "https://api.v3.beancount.io",
  },
  logger: {
    enabled: true,
    level: "debug",
  },
  postgres: {
    uri: process.env.POSTGRES_BACKEND_URI || "",
  },
  redis: {
    uri: process.env.REDIS_URI || "redis://localhost:6379",
  },
  sendGrid: {
    apiKey: process.env.SEND_GRID_API_KEY || "",
  },
  stripe: {
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
    publicKey: process.env.STRIPE_PUBLIC_KEY || "",
    privateKey: process.env.STRIPE_PRIVATE_KEY || "",
  },
  tempAssetS3: {
    endpoint: process.env.TEMP_ASSETS_AWS_S3_ENDPOINT || "",
    region: process.env.TEMP_ASSETS_AWS_S3_REGION || "",
    bucket: process.env.TEMP_ASSETS_AWS_S3_BUCKET || "",
    accessKeyId: process.env.TEMP_ASSETS_AWS_S3_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.TEMP_ASSETS_AWS_S3_SECRET_ACCESS_KEY || "",
    uploadUrlExpiration: 300, // 5 minutes
    downloadUrlExpiration: 600, // 10 minutes
  },
  tempAssetMaxBytes: 20 * 1024 * 1024, // 20 MiB
  receiptDeletion: process.env.RECEIPT_DELETION === "true",
  loki: {
    host: process.env.LOKI_HOST || "",
  },
  plaid: {
    clientId: process.env.PLAID_CLIENT_ID || "",
    secret: process.env.PLAID_SECRET || "",
    environment: getPlaidEnvironment(process.env.PLAID_ENVIRONMENT),
    webhookUrl: process.env.PLAID_WEBHOOK_URL || "",
  },
  metricsApiToken: process.env.METRICS_API_TOKEN || "",
  adminToken: process.env.ADMIN_TOKEN || "",
  oauth: {
    issuer: oauthIssuer,
    interactionUrl: oauthInteractionUrl,
    jwks: oauthSigningKeys.jwks,
    unavailableReason: oauthSigningKeys.unavailableReason,
    // The only client-specific deployment input. `||` (not `??`) makes empty
    // equivalent to unset, so the optional client is simply not registered.
    discourseClientSecret: process.env.OAUTH_DISCOURSE_CLIENT_SECRET || "",
  },
  oidcLogin: readOidcLogin(),
};
