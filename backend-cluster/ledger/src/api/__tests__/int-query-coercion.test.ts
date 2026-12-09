import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import { setKeysHandler } from "@/api/keys";
import { setLedgersHandler } from "@/api/ledgers";
import { setCollaboratorsHandler } from "@/api/collaborators";
import { setRepoHandler } from "@/api/repo";
import { setJournalHandler } from "@/api/journal";
import { restErrorMiddleware } from "@/server/error-middleware";

// `intQuery` coerces what the OpenAPI contract types as `integer`
// (backend-cluster/idl/beancount-ledger.openapi.json): `parseInt` truncates
// `2.5` to `2` and reads `2abc` as `2`, while `abc` becomes `NaN` and is
// silently treated as omitted. The retired Python service's FastAPI schema
// refused all three shapes with 422 before they reached a handler — the same
// hazard `intPathParam` documents for path params ("a fractional id is
// truncated downstream"), and the same refusal `searchPage`/`journalPage`
// hold at the service layer for values that reach them as numbers. Through
// HTTP the fraction never reaches them: the router truncates it first, so
// `GET /ledgers/search?page=1.5` answers page 1 with a 200.
const mockRepoSearch = jest.fn();
const mockListRepos = jest.fn();
const mockListUserRepos = jest.fn();
const mockListKeys = jest.fn();
const mockListCollaborators = jest.fn();
const mockListCommits = jest.fn();
const mockUserGet = jest.fn();
const mockGetJournal = jest.fn();
const mockGetAccountJournal = jest.fn();
const mockPlaintextJournal = jest.fn();

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({
    user: {
      userCurrentListRepos: mockListRepos,
      userCurrentListKeys: mockListKeys,
    },
    users: {
      userListRepos: mockListUserRepos,
      userGet: mockUserGet,
    },
    repos: {
      repoSearch: mockRepoSearch,
      repoListCollaborators: mockListCollaborators,
      repoGetAllCommits: mockListCommits,
    },
  }),
}));

jest.mock("@/api/service-context", () => ({
  ledgerIdOf: () => "alice/main",
  servicesForRequest: () => ({
    journal: {
      getJournal: mockGetJournal,
      getAccountJournal: mockGetAccountJournal,
      plaintextJournal: mockPlaintextJournal,
    },
  }),
}));

describe("integer query params refuse non-integers instead of coercing them", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setKeysHandler(router);
    setLedgersHandler(router);
    setCollaboratorsHandler(router);
    setRepoHandler(router);
    setJournalHandler(router);
    app.use(restErrorMiddleware());
    app.use(router.routes());
    server = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    jest.clearAllMocks();
    mockUserGet.mockRejectedValue(new Error("user does not exist"));
    mockRepoSearch.mockResolvedValue({ data: { ok: true, data: [] } });
    mockListRepos.mockResolvedValue({ data: [] });
    mockListUserRepos.mockResolvedValue({ data: [] });
    mockListKeys.mockResolvedValue({ data: [] });
    mockListCollaborators.mockResolvedValue({ data: [] });
    mockListCommits.mockResolvedValue({ data: [] });
    mockGetJournal.mockResolvedValue({ data: [], total: 0, is_empty: true });
    mockGetAccountJournal.mockResolvedValue({ data: [], total: 0 });
    mockPlaintextJournal.mockResolvedValue({ content: "", total: 0 });
  });

  const get = async (
    path: string,
  ): Promise<{ status: number; error: string }> => {
    const response = await fetch(`${url}${path}`);
    const body = (await response.json()) as {
      data?: unknown;
      error?: string;
    };
    return { status: response.status, error: body.error ?? "" };
  };

  it.each([
    "/ledgers/search?q=crypto&page=2.5",
    "/ledgers/search?q=crypto&page=2abc",
    "/ledgers/search?q=crypto&page=abc",
    "/ledgers/search?q=crypto&limit=2.5",
    "/ledgers/search?q=crypto&limit=20abc",
    "/ledgers/search?q=crypto&limit=abc",
  ])("refuses %s instead of answering a coerced page", async (path) => {
    const name = path.includes("limit=") ? "limit" : "page";
    expect(await get(path)).toEqual({
      status: 400,
      error: `${name} must be an integer`,
    });
    expect(mockRepoSearch).not.toHaveBeenCalled();
  });

  it.each(["uid=abc", "uid=7.5", "priority_owner_id=1abc", "team_id=x"])(
    "refuses /ledgers/search?q=crypto&%s instead of dropping the filter",
    async (filter) => {
      const name = filter.slice(0, filter.indexOf("="));
      expect(await get(`/ledgers/search?q=crypto&${filter}`)).toEqual({
        status: 400,
        error: `${name} must be an integer`,
      });
      expect(mockRepoSearch).not.toHaveBeenCalled();
    },
  );

  it.each([
    "/ledgers?page=2.5",
    "/ledgers?page=abc",
    "/ledgers?limit=10abc",
    "/ledgers/users/alice?page=1.5",
    "/keys?page=abc",
    "/keys?limit=5abc",
    "/collaborators/alice/main?page=2.5",
    "/collaborators/alice/main?limit=abc",
    "/repo/alice/main/commits?page=3.5",
    "/repo/alice/main/commits?limit=abc",
  ])(
    "refuses %s instead of paging upstream with a coerced value",
    async (path) => {
      const name = path.includes("limit=") ? "limit" : "page";
      expect(await get(path)).toEqual({
        status: 400,
        error: `${name} must be an integer`,
      });
      expect(mockListRepos).not.toHaveBeenCalled();
      expect(mockListUserRepos).not.toHaveBeenCalled();
      expect(mockListKeys).not.toHaveBeenCalled();
      expect(mockListCollaborators).not.toHaveBeenCalled();
      expect(mockListCommits).not.toHaveBeenCalled();
    },
  );

  it.each([
    "/journal/alice/main?offset=1.5",
    "/journal/alice/main?offset=1abc",
    "/journal/alice/main?offset=abc",
    "/journal/alice/main?limit=2.5",
    "/journal/alice/main?limit=20abc",
    "/journal/alice/main/plaintext?offset=1.5",
    "/journal/alice/main/account-journal?account=Expenses:Food&offset=abc",
    "/journal/alice/main/account-journal?account=Expenses:Food&limit=2.5",
  ])("refuses %s instead of reading a truncated window", async (path) => {
    const name = path.includes("limit=") ? "limit" : "offset";
    expect(await get(path)).toEqual({
      status: 400,
      error: `${name} must be an integer`,
    });
    expect(mockGetJournal).not.toHaveBeenCalled();
    expect(mockGetAccountJournal).not.toHaveBeenCalled();
    expect(mockPlaintextJournal).not.toHaveBeenCalled();
  });

  it("still pages valid windows", async () => {
    expect((await get("/ledgers/search?q=crypto&page=2&limit=5")).status).toBe(
      200,
    );
    expect(mockRepoSearch).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, limit: 5 }),
    );
    expect((await get("/keys?page=2&limit=5")).status).toBe(200);
    expect(mockListKeys).toHaveBeenCalledWith({ page: 2, limit: 5 });
    expect((await get("/journal/alice/main?offset=2&limit=2")).status).toBe(
      200,
    );
    expect(mockGetJournal).toHaveBeenCalledWith(
      expect.objectContaining({ query: { offset: 2, limit: 2 } }),
    );
  });
});
