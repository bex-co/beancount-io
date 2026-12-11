import type { AppConfig } from "@/config/config";

/**
 * Which plan limits a request gets: "mobile" for the app while its exemptions
 * last, "web" for everything else (ADR 001 D2). Until the store release that
 * sells the plans is live, the app skips the ledger, entry, ledger size and
 * assisted-AI limits. `MOBILE_PLAN_LIMITS=true` ends that for every request at
 * once (`config.mobilePlanLimits`), with no grace period (owner's decision).
 *
 * x-app-id is a client-supplied product hint, not proof of a native client.
 * Use it only for these plan exemptions, never for authorization, credential
 * scopes, asset ownership, or request-rate budgets.
 */
export function requestPlatform(
  headers: Record<string, string | string[] | undefined>,
  config: Pick<AppConfig, "mobilePlanLimits">,
): "web" | "mobile" {
  if (config.mobilePlanLimits) return "web";
  const appId = headers["x-app-id"];
  return appId === "beancount-mobile" || appId === "mobile-beancount"
    ? "mobile"
    : "web";
}
