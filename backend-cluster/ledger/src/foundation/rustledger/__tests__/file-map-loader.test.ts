import { NotFoundError, ResourceLimitReachedError } from "@/shared/errors";
import {
  collectSourceFiles,
  extractIncludeDeclarations,
  extractIncludeTargets,
  fetchBeanFileMap,
  fetchProjectedIncludes,
  GITEA_FILE_FETCH_CONCURRENCY,
  globToRegExp,
  isUrlIncludeTarget,
  loadLedgerFileMap,
  requireEntryPoint,
  resolveIncludeTarget,
  MAX_INCLUDE_GLOB_WORK,
  MAX_LEDGER_FILE_MAP_FILES,
  MAX_LEDGER_SOURCE_FILE_BYTES,
  UNDECODABLE_SOURCE,
  type GiteaClientLike,
} from "../file-map-loader";

describe("globToRegExp safety bounds", () => {
  it("rejects oversized or wildcard-heavy include patterns", () => {
    expect(globToRegExp("a".repeat(1025))).toBeNull();
    expect(globToRegExp("*".repeat(65))).toBeNull();
  });

  // w31-routine/247: Python's glob spans folders only for a `**` that is a whole path
  // part; any other run of stars, `***` included, is one `*`.
  it("spans folders only for a `**` that is a whole path part", () => {
    const recursive = globToRegExp("books/**/2024.bean");
    expect(recursive?.test("books/2024.bean")).toBe(true);
    expect(recursive?.test("books/archive/deep/2024.bean")).toBe(true);
    expect(globToRegExp("books/**")?.test("books/archive/2024.bean")).toBe(
      true,
    );
    const triple = globToRegExp("books/***/2024.bean");
    expect(triple?.test("books/archive/2024.bean")).toBe(true);
    expect(triple?.test("books/2024.bean")).toBe(false);
    expect(triple?.test("books/archive/deep/2024.bean")).toBe(false);
    const inPart = globToRegExp("txns/**.bean");
    expect(inPart?.test("txns/a.bean")).toBe(true);
    expect(inPart?.test("txns/sub/b.bean")).toBe(false);
    const prefixed = globToRegExp("txns/2**/*.bean");
    expect(prefixed?.test("txns/2026/a.bean")).toBe(true);
    expect(prefixed?.test("txns/2026/q1/b.bean")).toBe(false);
    expect(globToRegExp("txns/a**")?.test("txns/a/b.bean")).toBe(false);
  });

  // w31-routine/247: a `**/` passes over whole folders only, and a name's leading dot
  // is read only by a pattern part that starts with a literal `.`.
  it("reads `**/` as whole folders and a hidden name only by a dotted part", () => {
    const folders = globToRegExp("t/**/b.bean");
    expect(folders?.test("t/b.bean")).toBe(true);
    expect(folders?.test("t/q1/x/b.bean")).toBe(true);
    expect(folders?.test("t/q1/ab.bean")).toBe(false);
    expect(globToRegExp("t/**/?/*.bean")?.test("t/q1/x.y/a.bean")).toBe(false);
    expect(globToRegExp("t/*.*")?.test("t/.old.bean")).toBe(false);
    expect(globToRegExp("t/*.*")?.test("t/x.y.bean")).toBe(true);
    expect(globToRegExp("**/.h/*.bean")?.test("txns/.h/c.bean")).toBe(true);
    expect(globToRegExp("txns/**/.d.bean")?.test("txns/.d.bean")).toBe(true);
  });

  it("matches character classes without a backtracking RegExp", () => {
    const pattern = globToRegExp("accounts/[!0-9]?.bean");
    expect(pattern?.test("accounts/ab.bean")).toBe(true);
    expect(pattern?.test("accounts/1b.bean")).toBe(false);
    expect(globToRegExp("accounts/[z-a].bean")).toBeNull();
  });

  // Python's glob (and backend-v2's `globMatches`, which restates this rule)
  // reads a `]` right after `[` or `[!` as a literal class member, and
  // splits a pattern on `/` even inside a class, so a class the `/` cuts
  // short is a literal `[`. Reading the first `]` as the close made
  // `[]].bean` load a file named `[].bean` here while backend-v2 guarded
  // `].bean` as the included one.
  it("reads a leading `]` in a class as a member, as Python's glob does", () => {
    const bracket = globToRegExp("accounts/[]].bean");
    expect(bracket?.test("accounts/].bean")).toBe(true);
    expect(bracket?.test("accounts/[].bean")).toBe(false);
    const negated = globToRegExp("accounts/[!]].bean");
    expect(negated?.test("accounts/].bean")).toBe(false);
    expect(negated?.test("accounts/x.bean")).toBe(true);
    const pair = globToRegExp("accounts/[]a].bean");
    expect(pair?.test("accounts/].bean")).toBe(true);
    expect(pair?.test("accounts/a.bean")).toBe(true);
    expect(pair?.test("accounts/b.bean")).toBe(false);
    const negatedPair = globToRegExp("accounts/[!]a].bean");
    expect(negatedPair?.test("accounts/b.bean")).toBe(true);
    expect(negatedPair?.test("accounts/].bean")).toBe(false);
    expect(negatedPair?.test("accounts/a.bean")).toBe(false);
    // No second `]`: the class never closes, so `[` is a literal.
    expect(globToRegExp("accounts/[].bean")?.test("accounts/[].bean")).toBe(
      true,
    );
    expect(globToRegExp("accounts/[!].bean")?.test("accounts/[!].bean")).toBe(
      true,
    );
  });

  it("cuts a class short at a `/`, as Python's glob splits the pattern", () => {
    const pattern = globToRegExp("x[a/b]y");
    expect(pattern?.test("x[a/b]y")).toBe(true);
    expect(pattern?.test("xay")).toBe(false);
    expect(pattern?.test("xy")).toBe(false);
  });

  // w21/657: Python's glob skips hidden names, which rustledger's matched.
  it("never lets a wildcard match a hidden file or directory name", () => {
    const pattern = globToRegExp("y/*.bean");
    expect(pattern?.test("y/a.bean")).toBe(true);
    expect(pattern?.test("y/.hidden.bean")).toBe(false);
    expect(globToRegExp("y/?hidden.bean")?.test("y/.hidden.bean")).toBe(false);
    expect(globToRegExp("y/[.]hidden.bean")?.test("y/.hidden.bean")).toBe(
      false,
    );
    expect(globToRegExp("**/*.bean")?.test(".archive/old.bean")).toBe(false);
    expect(globToRegExp("y/**/*.bean")?.test("y/.d/x.bean")).toBe(false);
    // A dot inside a name is ordinary; a literal leading dot opts in.
    expect(pattern?.test("y/a.b.bean")).toBe(true);
    expect(globToRegExp("y/.*.bean")?.test("y/.hidden.bean")).toBe(true);
    expect(globToRegExp(".archive/*.bean")?.test(".archive/old.bean")).toBe(
      true,
    );
  });

  it("rejects a hostile non-match without exponential backtracking", () => {
    const pattern = globToRegExp(`${"a*".repeat(30)}b`);
    expect(pattern?.test("a".repeat(256))).toBe(false);
  });
});

