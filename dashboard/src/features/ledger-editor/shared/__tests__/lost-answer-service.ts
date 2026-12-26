/**
 * A made-up ledger service behind the real HTTP link, for the pages that make
 * files. A test can lose its answer to a write, make that write land late, or
 * have it sent twice (w23-routine/554, w23-routine/558).
 */
type Answer = { data?: unknown; errors?: unknown[] };
/** What the page gets in place of the service's answer. */
export type Instead = () => Response | Promise<Response>;
interface Rule {
  op: string;
  path?: string;
  instead: Instead;
  /** When the service does its work: at once, never, or on `land()`. */
  runs?: "never" | "later";
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
export const refusal = (
  code: string,
  message = code,
  extensions = {},
): Answer => ({
  errors: [{ message, extensions: { code, ...extensions } }],
});
export const htmlPage = (status: number) =>
  new Response("<html><body>Gateway</body></html>", {
    status,
    headers: { "content-type": "text/html" },
  });

export const DROPPED: Instead = () => {
  throw new TypeError("Failed to fetch");
};
/** Every way an answer is lost that leaves the write's outcome open. */
export const LOST: [string, Instead][] = [
  ["a dropped connection", DROPPED],
  ["a 504 from a proxy", () => htmlPage(504)],
  ["a page in place of the answer", () => htmlPage(200)],
  ["SERVICE_UNAVAILABLE", () => json(refusal("SERVICE_UNAVAILABLE"))],
  ["INTERNAL_SERVER_ERROR", () => json(refusal("INTERNAL_SERVER_ERROR"))],
];

export const MAIN = 'include "opening.bean"\n';

export function ledgerService() {
  // Each character is one byte, as in `atob`, so a file can hold any bytes.
  const files = new Map<string, string>([
    ["main.bean", MAIN],
    ["opening.bean", ""],
  ]);
  const committed = new Map<string, string>();
  const commits: string[] = [];
  const commit = (path: string, content: string) => {
    files.set(path, atob(content));
    committed.set(path, new Date().toISOString());
    commits.push(path);
  };
  const rules: Rule[] = [];
  const resent: { op: string; path?: string }[] = [];
  const requests: { op: string; path?: string }[] = [];
  const waiting: (() => void)[] = [];
  const revision = (path: string, withContent = false) => ({
    __typename: "LedgerFileContent",
    name: path.split("/").at(-1),
    path,
    sha: `sha of ${files.get(path)}`,
    size: files.get(path)!.length,
    type: "file",
    encoding: "base64",
    // The API answers null for the content of an empty file.
    ...(withContent && { content: btoa(files.get(path)!) || null }),
    lastCommitSha: "synthetic-commit",
    lastAuthorDate: null,
    // Whatever the page did not write is from before it was opened.
    lastCommitterDate: committed.get(path) ?? "2026-01-01T09:00:00+01:00",
  });
  const loaded = () => [
    "main.bean",
    ...[...files.get("main.bean")!.matchAll(/^include "(.*)"$/gm)].map(
      (match) => match[1]!,
    ),
  ];
  const notLoaded = (path: string) =>
    path.endsWith(".bean") && !loaded().includes(path) ? [path] : null;

  const answer = (
    op: string,
    variables: Record<string, string>,
  ): Answer | undefined => {
    const { path = "", content = "", sha } = variables;
    switch (op) {
      case "GetLedgerErrors":
        return { data: { getLedgerErrors: [] } };
      case "GetLedgerDirContent":
        return {
          data: {
            getLedgerDirContent: [...files.keys()].map((name) => ({
              ...revision(name),
              content: null,
            })),
          },
        };
      case "GetLedgerFile":
        return {
          data: {
            getLedgerFile: files.has(path) ? revision(path, true) : null,
          },
        };
      case "GetLedgerSourceFiles":
        return { data: { getLedgerSourceFiles: loaded() } };
      case "CreateLedgerFile":
        if (files.has(path)) {
          return refusal("CONFLICT", `File conflict: ${path} already exists`);
        }
        commit(path, content);
        return {
          data: {
            createLedgerFile: { ...revision(path), notLoaded: notLoaded(path) },
          },
        };
      case "UpdateLedgerFile":
        if (sha !== revision(path).sha) {
          return refusal("CONFLICT", "Ledger file conflict: stale sha");
        }
        commit(path, content);
        return {
          data: {
            updateLedgerFile: { ...revision(path), notLoaded: notLoaded(path) },
          },
        };
    }
  };

  /** Takes out the first item for this request, if there is one. */
  const take = <T extends { op: string; path?: string }>(
    items: T[],
    op: string,
    path: string | undefined,
  ) => {
    const at = items.findIndex(
      (item) => item.op === op && (item.path ?? path) === path,
    );
    return at < 0 ? undefined : items.splice(at, 1)[0];
  };

  return {
    files,
    /** The path of each commit since the page opened, in order. */
    commits,
    requests,
    /** Counts the requests of one kind, for one path when it is given. */
    sent: (op: string, path?: string) =>
      requests.filter(
        (request) =>
          request.op === op && (path === undefined || request.path === path),
      ).length,
    /** The next request of this kind, for `path` if given, gets `instead`. */
    lose: (op: string, instead: Instead, runs?: Rule["runs"], path?: string) =>
      rules.push({ op, instead, runs, path }),
    /**
     * The next request of this kind is sent twice: when a kept connection
     * drops, Chrome repeats the request and hands over the second answer only.
     */
    resend: (op: string, path?: string) => resent.push({ op, path }),
    /** The writes held back reach the files now. */
    land: () => waiting.splice(0).forEach((run) => run()),
    fetch: async (_url: unknown, init?: RequestInit) => {
      const { operationName: op, variables } = JSON.parse(
        String(init?.body),
      ) as { operationName: string; variables: Record<string, string> };
      const { path } = variables;
      requests.push({ op, path });
      if (take(resent, op, path)) answer(op, variables);
      const rule = take(rules, op, path);
      if (rule?.runs === "later") waiting.push(() => answer(op, variables));
      if (rule?.runs) return rule.instead();
      const done = answer(op, variables);
      if (!done) throw new Error(`Unexpected operation: ${op}`);
      return rule ? rule.instead() : json(done);
    },
  };
}
