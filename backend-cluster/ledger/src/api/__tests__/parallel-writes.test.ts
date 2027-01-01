import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setEntriesHandler } from "@/api/entries";
import { setFilesHandler } from "@/api/files";
import {
  droppedConnection,
  fakeGitHost,
} from "@/features/gitea/utils/__tests__/fake-git-host";
import { restErrorMiddleware } from "@/server/error-middleware";

/**
 * w31-routine/787: writes to one ledger at the same moment. Gitea answers the
 * loser of two commits with a 500 that has no text. Two that wrote the same
 * bytes both answered success, though one was made, and one beside a commit to
 * another file read as an outage.
 */
const MAIN = "2026-01-01 open Assets:Cash USD\n";
const FILES = { "main.bean": MAIN, "a.bean": "; a\n", "b.bean": "; b\n" };

let host: ReturnType<typeof fakeGitHost>;

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => host.client,
}));
jest.mock("../service-context", () => ({
  ...jest.requireActual("../service-context"),
  servicesForRequest: () => ({
    data: {
      getFavaOptions: async () => ({ currency_column: 61 }),
      getErrors: async () => [],
      checkProjectedErrors: async () => [],
      projectedEntryIds: async () => ["hash-1"],
      projectedSourceFiles: async () => Object.keys(FILES),
    },
  }),
}));

