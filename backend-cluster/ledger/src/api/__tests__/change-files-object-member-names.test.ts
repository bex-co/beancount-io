import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setFilesHandler } from "@/api/files";
import { getLedgerLimits } from "@/core/backend-v2-limits";
import { fakeGitHost } from "@/features/gitea/utils/__tests__/fake-git-host";
import { collectSourceFiles } from "@/foundation/rustledger";
import { restErrorMiddleware } from "@/server/error-middleware";

/**
 * A file may be named like a member of every object (`constructor`), and its
 * ledger is held to its plan's limits as with any other name. The route, both
 * limit checks and the loader are real, over an in-memory repository. The
 * engine cannot boot under jest, so the count is the dated lines of the files
 * the real include walk reaches.
 */
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  countLedgerDirectives: async (files: Record<string, string>) =>
    collectSourceFiles(files, "main.bean")
      .flatMap((path) => files[path].split("\n"))
      .filter((line) => /^\d{4}-\d{2}-\d{2} /u.test(line)).length,
}));

jest.mock("@/core/backend-v2-limits", () => ({ getLedgerLimits: jest.fn() }));

let host: ReturnType<typeof fakeGitHost>;
jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => false,
  giteaClientForRequest: () => host.client,
}));

const LIMITS = { maxDirectives: 10, maxRepoSizeKb: 4 };
const directives = (count: number) =>
  "2026-01-01 commodity USD\n".repeat(count);

let server: http.Server;
let url: string;
let ledgers = 0;

beforeAll(async () => {
  (getLedgerLimits as jest.Mock).mockResolvedValue(LIMITS);
  const router = new Router();
  setFilesHandler(router);
  const app = new Koa();
  app.use(restErrorMiddleware()).use(bodyParser()).use(router.routes());
  server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** A ledger that includes `name` and holds these files, a repository of its own. */
function ledger(name: string, files: [string, string][]) {
  ledgers += 1;
  host = fakeGitHost(
    Object.fromEntries([["main.bean", `include "${name}"\n`], ...files]),
  );
}

/** Commits `[path, text]` changes, a deletion where the text is null. */
async function change(...files: [string, string | null][]) {
  const operations = await Promise.all(
    files.map(async ([path, text]) => {
      const exists = Object.hasOwn(host.files()!, path);
      const { repoGetContents } = host.client.repos;
      return {
        path,
        operation: text === null ? "delete" : exists ? "update" : "create",
        ...(text !== null && { content: Buffer.from(text).toString("base64") }),
        ...(exists && { sha: (await repoGetContents("", "", path)).data.sha }),
      };
    }),
  );
  const response = await fetch(
    `${url}/ledgers/alice/b${ledgers}/change-files`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ files: operations }),
    },
  );
  const { code } = (await response.json()) as { code?: string };
  return { status: response.status, code };
}

describe.each(["entries.bean", "__proto__", "constructor"])(
  "change-files and the plan limits of a ledger that includes %s",
  (name) => {
    it("refuses an update past the entry limit, and stores nothing", async () => {
      ledger(name, [[name, directives(2)]]);

      expect(await change([name, directives(11)])).toEqual({
        status: 403,
        code: "directive_limit_exceeded",
      });
      expect(host.commits()).toBe(0);
    });

    it("refuses an update past the size limit, and stores nothing", async () => {
      ledger(name, [[name, directives(2)]]);

      expect(await change([name, `; ${"a".repeat(5 * 1024)}\n`])).toEqual({
        status: 403,
        code: "repo_size_limit_exceeded",
      });
      expect(host.commits()).toBe(0);
    });

    it("refuses a rename onto it that takes the ledger past the entry limit", async () => {
      ledger(name, [["draft.bean", directives(11)]]);

      expect(
        await change([name, directives(11)], ["draft.bean", null]),
      ).toEqual({ status: 403, code: "directive_limit_exceeded" });
      expect(host.commits()).toBe(0);
    });

    it("stores an update within both limits", async () => {
      ledger(name, [[name, directives(2)]]);

      expect(await change([name, directives(10)])).toMatchObject({
        status: 200,
      });
      expect(host.text(name)).toBe(directives(10));
    });
  },
);
