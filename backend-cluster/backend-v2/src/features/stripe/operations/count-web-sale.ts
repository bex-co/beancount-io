import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import {
  countOverlaps,
  otherSources,
} from "@/features/store-billing/service/store-billing-metrics";
import { billingPurchasesTotal } from "@/metrics/metrics-definitions";
import { logger } from "@/shared/logger";
import type { PlanConfig } from "../service/stripe";

const saleLogger = logger.child({ module: "stripe-web-sale" });

/**
 * Count a plan the Web sold (ADR 001 purchase metrics), against the
 * account's store plans: a duplicate while one renews, a switch overlap
 * while one still runs. Never throws.
 */
export async function countWebSale(
  models: Pick<IModels, "storeSubscription">,
  db: DbExecutor,
  userId: string,
  plan: Pick<PlanConfig, "tier" | "interval">,
  now = new Date(),
): Promise<void> {
  billingPurchasesTotal.inc({
    surface: "web",
    provider: "STRIPE",
    tier: plan.tier,
    interval: plan.interval,
  });
  try {
    const stores = await models.storeSubscription.findByUserId(db, userId);
    countOverlaps("STRIPE", otherSources(stores, null, now));
  } catch (error) {
    saleLogger.warn("Could not compare a Stripe plan with store plans", {
      errorType: error instanceof Error ? error.name : typeof error,
    });
  }
}
