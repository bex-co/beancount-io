import "reflect-metadata";
jest.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: jest.fn() }));
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { AssetStorageResolver } from "../api/asset-storage-resolver";
import { AssetStorageService } from "../service/asset-storage-service";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
  TEMP_ASSET_NOT_FOUND_HINT,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  config as appConfig,
  type AppConfig,
  type AssetS3Config,
} from "@/config/config";
import {
  formatTempAssetLimit,
  tempAssetTooLargeError,
} from "../temp-asset-size";
import { TEMP_ASSET_SIZE_DESCRIPTION } from "../temp-asset-size-description";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const service = new AssetStorageService(
  {
    region: "us-east-1",
    bucket: "fixture",
    accessKeyId: "fixture",
    secretAccessKey: "fixture",
    uploadUrlExpiration: 300,
    downloadUrlExpiration: 600,
  } as AssetS3Config,
  new AuthorizationService(
    new SourceBackedRelationshipEvaluator(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    ),
  ),
  { tempAssetMaxBytes: appConfig.tempAssetMaxBytes },
);
let resolver: AssetStorageResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
/** Storage's answer to the HEAD a download URL is signed after. */
let head: jest.SpyInstance;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [AssetStorageResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});
beforeEach(() => {
  clearRateLimitShadows();
  head = jest
    .spyOn(S3Client.prototype, "send")
    .mockResolvedValue({ ContentLength: 1_024 } as never);
  jest.mocked(getSignedUrl).mockReset();
  jest
    .mocked(getSignedUrl)
    .mockImplementation(async (_client, command) =>
      command instanceof PutObjectCommand
        ? "https://storage.invalid/upload"
        : "https://storage.invalid/download",
    );
});
afterEach(() => {
  head.mockRestore();
});