function b64(text: string): string {
  return Buffer.from(text, "utf-8").toString("base64");
}

/** Build a mock Gitea client backed by an in-memory repo tree + file contents. */
function mockClient(
  tree: Array<{ path: string; type: string }>,
  contents: Record<string, string>,
  opts: { truncatePages?: number; treeSha?: string } = {},
): { client: GiteaClientLike; getTree: jest.Mock; repoGetContents: jest.Mock } {
  const getTree = jest.fn(
    async (
      _owner: string,
      _repo: string,
      _sha: string,
      query?: { page?: number },
    ) => {
      const page = query?.page ?? 1;
      const truncated = page < (opts.truncatePages ?? 1);
      // Serve the whole tree on the last page; earlier pages are empty stubs.
      return {
        data: { sha: opts.treeSha, tree: truncated ? [] : tree, truncated },
      };
    },
  );
  const repoGetContents = jest.fn(
    async (_owner: string, _repo: string, filepath: string) => ({
      data: {
        type: "file",
        encoding: "base64",
        content: b64(
          contents[filepath] ??
            contents[
              filepath
                .split("/")
                .map((segment) => decodeURIComponent(segment))
                .join("/")
            ],
        ),
      },
    }),
  );
  return {
    client: { repos: { getTree, repoGetContents } },
    getTree,
    repoGetContents,
  };
}

