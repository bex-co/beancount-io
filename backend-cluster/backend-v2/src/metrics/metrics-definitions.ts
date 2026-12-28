import { Counter, Histogram, Gauge } from "prom-client";

// HTTP Request metrics
export const httpRequestDuration = new Histogram({
  name: `http_request_duration_seconds`,
  help: "Duration of HTTP requests in seconds",
  labelNames: ["method", "route", "status_code"],
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
});

export const httpRequestTotal = new Counter({
  name: `http_requests_total`,
  help: "Total number of HTTP requests",
  labelNames: ["method", "route", "status_code"],
});

export const httpRequestInProgress = new Gauge({
  name: `http_requests_in_progress`,
  help: "Number of HTTP requests currently being processed",
});

// GraphQL specific metrics
export const graphqlQueryDuration = new Histogram({
  name: `graphql_query_duration_seconds`,
  help: "Duration of GraphQL queries in seconds",
  labelNames: ["operation_name"],
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
});

export const graphqlQueryTotal = new Counter({
  name: `graphql_queries_total`,
  help: "Total number of GraphQL queries by result status",
  labelNames: ["operation_name", "status"],
});

export const graphqlQueryInProgress = new Gauge({
  name: `graphql_queries_in_progress`,
  help: "Number of GraphQL queries currently being processed",
});

// System metrics (additional to default)
export const memoryUsage = new Gauge({
  name: `memory_usage_bytes`,
  help: "Memory usage in bytes",
  labelNames: ["type"],
});

export const cpuUsage = new Gauge({
  name: `cpu_usage_percent`,
  help: "CPU usage percentage",
});

// Note: Error rates can be calculated from main counters using PromQL:
// HTTP error rate: rate(http_requests_total{status_code=~"4xx|5xx"}[5m]) / rate(http_requests_total[5m])
// GraphQL errors are tracked in application logs - use query duration/volume for performance monitoring

// Git over HTTPS sign-ins that used a password rather than a personal access
// token, while `gitHttp.passwordAuth` is `warn` (w3-routine/m68). `path` is `email`
// (account email + password) or `gitea` (the generated Gitea credential).
export const gitHttpPasswordAuthTotal = new Counter({
  name: `git_http_password_auth_total`,
  help: "Git over HTTPS requests authenticated with a password instead of a token",
  labelNames: ["path"],
});

// Store billing (ADR 001, Reliability and Operations). The apps ship no
// analytics, so these are the server's count of how plans are bought, kept
// and lost. Labels are fixed enums: never a token, an account or a product
// outside the catalog. Sandbox and license-tester purchases (D8) appear only
// in `store_billing_events_total`; they never reach the purchase, duplicate,
// switch or refund counters, which stand for revenue and conversion.

/** Time from the store signing a notification to the backend processing it. */
export const storeBillingNotificationLagSeconds = new Histogram({
  name: "store_billing_notification_lag_seconds",
  help: "Seconds from a store notification's signing or event time to its processing",
  labelNames: ["provider", "environment"],
  buckets: [1, 5, 30, 60, 300, 900, 3600, 6 * 3600, 24 * 3600, 3 * 24 * 3600],
});

/**
 * Store evidence that failed verification. `stage` is purchase or
 * notification; `reason` is `rejected` (forged, unsigned, or a token the
 * store does not know) or `unavailable` (the store could not be reached). A
 * reconciliation that cannot verify a row counts it `failed` in
 * `store_billing_reconciled_total` instead.
 */
export const storeBillingVerificationFailuresTotal = new Counter({
  name: "store_billing_verification_failures_total",
  help: "Store purchases and notifications that failed verification",
  labelNames: ["provider", "stage", "reason"],
});

/** Google Play purchases the backend failed to acknowledge (D7). */
export const storeBillingAcknowledgementFailuresTotal = new Counter({
  name: "store_billing_acknowledgement_failures_total",
  help: "Google Play purchases left unacknowledged by a failed acknowledgement",
  labelNames: ["stage"],
});

/** Store purchases of a product outside the catalog, which grant nothing. */
export const storeBillingUnknownProductsTotal = new Counter({
  name: "store_billing_unknown_products_total",
  help: "Store purchases or notifications naming a product outside the catalog",
  labelNames: ["provider", "stage"],
});

/**
 * Stored rows a reconciliation re-read found out of date (D12). `run` is
 * hourly, daily or support; `affects_plan` says whether the correction
 * changed the plan the row grants.
 */
export const storeBillingReconciliationMismatchesTotal = new Counter({
  name: "store_billing_reconciliation_mismatches_total",
  help: "Store subscription rows reconciliation found differing from the store",
  labelNames: ["run", "provider", "environment", "affects_plan"],
});

/**
 * Rows each reconciliation run re-read, by `outcome`: `confirmed` (as
 * stored), `corrected`, `gone` (the store no longer knows it), `skipped` (no
 * credentials to read that store) or `failed`.
 */
export const storeBillingReconciledTotal = new Counter({
  name: "store_billing_reconciled_total",
  help: "Store subscription rows re-read by reconciliation, by outcome",
  labelNames: ["run", "provider", "outcome"],
});

/** Sandbox versus production counts (D8): confirmations and notifications. */
export const storeBillingEventsTotal = new Counter({
  name: "store_billing_events_total",
  help: "Store purchase confirmations and notifications by environment",
  labelNames: ["provider", "environment", "kind"],
});

/**
 * New paid plans, production only. `surface` is `app` for a store purchase
 * made in the Beancount app, `store` for one made in the store's own
 * subscription settings, and `web` for Stripe Checkout; `provider` is
 * APP_STORE, GOOGLE_PLAY or STRIPE.
 */
export const billingPurchasesTotal = new Counter({
  name: "billing_purchases_total",
  help: "Confirmed new plan purchases by surface, provider and plan",
  labelNames: ["surface", "provider", "tier", "interval"],
});

/**
 * A new purchase while another source still renews (D5): the account pays
 * twice until one is cancelled. The target is zero.
 */
export const billingDuplicatesTotal = new Counter({
  name: "billing_duplicate_billing_total",
  help: "New plan purchases made while another billing source renews",
  labelNames: ["provider", "other"],
});

/**
 * A new purchase while another source's plan, no longer renewing, still
 * runs: a switch between sources, with the overlap D6 and D15 describe.
 */
export const billingSwitchOverlapsTotal = new Counter({
  name: "billing_switch_overlaps_total",
  help: "New plan purchases overlapping a non-renewing plan from another source",
  labelNames: ["from", "to"],
});

/** Store refunds and revocations that ended a plan (D11), by source. */
export const billingRefundsTotal = new Counter({
  name: "billing_refunds_total",
  help: "Refunded or revoked plan purchases by billing source",
  labelNames: ["source"],
});

/**
 * AI allowance holds as each is settled (ADR 0011 D4): the tokens the call
 * used over the tokens held for it, so hold estimates can be tuned from real
 * traffic. Above 1 the call used more than its hold. `surface` names the
 * metered call (`proxy`, `parseFile`, `parseReceipt`, `suggestCategories`,
 * `bankSuggestCategories`, `bankAccountMapping`, `agent`); `outcome` is
 * `charged` when the call reported usage, or `released` when its hold was
 * settled to 0 because it failed, was cut off or reported none. A hold of 0
 * (an unlimited plan) is not observed.
 */
export const aiQuotaHoldUsageRatio = new Histogram({
  name: "ai_quota_hold_usage_ratio",
  help: "Tokens a metered AI call used over the tokens held for it, by surface and outcome",
  labelNames: ["surface", "outcome"],
  buckets: [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4],
});
