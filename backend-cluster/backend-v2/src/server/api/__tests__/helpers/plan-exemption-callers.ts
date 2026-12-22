import { API_SCOPES, type Identity } from "@/server/api/identity";

/** The `x-app-id` values released app versions send (ADR 001 D2). */
const APP_IDS = ["beancount-mobile", "mobile-beancount"] as const;

const ALL_SCOPES: ReadonlySet<string> = new Set(API_SCOPES);

/**
 * What released app versions sign in with, as `usr_alice`: a session (versions
 * up to 1.20260824.45, and installs that signed in then) or a token issued to
 * the app's own OAuth client (later versions: every scope, never pinned to a
 * ledger). Sending an app id, these keep the plan exemption until
 * `MOBILE_PLAN_LIMITS` ends it.
 */
export const APP_CALLERS: readonly (readonly [string, Identity])[] = [
  ["a session", { userId: "usr_alice", method: "session", scopes: new Set() }],
  [
    "the app's OAuth token",
    {
      userId: "usr_alice",
      method: "oauth",
      oauthClientId: "beancount-mobile",
      scopes: ALL_SCOPES,
    },
  ],
];

/** Credentials held to plan limits whatever `x-app-id` they send. */
export const NON_APP_CALLERS: readonly (readonly [string, Identity])[] = [
  ["an API key", { userId: "usr_alice", method: "apikey", scopes: ALL_SCOPES }],
  [
    "an MCP host's OAuth token",
    {
      userId: "usr_alice",
      method: "oauth",
      oauthClientId: "mcp-host-client",
      scopes: ALL_SCOPES,
    },
  ],
];

/** Every pairing of the callers with each app id, for `it.each`. */
export function sendingAppIds(
  callers: readonly (readonly [string, Identity])[],
): { name: string; caller: Identity; appId: string }[] {
  return callers.flatMap(([name, caller]) =>
    APP_IDS.map((appId) => ({ name, caller, appId })),
  );
}

/**
 * `caller`'s grant as issued to the app's OAuth client when the case sends an
 * app id, so the case runs with the plan exemption it means to exercise.
 */
export function viaApp(caller: Identity, appId?: string): Identity {
  return appId ? { ...caller, oauthClientId: "beancount-mobile" } : caller;
}
