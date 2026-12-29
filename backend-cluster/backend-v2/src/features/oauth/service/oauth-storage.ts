import type { AdapterFactory } from "oidc-provider";
import type { AppConfig } from "@/config/config";
import type { DbExecutor } from "@/drizzle/drizzle";
import { MemoryAdapter } from "../data/memory-adapter";
import { createPostgresAdapterFactory } from "../data/oauth-adapter-model";
import { withRefreshReuseGrace } from "../data/refresh-reuse-grace";
import {
  keepRegisteredClient,
  withRegistrationExpiry,
} from "../data/registration-expiry";

interface OAuthStorage {
  /** The storage oidc-provider reads and writes. */
  adapter: AdapterFactory;
  /**
   * Keeps a registered client whose connection someone just approved; until
   * then its registration expires. Does nothing for any other client.
   */
  keepClient: (clientId: string) => Promise<void>;
}

/** Everything the authorization server stores, and how long it is kept. */
export function createOAuthStorage(
  env: AppConfig["env"],
  db: DbExecutor,
): OAuthStorage {
  // Postgres in every environment except automated tests — dev/staging both have
  // a real Postgres available (docker-compose), and this app's Environment type
  // has no "staging" value, so a production-only gate would silently leave a
  // staging deploy on in-memory storage, losing all OAuth state on every restart.
  const storage = withRefreshReuseGrace(
    env === "test"
      ? (name: string) => new MemoryAdapter(name)
      : createPostgresAdapterFactory(db),
  );
  return {
    adapter: withRegistrationExpiry(storage),
    keepClient: (clientId) => keepRegisteredClient(storage, clientId),
  };
}
