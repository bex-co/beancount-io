import {
  resolveHeadShaCoalesced,
  type GiteaCommitClient,
} from "@/foundation/clients/load-cached-ledger-file-map";
import {
  listAllTreeEntries,
  type GiteaReposContentClient,
} from "@/foundation/rustledger/file-map-loader";
import { DomainError, ErrorCategory } from "@/shared/errors";
import { logger } from "@/shared/logger";

const log = logger.child({ module: "ledger-size" });

const KB = 1024;

/** The slice of the Gitea client a measurement reads. */
export interface GiteaTreeClient {
  repos: GiteaCommitClient["repos"] & Pick<GiteaReposContentClient, "getTree">;
}

/**
 * The size of every blob in a commit's tree, by repo-relative path. Past the
 * listing's page bound (100,000 files) the measure is unknown and the check
 * fails open.
 */
async function blobSizes(
  client: GiteaTreeClient,
  owner: string,
  repo: string,
  sha: string,
): Promise<Map<string, number>> {
  const { entries } = await listAllTreeEntries(client, owner, repo, sha);
  const sizes = new Map<string, number>();
  for (const { path, type, size } of entries) {
    if (type !== "blob") continue;
    if (!path || !Number.isSafeInteger(size) || (size as number) < 0) {
      throw new Error("Gitea returned an invalid tree blob");
    }
    sizes.set(path, size as number);
  }
  return sizes;
}

const total = (sizes: Map<string, number>) =>
  [...sizes.values()].reduce((sum, size) => sum + size, 0);

export interface LedgerSize {
  /** Uncompressed bytes of every blob in the tree: ledger files and documents. */
  bytes: number;
  /** The commit measured; null when the repository has no commits. */
  sha: string | null;
}

/**
 * How large a ledger is, as its plan's size limit measures it: the sum of
 * every blob in the tree of HEAD (`main`), or of commit `ref`. Reads through
 * the caller's own Gitea client, so Gitea checks their access.
 */
export async function measureLedgerSize(
  client: GiteaTreeClient,
  owner: string,
  repo: string,
  ref?: string,
): Promise<LedgerSize> {
  const sha = ref ?? (await resolveHeadShaCoalesced(client, owner, repo));
  if (!sha) return { bytes: 0, sha: null };
  return { bytes: total(await blobSizes(client, owner, repo, sha)), sha };
}

const MB = KB * KB;
const GB = MB * KB;

/** "100 MB", "1 GB", "99.8 MB": how a plan and its ledgers are measured. */
function formatBytes(bytes: number): string {
  const [unit, per] = bytes >= GB ? ["GB", GB] : ["MB", MB];
  return `${(bytes / per).toLocaleString("en-US", { maximumFractionDigits: 1 })} ${unit}`;
}

/**
 * 403 `repo_size_limit_exceeded`: the code the pre-receive hook this replaces
 * used, which backend-v2 maps to `RESOURCE_LIMIT_REACHED` with
 * `limitOwner: LEDGER_OWNER`. `details` are KB, as the plan states its limit.
 *
 * The message names no buyer: this service cannot tell whether the owner or a
 * collaborator asked (ADR 001 D13), so it says whose account a higher plan
 * goes on. Only its last sentence speaks of a plan, so MCP, which drops plan
 * wording (ADR 019), keeps the sizes and the way to free space.
 */
class LedgerSizeLimitExceededError extends DomainError {
  constructor(limitKb: number, currentBytes: number, projectedBytes: number) {
    super(
      ErrorCategory.RESOURCE_LIMIT_REACHED,
      `This change would bring the ledger to ${formatBytes(projectedBytes)} ` +
        `(it is ${formatBytes(currentBytes)} now), over its ` +
        `${formatBytes(limitKb * KB)} size limit. ` +
        "Deleting files or entries frees space and always works. " +
        "A higher plan on the ledger owner's account raises the limit.",
      {
        code: "repo_size_limit_exceeded",
        details: {
          limit: limitKb,
          current: Math.ceil(projectedBytes / KB),
          before: Math.ceil(currentBytes / KB),
        },
      },
      403,
    );
  }
}

/**
 * The size check for the app-mediated write paths, run beside the directive
 * check by `checkLedgerLimitsForFileChanges`.
 *
 * Refuses a write that would leave the ledger above its owner's
 * `maxRepoSizeKb` **and** larger than it is, so a write that crosses the limit
 * and one that grows a ledger already over it are refused, while a deletion or
 * any write that does not grow the ledger always lands: the owner's rule for a
 * limit enforced at once on ledgers that may already be over it.
 *
 * The projection takes each changed path's committed blob out and its new
 * bytes in; a deletion (null) only takes out.
 *
 * **Fails open** on an unknown limit and on any tree error, for the same
 * reasons as the directive check.
 */
export async function checkLedgerSizeForFileChanges(
  client: GiteaTreeClient,
  owner: string,
  repoName: string,
  fileChanges: Record<string, string | null>,
  /** The owner's `maxRepoSizeKb`, from the write's one limits lookup. */
  maxRepoSizeKb: Promise<number | null>,
): Promise<void> {
  const changes = Object.entries(fileChanges);

  let limitKb: number | null;
  let currentBytes: number;
  let projectedBytes: number;
  try {
    limitKb = await maxRepoSizeKb;
    if (limitKb === null || limitKb < 0) return;
    const sha = await resolveHeadShaCoalesced(client, owner, repoName);
    if (!sha) return;
    const sizes = await blobSizes(client, owner, repoName, sha);
    currentBytes = total(sizes);
    projectedBytes = changes.reduce(
      (bytes, [path, content]) =>
        bytes -
        (sizes.get(path) ?? 0) +
        (content === null ? 0 : Buffer.byteLength(content, "base64")),
      currentBytes,
    );
  } catch (err) {
    log.warn("ledger size pre-check failed open", { owner, repoName, err });
    return;
  }

  if (projectedBytes > limitKb * KB && projectedBytes > currentBytes) {
    throw new LedgerSizeLimitExceededError(
      limitKb,
      currentBytes,
      projectedBytes,
    );
  }
}
