import http from "node:http";
import Router from "@koa/router";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import { setKeysHandler } from "@/api/keys";
import { restErrorMiddleware } from "@/server/error-middleware";

const mockGetKey = jest.fn();
const mockListKeys = jest.fn();
const mockCreateKey = jest.fn();
const mockCurrentUser = jest.fn();

jest.mock("@/server/auth", () => ({
  ...jest.requireActual("@/server/auth"),
  giteaClientForRequest: () => ({
    user: {
      userCurrentGetKey: mockGetKey,
      userCurrentListKeys: mockListKeys,
      userCurrentPostKey: mockCreateKey,
      userGetCurrent: mockCurrentUser,
    },
  }),
}));

const basic = (username: string) => ({
  Authorization: `Basic ${Buffer.from(`${username}:pw`).toString("base64")}`,
});
const alice = basic("alice");

let server: http.Server;
let url: string;

beforeAll(async () => {
  const app = new Koa();
  const router = new Router();
  setKeysHandler(router);
  app.use(restErrorMiddleware());
  app.use(bodyParser());
  app.use(router.routes());
  server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  jest.clearAllMocks();
  // Gitea's answer for whoever the credential belongs to.
  mockCurrentUser.mockResolvedValue({ data: { login: "alice" } });
});

const key = {
  id: 42,
  fingerprint: "test-fingerprint",
  key: "test-public-key",
  title: "Test key",
  created_at: "2026-11-30T12:00:00Z",
};

describe("SSH key last use", () => {
  const later = "2026-11-30T07:00:01-05:00";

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
      // Gitea names the owner to the owner.
      mockGetKey.mockResolvedValue({
        data: { ...upstream, user: { login: "alice" }, key_type: "user" },
      });
      mockListKeys.mockResolvedValue({ data: [upstream] });
      mockCreateKey.mockResolvedValue({ data: upstream });

      const list = await fetch(`${url}/keys`, { headers: alice });
      expect(list.status).toBe(200);
      expect(await list.json()).toEqual({
        success: true,
        data: [{ ...key, last_used_at: expected }],
      });

      const get = await fetch(`${url}/keys/${key.id}`, { headers: alice });
      expect(get.status).toBe(200);
      expect(await get.json()).toEqual({
        success: true,
        data: { ...key, last_used_at: expected },
      });

      const create = await fetch(`${url}/keys`, {
        method: "POST",
        headers: { ...alice, "content-type": "application/json" },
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

describe("reading one SSH key by id", () => {
  // Gitea 1.24 answers any signed-in user with any user's key by id, and adds
  // `user` and `key_type` only for the key's owner or a site admin.
  const giteaNotFound = {
    status: 404,
    error: {
      message: "The target couldn't be found.",
      url: "http://gitea/api/swagger",
      errors: [],
    },
  };

  async function missingKeyAnswer() {
    mockGetKey.mockRejectedValueOnce(giteaNotFound);
    const res = await fetch(`${url}/keys/9999`, { headers: alice });
    return { status: res.status, body: await res.json() };
  }

  async function answerFor(upstream: object, headers = alice) {
    mockGetKey.mockResolvedValueOnce({ data: upstream });
    const res = await fetch(`${url}/keys/${key.id}`, { headers });
    return { status: res.status, body: await res.json() };
  }

  it("answers a key that does not exist with 404", async () => {
    expect(await missingKeyAnswer()).toEqual({
      status: 404,
      body: {
        success: false,
        error: "The target couldn't be found.",
        code: null,
        details: null,
      },
    });
  });

  it("answers another user's key, which Gitea gives without its owner, as a missing one", async () => {
    const missing = await missingKeyAnswer();
    expect(await answerFor(key)).toEqual(missing);
  });

  it("answers another user's key read with a site admin's credential as a missing one", async () => {
    const missing = await missingKeyAnswer();
    expect(
      await answerFor({ ...key, user: { login: "bob" }, key_type: "user" }),
    ).toEqual(missing);
  });

  it("answers the caller's own key read with a token", async () => {
    expect(
      await answerFor(
        { ...key, last_used_at: null, user: { login: "alice" } },
        { Authorization: "token abc123" },
      ),
    ).toEqual({
      status: 200,
      body: { success: true, data: { ...key, last_used_at: null } },
    });
  });

  it("answers the caller's own key, whatever the case of the login", async () => {
    expect(
      await answerFor(
        { ...key, last_used_at: null, user: { login: "Alice" } },
        alice,
      ),
    ).toEqual({
      status: 200,
      body: { success: true, data: { ...key, last_used_at: null } },
    });
  });

  it("passes on a Gitea failure that is not a missing key", async () => {
    mockGetKey.mockRejectedValueOnce({
      status: 500,
      error: { message: "database is locked" },
    });
    const res = await fetch(`${url}/keys/${key.id}`, { headers: alice });
    expect(res.status).toBe(500);
  });
});
