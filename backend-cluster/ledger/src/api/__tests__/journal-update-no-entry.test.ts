import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setJournalHandler } from "@/api/journal";
import { restErrorMiddleware } from "@/server/error-middleware";

// w31-routine/636: what the route puts on the wire for an edit whose new text
// the engine reads as no entry. The service's answer is scripted (its own
// tests cover how it resolves the hash); under test is the route: null hashes,
// and a message that says why there is none and how to fix it.
const updateSourceSlice = jest.fn();

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
}));

jest.mock("@/api/service-context", () => ({
  ledgerIdOf: () => "alice/books",
  servicesForRequest: () => ({ journal: { updateSourceSlice } }),
}));

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

const validation = { errorsBefore: 0, errorsAfter: 1, newErrors: [] };

describe("PUT /journal/{owner}/{repo}/source-slice", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setJournalHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    url = await listen(server);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const put = async (dryRun: boolean) => {
    const response = await fetch(`${url}/journal/alice/books/source-slice`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        entry_hash: "c2d9cb896d6d051d99ffe77ee1a20121",
        sha256sum: "cdc85e21",
        new_content: "2026-08-29 balance Assets:Cash  49.75 usd",
        allowInvalid: true,
        dryRun,
      }),
    });
    expect(response.status).toBe(200);
    return ((await response.json()) as { data: Record<string, unknown> }).data;
  };

  it.each([
    [
      false,
      "Updated entry c2d9cb896d6d051d99ffe77ee1a20121, but the new text is not read as an entry, so it has no hash: fix it by editing its file",
    ],
    [
      true,
      "Would update entry c2d9cb896d6d051d99ffe77ee1a20121, but the new text is not read as an entry, so it would have no hash",
    ],
  ])(
    "answers null hashes and says why (dry run: %s)",
    async (dryRun, message) => {
      updateSourceSlice.mockResolvedValueOnce({
        entryHash: null,
        newEntryHash: null,
        newSha256sum: "445c6ed7",
        unchanged: false,
        files: ["main.bean"],
        preview: [],
        validation,
      });

      const data = await put(dryRun);

      expect(data).toMatchObject({
        message,
        entry_hash: null,
        new_entry_hash: null,
      });
    },
  );

  it("names the new hash, with no such clause, for text that is an entry", async () => {
    updateSourceSlice.mockResolvedValueOnce({
      entryHash: "3ba3c8c3",
      newEntryHash: "3ba3c8c3",
      newSha256sum: "445c6ed7",
      unchanged: false,
      files: ["main.bean"],
      preview: [],
      validation,
    });

    expect(await put(false)).toMatchObject({
      message: "Updated entry c2d9cb896d6d051d99ffe77ee1a20121",
      entry_hash: "3ba3c8c3",
      new_entry_hash: "3ba3c8c3",
    });
  });
});
