import { config, deliversEmail, type AppConfig } from "@/config/config";

/** Static public configuration shared by GraphQL, REST, and MCP. */
export const readHealth = async (): Promise<string> => "OK";

/**
 * `emailDelivery` tells a signed-out client whether mail can arrive at all, so
 * the forgot-password page can tell the truth on a stack without a mail
 * provider (ADR029 Decision 4).
 *
 * `selfHost` tells a client that has no browser page to read it from (`bea`)
 * whether the operator runs this stack for their own users. `bea cloud git
 * setup` signs Git in over HTTPS only there (w22/m12).
 *
 * `appStorePurchase` and `googlePlayPurchase` are the per-provider purchase
 * switches (ADR 001 D14): each says whether that store's app may offer new
 * purchases, never on a self-hosted stack. They stop nothing else; confirming and restoring a purchase works
 * with the switch off, so verified plans keep their access.
 */
export const readFeatureFlags = async (
  c: Pick<
    AppConfig,
    "env" | "sendGrid" | "selfHost" | "storePurchase"
  > = config,
): Promise<Record<string, boolean>> => ({
  spendingReportSubscription: false,
  emailDelivery: deliversEmail(c),
  selfHost: c.selfHost,
  // A self-hosted stack applies no plan limits, so it has no plan to sell.
  appStorePurchase: !c.selfHost && c.storePurchase.appStore,
  googlePlayPurchase: !c.selfHost && c.storePurchase.googlePlay,
});
