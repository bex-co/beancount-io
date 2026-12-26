/**
 * The subscription tier and billing interval every feature names.
 *
 * Declared at the feature root, below both `service/` and any `data/`
 * schema, so a model may type a column with them without importing a
 * service (the architecture test's "models are the bottom layer" rule).
 * `service/stripe.ts` re-exports both for its existing importers.
 */

/**
 * Subscription tier enum
 * Defines the available subscription tiers for users
 */
export enum SubscriptionTier {
  FREE = "FREE",
  PREMIUM = "PREMIUM",
  GROWTH = "GROWTH",
  ORGANIZATION = "ORGANIZATION",
  ENTERPRISE = "ENTERPRISE",
}

export type BillingInterval = "month" | "year";
