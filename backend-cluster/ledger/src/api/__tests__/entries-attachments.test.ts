import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setEntriesHandler } from "@/api/entries";
import { restErrorMiddleware } from "@/server/error-middleware";

/**
 * w31-routine/430: a git-stored receipt was committed on its own, then its
 * entries in a second commit, so undoing the entries' commit left the receipt
 * behind. The bulk route now creates the attachments in the entries' commit.
 * The engine's document check is scripted here (unit tests are WASM-free): a
 * `document` naming a file the projected tree lacks is an error.
 */
const MAIN =
  "2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food USD\n";
const RECEIPT = "documents/2026-09-01-cafe-abc123.pdf";
const BYTES = Buffer.from("%PDF-1.4 receipt ÿ\u0000").toString("base64");
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

type Operation = { operation: string; path: string; content: string };
const committed: { files: Operation[]; message: string }[] = [];
const checks: { addedFiles?: readonly string[] }[] = [];
let reads = 0;

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({
    repos: {
      repoGetContents: async (_owner: string, _repo: string, path: string) => {
        reads += 1;
        if (decodeURIComponent(path) === "main.bean")
          return { data: { content: b64(MAIN), sha: "sha-main" } };
        throw Object.assign(new Error("404"), { status: 404 });
      },
      repoChangeFiles: async (
        _owner: string,
        _repo: string,
        body: { files: Operation[]; message: string },
      ) => {
        committed.push(body);
        return { data: { commit: { sha: "c1" } } };
      },
    },
  }),
}));

jest.mock("@/core/directive-limit", () => ({
  checkDirectiveLimitForFileChanges: async () => undefined,
}));

jest.mock("../service-context", () => ({
  ...jest.requireActual("../service-context"),
  servicesForRequest: () => ({
    data: {
      getFavaOptions: async () => ({ currency_column: 61 }),
      getErrors: async () => [],
      checkProjectedErrors: async (params: {
        overlays: { path: string; content: string }[];
        addedFiles?: readonly string[];
      }) => {
        checks.push({ addedFiles: params.addedFiles });
        const tree = new Set(["main.bean", ...(params.addedFiles ?? [])]);
        const main = params.overlays.find((o) => o.path === "main.bean");
        const text = Buffer.from(main?.content ?? "", "base64").toString();
        return text.split("\n").flatMap((line, index) => {
          const named = /^\S+ document \S+ "([^"]+)"/.exec(line)?.[1];
          return named && !tree.has(named)
            ? [
                {
                  message: `Document file not found: ${named}`,
                  source: { filename: "main.bean", lineno: index + 1 },
                },
              ]
            : [];
        });
      },
      projectedSourceFiles: async ({ overlays }: { overlays: Operation[] }) =>
        overlays.map((overlay) => overlay.path),
    },
  }),
}));

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

describe("bulk entries create their attachments in the same commit", () => {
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
    url = await listen(server);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    committed.length = 0;
    checks.length = 0;
    reads = 0;
  });

  const post = (body: Record<string, unknown>) =>
    fetch(`${url}/entries/alice/books/bulk`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const document = (filename: string) => ({
    type: "document",
    item: {
      date: "2026-09-01",
      account: "Expenses:Food",
      filename,
      links: ["rcpt_abc123"],
    },
  });
  const transaction = {
    type: "transaction",
    item: {
      date: "2026-09-01",
      flag: "*",
      payee: "Cafe",
      narration: "Breakfast",
      links: ["rcpt_abc123"],
      postings: [
        {
          account: "Expenses:Food",
          units: { number: "5.00", currency: "USD" },
        },
        { account: "Assets:Cash", units: { number: "-5.00", currency: "USD" } },
      ],
    },
  };
  const receipt = { path: RECEIPT, content: BYTES };

  it("commits the receipt and the entries naming it as one commit", async () => {
    const response = await post({
      entries: [document(RECEIPT), transaction],
      attachments: [receipt],
    });
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(200);
    expect(body.data.commit).toBe("c1");
    expect(body.data.new_errors).toEqual([]);
    expect(committed).toHaveLength(1);
    const [commit] = committed;
    expect(
      commit.files.map(({ operation, path }) => [operation, path]),
    ).toEqual([
      ["update", "main.bean"],
      ["create", RECEIPT],
    ]);
    // The bytes go to the repository as sent, never through a text decode.
    expect(commit.files[1].content).toBe(BYTES);
    expect(commit.message).toBe(`Add 2 entries with ${RECEIPT}`);
    expect(checks).toEqual([{ addedFiles: [RECEIPT] }]);
  });

  it("refuses the document without its attachment, committing nothing", async () => {
    const response = await post({ entries: [document(RECEIPT), transaction] });
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(400);
    expect(body.code).toBe("NEW_LEDGER_ERRORS");
    expect(body.details.detail).toMatch(/Document file not found/);
    expect(committed).toEqual([]);
  });

  it("refuses a write the attachment does not fix, storing no attachment", async () => {
    const response = await post({
      entries: [document("documents/other.pdf"), transaction],
      attachments: [receipt],
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { code: string }).code).toBe(
      "NEW_LEDGER_ERRORS",
    );
    expect(committed).toEqual([]);
  });

  it("checks a preview against the attachment and commits nothing", async () => {
    const response = await post({
      entries: [document(RECEIPT), transaction],
      attachments: [receipt],
      dryRun: true,
    });
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(200);
    expect(body.data.new_errors).toEqual([]);
    expect(checks).toEqual([{ addedFiles: [RECEIPT] }]);
    expect(committed).toEqual([]);
  });

  it("keeps a write without attachments to its entry files", async () => {
    const response = await post({ entries: [transaction] });
    expect(response.status).toBe(200);
    expect(committed[0].files.map(({ path }) => path)).toEqual(["main.bean"]);
    expect(committed[0].message).toBe('Add 2026-09-01 "Cafe"');
  });

  it.each<[string, unknown, RegExp]>([
    [
      "not a list",
      receipt,
      /^attachments must be a list of paths and base64 contents$/,
    ],
    ["a missing path", [{ content: BYTES }], /^File path must not be empty$/],
    [
      "a path out of the ledger",
      [{ ...receipt, path: "../x.pdf" }],
      /^Invalid file path: \.\.\/x\.pdf$/,
    ],
    [
      "a path inside .git",
      [{ ...receipt, path: ".git/x.pdf" }],
      /inside \.git/,
    ],
    [
      "a path no checkout can hold",
      [{ ...receipt, path: "docs/a:b.pdf" }],
      /Windows cannot store/,
    ],
    [
      "no content",
      [{ path: RECEIPT }],
      /^attachments\[0\]\.content must be base64 text$/,
    ],
    [
      "two of one path",
      [receipt, receipt],
      /^attachments\[1\]\.path ".+" is another attachment's path$/,
    ],
    [
      "an entry file's path",
      [{ ...receipt, path: "main.bean" }],
      /^attachments\[0\]\.path "main\.bean" is a file the entries are written to$/,
    ],
  ])(
    "refuses attachments with %s before reading or committing",
    async (_label, attachments, message) => {
      const response = await post({
        entries: [document(RECEIPT), transaction],
        attachments,
      });
      const body = (await response.json()) as Record<string, any>;
      expect(response.status).toBe(400);
      expect(body.error).toMatch(message);
      expect(reads).toBe(0);
      expect(committed).toEqual([]);
    },
  );
});
