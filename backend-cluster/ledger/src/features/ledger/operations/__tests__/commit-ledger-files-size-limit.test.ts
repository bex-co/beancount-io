import { commitLedgerFiles } from "@/features/ledger/operations/commit-ledger-files";
import { getLedgerLimits } from "@/core/backend-v2-limits";

// Every commit through commitLedgerFiles is held to the owner's size limit
// as well as the directive limit (w7/m10): source-slice edits, structured
// entries and receipts (`rawCreates`) all commit here. The real checks run;
// only backend-v2's answer and Gitea are stubbed, Gitea as an in-memory
// repository whose tree reports each blob's size.

const remote = new Map<string, Buffer>();
let head = 0;

jest.mock("@/core/backend-v2-limits", () => ({ getLedgerLimits: jest.fn() }));
const limitMock = getLedgerLimits as jest.Mock;

const conflict = Object.assign(new Error("sha mismatch"), { status: 409 });

/** A Gitea client over `remote`; `beforeCommit` runs before each commit lands. */
function repository(beforeCommit?: (attempt: number) => void) {
  let attempt = 0;
  const commits: string[][] = [];
  const client = {
    repos: {
      repoGetAllCommits: jest.fn(async () => ({ data: [{ sha: `c${head}` }] })),
      getTree: jest.fn(async () => ({
        data: {
          tree: [...remote].map(([path, bytes]) => ({
            path,
            type: "blob",
            size: bytes.length,
          })),
          truncated: false,
        },
      })),
      repoGetContents: jest.fn(async (_o: string, _r: string, path: string) => {
        const bytes = remote.get(path);
        if (!bytes) throw Object.assign(new Error("404"), { status: 404 });
        return {
          data: {
            content: bytes.toString("base64"),
            encoding: "base64",
            sha: `blob-${bytes.length}`,
          },
        };
      }),
      repoChangeFiles: jest.fn(
        async (
          _o: string,
          _r: string,
          body: { files: Array<{ path: string; content: string }> },
        ) => {
          attempt += 1;
          beforeCommit?.(attempt);
          for (const file of body.files) {
            remote.set(file.path, Buffer.from(file.content, "base64"));
          }
          head += 1;
          commits.push(body.files.map((file) => file.path));
        },
      ),
    },
  };
  return { client, commits };
}

const KB = 1024;
const MAIN = "2024-01-01 open Assets:Cash USD\n";
const append = (text: string) =>
  new Map([
    ["main.bean", (current: string | null) => `${current ?? ""}${text}`],
  ]);
const limitKb = (maxRepoSizeKb: number | null) =>
  limitMock.mockResolvedValue({ maxDirectives: null, maxRepoSizeKb });

beforeEach(() => {
  remote.clear();
  head = 1;
  remote.set("main.bean", Buffer.from(MAIN));
  limitMock.mockReset();
});

describe("commitLedgerFiles and the ledger size limit", () => {
  it("refuses a receipt that takes the ledger past the limit, and commits nothing", async () => {
    limitKb(10);
    const { client, commits } = repository();

    await expect(
      commitLedgerFiles(
        client as never,
        "alice",
        "books",
        append('2024-01-02 note Assets:Cash "receipt"\n'),
        "Add receipt",
        {
          ledgerLimits: {},
          rawCreates: [
            {
              path: "documents/r.pdf",
              contentBase64: Buffer.alloc(11 * KB).toString("base64"),
            },
          ],
        },
      ),
    ).rejects.toMatchObject({
      metadata: expect.objectContaining({
        code: "repo_size_limit_exceeded",
        details: expect.objectContaining({ limit: 10, current: 12 }),
      }),
    });
    expect(commits).toEqual([]);
  });

  it("lets an edit that shrinks an over-limit ledger through", async () => {
    remote.set("main.bean", Buffer.alloc(20 * KB, "a"));
    limitKb(10);
    const { client, commits } = repository();

    await commitLedgerFiles(
      client as never,
      "alice",
      "books",
      new Map([["main.bean", () => MAIN]]),
      "Delete entries",
      { ledgerLimits: {} },
    );

    expect(commits).toEqual([["main.bean"]]);
  });

  it("re-checks a retried commit against what that retry would commit, with one limits request", async () => {
    remote.set("main.bean", Buffer.alloc(9 * KB, "a"));
    limitKb(10);
    // A concurrent writer grows the ledger between our read and our commit.
    const { client, commits } = repository((attempt) => {
      if (attempt === 1) {
        remote.set("documents/other.pdf", Buffer.alloc(KB));
        head += 1;
        throw conflict;
      }
    });

    // First attempt: 9 KB → under 10 KB. The retry would make it over.
    await expect(
      commitLedgerFiles(
        client as never,
        "alice",
        "books",
        append("x".repeat(512)),
        "Add entry",
        { ledgerLimits: {} },
      ),
    ).rejects.toMatchObject({
      metadata: expect.objectContaining({ code: "repo_size_limit_exceeded" }),
    });
    expect(commits).toEqual([]);
    // Both attempts measured the tree; backend-v2 was asked once.
    expect(client.repos.getTree).toHaveBeenCalledTimes(2);
    expect(limitMock).toHaveBeenCalledTimes(1);
  });

  it("never measures an exempt request or an unlimited ledger", async () => {
    remote.set("main.bean", Buffer.alloc(20 * KB, "a"));
    limitKb(-1);
    const unlimited = repository();

    await commitLedgerFiles(
      unlimited.client as never,
      "alice",
      "books",
      append("more\n"),
      "Add entry",
      { ledgerLimits: {} },
    );
    expect(unlimited.commits).toHaveLength(1);
    expect(unlimited.client.repos.getTree).not.toHaveBeenCalled();

    limitKb(10);
    const exempt = repository();
    await commitLedgerFiles(
      exempt.client as never,
      "alice",
      "books",
      append("more\n"),
      "Add entry",
      { ledgerLimits: { exempt: true } },
    );
    expect(exempt.commits).toHaveLength(1);
    expect(limitMock).toHaveBeenCalledTimes(1);
  });

  it("fails open when the tree cannot be read", async () => {
    remote.set("main.bean", Buffer.alloc(20 * KB, "a"));
    limitKb(10);
    const { client, commits } = repository();
    client.repos.getTree.mockRejectedValueOnce(new Error("gitea down"));

    await commitLedgerFiles(
      client as never,
      "alice",
      "books",
      append("more\n"),
      "Add entry",
      { ledgerLimits: {} },
    );

    expect(commits).toHaveLength(1);
  });
});
