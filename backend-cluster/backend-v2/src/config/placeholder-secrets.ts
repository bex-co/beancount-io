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
    ? " Changing AUTH_SECRET signs every user out once, and OAuth clients (the mobile app, MCP hosts) sign in again; Plaid bank links, if any, must be linked again."
    : "";
  return (
    `${lead} ${found.join(", ")} still ${found.length === 1 ? "holds" : "hold"} a change-me placeholder from .env.example. ` +
    `Give each its own random value (openssl rand -hex 32) in .env and restart.${rotation}`
  );
}

/**
 * Refuse a production start while any guarded secret still holds a `change-me`
 * placeholder; anywhere else (local `yarn start`, which leaves NODE_ENV unset,
 * docker-mac's `development`, tests) say the same thing as a warning and go on.
 * Keyed on NODE_ENV itself (`isNodeEnvProduction`, shared with the CORS
 * loopback rule) rather than on `config.env`, which reads an unset NODE_ENV as
 * production. An empty or unset secret is not a placeholder and is left to the
 * code that reads it, as before.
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
  if (found.length === 0) return;

  if (isNodeEnvProduction(env)) {
    log.error(message(found, true), { variables: found });
    exit(1);
    return;
  }
  log.warn(message(found, false), { variables: found });
}
