import { BadUserInputError, ConflictError, DomainError } from "@/shared/errors";
import { toSafeRepoUrlPath } from "@/shared/safe-repo-path";
import { commitShaOf } from "@/features/gitea/utils/commit-sha";
import { inCommitTurn, ledgerHead } from "@/features/gitea/utils/commit-turn";
import { logger } from "@/shared/logger";
import {
  giteaErrorStatus,
  isGiteaAnswerLost,
  isGiteaNotFound,
  isGiteaWriteConflict,
} from "@/features/gitea/utils/gitea-error";
import {
  judgeFailedWrite,
  logUnclassifiedWriteFailure,
  type FailedWriteVerdict,
} from "@/features/gitea/utils/failed-write-probe";
import {
  readGiteaFileText,
  UndecodableTextError,
} from "@/features/gitea/utils/gitea-file-content";
import { giteaWriteErrorFromCause } from "@/features/ledger/utils/operation-not-allowed-from-cause";
import {
  checkLedgerLimitsForFileChanges,
  type LedgerLimitOptions,
} from "@/core/ledger-limits";
import { getLedgerLimits } from "@/core/backend-v2-limits";
import type { GiteaTreeClient } from "@/core/ledger-size";

const log = logger.child({ module: "commit-ledger-files" });

/**
 * Transform a file's CURRENT content (or `null` when the file does not yet
 * exist) into its new content. Called with the FRESH content read immediately
 * before the commit, so a read-modify-write is computed against the same
 * snapshot whose blob SHA guards the write — and re-runs on each retry.
 */
export type LedgerFileTransform = (
  currentContent: string | null,
) => string | Promise<string>;

/**
 * A file to CREATE whose content is already base64-encoded (e.g. a binary
 * receipt). Included in the SAME commit as the text transforms so the write is
 * atomic — the binary and the ledger entries that reference it land together or
 * not at all (no orphaned attachment).
 */
export interface RawFileCreate {
  path: string;
  /** Already-base64-encoded content (passed through to Gitea verbatim). */
  contentBase64: string;
}

/** A single Gitea change-files operation. */
interface CommitOperation {
  operation: "create" | "update";
  path: string;
  content: string;
  sha?: string;
}

/**
 * The slice of the Gitea client this helper needs: file reads and the commit,
 * plus what the limit checks read (the committed file map and tree at HEAD).
 */
export interface GiteaFileCommitClient {
  repos: GiteaTreeClient["repos"] & {
    repoGetContents(
      owner: string,
      repo: string,
      filepath: string,
      query?: { ref?: string },
    ): Promise<{
      data: {
        content?: string | null;
        encoding?: string | null;
        sha?: string | null;
      };
    }>;
    repoGetRawFileOrLfs?(
      owner: string,
      repo: string,
      filepath: string,
      query?: { ref?: string },
      params?: { format?: "blob" },
    ): Promise<{ data: unknown }>;
    repoChangeFiles(
      owner: string,
      repo: string,
      body: { files: CommitOperation[]; message: string },
    ): Promise<unknown>;
  };
}

/** How many times to re-read + re-apply + re-commit on a CAS conflict. */
const MAX_ATTEMPTS = 5;

/**
 * Another write changed a file after the caller checked its write against
 * that file, so nothing was committed (w31-routine/131). Thrown only for a caller that
 * passes `checked`: it runs its whole write again on what landed, check
 * included, instead of the commit applying the change to content the check
 * never saw.
 */
export class LostWriteRaceError extends ConflictError {
  constructor(path: string) {
    super(
      "Ledger",
      `another write changed ${path} after this write was checked`,
    );
  }
}

// Status/message extraction for the client's Response-shaped rejections and
// the conflict taxonomy (`isGiteaWriteConflict`) are shared with the other
// Gitea-write paths — see `@/features/ledger/utils/gitea-error`.

/** U+FEFF, the byte-order mark a UTF-8 file may start with. */
const BOM = "\uFEFF";

/**
 * Read a file's current content + blob SHA, or `null` when it does not exist
 * (Gitea `404`). Content and SHA come from the SAME response, so the SHA the
 * commit sends is the SHA of the content the transform actually saw.
 */
