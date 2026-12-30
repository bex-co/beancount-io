import { logger, type ILogger } from "@/shared/logger";
import { isNodeEnvProduction } from "./node-env";

const placeholderLogger = logger.child({ module: "placeholder-secrets" });

/**
 * The secrets whose `.env.example` value is a public `change-me` placeholder
 * and that a running server trusts directly: AUTH_SECRET signs sessions (and,
 * with OAUTH_JWKS_FROM_AUTH_SECRET, derives the OAuth signing key), ADMIN_TOKEN
 * opens the admin API, METRICS_API_TOKEN the metrics routes. COOKIE_SECRETS is
 * a JSON array, so testing its raw text covers every entry. Each is read from
 * the environment only, so editing `.env` and restarting replaces it.
 */
const GUARDED_SECRETS = [
  "AUTH_SECRET",
  "COOKIE_SECRETS",
  "ADMIN_TOKEN",
  "METRICS_API_TOKEN",
] as const;

const PLACEHOLDER = /change-me/i;

function message(found: readonly string[], refusing: boolean): string {
  const lead = refusing
    ? "Refusing to start: NODE_ENV is production and"
    : "NODE_ENV is not production, so this server starts anyway, but";
  const rotation = found.includes("AUTH_SECRET")
    ? " Changing AUTH_SECRET signs every user out once, and OAuth clients (the mobile app, MCP hosts) sign in again. Plaid bank links, if configured, must be disconnected and connected again afterwards; until then they do not sync. A bank disconnected after the change stays connected at Plaid, because removing it there needs the old value."
    : "";
  return (
    `${lead} ${found.join(", ")} still ${found.length === 1 ? "holds" : "hold"} a change-me placeholder from .env.example. ` +
    `Give each its own random value (openssl rand -hex 32) in .env and restart.${rotation}`
  );
}

const BLANK_AUTH_SECRET =
  "Refusing to start: NODE_ENV is production and AUTH_SECRET is empty. " +
  "Restore the value this deployment used before or, for a new one, generate it (openssl rand -hex 32), then start again.";

/**
 * Refuse a production start while any guarded secret still holds a `change-me`
 * placeholder, or while AUTH_SECRET is blank; anywhere else (local `yarn start`,
 * which leaves NODE_ENV unset, docker-mac's `development`, tests) say the
 * placeholder part as a warning and go on. Keyed on NODE_ENV itself
 * (`isNodeEnvProduction`, shared with the CORS loopback rule) rather than on
 * `config.env`, which reads an unset NODE_ENV as production. Only AUTH_SECRET
 * must be set: an empty ADMIN_TOKEN or METRICS_API_TOKEN is the documented way
 * to turn those routes off. Every problem is logged before the exit, so one
 * restart can fix them all.
 */
export function checkPlaceholderSecrets({
  env = process.env,
  log = placeholderLogger,
  exit = (code: number) => process.exit(code),
}: {
  env?: NodeJS.ProcessEnv;
  log?: Pick<ILogger, "warn" | "error">;
  exit?: (code: number) => void;
} = {}): void {
  const found = GUARDED_SECRETS.filter((name) =>
    PLACEHOLDER.test(env[name] ?? ""),
  );

  if (!isNodeEnvProduction(env)) {
    if (found.length > 0) {
      log.warn(message(found, false), { variables: found });
    }
    return;
  }

  const blankAuthSecret = !env.AUTH_SECRET?.trim();
  if (blankAuthSecret) {
    log.error(BLANK_AUTH_SECRET, { variables: ["AUTH_SECRET"] });
  }
  if (found.length > 0) {
    log.error(message(found, true), { variables: found });
  }
  if (blankAuthSecret || found.length > 0) exit(1);
}
