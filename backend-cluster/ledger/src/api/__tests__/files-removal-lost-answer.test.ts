import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setFilesHandler } from "@/api/files";
import {
  droppedConnection,
  fakeGitHost,
} from "@/features/gitea/utils/__tests__/fake-git-host";
import { restErrorMiddleware } from "@/server/error-middleware";

/**
 * w31-routine/793: a write that removes files, and whose answer is lost. The
 * path is gone because the write worked, and the answer was "File old.bean does
 * not exist", so a rename, a delete or an undo that was made read as refused.
 */
const FILES = {
  "main.bean": 'include "old.bean"\n',
  "old.bean": "; old\n",
  "docs/a b.txt": "a\n",
  "docs/b.txt": "b\n",
};

let host: ReturnType<typeof fakeGitHost>;

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => host.client,
}));

type Change = { operation: string; path: string; text?: string; sha?: string };
type Answer = {
  status: number;
  commit?: string;
  error?: string;
  code?: string;
};

describe("a write that removes files and loses its answer", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setFilesHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    host = fakeGitHost(FILES);
    Object.assign(host.client.repos, {
      repoDeleteFile: async (
        owner: string,
        repo: string,
        path: string,
        body: { sha: string },
      ) => {
        // Gitea's route for one file names the file that is not there.
        if (host.files()![decodeURIComponent(path)] === undefined) {
          throw httpError(404, "repository file does not exist");
        }
        return host.client.repos.repoChangeFiles(owner, repo, {
          files: [
            { operation: "delete", path: decodeURIComponent(path), ...body },
          ],
        });
      },
    });
  });

  const send = async (
    method: string,
    path: string,
    body: unknown,
  ): Promise<Answer> => {
    const response = await fetch(`${url}/ledgers/alice/books/${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const { data, error, code } = (await response.json()) as Record<
      string,
      any
    >;
    return { status: response.status, commit: data?.commit, error, code };
  };
  const shaOf = async (path: string) =>
    (await host.client.repos.repoGetContents("", "", path)).data.sha;
  /** The write as its caller sends it, with the shas it read before. */
  const change = async (...files: Change[]) => {
    const operations = await Promise.all(
      files.map(async ({ text, ...file }) => ({
        ...file,
        ...(text !== undefined && {
          content: Buffer.from(text).toString("base64"),
        }),
        ...(file.operation !== "create" &&
          !file.sha && { sha: await shaOf(file.path) }),
      })),
    );
    return () => send("POST", "change-files", { files: operations });
  };
  const remove = async (path: string, sha?: string) => {
    const body = { path, sha: sha ?? (await shaOf(path)) };
    return () => send("DELETE", "files", body);
  };

  const READS = ["repoGetContents", "repoGetAllCommits", "getTree"] as const;
  /** Puts `around` in the place of one of the host's reads. */
  const wrapRead = (
    name: (typeof READS)[number],
    around: (read: () => Promise<unknown>) => Promise<unknown>,
  ) => {
    const repos = host.client.repos as Record<string, unknown>;
    const read = repos[name] as (...args: unknown[]) => Promise<unknown>;
    repos[name] = (...args: unknown[]) => around(() => read(...args));
  };

  type Write = () => Promise<() => Promise<Answer>>;
  const WRITES: [string, Write][] = [
    ["a deleted file", () => remove("old.bean")],
    [
      "a deleted file with its include line",
      () =>
        change(
          { operation: "delete", path: "old.bean" },
          { operation: "update", path: "main.bean", text: "" },
        ),
    ],
    [
      "a renamed file",
      () =>
        change(
          { operation: "create", path: "new.bean", text: FILES["old.bean"] },
          { operation: "delete", path: "old.bean" },
          {
            operation: "update",
            path: "main.bean",
            text: 'include "new.bean"\n',
          },
        ),
    ],
    [
      "a renamed account with its documents",
      () =>
        change(
          { operation: "update", path: "old.bean", text: "; renamed\n" },
          { operation: "create", path: "moved/a b.txt", text: "a\n" },
          { operation: "delete", path: "docs/a b.txt" },
          { operation: "create", path: "moved/b.txt", text: "b\n" },
          { operation: "delete", path: "docs/b.txt" },
        ),
    ],
  ];
  const LOSSES: [string, () => unknown][] = [
    ["a dropped connection", droppedConnection],
    ["a 500 without a text", () => httpError(500, "")],
    ["a 502", () => httpError(502, "")],
  ];
  const CASES = WRITES.flatMap(([name, write]) =>
    LOSSES.map(([how, loss]) => [name, how, write, loss] as const),
  );

  it.each(CASES)(
    "%s is a success that names its commit: %s",
    async (_name, _how, write, loss) => {
      const sendIt = await write();
      host.losesAnswer = () => {
        throw loss();
      };
      expect(await sendIt()).toMatchObject({
        status: 200,
        commit: host.head(),
      });
      expect(host.commits()).toBe(1);
    },
  );

  it.each(WRITES)(
    "%s names its own commit under one that brought the files back",
    async (_name, write) => {
      const sendIt = await write();
      let made = "";
      host.losesAnswer = () => {
        made = host.head();
        for (const path of ["old.bean", "docs/b.txt"]) {
          host.write(path, "; theirs\n");
        }
        throw droppedConnection();
      };
      expect(await sendIt()).toMatchObject({ status: 200, commit: made });
    },
  );

  // The connection is gone, and Gitea goes on with the commit.
  describe.each(WRITES)("%s that lands only later", (_name, write) => {
    it.each([1, 2, 3, 4, 5, 6])(
      "is never called missing when it lands before read %i",
      async (reads) => {
        const sendIt = await write();
        const { repoChangeFiles } = host.client.repos;
        let left = Infinity;
        let land = async () => {};
        for (const name of READS) {
          wrapRead(name, async (read) => {
            left -= 1;
            if (left === 0) await land();
            return read();
          });
        }
        host.client.repos.repoChangeFiles = async (...args) => {
          left = reads;
          land = async () => void (await repoChangeFiles(...args));
          throw droppedConnection();
        };
        const answer = await sendIt();
        expect(reads === 1 ? [200] : [200, 500]).toContain(answer.status);
        if (answer.status === 200) {
          expect(answer.commit).toBe(host.head());
          expect(host.commits()).toBe(1);
        }
      },
    );
  });

  describe("that did not land", () => {
    const gone = "0".repeat(40);

    it.each([
      [
        "a delete",
        () => change({ operation: "delete", path: "no.bean", sha: gone }),
      ],
      [
        "a rename",
        () =>
          change(
            { operation: "create", path: "new.bean", text: "" },
            { operation: "delete", path: "no.bean", sha: gone },
          ),
      ],
    ])(
      "is NOT_FOUND for a file that was missing before: %s",
      async (_name, write) => {
        const sendIt = await write();
        const missing = {
          status: 404,
          error: "File no.bean does not exist",
        };
        expect(await sendIt()).toMatchObject(missing);
        // Also when another file's commit came in between, or no answer did.
        host.races = true;
        host.overtakes = () => void host.write("other.bean", "; pushed\n");
        expect(await sendIt()).toMatchObject(missing);
        expect(host.commits()).toBe(1);
        host.fails = droppedConnection();
        expect(await sendIt()).toMatchObject(missing);
        expect(host.commits()).toBe(1);
      },
    );

    it("is NOT_FOUND by the route for one file too", async () => {
      const sendIt = await remove("no.bean", gone);
      expect(await sendIt()).toMatchObject({ status: 404 });
      Object.assign(host.client.repos, {
        repoDeleteFile: () => Promise.reject(droppedConnection()),
      });
      expect(await sendIt()).toMatchObject({
        status: 404,
        error: "File no.bean does not exist",
      });
    });

    it.each([WRITES[1]!, WRITES[2]!])(
      "is NOT_FOUND, and no success, when a push removed the file first: %s",
      async (_name, write) => {
        const sendIt = await write();
        const { repoChangeFiles } = host.client.repos;
        const sha = await shaOf("old.bean");
        host.client.repos.repoChangeFiles = async (...args) => {
          host.client.repos.repoChangeFiles = repoChangeFiles;
          await repoChangeFiles("", "", {
            files: [{ operation: "delete", path: "old.bean", sha }],
          });
          return repoChangeFiles(...args);
        };
        expect(await sendIt()).toMatchObject({
          status: 404,
          error: "File old.bean does not exist",
        });
      },
    );

    it.each(WRITES)("stays a failure: %s", async (_name, write) => {
      const sendIt = await write();
      let filesRead = 0;
      wrapRead("repoGetContents", (read) => {
        filesRead += 1;
        return read();
      });
      host.fails = httpError(502, "");
      expect(await sendIt()).toMatchObject({ status: 502 });
      // Each file it changes or removes, once: an account can have hundreds.
      expect(filesRead).toBeLessThanOrEqual(3);
      host.fails = droppedConnection();
      expect(await sendIt()).toMatchObject({ status: 500 });
      expect(host.commits()).toBe(0);
    });

    it.each(WRITES)(
      "can be made again after a push to another file: %s",
      async (_name, write) => {
        const sendIt = await write();
        host.races = true;
        host.overtakes = () => void host.write("other.bean", "; pushed\n");
        expect(await sendIt()).toMatchObject({
          status: 409,
          code: "LEDGER_MOVED",
        });
        expect(host.commits()).toBe(1);
        expect(await sendIt()).toMatchObject({
          status: 200,
          commit: host.head(),
        });
      },
    );
  });

  it.each(WRITES)(
    "is made once of two at the same moment: %s",
    async (_name, write) => {
      const sendIt = await write();
      host.races = true;
      const answers = await Promise.all([sendIt(), sendIt()]);
      const [made, refused] = answers
        .map(({ status }) => status)
        .sort((x, y) => x - y);
      expect(made).toBe(200);
      expect([404, 409]).toContain(refused);
      expect(host.commits()).toBe(1);
    },
  );

  // Neither a success nor a refusal: backend-v2 reads a 503 as "may have been made".
  it.each([
    ["after", "a listing", 2, "repoGetAllCommits"],
    ["after", "the commits of a file", 3, "repoGetAllCommits"],
    ["before", "a listing", 1, "repoGetAllCommits"],
    ["after", "a tree", 1, "getTree"],
  ] as const)(
    "is unknown when the history cannot be read %s it: %s",
    async (_when, _what, nth, call) => {
      const sendIt = await WRITES[2]![1]();
      host.losesAnswer = () => {
        throw droppedConnection();
      };
      let calls = 0;
      wrapRead(call, async (read) => {
        calls += 1;
        if (calls === nth) throw httpError(502, "");
        return read();
      });
      expect(await sendIt()).toMatchObject({ status: 503 });
      expect(host.commits()).toBe(1);
    },
  );
});

function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status, error: { message } });
}