async function readFileOrNull(
  client: GiteaFileCommitClient,
  owner: string,
  repo: string,
  path: string,
): Promise<{ content: string; sha: string; bom: boolean } | null> {
  try {
    // Transform keys can carry user-authored routing (bcio options) — guard
    // the URL splice like every other repoGetContents call.
    const res = await client.repos.repoGetContents(
      owner,
      repo,
      toSafeRepoUrlPath(path),
    );
    const sha = res.data.sha;
    if (!sha) return null;
    // Strictly: a lenient read turned each undecodable byte into U+FFFD and
    // the commit wrote that back (w21/691).
    const text = await readGiteaFileText(
      client.repos,
      owner,
      repo,
      toSafeRepoUrlPath(path),
      res.data,
      undefined,
      { rejectInvalidUtf8: true },
    ).catch((error: unknown) => {
      if (error instanceof UndecodableTextError) {
        throw new BadUserInputError(
          `${path} is not valid UTF-8 text, so changing it would replace the bytes that cannot be decoded; re-save it as UTF-8 first`,
        );
      }
      throw error;
    });
    // The ledger load decodes with `TextDecoder`, which drops a leading BOM,
    // while this read kept it. On the file's first line it hid the entry's date
    // from the block splitter, so an entry opened from the load could never be
    // found to save or delete (w21/368). Hand the transform the same text the
    // load saw; the BOM is written back, so the file keeps its bytes.
    const bom = text.startsWith(BOM);
    return { content: bom ? text.slice(BOM.length) : text, sha, bom };
  } catch (error) {
    if (isGiteaNotFound(error)) return null;
    if (error instanceof DomainError) throw error;
    throw giteaWriteErrorFromCause("read ledger file for commit", error);
  }
}

/**
 * Make one commit in its turn. One that failed is judged by what it left: a
 * commit that landed is done, never rewritten, and one that lost a race is the
 * caller's to run again.
 */
async function commitOnce(
  client: GiteaFileCommitClient,
  owner: string,
  repo: string,
  operations: CommitOperation[],
  message: string,
  attempt: number,
): Promise<FailedWriteVerdict> {
  const gitea = client as unknown as Parameters<typeof ledgerHead>[0];
  return inCommitTurn(owner, repo, async () => {
    const head = await ledgerHead(gitea, owner, repo);
    try {
      const response = await client.repos.repoChangeFiles(owner, repo, {
        files: operations,
        message,
      });
      // The sha of the commit this made (w23-routine/m42).
      return { outcome: "landed", commit: commitShaOf(response) };
    } catch (error) {
      if (isGiteaWriteConflict(error)) return { outcome: "lost-race" };
      // An unrecognized server error may be a lost race the classifier does
      // not know, or a commit that landed and lost its answer (w23-routine/072),
      // as is a connection that dropped with no answer (w23-routine/548).
      // Files that moved on do not show that this commit lost either: it may
      // lie under the one that moved them, and the retry would make the change
      // a second time (w23-routine/549).
      const verdict: FailedWriteVerdict =
        isGiteaAnswerLost(error) || (giteaErrorStatus(error) ?? 0) >= 500
          ? await judgeFailedWrite(
              gitea,
              owner,
              repo,
              operations.map(({ operation, path, sha, content }) => ({
                operation,
                path,
                sha,
                contentBase64: content,
              })),
              error,
              { head },
            )
          : { outcome: "unchanged" };
      logUnclassifiedWriteFailure(error, {
        owner,
        repo,
        attempt,
        outcome: verdict.outcome,
        files: operations.map((operation) => operation.path),
      });
      if (verdict.outcome === "unchanged") {
        throw giteaWriteErrorFromCause("commit ledger files", error);
      }
      return verdict;
    }
  });
}

