import { createHash } from "node:crypto";
import type {
  Api as GiteaApi,
  ContentsResponse,
} from "@/features/gitea/client/gitea-api";
import { listAllTreeEntries } from "@/foundation/rustledger/file-map-loader";
import { toSafeRepoUrlPath } from "@/shared/safe-repo-path";
import { isGiteaNotFound } from "./gitea-error";
import { readGiteaFileText } from "./gitea-file-content";

type GiteaClient = Pick<GiteaApi<unknown>, "repos">;

/** Gitea's page of a file's commits, whatever `limit` asks for. */
const COMMITS_PAGE = 50;
/** The most commits whose files are read before the search gives up. */
const MAX_COMMITS_READ = 50;

/** A file as a write would leave it, and the blob the write replaces. */
interface WrittenFile {
  path: string;
  /** `null` for a file the write removes, which needs a `base` to be found. */
  contentBase64: string | null;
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
    written:
      file.contentBase64 === null ? undefined : blobSha(file.contentBase64),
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

  // One listing: an account's documents can be hundreds of files to read.
  const blobsAt = async (ref: string) => {
    const { entries } = await listAllTreeEntries(client, owner, repo, ref);
    return new Map(entries.map(({ path, sha }) => [path, sha]));
  };

  const listed = await commitsOf(client, owner, repo, first.path, base);
  const commits = listed.map(({ sha }) => sha);
  if (base) commits.reverse();
  for (const commit of commits.slice(0, MAX_COMMITS_READ)) {
    const blob = await blobAt(first.path, commit);
    if (blob === first.written) {
      const blobs = others.length > 0 ? await blobsAt(commit) : new Map();
      if (others.every(({ path, written }) => written === blobs.get(path))) {
        return commit;
      }
    }
    if (!base && blob === first.replaced) return undefined;
  }
  return undefined;
}

/**
 * The commit since `base` that made this change, with the commit it was made
 * on, or `undefined` when none did (w23-routine/549).
 *
 * A write that runs again when another one overtakes it commits on a later
 * version than `base`, so its files are not known from there. Its change is:
 * the commit that made it left each file as `changes` leaves the one before.
 * A change that does not apply to that file, and so throws, was not made there.
 */
export async function findCommitOfChange(
  client: GiteaClient,
  owner: string,
  repo: string,
  changes: ReadonlyMap<
    string,
    (current: string | null) => string | Promise<string>
  >,
  base: string,
): Promise<{ commit: string; parent: string } | undefined> {
  const [first] = changes.keys();
  if (first === undefined) return undefined;
  const textAt = async (path: string, ref: string): Promise<string | null> => {
    const url = toSafeRepoUrlPath(path);
    try {
      const { data } = await client.repos.repoGetContents(owner, repo, url, {
        ref,
      });
      // Read as the ledger load reads it, without a leading byte-order mark.
      const text = await readGiteaFileText(
        client.repos as Parameters<typeof readGiteaFileText>[0],
        owner,
        repo,
        url,
        data as ContentsResponse,
        { ref },
      );
      return text.replace(/^\uFEFF/u, "");
    } catch (error) {
      if (isGiteaNotFound(error)) return null;
      throw error;
    }
  };
  const madeBy = async (commit: string, parent: string) => {
    for (const [path, change] of changes) {
      const [before, after] = await Promise.all([
        textAt(path, parent),
        textAt(path, commit),
      ]);
      const changed = await Promise.resolve(before)
        .then(change)
        .catch(() => undefined);
      if (changed === undefined || changed !== after || changed === before) {
        return false;
      }
    }
    return true;
  };

  const commits = await commitsOf(client, owner, repo, first, base);
  for (const { sha, parent } of commits.reverse().slice(0, MAX_COMMITS_READ)) {
    if (parent !== undefined && (await madeBy(sha, parent))) {
      return { commit: sha, parent };
    }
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
): Promise<{ sha: string; parent?: string }[]> {
  const commits: { sha: string; parent?: string }[] = [];
  for (let page = 1; ; page += 1) {
    let listed: { sha?: string; parents?: { sha?: string }[] }[];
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
    commits.push(
      ...listed.flatMap(({ sha, parents }) =>
        sha ? [{ sha, parent: parents?.[0]?.sha }] : [],
      ),
    );
    if (!base || listed.length < COMMITS_PAGE) return commits;
  }
}
