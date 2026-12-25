import { Histogram } from "prom-client";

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
