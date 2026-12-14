import { createHash } from "node:crypto";
import { posix } from "node:path";
import { FavaApiError } from "@/foundation/fava/api-client";

/**
 * A ledger repository for tests that run the real workflows (w23-routine/m39, m42).
 *
 * It is the ledger service and the git host in one: a chain of commits, each a
 * snapshot of every file, behind the calls `LedgerWorkflow` and
 * `LedgerRepoService` make. A write applies its operations and appends a
 * commit, answering with its sha as the ledger service does. bean-check is a
 * rule instead of an engine: a line reading `BAD` is an error in any file the
 * include graph from `main.bean` reaches, an include naming no file is one
 * too, and so is a `balance` of an account no loaded file `open`s. The
 * ledger's accounts are the ones those `open`s name. That is enough to tell a
 * preview's verdict from a commit's, and to see a delete strand an entry, and
 * nothing more; what the real engine decides (balance amounts, lot matching)
 * is not modeled.
 */
export type Snapshot = Record<string, string>;

/** The blob sha the fake gives a file: equal content, equal sha, as in git. */
export function blobSha(content: string): string {
  return createHash("sha1").update(content).digest("hex");
}

const decode = (content: string) =>
  Buffer.from(content.replace(/\s/g, ""), "base64").toString("utf-8");
const encode = (content: string) =>
  Buffer.from(content, "utf-8").toString("base64");

/** What an `include` line names, resolved from the file that declares it. */
function includedBy(path: string, line: string): string | undefined {
  const target = /^include\s+"([^"]+)"/.exec(line)?.[1];
  return target && posix.normalize(posix.join(posix.dirname(path), target));
}

/** The files bean-check loads: `main.bean` and what its includes reach. */
function loadedFiles(files: ReadonlyMap<string, string>): string[] {
  const loaded: string[] = [];
  const visit = (path: string) => {
    if (loaded.includes(path) || !files.has(path)) return;
    loaded.push(path);
    for (const line of (files.get(path) ?? "").split("\n")) {
      const resolved = includedBy(path, line);
      if (!resolved) continue;
      if (resolved.includes("*")) {
        const pattern = new RegExp(
          `^${resolved.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`,
        );
        for (const candidate of files.keys()) {
          if (pattern.test(candidate)) visit(candidate);
        }
      } else {
        visit(resolved);
      }
    }
  };
  visit("main.bean");
  return loaded;
}

const ERROR_MESSAGE = "Account Expenses:Nope was never opened";

const OPEN = /^\d{4}-\d{2}-\d{2} open (\S+)(.*)$/;
const CLOSE = /^(\d{4}-\d{2}-\d{2}) close (\S+)/;
const BALANCE = /^\d{4}-\d{2}-\d{2} balance (\S+)/;

/** The accounts an `open` in a loaded file opens. */
function openedIn(files: ReadonlyMap<string, string>): Set<string> {
  return new Set(
    loadedFiles(files).flatMap((path) =>
      (files.get(path) ?? "")
        .split("\n")
        .flatMap((line) => OPEN.exec(line)?.[1] ?? []),
    ),
  );
}

/** The `open` directives in loaded files, as the ledger service's journal answers them. */
function opensOf(files: ReadonlyMap<string, string>) {
  return loadedFiles(files).flatMap((path) =>
    (files.get(path) ?? "").split("\n").flatMap((line, index) => {
      const open = OPEN.exec(line);
      if (!open) return [];
      const currencies = open[2]!
        .replace(/"[^"]*"/g, " ")
        .split(";")[0]!
        .split(/[\s,]+/)
        .filter(Boolean);
      return [
        {
          directive_type: "Open",
          account: open[1]!,
          currencies: currencies.length > 0 ? currencies : null,
          source: { path, lineno: index + 1 },
        },
      ];
    }),
  );
}

/** The `close` directives in loaded files, as the ledger service's journal answers them. */
function closesOf(files: ReadonlyMap<string, string>) {
  return loadedFiles(files).flatMap((path) =>
    (files.get(path) ?? "").split("\n").flatMap((line, index) => {
      const close = CLOSE.exec(line);
      return close
        ? [
            {
              directive_type: "Close",
              account: close[2]!,
              date: close[1]!,
              source: { path, lineno: index + 1 },
            },
          ]
        : [];
    }),
  );
}

/**
 * The ledger service's `errors`: a `BAD` line, an include that names nothing,
 * or a `balance` of an account no loaded file opens. Like bean-check, it never
 * reads a `custom "budget"` account.
 */
function errorsOf(files: ReadonlyMap<string, string>) {
  const errors: {
    message: string;
    source: { filename: string; lineno: number };
  }[] = [];
  const loaded = loadedFiles(files);
  const opened = openedIn(files);
  for (const path of loaded) {
    (files.get(path) ?? "").split("\n").forEach((line, index) => {
      const source = { filename: path, lineno: index + 1 };
      if (line.includes("BAD")) errors.push({ message: ERROR_MESSAGE, source });
      const resolved = includedBy(path, line);
      if (resolved && !resolved.includes("*") && !files.has(resolved)) {
        errors.push({ message: `File "${resolved}" does not exist`, source });
      }
      const balanced = BALANCE.exec(line)?.[1];
      if (balanced && !opened.has(balanced)) {
        errors.push({
          message: `Account ${balanced} was never opened`,
          source,
        });
      }
    });
  }
  return errors;
}

