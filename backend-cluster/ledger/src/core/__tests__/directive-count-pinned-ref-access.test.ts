import { countDirectivesForRepo } from "@/core/directive-limit";
import { NotFoundError } from "@/shared/errors";

// A count of a pinned commit (`?ref=`, the merge check) reads a FileMap cache
// keyed by commit and shared by every caller of the process, so the caller's
// own Gitea client must vouch for that commit before a cached count is served.
// The cache here is the real in-memory one; the parse is stubbed, since the
// engine needs --experimental-vm-modules and this is about Gitea calls.
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  countLedgerDirectives: async () => 42,
}));

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER_SHA = "89abcdef0123456789abcdef0123456789abcdef";
const MAIN = {
  type: "file",
  path: "main.bean",
  content: Buffer.from("2024-01-01 open Assets:Cash USD\n").toString("base64"),
  encoding: "base64",
};

interface GiteaCall {
  method: string;
  /** The `sha` a commit lookup asked for. */
  sha?: string;
}

/**
 * A Gitea client that records every call. `commit` is the SHA a commit lookup
 * resolves to; `refuse` makes every call fail as Gitea does for a repo the
 * caller cannot read.
 */
function gitea(options: { commit?: string; refuse?: boolean } = {}) {
  const calls: GiteaCall[] = [];
  const answer = <T>(call: GiteaCall, data: T) => {
    calls.push(call);
    return options.refuse
      ? Promise.reject(Object.assign(new Error("Not Found"), { status: 404 }))
      : Promise.resolve({ data });
  };
  const repos = {
    repoGetAllCommits: (
      _owner: string,
      _repo: string,
      query?: { sha?: string },
    ) =>
      answer({ method: "repoGetAllCommits", sha: query?.sha }, [
        { sha: options.commit ?? SHA },
      ]),
    repoGetContents: () => answer({ method: "repoGetContents" }, MAIN),
    repoGetContentsList: () => answer({ method: "repoGetContentsList" }, []),
    repoGetFileContentsPost: () =>
      answer({ method: "repoGetFileContentsPost" }, [MAIN]),
    getTree: () =>
      answer(
        { method: "getTree" },
        { tree: [{ path: "main.bean", type: "blob" }], truncated: false },
      ),
  };
  return { client: { repos } as never, calls };
}

/** An authorized count of `SHA`, which leaves that commit's FileMap cached. */
async function warm(repo: string): Promise<void> {
  await expect(
    countDirectivesForRepo(gitea().client, "alice", repo, SHA),
  ).resolves.toEqual({ count: 42, sha: SHA });
}

describe("counting a pinned commit", () => {
  it("refuses a caller Gitea refuses, even with the commit's files cached", async () => {
    await warm("private-books");
    const stranger = gitea({ refuse: true });

    await expect(
      countDirectivesForRepo(stranger.client, "alice", "private-books", SHA),
    ).rejects.toMatchObject({ status: 404 });
    expect(stranger.calls).toEqual([{ method: "repoGetAllCommits", sha: SHA }]);
  });

  it("serves an authorized caller from the cache with exactly one Gitea call", async () => {
    await warm("books");
    const owner = gitea();

    await expect(
      countDirectivesForRepo(owner.client, "alice", "books", SHA),
    ).resolves.toEqual({ count: 42, sha: SHA });
    expect(owner.calls).toEqual([{ method: "repoGetAllCommits", sha: SHA }]);
  });

  it("looks the commit up once, and never HEAD, when nothing is cached", async () => {
    const owner = gitea();

    await expect(
      countDirectivesForRepo(owner.client, "alice", "fresh-books", SHA),
    ).resolves.toEqual({ count: 42, sha: SHA });
    expect(
      owner.calls.filter((call) => call.method === "repoGetAllCommits"),
    ).toEqual([{ method: "repoGetAllCommits", sha: SHA }]);
  });

  it("refuses a ref that Gitea resolves to a different commit", async () => {
    await warm("branch-books");
    const caller = gitea({ commit: OTHER_SHA });

    await expect(
      countDirectivesForRepo(caller.client, "alice", "branch-books", SHA),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(caller.calls).toEqual([{ method: "repoGetAllCommits", sha: SHA }]);
  });

  it("serves an abbreviated SHA from the full commit's cached files", async () => {
    await warm("short-books");
    const owner = gitea();
    const short = SHA.slice(0, 12);

    await expect(
      countDirectivesForRepo(owner.client, "alice", "short-books", short),
    ).resolves.toEqual({ count: 42, sha: short });
    expect(owner.calls).toEqual([{ method: "repoGetAllCommits", sha: short }]);
  });
});
