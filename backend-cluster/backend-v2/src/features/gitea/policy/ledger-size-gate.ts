import {
  fetchLedgerSize,
  formatLedgerBytes,
  KB,
  type FavaApiClient,
} from "@/foundation/fava";
import type { LedgerLimits } from "@/features/ledger/operations/ledger-limits-lookup";
import {
  describeFailure,
  projectMerge,
  readLimit,
  type LimitShortCircuit,
  type MergeCommits,
} from "./directive-limit-gate";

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
  | LimitShortCircuit;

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
  const limitKb = await readLimit(limits, "maxRepoSizeKb");
  if (typeof limitKb !== "number") return limitKb;

  let current: number;
  let projected: number;
  try {
    ({ current, projected } = await projectMerge(async (ref) => {
      const { bytes, sha } = await fetchLedgerSize(
        ledgerClient,
        owner,
        repo,
        ref,
      );
      if (!ref && !sha) throw new Error("no HEAD");
      return bytes;
    }, commits));
  } catch (err) {
    return { decision: "unknown", reason: `size: ${describeFailure(err)}` };
  }

  return {
    decision:
      projected > limitKb * KB && projected > current ? "over" : "under",
    bytes: projected,
    currentBytes: current,
    limitKb,
  };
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
