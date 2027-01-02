import { createHash } from "node:crypto";

type Operation = {
  operation: string;
  path: string;
  content?: string;
  sha?: string;
};

const refused = (status: number, message: string) =>
  Object.assign(new Error(message), { status, error: { message } });

/** What `fetch` throws when the connection drops before an answer. */
export const droppedConnection = () =>
  Object.assign(new TypeError("fetch failed"), {
    cause: Object.assign(new Error("other side closed"), {
      code: "UND_ERR_SOCKET",
    }),
  });

/**
 * A repository with a history, behind the few calls of Gitea's client an entry
 * write makes. As Gitea 1.24.7 answers them: a stale `sha` is a 422, a delete
 * of a file that is not there is a 500 without a text, a listing no commit
 * matches is a 404, and `ref` reads a file as a commit left it.
 */
export function fakeGitHost(files: Record<string, string>) {
  const commits: { sha: string; files: Map<string, string> }[] = [];
  const add = (tree: Map<string, string>) => {
    const sha = createHash("sha1")
      .update(`commit ${commits.length}`)
      .digest("hex");
    commits.push({ sha, files: tree });
    return sha;
  };
  add(new Map(Object.entries(files)));
  const head = () => commits.at(-1)!;
  const blob = (text: string) =>
    createHash("sha1")
      .update(`blob ${Buffer.byteLength(text)}\0${text}`)
      .digest("hex");

  const host = {
    /** Runs once in place of the next commit's answer, after it landed. */
    losesAnswer: undefined as undefined | (() => void),
    /** Thrown once instead of making the next commit. */
    fails: undefined as unknown,
    /**
     * Commits take a moment, as Gitea's do, and one that finds the branch
     * moved at its end is refused as Gitea refuses it in production: with a
     * 500 that has no text, whatever files the two touch (w31-routine/787).
     */
    races: false,
    /** Runs once while the next racing commit is being made. */
    overtakes: undefined as undefined | (() => void),
    head: () => head().sha,
    text: (path = "main.bean") => head().files.get(path) ?? "",
    commits: () => commits.length - 1,
    /** Every file at a commit, HEAD by default; `undefined` for an unknown one. */
    files: (ref = head().sha) => {
      const at = commits.find(({ sha }) => sha === ref);
      return at && Object.fromEntries(at.files);
    },
    /** Another client's commit. */
    write: (path: string, text: string) =>
      add(new Map(head().files).set(path, text)),
    client: {
      repos: {
        repoGetContents: async (
          _owner: string,
          _repo: string,
          path: string,
          query?: { ref?: string },
        ) => {
          const at = query?.ref
            ? commits.find(({ sha }) => sha === query.ref)
            : head();
          const text = at?.files.get(decodeURIComponent(path));
          if (text === undefined) throw refused(404, "not found");
          return {
            data: {
              type: "file",
              path,
              sha: blob(text),
              encoding: "base64",
              content: Buffer.from(text).toString("base64"),
            },
          };
        },
        repoGetAllCommits: async (
          _owner: string,
          _repo: string,
          query: { path?: string; not?: string; page?: number },
        ) => {
          const { path } = query;
          if (path === undefined) return { data: [{ sha: head().sha }] };
          const since = commits.findIndex(({ sha }) => sha === query.not);
          const changed = commits.filter(
            ({ files: tree }, index) =>
              index > since &&
              tree.get(path) !== commits[index - 1]?.files.get(path),
          );
          if (changed.length === 0) throw refused(404, "FileCommitsCount");
          const from = ((query.page ?? 1) - 1) * 50;
          return {
            data: changed
              .reverse()
              .slice(from, from + 50)
              .map(({ sha }) => {
                const parent =
                  commits[commits.findIndex((c) => c.sha === sha) - 1];
                return { sha, parents: parent ? [{ sha: parent.sha }] : [] };
              }),
          };
        },
        getTree: async (_owner: string, _repo: string, ref: string) => ({
          data: {
            sha: ref,
            truncated: false,
            tree: [...commits.find(({ sha }) => sha === ref)!.files].map(
              ([path, text]) => ({
                path,
                type: "blob",
                sha: blob(text),
                size: Buffer.byteLength(text),
              }),
            ),
          },
        }),
        repoChangeFiles: async (
          _owner: string,
          _repo: string,
          body: { files: Operation[] },
        ) => {
          if (host.races) {
            const from = head();
            await new Promise((resolve) => setTimeout(resolve, 5));
            host.overtakes?.();
            host.overtakes = undefined;
            if (head() !== from) throw refused(500, "");
          }
          const { fails, losesAnswer } = host;
          host.fails = undefined;
          host.losesAnswer = undefined;
          if (fails) throw fails;
          const tree = new Map(head().files);
          for (const { operation, path, content, sha } of body.files) {
            const current = tree.get(path);
            if (operation === "delete" && current === undefined) {
              throw refused(500, "");
            }
            if (operation !== "create" && blob(current ?? "") !== sha) {
              throw refused(422, `sha does not match [given: ${sha}]`);
            }
            if (operation === "create" && current !== undefined) {
              throw refused(422, "repository file already exists");
            }
            if (operation === "delete") tree.delete(path);
            else
              tree.set(path, Buffer.from(content ?? "", "base64").toString());
          }
          const commit = add(tree);
          losesAnswer?.();
          return { data: { commit: { sha: commit } } };
        },
      },
    },
  };
  return host;
}
