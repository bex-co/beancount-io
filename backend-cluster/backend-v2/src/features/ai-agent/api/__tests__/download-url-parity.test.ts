import { LedgerArchiveService } from "@/features/ledger/service/ledger-archive-service";
import "reflect-metadata";
import http from "node:http";
import { HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql, type GraphQLError } from "graphql";
import { formatError } from "@/server/graphql/format-error";
import { LedgerAssetService } from "@/features/ledger/service/ledger-asset-service";
import { LedgerAssetQueryResolver } from "@/features/ledger/api/resolvers/ledger-asset-resolver";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
  type IRelationshipEvaluator,
} from "@/server/api/authorization";
import { FavaApiError } from "@/foundation/fava";
import { AssetStorageService } from "@/features/s3/service/asset-storage-service";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  startV1TestServer,
  readOnlyToken,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig, AssetS3Config } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";
const asset = Buffer.from("Café receipt\nAmount: 42.50 USD\n");
const archive = Buffer.from(
  "UEsDBBQAAAAAAHCtJl2NhVHnIAAAACAAAAAJAAAAbWFpbi5iZWFuMjAyNi0wOS0wMSBvcGVuIEFzc2V0czpCYW5rIFVTRApQSwECFAMUAAAAAABwrSZdjYVR5yAAAAAgAAAACQAAAAAAAAAAAAAAgAEAAAAAbWFpbi5iZWFuUEsFBgAAAAABAAEANwAAAEcAAAAAAA==",
  "base64",
);
const filename = "receipts/2026/café.txt";
let resolver: LedgerAssetQueryResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;
async function fixture(
  identity: Identity = readOnlyToken,
  storage?: AssetStorageService,
  relationships?: IRelationshipEvaluator,
) {
  let now = 1000;
  const grants = new Map<string, { expires: number; key: string }>();
  const upstreamRequests: string[] = [];
  const origin = http.createServer((req, res) => {
    const url = new URL(req.url!, "http://fixture");
    upstreamRequests.push(url.pathname);
    if (url.pathname.startsWith("/assets/")) {
      const grant = grants.get(url.searchParams.get("grant") ?? "");
      if (
        !grant ||
        grant.expires <= now ||
        decodeURIComponent(url.pathname.slice(1)) !== grant.key
      ) {
        res.statusCode = 403;
        res.end();
        return;
      }
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end(asset);
      return;
    }
    if (
      url.pathname === "/api/v1/repos/alice/main/archive/main.zip" &&
      req.headers.authorization ===
        `Basic ${Buffer.from("alice:fixture-only").toString("base64")}`
    ) {
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="main.zip"');
      res.end(archive);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((resolve) => origin.listen(0, "127.0.0.1", resolve));
  const address = origin.address() as { port: number };
  const originUrl = `http://127.0.0.1:${address.port}`;
  const config = {
    api: { scopeEnforcement: "enforce" },
    oauth: { issuer: "" },
    gitea: { internalBaseUrl: originUrl },
  } as AppConfig;
  const check = jest.fn().mockResolvedValue(true);
  const authorization = new AuthorizationService(
    relationships ?? { check },
    jest.fn(),
  );
  const lookup = jest.fn(
    async (
      ..._asked: unknown[]
    ): Promise<{
      data: { success: boolean; data?: { id: number; full_name: string } };
    }> => ({
      data: { success: true, data: { id: 42, full_name: "alice/main" } },
    }),
  );
  const factory = {
    getAdminClient: () => ({
      admin: { getLedgerByRepoId: lookup },
      ledgers: { getLedger: lookup },
    }),
  };
  const generateDownloadUrl = jest.fn(async (key: string) => {
    const grant = String(grants.size + 1);
    grants.set(grant, { expires: now + 60, key });
    return {
      downloadUrl: `${originUrl}/${key.split("/").map(encodeURIComponent).join("/")}?grant=${grant}`,
      expiresIn: 60,
    };
  });
  const service = new LedgerAssetService(
    factory as never,
    storage ?? ({ generateDownloadUrl } as never),
    config,
    authorization,
  );
  const rest = await startV1TestServer(
    {
      services: {
        ledgerAsset: service,
        authorization,
        ledgerArchive: new LedgerArchiveService(
          {
            user: {
              getById: async () => ({
                ledger_username: "alice",
                ledger_password: "fixture-only",
              }),
            },
          } as never,
          {} as never,
          config,
          authorization,
        ),
      },
      database: {
        db: {},
        models: {
          user: {
            getById: async () => ({
              ledger_username: "alice",
              ledger_password: "fixture-only",
            }),
          },
        },
      },
    } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(identity);
  config.oauth.issuer = rest.url;
  resolver = new LedgerAssetQueryResolver(service);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerAssetQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const schema = await schemaPromise;
  const server = assembleMcpRegistry(
    { identity, ledgerAssetService: service } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "download-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const read = async (uri: string) => {
    const result = await client.readResource({ uri });
    const c = result.contents[0];
    if (!("text" in c)) throw new Error("Expected JSON");
    return JSON.parse(c.text) as { downloadUrl: string };
  };
  const gql = async (
    field: string,
    args: string,
    contextValue: { identity?: Identity } = { identity },
  ) => {
    const r = await graphql({
      schema,
      source: `{${field}(${args}){downloadUrl}}`,
      contextValue,
    });
    if (r.errors) throw r.errors[0];
    return r.data?.[field] as { downloadUrl: string };
  };
  return {
    check,
    lookup,
    generateDownloadUrl,
    upstreamRequests,
    expire: () => {
      now += 61;
    },
    rest: () =>
      fetch(
        `${rest.url}/api-gateway/v1/asset-download-url?ledgerRepoId=42&filename=${encodeURIComponent(filename)}`,
      ),
    assetUrls: async () => [
      (await (
        await fetch(
          `${rest.url}/api-gateway/v1/asset-download-url?ledgerRepoId=42&filename=${encodeURIComponent(filename)}`,
        )
      ).json()) as { downloadUrl: string },
      await read(
        `beancount://assets/download-url?ledgerRepoId=42&filename=${encodeURIComponent(filename)}`,
      ),
      await gql(
        "getLedgerAssetDownloadUrl",
        `ledgerRepoId:42,filename:${JSON.stringify(filename)}`,
      ),
    ],
    read,
    gql,
    setIdentity: rest.setIdentity,
    restBase: rest.url,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
      await new Promise<void>((resolve, reject) =>
        origin.close((e) => (e ? reject(e) : resolve())),
      );
    },
  };
}
describe("download URL discovery and authorized HTTP consumption", () => {
  it.each([readOnlyToken, pinnedReadToken])(
    "delivers matching asset bytes through URLs from all adapters",
    async (identity) => {
      const f = await fixture(identity);
      try {
        const urls = await f.assetUrls();
        for (const { downloadUrl } of urls) {
          const response = await fetch(downloadUrl);
          expect(response.status).toBe(200);
          expect(response.headers.get("content-type")).toContain("text/plain");
          expect(Buffer.from(await response.arrayBuffer())).toEqual(asset);
        }
        expect(f.generateDownloadUrl.mock.calls).toEqual(
          Array(3).fill([
            "assets/repo_42/receipts/2026/café.txt",
            { view: true },
          ]),
        );
        f.expire();
        for (const { downloadUrl } of urls)
          expect((await fetch(downloadUrl)).status).toBe(403);
      } finally {
        await f.close();
      }
    },
  );
  it("returns the v1 archive URL to REST and GraphQL, the MCP route to MCP, and streams the actual archive", async () => {
    const f = await fixture();
    try {
      const mcp = await f.read("beancount://alice/main/archive-download-url");
      const gql = await f.gql(
        "getLedgerArchiveDownloadUrl",
        'ledgerId:"alice/main"',
      );
      const restDiscovery = await fetch(
        `${f.restBase}/api-gateway/v1/ledgers/alice/main/archive-download-url`,
      );
      expect(restDiscovery.status).toBe(200);
      expect(await restDiscovery.json()).toEqual(gql);
      // An MCP caller is handed the streaming route under the MCP resource,
      // the one its token is accepted at (w23-routine/026); REST and GraphQL callers
      // are handed the v1 URL. The MCP route has its own end-to-end test.
      expect(mcp.downloadUrl).toBe(
        `${f.restBase}/api-gateway/mcp/archive/alice/main/main.zip`,
      );
      expect(gql.downloadUrl).toBe(
        `${f.restBase}/api-gateway/v1/ledgers/alice/main/archive/main.zip`,
      );
      const response = await fetch(gql.downloadUrl);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/zip");
      expect(response.headers.get("content-disposition")).toContain("main.zip");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(Buffer.from(await response.arrayBuffer())).toEqual(archive);
      f.check.mockResolvedValue(false);
      expect(
        (
          await fetch(
            `${f.restBase}/api-gateway/v1/ledgers/alice/main/archive-download-url`,
          )
        ).status,
      ).toBe(404);
      expect((await fetch(gql.downloadUrl)).status).toBe(404);
      expect(
        f.upstreamRequests.filter((p) => p.includes("archive")),
      ).toHaveLength(1);
      await expect(
        f.read("beancount://alice/main/archive-download-url"),
      ).rejects.toThrow();
      await expect(
        f.gql("getLedgerArchiveDownloadUrl", 'ledgerId:"alice/main"'),
      ).rejects.toThrow();
    } finally {
      await f.close();
    }
  });
  it("permits anonymous public-ledger discovery only when the service authorizes it", async () => {
    const f = await fixture();
    try {
      f.setIdentity(undefined);
      const url = `${f.restBase}/api-gateway/v1/ledgers/alice/main/archive-download-url`;
      const response = await fetch(url);
      expect(response.status).toBe(200);
      expect(await response.json()).toHaveProperty("downloadUrl");
      f.check.mockResolvedValue(false);
      // A denied anonymous principal gets 401 (authenticate for access),
      // not 403 — authorizeOrThrow's deliberate anonymous mapping.
      expect((await fetch(url)).status).toBe(401);
      f.check.mockRejectedValue(new Error("relationship fixture unavailable"));
      expect((await fetch(url)).status).toBe(503);
      expect(f.upstreamRequests).toHaveLength(0);
    } finally {
      await f.close();
    }
  });
  it("answers a missing ledger's archive URL exactly as a private one's, on every surface", async () => {
    // The shipped access rules over a host where only alice/open is public.
    const visibility: Record<string, boolean> = {
      "alice/open": false,
      "alice/private": true,
    };
    const visible = (owner: string, name: string) => {
      const isPrivate = visibility[`${owner}/${name}`];
      if (isPrivate === undefined) throw new FavaApiError("missing", 404);
      return { id: 1, private: isPrivate };
    };
    const api = {
      ledgers: {
        getLedger: async (owner: string, name: string) => ({
          data: { success: true, data: visible(owner, name) },
        }),
      },
      collaborators: {
        getLedgerCollaboratorPermission: async () => {
          throw new FavaApiError("missing", 404);
        },
      },
    };
    const f = await fixture(
      readOnlyToken,
      undefined,
      new SourceBackedRelationshipEvaluator(
        {} as never,
        {
          user: {
            getUserByUsername: async () => ({ id: "usr_alice" }),
            getById: async () => ({ ledger_username: "stranger" }),
          },
        } as never,
        {
          getAdminApiClient: () => ({
            repos: {
              repoGet: async (owner: string, name: string) => ({
                data: visible(owner, name),
              }),
            },
          }),
        } as never,
        {
          getAdminClient: () => api,
          getApiContext: async () => ({ favaApiClient: api }),
        } as never,
      ),
    );
    // The service sees the same host the access rules do.
    f.lookup.mockImplementation(async (...asked: unknown[]) => {
      const [owner, name] = asked as [string, string];
      visible(owner, name);
      return {
        data: { success: true, data: { id: 1, full_name: `${owner}/${name}` } },
      };
    });
    const answer = async (ledger: string, identity: Identity | undefined) => {
      f.setIdentity(identity);
      const rest = await fetch(
        `${f.restBase}/api-gateway/v1/ledgers/${ledger}/archive-download-url`,
      );
      const answers = {
        status: rest.status,
        rest: await rest.json(),
        gql: await f
          .gql("getLedgerArchiveDownloadUrl", `ledgerId:"${ledger}"`, {
            identity,
          })
          .catch((e: GraphQLError) => formatError(e.toJSON(), e)),
        // MCP has no anonymous callers.
        mcp:
          identity &&
          (await f
            .read(`beancount://${ledger}/archive-download-url`)
            .catch((e: Error & { data?: unknown }) => [e.message, e.data])),
      };
      // A refusal repeats the name it was asked for, and nothing else differs.
      return JSON.parse(
        JSON.stringify(answers).replaceAll(ledger, "<asked>"),
      ) as typeof answers;
    };
    try {
      for (const [identity, status] of [
        [undefined, 401],
        [readOnlyToken, 404],
      ] as const) {
        const refused = await answer("alice/private", identity);
        expect(refused.status).toBe(status);
        expect(await answer("alice/missing", identity)).toEqual(refused);

        const open = await answer("alice/open", identity);
        expect(open.status).toBe(200);
        expect(open.gql).toEqual(open.rest);
      }
    } finally {
      await f.close();
    }
  });
  it.each([
    { ...readOnlyToken, ledgerScope: "other/books" },
    { ...readOnlyToken, scopes: new Set<string>() },
  ])("refuses assets outside the credential ceiling", async (identity) => {
    const f = await fixture(identity);
    try {
      expect((await f.rest()).status).toBe(403);
      await expect(
        f.read(
          `beancount://assets/download-url?ledgerRepoId=42&filename=${encodeURIComponent(filename)}`,
        ),
      ).rejects.toThrow();
      await expect(
        f.gql(
          "getLedgerAssetDownloadUrl",
          `ledgerRepoId:42,filename:${JSON.stringify(filename)}`,
        ),
      ).rejects.toThrow();
      expect(f.generateDownloadUrl).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it.each([
    ["an account-wide", readOnlyToken, 404],
    ["a pinned", pinnedReadToken, 403],
    ["a scope-less", { ...readOnlyToken, scopes: new Set<string>() }, 403],
  ] as const)(
    "answers a missing repository ID exactly as another user's ledger for %s credential (w23-routine/066)",
    async (_credential, identity, status) => {
      const f = await fixture(identity);
      try {
        f.check.mockResolvedValue(false);
        f.lookup.mockImplementation(async (id) =>
          id === 7
            ? { data: { success: true, data: { id: 7, full_name: "bob/tax" } } }
            : { data: { success: false } },
        );
        const refusal = async (id: number) => {
          const query = `ledgerRepoId=${id}&filename=x.png`;
          const rest = await fetch(
            `${f.restBase}/api-gateway/v1/asset-download-url?${query}`,
          );
          return {
            status: rest.status,
            rest: await rest.json(),
            mcp: await f
              .read(`beancount://assets/download-url?${query}`)
              .catch((e: Error & { data?: unknown }) => [e.message, e.data]),
            gql: await f
              .gql(
                "getLedgerAssetDownloadUrl",
                `ledgerRepoId:${id},filename:"x.png"`,
              )
              .catch((e: GraphQLError) => formatError(e.toJSON(), e)),
          };
        };
        const foreign = await refusal(7);
        expect(foreign.status).toBe(status);
        expect(await refusal(999999999)).toEqual(foreign);
        expect(JSON.stringify(foreign)).not.toMatch(/bob|999999999/);
        expect(f.generateDownloadUrl).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it("refuses revoked relationships and outages before signing new URLs", async () => {
    const f = await fixture();
    try {
      for (const failure of [
        false,
        new Error("relationship source unavailable"),
      ]) {
        if (failure === false) f.check.mockResolvedValue(false);
        else f.check.mockRejectedValue(failure);
        expect((await f.rest()).status).toBe(failure === false ? 404 : 503);
        await expect(
          f.read(
            `beancount://assets/download-url?ledgerRepoId=42&filename=${encodeURIComponent(filename)}`,
          ),
        ).rejects.toThrow();
        await expect(
          f.gql(
            "getLedgerAssetDownloadUrl",
            `ledgerRepoId:42,filename:${JSON.stringify(filename)}`,
          ),
        ).rejects.toThrow();
      }
      expect(f.generateDownloadUrl).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it("rejects invalid repository IDs and paths before ledger lookup or signing", async () => {
    const f = await fixture();
    try {
      for (const [id, path] of [
        [0, filename],
        [-1, filename],
        [42, "../repo_43/private.txt"],
        [42, "receipts/../../private.txt"],
        [42, ""],
        [42, "/private.txt"],
        [42, "   "],
        [42, "\t"],
        [42, " /a.pdf"],
        [42, "dir/  "],
        [42, "dir/   /a.pdf"],
        [42, "a\nb.pdf"],
        [42, "a\r\nb.pdf"],
        [42, "a\tb.pdf"],
        [42, "a\x01b.pdf"],
        [42, "a\x7fb.pdf"],
        [42, "a\x9fb.pdf"],
        [42, "a\u2028b.pdf"],
        [42, "a\u2029b.pdf"],
      ] as const) {
        const restResponse = await fetch(
          `${f.restBase}/api-gateway/v1/asset-download-url?ledgerRepoId=${id}&filename=${encodeURIComponent(path)}`,
        );
        expect(restResponse.status).toBe(400);
        const restBody = (await restResponse.json()) as {
          error?: { code?: string };
        };
        if (id > 0) {
          expect(restBody.error?.code).toBe("BAD_USER_INPUT");
        }

        const mcpErr = await f
          .read(
            `beancount://assets/download-url?ledgerRepoId=${id}&filename=${encodeURIComponent(path)}`,
          )
          .catch((e: Error & { code?: number; data?: { code?: string } }) => e);
        expect(mcpErr).toBeInstanceOf(Error);
        expect((mcpErr as { code?: number }).code).toBe(-32602);
        if (id > 0) {
          expect((mcpErr as { data?: { code?: string } }).data?.code).toBe(
            "BAD_USER_INPUT",
          );
        }

        const gqlErr = await f
          .gql(
            "getLedgerAssetDownloadUrl",
            `ledgerRepoId:${id},filename:${JSON.stringify(path)}`,
          )
          .catch((e: GraphQLError) => formatError(e.toJSON(), e));
        expect(
          (gqlErr as { extensions?: { code?: string } }).extensions?.code,
        ).toBe("BAD_USER_INPUT");
      }
      expect(f.lookup).not.toHaveBeenCalled();
      expect(f.generateDownloadUrl).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it.each([
    "2026/receipt.pdf",
    "my receipt.pdf",
    "receipt#1.pdf",
    "レシート.pdf",
  ])(
    "resolves and presigns valid asset filename %s identically across all three surfaces",
    async (validFilename) => {
      const f = await fixture();
      try {
        const restResponse = await fetch(
          `${f.restBase}/api-gateway/v1/asset-download-url?ledgerRepoId=42&filename=${encodeURIComponent(validFilename)}`,
        );
        expect(restResponse.status).toBe(200);
        const restBody = (await restResponse.json()) as {
          downloadUrl: string;
        };
        const mcpBody = await f.read(
          `beancount://assets/download-url?ledgerRepoId=42&filename=${encodeURIComponent(validFilename)}`,
        );
        const gqlBody = await f.gql(
          "getLedgerAssetDownloadUrl",
          `ledgerRepoId:42,filename:${JSON.stringify(validFilename)}`,
        );
        for (const { downloadUrl } of [restBody, mcpBody, gqlBody]) {
          const response = await fetch(downloadUrl);
          expect(response.status).toBe(200);
        }
        expect(f.generateDownloadUrl.mock.calls).toEqual(
          Array(3).fill([`assets/repo_42/${validFilename}`, { view: true }]),
        );
      } finally {
        await f.close();
      }
    },
  );
  it.each([
    ["receipts/receipt.pdf", "text/html", "application/pdf", null],
    [
      "receipts/e-receipt.html",
      "text/html",
      "application/octet-stream",
      'attachment; filename="e-receipt.html"',
    ],
    [
      "receipts/logo.svg",
      "image/png",
      "application/octet-stream",
      'attachment; filename="logo.svg"',
    ],
    ["receipts/scan", "image/jpeg", "image/jpeg", null],
    [
      "receipts/レシート",
      "image/svg+xml",
      "application/octet-stream",
      `attachment; filename="____"; filename*=UTF-8''%E3%83%AC%E3%82%B7%E3%83%BC%E3%83%88`,
    ],
  ])(
    "signs %s (stored as %s) with the same response type on all three surfaces",
    async (assetFilename, storedType, type, disposition) => {
      // Storage answers only the HEAD a key without an extension needs.
      const send = jest
        .spyOn(S3Client.prototype, "send")
        .mockResolvedValue({ ContentType: storedType } as never);
      const storage = new AssetStorageService(
        {
          region: "us-east-1",
          bucket: "fixture",
          accessKeyId: "fixture",
          secretAccessKey: "fixture",
          endpoint: "https://storage.example.test",
          uploadUrlExpiration: 300,
          downloadUrlExpiration: 600,
        } as AssetS3Config,
        new AuthorizationService({ check: async () => true }),
        { tempAssetMaxBytes: 20 * 1024 * 1024 },
      );
      const f = await fixture(readOnlyToken, storage);
      try {
        const query = `ledgerRepoId=42&filename=${encodeURIComponent(assetFilename)}`;
        const rest = await fetch(
          `${f.restBase}/api-gateway/v1/asset-download-url?${query}`,
        );
        expect(rest.status).toBe(200);
        const urls = [
          (await rest.json()) as { downloadUrl: string },
          await f.read(`beancount://assets/download-url?${query}`),
          await f.gql(
            "getLedgerAssetDownloadUrl",
            `ledgerRepoId:42,filename:${JSON.stringify(assetFilename)}`,
          ),
        ];
        for (const { downloadUrl } of urls) {
          const params = new URL(downloadUrl).searchParams;
          expect({
            type: params.get("response-content-type"),
            disposition: params.get("response-content-disposition"),
          }).toEqual({ type, disposition });
        }
        const objectKey = `assets/repo_42/${assetFilename}`;
        const heads = send.mock.calls.map(([command]) => [
          command instanceof HeadObjectCommand,
          (command as HeadObjectCommand).input,
        ]);
        expect(heads).toEqual(
          assetFilename.includes(".")
            ? []
            : Array(3).fill([true, { Bucket: "fixture", Key: objectKey }]),
        );
      } finally {
        send.mockRestore();
        await f.close();
      }
    },
  );
});
