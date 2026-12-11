import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setFilesHandler } from "@/api/files";
import { setEntriesHandler } from "@/api/entries";
import { setLedgersHandler } from "@/api/ledgers";
import { restErrorMiddleware } from "@/server/error-middleware";
import { getLedgerLimits } from "@/core/backend-v2-limits";

/**
 * w7/m10: every app-mediated write route holds the ledger to its owner's size
 * limit, measured as every blob in the tree of `main`. The routes, the limit
 * check and the measurement are real; Gitea is an in-memory repository and
 * backend-v2's limits answer is stubbed. No directive limit is known here, so
 * only the size check can refuse.
 */
const KB = 1024;
const repo = new Map<string, Buffer>();
let head = 0;
/** Commit `n`'s SHA. */
const shaOf = (n: number) => n.toString(16).padStart(40, "0");
const treeReads = { count: 0 };

const contents = (path: string) => {
  const bytes = repo.get(path);
  if (!bytes) throw Object.assign(new Error("404"), { status: 404 });
  return {
    name: path,
    path,
    type: "file",
    sha: `blob-${path}-${bytes.length}`,
    size: bytes.length,
    content: bytes.toString("base64"),
    encoding: "base64",
  };
};
const commit = () => {
  head += 1;
  return { commit: { sha: shaOf(head) } };
};

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: (ctx: { get(field: string): string }) =>
    ctx.get("x-directive-limit-exempt") === "1",
  giteaClientForRequest: () => ({
    repos: {
      repoGetAllCommits: async () => ({ data: [{ sha: shaOf(head) }] }),
      getTree: async (
        _owner: string,
        _repo: string,
        sha: string,
        query: { page?: number },
      ) => {
        treeReads.count += 1;
        // The commit the check resolved, one page of the tree at a time.
        expect(sha).toBe(shaOf(head));
        const blobs = [...repo].map(([path, bytes]) => ({
          path,
          type: "blob",
          size: bytes.length,
        }));
        const page = query.page ?? 1;
        return {
          data: {
            tree: [
              ...(page === 1 ? [{ path: "documents", type: "tree" }] : []),
              ...blobs.slice((page - 1) * 2, page * 2),
            ],
            truncated: page * 2 < blobs.length,
          },
        };
      },
      repoGetContents: async (_owner: string, _repo: string, path: string) => ({
        data: contents(decodeURIComponent(path)),
      }),
      repoCreateFile: async (
        _owner: string,
        _repo: string,
        path: string,
        body: { content: string },
      ) => {
        repo.set(decodeURIComponent(path), Buffer.from(body.content, "base64"));
        return {
          data: { content: contents(decodeURIComponent(path)), ...commit() },
        };
      },
      repoUpdateFile: async (
        _owner: string,
        _repo: string,
        path: string,
        body: { content: string },
      ) => {
        repo.set(decodeURIComponent(path), Buffer.from(body.content, "base64"));
        return {
          data: { content: contents(decodeURIComponent(path)), ...commit() },
        };
      },
      repoDeleteFile: async (_owner: string, _repo: string, path: string) => {
        repo.delete(decodeURIComponent(path));
        return { data: commit() };
      },
      repoChangeFiles: async (
        _owner: string,
        _repo: string,
        body: {
          files: Array<{
            operation: string;
            path: string;
            content?: string;
            from_path?: string;
          }>;
        },
      ) => {
        for (const op of body.files) {
          if (op.from_path) repo.delete(op.from_path);
          if (op.operation === "delete") repo.delete(op.path);
          else repo.set(op.path, Buffer.from(op.content ?? "", "base64"));
        }
        return { data: commit() };
      },
    },
  }),
}));

jest.mock("@/core/backend-v2-limits", () => ({ getLedgerLimits: jest.fn() }));
const limits = getLedgerLimits as jest.Mock;

// The bulk route's ledger checks are the engine's; none of them is under test.
jest.mock("../service-context", () => ({
  ...jest.requireActual("../service-context"),
  servicesForRequest: () => ({
    data: {
      getFavaOptions: async () => ({ currency_column: 61 }),
      getErrors: async () => [],
      checkProjectedErrors: async () => [],
      projectedSourceFiles: async ({
        overlays,
      }: {
        overlays: Array<{ path: string }>;
      }) => overlays.map((overlay) => overlay.path),
    },
  }),
}));

