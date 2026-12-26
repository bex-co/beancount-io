import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setJournalHandler } from "@/api/journal";
import { restErrorMiddleware } from "@/server/error-middleware";

/**
 * w23-routine/549: the wire of a delete or an edit sent again on its `base`.
 * The service answers a preview that found the write's commit with that
 * `commit`; the route then says what the write itself said.
 */
const write = jest.fn();

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
}));
jest.mock("@/api/service-context", () => ({
  ledgerIdOf: () => "alice/books",
  servicesForRequest: () => ({
    journal: {
      updateSourceSlice: write,
      deleteSourceSlice: write,
      deleteMultiSourceSlices: write,
    },
  }),
}));

const BASE = "a".repeat(40);
const RESULT = {
  entryHash: "hash",
  newEntryHash: "hash",
  deletedHashes: ["hash"],
  files: ["main.bean"],
  preview: [{ path: "main.bean", text: "the entry" }],
  validation: { errorsBefore: 0, errorsAfter: 0, newErrors: [] },
};
const REF = { entry_hash: "hash", sha256sum: "sum" };

describe.each([
  ["PUT", "source-slice", { ...REF, new_content: "x" }, "update"],
  ["DELETE", "source-slice", REF, "delete"],
  ["DELETE", "source-slices", { entries: [REF] }, "delete"],
])("%s /journal/{owner}/{repo}/%s with a base", (method, path, input, verb) => {
  let server: http.Server;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setJournalHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => write.mockReset().mockResolvedValue(RESULT));

  const send = async (body: object) => {
    const { port } = server.address() as { port: number };
    const response = await fetch(
      `http://127.0.0.1:${port}/journal/alice/books/${path}`,
      {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...input, ...body }),
      },
    );
    const { data, error } = (await response.json()) as Record<string, any>;
    return { status: response.status, data, error };
  };

  it("hands the base on, and none when the caller names none", async () => {
    await send({ base: BASE });
    await send({});
    expect(write.mock.calls.map(([params]) => params.base)).toEqual([
      BASE,
      undefined,
    ]);
  });

  it("refuses a base that is not a full sha, writing nothing", async () => {
    for (const base of ["main", "abc1234", ""]) {
      expect(await send({ base })).toMatchObject({
        status: 400,
        error: "base must be a full commit sha",
      });
    }
    expect(write).not.toHaveBeenCalled();
  });

  it("answers a preview that found the commit as the write did", async () => {
    write.mockResolvedValue({ ...RESULT, commit: "c0ffee" });
    const first = await send({ base: BASE });
    expect(await send({ base: BASE, dryRun: true })).toEqual(first);
    expect(first.data).toMatchObject({ commit: "c0ffee" });
    expect(first.data).not.toHaveProperty("preview");
  });

  it("answers any other preview as a preview", async () => {
    const { data } = await send({ base: BASE, dryRun: true });
    expect(data).toMatchObject({
      message: expect.stringMatching(new RegExp(`^Would ${verb} `)),
      preview: RESULT.preview,
    });
  });
});
