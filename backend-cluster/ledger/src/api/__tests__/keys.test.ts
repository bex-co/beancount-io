import http from "node:http";
import Router from "@koa/router";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import { setKeysHandler } from "@/api/keys";

const mockGetKey = jest.fn();
const mockListKeys = jest.fn();
const mockCreateKey = jest.fn();

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  giteaClientForRequest: () => ({
    user: {
      userCurrentGetKey: mockGetKey,
      userCurrentListKeys: mockListKeys,
      userCurrentPostKey: mockCreateKey,
    },
  }),
}));

describe("SSH key last use", () => {
  const key = {
    id: 42,
    fingerprint: "test-fingerprint",
    key: "test-public-key",
    title: "Test key",
    created_at: "2026-11-30T12:00:00Z",
  };
  const later = "2026-11-30T07:00:01-05:00";
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setKeysHandler(router);
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it.each([
    ["matches creation", key.created_at, null],
    ["matches creation at another offset", "2026-11-30T07:00:00-05:00", null],
    ["predates creation", "2026-11-30T13:59:59+02:00", null],
    ["follows creation", later, later],
    ["is missing", undefined, null],
  ])(
    "returns the right value when last use %s",
    async (_, lastUsed, expected) => {
      const upstream = { ...key, last_used_at: lastUsed };
      mockGetKey.mockResolvedValue({ data: upstream });
      mockListKeys.mockResolvedValue({ data: [upstream] });
      mockCreateKey.mockResolvedValue({ data: upstream });

      const list = await fetch(`${url}/keys`);
      expect(list.status).toBe(200);
      expect(await list.json()).toEqual({
        success: true,
        data: [{ ...key, last_used_at: expected }],
      });

      const get = await fetch(`${url}/keys/${key.id}`);
      expect(get.status).toBe(200);
      expect(await get.json()).toEqual({
        success: true,
        data: { ...key, last_used_at: expected },
      });

      const create = await fetch(`${url}/keys`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: key.key, title: key.title }),
      });
      expect(create.status).toBe(201);
      expect(await create.json()).toEqual({
        success: true,
        data: { ...key, last_used_at: expected },
      });
    },
  );
});
