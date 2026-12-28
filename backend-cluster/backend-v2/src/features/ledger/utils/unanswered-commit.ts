import { createHash } from "node:crypto";
import type { Api as GiteaApi } from "@/features/gitea/client/gitea-api";
import { encodeRepoPath } from "@/features/ledger/utils/safe-repo-path";
import { type FavaApiClient, unwrapFavaResponse } from "@/foundation/fava";
import { ConflictError, ServiceUnavailableError } from "@/shared/errors";
import type { AppendDirectiveTextResult } from "@/features/ledger/utils/directive-text-contract";

/** Gitea's page of a file's commits, whatever `limit` asks for. */
const COMMITS_PAGE = 50;
/** The most commits whose files are read before the search gives up. */
const MAX_COMMITS_READ = 50;

/** A text append that was sent and never answered (w23-routine/548). */
export interface UnansweredAppend {
  /** The commit the ledger was at just before, absent when it had none. */
  base?: string;
  /** The files it wrote, each as the blob its text makes. */
  files: { path: string; sha: string }[];
  /** What it answers once its commit is found. */
  result: AppendDirectiveTextResult;
}

/** The commit the ledger is at, or `undefined` in a repository with none. */
export async function ledgerHeadCommit(
  client: Pick<FavaApiClient, "repo">,
  owner: string,
  name: string,
): Promise<string | undefined> {
  try {
    const [head] = await unwrapFavaResponse(
      client.repo.repoGetAllCommits(owner, name, {
        sha: "HEAD",
        limit: 1,
        stat: false,
        verification: false,
        files: false,
      }),
      "get the ledger's latest commit",
    );
    return head?.sha ?? undefined;
  } catch (error) {
    // Gitea's answer for an empty repository.
    if (error instanceof ConflictError) return undefined;
    throw error;
  }
}

/** The id git gives a file with this text. */
export function gitBlobSha(text: string): string {
  const bytes = Buffer.from(text, "utf8");
  return createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
}

/**
 * The commit since `base` that left each of `files` with this blob, and the
 * text it left, or `undefined` when none did. The files as they are now cannot
 * tell: another write may have gone on top of it.
 */
export async function findCommitOf(
  client: Pick<GiteaApi<unknown>, "repos">,
  owner: string,
  name: string,
  base: string | undefined,
  files: readonly { path: string; sha: string }[],
  /** How many of those commits to read, oldest first. */
  most = MAX_COMMITS_READ,
): Promise<
  { commit: string; files: { path: string; content: string }[] } | undefined
> {
  /** `undefined` for Gitea's 404: no such file there, or no commit to list. */
  const read = async <T>(request: Promise<{ data: T }>) => {
    try {
      return (await request).data;
    } catch (error) {
      if ((error as { status?: number } | null)?.status === 404)
        return undefined;
      throw new ServiceUnavailableError("Ledger repository");
    }
  };

  const commits: string[] = [];
  for (let page = 1; ; page += 1) {
    const listed =
      (await read(
        client.repos.repoGetAllCommits(
          owner,
          name,
          {
            path: files[0]!.path,
            ...(base && { not: base }),
            page,
            limit: COMMITS_PAGE,
            stat: false,
            verification: false,
            files: false,
          },
          { format: "json" },
        ),
      )) ?? [];
    commits.push(...listed.flatMap(({ sha }) => (sha ? [sha] : [])));
    if (listed.length < COMMITS_PAGE) break;
  }

  // Oldest first: the write replaced the files as they were at `base`, so it
  // can only be one of the first commits after it.
  for (const commit of commits.reverse().slice(0, most)) {
    const left = await Promise.all(
      files.map(({ path }) =>
        read(
          client.repos.repoGetContents(
            owner,
            name,
            encodeRepoPath(path),
            { ref: commit },
            { format: "json" },
          ),
        ),
      ),
    );
    if (files.every(({ sha }, index) => left[index]?.sha === sha)) {
      return {
        commit,
        files: files.map(({ path }, index) => ({
          path,
          content: Buffer.from(left[index]?.content ?? "", "base64").toString(
            "utf8",
          ),
        })),
      };
    }
  }
  return undefined;
}
