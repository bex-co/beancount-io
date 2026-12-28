import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setEntriesHandler } from "@/api/entries";
import {
  droppedConnection,
  fakeGitHost,
} from "@/features/gitea/utils/__tests__/fake-git-host";
import { restErrorMiddleware } from "@/server/error-middleware";

/**
 * w23-routine/548: a bulk write whose answer is lost, on either side of this
 * service, may have landed. This service looks when the Git host's answer is
 * the one lost; when its own is, the caller asks again with the write's `base`.
 */
const MAIN = "2026-01-01 open Assets:Cash USD\n";
const OTHER = `${MAIN}\n2026-01-02 open Equity:Other\n`;

let host: ReturnType<typeof fakeGitHost>;
const refs: (string | undefined)[] = [];
let limitChecks = 0;

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => host.client,
}));

jest.mock("@/core/ledger-limits", () => ({
  checkLedgerLimitsForFileChanges: async () => {
    limitChecks += 1;
  },
}));

jest.mock("../service-context", () => {
  const read =
    <T>(value: T) =>
    async ({ ref }: { ref?: string }) => {
      refs.push(ref);
      return value;
    };
  return {
    ...jest.requireActual("../service-context"),
    servicesForRequest: () => ({
      data: {
        getFavaOptions: read({ currency_column: 61 }),
        getErrors: read([]),
        checkProjectedErrors: read([]),
        projectedEntryIds: read(["hash-1"]),
        projectedSourceFiles: read(["main.bean"]),
      },
    }),
  };
});

describe("a bulk entries write whose answer is lost", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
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
    host = fakeGitHost({ "main.bean": MAIN });
    refs.length = 0;
    limitChecks = 0;
  });

  const post = async (options: { base?: string; dryRun?: boolean } = {}) => {
    const response = await fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        entries: [
          {
            type: "open",
            item: { date: "2026-10-17", account: "Assets:Savings" },
          },
        ],
        ...options,
      }),
    });
    const body = (await response.json()) as Record<string, any>;
    return { status: response.status, error: body.error, data: body.data };
  };
  const written = () => host.text().match(/open Assets:Savings/g)?.length ?? 0;

  describe("by the Git host", () => {
    const bad502 = () => Object.assign(new Error("HTTP 502"), { status: 502 });

    it.each([
      ["a dropped connection", droppedConnection],
      ["a 502", bad502],
    ])("is a success when the commit landed: %s", async (_name, failure) => {
      host.losesAnswer = () => {
        throw failure();
      };
      expect((await post()).status).toBe(200);
      expect(written()).toBe(1);
    });

    it.each([
      ["a dropped connection", droppedConnection],
      ["a 502", bad502],
    ])(
      "finds the commit under another client's: %s",
      async (_name, failure) => {
        let landed = "";
        host.losesAnswer = () => {
          landed = host.head();
          host.write("main.bean", `${host.text()}\n; theirs\n`);
          throw failure();
        };
        expect(await post()).toMatchObject({
          status: 200,
          data: { commit: landed },
        });
        expect(written()).toBe(1);
      },
    );

    it("is a conflict when another client's commit won", async () => {
      host.fails = droppedConnection();
      const commit = host.client.repos.repoChangeFiles;
      host.client.repos.repoChangeFiles = async (...args) => {
        host.write("main.bean", OTHER);
        return commit(...args);
      };
      expect((await post()).status).toBe(409);
      expect(written()).toBe(0);
    });

    it("stays a failure when the files did not change", async () => {
      host.fails = droppedConnection();
      expect((await post()).status).toBe(500);
      expect(host.commits()).toBe(0);
    });

    // Neither says anything about the commit, whatever the files hold.
    it.each([
      ["an abort", new DOMException("aborted", "AbortError")],
      ["a mistake in our code", new TypeError("x is not a function")],
    ])("never reads %s as landed", async (_name, failure) => {
      host.losesAnswer = () => {
        throw failure;
      };
      expect((await post()).status).toBe(500);
    });
  });

  describe("on the way back to the caller", () => {
    it("works the write out on its base, and refuses it once a file moved", async () => {
      const base = host.head();
      expect(await post({ base })).toMatchObject({
        status: 200,
        data: { commit: host.head() },
      });
      expect(new Set(refs)).toEqual(new Set([base]));
      expect((await post({ base })).status).toBe(409);
      expect(written()).toBe(1);
    });

    it("answers a dry run on that base with the commit that was made", async () => {
      const base = host.head();
      const first = await post({ base });
      limitChecks = 0;
      const again = await post({ base, dryRun: true });
      expect(again).toEqual(first);
      expect(again.data).toMatchObject({ entry_hashes: ["hash-1"] });
      expect(host.commits()).toBe(1);
      // It is in the ledger: a limit it reached since has nothing to refuse.
      expect(limitChecks).toBe(0);
    });

    it("finds it after other commits, and after an undo", async () => {
      const base = host.head();
      const landed = (await post({ base })).data.commit;
      for (let i = 0; i < 60; i += 1) {
        host.write("main.bean", `${host.text()}; ${i}\n`);
      }
      host.write("main.bean", MAIN);
      expect((await post({ base, dryRun: true })).data.commit).toBe(landed);
    });

    it("previews a write that is not in the history since", async () => {
      // The same entry, there before: it is not this write.
      await post();
      const base = host.head();
      for (const text of [OTHER, `${OTHER}; more\n`]) {
        const preview = await post({ base, dryRun: true });
        expect(preview.data).toMatchObject({
          entry_hashes: [],
          preview: [{ path: "main.bean" }],
        });
        expect(preview.data).not.toHaveProperty("commit");
        host.write("main.bean", text);
      }
    });

    it("refuses a base that is not a full sha", async () => {
      for (const base of ["main", "abc1234", ""]) {
        expect(await post({ base })).toMatchObject({
          status: 400,
          error: "base must be a full commit sha",
        });
      }
    });
  });
});
