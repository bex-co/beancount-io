import { fetchLedgerSize, type FavaApiClient } from "@/foundation/fava";
import type { LedgerLimits } from "@/features/ledger/operations/ledger-limits-lookup";
import type { MergeCommits } from "./directive-limit-gate";

const KB = 1024;

/**
 * What the merge check concluded about a ledger's size. `unknown` is the
 * fail-open answer: callers treat it as "allow".
 */
export type LedgerSizeVerdict =
  | {
      decision: "over" | "under";
      /** The merged ledger's projected bytes. */
      bytes: number;
      /** The ledger's bytes now. */
      currentBytes: number;
      limitKb: number;
    }
  | { decision: "unlimited" }
  | { decision: "unknown"; reason: string };

const describe = (err: unknown) => {
  const e = err as { message?: string; status?: number };
  const message = e?.message ?? String(err);
  return e?.status ? `${message} (${e.status})` : message;
};

/**
 * Would merging this pull request take the ledger past its owner's size limit
 * (w7/m10)? Asked the way the ledger service asks for every app write, and the
 * way `evaluateMergeDirectiveLimit` asks for entries: the merged `main` is
 * HEAD plus what the branch added since it left the base (`head − mergeBase`),
 * and only a merge that ends above the limit **and** larger than the ledger is
 * now is refused. Every failure is `unknown`, which means allow.
 *
 * `limits` is the merge's one ledger-limits lookup, shared with the directive
 * check.
 */
export async function evaluateMergeLedgerSize(
  ledgerClient: FavaApiClient,
  limits: Promise<LedgerLimits>,
  owner: string,
  repo: string,
  commits: MergeCommits,
): Promise<LedgerSizeVerdict> {
  let limitKb: number;
  try {
    ({ maxRepoSizeKb: limitKb } = await limits);
  } catch (err) {
    return { decision: "unknown", reason: `limit: ${describe(err)}` };
  }
  if (limitKb < 0) return { decision: "unlimited" };

  let current: number;
  let head: number;
  let mergeBase: number;
  try {
    const [now, atHead, atBase] = await Promise.all([
      fetchLedgerSize(ledgerClient, owner, repo),
      fetchLedgerSize(ledgerClient, owner, repo, commits.head),
      fetchLedgerSize(ledgerClient, owner, repo, commits.mergeBase),
    ]);
    if (!now.sha) return { decision: "unknown", reason: "size: no HEAD" };
    [current, head, mergeBase] = [now.bytes, atHead.bytes, atBase.bytes];
  } catch (err) {
    return { decision: "unknown", reason: `size: ${describe(err)}` };
  }

  const bytes = current + head - mergeBase;
  return {
    decision: bytes > limitKb * KB && bytes > current ? "over" : "under",
    bytes,
    currentBytes: current,
    limitKb,
  };
}

/** "100 MB", "1 GB", "99.8 MB": the units the plans state the limit in. */
function formatLedgerBytes(bytes: number): string {
  const [unit, per] = bytes >= KB ** 3 ? ["GB", KB ** 3] : ["MB", KB ** 2];
  return `${(bytes / per).toLocaleString("en-US", { maximumFractionDigits: 1 })} ${unit}`;
}

/**
 * What a merge refused by the size limit says, on every surface. Only the last
 * sentence speaks of a plan, so MCP, which drops plan wording (ADR 019), keeps
 * the sizes and the way to merge.
 */
export function ledgerSizeMergeRefusal(
  bytes: number,
  currentBytes: number,
  limitKb: number,
): string {
  return (
    `Merging this pull request would bring the ledger to ${formatLedgerBytes(bytes)} ` +
    `(it is ${formatLedgerBytes(currentBytes)} now), over its ${formatLedgerBytes(limitKb * KB)} size limit. ` +
    "Remove files from the pull request, or delete files or entries from the ledger, to merge it. " +
    "A higher plan on the ledger owner's account raises the limit."
  );
}
