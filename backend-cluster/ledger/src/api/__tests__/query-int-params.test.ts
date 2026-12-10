import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setLedgersHandler } from "@/api/ledgers";
import { setJournalHandler } from "@/api/journal";
import { restErrorMiddleware } from "@/server/error-middleware";

// `searchPage` refuses numeric 1.5/2.5 and `journalPage` refuses a fractional
// limit, because the OpenAPI contract types these query params as integers
// and the retired Python service's FastAPI schema refused the rest with 422.
// But the routes coerce the raw strings with `intQuery` (parseInt) first, so
// `?page=1.5` arrives as page 1, `?limit=2.5` as limit 2, and neither guard
// ever sees the value its docs promise to refuse.
const mockRepoSearch = jest.fn();
const mockUserGet = jest.fn();
const mockGetJournal = jest.fn();

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({
    users: {
      userGet: mockUserGet,
    },
    repos: {
      repoSearch: mockRepoSearch,
    },
  }),
}));

jest.mock("@/api/service-context", () => ({
  ledgerIdOf: () => "alice/books",
  servicesForRequest: () => ({
    journal: {
      getJournal: mockGetJournal,
    },
  }),
}));

describe("integer query params refuse non-integers", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setLedgersHandler(router);
    setJournalHandler(router);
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
    mockRepoSearch.mockReset();
    mockUserGet.mockReset();
    mockGetJournal.mockReset();
    mockUserGet.mockRejectedValue(new Error("not an owner"));
    mockRepoSearch.mockResolvedValue({ data: { ok: true, data: [] } });
    mockGetJournal.mockResolvedValue({ data: [], total: 0, is_empty: true });
  });

  it("serves a single-word search for integer page and limit", async () => {
    const response = await fetch(`${url}/ledgers/search?q=books&page=2&limit=7`);
    expect(response.status).toBe(200);
    expect(mockRepoSearch).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, limit: 7 }),
    );
  });

  it.each(["1.5", "2abc", "abc"])(
    "refuses GET /ledgers/search?q=books&page=%s instead of coercing it",
    async (raw) => {
      const response = await fetch(
        `${url}/ledgers/search?q=books&page=${encodeURIComponent(raw)}`,
      );
      expect(response.status).toBe(400);
      expect(mockRepoSearch).not.toHaveBeenCalled();
      expect(mockUserGet).not.toHaveBeenCalled();
    },
  );

  it.each(["2.5", "7abc", "abc"])(
    "refuses GET /ledgers/search?q=books&limit=%s instead of coercing it",
    async (raw) => {
      const response = await fetch(
        `${url}/ledgers/search?q=books&limit=${encodeURIComponent(raw)}`,
      );
      expect(response.status).toBe(400);
      expect(mockRepoSearch).not.toHaveBeenCalled();
      expect(mockUserGet).not.toHaveBeenCalled();
    },
  );

  it("serves a journal page for integer offset and limit", async () => {
    const response = await fetch(
      `${url}/journal/alice/books?offset=10&limit=20`,
    );
    expect(response.status).toBe(200);
    expect(mockGetJournal).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({ offset: 10, limit: 20 }),
      }),
    );
  });

  it.each(["2.5", "7abc", "abc"])(
    "refuses GET /journal/alice/books?limit=%s instead of coercing it",
    async (raw) => {
      const response = await fetch(
        `${url}/journal/alice/books?limit=${encodeURIComponent(raw)}`,
      );
      expect(response.status).toBe(400);
      expect(mockGetJournal).not.toHaveBeenCalled();
    },
  );

  it.each(["1.5", "3abc", "abc"])(
    "refuses GET /journal/alice/books?offset=%s instead of coercing it",
    async (raw) => {
      const response = await fetch(
        `${url}/journal/alice/books?offset=${encodeURIComponent(raw)}`,
      );
      expect(response.status).toBe(400);
      expect(mockGetJournal).not.toHaveBeenCalled();
    },
  );
});
