import { createHash } from "node:crypto";
import type {
  Api as GiteaApi,
  ContentsResponse,
} from "@/features/gitea/client/gitea-api";
import { toSafeRepoUrlPath } from "@/shared/safe-repo-path";
import { isGiteaNotFound } from "./gitea-error";

type GiteaClient = Pick<GiteaApi<unknown>, "repos">;

/** Gitea's page of a file's commits, whatever `limit` asks for. */
const COMMITS_PAGE = 50;
/** The most commits whose files are read before the search gives up. */
const MAX_COMMITS_READ = 50;

/** A file as a write would leave it, and the blob the write replaces. */
interface WrittenFile {
  path: string;
  contentBase64: string;
  /** Absent when the write creates the file. */
  sha?: string;
}

/** The id git gives these bytes. */
function blobSha(contentBase64: string): string {
  const bytes = Buffer.from(contentBase64, "base64");
  return createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
}

/**
 * The commit that made this write, or `undefined` when none did
 * (w23-routine/548). A commit whose answer was lost stays in the history when
 * another write goes on top of it, though the files no longer hold what it
 * wrote.
 *
 * Since `base`, the commit the write was worked out on, the search runs oldest
 * first: the write replaces the files as they were there, so it can only be
 * one of the first commits after it. Without a `base` it runs back from the
 * newest commit to the version the write replaces.
 */
export async function findLandedCommit(
  client: GiteaClient,
  owner: string,
  repo: string,
  files: readonly WrittenFile[],
  base?: string,
): Promise<string | undefined> {
  const [first, ...others] = files.map((file) => ({
    path: file.path,
    replaced: file.sha,
    written: blobSha(file.contentBase64),
  }));
  if (!first) return undefined;
  const blobAt = async (path: string, ref: string) => {
    try {
      const { data } = await client.repos.repoGetContents(
        owner,
        repo,
        toSafeRepoUrlPath(path),
        { ref },
      );
      return (data as ContentsResponse | null)?.sha;
    } catch (error) {
      if (isGiteaNotFound(error)) return undefined;
      throw error;
    }
  };

  const commits = await commitsOf(client, owner, repo, first.path, base);
  if (base) commits.reverse();
  for (const commit of commits.slice(0, MAX_COMMITS_READ)) {
    const blob = await blobAt(first.path, commit);
    if (blob === first.written) {
      const blobs = await Promise.all(
        others.map(({ path }) => blobAt(path, commit)),
      );
      if (others.every(({ written }, index) => written === blobs[index])) {
        return commit;
      }
    }
    if (!base && blob === first.replaced) return undefined;
  }
  return undefined;
}

/** The commits that changed `path`, newest first: all since `base`, or the latest page. */
async function commitsOf(
  client: GiteaClient,
  owner: string,
  repo: string,
  path: string,
  base: string | undefined,
): Promise<string[]> {
  const commits: string[] = [];
  for (let page = 1; ; page += 1) {
    let listed: { sha?: string }[];
    try {
      const { data } = await client.repos.repoGetAllCommits(owner, repo, {
        path,
        page,
        limit: COMMITS_PAGE,
        ...(base && { not: base }),
        stat: false,
        verification: false,
        files: false,
      });
      listed = data ?? [];
    } catch (error) {
      // Gitea answers 404 when no commit it would list changed the path.
      if (isGiteaNotFound(error)) return commits;
      throw error;
    }
    commits.push(...listed.flatMap(({ sha }) => (sha ? [sha] : [])));
    if (!base || listed.length < COMMITS_PAGE) return commits;
  }
}