let server: http.Server;
let base: string;

beforeAll(async () => {
  const router = new Router();
  setFilesHandler(router);
  setEntriesHandler(router);
  setLedgersHandler(router);
  const app = new Koa();
  app.use(restErrorMiddleware()).use(bodyParser()).use(router.routes());
  server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const MAIN = "2026-01-01 open Assets:Cash USD\n";
/** `n` KB of a non-ledger file, e.g. a receipt. */
const kb = (n: number) => Buffer.alloc(n * KB, 1);
const b64 = (bytes: Buffer | string) => Buffer.from(bytes).toString("base64");

/** A ledger of `main.bean` plus a `size` KB receipt, limited to `limitKb`. */
function ledger(sizeKb: number, limitKb: number | null) {
  repo.clear();
  head = 1;
  treeReads.count = 0;
  repo.set("main.bean", Buffer.from(MAIN));
  repo.set("documents/a.pdf", kb(sizeKb));
  limits.mockReset();
  limits.mockResolvedValue({ maxDirectives: null, maxRepoSizeKb: limitKb });
}

function send(
  method: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const createFile = (path: string, bytes: Buffer, headers = {}) =>
  send(
    "POST",
    "/ledgers/alice/books/files",
    { path, content: b64(bytes) },
    headers,
  );
const updateFile = (path: string, bytes: Buffer) =>
  send("PUT", "/ledgers/alice/books/files", {
    path,
    content: b64(bytes),
    sha: contents(path).sha,
  });
const changeFiles = (files: unknown[]) =>
  send("POST", "/ledgers/alice/books/change-files", { files });
const addEntries = (attachments: unknown[] = []) =>
  send("POST", "/entries/alice/books/bulk", {
    entries: [
      {
        type: "note",
        item: {
          date: "2026-02-01",
          account: "Assets:Cash",
          comment: "Receipt filed",
        },
      },
    ],
    attachments,
  });

async function expectRefused(response: Response, limitKb: number) {
  const body = (await response.json()) as {
    code: string;
    error: string;
    details: { limit: number; current: number; before: number };
  };
  expect(response.status).toBe(403);
  expect(body.code).toBe("repo_size_limit_exceeded");
  expect(body.details.limit).toBe(limitKb);
  expect(body.details.current).toBeGreaterThan(limitKb);
  // The message names the ledger's size, the plan's limit, and the way out.
  expect(body.error).toMatch(/would bring the ledger to [\d.]+ MB/u);
  expect(body.error).toMatch(/it is [\d.]+ MB now/u);
  expect(body.error).toContain("Deleting files or entries frees space");
  expect(body.error).toMatch(/over its [\d.]+ MB size limit\./u);
  expect(body.error).toContain(
    "A higher plan on the ledger owner's account raises the limit.",
  );
  return body;
}

describe("each write route and the ledger size limit", () => {
  it("POST files refuses a file that takes the ledger past the limit, and stores nothing", async () => {
    ledger(90, 100);

    const body = await expectRefused(
      await createFile("documents/b.pdf", kb(20)),
      100,
    );

    expect(body.details.before).toBe(91);
    expect(body.details.current).toBe(111);
    expect(repo.has("documents/b.pdf")).toBe(false);
  });

  it("POST files stores a file that stays within the limit", async () => {
    ledger(50, 100);

    const response = await createFile("documents/b.pdf", kb(20));

    expect(response.status).toBe(201);
    expect(repo.has("documents/b.pdf")).toBe(true);
  });

  it("PUT files refuses an edit that grows a ledger already over the limit", async () => {
    ledger(120, 100);

    await expectRefused(await updateFile("documents/a.pdf", kb(121)), 100);
    expect(repo.get("documents/a.pdf")?.length).toBe(120 * KB);
  });

  it("PUT files lets a shrinking edit through on a ledger over the limit", async () => {
    ledger(120, 100);

    const response = await updateFile("documents/a.pdf", kb(110));

    expect(response.status).toBe(200);
    expect(repo.get("documents/a.pdf")?.length).toBe(110 * KB);
  });

  it("DELETE files always deletes, even on a ledger over the limit", async () => {
    ledger(120, 100);

    const response = await send("DELETE", "/ledgers/alice/books/files", {
      path: "documents/a.pdf",
      sha: contents("documents/a.pdf").sha,
    });

    expect(response.status).toBe(200);
    expect(repo.has("documents/a.pdf")).toBe(false);
  });

  it("change-files refuses a growing commit past the limit", async () => {
    ledger(90, 100);

    await expectRefused(
      await changeFiles([
        { operation: "create", path: "documents/b.pdf", content: b64(kb(20)) },
      ]),
      100,
    );
    expect(repo.has("documents/b.pdf")).toBe(false);
  });

  it("change-files lets a deletion and a smaller replacement through on an over-limit ledger", async () => {
    ledger(120, 100);

    const response = await changeFiles([
      { operation: "delete", path: "documents/a.pdf" },
      { operation: "create", path: "documents/b.pdf", content: b64(kb(10)) },
    ]);

    expect(response.status).toBe(200);
    expect([...repo.keys()].sort()).toEqual(["documents/b.pdf", "main.bean"]);
  });

  it("change-files counts a move as leaving its old path", async () => {
    ledger(120, 100);

    const response = await changeFiles([
      {
        operation: "update",
        path: "documents/renamed.pdf",
        from_path: "documents/a.pdf",
        content: b64(kb(120)),
      },
    ]);

    expect(response.status).toBe(200);
    expect(repo.has("documents/renamed.pdf")).toBe(true);
  });

  it("bulk entries refuse an attachment that takes the ledger past the limit, committing nothing", async () => {
    ledger(90, 100);

    await expectRefused(
      await addEntries([{ path: "documents/r.pdf", content: b64(kb(20)) }]),
      100,
    );
    expect(repo.get("main.bean")?.toString()).toBe(MAIN);
    expect(repo.has("documents/r.pdf")).toBe(false);
  });

  it("bulk entries refuse even a small entry on a ledger already over the limit", async () => {
    ledger(120, 100);

    await expectRefused(await addEntries(), 100);
  });

  it("bulk entries commit within the limit", async () => {
    ledger(50, 100);

    const response = await addEntries([
      { path: "documents/r.pdf", content: b64(kb(10)) },
    ]);

    expect(response.status).toBe(200);
    expect(repo.has("documents/r.pdf")).toBe(true);
  });
});

describe("what the size limit never refuses", () => {
  it("an Enterprise owner's ledger (-1), without reading its tree", async () => {
    ledger(500, -1);

    expect((await createFile("documents/b.pdf", kb(50))).status).toBe(201);
    expect(treeReads.count).toBe(0);
  });

  it("a ledger whose owner's limit is unknown (backend-v2 failed)", async () => {
    ledger(500, null);

    expect((await createFile("documents/b.pdf", kb(50))).status).toBe(201);
  });

  it("a write the caller marks exempt, without asking backend-v2", async () => {
    ledger(500, 100);

    const response = await createFile("documents/b.pdf", kb(50), {
      "x-directive-limit-exempt": "1",
    });

    expect(response.status).toBe(201);
    expect(limits).not.toHaveBeenCalled();
  });

  it("asks backend-v2 once per write", async () => {
    ledger(10, 100);

    await addEntries([{ path: "documents/r.pdf", content: b64(kb(10)) }]);

    expect(limits).toHaveBeenCalledTimes(1);
    expect(limits).toHaveBeenCalledWith("alice");
  });
});

describe("GET /ledgers/:owner/:repo_name/size", () => {
  it("reports the measure the limit holds writes to, and the commit measured", async () => {
    ledger(90, 100);

    const response = await fetch(`${base}/ledgers/alice/books/size`);
    const body = (await response.json()) as {
      success: boolean;
      data: { bytes: number; sha: string };
    };

    expect(response.status).toBe(200);
    // Every blob on every page: the receipt and the ledger file.
    expect(body.data).toEqual({
      bytes: 90 * KB + Buffer.byteLength(MAIN),
      sha: shaOf(1),
    });
  });

  it("measures the commit a SHA names, and refuses anything else as a ref", async () => {
    ledger(90, 100);

    const pinned = await fetch(
      `${base}/ledgers/alice/books/size?ref=${shaOf(1)}`,
    );
    expect(((await pinned.json()) as { data: unknown }).data).toEqual({
      bytes: 90 * KB + Buffer.byteLength(MAIN),
      sha: shaOf(1),
    });

    const bad = await fetch(`${base}/ledgers/alice/books/size?ref=main`);
    expect(bad.status).toBe(400);
  });
});
