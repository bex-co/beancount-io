import { Counter, Histogram } from "prom-client";

const labelNames = ["kind", "caller", "cache"] as const;
const buckets = [0.01, 0.05, 0.25, 1, 2.5, 5, 10, 20, 30, 60, 120];

/** Seconds a task waited for a worker. `cache`: whether that worker had its ledger. */
export const workerQueueSeconds = new Histogram({
  name: "ledger_worker_queue_seconds",
  help: "Time an engine task waited for a worker thread",
  labelNames,
  buckets,
});

/** Seconds a task held its worker, failures and timeouts included. */
export const workerRunSeconds = new Histogram({
  name: "ledger_worker_run_seconds",
  help: "Time an engine task held a worker thread",
  labelNames,
  buckets,
});

/**
 * Tasks refused because their caller's queue was full. backend-v2 passes the
 * refusal on as `RATE_LIMITED`, the category of a caller's own limit, so this
 * counter alone shows an overload.
 */
export const workerRejectedTotal = new Counter({
  name: "ledger_worker_rejected_total",
  help: "Engine tasks refused because the worker queue was full",
  labelNames: ["caller"] as const,
});
// Present at zero, so `increase()` sees the first refusal after a restart.
workerRejectedTotal.inc({ caller: "signed_in" }, 0);
workerRejectedTotal.inc({ caller: "anonymous" }, 0);
