import { logger } from "@/shared/logger";
import type { JobFactory } from "../types";

const jobLogger = logger.child({ module: "StoreBillingJobs" });

/**
 * Hourly store reconciliation (ADR 001 D12): re-reads the store rows that
 * changed or whose access ends within 48 hours, and acknowledges any Google
 * Play purchase still unacknowledged, which Google refunds after three days.
 */
export const createStoreReconciliationJob: JobFactory = (layers) => ({
  schedule: "41 * * * *", // hourly, off the top of the hour
  task: async () => {
    await layers.services.storeBilling.reconcile("hourly");
  },
});

/**
 * Daily store sweep (ADR 001 D12): re-reads every active store row, so a
 * missed notification leaves a plan wrong for at most 24 hours.
 */
export const createStoreSweepJob: JobFactory = (layers) => ({
  schedule: "10 4 * * *", // daily at 04:10, away from the other sweeps
  task: async () => {
    await layers.services.storeBilling.reconcile("daily");
  },
});

/**
 * Store billing events, and the redacted payloads kept for replay, are kept
 * 90 days, matching audit events (ADR 001 D4; the owner's decision of
 * 2026-11-02 in w7/m2). The normalized subscription rows are kept, and the
 * stores hold the full purchase history.
 */
export const STORE_BILLING_EVENT_RETENTION_DAYS = 90;

export const createStoreBillingEventRetentionJob: JobFactory = (layers) => ({
  schedule: "45 3 * * *", // daily at 03:45, after the audit sweep
  task: async () => {
    const cutoff = new Date(
      Date.now() - STORE_BILLING_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    const removed =
      await layers.database.models.storeBillingEvent.deleteReceivedBefore(
        layers.database.db,
        cutoff,
      );
    jobLogger.info("Pruned store billing events past retention", {
      removed,
      retentionDays: STORE_BILLING_EVENT_RETENTION_DAYS,
    });
  },
});
