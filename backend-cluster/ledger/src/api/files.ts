import Router from "@koa/router";
import type { ContentsResponse } from "@/features/gitea/client/gitea-api";
import {
  authMiddleware,
  giteaClientForRequest,
  directiveLimitExempt,
} from "@/server/auth";
import { successResponse } from "@/server/envelope";
import { checkLedgerLimitsForFileChanges } from "@/core/ledger-limits";
import { NotFoundDetailError } from "@/server/py-errors";
import { commitShaOf } from "@/features/gitea/utils/commit-sha";
import { readGiteaRawBuffer } from "@/features/gitea/utils/gitea-file-content";
import {
  giteaErrorStatus,
  isGiteaAnswerLost,
  isGiteaWriteConflict,
} from "@/features/gitea/utils/gitea-error";
import {
  inCommitTurn,
  ledgerHead,
  type LedgerHead,
} from "@/features/gitea/utils/commit-turn";
import {
  judgeFailedWrite,
  logUnclassifiedWriteFailure,
  type ProbedOperation,
} from "@/features/gitea/utils/failed-write-probe";
import { ConflictError } from "@/shared/errors";
import {
  assertPortableRepoPath,
  assertSafeRepoPath,
  toSafeRepoUrlPath,
} from "@/shared/safe-repo-path";

/** Python `LedgerFileContentPublic` — fixed projection, nulls included. */
interface LedgerFileContentPublic {
  name: string;
  path: string;
  type: string;
  sha: string;
  size: number;
  content: string | null;
  encoding: string | null;
  last_commit_sha: string | null;
  last_committer_date: string | null;
  last_author_date: string | null;
}

export function toFileContentPublic(
  item: ContentsResponse,
): LedgerFileContentPublic {
  return {
    name: item.name as string,
    path: item.path as string,
    type: item.type as string,
    sha: item.sha as string,
    size: item.size as number,
    content: item.content ?? null,
    encoding: item.encoding ?? null,
    last_commit_sha: item.last_commit_sha ?? null,
    last_committer_date:
      (item as { last_committer_date?: string }).last_committer_date ?? null,
    last_author_date:
      (item as { last_author_date?: string }).last_author_date ?? null,
  };
}

/** Largest blob served inline once Gitea's own contents limit is passed. */
/**
 * The most paths the repository host answers in one batched file-contents
 * request. It returns at most this many entries and says nothing about the
 * rest, which read as missing files (w23-routine/205), so a longer list goes out in
 * chunks.
 */
const FILE_CONTENTS_BATCH = 30;

/** The files of a batched lookup that exist, in the order they were named. */
export async function getFileContentsChunked(
  client: Pick<GiteaClient, "repos">,
  owner: string,
  repo: string,
  files: readonly string[],
): Promise<ContentsResponse[]> {
  const present: ContentsResponse[] = [];
  for (let at = 0; at < files.length; at += FILE_CONTENTS_BATCH) {
    const res = await client.repos.repoGetFileContentsPost(owner, repo, {
      files: files.slice(at, at + FILE_CONTENTS_BATCH),
    });
    for (const item of (res.data ?? []) as Array<ContentsResponse | null>) {
      if (item !== null) present.push(item);
    }
  }
  return present;
}

export const MAX_LARGE_FILE_BYTES = 32 * 1024 * 1024;

type GiteaClient = ReturnType<typeof giteaClientForRequest>;

/**
 * Gitea answers a file past its inline limit (~10 MiB) with `content: null`
 * and a valid sha. Served as is, a client reads it as an empty document and a
 * save on that sha replaces the whole file (w21/343). Fetch the blob through
 * the raw endpoint and return it in the usual base64 form; past
 * `MAX_LARGE_FILE_BYTES` the read fails with a size error rather than null.
 */
export async function withLargeContent(
  client: GiteaClient,
  owner: string,
  repo: string,
  item: ContentsResponse,
): Promise<ContentsResponse> {
  if (
    item.type !== "file" ||
    (item.content !== null && item.content !== undefined) ||
    !(typeof item.size === "number" && item.size > 0)
  ) {
    return item;
  }
  const bytes = await readGiteaRawBuffer(
    client.repos,
    owner,
    repo,
    toSafeRepoUrlPath(item.path as string),
    item,
    undefined,
    MAX_LARGE_FILE_BYTES,
  );
  return { ...item, content: bytes.toString("base64"), encoding: "base64" };
}

