import type { Api as GiteaApi } from "@/features/gitea/client/gitea-api";
import { getLedgerLimits, type LedgerLimits } from "@/core/backend-v2-limits";
import { checkDirectiveLimitForFileChanges } from "@/core/directive-limit";
import {
  checkLedgerSizeForFileChanges,
  type GiteaTreeClient,
} from "@/core/ledger-size";

export interface LedgerLimitOptions {
  /**
   * Skip both checks for this write: the caller sent
   * `x-directive-limit-exempt`, which exempts a write from the owner's plan
   * limits by product policy (ADR 001 D2).
   */
  exempt?: boolean;
  /**
   * The owner's limits, when the caller already started the lookup — so a
   * commit that retries asks backend-v2 once, not once per attempt.
   */
  limits?: Promise<LedgerLimits>;
}

/**
 * Hold an app-mediated write to its ledger owner's plan limits: the directive
 * count and the ledger's size, both refused only for a write that would leave
 * the ledger over the limit **and** larger than before, and both failing open.
 *
 * One backend-v2 lookup answers both. The checks read in parallel; when both
 * refuse, the directive refusal is the one thrown, so the answer does not
 * depend on which read finished first.
 *
 * `fileChanges` maps repo-relative path → proposed new BASE64 content, or null
 * for a deletion. `commitLedgerFiles` runs this for every commit it makes; a
 * route that writes to Gitea directly (files, bulk entries) must call it
 * itself.
 */
export async function checkLedgerLimitsForFileChanges(
  client: GiteaApi<unknown> | GiteaTreeClient,
  owner: string,
  repoName: string,
  fileChanges: Record<string, string | null>,
  options: LedgerLimitOptions = {},
): Promise<void> {
  if (options.exempt || Object.keys(fileChanges).length === 0) return;
  const limits = options.limits ?? getLedgerLimits(owner);
  const outcomes = await Promise.allSettled([
    checkDirectiveLimitForFileChanges(
      client,
      owner,
      repoName,
      fileChanges,
      limits.then((each) => each.maxDirectives),
    ),
    checkLedgerSizeForFileChanges(
      client as GiteaTreeClient,
      owner,
      repoName,
      fileChanges,
      limits.then((each) => each.maxRepoSizeKb),
    ),
  ]);
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") throw outcome.reason;
  }
}
