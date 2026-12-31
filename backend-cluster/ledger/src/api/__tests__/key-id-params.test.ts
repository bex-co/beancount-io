import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setKeysHandler } from "@/api/keys";
import { setAdminHandler } from "@/api/admin";
import { restErrorMiddleware } from "@/server/error-middleware";

// The Python service this one replaced typed these path params as integers
// (backend-cluster/idl/beancount-ledger.openapi.json: `key_id` and admin
// `id` are `{"type": "integer"}`), so FastAPI refused anything else with
// 422 and never coerced it. backend-v2's twin documents the same hazard:
// "a fractional id is truncated downstream and deletes another key."
const mockGetKey = jest.fn();
const mockDeleteKey = jest.fn();
const mockRepoGetById = jest.fn();

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({
    user: {
      userCurrentGetKey: mockGetKey,
      userCurrentDeleteKey: mockDeleteKey,
      userGetCurrent: async () => ({ data: { login: "alice" } }),
    },
    admin: {
      adminEditUser: jest.fn(),
      adminRenameUser: jest.fn(),
    },
    repositories: {
      repoGetById: mockRepoGetById,
    },
  }),
}));

const key = {
  id: 42,
  fingerprint: "test-fingerprint",
  key: "test-public-key",
  title: "Test key",
  created_at: "2026-11-30T12:00:00Z",
};

describe("integer path params refuse non-integers", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setKeysHandler(router);
    setAdminHandler(router);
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
    mockGetKey.mockReset();
    mockDeleteKey.mockReset();
    mockRepoGetById.mockReset();
    mockGetKey.mockResolvedValue({
      data: { ...key, user: { login: "alice" } },
    });
    mockDeleteKey.mockResolvedValue({ data: null });
    mockRepoGetById.mockResolvedValue({
      data: { id: 2, full_name: "alice/books" },
    });
  });

  it("reads key 42 for an integer id", async () => {
    const response = await fetch(`${url}/keys/42`);
    expect(response.status).toBe(200);
    expect(mockGetKey).toHaveBeenCalledWith(42);
  });

  it.each(["3.5", "42abc", "abc"])(
    "refuses GET /keys/%s instead of coercing it",
    async (raw) => {
      const response = await fetch(`${url}/keys/${raw}`);
      expect(response.status).toBe(400);
      expect(mockGetKey).not.toHaveBeenCalled();
    },
  );

  it.each(["3.5", "42abc", "abc"])(
    "refuses DELETE /keys/%s instead of deleting another key",
    async (raw) => {
      const response = await fetch(`${url}/keys/${raw}`, {
        method: "DELETE",
      });
      expect(response.status).toBe(400);
      expect(mockDeleteKey).not.toHaveBeenCalled();
    },
  );

  it.each(["2.5", "7abc", "abc"])(
    "refuses GET /admin/ledgers/%s instead of coercing it",
    async (raw) => {
      const response = await fetch(`${url}/admin/ledgers/${raw}`);
      expect(response.status).toBe(400);
      expect(mockRepoGetById).not.toHaveBeenCalled();
    },
  );
});
