/**
 * An in-memory Gitea client for a repository that holds exactly one ledger
 * file, `main.bean`, as the ledger loader expects it. Shared by the live engine
 * checks in `verify-rustledger.ts` and the BQL oracle replay.
 */
export function singleFileRepoFactory(source: string) {
  return fileMapRepoFactory({ "main.bean": source });
}

/**
 * The same client for a repository of several files, `main.bean` the entry
 * point, for a check that needs an `include`.
 */
export function fileMapRepoFactory(files: Record<string, string>) {
  return {
    getPublicApiClient: async () => ({
      repos: {
        repoGetAllCommits: async () => ({ data: [] }),
        getTree: async () => ({
          data: {
            tree: Object.keys(files).map((path) => ({ path, type: "blob" })),
            truncated: false,
          },
        }),
        repoGetContents: async (
          _owner: string,
          _repo: string,
          path: string,
        ) => {
          if (!Object.hasOwn(files, path))
            throw new Error(`Unexpected verification fixture path: ${path}`);
          const source = files[path] as string;
          return {
            data: {
              type: "file",
              encoding: "base64",
              content: Buffer.from(source).toString("base64"),
            },
          };
        },
      },
    }),
  };
}