type Commit = {
  sha: string;
  parent: string | undefined;
  message: string;
  files: Map<string, string>;
};

const envelope = (data: unknown) => ({ data: { success: true, data } });
const notFound = () => new Response(null, { status: 404 });

/** Gitea's default `[api] DEFAULT_MAX_BLOB_SIZE`: 10 MiB. */
const GITEA_INLINE_LIMIT = 10 * 1024 * 1024;

/**
 * `history` is the repository's commits, oldest first; the last is the head.
 * Commit shas are `c0`, `c1`, … and a branch name (`main`) names the head.
 * `inlineLimit` is the git host's inline-content limit: a contents read of a
 * larger file answers `content: null` with its size, as Gitea does, and only
 * the raw endpoint returns its bytes (w31-routine/464).
 */
export function createFakeLedger(
  history: Snapshot[],
  { inlineLimit = GITEA_INLINE_LIMIT }: { inlineLimit?: number } = {},
) {
  const commits: Commit[] = [];
  const push = (files: Map<string, string>, message: string) => {
    commits.push({
      sha: `c${commits.length}`,
      parent: commits.at(-1)?.sha,
      message,
      files,
    });
  };
  history.forEach((snapshot, index) =>
    push(new Map(Object.entries(snapshot)), `Commit ${index}`),
  );
  const head = () => commits.at(-1)!;
  const plain = () => new Map(head().files);
  const withOverlays = (
    overlays: { path: string; content: string | null }[],
  ) => {
    const projected = plain();
    for (const overlay of overlays) {
      if (overlay.content === null) projected.delete(overlay.path);
      else projected.set(overlay.path, decode(overlay.content));
    }
    return projected;
  };
  /** Whether `path` is a folder in `files`: some file lies beneath it. */
  const isFolder = (files: ReadonlyMap<string, string>, path: string) =>
    [...files.keys()].some((candidate) => candidate.startsWith(`${path}/`));
  const toPublic = (path: string) => {
    const content = head().files.get(path);
    if (content === undefined) return null;
    return {
      name: path.split("/").pop(),
      path,
      type: "file",
      sha: blobSha(content),
      size: content.length,
      content,
      encoding: null,
    };
  };
  /**
   * A batch contents read's entry: a folder named in one is an entry of type
   * "dir" carrying its tree sha, as Gitea answers it (w31-routine/463).
   */
  const toPublicEntry = (path: string) =>
    toPublic(path) ??
    (isFolder(head().files, path)
      ? {
          name: path.split("/").pop(),
          path,
          type: "dir",
          sha: blobSha(`tree ${path}`),
          size: 0,
          content: null,
          encoding: null,
        }
      : null);

  const change = jest.fn(
    async (
      _owner: string,
      _name: string,
      options: {
        files: { operation: string; path: string; content?: string | null }[];
        message?: string;
      },
    ) => {
      // Gitea checks every path a batch creates against the tree the commit
      // starts from, where a file or folder the same batch deletes still
      // stands, and answers 422 (w31-routine/459, w31-routine/463).
      const start = head().files;
      for (const op of options.files) {
        if (op.operation !== "create") continue;
        const segments = op.path.split("/");
        for (let depth = 1; depth < segments.length; depth += 1) {
          const parent = segments.slice(0, depth).join("/");
          if (start.has(parent)) {
            throw new FavaApiError(
              `a file exists where you’re trying to create a subdirectory [path: ${parent}]`,
              422,
            );
          }
        }
        if (isFolder(start, op.path)) {
          throw new FavaApiError(
            `a directory exists where you’re trying to create a file [path: ${op.path}]`,
            422,
          );
        }
      }
      const next = plain();
      for (const op of options.files) {
        if (op.operation === "delete") next.delete(op.path);
        else next.set(op.path, decode(op.content ?? ""));
      }
      push(next, options.message ?? "Change files");
      return envelope({ commit: head().sha });
    },
  );

  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope({ id: 42, private: true }) },
    }),
    getApiContext: async () => ({
      favaApiClient: {
        collaborators: {
          getLedgerCollaboratorPermission: async () =>
            envelope({ permission: "write" }),
        },
      },
    }),
    getPublicApiClient: async () => ({
      journal: {
        getJournal: async (
          _o: string,
          _n: string,
          query?: {
            directive_types?: string[];
            limit?: number;
            offset?: number;
          },
        ) => {
          const files = head().files;
          const all = [...opensOf(files), ...closesOf(files)];
          const filtered = query?.directive_types?.length
            ? all.filter((item) =>
                query.directive_types!.includes(item.directive_type),
              )
            : all;
          const offset = query?.offset ?? 0;
          const items =
            query?.limit !== undefined
              ? filtered.slice(offset, offset + query.limit)
              : filtered.slice(offset);
          return envelope({ items, total: filtered.length });
        },
      },
      reports: {
        checkProjectedErrors: async (
          _o: string,
          _n: string,
          body: { files: { path: string; content: string | null }[] },
        ) => envelope(errorsOf(withOverlays(body.files))),
        getProjectedSourceFiles: async (
          _o: string,
          _n: string,
          body: { files: { path: string; content: string | null }[] },
        ) => envelope(loadedFiles(withOverlays(body.files))),
        // The accounts the loaded files open, keyed as the ledger service keys them.
        getLedgerAccounts: async () =>
          envelope(
            Object.fromEntries(
              [...openedIn(head().files)].map((account) => [account, {}]),
            ),
          ),
      },
      ledgers: {
        changeLedgerFiles: change,
        getLedgerFile: async (_o: string, _n: string, q: { path: string }) =>
          envelope(toPublic(q.path)),
        getLedgerFilesContent: async (
          _o: string,
          _n: string,
          body: { files: string[] },
        ) => envelope(body.files.map(toPublicEntry).filter(Boolean)),
        getLedgerDirContent: async (
          _o: string,
          _n: string,
          query?: { dir_path?: string | null },
        ) => {
          const prefix = query?.dir_path ? `${query.dir_path}/` : "";
          const seen = new Map<
            string,
            { type: string; path: string; name: string }
          >();
          for (const path of head().files.keys()) {
            if (!path.startsWith(prefix)) continue;
            const rest = path.slice(prefix.length);
            const slash = rest.indexOf("/");
            if (slash === -1) {
              seen.set(path, { type: "file", path, name: rest });
            } else {
              const sub = prefix + rest.slice(0, slash);
              seen.set(sub, {
                type: "dir",
                path: sub,
                name: rest.slice(0, slash),
              });
            }
          }
          return envelope([...seen.values()]);
        },
      },
    }),
  };

  const commitAt = (rev: string | undefined) => {
    const found =
      rev === undefined || rev === "" || rev === "main"
        ? head()
        : commits.find((commit) => commit.sha === rev);
    if (!found) throw notFound();
    return found;
  };
  /** The git host's raw endpoint: a file's bytes at a revision, at any size. */
  const repoGetRawFile = jest.fn(
    async (
      _owner: string,
      _repo: string,
      filepath: string,
      query?: { ref?: string },
      params?: { format?: string },
    ) => {
      const path = filepath.split("/").map(decodeURIComponent).join("/");
      const content = commitAt(query?.ref).files.get(path);
      if (content === undefined) throw notFound();
      if (params?.format !== "arrayBuffer") return { data: null };
      const bytes = Buffer.from(content, "utf-8");
      return {
        data: bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
      };
    },
  );
  /** The git host's reads: a commit with its changed files, and a file at a revision. */
  const giteaClientFactory = {
    getUserApiClient: async () => ({
      repos: {
        repoGetAllCommits: async (
          _owner: string,
          _repo: string,
          query: { sha?: string; files?: boolean },
          params?: { format?: string },
        ) => {
          const commit = commitAt(query.sha);
          // Match the generated swagger-typescript-api client (gitea-api.ts):
          // response bodies are only parsed into `data` when `format` is set.
          if (params?.format !== "json") return { data: null };
          const before =
            commits.find((c) => c.sha === commit.parent)?.files ??
            new Map<string, string>();
          const changed = [
            ...[...commit.files].flatMap(([path, content]) =>
              !before.has(path)
                ? [{ filename: path, status: "added" }]
                : before.get(path) !== content
                  ? [{ filename: path, status: "modified" }]
                  : [],
            ),
            ...[...before.keys()]
              .filter((path) => !commit.files.has(path))
              .map((path) => ({ filename: path, status: "removed" })),
          ];
          return {
            data: [
              {
                sha: commit.sha,
                commit: { message: commit.message },
                parents: commit.parent ? [{ sha: commit.parent }] : [],
                ...(query.files && { files: changed }),
              },
            ],
          };
        },
        repoGetContents: async (
          _owner: string,
          _repo: string,
          filepath: string,
          query?: { ref?: string },
          params?: { format?: string },
        ) => {
          const path = filepath.split("/").map(decodeURIComponent).join("/");
          const content = commitAt(query?.ref).files.get(path);
          if (content === undefined) throw notFound();
          if (params?.format !== "json") return { data: null };
          const size = Buffer.byteLength(content, "utf-8");
          const inline = size <= inlineLimit;
          return {
            data: {
              type: "file",
              sha: blobSha(content),
              size,
              content: inline ? encode(content) : null,
              encoding: inline ? "base64" : null,
            },
          };
        },
        repoGetRawFile,
      },
    }),
  };

  return {
    fava,
    giteaClientFactory,
    /** The head's files. */
    snapshot: (): Snapshot => Object.fromEntries(head().files),
    /** bean-check's errors over the head, as the ledger service reports them. */
    errors: () => errorsOf(plain()),
    /** The shas of every commit, oldest first. */
    shas: () => commits.map((commit) => commit.sha),
    /** Each read of the git host's raw endpoint. */
    repoGetRawFile,
  };
}
