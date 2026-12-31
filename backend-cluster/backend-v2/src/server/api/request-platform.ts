import type { AppConfig } from "@/config/config";
import { isMobileOAuthClient } from "@/features/oauth/utils/oauth-config";
import type { Identity } from "@/server/api/identity";

/**
 * Which plan limits a request gets: "mobile" for the app while its exemptions
 * last, "web" for everything else (ADR 001 D2). Until the store release that
 * sells the plans is live, the app skips the ledger, entry, ledger size and
 * assisted-AI limits; its AI calls have a higher monthly limit of their own
 * (`EXEMPT_MONTHLY_TOKENS`). `MOBILE_PLAN_LIMITS=true` ends that for every
 * request at once (`config.mobilePlanLimits`), with no grace period (owner's
 * decision).
 *
 * x-app-id is a client-supplied product hint, not proof of a native client.
 * Use it only for these plan exemptions, never for authorization, credential
 * scopes, asset ownership, or request-rate budgets.
 *
 * The hint counts only alongside a credential the app signs in with: a session
 * (app releases before OAuth, and installs still holding that sign-in) or an
 * OAuth token issued to the app's own client. An API key or another OAuth
 * client's token gets the web's limits whatever header it sends, so MCP never
 * gets the exemption: it refuses sessions and the app's tokens are for the
 * application API, not MCP. Neither credential is proof of the app either (its
 * client is public), so `MOBILE_PLAN_LIMITS` stays the real end of the waiver.
 */
export function requestPlatform(
  headers: Record<string, string | string[] | undefined>,
  identity: Pick<Identity, "method" | "oauthClientId"> | undefined,
  config: Pick<AppConfig, "mobilePlanLimits">,
): "web" | "mobile" {
  if (config.mobilePlanLimits) return "web";
  const appId = headers["x-app-id"];
  if (appId !== "beancount-mobile" && appId !== "mobile-beancount") {
    return "web";
  }
  return identity?.method === "session" ||
    (identity?.method === "oauth" &&
      isMobileOAuthClient(identity.oauthClientId))
    ? "mobile"
    : "web";
}