interface CreateFileBody {
  path: string;
  content: string;
  message?: string | null;
}
interface UpdateFileBody extends CreateFileBody {
  sha: string;
}
interface DeleteFileBody {
  path: string;
  sha: string;
  message?: string | null;
}
interface ChangeFilesBody {
  files: Array<{
    operation: "create" | "update" | "delete";
    path: string;
    content?: string | null;
    from_path?: string | null;
    sha?: string | null;
  }>;
  message?: string | null;
  branch?: string | null;
  new_branch?: string | null;
}

const is404 = (err: unknown): boolean =>
  (err as { status?: number }).status === 404;

/**
 * Whether a failed write says nothing about what it did: a 5xx that is not a
 * lost write race, or no answer at all (w23-routine/548). Gitea has no 404 for
 * an update of a path that no longer exists: it answers 500, which backend-v2
 * reports as SERVICE_UNAVAILABLE ("try again in a moment") for a save that can
 * never succeed (w21/468).
 */
function isUnexplainedFailure(err: unknown): boolean {
  if (isGiteaAnswerLost(err)) return true;
  const status = giteaErrorStatus(err);
  return status !== undefined && status >= 500 && !isGiteaWriteConflict(err);
}

/**
 * The `code` of a lost race that left the files of the write alone: nothing was
 * written, and the same write can be made again (w31-routine/787). That is the
 * caller's to do, since only the caller can run its own checks on the ledger as
 * it is now. Without the code, a file changed.
 */
const LEDGER_MOVED = "LEDGER_MOVED";

const lostRace = (code?: string) =>
  new ConflictError(
    "Ledger file",
    "the ledger changed under a concurrent write; re-read it and retry",
    code,
  );

/**
 * After a failed write that is not a recognized lost race: read the files it
 * touched. One that is gone is the answer (NOT_FOUND, w21/468), unless this
 * write removed it, as a rename or a delete does when it lands
 * (w31-routine/793). Otherwise the content decides (w23-routine/072): a write
 * that landed and only lost its answer is reported, never rewritten; a file
 * that moved on means another commit won, which is the 409 a caller re-reads
 * and retries; anything else leaves the original error standing. `turn` lets
 * the ledger's history decide too ({@link judgeFailedWrite}), and a write that
 * removes files needs it.
 */
async function settleUnexplainedFailure(
  client: GiteaClient,
  owner: string,
  repoName: string,
  operations: readonly ProbedOperation[],
  original: unknown,
  turn?: { head: LedgerHead },
): Promise<{ commit?: string }> {
  if (!isUnexplainedFailure(original)) throw original;
  // Read before the history is: whatever removed the file is then in it.
  const missing = await missingFile(client, owner, repoName, operations);
  if (missing && !turn) throw missing;
  const verdict = await judgeFailedWrite(
    client,
    owner,
    repoName,
    operations,
    original,
    turn,
  );
  if (missing && verdict.outcome !== "landed") throw missing;
  logUnclassifiedWriteFailure(original, {
    owner,
    repo: repoName,
    outcome: verdict.outcome,
    files: operations.map((operation) => operation.path),
  });
  if (verdict.outcome === "landed") return { commit: verdict.commit };
  if (verdict.outcome === "moved") throw lostRace(LEDGER_MOVED);
  if (verdict.outcome === "lost-race") throw lostRace();
  throw original;
}

/** The refusal for the first file that a write changes or removes and that is not there. */
async function missingFile(
  client: GiteaClient,
  owner: string,
  repoName: string,
  operations: readonly ProbedOperation[],
): Promise<NotFoundDetailError | undefined> {
  for (const { operation, path } of operations) {
    if (operation === "create") continue;
    try {
      await client.repos.repoGetContents(
        owner,
        repoName,
        toSafeRepoUrlPath(path),
      );
    } catch (probe) {
      if (is404(probe)) {
        return new NotFoundDetailError(`File ${path} does not exist`);
      }
    }
  }
  return undefined;
}

/** Commits a one-file write makes before the failure is the caller's. */
const FILE_WRITE_ATTEMPTS = 3;

