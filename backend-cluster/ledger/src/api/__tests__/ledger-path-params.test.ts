import http from "node:http";
import { config } from "@/config";
import { repoNamePathParam } from "@/api/query-params";
import { slugify, validateLedgerName } from "@/shared/ledger-name";
import { buildApp, buildRouter } from "@/server/start-server";
import { clearMemoizedGiteaClients } from "@/features/gitea/service/gitea-client-factory";

const AUTH = `Basic ${Buffer.from("alice:synthetic-password").toString("base64")}`;

/** A real owner and ledger, standing in for any param a case does not vary. */
const FILLER: Record<string, string> = {
  owner: "1J.Doe-x_Y",
  repo_name: "my-books_2024",
  collaborator: "bob",
  entry_hash: "abc123",
};

/** Every name backend-v2 can create or address: `[a-z0-9_-]{1,100}`. */
const LEDGER_NAME_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789_-";
const BACKEND_V2_NAMES = [
  ...LEDGER_NAME_CHARS,
  ...[...LEDGER_NAME_CHARS].flatMap((a) =>
    [...LEDGER_NAME_CHARS].map((b) => a + b),
  ),
  "a".repeat(100),
  "-".repeat(100),
  `${"a-".repeat(49)}_9`,
];

/** Names Gitea can hold that backend-v2 cannot create, still served. */
const WIDER_NAMES = ["Books", "books.v2", ".a", "a.", "a..b", "..."];

/** Sends `path` verbatim; `fetch` would resolve `.` and `..` segments first. */
function rawRequest(
  base: string,
  method: string,
  path: string,
  authorization?: string,
): Promise<{ status: number; body: string }> {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname,
        port,
        path,
        method,
        headers: authorization ? { authorization } : {},
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (body += chunk));
        response.on("end", () =>
          resolve({ status: response.statusCode!, body }),
        );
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

describe("repoNamePathParam", () => {
  it("accepts every name backend-v2 can create or address", () => {
    const refused = BACKEND_V2_NAMES.filter((name) => {
      try {
        repoNamePathParam(name, "repo_name");
        return false;
      } catch {
        return true;
      }
    });
    expect(refused).toEqual([]);
  });

  it.each(["My Books 2024!", "Café Ledger", "  -x--y-  ", "2024_taxes"])(
    "accepts the name the service creates from %j",
    (requested) => {
      const name = slugify(requested);
      validateLedgerName(name);
      expect(repoNamePathParam(name, "repo_name")).toBe(name);
    },
  );

  it.each([...WIDER_NAMES, "my books", "é", "a?b", "a#b", "a%2Fb"])(
    "passes %j through unchanged",
    (name) => {
      expect(repoNamePathParam(name, "repo_name")).toBe(name);
    },
  );

  it.each([".", "..", "/", "a/b", "../books", "\\", "a\\b", "..\\books"])(
    "refuses %j",
    (name) => {
      expect(() => repoNamePathParam(name, "repo_name")).toThrow(
        "repo_name must be a ledger name",
      );
    },
  );
});

describe("every route taking :owner or :repo_name", () => {
  const requests: string[] = [];
  let ledgerServer: http.Server;
  let upstreamServer: http.Server;
  let ledgerUrl: string;
  const originalGiteaUrl = config.gitea.baseUrl;

  const routes = buildRouter().stack.flatMap((layer) => {
    const params = layer.paramNames.map((key) => key.name);
    if (!params.includes("owner") && !params.includes("repo_name")) return [];
    return layer.methods
      .filter((method) => method !== "HEAD")
      .map((method) => ({
        route: `${method} ${String(layer.path)}`,
        method,
        params,
        path: (values: Record<string, string>) =>
          String(layer.path).replace(
            /:(\w+)/g,
            (_, name: string) => values[name] ?? FILLER[name] ?? "x",
          ),
      }));
  });

  beforeAll(async () => {
    upstreamServer = http.createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ id: 7, name: "Books.v2" }));
    });
    config.gitea.baseUrl = await listen(upstreamServer);
    clearMemoizedGiteaClients();
    ledgerServer = http.createServer(buildApp().callback());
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

  it("are found in every route family", () => {
    const families = new Set(routes.map(({ route }) => route.split("/")[1]));
    expect([...families]).toEqual(
      expect.arrayContaining([
        "ledgers",
        "collaborators",
        "repo",
        "reports",
        "journal",
        "shell",
        "entries",
        "legacy",
      ]),
    );
    expect(routes.length).toBeGreaterThan(50);
  });

  it("refuse a dot segment or separator with 400 before any Gitea request", async () => {
    const wrong: unknown[] = [];
    for (const { route, method, params, path } of routes) {
      for (const param of ["owner", "repo_name"].filter((p) =>
        params.includes(p),
      )) {
        for (const value of [".", "..", "%2e", "%2E%2e", "a%2Fb", "a%5Cb"]) {
          const { status, body } = await rawRequest(
            ledgerUrl,
            method,
            path({ [param]: value }),
            AUTH,
          );
          if (status !== 400 || !body.includes(`${param} must be`)) {
            wrong.push({ route, param, value, status, body });
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("pass every real owner and ledger name on to the route itself", async () => {
    // Unauthenticated, so the route's own first middleware answers 401: the
    // name was accepted, and no handler or Gitea request runs.
    const names = [
      ["alice", "a"],
      ["Alice", "my-books_2024"],
      ["john.doe", "a".repeat(100)],
      ["1J.Doe-x_Y", "-"],
      ["a-b_c", "Books.v2"],
      ["x", "a..b"],
    ];
    const wrong: unknown[] = [];
    for (const { route, method, path } of routes) {
      for (const [owner, repoName] of names) {
        const { status } = await rawRequest(
          ledgerUrl,
          method,
          path({ owner, repo_name: repoName }),
        );
        if (status !== 401) wrong.push({ route, owner, repoName, status });
      }
    }
    expect(wrong).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("send a real ledger name to Gitea as that one ledger", async () => {
    const { status } = await rawRequest(
      ledgerUrl,
      "GET",
      "/ledgers/1J.Doe-x_Y/Books.v2",
      AUTH,
    );
    expect(status).toBe(200);
    expect(requests).toEqual(["GET /api/v1/repos/1J.Doe-x_Y/Books.v2"]);
  });
});
