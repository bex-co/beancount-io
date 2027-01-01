import { AsyncResource } from "node:async_hooks";
import type { Api as GiteaApi } from "@/features/gitea/client/gitea-api";
import { RateLimitedError, ServiceUnavailableError } from "@/shared/errors";
import { lock } from "@/shared/lock";
import { isGiteaNotFound } from "./gitea-error";

/** As long as backend-v2 waits for a write: past it nobody hears the answer. */
const LONGEST_TURN_MS = 90_000;
const BUSY_RETRY_SECONDS = 5;

/**
 * Commit to a ledger while no other write of this service commits to it
 * (w31-routine/787).
 *
 * Two commits that reach Gitea together race for the branch, and the loser
 * gets a 500 without a word, whatever files the two touch. In turn, the second
 * one's stale `sha` is refused as such, and a commit to another file goes
 * through. The service runs as one instance, so a lock in memory is enough; a
 * `git push` takes no turn, and is told by {@link ledgerHead}.
 *
 * Nothing waits for ever: a write whose turn does not come within the lock's 30
 * seconds is refused with nothing sent, and a commit that Gitea never answers
 * loses its turn with its outcome unknown.
 */
export async function inCommitTurn<T>(
  owner: string,
  repo: string,
  commit: () => Promise<T>,
): Promise<T> {
  let started = false;
  // The lock calls a waiting function from the request that had the turn
  // before. Bound, it keeps the context of its own.
  const turn = AsyncResource.bind(() => {
    started = true;
    return inTime(commit());
  });
  try {
    // Gitea's names ignore case.
    return await lock.acquire(
      `gitea:commit:${owner}/${repo}`.toLowerCase(),
      turn,
    );
  } catch (error) {
    if (started) throw error;
    throw new RateLimitedError(
      BUSY_RETRY_SECONDS,
      "other writes to this ledger are still being committed; nothing was written",
    );
  }
}

/**
 * The commit, or its outcome unknown after {@link LONGEST_TURN_MS}. The lock's
 * own limit would end the next turn too, once a commit it gave up on ended.
 */
async function inTime<T>(commit: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new ServiceUnavailableError("Gitea")),
      LONGEST_TURN_MS,
    );
  });
  try {
    return await Promise.race([commit, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The commit a ledger is at: `undefined` when Gitea lists none, `null` when it
 * could not be read.
 */
export type LedgerHead = string | null | undefined;

export async function ledgerHead(
  client: Pick<GiteaApi<unknown>, "repos">,
  owner: string,
  repo: string,
): Promise<LedgerHead> {
  try {
    const { data } = await client.repos.repoGetAllCommits(owner, repo, {
      limit: 1,
      stat: false,
      verification: false,
      files: false,
    });
    return data?.[0]?.sha;
  } catch (error) {
    return isGiteaNotFound(error) ? undefined : null;
  }
}