/**
 * Create or update one file, or settle it ({@link settleUnexplainedFailure})
 * when it fails without a word: `undefined` for one that landed.
 *
 * A commit that reaches the branch by another way than this service fails it
 * so too, whatever file it changed. The write then still applies, and has no
 * check of its own to run again, so it is repeated while the branch moves
 * (w31-routine/787). The first failure is repeated once to learn that: reading
 * the branch ahead would cost every save a request.
 */
async function writeOneFile<T>(
  client: GiteaClient,
  owner: string,
  repoName: string,
  operation: ProbedOperation,
  write: () => Promise<T>,
): Promise<T | undefined> {
  let seen: LedgerHead;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await write();
    } catch (err) {
      try {
        await settleUnexplainedFailure(
          client,
          owner,
          repoName,
          [operation],
          err,
        );
        return undefined;
      } catch (settled) {
        // Only Gitea's own 500 says that the commit is over.
        const over =
          settled === err &&
          isUnexplainedFailure(err) &&
          giteaErrorStatus(err) === 500;
        const now = over
          ? await ledgerHead(client, owner, repoName)
          : undefined;
        if (!now || now === seen) throw settled;
        if (attempt >= FILE_WRITE_ATTEMPTS) throw lostRace(LEDGER_MOVED);
        seen = now;
      }
    }
  }
}

/** Update a file, answering NOT_FOUND when the file is gone (w21/468). */
export async function updateExistingFile(
  client: GiteaClient,
  owner: string,
  repoName: string,
  safeUrlPath: string,
  path: string,
  options: { content: string; sha: string; message: string },
) {
  const operation: ProbedOperation = {
    operation: "update",
    path,
    sha: options.sha,
    contentBase64: options.content,
  };
  return (
    (await writeOneFile(client, owner, repoName, operation, () =>
      client.repos.repoUpdateFile(owner, repoName, safeUrlPath, options),
    )) ?? (await landedFile(client, owner, repoName, safeUrlPath))
  );
}

/** A file as a write left it whose answer was lost. */
async function landedFile(
  client: GiteaClient,
  owner: string,
  repoName: string,
  safeUrlPath: string,
) {
  const landed = await client.repos.repoGetContents(
    owner,
    repoName,
    safeUrlPath,
  );
  return { ...landed, data: { content: landed.data } } as unknown as Awaited<
    ReturnType<typeof client.repos.repoUpdateFile>
  >;
}

/** Commit a set of file operations, answering NOT_FOUND for an update or delete of a path that is gone (w21/468, w21/551). */
export async function changeExistingFiles(
  client: GiteaClient,
  owner: string,
  repoName: string,
  body: ChangeFilesBody,
  operations: ChangeFilesBody["files"] = [],
  turn?: { head: LedgerHead },
): Promise<{ commit?: string }> {
  try {
    const response = await client.repos.repoChangeFiles(owner, repoName, {
      files: operations.map((op) => ({
        operation: op.operation,
        path: op.path,
        content: op.content ?? undefined,
        from_path: op.from_path ?? undefined,
        sha: op.sha ?? undefined,
      })),
      message: body.message ?? undefined,
      branch: body.branch ?? undefined,
      new_branch: body.new_branch ?? undefined,
    });
    // The sha of the commit this made (w23-routine/m42).
    return { commit: commitShaOf(response) };
  } catch (err) {
    // A delete of a path that is gone fails the same way (w21/551): Gitea has no
    // 404 for it either.
    return settleUnexplainedFailure(
      client,
      owner,
      repoName,
      operations.flatMap((op) =>
        op.operation === "create" ||
        op.operation === "update" ||
        op.operation === "delete"
          ? [
              {
                operation: op.operation,
                path: op.path,
                sha: op.sha ?? undefined,
                contentBase64: op.content ?? undefined,
              },
            ]
          : [],
      ),
      err,
      turn,
    );
  }
}