describe("loadLedgerFileMap", () => {
  it("treats Object.prototype names only as real own-path entries", () => {
    const missing = { "main.bean": 'include "constructor"\n' };
    expect(collectSourceFiles(missing, "main.bean")).toEqual(["main.bean"]);
    expect(() =>
      requireEntryPoint(missing, "alice", "book", "valueOf"),
    ).toThrow(NotFoundError);

    const present = Object.assign(Object.create(null), missing, {
      constructor: "2024-01-01 open Assets:Cash USD\n",
    });
    expect(collectSourceFiles(present, "main.bean")).toEqual([
      "constructor",
      "main.bean",
    ]);
  });

  it("collects only .bean/.beancount blobs, decodes base64, and returns the entry point", async () => {
    const { client, repoGetContents } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "accounts/opens.beancount", type: "blob" },
        { path: "accounts", type: "tree" },
        { path: "README.md", type: "blob" },
        { path: "receipts/r.pdf", type: "blob" },
      ],
      {
        "main.bean": 'include "accounts/opens.beancount"\n',
        "accounts/opens.beancount": "2024-01-01 open Assets:Cash USD\n",
      },
    );

    const result = await loadLedgerFileMap(client, "alice", "book");

    expect(result.entryPoint).toBe("main.bean");
    expect(Object.keys(result.files).sort()).toEqual([
      "accounts/opens.beancount",
      "main.bean",
    ]);
    expect(result.files["main.bean"]).toContain("include");
    expect(result.files["accounts/opens.beancount"]).toContain(
      "open Assets:Cash",
    );
    expect(result.sourceFiles).toEqual([
      "accounts/opens.beancount",
      "main.bean",
    ]);
    // README.md and receipts/r.pdf and the tree entry are excluded.
    expect(repoGetContents).toHaveBeenCalledTimes(2);
  });

  it("loads an oversized content:null blob through the raw endpoint", async () => {
    const getTree = jest.fn(async () => ({
      data: {
        tree: [{ path: "main.bean", type: "blob" }],
        truncated: false,
      },
    }));
    const repoGetContents = jest.fn(async () => ({
      data: { path: "main.bean", content: null, sha: "large-sha" },
    }));
    const repoGetRawFileOrLfs = jest.fn(async () => ({
      data: new Blob(['option "title" "Large"\n']),
    }));
    const client: GiteaClientLike = {
      repos: { getTree, repoGetContents, repoGetRawFileOrLfs },
    };

    const result = await loadLedgerFileMap(client, "alice", "book");

    expect(result.files["main.bean"]).toBe('option "title" "Large"\n');
    expect(repoGetRawFileOrLfs).toHaveBeenCalledWith(
      "alice",
      "book",
      "main.bean",
      undefined,
      { format: "raw" },
    );
  });

  it("rejects a raw source blob above the per-file byte budget before decoding", async () => {
    const client: GiteaClientLike = {
      repos: {
        getTree: async () => ({
          data: {
            tree: [{ path: "main.bean", type: "blob" }],
            truncated: false,
          },
        }),
        repoGetContents: async () => ({
          data: { path: "main.bean", content: null, sha: "large-sha" },
        }),
        repoGetRawFileOrLfs: async () =>
          new Response("x".repeat(MAX_LEDGER_SOURCE_FILE_BYTES + 1)) as never,
      },
    };

    await expect(
      loadLedgerFileMap(client, "alice", "book"),
    ).rejects.toBeInstanceOf(ResourceLimitReachedError);
  });

  it("uses declared tree sizes to reject an oversized source before fetching it", async () => {
    const repoGetContents = jest.fn();
    const client: GiteaClientLike = {
      repos: {
        getTree: async () => ({
          data: {
            tree: [
              {
                path: "main.bean",
                type: "blob",
                size: MAX_LEDGER_SOURCE_FILE_BYTES + 1,
              },
            ],
            truncated: false,
          },
        }),
        repoGetContents,
      },
    };

    await expect(
      fetchBeanFileMap(client, "alice", "book"),
    ).rejects.toBeInstanceOf(ResourceLimitReachedError);
    expect(repoGetContents).not.toHaveBeenCalled();
  });

  it("rejects a repository-wide bean sweep above the loaded-file budget", async () => {
    const paths = Array.from(
      { length: MAX_LEDGER_FILE_MAP_FILES + 1 },
      (_, index) => ({ path: `books/${index}.bean`, type: "blob" }),
    );
    const repoGetContents = jest.fn();
    const client: GiteaClientLike = {
      repos: {
        getTree: async () => ({ data: { tree: paths, truncated: false } }),
        repoGetContents,
      },
    };

    await expect(
      fetchBeanFileMap(client, "alice", "book"),
    ).rejects.toBeInstanceOf(ResourceLimitReachedError);
    expect(repoGetContents).not.toHaveBeenCalled();
  });

  it("rejects aggregate include-glob work above the matcher budget", async () => {
    const hostilePattern = `${"a*".repeat(30)}b`;
    const candidates = Array.from({ length: 800 }, (_, index) => ({
      path: `${"a".repeat(240)}-${index}.txt`,
      type: "blob",
    }));
    const { client } = mockClient(
      [{ path: "main.bean", type: "blob" }, ...candidates],
      { "main.bean": `include "${hostilePattern}"\n` },
    );

    await expect(
      fetchBeanFileMap(client, "alice", "book"),
    ).rejects.toMatchObject({
      metadata: expect.objectContaining({ limit: MAX_INCLUDE_GLOB_WORK }),
    });
  });

  it("rejects a broad glob before fetching more candidate files than allowed", async () => {
    const candidates = Array.from(
      { length: MAX_LEDGER_FILE_MAP_FILES + 1 },
      (_, index) => ({ path: `attachments/${index}.txt`, type: "blob" }),
    );
    const { client, repoGetContents } = mockClient(
      [{ path: "main.bean", type: "blob" }, ...candidates],
      { "main.bean": 'include "**"\n' },
    );

    await expect(
      fetchBeanFileMap(client, "alice", "book"),
    ).rejects.toBeInstanceOf(ResourceLimitReachedError);
    expect(repoGetContents).toHaveBeenCalledTimes(1);
  });

  it('loads a non-.bean file reached via `include` (include "accounts.txt")', async () => {
    const { client, repoGetContents } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "accounts.txt", type: "blob" },
        { path: "prices", type: "blob" }, // extensionless, also included
        { path: "ignored.txt", type: "blob" }, // present but NOT included
      ],
      {
        "main.bean": 'include "accounts.txt"\ninclude "prices"\n',
        "accounts.txt": "2024-01-01 open Assets:Cash USD\n",
        prices: "2024-01-01 price HOOL 10 USD\n",
      },
    );

    const result = await loadLedgerFileMap(client, "alice", "book");

    expect(Object.keys(result.files).sort()).toEqual([
      "accounts.txt",
      "main.bean",
      "prices",
    ]);
    // main.bean (bean sweep) + the two included non-bean files; ignored.txt not fetched.
    expect(repoGetContents).toHaveBeenCalledTimes(3);
    expect(repoGetContents).not.toHaveBeenCalledWith(
      "alice",
      "book",
      "ignored.txt",
      undefined,
    );
  });

  it("resolves an include relative to the including file's directory", async () => {
    const { client } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "sub/ledger.bean", type: "blob" },
        { path: "sub/accounts.txt", type: "blob" },
      ],
      {
        "main.bean": 'include "sub/ledger.bean"\n',
        // relative target -> resolves to sub/accounts.txt, NOT accounts.txt
        "sub/ledger.bean": 'include "accounts.txt"\n',
        "sub/accounts.txt": "2024-01-01 open Assets:Cash USD\n",
      },
    );
    const result = await loadLedgerFileMap(client, "alice", "book");
    expect(Object.keys(result.files).sort()).toEqual([
      "main.bean",
      "sub/accounts.txt",
      "sub/ledger.bean",
    ]);
  });

  it("follows transitive non-.bean includes", async () => {
    const { client } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "a.txt", type: "blob" },
        { path: "b.txt", type: "blob" },
      ],
      {
        "main.bean": 'include "a.txt"\n',
        "a.txt": 'include "b.txt"\n',
        "b.txt": "2024-01-01 open Assets:Cash USD\n",
      },
    );
    const result = await loadLedgerFileMap(client, "alice", "book");
    expect(Object.keys(result.files).sort()).toEqual([
      "a.txt",
      "b.txt",
      "main.bean",
    ]);
  });

  it("follows a chain of non-.bean includes to any depth, as stock does (w31-routine/461)", async () => {
    // Each file is a level deeper than the last; a bound of 100 passes left
    // f100.txt unread, so the engine reported it missing.
    const depth = 105;
    const contents: Record<string, string> = {
      "main.bean": 'include "c/f0.txt"\n',
    };
    for (let n = 0; n < depth; n += 1) {
      contents[`c/f${n}.txt`] =
        n + 1 < depth ? `include "f${n + 1}.txt"\n` : "; last\n";
    }
    const { client } = mockClient(
      Object.keys(contents).map((path) => ({ path, type: "blob" })),
      contents,
    );

    const loaded = await loadLedgerFileMap(client, "alice", "book");
    expect(Object.keys(loaded.files)).toHaveLength(depth + 1);
    expect(loaded.sourceFiles).toHaveLength(depth + 1);

    // The write preview walks the same way from the file a write changes.
    const head = await fetchBeanFileMap(client, "alice", "book");
    const projected = await fetchProjectedIncludes(client, "alice", "book", {
      files: { "main.bean": contents["main.bean"] },
      repoPaths: head.repoPaths,
      ref: head.ref,
      written: new Set(["main.bean"]),
      deleted: new Set(),
    });
    expect(Object.keys(projected)).toHaveLength(depth + 1);
    expect(projected[`c/f${depth - 1}.txt`]).toBe("; last\n");
  });

  it("expands a glob include (accounts/*.txt) to all matching repo blobs (#7)", async () => {
    const { client } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "accounts/a.txt", type: "blob" },
        { path: "accounts/b.txt", type: "blob" },
        { path: "accounts/nested/c.txt", type: "blob" }, // * does not cross /
        { path: "accounts/note.md", type: "blob" }, // wrong extension
        { path: "other.txt", type: "blob" }, // wrong directory
      ],
      {
        "main.bean": 'include "accounts/*.txt"\n',
        "accounts/a.txt": "2024-01-01 open Assets:A USD\n",
        "accounts/b.txt": "2024-01-01 open Assets:B USD\n",
      },
    );
    const result = await loadLedgerFileMap(client, "alice", "book");
    expect(Object.keys(result.files)).toEqual([
      "accounts/a.txt",
      "accounts/b.txt",
      "main.bean",
    ]);
  });

  it("expands a recursive glob include (accounts/**/*.txt)", async () => {
    const { client } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "accounts/a.txt", type: "blob" },
        { path: "accounts/nested/c.txt", type: "blob" },
      ],
      {
        "main.bean": 'include "accounts/**/*.txt"\n',
        "accounts/a.txt": "2024-01-01 open Assets:A USD\n",
        "accounts/nested/c.txt": "2024-01-01 open Assets:C USD\n",
      },
    );
    const result = await loadLedgerFileMap(client, "alice", "book");
    expect(Object.keys(result.files)).toEqual([
      "accounts/a.txt",
      "accounts/nested/c.txt",
      "main.bean",
    ]);
  });

  it("does not throw on a malformed glob include (reversed char-class range) (#4)", async () => {
    // `[z-a]` is an invalid RegExp range; a user-editable ledger must not 500.
    const { client } = mockClient([{ path: "main.bean", type: "blob" }], {
      "main.bean": 'include "[z-a].txt"\n',
    });
    const result = await loadLedgerFileMap(client, "alice", "book");
    // Loads nothing extra; the engine will report a normal "no match" error.
    expect(Object.keys(result.files)).toEqual(["main.bean"]);
  });

  it("returns files in DETERMINISTIC (sorted) key order regardless of fetch order (#5)", async () => {
    // Tree lists b before a; parallel fetch could insert either order. The
    // result must be sorted so the source-slice file walk is deterministic.
    const { client } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "z.bean", type: "blob" },
        { path: "a.bean", type: "blob" },
        { path: "m.bean", type: "blob" },
      ],
      {
        "main.bean": "\n",
        "z.bean": "\n",
        "a.bean": "\n",
        "m.bean": "\n",
      },
    );
    const result = await loadLedgerFileMap(client, "alice", "book");
    expect(Object.keys(result.files)).toEqual([
      "a.bean",
      "m.bean",
      "main.bean",
      "z.bean",
    ]);
    // The repo-wide FileMap remains cacheable, while the entry-point closure
    // does not expose unrelated bean files as ledger sources.
    expect(result.sourceFiles).toEqual(["main.bean"]);
  });

  it("bounds concurrent fetches for the repository-wide bean sweep", async () => {
    const paths = Array.from(
      { length: GITEA_FILE_FETCH_CONCURRENCY + 3 },
      (_, index) => `ledger-${index}.bean`,
    );
    let active = 0;
    let maxActive = 0;
    let releaseFetches: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseFetches = resolve;
    });
    const repoGetContents = jest.fn(async (_owner, _repo, path: string) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await gate;
      active -= 1;
      return { data: { encoding: "base64", content: b64(path) } };
    });
    const client: GiteaClientLike = {
      repos: {
        getTree: async () => ({
          data: {
            tree: paths.map((path) => ({ path, type: "blob" })),
            truncated: false,
          },
        }),
        repoGetContents,
      },
    };

    const loading = fetchBeanFileMap(client, "alice", "book");
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(active).toBe(GITEA_FILE_FETCH_CONCURRENCY);
    expect(maxActive).toBe(GITEA_FILE_FETCH_CONCURRENCY);
    releaseFetches?.();
    await expect(loading).resolves.toBeDefined();
    expect(repoGetContents).toHaveBeenCalledTimes(paths.length);
  });

  it("also bounds concurrent fetches for non-bean include batches", async () => {
    const includePaths = Array.from(
      { length: GITEA_FILE_FETCH_CONCURRENCY + 3 },
      (_, index) => `accounts-${index}.txt`,
    );
    let active = 0;
    let maxActive = 0;
    let releaseFetches: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseFetches = resolve;
    });
    const repoGetContents = jest.fn(
      async (_owner: string, _repo: string, path: string) => {
        if (path === "main.bean") {
          return {
            data: {
              encoding: "base64",
              content: b64(
                includePaths.map((item) => `include "${item}"`).join("\n"),
              ),
            },
          };
        }
        active += 1;
        maxActive = Math.max(maxActive, active);
        await gate;
        active -= 1;
        return { data: { encoding: "base64", content: b64("") } };
      },
    );
    const client: GiteaClientLike = {
      repos: {
        getTree: async () => ({
          data: {
            tree: ["main.bean", ...includePaths].map((path) => ({
              path,
              type: "blob",
            })),
            truncated: false,
          },
        }),
        repoGetContents,
      },
    };

    const loading = fetchBeanFileMap(client, "alice", "book");
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(active).toBe(GITEA_FILE_FETCH_CONCURRENCY);
    expect(maxActive).toBe(GITEA_FILE_FETCH_CONCURRENCY);
    releaseFetches?.();
    const result = await loading;
    expect(Object.keys(result.files)).toHaveLength(includePaths.length + 1);
    expect(repoGetContents).toHaveBeenCalledTimes(includePaths.length + 1);
  });

  it("tracks only the transitive entry-point closure across globs and cycles", async () => {
    const { client } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "books/a.bean", type: "blob" },
        { path: "books/b.bean", type: "blob" },
        { path: "scratch.bean", type: "blob" },
      ],
      {
        "main.bean": 'include "books/*.bean"\n',
        "books/a.bean": 'include "../main.bean"\n',
        "books/b.bean": "2024-01-01 open Assets:Cash USD\n",
        "scratch.bean": "2024-01-01 open Assets:Hidden USD\n",
      },
    );

    const result = await loadLedgerFileMap(client, "alice", "book");

    expect(Object.keys(result.files)).toContain("scratch.bean");
    expect(result.sourceFiles).toEqual([
      "books/a.bean",
      "books/b.bean",
      "main.bean",
    ]);
  });

  // w23-routine/533
  it("follows includes written with Windows separators", async () => {
    const contents = {
      "main.bean":
        'include "books\\\\2026.bean"\ninclude "a\\\\1.txt"\ninclude "lists\\\\*.txt"\n',
      "books/2026.bean": 'include "..\\\\shared.bean"\n',
      "shared.bean": "",
      "a/1.txt": 'include "b\\\\2.txt"\n',
      "a/b/2.txt": "",
      "lists/x.txt": "",
      "notes.txt": "nothing includes this",
    };
    const { client } = mockClient(
      Object.keys(contents).map((path) => ({ path, type: "blob" })),
      contents,
    );
    const { files, sourceFiles } = await loadLedgerFileMap(
      client,
      "alice",
      "books",
    );
    const reached = [
      "a/1.txt",
      "a/b/2.txt",
      "books/2026.bean",
      "lists/x.txt",
      "main.bean",
      "shared.bean",
    ];
    expect(Object.keys(files)).toEqual(reached);
    expect(sourceFiles).toEqual(reached);
  });

  it("asks the repository for no path outside the ledger, nor one holding a `\\`", async () => {
    const contents = {
      "main.bean":
        'include "..\\\\..\\\\x.txt"\ninclude "/..\\\\x.txt"\ninclude "a\\\\b.txt"\n',
      "x.txt": "",
      "a\\b.txt": "",
    };
    const { client, repoGetContents } = mockClient(
      Object.keys(contents).map((path) => ({ path, type: "blob" })),
      contents,
    );
    const { sourceFiles } = await loadLedgerFileMap(client, "alice", "books");
    expect(sourceFiles).toEqual(["main.bean"]);
    expect(repoGetContents.mock.calls.map((call) => call[2])).toEqual([
      "main.bean",
    ]);
  });

  it("does not fetch an include target that is not in the repo (typo)", async () => {
    const { client, repoGetContents } = mockClient(
      [{ path: "main.bean", type: "blob" }],
      { "main.bean": 'include "missing.txt"\n' },
    );
    const result = await loadLedgerFileMap(client, "alice", "book");
    expect(Object.keys(result.files)).toEqual(["main.bean"]);
    // Only main.bean is fetched; the missing target is left for the engine to report.
    expect(repoGetContents).toHaveBeenCalledTimes(1);
  });

  it("ignores a commented-out include line", async () => {
    const { client } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "secret.txt", type: "blob" },
      ],
      {
        "main.bean":
          '; include "secret.txt"\n2024-01-01 open Assets:Cash USD\n',
      },
    );
    const result = await loadLedgerFileMap(client, "alice", "book");
    expect(Object.keys(result.files)).toEqual(["main.bean"]);
  });

  it("honors a custom entry point", async () => {
    const { client } = mockClient([{ path: "ledger.bean", type: "blob" }], {
      "ledger.bean": "2024-01-01 open Assets:Cash USD\n",
    });
    const result = await loadLedgerFileMap(client, "alice", "book", {
      entryPoint: "ledger.bean",
    });
    expect(result.entryPoint).toBe("ledger.bean");
    expect(Object.keys(result.files)).toEqual(["ledger.bean"]);
  });

  it("throws NotFoundError when the entry point is missing", async () => {
    const { client } = mockClient([{ path: "other.bean", type: "blob" }], {
      "other.bean": "\n",
    });
    await expect(loadLedgerFileMap(client, "alice", "book")).rejects.toThrow(
      NotFoundError,
    );
  });

  it("passes the requested ref through to tree + content reads", async () => {
    const { client, getTree, repoGetContents } = mockClient(
      [{ path: "main.bean", type: "blob" }],
      { "main.bean": "\n" },
    );
    await loadLedgerFileMap(client, "alice", "book", { ref: "abc123" });
    expect(getTree).toHaveBeenCalledWith(
      "alice",
      "book",
      "abc123",
      expect.objectContaining({ recursive: true }),
    );
    expect(repoGetContents).toHaveBeenCalledWith("alice", "book", "main.bean", {
      ref: "abc123",
    });
  });

  it("paginates the tree until not truncated", async () => {
    const { client, getTree, repoGetContents } = mockClient(
      [{ path: "main.bean", type: "blob" }],
      { "main.bean": "\n" },
      {
        truncatePages: 3,
        treeSha: "resolved-sha",
      }, // pages 1 and 2 truncated, page 3 serves the tree
    );
    const result = await loadLedgerFileMap(client, "alice", "book");
    expect(result.files["main.bean"]).toBeDefined();
    expect(getTree).toHaveBeenCalledTimes(3);
    expect(getTree.mock.calls.map((call) => call[2])).toEqual([
      "HEAD",
      "resolved-sha",
      "resolved-sha",
    ]);
    expect(repoGetContents).toHaveBeenCalledWith("alice", "book", "main.bean", {
      ref: "resolved-sha",
    });
  });

  it("rejects rather than caching or parsing an incomplete bounded tree", async () => {
    const { client, getTree, repoGetContents } = mockClient(
      [{ path: "main.bean", type: "blob" }],
      { "main.bean": "\n" },
      { truncatePages: 101 },
    );

    await expect(loadLedgerFileMap(client, "alice", "book")).rejects.toThrow(
      "pagination safety bound",
    );
    expect(getTree).toHaveBeenCalledTimes(100);
    expect(repoGetContents).not.toHaveBeenCalled();
  });
});

