import { deliversEmail, type AppConfig } from "@/config/config";
import { isSelfHost } from "@/config/self-host";

/**
 * What a deployment says and links to as its own (ADR029 Decision 1): a
 * self-hosted stack never names beancount.io's support channel or dashboard as
 * if they were its operator's.
 */

const MANAGED_SUPPORT_URL = "https://beancount.io/tg";

/** Told to a blocked account once its credential is verified. */
export function bannedUserMessage(selfHost = isSelfHost()): string {
  return selfHost
    ? "User is banned. If you need help, please contact the person who runs this server."
    : `User is banned. If you need help, please contact ${MANAGED_SUPPORT_URL}.`;
}

export interface WelcomeMailLinks {
  dashboardUrl: string;
  mobileAppUrl: string;
  helpCenterUrl: string;
}

type AccountMailConfig = Pick<AppConfig, "dashboard"> &
  Partial<Pick<AppConfig, "env" | "sendGrid">>;

/**
 * Whether this deployment sends account mail nobody asked for (the welcome,
 * the password-changed and the access-added notices): the managed service
 * always does; a self-hosted stack only when it can deliver mail.
 */
export function sendsAccountMail(
  config: AccountMailConfig,
  selfHost = isSelfHost(),
): boolean {
  if (!selfHost) return true;
  return (
    !!config.env &&
    !!config.sendGrid &&
    deliversEmail({ env: config.env, sendGrid: config.sendGrid })
  );
}

/**
 * The links of the welcome mail, or null when none should be sent. The managed
 * service always sends it, to its own dashboard. A self-hosted stack sends it
 * only when it can deliver mail, and its dashboard link is the deployment's
 * own address; the app-store and help-centre links are public pages, the same
 * for every deployment.
 */
export function welcomeMailLinks(
  config: AccountMailConfig,
  selfHost = isSelfHost(),
): WelcomeMailLinks | null {
  const shared = {
    mobileAppUrl: "https://onelink.to/v3rz2v",
    helpCenterUrl: "https://beancount.io/docs/help-center",
  };
  if (!selfHost) {
    return { dashboardUrl: "https://beancount.io/ledger", ...shared };
  }
  if (!sendsAccountMail(config, selfHost)) return null;
  return {
    dashboardUrl: `${config.dashboard.url.replace(/\/+$/, "")}/ledger`,
    ...shared,
  };
}

/**
 * Where the owner of an account reviews who and what can open it. A deployment
 * links to its own dashboard, so these are built from the configured address.
 */
export function accessPages(dashboardUrl: string) {
  const dashboard = dashboardUrl.replace(/\/+$/, "");
  return {
    apiKeysUrl: `${dashboard}/settings/api-keys`,
    sshKeysUrl: `${dashboard}/settings/ssh-keys`,
    forgotPasswordUrl: `${dashboard}/auth/forgot-password`,
    /** Where a ledger's collaborators are removed. */
    ledgerSettingsUrl: (ledgerId: string) =>
      `${dashboard}/ledger/${ledgerId}/settings`,
  };
}
