import type {
  Api as GiteaApi,
  ContentsResponse,
} from "@/features/gitea/client/gitea-api";
import { ServiceUnavailableError } from "@/shared/errors";
import { logger } from "@/shared/logger";
import { toSafeRepoUrlPath } from "@/shared/safe-repo-path";
import { ledgerHead, type LedgerHead } from "./commit-turn";
import {
  giteaErrorMessage,
  giteaErrorStatus,
  isGiteaNotFound,
} from "./gitea-error";
import { findLandedCommit } from "./landed-commit";

const log = logger.child({ module: "failed-write-probe" });

/** One file operation of a commit that failed, with what it meant to write. */
export interface ProbedOperation {
  operation: "create" | "update" | "delete";
  path: string;
  /** The blob sha the operation was based on (update and delete). */
  sha?: string;
  /** Base64 content the operation would write (create and update). */
  contentBase64?: string;
}

/** What a path holds right now; `null` when it does not exist. */
export type CurrentFile = {
  sha?: string | null;
  contentBase64?: string | null;
} | null;

/**
 * What a failed commit left behind.
 *
 * - `landed`: every file holds exactly what the commit would have written, so
 *   the commit applied and only its answer was lost. Retrying would write it
 *   twice.
 * - `lost-race`: a file moved on from the blob the commit was based on and no
 *   longer holds what it would have written, so another writer got there first
 *   and the work is to re-read and retry.
 * - `unchanged`: nothing says either; the failure stands as it was.
 */
export type FailedWriteOutcome = "landed" | "lost-race" | "unchanged";

const sameBytes = (a: string, b: string): boolean =>
  Buffer.from(a, "base64").equals(Buffer.from(b, "base64"));

/**
 * Decides what a commit that failed with an unrecognized server error did, by
 * reading the files it touched (w23-routine/072).
 *
 * Production loses concurrent commits with a status or text the conflict
 * classifier does not know. Guessing from "the head moved" would retry a
 * commit that had landed (the head moves to the caller's own commit), so the
 * decision rests on content: a file that holds the intended bytes means the
 * commit landed; a file whose blob differs from the one the commit was based
 * on, without holding the intended bytes, means another commit won. A file
 * whose content cannot be read (too large to inline) decides nothing.
 */
export async function probeFailedWrite(
  operations: readonly ProbedOperation[],
  read: (path: string) => Promise<CurrentFile>,
): Promise<FailedWriteOutcome> {
  let allLanded = operations.length > 0;
  let lostRace = false;
  for (const operation of operations) {
    if (operation.operation === "delete") {
      allLanded = false;
      continue;
    }
    const current = await read(operation.path);
    const landed =
      current?.contentBase64 != null &&
      operation.contentBase64 !== undefined &&
      sameBytes(current.contentBase64, operation.contentBase64);
    if (!landed) allLanded = false;
    if (landed) continue;
    if (operation.operation === "update") {
      // Gone or on another blob: a different commit touched it.
      if (current === null || (current.sha && current.sha !== operation.sha)) {
        if (current === null || current.contentBase64 != null) lostRace = true;
      }
    } else if (current !== null && current.contentBase64 != null) {
      // A create over a file that now exists with other content.
      lostRace = true;
    }
  }
  if (allLanded) return "landed";
  return lostRace ? "lost-race" : "unchanged";
}

/** What a commit that failed did, and the sha of one that landed. */
export type FailedWriteVerdict =
  | { outcome: "landed"; commit?: string }
  | { outcome: "lost-race" | "moved" | "unchanged" };

/** The commit since `head` that made this write; an unknown outcome when the history cannot be read. */
async function landedSince(
  client: Pick<GiteaApi<unknown>, "repos">,
  owner: string,
  repo: string,
  operations: readonly ProbedOperation[],
  head: string | undefined,
): Promise<string | undefined> {
  try {
    return await findLandedCommit(
      client,
      owner,
      repo,
      operations.flatMap(({ operation, path, sha, contentBase64 }) => {
        const written = operation === "delete" ? null : contentBase64;
        return written === undefined
          ? []
          : [{ path, sha, contentBase64: written }];
      }),
      head,
    );
  } catch (history) {
    log.warn("Could not read the history after a failed commit", {
      owner,
      repo,
      error: giteaErrorMessage(history),
    });
    throw new ServiceUnavailableError("Gitea");
  }
}

/**
 * {@link probeFailedWrite} on the files as Gitea has them, and, with the `head`
 * the commit's turn began on, on the ledger's history since (w31-routine/787).
 *
 * The bytes alone do not say whose they are: two equal entries added at once
 * want the same file, and the one that lost took the other's commit for its
 * own. Only a commit since `head` can be this one; with none there, another
 * write left those bytes. A history that cannot be read leaves the outcome
 * unknown, never a success.
 *
 * `moved`: the files are as they were, and another commit took the branch from
 * this one. Nothing was written and the write still applies. Only Gitea's own
 * 500 says that much: after a lost answer or a proxy's 502 it may yet land.
 *
 * A write that removes files, as a rename does, asks the history first: a path
 * that is gone does not say who removed it, or whether it was ever there
 * (w31-routine/793).
 */
export async function judgeFailedWrite(
  client: Pick<GiteaApi<unknown>, "repos">,
  owner: string,
  repo: string,
  operations: readonly ProbedOperation[],
  error: unknown,
  turn?: { head: LedgerHead },
): Promise<FailedWriteVerdict> {
  if (turn && operations.some(({ operation }) => operation === "delete")) {
    const { head } = turn;
    const now = head && (await ledgerHead(client, owner, repo));
    if (!now) throw new ServiceUnavailableError("Gitea");
    if (now === head) return { outcome: "unchanged" };
    const commit = await landedSince(client, owner, repo, operations, head);
    if (commit) return { outcome: "landed", commit };
  }
  const outcome = await probeFailedWrite(operations, async (path) => {
    try {
      const { data } = (await client.repos.repoGetContents(
        owner,
        repo,
        toSafeRepoUrlPath(path),
      )) as { data: ContentsResponse | ContentsResponse[] | null };
      if (data === null || Array.isArray(data)) return null;
      const inline =
        typeof data.content === "string" && data.encoding === "base64";
      return { sha: data.sha, contentBase64: inline ? data.content : null };
    } catch (probe) {
      // A probe that cannot read decides nothing.
      return isGiteaNotFound(probe)
        ? null
        : { sha: undefined, contentBase64: null };
    }
  });
  if (!turn) return { outcome };
  const { head } = turn;
  if (outcome === "unchanged") {
    if (!head || giteaErrorStatus(error) !== 500) return { outcome };
    const now = await ledgerHead(client, owner, repo);
    return { outcome: now && now !== head ? "moved" : "unchanged" };
  }
  if (head === null) throw new ServiceUnavailableError("Gitea");
  if (head === undefined && outcome === "landed") return { outcome };
  const commit = await landedSince(client, owner, repo, operations, head);
  return commit ? { outcome: "landed", commit } : { outcome: "lost-race" };
}

/** Logs the raw failure so a signature the classifier misses can be added to it. */
export function logUnclassifiedWriteFailure(
  error: unknown,
  context: Record<string, unknown>,
): void {
  const message = giteaErrorMessage(error);
  log.warn("Unclassified Gitea write failure", {
    ...context,
    status: giteaErrorStatus(error),
    // 500 characters (code points), as backend-v2 bounds its echoes: a
    // UTF-16 cut could halve an astral character at the boundary.
    detail:
      message.length <= 500 ? message : [...message].slice(0, 500).join(""),
  });
}