describe("include targets", () => {
  it("recognizes a URL target by its scheme", () => {
    expect(isUrlIncludeTarget("https://beancount.io/prices/BTC-USD")).toBe(
      true,
    );
    expect(isUrlIncludeTarget("S3://bucket/prices.bean")).toBe(true);
    expect(isUrlIncludeTarget("accounts/opens.bean")).toBe(false);
    expect(isUrlIncludeTarget("accounts//opens.bean")).toBe(false);
    expect(isUrlIncludeTarget("/abs/opens.bean")).toBe(false);
  });

  it("still collapses an incidental `//` in a repository path", () => {
    expect(resolveIncludeTarget("main.bean", "accounts//opens.bean")).toBe(
      "accounts/opens.bean",
    );
    expect(
      resolveIncludeTarget("books/main.bean", "..//shared//opens.bean"),
    ).toBe("shared/opens.bean");
  });

  // w23-routine/533: the paths the live engine reads for each target; stock
  // takes a `\` for a folder separator only on Windows.
  it.each([
    ["main.bean", "txns\\2026.bean", "txns/2026.bean"],
    ["main.bean", ".\\x.bean", "x.bean"],
    ["books/index.bean", "..\\x.bean", "x.bean"],
    ["books/index.bean", "y\\x.bean", "books/y/x.bean"],
    ["main.bean", "a\\b/c.bean", "a/b/c.bean"],
    ["main.bean", "a\\b/../c.bean", "a/c.bean"],
    ["main.bean", "txns\\\\2026.bean", "txns/2026.bean"],
    ["main.bean", "C:\\books\\x.bean", "C:/books/x.bean"],
    ["books/index.bean", "C:\\books\\x.bean", "books/C:/books/x.bean"],
    ["books/index.bean", "\\x.bean", "books/x.bean"],
    ["books/index.bean", "/y\\x.bean", "y/x.bean"],
    ["main.bean", "x.bean\\", "x.bean"],
    ["main.bean", "x.bean/", "x.bean"],
    ["main.bean", "..\\..\\x.bean", "../../x.bean"],
    ["main.bean", "/../x.bean", "../x.bean"],
    ["main.bean", "/", "."],
    ["main.bean", "\\", "."],
    ["main.bean", "txns\\*.bean", "txns/*.bean"],
    ["books/index.bean", "..\\txns\\**\\[a-m]?.bean", "txns/**/[a-m]?.bean"],
  ])("in %s, %j is %s, as the engine reads it", (file, target, path) => {
    expect(resolveIncludeTarget(file, target)).toBe(path);
  });

  it("reports each include with its line", () => {
    expect(
      extractIncludeDeclarations(
        'option "title" "T"\ninclude "a.bean"\n\n  include "https://x.example/b"\n',
      ),
    ).toEqual([
      { target: "a.bean", line: 2 },
      { target: "https://x.example/b", line: 4 },
    ]);
  });

  // w31-routine/285: stock's parser, recovering from a syntax error on a line, reads
  // an `include` after the token it refused, so the file is loaded; and it
  // refuses an `include` with another declaration after its path. Stock
  // 3.2.3's loader on the same text.
  it.each<[string, string[]]>([
    ['// include "sub.bean"', ["sub.bean"]],
    ['-- include "sub.bean"', ["sub.bean"]],
    ['TODO: include "sub.bean"', ["sub.bean"]],
    ['x include "sub.bean"', ["sub.bean"]],
    ['#TODO include "sub.bean"', ["sub.bean"]],
    ['option "title" "x" include "sub.bean"', ["sub.bean"]],
    [
      'plugin "beancount.plugins.auto_accounts" include "sub.bean"',
      ["sub.bean"],
    ],
    ['pushmeta k1: include "sub.bean"', ["sub.bean"]],
    ['include "a.bean" include "sub.bean"', ["sub.bean"]],
    ['#TODO include "a.bean" include "sub.bean"', ["sub.bean"]],
    // Controls: a comment, a line stock skips, and a statement it refuses.
    ['; include "sub.bean"', []],
    ['* include "sub.bean"', []],
    ['# include "sub.bean"', []],
    ['// include "sub.bean" junk', []],
    ['"include "sub.bean"', []],
  ])("reads the include stock's parser loads on %j", (line, targets) => {
    expect(
      extractIncludeDeclarations(
        ['option "title" "T"', line, 'include "z.bean"', ""].join("\n"),
      ),
    ).toEqual([
      ...targets.map((target) => ({ target, line: 2 })),
      { target: "z.bean", line: 3 },
    ]);
  });

  // w31-routine/286: stock's grammar takes one quoted path after `include`, then the
  // line's end or a `;` comment, and its loader loads nothing for any other
  // line. Stock 3.2.3's loader on the same text.
  it.each<[string, string[]]>([
    ['include "sub.bean" "sub2.bean"', []],
    ['include "sub.bean" #archived', []],
    ['include "sub.bean" ^old', []],
    ['include "sub.bean", "sub2.bean"', []],
    ['include "sub.bean" 2024', []],
    ['include "sub.bean" # archived', []],
    ['include "sub.bean" // archived', []],
    ['include "sub.bean" (old)', []],
    ['include "sub.bean" archived', []],
    ['include "s*.bean" extra', []],
    ['include "sub.bean" 1,00', []],
    ['include "sub.bean" true', []],
    ['include "sub.bean" 2026-02-30', []],
    ['include "sub.bean" #archived ; note', []],
    ['include "sub.bean" archived\r', []],
    // w31-routine/294: a token written against the keyword, which stock's lexer
    // reads as one of its own; a doubled keyword is read from the second.
    ['include1 "sub.bean"', []],
    ['includes "sub.bean"', []],
    ['include- "sub.bean"', []],
    ['include"q" "sub.bean"', []],
    ['includeinclude "sub.bean"', ["sub.bean"]],
    ['pushtaginclude "sub.bean"', ["sub.bean"]],
    ['#TODO includeinclude "sub.bean"', ["sub.bean"]],
    ['pushmeta1 include "sub.bean"', ["sub.bean"]],
    // Controls: nothing after the path but space and a comment.
    ['include "sub.bean"', ["sub.bean"]],
    ['include "sub.bean" ; note', ["sub.bean"]],
    ['include "sub.bean";note', ["sub.bean"]],
    ['include "sub.bean" \t\r', ["sub.bean"]],
    // w31-routine/553: whitespace between `include` and `"..."` is optional,
    // and string escapes decode as in Beancount's C lexer.
    ['include"sub.bean"', ["sub.bean"]],
    ['include"sub.txt"', ["sub.txt"]],
    ['  include"sub.bean"', ["sub.bean"]],
    ['include"sub.bean";note', ["sub.bean"]],
    ['include"sub.bean" ; note', ["sub.bean"]],
    ['include"a\\"b.bean"', ['a"b.bean']],
    ['include "a\\\\b.bean"', ["a\\b.bean"]],
    ['include"s\\ub.bean"', ["sub.bean"]],
    ['include"s\\tb.bean"', ["s\tb.bean"]],
    ['include"myinclude"', ["myinclude"]],
    ['// include"sub.bean"', ["sub.bean"]],
    ['option"title""t" include"sub.bean"', ["sub.bean"]],
    ['include"a.bean" include"sub.bean"', ["sub.bean"]],
    ['include"a.bean"include"sub.bean"', ["sub.bean"]],
    ['includeinclude"sub.bean"', ["sub.bean"]],
    ['2026-01-31 include"sub.bean"', ["sub.bean"]],
    ['2026-02-01 * "a" include"sub.bean"', ["sub.bean"]],
    ['include"sub.bean" junk', []],
    ['myinclude"sub.bean"', []],
    ['// myinclude"sub.bean"', []],
  ])("loads what stock's loader loads for %j", (line, targets) => {
    expect(
      extractIncludeDeclarations(
        ['option "title" "T"', line, 'include "z.bean"', ""].join("\n"),
      ),
    ).toEqual([
      ...targets.map((target) => ({ target, line: 2 })),
      { target: "z.bean", line: 3 },
    ]);
  });

  it("refuses an indented include with trailing text both inside a dated directive and standalone (w31-routine/604)", () => {
    // Stock Beancount 3.2.3 refuses an indented include with trailing non-comment
    // text whether inside a dated directive or standalone (after a blank line or
    // comment), loading nothing; clean indented includes still load.
    const text = (...lines: string[]) =>
      extractIncludeTargets(
        ['2026-09-02 * "x"', "  Assets:Cash  1 USD", ...lines, ""].join("\n"),
      );
    // Stock drops the transaction at the include, then refuses the include.
    expect(text('  include "sub.bean" archived')).toEqual([]);
    expect(text("  ; note", '  include "sub.bean" #x')).toEqual([]);
    // It loads one read clean (w31-routine/285).
    expect(text('  include "sub.bean"')).toEqual(["sub.bean"]);
    // Standalone indented: clean or comment-suffixed loads; trailing tokens do not.
    expect(text("", '  include "sub.bean"')).toEqual(["sub.bean"]);
    expect(text("", '  include "sub.bean" ; note')).toEqual(["sub.bean"]);
    expect(text("", '  include"sub.bean"')).toEqual(["sub.bean"]);
    expect(text("", '  include "sub.bean" extra')).toEqual([]);
    expect(text("", '  include "sub.bean" archived')).toEqual([]);
    expect(text("; note", '  include "sub.bean" archived')).toEqual([]);
    expect(text("", '  include "sub.bean" "sub2.bean"')).toEqual([]);
    expect(text("", '  include "sub.bean" #archived')).toEqual([]);
    expect(text("", '  include "sub.bean" # archived')).toEqual([]);
    expect(text("", '\tinclude "sub.bean" extra')).toEqual([]);
    expect(text("", '  include"sub.bean" extra')).toEqual([]);
    expect(text("", '  include "sub*.bean" extra')).toEqual([]);
    expect(
      text("", '  include "sub.bean" extra', '  include "sub2.bean"'),
    ).toEqual(["sub2.bean"]);
    expect(extractIncludeTargets('\uFEFF  include "sub.bean" extra\n')).toEqual(
      [],
    );
    expect(extractIncludeTargets('\uFEFF  include "sub.bean"\n')).toEqual([
      "sub.bean",
    ]);
  });

  it("closes over no file a standalone indented refused include names (w31-routine/604)", () => {
    const files = {
      "main.bean": [
        "2026-01-01 open Assets:Cash USD",
        "",
        '  include "sub.bean" extra',
        '  include "notes.txt" #archived',
        '  include "ok.bean" ; keep',
        "",
      ].join("\n"),
      "sub.bean": "2026-01-02 open Assets:Sub USD\n",
      "notes.txt": "2026-01-02 open Assets:Notes USD\n",
      "ok.bean": "2026-01-02 open Assets:Ok USD\n",
    };
    expect(collectSourceFiles(files, "main.bean")).toEqual([
      "main.bean",
      "ok.bean",
    ]);
  });

  it("closes over no file a refused include names", () => {
    const files = {
      "main.bean": 'include "sub.bean" # archived\ninclude "ok.bean"\n',
      "ok.bean": 'include "deep.txt" "x"\n',
      "sub.bean": "",
      "deep.txt": "",
    };
    expect(collectSourceFiles(files, "main.bean")).toEqual([
      "main.bean",
      "ok.bean",
    ]);
  });

  it("closes over a file an include read past an error names", () => {
    const files = {
      "main.bean": '// include "sub.bean"\n',
      "sub.bean": 'old include "deep.txt"\n',
      "deep.txt": "",
    };
    expect(collectSourceFiles(files, "main.bean").sort()).toEqual([
      "deep.txt",
      "main.bean",
      "sub.bean",
    ]);
  });

  // w31-routine/287: stock's parser reads an `include` after a dated line's token it
  // refuses: a date in front of the include, or an include run onto a
  // directive's line. Stock 3.2.3's loader on the same text.
  it.each<[string, string[]]>([
    ['2026-01-31 include "sub.bean"', ["sub.bean"]],
    ['2026-02-01 * "a" include "sub.bean"', ["sub.bean"]],
    ['2026-02-01 balance Assets:Cash 0 USD include "sub.bean"', ["sub.bean"]],
    ['2026-02-01 custom "ev" "x" include "sub.bean"', ["sub.bean"]],
    ['2026-02-01 * "a" 2026-02-02 * "b" include "sub.bean"', ["sub.bean"]],
    // Controls: a statement stock refuses in turn, a string, a comment.
    ['2026-02-01 * "a" include "sub.bean" junk', []],
    ['2026-02-01 * "include \\"sub.bean\\""', []],
    ['2026-02-01 * "a" ; include "sub.bean"', []],
  ])("reads the include stock's parser loads on dated %j", (line, targets) => {
    expect(
      extractIncludeDeclarations(
        ['option "title" "T"', line, 'include "z.bean"', ""].join("\n"),
      ),
    ).toEqual([
      ...targets.map((target) => ({ target, line: 2 })),
      { target: "z.bean", line: 3 },
    ]);
  });

  it("closes over a non-ledger file a dated line's include names", () => {
    const files = {
      "main.bean": '2026-01-31 include "accounts.txt"\n',
      "accounts.txt": "",
    };
    expect(collectSourceFiles(files, "main.bean").sort()).toEqual([
      "accounts.txt",
      "main.bean",
    ]);
  });

  // w31-routine/289: and an `include` run onto an indented line of a dated directive
  // (a lost line break after a posting), which stock reads past the token
  // its grammar refuses there. Stock 3.2.3's loader on the same text.
  it.each<[string, string, string[]]>([
    [
      '2026-02-01 * "a"',
      '  Assets:Cash -5.00 USD include "sub.bean"',
      ["sub.bean"],
    ],
    ['2026-02-01 * "a"', '  ref: "x" include "sub.bean"', ["sub.bean"]],
    ['2026-02-01 * "a"', '  include "x.bean" include "sub.bean"', ["sub.bean"]],
    [
      "2026-02-01 open Assets:Q",
      '  Assets:Cash include "sub.bean"',
      ["sub.bean"],
    ],
    // w31-routine/553: optional whitespace before `"..."` on indented lines too,
    // without double-counting an include whose target ends with `include`.
    [
      '2026-02-01 * "a"',
      '  Assets:Cash -5.00 USD include"sub.bean"',
      ["sub.bean"],
    ],
    ['2026-02-01 * "a"', '  include"x.bean" include"sub.bean"', ["sub.bean"]],
    ['2026-02-01 * "a"', '  include"myinclude"', ["myinclude"]],
    ['2026-02-01 * "a"', '  include"sub.bean" junk', []],
    // Controls: a statement stock refuses in turn, a string, a comment, and
    // an indented line on no dated directive.
    ['2026-02-01 * "a"', '  Assets:Cash -5.00 USD include "sub.bean" junk', []],
    ['2026-02-01 * "a"', '  memo: "include \\"sub.bean\\""', []],
    ['2026-02-01 * "a"', '  Assets:Cash -5.00 USD ; include "sub.bean"', []],
    ['option "title" "T"', '  Assets:Cash -5.00 USD include "sub.bean"', []],
  ])(
    "reads the include stock's parser loads under %j: %j",
    (header, line, targets) => {
      expect(
        extractIncludeDeclarations(
          [header, line, 'include "z.bean"', ""].join("\n"),
        ),
      ).toEqual([
        ...targets.map((target) => ({ target, line: 2 })),
        { target: "z.bean", line: 3 },
      ]);
    },
  );

  it("closes over a non-ledger file an indented line's include names", () => {
    const files = {
      "main.bean":
        '2026-01-31 * "a"\n  Assets:Cash -5.00 USD include "accounts.txt"\n',
      "accounts.txt": "",
    };
    expect(collectSourceFiles(files, "main.bean").sort()).toEqual([
      "accounts.txt",
      "main.bean",
    ]);
  });

  it("never resolves a URL include against repository paths", () => {
    const files = {
      "main.bean":
        'include "https://prices.example/p.bean"\ninclude "https://prices.example/a?.bean"\n',
      "https:/prices.example/p.bean": "2024-01-01 open Assets:P USD\n",
      "https:/prices.example/ab.bean": "2024-01-01 open Assets:A USD\n",
    };
    expect(collectSourceFiles(files, "main.bean")).toEqual(["main.bean"]);
  });

  it("does not fetch a repository blob for a URL include", async () => {
    const { client, repoGetContents } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "https:/prices.example/p.txt", type: "blob" },
      ],
      {
        "main.bean": 'include "https://prices.example/p.txt"\n',
        "https:/prices.example/p.txt": "2024-01-01 open Assets:P USD\n",
      },
    );

    const result = await loadLedgerFileMap(client, "alice", "book");

    expect(Object.keys(result.files)).toEqual(["main.bean"]);
    expect(repoGetContents).toHaveBeenCalledTimes(1);
  });

  // w31-routine/553: `include"..."` without whitespace loads non-.bean files,
  // globs, and escaped targets identically to `include "..."`.
  it('loads non-.bean files, globs, and escaped paths via `include"..."`', async () => {
    const { client } = mockClient(
      [
        { path: "main.bean", type: "blob" },
        { path: "sub.txt", type: "blob" },
        { path: "sub/a.bean", type: "blob" },
        { path: "sub/b.txt", type: "blob" },
        { path: 'odd"file.txt', type: "blob" },
      ],
      {
        "main.bean": [
          'include"sub.txt"',
          'include"sub/*.bean"',
          'include"sub/*.txt"',
          'include"odd\\"file.txt"',
          "",
        ].join("\n"),
        "sub.txt": "2026-01-01 open Expenses:TxtTest USD\n",
        "sub/a.bean": "2026-01-01 open Expenses:BeanTest USD\n",
        "sub/b.txt": "2026-01-01 open Expenses:GlobTxt USD\n",
        'odd"file.txt': "2026-01-01 open Expenses:EscTest USD\n",
      },
    );

    const result = await loadLedgerFileMap(client, "alice", "book");
    const expected = [
      "main.bean",
      'odd"file.txt',
      "sub.txt",
      "sub/a.bean",
      "sub/b.txt",
    ];
    expect(Object.keys(result.files).sort()).toEqual(expected);
    expect(result.sourceFiles).toEqual(expected);
  });

  // w31-routine/560: lines continuing or closing a multiline string are not
  // top-level `include` directives, while stray quotes in invalid tokens and
  // skipped lines must not swallow later includes.
  it('ignores `include "` on lines continuing or closing a multiline string', () => {
    const cases = [
      '2026-08-30 custom "memo" "first\ninclude " TRUE "\nsecond"\n',
      '2026-08-30 custom "memo" "first\ninclude " 2 * 3 "second"\n',
      '2026-08-30 custom "memo" "first\ninclude " 2 * 3 "\nsecond"\n',
      '2026-08-30 custom "memo" "first\n// include " TRUE "\nsecond"\n',
      '2026-08-30 query "q\ninclude " "\nSELECT *"\n',
      '2026-08-30 * "payee\n  include " TRUE "\nend"\n',
    ];
    for (const prefix of cases) {
      expect(extractIncludeTargets(prefix)).toEqual([]);
      const withFollowUp = `${prefix}include "real.bean"\n`;
      expect(extractIncludeDeclarations(withFollowUp)).toEqual([
        { target: "real.bean", line: prefix.split("\n").length },
      ]);
    }
  });

  it("respects skipped lines and stray/runaway quotes when scanning includes", () => {
    expect(
      extractIncludeTargets(
        '2026-01-01 * "Dell 27" Monitor"\ninclude "sub.bean"\n',
      ),
    ).toEqual(["sub.bean"]);
    expect(
      extractIncludeTargets('* Section "draft\ninclude "sub.bean"\n'),
    ).toEqual(["sub.bean"]);
    expect(
      extractIncludeTargets(
        '#NOTE bought a 27" monitor\ninclude "sub.bean"\ninclude "ok.bean"\n',
      ),
    ).toEqual(["ok.bean"]);
  });
});

