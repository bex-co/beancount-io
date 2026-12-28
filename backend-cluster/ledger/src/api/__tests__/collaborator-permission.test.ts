import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { config } from "@/config";
import { setCollaboratorsHandler } from "@/api/collaborators";
import { restErrorMiddleware } from "@/server/error-middleware";
import {
  clearMemoizedGiteaClients,
  createGiteaClient,
} from "@/features/gitea/service/gitea-client-factory";

const AUTH = `Basic ${Buffer.from("alice:synthetic-password").toString("base64")}`;
const REPO = "/api/v1/repos/alice/books/collaborators/";

function user(login: string): Record<string, unknown> {
  return {
    id: 7,
    login,
    full_name: `Synthetic ${login}`,
    email: `${login}@example.invalid`,
    last_login: "2026-01-02T00:00:00Z",
  };
}

/**
 * Sends `path` exactly as written. `fetch` and a URL string resolve `.` and
 * `..` segments (and their `%2E` spellings) before sending, so neither can
 * ask for them.
 */
function rawRequest(
  base: string,
  method: string,
  path: string,
): Promise<number> {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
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

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

describe("collaborator permission lookup through the real handler and Gitea HTTP client", () => {
  const paths: string[] = [];
  const requests: string[] = [];
  // Logins the host treats as collaborators on alice/books.
  const collaborators = new Set<string>();
  let checkStatus: number | null = null;
  let ledgerServer: http.Server;
  let upstreamServer: http.Server;
  let ledgerUrl: string;
  const originalGiteaUrl = config.gitea.baseUrl;

  beforeAll(async () => {
    // The host answers the permission route for any account, as Gitea does.
    upstreamServer = http.createServer((request, response) => {
      const path = request.url!;
      paths.push(path);
      requests.push(`${request.method} ${path}`);
      const send = (status: number, data?: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(data === undefined ? "" : JSON.stringify(data));
      };
      if (request.method === "GET" && path.startsWith(REPO)) {
        const [login, operation] = path.slice(REPO.length).split("/");
        if (operation === "permission")
          return send(200, {
            permission: "read",
            role_name: "read",
            user: user(decodeURIComponent(login)),
          });
        if (!operation) {
          if (checkStatus !== null)
            return send(checkStatus, { message: "synthetic" });
          return collaborators.has(decodeURIComponent(login))
            ? send(204)
            : send(404, { message: "Not Found" });
        }
      }
      if (
        (request.method === "PUT" || request.method === "DELETE") &&
        path.startsWith(REPO)
      )
        return send(204);
      return send(500, { message: `Unexpected synthetic request: ${path}` });
    });
    config.gitea.baseUrl = await listen(upstreamServer);
    clearMemoizedGiteaClients();
    const app = new Koa();
    const router = new Router();
    setCollaboratorsHandler(router);
    app
      .use(restErrorMiddleware())
      .use(bodyParser())
      .use(router.routes())
      .use(router.allowedMethods());
    ledgerServer = http.createServer(app.callback());
    ledgerUrl = await listen(ledgerServer);
  });

  beforeEach(() => {
    paths.length = 0;
    requests.length = 0;
    collaborators.clear();
    collaborators.add("bob");
    checkStatus = null;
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

  const lookup = async (collaborator: string) => {
    const response = await fetch(
      `${ledgerUrl}/collaborators/alice/books/${encodeURIComponent(collaborator)}`,
      { headers: { authorization: AUTH }, signal: AbortSignal.timeout(5000) },
    );
    const body = (await response.json()) as {
      success: boolean;
      error?: string;
      data?: { permission: string; user: { login: string } };
    };
    return { status: response.status, body };
  };
  const permissionCalls = () => paths.filter((p) => p.endsWith("/permission"));

  it("answers for a collaborator", async () => {
    const { status, body } = await lookup("bob");
    expect(status).toBe(200);
    expect(body.data).toMatchObject({
      permission: "read",
      user: { login: "bob" },
    });
  });

  it("answers for the owner, whatever the case, without a membership check", async () => {
    const { status, body } = await lookup("Alice");
    expect(status).toBe(200);
    expect(body.data?.user.login).toBe("Alice");
    expect(paths).toEqual([`${REPO}Alice/permission`]);
  });

  it("refuses a user who is not a collaborator without fetching their profile", async () => {
    const { status, body } = await lookup("carol");
    expect(status).toBe(404);
    expect(body.success).toBe(false);
    expect(body.error).toBe("Collaborator 'carol' not found");
    expect(JSON.stringify(body)).not.toContain("example.invalid");
    expect(permissionCalls()).toEqual([]);
  });

  it("answers for a collaborator whose name has dots, hyphens, underscores, capitals and a leading digit", async () => {
    collaborators.add("1J.Doe-x_Y");
    const { status, body } = await lookup("1J.Doe-x_Y");
    expect(status).toBe(200);
    expect(body.data?.user.login).toBe("1J.Doe-x_Y");
    expect(paths).toEqual([
      `${REPO}1J.Doe-x_Y`,
      `${REPO}1J.Doe-x_Y/permission`,
    ]);
  });

  it("refuses a collaborator that is not a username before any host request", async () => {
    for (const name of [
      "../../../admin",
      "bob/permission",
      "bob?x",
      "bob#x",
      "bob x",
      "bob%",
    ]) {
      const { status, body } = await lookup(name);
      expect({ name, status }).toEqual({ name, status: 400 });
      expect(body.success).toBe(false);
      expect(body.error).toMatch(/^collaborator must be a username/);
    }
    for (const name of [".", ".."]) {
      const status = await rawRequest(
        ledgerUrl,
        "GET",
        `/collaborators/alice/books/${name}`,
      );
      expect({ name, status }).toEqual({ name, status: 400 });
    }
    expect(requests).toEqual([]);
  });

  it("refuses an owner that is the same traversal as the collaborator, so the owner shortcut never runs", async () => {
    const t = encodeURIComponent("../../../alice/other/collaborators/carol");
    const response = await fetch(`${ledgerUrl}/collaborators/${t}/books/${t}`, {
      headers: { authorization: AUTH },
      signal: AbortSignal.timeout(5000),
    });
    expect(response.status).toBe(400);
    expect(requests).toEqual([]);
  });

  it("refuses a traversal owner when listing collaborators", async () => {
    const response = await fetch(
      `${ledgerUrl}/collaborators/${encodeURIComponent("../../admin/users")}/books`,
      { headers: { authorization: AUTH }, signal: AbortSignal.timeout(5000) },
    );
    expect(response.status).toBe(400);
    expect(requests).toEqual([]);
  });

  it.each(["PUT", "DELETE"])(
    "%s reaches only the named collaborator and refuses a traversal before any host request",
    async (method) => {
      const send = (name: string) =>
        fetch(
          `${ledgerUrl}/collaborators/alice/books/${encodeURIComponent(name)}`,
          {
            method,
            headers: {
              authorization: AUTH,
              "content-type": "application/json",
            },
            body:
              method === "PUT"
                ? JSON.stringify({ permission: "read" })
                : undefined,
            signal: AbortSignal.timeout(5000),
          },
        );
      expect((await send("bob")).status).toBe(200);
      expect(requests).toEqual([`${method} ${REPO}bob`]);

      requests.length = 0;
      for (const name of [
        "../../../../repos/alice/books/branch_protections/main#",
        "../carol",
        "bob/x",
      ]) {
        expect({ name, status: (await send(name)).status }).toEqual({
          name,
          status: 400,
        });
      }
      for (const name of [".", ".."]) {
        const status = await rawRequest(
          ledgerUrl,
          method,
          `/collaborators/alice/books/${name}`,
        );
        expect({ name, status }).toEqual({ name, status: 400 });
      }
      expect(requests).toEqual([]);
    },
  );

  it("the host client sends each name as one encoded segment", async () => {
    const client = createGiteaClient("alice", "synthetic-password");
    const t = "../../../../repos/alice/books/branch_protections/main#";
    await client.repos
      .repoDeleteCollaborator("alice", "books", t)
      .catch(() => undefined);
    await client.repos
      .repoAddCollaborator("alice", "books", t, { permission: "read" })
      .catch(() => undefined);
    await client.repos
      .repoGetRepoPermissions(
        "alice",
        "books",
        "../../other/collaborators/carol",
      )
      .catch(() => undefined);
    expect(requests).toEqual([
      `DELETE ${REPO}${encodeURIComponent(t)}`,
      `PUT ${REPO}${encodeURIComponent(t)}`,
      `GET ${REPO}..%2F..%2Fother%2Fcollaborators%2Fcarol/permission`,
    ]);
  });

  it("passes a host failure other than 404 through instead of refusing", async () => {
    checkStatus = 503;
    const { status } = await lookup("bob");
    expect(status).not.toBe(200);
    expect(status).not.toBe(404);
    expect(permissionCalls()).toEqual([]);
  });
});
