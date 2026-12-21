import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { config } from "@/config";
import { setAdminHandler } from "@/api/admin";
import { setLedgersHandler } from "@/api/ledgers";
import { setTokensHandler } from "@/api/tokens";
import { usernamePathParam } from "@/api/query-params";
import { restErrorMiddleware } from "@/server/error-middleware";
import { clearMemoizedGiteaClients } from "@/features/gitea/service/gitea-client-factory";

const AUTH = `Basic ${Buffer.from("alice:synthetic-password").toString("base64")}`;

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

/** Sends `path` verbatim; `fetch` would resolve `.` and `..` segments first. */
function rawRequest(base: string, method: string, path: string) {
  const { hostname, port } = new URL(base);
  return new Promise<number>((resolve, reject) => {
    const request = http.request(
      { hostname, port, path, method, headers: { authorization: AUTH } },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode!));
      },
    );
    request.on("error", reject);
    request.end();
  });
}

describe("usernamePathParam", () => {
  it.each([
    "alice",
    "Alice",
    "1user",
    "john.doe",
    "a-b_c",
    "user_2",
    ".a",
    "a..b",
    "a".repeat(200),
  ])("accepts %j", (name) => {
    expect(usernamePathParam(name, "username")).toBe(name);
  });

  it.each([
    "",
    ".",
    "..",
    "a/b",
    "a\\b",
    "a b",
    "a\n",
    "a?b",
    "a#b",
    "a%2Fb",
    "é",
  ])("refuses %j", (name) => {
    expect(() => usernamePathParam(name, "username")).toThrow(
      "username must be a username",
    );
  });
});

describe("routes naming a user send it to the host as that one user", () => {
  const requests: string[] = [];
  let ledgerServer: http.Server;
  let upstreamServer: http.Server;
  let ledgerUrl: string;
  const originalGiteaUrl = config.gitea.baseUrl;

  beforeAll(async () => {
    upstreamServer = http.createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      const json = (status: number, data: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(data));
      };
      if (request.method === "GET") return json(200, []);
      if (request.method === "PATCH") return json(200, { id: 7 });
      if (request.url!.endsWith("/tokens")) return json(201, { id: 1 });
      response.writeHead(204).end();
    });
    config.gitea.baseUrl = await listen(upstreamServer);
    clearMemoizedGiteaClients();
    const app = new Koa();
    const router = new Router();
    setAdminHandler(router);
    setTokensHandler(router);
    setLedgersHandler(router);
    app.use(restErrorMiddleware()).use(bodyParser()).use(router.routes());
    ledgerServer = http.createServer(app.callback());
    ledgerUrl = await listen(ledgerServer);
  });

  beforeEach(() => {
    requests.length = 0;
  });

  afterAll(async () => {
    await Promise.all(
      [ledgerServer, upstreamServer].map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
    );
    config.gitea.baseUrl = originalGiteaUrl;
    clearMemoizedGiteaClients();
  });

  const routes = [
    {
      route: "DELETE /admin/users/:username",
      method: "DELETE",
      path: (u: string) => `/admin/users/${u}`,
      upstream: (u: string) => `DELETE /api/v1/admin/users/${u}?purge=true`,
    },
    {
      route: "PATCH /admin/users/:username",
      method: "PATCH",
      path: (u: string) => `/admin/users/${u}`,
      upstream: (u: string) => `PATCH /api/v1/admin/users/${u}`,
    },
    {
      route: "POST /admin/users/:username/rename",
      method: "POST",
      path: (u: string) => `/admin/users/${u}/rename`,
      upstream: (u: string) => `POST /api/v1/admin/users/${u}/rename`,
    },
    {
      route: "POST /tokens/:username",
      method: "POST",
      path: (u: string) => `/tokens/${u}`,
      upstream: (u: string) => `POST /api/v1/users/${u}/tokens`,
    },
    {
      route: "GET /ledgers/users/:username",
      method: "GET",
      path: (u: string) => `/ledgers/users/${u}`,
      upstream: (u: string) => `GET /api/v1/users/${u}/repos`,
    },
  ];

  const send = (method: string, path: string) =>
    fetch(`${ledgerUrl}${path}`, {
      method,
      headers: { authorization: AUTH, "content-type": "application/json" },
      body:
        method === "GET" || method === "DELETE"
          ? undefined
          : JSON.stringify({ name: "t", new_username: "carol" }),
      signal: AbortSignal.timeout(5000),
    });

  it.each(routes)(
    "$route passes a real username through unchanged",
    async ({ method, path, upstream }) => {
      const response = await send(method, path("1J.Doe-x_Y"));
      expect(response.status).toBeLessThan(300);
      expect(requests).toEqual([upstream("1J.Doe-x_Y")]);
    },
  );

  it.each(routes)(
    "$route refuses a name that is not a username before any host request",
    async ({ method, path }) => {
      for (const name of [
        "../../repos/alice/books",
        "bob/x",
        "bob?x",
        "bob#x",
      ]) {
        const response = await send(method, path(encodeURIComponent(name)));
        expect({ name, status: response.status }).toEqual({
          name,
          status: 400,
        });
      }
      for (const name of [".", ".."]) {
        const status = await rawRequest(ledgerUrl, method, path(name));
        expect({ name, status }).toEqual({ name, status: 400 });
      }
      expect(requests).toEqual([]);
    },
  );
});