/**
 * Atomically commit a read-modify-write to one or more ledger files, with real
 * optimistic-concurrency safety.
 *
 * ## Why this exists
 *
 * The naive pattern — read content from one snapshot, then fetch a FRESH blob
 * SHA right before committing — silently loses concurrent writes: the fresh SHA
 * always matches Gitea's current blob, so Gitea's compare-and-swap never fires
 * and the commit overwrites whatever landed in between (see the review of the
 * old `addBulkEntries` / Plaid / source-slice paths).
 *
 * This helper instead reads each file's content AND SHA from the same response,
 * applies the caller's {@link LedgerFileTransform} to that fresh content, and
 * commits with the matching SHA. If another writer commits in the window between
 * the read and the commit, Gitea rejects with `409`/`422`; we then re-read,
 * re-apply the transform to the new content, and retry (bounded), so concurrent
 * appends/edits compose instead of clobbering. A transform that itself throws
 * (e.g. a source-slice entry that genuinely changed) is NOT retried — it
 * surfaces as-is.
 *
 * `rawCreates` are pre-encoded binary files created in the SAME `repoChangeFiles`
 * commit as the text transforms — so an attachment (e.g. a receipt image) and
 * the ledger entries that reference it are atomic: both land or neither.
 *
 * A caller that checked its write against the files it loaded passes that
 * content as `checked`: every transformed path, `null` for a file that did not
 * exist. The commit then lands only on exactly that content. A file that holds
 * anything else when an attempt reads it was changed by a write the check
 * never saw, and the commit stops with a {@link LostWriteRaceError} rather
 * than re-applying the transform to it (w31-routine/131).
 *
 * Every commit made here is held to the ledger owner's plan limits (directive
 * count and size, `rawCreates` included), checked on each attempt against the
 * content that attempt would commit, so no caller has to remember the check.
 * `ledgerLimits` is required so none forgets the request's exemption either.
 */
export async function commitLedgerFiles(
  client: GiteaFileCommitClient,
  owner: string,
  repo: string,
  transforms: Map<string, LedgerFileTransform>,
  message: string,
  {
    ledgerLimits,
    rawCreates = [],
    checked,
  }: {
    ledgerLimits: LedgerLimitOptions;
    rawCreates?: RawFileCreate[];
    checked?: ReadonlyMap<string, string | null>;
  },
): Promise<{ commit?: string }> {
  // One limits lookup per commit, however many attempts it takes.
  const limits: LedgerLimitOptions = ledgerLimits.exempt
    ? ledgerLimits
    : {
        ...ledgerLimits,
        limits: getLedgerLimits(owner),
      };
  const rawOperations: CommitOperation[] = rawCreates.map(
    ({ path, contentBase64 }) => ({
      operation: "create",
      path,
      content: contentBase64,
    }),
  );

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const candidateTextOperations = await Promise.all(
      [...transforms.entries()].map(
        async ([path, transform]): Promise<CommitOperation | null> => {
          const read = await readFileOrNull(client, owner, repo, path);
          if (
            checked &&
            (read?.content ?? null) !== (checked.get(path) ?? null)
          )
            throw new LostWriteRaceError(path);
          const transformed = await transform(read?.content ?? null);
          // Idempotent retry paths (notably Plaid recovery after its DB mark
          // failed) can discover the desired block already exists. Do not send
          // a byte-identical update: Gitea may reject an empty commit as 422.
          if (read && transformed === read.content) return null;
          const body = read?.bom ? BOM + transformed : transformed;
          const content = Buffer.from(body, "utf-8").toString("base64");
          return read
            ? { operation: "update", path, content, sha: read.sha }
            : { operation: "create", path, content };
        },
      ),
    );
    const textOperations = candidateTextOperations.filter(
      (operation): operation is CommitOperation => operation !== null,
    );
    const operations = [...textOperations, ...rawOperations];
    if (operations.length === 0) return {};

    await checkLedgerLimitsForFileChanges(
      client,
      owner,
      repo,
      Object.fromEntries(
        operations.map(({ path, content }) => [path, content]),
      ),
      limits,
    );

    const verdict = await commitOnce(
      client,
      owner,
      repo,
      operations,
      message,
      attempt + 1,
    );
    if (verdict.outcome === "landed") {
      return verdict.commit ? { commit: verdict.commit } : {};
    }
    // The check read the whole ledger, so a commit to another file is news to
    // it too (w31-routine/787).
    if (checked && verdict.outcome === "moved") {
      throw new LostWriteRaceError("the ledger");
    }
    log.warn("gitea write conflict; retrying with fresh content", {
      owner,
      repo,
      attempt: attempt + 1,
      files: operations.map((operation) => operation.path),
    });
  }

  throw new ConflictError(
    "Ledger",
    "the ledger changed under a concurrent write; please retry",
  );
}
