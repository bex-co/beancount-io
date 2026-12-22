import type { Api as GiteaApi } from "@/features/gitea/client/gitea-api";
import {
  loadCachedFileMapForRepo,
  resolveHeadShaCoalesced,
  type GiteaCommitClient,
} from "@/foundation/clients/load-cached-ledger-file-map";
import { getCacheHelper } from "@/foundation/clients/build-cache";
import {
  BEAN_FILE_RE,
  collectSourceFiles,
  countLedgerDirectives,
  fetchProjectedIncludes,
} from "@/foundation/rustledger";
import {
  decodeIncludableText,
  decodeProjectedText,
} from "@/features/gitea/utils/gitea-file-content";
import { DomainError, ErrorCategory } from "@/shared/errors";
import { logger } from "@/shared/logger";

const log = logger.child({ module: "directive-limit" });

/**
 * Python `DirectiveLimitExceededError` → 403 `directive_limit_exceeded`.
 */
class DirectiveLimitExceededError extends DomainError {
  constructor(limit: number, currentEstimate: number) {
    super(
      ErrorCategory.RESOURCE_LIMIT_REACHED,
      `This ledger has reached its free-tier limit of ${limit} directives ` +
        `(this change would bring it to approximately ${currentEstimate}). ` +
        "Deleting entries still works and is how to get back under the limit; " +
        "upgrading removes it entirely.",
      {
        code: "directive_limit_exceeded",
        details: { limit, current: currentEstimate },
      },
      403,
    );
  }
}

async function countMap(files: Record<string, string>): Promise<number> {
  if (!files["main.bean"]) return 0;
  return countLedgerDirectives(files, "main.bean");
}

interface CommittedLedger {
  files: Record<string, string>;
  repoPaths: readonly string[];
  /** What the files were read at, for reading more of the same snapshot. */
  ref: string;
  sha: string | null;
}

/**
 * The committed file map at HEAD, or at `ref` when given. Committed files only:
 * managed price feeds are virtual, not the customer's directives (ADR 015
 * section 9), so a feed can never push a ledger over its tier limit, and a
 * count never triggers a feed fetch.
 */
async function loadCommitted(
  client: GiteaApi<unknown> | GiteaCommitClient,
  owner: string,
  repoName: string,
  ref?: string,
): Promise<CommittedLedger> {
  const commitClient = client as unknown as GiteaCommitClient;
  const cacheHelper = getCacheHelper();
  if (ref) {
    // The loader looks the pinned commit up with the caller's client before
    // its cache, which is their access check; HEAD plays no part.
    const loaded = await loadCachedFileMapForRepo(
      commitClient,
      cacheHelper,
      owner,
      repoName,
      { committedOnly: true, ref },
    );
    return { ...loaded, sha: ref };
  }
  // One Gitea round trip: both resolve HEAD through the same coalesced call.
  const [head, loaded] = await Promise.all([
    resolveHeadShaCoalesced(commitClient, owner, repoName),
    loadCachedFileMapForRepo(commitClient, cacheHelper, owner, repoName, {
      committedOnly: true,
    }),
  ]);
  return { ...loaded, sha: head ?? null };
}

export interface DirectiveCount {
  count: number;
  /** The commit the count was computed from; null if the repo has no commits. */
  sha: string | null;
}

/**
 * How many directives a ledger currently holds, or held at commit `ref`.
 *
 * Deliberately the same counter the app write path and the dashboard use —
 * `loadCachedFileMapForRepo` follows `include` into multi-file ledgers, which a
 * cheaper scan of the root file would miss, and a second implementation would
 * eventually disagree with this one about what counts as a directive.
 *
 * Reads through the caller's own Gitea client, so repository access is checked
 * by Gitea rather than reimplemented here.
 */
export async function countDirectivesForRepo(
  client: GiteaApi<unknown>,
  owner: string,
  repoName: string,
  ref?: string,
): Promise<DirectiveCount> {
  const { files, sha } = await loadCommitted(client, owner, repoName, ref);
  return { count: await countMap(files), sha };
}

/**
 * The directive-limit check for the app-mediated write paths (Python
 * `check_directive_limit_for_file_changes_or_raise`), run by
 * `checkLedgerLimitsForFileChanges` beside the size check.
 *
 * Throws when the change would leave the ledger over the limit **and** makes it
 * bigger — so it refuses a write that crosses the threshold as well as one that
 * grows an already-over ledger, and never refuses a shrinking write.
 *
 * **FAIL OPEN on every error path.** Failing closed would lock the write and
 * the push at the same moment — and because a parse failure is itself one of the
 * error paths, a user whose ledger has a syntax error could not even fix it.
 * The cost of failing open is a few extra directives during an outage, which the
 * next write catches.
 *
 * `fileChanges` maps repo-relative path → proposed new BASE64 content, or
 * null for a deletion. The engine counts what `main.bean` reaches in the
 * ledger the write leaves, as the load after the commit would: a file of any
 * extension counts once an include reaches it, and never before.
 */
export async function checkDirectiveLimitForFileChanges(
  client: GiteaApi<unknown> | GiteaCommitClient,
  owner: string,
  repoName: string,
  fileChanges: Record<string, string | null>,
  /** The owner's `maxDirectives`, from the write's one limits lookup. */
  maxDirectives: Promise<number | null>,
): Promise<void> {
  let limit: number | null;
  let currentTotal: number;
  let projectedTotal: number;
  try {
    limit = await maxDirectives;
    if (limit === null || limit < 0) return;

    const written: Record<string, string> = Object.create(null);
    // Deleted, or no longer text: either way the path holds no directives.
    const emptied = new Set<string>();
    for (const [path, newBase64] of Object.entries(fileChanges)) {
      const text =
        newBase64 === null
          ? undefined
          : BEAN_FILE_RE.test(path)
            ? decodeProjectedText(newBase64)
            : decodeIncludableText(newBase64);
      if (text === undefined) emptied.add(path);
      else written[path] = text;
    }
    // Only written text can add directives; a deletion or a receipt cannot.
    const writtenPaths = Object.keys(written);
    if (writtenPaths.length === 0) return;

    const { files, repoPaths, ref } = await loadCommitted(
      client,
      owner,
      repoName,
    );
    const projected = { ...files, ...written };
    for (const path of emptied) delete projected[path];
    // A note or a bank export nothing includes changes no count.
    if (!writtenPaths.some((path) => BEAN_FILE_RE.test(path))) {
      const reached = new Set(collectSourceFiles(projected, "main.bean"));
      if (!writtenPaths.some((path) => reached.has(path))) return;
    }
    projectedTotal = await countMap(
      await fetchProjectedIncludes(
        client as unknown as GiteaCommitClient,
        owner,
        repoName,
        {
          files: projected,
          repoPaths,
          ref,
          written: new Set(writtenPaths),
          deleted: emptied,
        },
      ),
    );
    // A write that stays within the limit is allowed whatever the ledger holds
    // now, so only a write past it pays for the current count.
    if (projectedTotal <= limit) return;
    currentTotal = await countMap(files);
  } catch (err) {
    log.warn("directive-limit pre-check failed open", { owner, repoName, err });
    return;
  }

  if (projectedTotal > currentTotal) {
    throw new DirectiveLimitExceededError(limit, projectedTotal);
  }
}
