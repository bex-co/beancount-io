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
 * w31-routine/789: the bulk write refused a file that does not exist, so its
 * caller created each one first, empty, in a commit of its own. Undoing the
 * entries' commit then left the empty file behind. That commit creates the
 * file now, and a preview answers as the write does.
 */
const MAIN = "2026-01-01 open Assets:Cash USD\n";
const BROKEN = "Assets:Broken";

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
      checkProjectedErrors: async ({
        overlays,
      }: {
        overlays: { path: string; content: string }[];
      }) =>
        overlays.flatMap(({ path, content }) =>
          Buffer.from(content, "base64").toString().includes(BROKEN)
            ? [{ message: "broken", source: { filename: path, lineno: 1 } }]
            : [],
        ),
      projectedEntryIds: async ({ ranges }: { ranges: unknown[] }) =>
        ranges.map((_range, index) => `hash-${index}`),
      projectedSourceFiles: async () => ["main.bean"],
    },
  }),
}));

describe("bulk entries for files that do not exist yet", () => {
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
  });

  const open = (filename: string, account = "Assets:Savings") => ({
    type: "open",
    item: { date: "2027-01-01", account },
    filename,
  });
  const post = async (
    entries: unknown[],
    options: Record<string, unknown> = {},
  ) => {
    const response = await fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entries, ...options }),
    });
    const body = (await response.json()) as Record<string, any>;
    return { status: response.status, error: body.error, data: body.data };
  };

  it("creates them and their includes in the entries' one commit", async () => {
    const entries = [
      open("txns/2027.bean"),
      open("notes/2027.bean", "Assets:Notes"),
      open("main.bean", "Assets:Main"),
    ];
    const preview = await post(entries, { dryRun: true });
    expect(preview.status).toBe(200);
    expect(host.commits()).toBe(0);

    const { status, data } = await post(entries);
    expect(status).toBe(200);
    expect(host.commits()).toBe(1);
    expect(data.commit).toBe(host.head());
    expect(data.entry_hashes).toEqual(["hash-0", "hash-1", "hash-2"]);
    expect(data.included_files).toEqual(["txns/2027.bean", "notes/2027.bean"]);
    expect(preview.data.included_files).toEqual(data.included_files);
    expect(host.files()).toEqual({
      "main.bean": expect.stringMatching(
        /include "txns\/2027\.bean"\ninclude "notes\/2027\.bean"\n[^]*open Assets:Main\n$/,
      ),
      "txns/2027.bean": "2027-01-01 open Assets:Savings\n",
      "notes/2027.bean": "2027-01-01 open Assets:Notes\n",
    });
  });

  it("creates nothing for entries it refuses, unless allowInvalid", async () => {
    const entries = [open("txns/2027.bean", BROKEN)];
    expect((await post(entries)).status).toBe(400);
    expect(host.commits()).toBe(0);
    expect((await post(entries, { allowInvalid: true })).status).toBe(200);
    expect(host.commits()).toBe(1);
    expect(host.text("txns/2027.bean")).toContain(BROKEN);
  });

  // Held to the rule of the create route, which used to make the file.
  it.each([true, false])(
    "refuses a new name that not every system can store: dryRun %s",
    async (dryRun) => {
      const name = "txns/<year>.bean";
      const refused = await post([open("main.bean"), open(name)], { dryRun });
      expect(refused).toMatchObject({
        status: 400,
        error: expect.stringContaining(name),
      });
      expect(host.commits()).toBe(0);

      host.write(name, "");
      expect((await post([open(name)], { dryRun })).status).toBe(200);
    },
  );

  it("is a conflict when another write makes the file first", async () => {
    const commit = host.client.repos.repoChangeFiles;
    host.client.repos.repoChangeFiles = async (...args) => {
      host.write("txns/2027.bean", "; theirs\n");
      return commit(...args);
    };
    expect((await post([open("txns/2027.bean")])).status).toBe(409);
    expect(host.text("txns/2027.bean")).toBe("; theirs\n");
    expect(host.text()).toBe(MAIN);
  });

  it("finds the commit whose answer was lost, here or on the way back", async () => {
    const base = host.head();
    const entries = [open("txns/2027.bean")];
    host.losesAnswer = () => {
      throw droppedConnection();
    };
    const first = await post(entries, { base });
    expect(first).toMatchObject({ status: 200, data: { commit: host.head() } });
    expect(await post(entries, { base, dryRun: true })).toEqual(first);
    expect((await post(entries, { base })).status).toBe(409);
    expect(host.commits()).toBe(1);
  });
});
