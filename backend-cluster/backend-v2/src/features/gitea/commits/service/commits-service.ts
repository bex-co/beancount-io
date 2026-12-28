import {
  BRANCH_NOT_FOUND_HINT,
  COMMIT_NOT_FOUND_HINT,
} from "@/shared/errors/lookup-hints";
import type { IGiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import type { Api as GiteaApi } from "@/features/gitea/client/gitea-api";
import { assertHostPage, HOST_PAGE_MAX } from "@/shared/host-page";
import { assertCommitRef } from "@/shared/commit-ref";
import { parseLedgerId } from "@/shared/str";
import { logger } from "@/shared/logger";
import type { Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  anonymousPrincipal,
  ledgerResource,
  type IAuthorizationService,
} from "@/server/api/authorization";
import {
  BadUserInputError,
  DomainError,
  InternalServerError,
  NotFoundError,
} from "@/shared/errors";

/**
 * Gitea's commits?sha= list endpoint may return 404/422, an empty 200, or
 * (historically) 500 for an unknown revision. Map only absence-shaped failures
 * to NotFound — leave auth, rate-limit, and genuine outages alone.
 */
export function isMissingCommitLookupError(error: unknown): boolean {
  if (!(error instanceof Response)) return false;
  if (error.status === 404 || error.status === 422) return true;
  if (error.status !== 500) return false;
  const apiError = (error as Response & { error?: { message?: string } }).error;
  const message =
    `${apiError?.message ?? ""} ${error.statusText ?? ""}`.toLowerCase();
  return (
    message.includes("not found") ||
    message.includes("does not exist") ||
    message.includes("no such") ||
    message.includes("no commit") ||
    message.includes("unknown revision")
  );
}

/**
 * The commit `sha` names (a sha, an abbreviated sha or a branch) with its
 * changed files, or `NotFound`. The one place the "which failures mean the
 * commit does not exist" rule is applied to a single-commit lookup, shared by
 * the commit read and the revert (w23-routine/m42). Its `files` come in
 * Gitea's order, which changes between reads: order them with `byGitPath`.
 */
export async function findCommit(
  client: GiteaApi<unknown>,
  owner: string,
  repo: string,
  sha: string,
  { stat }: { stat: boolean },
) {
  assertCommitRef(sha, "sha");
  // Gitea treats an empty `sha` query parameter as default-branch HEAD rather
  // than refusing it (w31-routine/034).
  if (sha.trim() === "") {
    throw new BadUserInputError(
      "sha is required",
      "sha",
      COMMIT_NOT_FOUND_HINT,
    );
  }
  let commit;
  try {
    const listed = await client.repos.repoGetAllCommits(
      owner,
      repo,
      { sha, limit: 1, files: true, stat },
      { format: "json" },
    );
    commit = listed.data[0];
  } catch (error) {
    if (!isMissingCommitLookupError(error)) throw error;
  }
  if (!commit) throw new NotFoundError("Commit", sha, COMMIT_NOT_FOUND_HINT);
  return commit;
}

/**
 * Strips commit metadata from a git patch to extract only the unified diff.
 *
 * Gitea's repoDownloadCommitDiffOrPatch returns full patch format:
 * - commit SHA
 * - Author/Date metadata
 * - Commit message
 * - Actual diff content
 *
 * This function extracts only the diff content starting from "diff --git".
 *
 * @param gitPatch - Full git patch string from Gitea
 * @returns Clean unified diff starting with "diff --git"
 */
export function stripCommitMetadata(gitPatch: string): string {
  if (!gitPatch || gitPatch.trim() === "") {
    return "";
  }

  // Find the first "diff --git" line which marks the start of actual diff content
  const diffStartIndex = gitPatch.indexOf("diff --git");

  if (diffStartIndex === -1) {
    // No diff content found, return empty string
    logger.warn(
      "No 'diff --git' marker found in git patch, returning empty diff",
    );
    return "";
  }

  // Extract everything from "diff --git" onwards
  return gitPatch.substring(diffStartIndex);
}

export type CommitFileStatus = "added" | "removed" | "modified" | "renamed";

export interface CommitFileStats {
  additions: number;
  deletions: number;
  status: CommitFileStatus;
  /** The path before a rename; null otherwise. */
  previousFilename: string | null;
}

/** A path as git writes it in C-style quotes, from its opening `"`. */
const QUOTED_PATH = /^"(?:[^"\\]|\\.)*"/su;

/** Git's single-letter escapes in a quoted path (quote.c's `cq_lookup`). */
const C_ESCAPES: Record<string, number> = {
  a: 0x07,
  b: 0x08,
  t: 0x09,
  n: 0x0a,
  v: 0x0b,
  f: 0x0c,
  r: 0x0d,
  '"': 0x22,
  "\\": 0x5c,
};