async function fixture(caller = identity, storage = service) {
  resolver = new AssetStorageResolver(storage);
  const rest = await startV1TestServer(
    { services: { assetStorage: storage } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(caller);
  const server = assembleMcpRegistry(
    { identity: caller, assetStorage: storage } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "temp-asset-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    client,
    rest: (path: string, body?: unknown) =>
      fetch(
        `${rest.url}/api-gateway/v1/temp-assets/${path}`,
        body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            },
      ),
    gql: (source: string, variableValues?: Record<string, unknown>) =>
      graphql({
        schema,
        source,
        variableValues,
        contextValue: { identity: caller, getCurrentIdentity: () => caller },
      }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

it.each([
  identity,
  { ...identity, scopes: new Set(["ledger.read"]), ledgerScope: undefined },
])(
  "preserves upload metadata, key ownership, and download expiry across all adapters with %j",
  async (caller) => {
    const f = await fixture(caller);
    try {
      const body = { filename: "receipt.pdf", mimeType: "application/pdf" };
      const r = await f.rest("upload-url", body);
      expect(r.status).toBe(200);
      const g = await f.gql(
        'mutation { generateTempAssetUploadUrl(filename:"receipt.pdf",mimeType:"application/pdf") { uploadUrl objectKey expiresIn } }',
      );
      expect(g.errors).toBeUndefined();
      const m = await f.client.callTool({
        name: "generateTempAssetUploadUrl",
        arguments: body,
      });
      expect(m.isError).not.toBe(true);
      const uploads = [
        await r.json(),
        g.data!.generateTempAssetUploadUrl,
        (m.structuredContent as { result: unknown }).result,
      ] as { uploadUrl: string; objectKey: string; expiresIn: number }[];
      for (const upload of uploads) {
        expect(upload).toMatchObject({
          uploadUrl: "https://storage.invalid/upload",
          expiresIn: 300,
          objectKey: expect.stringMatching(/^tmp\/usr_alice\/.+\.pdf$/),
        });
      }
      for (const [, command, options] of jest.mocked(getSignedUrl).mock.calls) {
        expect(command.input).toMatchObject({
          Bucket: "fixture",
          ContentType: "application/pdf",
        });
        expect(options).toMatchObject({ expiresIn: 300 });
      }
      const objectKey = uploads[0]!.objectKey;
      const rd = await f.rest(
        `download-url?objectKey=${encodeURIComponent(objectKey)}`,
      );
      const gd = await f.gql(
        "query($key:String!) { generateTempAssetDownloadUrl(objectKey:$key) { downloadUrl expiresIn } }",
        { key: objectKey },
      );
      const md = await f.client.readResource({
        uri: `beancount://temp-assets/download-url?objectKey=${encodeURIComponent(objectKey)}`,
      });
      expect(rd.status).toBe(200);
      expect(gd.errors).toBeUndefined();
      const content = md.contents[0];
      if (!content || !("text" in content))
        throw new Error("Expected text resource");
      for (const result of [
        await rd.json(),
        gd.data!.generateTempAssetDownloadUrl,
        JSON.parse(content.text),
      ])
        expect(result).toEqual({
          downloadUrl: "https://storage.invalid/download",
          expiresIn: 600,
        });
    } finally {
      await f.close();
    }
  },
);

it.each([
  "tmp/usr_other/receipt.pdf",
  "assets/usr_alice/receipt.pdf",
  "tmp/usr_alice/",
  "garbage",
  // w41 [8]: only the exact shape the upload URL mints has an owner.
  "tmp/usr_alice/../usr_other/receipt.pdf",
  "tmp/usr_alice/nested/receipt.pdf",
  "tmp/usr_alice/..%2Fusr_other%2Freceipt.pdf",
  "tmp/usr_alice/receipt.pdf?versionId=1",
  "tmp/usr_alice/receipt.pdf#page=2",
  "tmp/usr_alice/receipt\x1f.pdf",
  "tmp/usr_alice/receipt.pdf\n",
])("refuses foreign or malformed key %j without signing", async (key) => {
  const f = await fixture();
  try {
    const rest = await f.rest(
      `download-url?objectKey=${encodeURIComponent(key)}`,
    );
    expect(rest.status).toBe(404);
    expect(await rest.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    const gql = await f.gql(
      "query($key:String!) { generateTempAssetDownloadUrl(objectKey:$key) { downloadUrl } }",
      { key },
    );
    expect(gql.errors).toHaveLength(1);
    expect(gql.errors?.[0].originalError).toMatchObject({
      category: "NOT_FOUND",
    });
    await expect(
      f.client.readResource({
        uri: `beancount://temp-assets/download-url?objectKey=${encodeURIComponent(key)}`,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    expect(getSignedUrl).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// w5/054: an empty key is a malformed request, not an ownership question.
it("refuses a blank download key as bad input on every surface", async () => {
  const f = await fixture();
  try {
    const rest = await f.rest("download-url?objectKey=");
    expect(rest.status).toBe(400);
    const gql = await f.gql(
      "query($key:String!) { generateTempAssetDownloadUrl(objectKey:$key) { downloadUrl } }",
      { key: "" },
    );
    expect(gql.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
    });
    await expect(
      f.client.readResource({
        uri: "beancount://temp-assets/download-url?objectKey=",
      }),
    ).rejects.toMatchObject({ data: { code: "BAD_USER_INPUT" } });
    expect(getSignedUrl).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("refuses upload with a scopeless credential on every surface", async () => {
  const f = await fixture({ ...identity, scopes: new Set() });
  try {
    expect((await f.rest("upload-url", {})).status).toBe(403);
    expect(
      (await f.gql("mutation { generateTempAssetUploadUrl { objectKey } }"))
        .errors,
    ).toHaveLength(1);
    expect(
      (
        await f.client.callTool({
          name: "generateTempAssetUploadUrl",
          arguments: {},
        })
      ).isError,
    ).toBe(true);
    expect(getSignedUrl).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// w23-routine/m11/t002: every key spelling works at every download input.
it.each(["s3ObjectKey", "receiptObjectKey"])(
  "accepts the %s download twin on every surface",
  async (twin) => {
    const f = await fixture();
    try {
      const up = await f.rest("upload-url", {
        filename: "receipt.pdf",
        mimeType: "application/pdf",
      });
      expect(up.status).toBe(200);
      const { objectKey } = (await up.json()) as { objectKey: string };
      const rd = await f.rest(
        `download-url?${twin}=${encodeURIComponent(objectKey)}`,
      );
      expect(rd.status).toBe(200);
      const gd = await f.gql(
        `query($key:String!) { generateTempAssetDownloadUrl(${twin}:$key) { downloadUrl expiresIn } }`,
        { key: objectKey },
      );
      expect(gd.errors).toBeUndefined();
      const md = await f.client.readResource({
        uri: `beancount://temp-assets/download-url?${twin}=${encodeURIComponent(objectKey)}`,
      });
      const content = md.contents[0];
      if (!content || !("text" in content))
        throw new Error("Expected text resource");
      for (const result of [
        await rd.json(),
        gd.data!.generateTempAssetDownloadUrl,
        JSON.parse(content.text),
      ])
        expect(result).toEqual({
          downloadUrl: "https://storage.invalid/download",
          expiresIn: 600,
        });
    } finally {
      await f.close();
    }
  },
);

it("refuses two different download keys as bad input on every surface", async () => {
  const f = await fixture();
  try {
    const up = await f.rest("upload-url", {
      filename: "receipt.pdf",
      mimeType: "application/pdf",
    });
    expect(up.status).toBe(200);
    const { objectKey } = (await up.json()) as { objectKey: string };
    const other = "tmp/usr_alice/other.pdf";
    const rest = await f.rest(
      `download-url?objectKey=${encodeURIComponent(objectKey)}&s3ObjectKey=${encodeURIComponent(other)}`,
    );
    expect(rest.status).toBe(400);
    expect(await rest.json()).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    const gql = await f.gql(
      "query($a:String!,$b:String!) { generateTempAssetDownloadUrl(objectKey:$a,receiptObjectKey:$b) { downloadUrl } }",
      { a: objectKey, b: other },
    );
    expect(gql.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
    });
    await expect(
      f.client.readResource({
        uri: `beancount://temp-assets/download-url?objectKey=${encodeURIComponent(objectKey)}&receiptObjectKey=${encodeURIComponent(other)}`,
      }),
    ).rejects.toMatchObject({ data: { code: "BAD_USER_INPUT" } });
    expect(getSignedUrl).toHaveBeenCalledTimes(1);
  } finally {
    await f.close();
  }
});

it("refuses a missing download key as bad input on every surface", async () => {
  const f = await fixture();
  try {
    const rest = await f.rest("download-url?");
    expect(rest.status).toBe(400);
    expect(await rest.json()).toMatchObject({
      error: { code: "BAD_USER_INPUT" },
    });
    const gql = await f.gql(
      "query { generateTempAssetDownloadUrl { downloadUrl } }",
    );
    expect(gql.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
    });
    await expect(
      f.client.readResource({
        uri: "beancount://temp-assets/download-url?",
      }),
    ).rejects.toMatchObject({ data: { code: "BAD_USER_INPUT" } });
    expect(getSignedUrl).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// ADR029 D5: a stack with no object storage refuses the upload as one
// operator setup error everywhere — code, the variables to set, and 503
// (not 500) on REST — before anything is signed.
it("refuses upload on unconfigured storage as CONFIGURATION_ERROR on every surface", async () => {
  const unconfigured = new AssetStorageService(
    { region: "us-east-1", uploadUrlExpiration: 300 } as AssetS3Config,
    new AuthorizationService(
      new SourceBackedRelationshipEvaluator(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      ),
    ),
    { tempAssetMaxBytes: appConfig.tempAssetMaxBytes },
  );
  const hint =
    "Set TEMP_ASSETS_AWS_S3_BUCKET, TEMP_ASSETS_AWS_S3_ACCESS_KEY_ID, and TEMP_ASSETS_AWS_S3_SECRET_ACCESS_KEY (see .env.example)";
  const f = await fixture(identity, unconfigured);
  try {
    const body = { filename: "receipt.pdf", mimeType: "application/pdf" };
    const r = await f.rest("upload-url", body);
    expect(r.status).toBe(503);
    expect(await r.json()).toMatchObject({
      ok: false,
      error: { code: "CONFIGURATION_ERROR", metadata: { hint } },
    });
    const g = await f.gql(
      'mutation { generateTempAssetUploadUrl(filename:"receipt.pdf",mimeType:"application/pdf") { objectKey } }',
    );
    expect(g.errors?.[0].originalError).toMatchObject({
      category: "CONFIGURATION_ERROR",
      metadata: { hint },
    });
    const m = await f.client.callTool({
      name: "generateTempAssetUploadUrl",
      arguments: body,
    });
    expect(m.isError).toBe(true);
    expect(m.structuredContent).toMatchObject({
      ok: false,
      error: { code: "CONFIGURATION_ERROR", hint },
    });
    expect(getSignedUrl).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

// w31-routine/043: CRLF/blank/malformed mimeType and unsafe/overlong filename
// extensions are refused before presigning on every surface.
it.each([
  ["CRLF injection", "application/pdf\r\nX-Bad: 1"],
  ["whitespace-only", "   "],
  ["non-MIME text", "not-a-mime"],
])(
  "refuses invalid mimeType (%s) as BAD_USER_INPUT on every surface without signing",
  async (_label, mimeType) => {
    const f = await fixture();
    try {
      const body = { filename: "receipt.pdf", mimeType };
      const r = await f.rest("upload-url", body);
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({
        ok: false,
        error: { code: "BAD_USER_INPUT", metadata: { field: "mimeType" } },
      });
      const g = await f.gql(
        "mutation($filename:String,$mimeType:String) { generateTempAssetUploadUrl(filename:$filename,mimeType:$mimeType) { objectKey } }",
        body,
      );
      expect(g.errors?.[0].originalError).toMatchObject({
        category: "BAD_USER_INPUT",
        metadata: { field: "mimeType" },
      });
      const m = await f.client.callTool({
        name: "generateTempAssetUploadUrl",
        arguments: body,
      });
      expect(m.isError).toBe(true);
      expect(m.structuredContent).toMatchObject({
        ok: false,
        error: {
          code: "BAD_USER_INPUT",
          message: expect.stringContaining("mimeType"),
        },
      });
      expect(getSignedUrl).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it.each([
  ["newline injection", "receipt.pdf\nX-Inject: 1"],
  ["trailing space", "receipt.pdf "],
  ["fragment", "receipt.pdf#frag"],
  ["query", "receipt.pdf?a=1"],
  ["overlong >1024-byte extension", `a.${"x".repeat(1200)}`],
])(
  "refuses invalid filename (%s) as BAD_USER_INPUT on every surface without signing",
  async (_label, filename) => {
    const f = await fixture();
    try {
      const body = { filename };
      const r = await f.rest("upload-url", body);
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({
        ok: false,
        error: { code: "BAD_USER_INPUT", metadata: { field: "filename" } },
      });
      const g = await f.gql(
        "mutation($filename:String) { generateTempAssetUploadUrl(filename:$filename) { objectKey } }",
        body,
      );
      expect(g.errors?.[0].originalError).toMatchObject({
        category: "BAD_USER_INPUT",
        metadata: { field: "filename" },
      });
      const m = await f.client.callTool({
        name: "generateTempAssetUploadUrl",
        arguments: body,
      });
      expect(m.isError).toBe(true);
      expect(m.structuredContent).toMatchObject({
        ok: false,
        error: {
          code: "BAD_USER_INPUT",
          message: expect.stringContaining("filename"),
        },
      });
      expect(getSignedUrl).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);

it("accepts parameterized mimeType and null inputs consistently across all adapters", async () => {
  const f = await fixture();
  try {
    const body = {
      filename: "export.csv",
      mimeType: "text/csv; charset=utf-8",
    };
    const r = await f.rest("upload-url", body);
    expect(r.status).toBe(200);
    const g = await f.gql(
      "mutation($filename:String,$mimeType:String) { generateTempAssetUploadUrl(filename:$filename,mimeType:$mimeType) { uploadUrl objectKey expiresIn uploadHeaders } }",
      body,
    );
    expect(g.errors).toBeUndefined();
    const m = await f.client.callTool({
      name: "generateTempAssetUploadUrl",
      arguments: body,
    });
    expect(m.isError).not.toBe(true);
    for (const upload of [
      await r.json(),
      g.data!.generateTempAssetUploadUrl,
      (m.structuredContent as { result: unknown }).result,
    ]) {
      expect(upload).toMatchObject({
        objectKey: expect.stringMatching(/^tmp\/usr_alice\/.+\.csv$/),
        uploadHeaders: { "Content-Type": "text/csv; charset=utf-8" },
      });
    }

    const rNull = await f.rest("upload-url", {
      filename: null,
      mimeType: null,
    });
    expect(rNull.status).toBe(200);
    const gNull = await f.gql(
      "mutation { generateTempAssetUploadUrl(filename:null,mimeType:null) { objectKey uploadHeaders } }",
    );
    expect(gNull.errors).toBeUndefined();
    const mNull = await f.client.callTool({
      name: "generateTempAssetUploadUrl",
      arguments: { filename: null, mimeType: null },
    });
    expect(mNull.isError).not.toBe(true);
    expect(await rNull.json()).not.toHaveProperty("uploadHeaders");
    expect(
      (gNull.data!.generateTempAssetUploadUrl as { uploadHeaders?: unknown })
        .uploadHeaders,
    ).toBeNull();
    expect(
      (mNull.structuredContent as { result: Record<string, unknown> }).result,
    ).not.toHaveProperty("uploadHeaders");
  } finally {
    await f.close();
  }
});

// w2/m3/003: the upload URL accepts any size, and the readers refuse an object
// over `tempAssetMaxBytes`. Each surface's upload-URL description states that
// limit in the words the refusal's hint uses, so a client learns it before it
// uploads rather than from the refusal.
it("states the size limit the readers enforce on every surface", async () => {
  const limit = formatTempAssetLimit(appConfig.tempAssetMaxBytes);
  expect(TEMP_ASSET_SIZE_DESCRIPTION).toContain(limit);
  expect(TEMP_ASSET_SIZE_DESCRIPTION).toContain("BAD_USER_INPUT");
  expect(
    tempAssetTooLargeError("objectKey", appConfig.tempAssetMaxBytes).metadata,
  ).toMatchObject({ hint: expect.stringContaining(limit) });

  const spec = JSON.parse(
    readFileSync(join(__dirname, "../../../../docs/openapi/v1.json"), "utf8"),
  ) as { paths: Record<string, Record<string, { description?: string }>> };
  const rest =
    spec.paths["/api-gateway/v1/temp-assets/upload-url"]!.post!.description;

  const introspection = await graphql({
    schema,
    source: '{ __type(name: "Mutation") { fields { name description } } }',
  });
  const gql = (
    introspection.data!.__type as {
      fields: { name: string; description: string | null }[];
    }
  ).fields.find(
    (field) => field.name === "generateTempAssetUploadUrl",
  )!.description;

  const f = await fixture();
  try {
    const { tools } = await f.client.listTools();
    const mcp = tools.find(
      (tool) => tool.name === "generateTempAssetUploadUrl",
    )!.description;
    for (const description of [rest, gql, mcp]) {
      expect(description).toContain(TEMP_ASSET_SIZE_DESCRIPTION);
    }
  } finally {
    await f.close();
  }
});

// w41 [6]: a temporary download is opened by a person or client, so every
// surface signs a type from the preview list, or an attachment. Only a key
// without an extension is served by its stored type, read from the one HEAD
// each signing makes for its size check.
it.each([
  [
    "tmp/usr_alice/2026-12-21-abcdefgh.pdf",
    { ResponseContentType: "application/pdf" },
  ],
  [
    "tmp/usr_alice/2026-12-21-abcdefgh.svg",
    {
      ResponseContentType: "application/octet-stream",
      ResponseContentDisposition:
        'attachment; filename="2026-12-21-abcdefgh.svg"',
    },
  ],
  ["tmp/usr_alice/2026-12-21-abcdefgh", { ResponseContentType: "image/png" }],
])(
  "signs the download of %s with the same response type on every surface",
  async (objectKey, overrides) => {
    head.mockResolvedValue({
      ContentLength: 1_024,
      ContentType: "image/png",
    } as never);
    const f = await fixture();
    try {
      const key = encodeURIComponent(objectKey);
      expect((await f.rest(`download-url?objectKey=${key}`)).status).toBe(200);
      const gql = await f.gql(
        "query($key:String!) { generateTempAssetDownloadUrl(objectKey:$key) { downloadUrl } }",
        { key: objectKey },
      );
      expect(gql.errors).toBeUndefined();
      await f.client.readResource({
        uri: `beancount://temp-assets/download-url?objectKey=${key}`,
      });
      const inputs = jest
        .mocked(getSignedUrl)
        .mock.calls.map(([, command]) => command.input);
      expect(inputs).toEqual(
        Array(3).fill({ Bucket: "fixture", Key: objectKey, ...overrides }),
      );
      const heads = head.mock.calls.map(([command]) => [
        command instanceof HeadObjectCommand,
        (command as HeadObjectCommand).input,
      ]);
      expect(heads).toEqual(
        Array(3).fill([true, { Bucket: "fixture", Key: objectKey }]),
      );
    } finally {
      await f.close();
    }
  },
);

// A download URL serves the object to whoever holds it. The upload URL signs
// no length, and nothing reads an upload over `tempAssetMaxBytes`, so no
// surface signs a download of one; an upload of exactly the cap still gets
// its URL.
it("refuses the download of an upload over the size cap on every surface, and signs one of exactly the cap", async () => {
  const maxBytes = appConfig.tempAssetMaxBytes;
  expect(maxBytes).toBe(20 * 1024 * 1024);
  const objectKey = "tmp/usr_alice/2026-12-21-abcdefgh.pdf";
  const key = encodeURIComponent(objectKey);
  const query =
    "query($key:String!) { generateTempAssetDownloadUrl(objectKey:$key) { downloadUrl expiresIn } }";
  const uri = `beancount://temp-assets/download-url?objectKey=${key}`;
  const { metadata } = tempAssetTooLargeError("objectKey", maxBytes);
  const f = await fixture();
  try {
    head.mockResolvedValue({ ContentLength: maxBytes + 1 } as never);
    const rest = await f.rest(`download-url?objectKey=${key}`);
    expect(rest.status).toBe(400);
    expect(await rest.json()).toMatchObject({
      ok: false,
      error: { code: "BAD_USER_INPUT", metadata },
    });
    const gql = await f.gql(query, { key: objectKey });
    expect(gql.data).toBeNull();
    expect(gql.errors?.[0].originalError).toMatchObject({
      category: "BAD_USER_INPUT",
      metadata,
    });
    await expect(f.client.readResource({ uri })).rejects.toMatchObject({
      data: { code: "BAD_USER_INPUT" },
    });
    expect(getSignedUrl).not.toHaveBeenCalled();

    head.mockResolvedValue({ ContentLength: maxBytes } as never);
    const rd = await f.rest(`download-url?objectKey=${key}`);
    expect(rd.status).toBe(200);
    const gd = await f.gql(query, { key: objectKey });
    expect(gd.errors).toBeUndefined();
    const content = (await f.client.readResource({ uri })).contents[0];
    if (!content || !("text" in content))
      throw new Error("Expected text resource");
    for (const result of [
      await rd.json(),
      gd.data!.generateTempAssetDownloadUrl,
      JSON.parse(content.text),
    ])
      expect(result).toEqual({
        downloadUrl: "https://storage.invalid/download",
        expiresIn: 600,
      });
  } finally {
    await f.close();
  }
});

// Storage answers 403 for a missing object when its credentials may not list
// the bucket, so both statuses are the concealed miss.
it.each([
  ["404", 404, 404, "NOT_FOUND", { hint: TEMP_ASSET_NOT_FOUND_HINT }],
  ["403", 403, 404, "NOT_FOUND", { hint: TEMP_ASSET_NOT_FOUND_HINT }],
  ["503", 503, 503, "SERVICE_UNAVAILABLE", { service: "File storage" }],
  ["nothing", undefined, 503, "SERVICE_UNAVAILABLE", {}],
])(
  "signs no download when storage answers %s for the upload, and says why on every surface",
  async (_name, httpStatusCode, status, code, metadata) => {
    head.mockRejectedValue(
      Object.assign(new Error("storage"), {
        $metadata: { httpStatusCode },
      }) as never,
    );
    const objectKey = "tmp/usr_alice/2026-12-21-abcdefgh.pdf";
    const key = encodeURIComponent(objectKey);
    const f = await fixture();
    try {
      const rest = await f.rest(`download-url?objectKey=${key}`);
      expect(rest.status).toBe(status);
      expect(await rest.json()).toMatchObject({ error: { code, metadata } });
      const gql = await f.gql(
        "query($key:String!) { generateTempAssetDownloadUrl(objectKey:$key) { downloadUrl } }",
        { key: objectKey },
      );
      expect(gql.errors?.[0].originalError).toMatchObject({
        category: code,
        metadata,
      });
      await expect(
        f.client.readResource({
          uri: `beancount://temp-assets/download-url?objectKey=${key}`,
        }),
      ).rejects.toMatchObject({ data: { code } });
      expect(getSignedUrl).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  },
);
