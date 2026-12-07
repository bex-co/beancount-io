import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { LedgerQueryResolver } from "@/features/ledger/api/resolvers/ledger-resolver.query";
import { DIRECTORY_NOT_FILE_HINT } from "@/features/ledger/utils/directory-listing";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import {
  startV1TestServer,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w5/030. The ledger service answers a directory path with an entry of type
 * `dir` and no content, which every reader decoded to "" — a directory
 * masquerading as an empty file. Each adapter that reads file content through
 * `LedgerRepoService` must refuse it instead, and still read real files.
 * GraphQL's `getLedgerFile` refuses it through the workflow when asked to
 * (`missingAsError`), with the same hint (w31-routine/410).
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
/** Where each surface lists a directory, which the refusal names (w31-routine/410). */
const DIRECTORY_LISTING: Record<string, string> = {
  mcp: "MCP `listLedgerFiles` and `dir_path`",
  gql: "GraphQL `getLedgerDirContent`",
  rest: "REST `GET /api-gateway/v1/ledgers/{owner}/{name}/files?dir=`",
};
let schemaPromise: ReturnType<typeof buildSchema> | undefined;
let resolver: LedgerQueryResolver;
// A Windows-1252 export: `E9` is "é" there and invalid UTF-8 (w23-routine/030).
const LATIN1 = Buffer.concat([
  Buffer.from("; qa Caf"),
  Buffer.from([0xe9]),
  Buffer.from(" latin-1 comment\nqa-tail\n"),
]);

async function fixture() {
  const getLedgerFilesContent = jest.fn(
    async (_owner: string, _name: string, { files }: { files: string[] }) => ({
      data: {
        success: true,
        data: files.map((path) =>
          path === "FY2026"
            ? { path, name: path, type: "dir", sha: "d1", size: 0 }
            : path === "latin1.txt" || path === "utf8.bean"
              ? {
                  path,
                  name: path,
                  type: "file",
                  sha: "b1",
                  size: 0,
                  encoding: "base64",
                  content: (path === "latin1.txt"
                    ? LATIN1
                    : Buffer.from("; Café\n")
                  ).toString("base64"),
                }
              : {
                  path,
                  name: path,
                  type: "file",
                  sha: "f1",
                  size: 4,
                  content: "2026-01-01 open Assets:Cash\n",
                },
        ),
      },
    }),
  );
  // GraphQL reads one file through the workflow, as the ledger answers it.
  const getLedgerFile = jest.fn(
    async (owner: string, name: string, { path }: { path: string }) => {
      const {
        data: {
          data: [file],
        },
      } = await getLedgerFilesContent(owner, name, { files: [path] });
      return { data: { success: true, data: file } };
    },
  );
  const authorization = new AuthorizationService(
    { check: jest.fn().mockResolvedValue(true) },
    jest.fn(),
  );
  const factory = {
    getPublicApiClient: async () => ({
      ledgers: { getLedgerFilesContent, getLedgerFile },
    }),
  };
  const services = {
    ledgerRepo: new LedgerRepoService(factory as never, authorization),
  };
  resolver = new LedgerQueryResolver(
    new LedgerWorkflow(
      factory as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      config,
      authorization,
    ),
  );
  schemaPromise ??= buildSchema({
    resolvers: [LedgerQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const schema = await schemaPromise;
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(pinnedReadToken);
  const server = assembleMcpRegistry(
    { identity: pinnedReadToken, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "file-read-directory", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    rest: (path: string) =>
      fetch(`${rest.url}/api-gateway/v1/ledgers/alice/main/files/${path}`),
    resource: (path: string) =>
      client.readResource({ uri: `beancount://alice/main/files/${path}` }),
    tool: (path: string) =>
      client.callTool({
        name: "readLedgerFiles",
        arguments: { ledger: "alice/main", files: [{ path }] },
      }),
    /** GraphQL's file, or its refusal as the client receives it. */
    gql: async (path: string) => {
      const response = await graphql({
        schema,
        source: `query($path: String!) { getLedgerFile(ledgerId: "alice/main", path: $path, missingAsError: true) { path content } }`,
        variableValues: { path },
        contextValue: { identity: pinnedReadToken },
      });
      const error = response.errors?.[0];
      return error
        ? formatError(error.toJSON(), error)
        : response.data?.getLedgerFile;
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("reading a directory path as a file", () => {
  // w31-routine/410: one hint on every surface, naming each surface's directory
  // listing. REST and MCP named only MCP's and REST's, and GraphQL only its
  // own.
  it("is refused as bad input on REST, GraphQL, the MCP resource, and the MCP tool", async () => {
    const f = await fixture();
    try {
      const response = await f.rest("FY2026");
      expect(response.status).toBe(400);
      const rest = (await response.json()) as {
        error: { metadata: { hint: string } };
      };
      expect(rest).toMatchObject({
        ok: false,
        error: {
          code: "BAD_USER_INPUT",
          message: "FY2026 is a directory, not a file",
          metadata: { hint: DIRECTORY_NOT_FILE_HINT },
        },
      });
      expect(rest.error.metadata.hint).toContain(DIRECTORY_LISTING.rest);
      const gql = await f.gql("FY2026");
      expect(gql).toMatchObject({
        message: "FY2026 is a directory, not a file",
        extensions: { code: "BAD_USER_INPUT", hint: DIRECTORY_NOT_FILE_HINT },
      });
      expect(DIRECTORY_NOT_FILE_HINT).toContain(DIRECTORY_LISTING.gql);
      await expect(f.resource("FY2026")).rejects.toMatchObject({
        code: -32602,
        data: {
          code: "BAD_USER_INPUT",
          message: "FY2026 is a directory, not a file",
          hint: DIRECTORY_NOT_FILE_HINT,
        },
      });
      const result = await f.tool("FY2026");
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: "BAD_USER_INPUT",
          hint: DIRECTORY_NOT_FILE_HINT,
        },
      });
      expect(DIRECTORY_NOT_FILE_HINT).toContain(DIRECTORY_LISTING.mcp);
    } finally {
      await f.close();
    }
  });

  it("still reads a real file on all three", async () => {
    const f = await fixture();
    try {
      const response = await f.rest("main.bean");
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        path: "main.bean",
        content: "2026-01-01 open Assets:Cash\n",
      });
      expect(await f.gql("main.bean")).toMatchObject({
        path: "main.bean",
      });
      const resource = await f.resource("main.bean");
      expect(resource.contents[0]).toMatchObject({
        text: "2026-01-01 open Assets:Cash\n",
      });
      const result = await f.tool("main.bean");
      expect(result.isError).not.toBe(true);
    } finally {
      await f.close();
    }
  });
});

describe("reading a file that is not valid UTF-8", () => {
  it("marks the text lossy on REST and the MCP tool", async () => {
    const f = await fixture();
    try {
      const text = "; qa Caf\uFFFD latin-1 comment\nqa-tail\n";
      const response = await f.rest("latin1.txt");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        path: "latin1.txt",
        content: text,
        sha: "b1",
        lossy: true,
      });
      const result = await f.tool("latin1.txt");
      expect(
        (result.structuredContent as { result: unknown[] }).result,
      ).toEqual([expect.objectContaining({ content: text, lossy: true })]);
    } finally {
      await f.close();
    }
  });

  it("leaves a valid UTF-8 file unmarked", async () => {
    const f = await fixture();
    try {
      expect(await (await f.rest("utf8.bean")).json()).toEqual({
        path: "utf8.bean",
        content: "; Café\n",
        sha: "b1",
      });
      const result = await f.tool("utf8.bean");
      expect(
        (result.structuredContent as { result: unknown[] }).result,
      ).toEqual([expect.not.objectContaining({ lossy: expect.anything() })]);
    } finally {
      await f.close();
    }
  });
});