export function setFilesHandler(router: Router): void {
  // operationId: getLedgerFile — GET /ledgers/{o}/{r}/files?path=
  // Python returns null (not 404) when the file does not exist.
  router.get(
    "/ledgers/:owner/:repo_name/files",
    authMiddleware,
    async (ctx) => {
      const client = giteaClientForRequest(ctx);
      const path = String(ctx.query.path ?? "");
      const safeUrlPath = toSafeRepoUrlPath(path);
      try {
        const res = await client.repos.repoGetContents(
          ctx.params.owner,
          ctx.params.repo_name,
          safeUrlPath,
        );
        const data = res.data as ContentsResponse | ContentsResponse[] | null;
        if (data === null || Array.isArray(data)) {
          ctx.body = successResponse(null);
          return;
        }
        ctx.body = successResponse(
          toFileContentPublic(
            await withLargeContent(
              client,
              ctx.params.owner,
              ctx.params.repo_name,
              data,
            ),
          ),
        );
      } catch (err) {
        if (is404(err)) {
          ctx.body = successResponse(null);
          return;
        }
        throw err;
      }
    },
  );

  // operationId: getLedgerFilesContent — POST /ledgers/{o}/{r}/files-content
  router.post(
    "/ledgers/:owner/:repo_name/files-content",
    authMiddleware,
    async (ctx) => {
      const client = giteaClientForRequest(ctx);
      const body = (ctx.request.body ?? {}) as { files?: string[] };
      const files = body.files ?? [];
      files.forEach((path, index) =>
        assertSafeRepoPath(path, `files[${index}]`),
      );
      const present = await getFileContentsChunked(
        client,
        ctx.params.owner,
        ctx.params.repo_name,
        files,
      );
      const filled: ContentsResponse[] = [];
      for (const item of present) {
        filled.push(
          await withLargeContent(
            client,
            ctx.params.owner,
            ctx.params.repo_name,
            item,
          ),
        );
      }
      ctx.body = successResponse(filled.map(toFileContentPublic));
    },
  );

  // operationId: createLedgerFile — POST /ledgers/{o}/{r}/files (201)
  router.post(
    "/ledgers/:owner/:repo_name/files",
    authMiddleware,
    async (ctx) => {
      const { owner, repo_name: repoName } = ctx.params;
      const body = (ctx.request.body ?? {}) as CreateFileBody;
      // A new file's name has to work on every checkout (w23-routine/054).
      assertPortableRepoPath(body.path);
      const safeUrlPath = toSafeRepoUrlPath(body.path);
      const client = giteaClientForRequest(ctx);
      await checkLedgerLimitsForFileChanges(
        client,
        owner,
        repoName,
        { [body.path]: body.content },
        { exempt: directiveLimitExempt(ctx) },
      );
      const operation: ProbedOperation = {
        operation: "create",
        path: body.path,
        contentBase64: body.content,
      };
      const res = await inCommitTurn(
        owner,
        repoName,
        async () =>
          (await writeOneFile(client, owner, repoName, operation, () =>
            client.repos.repoCreateFile(owner, repoName, safeUrlPath, {
              content: body.content,
              message: body.message || `Create ${body.path}`,
            }),
          )) ?? (await landedFile(client, owner, repoName, safeUrlPath)),
      );
      const fileResponse = res.data as { content?: ContentsResponse };
      const commit = commitShaOf(res);
      ctx.status = 201;
      ctx.body = successResponse({
        ...toFileContentPublic(fileResponse.content as ContentsResponse),
        ...(commit && { commit }),
      });
    },
  );

  // operationId: updateLedgerFile — PUT /ledgers/{o}/{r}/files
  router.put(
    "/ledgers/:owner/:repo_name/files",
    authMiddleware,
    async (ctx) => {
      const { owner, repo_name: repoName } = ctx.params;
      const body = (ctx.request.body ?? {}) as UpdateFileBody;
      const safeUrlPath = toSafeRepoUrlPath(body.path);
      const client = giteaClientForRequest(ctx);
      await checkLedgerLimitsForFileChanges(
        client,
        owner,
        repoName,
        { [body.path]: body.content },
        { exempt: directiveLimitExempt(ctx) },
      );
      const res = await inCommitTurn(owner, repoName, () =>
        updateExistingFile(client, owner, repoName, safeUrlPath, body.path, {
          content: body.content,
          sha: body.sha,
          message: body.message || `Update ${body.path}`,
        }),
      );
      const fileResponse = res.data as { content?: ContentsResponse };
      const commit = commitShaOf(res);
      ctx.body = successResponse({
        ...toFileContentPublic(fileResponse.content as ContentsResponse),
        ...(commit && { commit }),
      });
    },
  );

  // operationId: deleteLedgerFile — DELETE /ledgers/{o}/{r}/files
  router.delete(
    "/ledgers/:owner/:repo_name/files",
    authMiddleware,
    async (ctx) => {
      const { owner, repo_name: repoName } = ctx.params;
      const body = (ctx.request.body ?? {}) as DeleteFileBody;
      const safeUrlPath = toSafeRepoUrlPath(body.path);
      const client = giteaClientForRequest(ctx);
      const { commit } = await inCommitTurn(owner, repoName, async () => {
        const head = await ledgerHead(client, owner, repoName);
        try {
          const res = await client.repos.repoDeleteFile(
            owner,
            repoName,
            safeUrlPath,
            {
              sha: body.sha,
              message: body.message || `Delete ${body.path}`,
            },
          );
          return { commit: commitShaOf(res) };
        } catch (err) {
          return settleUnexplainedFailure(
            client,
            owner,
            repoName,
            [{ operation: "delete", path: body.path, sha: body.sha }],
            err,
            { head },
          );
        }
      });
      ctx.body = successResponse({ commit: commit ?? null });
    },
  );

  // operationId: changeLedgerFiles — POST /ledgers/{o}/{r}/change-files
  router.post(
    "/ledgers/:owner/:repo_name/change-files",
    authMiddleware,
    async (ctx) => {
      const { owner, repo_name: repoName } = ctx.params;
      const body = (ctx.request.body ?? {}) as ChangeFilesBody;
      const operations = body.files ?? [];
      const fileChanges: Record<string, string | null> = Object.create(null);
      operations.forEach((op, index) => {
        assertSafeRepoPath(op.path, `files[${index}].path`);
        if (op.operation === "create")
          assertPortableRepoPath(op.path, `files[${index}].path`);
        if (op.from_path !== null && op.from_path !== undefined) {
          assertSafeRepoPath(op.from_path, `files[${index}].from_path`);
        }
      });
      for (const op of operations) {
        if (op.operation === "delete") {
          fileChanges[op.path] = null;
        } else if (op.content !== null && op.content !== undefined) {
          fileChanges[op.path] = op.content;
          // A move with new content leaves nothing at its old path, so the
          // limits see the old file go (w7/m10).
          if (op.from_path && op.from_path !== op.path) {
            fileChanges[op.from_path] ??= null;
          }
        }
      }
      const client = giteaClientForRequest(ctx);
      await checkLedgerLimitsForFileChanges(
        client,
        owner,
        repoName,
        fileChanges,
        { exempt: directiveLimitExempt(ctx) },
      );
      const { commit } = await inCommitTurn(owner, repoName, async () =>
        changeExistingFiles(client, owner, repoName, body, operations, {
          head: await ledgerHead(client, owner, repoName),
        }),
      );
      ctx.body = successResponse({ commit: commit ?? null });
    },
  );

  // operationId: getLedgerDirContent — GET /ledgers/{o}/{r}/dirs?dir_path=
  router.get("/ledgers/:owner/:repo_name/dirs", authMiddleware, async (ctx) => {
    const client = giteaClientForRequest(ctx);
    const { owner, repo_name: repoName } = ctx.params;
    const dirPath = ctx.query.dir_path as string | undefined;
    let content: ContentsResponse[];
    if (dirPath === undefined) {
      const res = await client.repos.repoGetContentsList(owner, repoName);
      content = (res.data ?? []) as ContentsResponse[];
    } else {
      const safeUrlPath = toSafeRepoUrlPath(dirPath, "dir_path");
      let data: ContentsResponse | ContentsResponse[] | null;
      try {
        const res = await client.repos.repoGetContents(
          owner,
          repoName,
          safeUrlPath,
        );
        data = res.data as ContentsResponse | ContentsResponse[] | null;
      } catch (err) {
        if (is404(err)) {
          data = null;
        } else {
          throw err;
        }
      }
      if (data === null) {
        ctx.body = successResponse([]);
        return;
      }
      if (!Array.isArray(data)) {
        throw new NotFoundDetailError(
          `${dirPath} is a file, expected a directory`,
        );
      }
      content = data;
    }
    ctx.body = successResponse(content.map(toFileContentPublic));
  });
}
