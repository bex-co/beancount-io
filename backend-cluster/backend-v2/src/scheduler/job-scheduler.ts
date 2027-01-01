import cron, { type ScheduledTask } from "node-cron";
import type { AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import { logger } from "@/shared/logger";
import { stackFrames, summarizeHttpError } from "@/shared/http-error-summary";
import { createJwtCleanupJob } from "./jobs/jwt-cleanup-job";
import { createAuditRetentionJob } from "./jobs/audit-retention-job";
import { createOauthAdapterCleanupJob } from "./jobs/oauth-adapter-cleanup-job";
import { createPlaidSyncJob } from "./jobs/plaid-sync-job";
import { createPlaidWebhookProcessorJob } from "./jobs/plaid-webhook-processor-job";
import { createPlaidWebhookCleanupJob } from "./jobs/plaid-webhook-cleanup-job";
import { createLlmProbeJob } from "./jobs/llm-probe-job";
import { createAuthMailJob } from "./jobs/auth-mail-job";
import {
  createReceiptCleanupJob,
  forgetMissingWhileOff,
} from "./jobs/receipt-cleanup-job";
import {
  createStoreBillingEventRetentionJob,
  createStoreReconciliationJob,
  createStoreSweepJob,
} from "./jobs/store-billing-jobs";

const jobLogger = logger.child({ module: "job-scheduler" });

export interface ScheduledJob {
  name: string;
  schedule: string;
  task: () => Promise<void>;
  enabled: boolean;
  /** Skip a run while the previous one is still going. */
  noOverlap?: boolean;
}

export class JobScheduler {
  private jobs: Map<string, ScheduledTask> = new Map();

  constructor(
    private layers: AppLayers,
    private config: AppConfig,
  ) {}

  public start(): void {
    void forgetMissingWhileOff(this.layers, this.config);

    const jobConfigs = this.getJobConfigs();

    for (const jobConfig of jobConfigs) {
      if (!jobConfig.enabled) {
        jobLogger.info(`Skipping disabled job: ${jobConfig.name}`);
        continue;
      }

      const cronJob = cron.schedule(
        jobConfig.schedule,
        async () => {
          try {
            await jobConfig.task();
          } catch (error) {
            // A summary and the call sites, never the error: a failed HTTP
            // call's error holds the request it sent, credentials included.
            jobLogger.error(`Job failed: ${jobConfig.name}`, {
              job: jobConfig.name,
              error: summarizeHttpError(error),
              stack: stackFrames(error),
            });
          }
        },
        { noOverlap: jobConfig.noOverlap ?? false },
      );

      this.jobs.set(jobConfig.name, cronJob);
      jobLogger.info(`Started job: ${jobConfig.name} (${jobConfig.schedule})`);
    }
  }

  public stop(): void {
    for (const [name, job] of this.jobs.entries()) {
      job.stop();
      jobLogger.info(`Stopped job: ${name}`);
    }
    this.jobs.clear();
  }

  private getJobConfigs(): ScheduledJob[] {
    const jwtCleanup = createJwtCleanupJob(this.layers, this.config);
    const auditRetention = createAuditRetentionJob(this.layers, this.config);
    const oauthAdapterCleanup = createOauthAdapterCleanupJob(
      this.layers,
      this.config,
    );
    const plaidSync = createPlaidSyncJob(this.layers, this.config);
    const plaidWebhookProcessor = createPlaidWebhookProcessorJob(
      this.layers,
      this.config,
    );
    const plaidWebhookCleanup = createPlaidWebhookCleanupJob(
      this.layers,
      this.config,
    );
    const llmProbe = createLlmProbeJob(this.layers, this.config);
    const authMail = createAuthMailJob(this.layers, this.config);
    const storeReconciliation = createStoreReconciliationJob(
      this.layers,
      this.config,
    );
    const storeSweep = createStoreSweepJob(this.layers, this.config);
    const storeEventRetention = createStoreBillingEventRetentionJob(
      this.layers,
      this.config,
    );
    const receiptCleanup = createReceiptCleanupJob(this.layers, this.config);
    const jobs: ScheduledJob[] = [
      {
        name: "auth-mail",
        schedule: authMail.schedule,
        task: authMail.task,
        enabled: true,
      },
      {
        name: "audit-retention",
        schedule: auditRetention.schedule,
        task: auditRetention.task,
        enabled: true, // 90-day audit retention sweep
      },
      {
        name: "jwt-cleanup",
        schedule: jwtCleanup.schedule,
        task: jwtCleanup.task,
        enabled: true, // PostgreSQL-backed cleanup
      },
      {
        name: "oauth-adapter-cleanup",
        schedule: oauthAdapterCleanup.schedule,
        task: oauthAdapterCleanup.task,
        enabled: true, // Sweeps expired OAuth rows every 10 minutes
      },
      {
        name: "plaid-sync",
        schedule: plaidSync.schedule,
        task: plaidSync.task,
        // Off since this repository began: only Plaid's webhooks and a user's
        // own sync fetch transactions. ADR 028 (D3) proposes to turn it on.
        enabled: false,
        noOverlap: true,
      },
      {
        name: "plaid-webhook-processor",
        schedule: plaidWebhookProcessor.schedule,
        task: plaidWebhookProcessor.task,
        enabled: true, // Process queued webhook events every 2 minutes
        // A run waits for its syncs. One that overruns its interval must not
        // stack more of them behind it.
        noOverlap: true,
      },
      {
        name: "plaid-webhook-cleanup",
        schedule: plaidWebhookCleanup.schedule,
        task: plaidWebhookCleanup.task,
        enabled: true, // Clean up old completed webhook events daily at 2 AM
      },
      {
        name: "llm-probe",
        schedule: llmProbe.schedule,
        task: llmProbe.task,
        enabled: true, // Path B liveness — catches a dead provider credential
      },
      {
        name: "store-reconciliation",
        schedule: storeReconciliation.schedule,
        task: storeReconciliation.task,
        enabled: true, // ADR 001 D12: hourly re-read of due store rows
        // A run that overruns its hour must not stack store reads behind it.
        noOverlap: true,
      },
      {
        name: "store-sweep",
        schedule: storeSweep.schedule,
        task: storeSweep.task,
        enabled: true, // ADR 001 D12: daily re-read of every active store row
        noOverlap: true,
      },
      {
        name: "store-billing-event-retention",
        schedule: storeEventRetention.schedule,
        task: storeEventRetention.task,
        enabled: true, // 90-day store billing event retention sweep
      },
      {
        name: "receipt-cleanup",
        schedule: receiptCleanup.schedule,
        task: receiptCleanup.task,
        enabled: true, // Deletes nothing unless RECEIPT_DELETION is on
        noOverlap: true,
      },
    ];

    return jobs;
  }
}