describe("writes to one ledger at once", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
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
    host.races = true;
    // Gitea's one-file routes commit as its many-file route does.
    const oneFile =
      (operation: string) =>
      async (
        owner: string,
        repo: string,
        path: string,
        body: { content: string; sha?: string },
      ) => {
        const { data } = await host.client.repos.repoChangeFiles(owner, repo, {
          files: [{ operation, path, ...body }],
        });
        const { data: content } = await host.client.repos.repoGetContents(
          owner,
          repo,
          path,
        );
        return { data: { ...data, content } };
      };
    Object.assign(host.client.repos, {
      repoCreateFile: oneFile("create"),
      repoUpdateFile: oneFile("update"),
    });
  });

  const send = async (method: string, path: string, body: unknown) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const { data, error, code } = (await response.json()) as Record<
      string,
      any
    >;
    return {
      status: response.status,
      commit: data?.commit as string | undefined,
      error,
      code,
    };
  };
  const addOpen = (filename = "main.bean") =>
    send("POST", "/entries/alice/books/bulk", {
      entries: [
        {
          type: "open",
          item: { date: "2026-10-17", account: "Assets:Savings" },
          filename,
        },
      ],
    });
  const b64 = (text: string) => Buffer.from(text).toString("base64");
  const sha = async (path: string) =>
    (await host.client.repos.repoGetContents("", "", path)).data.sha;
  const change = async (path: string, text: string) => {
    const known = host.files()![path] === undefined ? undefined : path;
    return send("POST", "/ledgers/alice/books/change-files", {
      files: [
        {
          operation: known ? "update" : "create",
          path,
          content: b64(text),
          ...(known && { sha: await sha(known) }),
        },
      ],
    });
  };
  const oneFile = async (method: "POST" | "PUT", path: string, text: string) =>
    send(method, "/ledgers/alice/books/files", {
      path,
      content: b64(text),
      ...(method === "PUT" && { sha: await sha(path) }),
    });

  /** Each success names a commit of its own, and no other commit was made. */
  const expectOneCommitEach = (
    answers: { status: number; commit?: string }[],
  ) => {
    const named = answers
      .filter(({ status }) => status < 300)
      .map(({ commit }) => commit);
    expect(named.every((commit) => commit && host.files(commit))).toBe(true);
    expect(new Set(named).size).toBe(named.length);
    expect(host.commits()).toBe(named.length);
  };
  const statuses = (answers: { status: number }[]) =>
    answers.map(({ status }) => status).sort();

  it.each([
    ["the same entry twice", () => addOpen()],
    ["the same text twice", () => change("main.bean", `${MAIN}; more\n`)],
    ["the same file twice", () => oneFile("PUT", "a.bean", "; new\n")],
    ["the same new file twice", () => oneFile("POST", "new.bean", "; n\n")],
  ])("%s: one is written, and only it succeeds", async (_name, write) => {
    const answers = await Promise.all([write(), write()]);
    expect(statuses(answers)).toEqual([expect.any(Number), 409]);
    expectOneCommitEach(answers);
    expect(host.commits()).toBe(1);
  });

  it.each([
    ["entries", () => [addOpen("a.bean"), addOpen("b.bean")]],
    ["changes", () => [change("a.bean", "; 1\n"), change("b.bean", "; 2\n")]],
    [
      "new files",
      () => ["x", "y", "z"].map((name) => change(`${name}.bean`, "; n\n")),
    ],
    [
      "one-file writes",
      () => [oneFile("PUT", "a.bean", "; 1\n"), oneFile("POST", "x.bean", "")],
    ],
  ])("%s in different files: all are written", async (_name, writes) => {
    const answers = await Promise.all(writes());
    expect(answers.every(({ status }) => status < 300)).toBe(true);
    expectOneCommitEach(answers);
  });

  describe("beside a commit that takes no turn, such as a push", () => {
    const pushElsewhere = () => void host.write("b.bean", "; pushed\n");

    it.each([
      ["entries", () => addOpen()],
      ["a change", () => change("a.bean", "; 1\n")],
    ])(
      "%s: refused as a write that can be made again as it is",
      async (_name, write) => {
        host.overtakes = pushElsewhere;
        expect(await write()).toMatchObject({
          status: 409,
          code: "LEDGER_MOVED",
          error: expect.stringMatching(
            /^Ledger file conflict: the ledger changed under a concurrent write/,
          ),
        });
        expect(host.commits()).toBe(1);
        expect((await write()).status).toBe(200);
      },
    );

    it("a one-file write is made again", async () => {
      host.overtakes = pushElsewhere;
      const answer = await oneFile("PUT", "a.bean", "; 1\n");
      expect(answer).toMatchObject({ status: 200, commit: host.head() });
      expect(host.text("a.bean")).toBe("; 1\n");
      expect(host.text("b.bean")).toBe("; pushed\n");
    });

    it("a one-file write gives up after three", async () => {
      let pushes = 0;
      const push = () => {
        pushes += 1;
        host.write("b.bean", `; ${pushes}\n`);
        // Once this one is cleared.
        queueMicrotask(() => (host.overtakes = push));
      };
      host.overtakes = push;
      expect(await oneFile("PUT", "a.bean", "; 1\n")).toMatchObject({
        status: 409,
        code: "LEDGER_MOVED",
      });
      expect(pushes).toBe(3);
    });

    it("a file that the push changed is no write to make again", async () => {
      host.overtakes = () => void host.write("a.bean", "; pushed\n");
      const answer = await change("a.bean", "; 1\n");
      expect(answer).toMatchObject({ status: 409, code: null });
      expect(host.text("a.bean")).toBe("; pushed\n");
    });
  });

  it("keeps an outage an outage", async () => {
    for (const write of [
      () => change("a.bean", "; 1\n"),
      () => oneFile("PUT", "a.bean", "; 1\n"),
    ]) {
      const commit = jest
        .spyOn(host.client.repos, "repoChangeFiles")
        .mockRejectedValue(
          Object.assign(new Error(), { status: 500, error: { message: "" } }),
        );
      expect((await write()).status).toBe(500);
      commit.mockRestore();
    }
    expect(host.commits()).toBe(0);
  });

  describe("when the bytes are there and the answer is not", () => {
    const lost = () => Object.assign(new Error("HTTP 502"), { status: 502 });
    /** A change worked out before another commit wrote the same bytes. */
    const afterTwin = async (failure: unknown) => {
      const files = [
        {
          operation: "update",
          path: "a.bean",
          content: b64("; 1\n"),
          sha: await sha("a.bean"),
        },
      ];
      host.write("a.bean", "; 1\n");
      host.fails = failure;
      return send("POST", "/ledgers/alice/books/change-files", { files });
    };

    it.each([
      ["a 502", lost],
      ["a dropped connection", droppedConnection],
    ])(
      "does not take another write's commit for its own: %s",
      async (_name, failure) => {
        expect(await afterTwin(failure())).toMatchObject({
          status: 409,
          error: expect.stringContaining("re-read it and retry"),
        });
      },
    );

    it("does not say that it was written when the history cannot be read", async () => {
      jest
        .spyOn(host.client.repos, "repoGetAllCommits")
        .mockRejectedValue(lost());
      expect((await afterTwin(lost())).status).toBe(503);
    });

    it("names the commit when it is its own", async () => {
      host.losesAnswer = () => {
        throw lost();
      };
      expect(await change("a.bean", "; 1\n")).toMatchObject({
        status: 200,
        commit: host.head(),
      });
    });
  });
});