/**
 * w23-routine/011. One Latin-1 `.bean` that nothing included made every read of the
 * ledger fail with `BAD_USER_INPUT` naming no file.
 */
describe("a source file that is not UTF-8 text", () => {
  function clientWith(bytes: Record<string, Buffer>): GiteaClientLike {
    return {
      repos: {
        getTree: async () => ({
          data: {
            sha: "abc",
            tree: Object.keys(bytes).map((path) => ({ path, type: "blob" })),
            truncated: false,
          },
        }),
        repoGetContents: async (_o: string, _r: string, path: string) => ({
          data: {
            type: "file",
            encoding: "base64",
            content: bytes[path].toString("base64"),
          },
        }),
      },
    } as unknown as GiteaClientLike;
  }

  it.each([
    ["invalid UTF-8", Buffer.from([0x3b, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x0a])],
    ["binary data", Buffer.from("; text\0more\n")],
  ])("keeps the ledger loadable around a file of %s", async (_case, stray) => {
    const result = await loadLedgerFileMap(
      clientWith({
        "main.bean": Buffer.from("2024-01-01 open Assets:Cash USD\n"),
        "export.bean": stray,
      }),
      "alice",
      "book",
    );
    expect(result.files["main.bean"]).toContain("open Assets:Cash");
    expect(result.files["export.bean"]).toBe(UNDECODABLE_SOURCE);
    // Nothing includes it, so it is not one of the ledger's source files.
    expect(result.sourceFiles).toEqual(["main.bean"]);
  });
});