/**
 * A path as it is named in the repository. Git writes a path in C-style
 * quotes when it holds `"`, `\` or a control character, even with
 * `core.quotePath=false`, and with that setting on, any non-ASCII byte too:
 * `"qa-c\"x.bean"`, `"qa-\tt.bean"`, `"qa-caf\303\251.bean"`. The escapes
 * and the octal bytes together spell UTF-8 (w31-routine/423).
 */
function unquoteGitPath(path: string): string {
  if (QUOTED_PATH.exec(path)?.[0] !== path) return path;
  const bytes: number[] = [];
  for (const [, octal, escaped, plain] of path
    .slice(1, -1)
    .matchAll(/\\([0-7]{3})|\\([abtnvfr"\\])|([^\\]+|\\)/gu)) {
    if (octal) bytes.push(parseInt(octal, 8));
    else if (escaped) bytes.push(C_ESCAPES[escaped]);
    else bytes.push(...Buffer.from(plain, "utf8"));
  }
  return Buffer.from(bytes).toString("utf8");
}

/**
 * The new path of a `diff --git a/<p> b/<p>` header. Git quotes each side on
 * its own, and an unquoted path never holds a `"`, so the first `"` opens a
 * quoted side (w31-routine/423).
 */
function headerPath(line: string): string {
  const sides = line.slice("diff --git ".length);
  const quote = sides.indexOf('"');
  if (quote !== -1) {
    const newSide =
      quote > 0
        ? sides.slice(quote)
        : sides.slice((QUOTED_PATH.exec(sides)?.[0].length ?? 0) + 1);
    return unquoteGitPath(newSide).replace(/^b\//, "");
  }
  // Unquoted sides that agree split at the midpoint, spaces and all.
  const rest = sides.slice("a/".length);
  const half = (rest.length - 3) / 2;
  if (Number.isInteger(half) && rest.slice(half, half + 3) === " b/") {
    const path = rest.slice(0, half);
    if (rest.slice(half + 3) === path) return path;
  }
  // A rename's sides differ; its `rename to` line names the new path.
  return line.match(/ b\/(.+)$/)?.[1] ?? "";
}

/**
 * Parses a unified diff to extract per-file statistics and what happened to
 * each file. The extended headers say so even for an empty file, whose diff
 * has no hunk at all: `new file mode`, `deleted file mode`, and a rename's
 * `rename from` / `rename to` pair (w21/132).
 *
 * @param diff - Unified diff string (output from git diff)
 * @returns Map of (new) filename to its stats, status and previous name
 */
export function parseFileStatsFromDiff(
  diff: string,
): Map<string, CommitFileStats> {
  const fileStats = new Map<string, CommitFileStats>();

  if (!diff || diff.trim() === "") {
    return fileStats;
  }

  let current: CommitFileStats | null = null;
  let currentFile = "";
  let inHunk = false;

  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      currentFile = headerPath(line);
      current = {
        additions: 0,
        deletions: 0,
        status: "modified",
        previousFilename: null,
      };
      fileStats.set(currentFile, current);
      inHunk = false;
    } else if (!current) {
      continue;
    } else if (!inHunk) {
      if (line.startsWith("@@")) inHunk = true;
      else if (line.startsWith("new file mode")) current.status = "added";
      else if (line.startsWith("deleted file mode")) current.status = "removed";
      else if (line.startsWith("rename from ")) {
        current.status = "renamed";
        current.previousFilename = unquoteGitPath(
          line.slice("rename from ".length),
        );
      } else if (line.startsWith("rename to ")) {
        fileStats.delete(currentFile);
        currentFile = unquoteGitPath(line.slice("rename to ".length));
        fileStats.set(currentFile, current);
      }
    } else if (line.startsWith("+")) {
      current.additions += 1;
    } else if (line.startsWith("-")) {
      current.deletions += 1;
    }
  }

  return fileStats;
}

/**
 * Git's order for a commit's paths: byte by byte, as `git show --name-status`
 * and the `diff --git` headers list them, a rename at its new path. Gitea's
 * commit API builds its file list by ranging over a Go map of status groups,
 * so a commit that mixes statuses listed its files in a different order from
 * one identical read to the next (w31-routine/425).
 */
export function byGitPath(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

/**
 * A commit's files as one row per file, in git's order (`byGitPath`). Gitea
 * lists a rename as the removed old path plus the added new one, each with no
 * line counts; the diff names the rename, so the two collapse into a single
 * "renamed" row (w21/132).
 */
export function commitFileChanges(
  files: readonly { filename?: string; status?: string }[],
  diffStats: Map<string, CommitFileStats>,
) {
  const renamedFrom = new Set(
    [...diffStats.values()].flatMap((stats) =>
      stats.previousFilename ? [stats.previousFilename] : [],
    ),
  );
  return files
    .flatMap((f) => {
      const filename = f.filename || "";
      const stats = diffStats.get(filename);
      if (!stats && renamedFrom.has(filename)) return [];
      return [
        {
          filename,
          additions: stats?.additions ?? 0,
          deletions: stats?.deletions ?? 0,
          status: stats?.status ?? giteaFileStatus(f.status),
          previousFilename: stats?.previousFilename ?? null,
        },
      ];
    })
    .sort((a, b) => byGitPath(a.filename, b.filename));
}

function giteaFileStatus(status: string | undefined): CommitFileStatus {
  switch (status) {
    case "added":
    case "removed":
    case "renamed":
      return status;
    case "deleted":
      return "removed";
    default:
      return "modified";
  }
}

/** A commit's author or committer, as the service reads it from Gitea. */
interface CommitAuthor {
  name: string;
  email: string;
  date: string;
}

interface CommitFileChange {
  filename: string;
  additions: number;
  deletions: number;
  status: string;
  previousFilename: string | null;
}

interface CommitStats {
  additions: number;
  deletions: number;
  total: number;
}

export interface CommitListItem {
  sha: string;
  message: string;
  author: CommitAuthor;
  committer?: CommitAuthor;
  shortSha?: string;
}

export interface CommitDetails {
  sha: string;
  message: string;
  author: CommitAuthor;
  committer?: CommitAuthor;
  files: CommitFileChange[];
  stats: CommitStats;
  diff?: string;
  parents?: string[];
}

export interface ListCommitsInput {
  identity?: Identity;
  ledgerId: string;
  branch?: string;
  page?: number;
  limit?: number;
}

export interface GetCommitDetailsInput {
  identity?: Identity;
  ledgerId: string;
  sha: string;
}

export interface ICommitsService {
  listCommits(input: ListCommitsInput): Promise<CommitListItem[]>;
  getCommitDetails(input: GetCommitDetailsInput): Promise<CommitDetails>;
}

/**
 * The most commits one page may hold. Gitea caps its commit pages at 50 without
 * saying so, so a larger `limit` was answered with 50 and a client treating a
 * short page as the end stopped early (w21/314). It is refused here instead, on
 * REST, GraphQL and MCP alike, and published in each surface's schema.
 */
export const MAX_COMMITS_PAGE_SIZE = HOST_PAGE_MAX;

export class CommitsService implements ICommitsService {
  constructor(
    private readonly giteaClientFactory: IGiteaClientFactory,
    private readonly authorization: IAuthorizationService,
  ) {}

  async listCommits({
    identity,
    ledgerId,
    branch = "main",
    page = 1,
    limit = 30,
  }: ListCommitsInput): Promise<CommitListItem[]> {
    // Gitea answers an out-of-range page or limit with its own defaults, so
    // `limit=-1` and `page=0` returned a full first page as if they had been
    // honoured. Checked here because GraphQL's Int arguments arrive unchecked.
    assertHostPage(page, limit);
    assertCommitRef(branch, "branch");
    // Gitea treats an empty `sha` query parameter as the default branch rather
    // than refusing it, and tab-only strings bypass assertCommitRef (w31-routine/047).
    if (branch.trim() === "") {
      throw new BadUserInputError(
        "branch must not be empty",
        "branch",
        BRANCH_NOT_FOUND_HINT,
      );
    }
    await this.authorization.authorizeOrThrow({
      principal: identity ?? anonymousPrincipal(),
      action: AUTHORIZATION_ACTIONS.LEDGER_REPOSITORY_READ,
      resource: ledgerResource(ledgerId),
    });
    // Gitea computes the offset as (page - 1) * limit in int32: one past
    // 2,147,483,647 overflows and the hop answers 500 (w23-routine/102). No
    // repository holds that many commits, so the request is past the end —
    // answer the empty page the sibling paginations return instead of
    // hopping. Positioned after authorization so an absurd page from a
    // caller without read access is still refused as forbidden.
    if ((page - 1) * limit > 2147483647) {
      return [];
    }
    const userId = identity?.userId;
    const { ledgerOwner: owner, ledgerName: repo } = parseLedgerId(ledgerId);
    try {
      const client = userId
        ? await this.giteaClientFactory.getUserApiClient(userId)
        : this.giteaClientFactory.getAnonymousApiClient();

      const response = await client.repos.repoGetAllCommits(
        owner,
        repo,
        {
          sha: branch,
          page,
          limit,
          // Only sha, message, author and committer are read: Gitea's stat,
          // verification and file lists are extra work per commit.
          stat: false,
          verification: false,
          files: false,
        },
        { format: "json" },
      );

      if (!response.data || response.data.length === 0) {
        logger.warn("No commits returned from Gitea API", {
          owner,
          repo,
          branch,
        });
        return [];
      }

      return response.data.map((commit) => ({
        sha: commit.sha || "",
        message: commit.commit?.message || "",
        author: {
          name: commit.commit?.author?.name || "",
          email: commit.commit?.author?.email || "",
          date: commit.commit?.author?.date || "",
        },
        committer: commit.commit?.committer
          ? {
              name: commit.commit.committer.name || "",
              email: commit.commit.committer.email || "",
              date: commit.commit.committer.date || "",
            }
          : undefined,
        shortSha: commit.sha?.substring(0, 7),
      }));
    } catch (error) {
      if (error instanceof DomainError) throw error;
      // The generated client throws the `Response` itself, so stringifying it
      // told the caller "[object Response]". A revision Gitea does not know is
      // the caller's branch name, not a server fault.
      if (isMissingCommitLookupError(error)) {
        throw new NotFoundError("Branch", branch, BRANCH_NOT_FOUND_HINT);
      }
      logger.error("Error fetching commits from Gitea", {
        owner,
        repo,
        branch,
        error: error instanceof Error ? error.message : String(error),
        status: error instanceof Response ? error.status : undefined,
      });
      throw new InternalServerError(
        "Failed to fetch commits from Gitea",
        error instanceof Error ? error : undefined,
      );
    }
  }

  async getCommitDetails({
    identity,
    ledgerId,
    sha,
  }: GetCommitDetailsInput): Promise<CommitDetails> {
    await this.authorization.authorizeOrThrow({
      principal: identity ?? anonymousPrincipal(),
      action: AUTHORIZATION_ACTIONS.LEDGER_REPOSITORY_READ,
      resource: ledgerResource(ledgerId),
    });
    const userId = identity?.userId;
    const { ledgerOwner: owner, ledgerName: repo } = parseLedgerId(ledgerId);
    try {
      const client = userId
        ? await this.giteaClientFactory.getUserApiClient(userId)
        : this.giteaClientFactory.getAnonymousApiClient();

      const commit = await findCommit(client, owner, repo, sha, {
        stat: true,
      });

      // Get unified diff using the git commits diff endpoint, for the commit
      // the lookup resolved rather than the caller's text (which may be a ref).
      let diff = "";
      try {
        const diffResponse = await client.repos.repoDownloadCommitDiffOrPatch(
          owner,
          repo,
          commit.sha ?? sha,
          "diff",
          { format: "text" },
        );

        // Strip commit metadata to get clean unified diff
        const rawDiff = diffResponse.data as string;
        diff = stripCommitMetadata(rawDiff);

        logger.debug("Fetched and cleaned commit diff", {
          owner,
          repo,
          sha,
          rawLength: rawDiff.length,
          cleanedLength: diff.length,
        });
      } catch (error) {
        logger.error("Failed to fetch commit diff", {
          owner,
          repo,
          sha,
          error: error instanceof Error ? error.message : String(error),
        });
        // Keep diff as empty string, don't throw - diff is optional
      }

      const parents = commit.parents || [];

      // Parse diff to extract per-file statistics
      const diffStats = parseFileStatsFromDiff(diff);

      return {
        sha: commit.sha || "",
        message: commit.commit?.message || "",
        author: {
          name: commit.commit?.author?.name || "",
          email: commit.commit?.author?.email || "",
          date: commit.commit?.author?.date || "",
        },
        committer: commit.commit?.committer
          ? {
              name: commit.commit.committer.name || "",
              email: commit.commit.committer.email || "",
              date: commit.commit.committer.date || "",
            }
          : undefined,
        files: commitFileChanges(commit.files || [], diffStats),
        stats: {
          additions: commit.stats?.additions || 0,
          deletions: commit.stats?.deletions || 0,
          total: commit.stats?.total || 0,
        },
        diff,
        parents: parents.map((p) => p.sha || ""),
      };
    } catch (error) {
      if (error instanceof DomainError) throw error;
      if (isMissingCommitLookupError(error)) {
        throw new NotFoundError("Commit", sha, COMMIT_NOT_FOUND_HINT);
      }
      logger.error("Error fetching commit details from Gitea", {
        owner,
        repo,
        sha,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new InternalServerError(
        "Failed to fetch commit details from Gitea",
        error instanceof Error ? error : undefined,
      );
    }
  }
}
