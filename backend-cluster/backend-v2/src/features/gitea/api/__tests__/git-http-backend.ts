import { execFile, spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { answerRepositoryRead, MAY_PUSH } from "./gitea-repository-api";

const run = promisify(execFile);

/** An environment that keeps a test's git away from this machine's own config. */
export function isolatedGitEnv(home: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
}

/**
 * Creates `<root>/alice/<repo>.git` for each of `repos`, open to pushes over
 * smart HTTP and holding one commit: `main.beancount` on `main`.
 */
export async function seedRepos(root: string, repos: string[]): Promise<void> {
  const env = isolatedGitEnv(root);
  const seed = path.join(root, "seed");
  await run("git", ["init", "-q", "-b", "main", seed], { env });
  await writeFile(path.join(seed, "main.beancount"), "; ledger\n");
  await run("git", ["-C", seed, "add", "."], { env });
  await run("git", ["-C", seed, "commit", "-q", "-m", "seed"], { env });
  for (const repo of repos) {
    const dir = path.join(root, "alice", `${repo}.git`);
    await run("git", ["init", "--bare", "-q", "-b", "main", dir], { env });
    await run("git", ["-C", dir, "config", "http.receivepack", "true"], {
      env,
    });
    await run("git", ["-C", seed, "push", "-q", dir, "main"], { env });
  }
}

/**
 * `git http-backend` as a CGI behind a plain HTTP server: a stand-in for
 * Gitea's smart HTTP that a real git client accepts, serving the bare
 * repositories under `root` (`<root>/<owner>/<repo>.git`) as user `alice`.
 * `repository` is what its API says of any of them.
 */
export function gitHttpBackend(
  root: string,
  repository: () => object = () => MAY_PUSH,
): (req: http.IncomingMessage, res: http.ServerResponse) => void {
  return (req, res) => {
    if (answerRepositoryRead(req, res, repository())) return;
    const url = new URL(req.url ?? "/", "http://gitea");
    const header = (name: string) => {
      const value = req.headers[name];
      return typeof value === "string" ? value : "";
    };
    const child = spawn("git", ["http-backend"], {
      env: {
        PATH: process.env.PATH,
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: "1",
        GIT_CONFIG_NOSYSTEM: "1",
        HOME: root,
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method ?? "GET",
        CONTENT_TYPE: header("content-type"),
        HTTP_CONTENT_ENCODING: header("content-encoding"),
        GIT_PROTOCOL: header("git-protocol"),
        REMOTE_USER: "alice",
        REMOTE_ADDR: "127.0.0.1",
      },
    });
    // git may stop reading before the body ends (it refused the push, or the
    // kill below): the write still in flight then fails with EPIPE, which would
    // crash the test process. What git made of the request is in its answer.
    child.stdin.on("error", () => {});
    req.pipe(child.stdin);
    // A request cut off mid-body never ends the CGI's input; like Gitea, give
    // up on it rather than leave git waiting for the rest.
    req.once("close", () => {
      if (!req.complete) child.kill();
    });
    let head = Buffer.alloc(0);
    let headersDone = false;
    child.stdout.on("data", (chunk: Buffer) => {
      if (headersDone) {
        res.write(chunk);
        return;
      }
      head = Buffer.concat([head, chunk]);
      const crlf = head.indexOf("\r\n\r\n");
      const lf = head.indexOf("\n\n");
      const end = crlf >= 0 ? crlf : lf;
      if (end < 0) return;
      const separator = crlf >= 0 ? 4 : 2;
      for (const line of head.subarray(0, end).toString().split(/\r?\n/)) {
        const colon = line.indexOf(":");
        const name = line.slice(0, colon).trim();
        const value = line.slice(colon + 1).trim();
        if (name.toLowerCase() === "status")
          res.statusCode = parseInt(value, 10);
        else res.setHeader(name, value);
      }
      headersDone = true;
      res.write(head.subarray(end + separator));
    });
    child.stdout.on("end", () => res.end());
  };
}
