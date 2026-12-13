import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import { LedgerDataQueryResolver } from "@/features/ledger/api/resolvers/ledger-data-resolver.query";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  AuthorizationService,
  LEDGER_RELATIONSHIPS,
} from "@/server/api/authorization";
import type { RelationshipCheck } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import type { Identity } from "@/server/api/identity";
import {
  pinnedReadToken,
  sessionIdentity,
  startV1TestServer,
  writeToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w7/m10 — a ledger's size against its owner's size limit reads alike on
 * REST, MCP and GraphQL, from one service call per surface. The limit is the
 * ledger owner's, whoever reads it: a collaborator's own plan never shows.
 * The ledger service stands in for `/size`; its own tests hold the measure.
 *
 * w3-routine/701 — each limit value is one plan, so only a caller who can
 * write to the ledger is told it. Everyone else who can read the ledger
 * still gets its size.
 *
 * w31-routine/512 — directory policy (ADR 019, 2026-10-09 amendment) keeps
 * plan limits off MCP, so `beancount://{owner}/{name}/size` returns
 * `{ bytes, sha }` without `maxRepoSizeKb` for every caller, while REST and
 * GraphQL keep `maxRepoSizeKb` for writers and `null` for non-writers.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;

const pinnedWriteToken: Identity = { ...writeToken, ledgerScope: "alice/main" };

const writesContents = (check: RelationshipCheck) =>
  check.relation === LEDGER_RELATIONSHIPS.WRITE_CONTENTS;

// One schema for the file: TypeGraphQL keeps its metadata globally, and a
// second build of the same resolver hands `@Ctx()` the wrong argument. The
// container answers with the current fixture's resolver.
let resolver: LedgerDataQueryResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture(
  options: {
    /**
     * The caller; `null` for a signed-out visitor of a public ledger, who
     * reaches GraphQL alone: REST v1 and MCP take no request without a
     * credential.
     */
    identity?: Identity | null;
    /** Whether the caller's grant on the ledger lets it write. */
    canWrite?: () => Promise<boolean>;
    measure?: () => Promise<unknown>;
  } = {},
) {
  const identity =
    options.identity === null
      ? undefined
      : (options.identity ?? pinnedWriteToken);
  const canWrite = options.canWrite ?? (async () => true);
  const check = jest.fn(async (relationship: RelationshipCheck) =>
    writesContents(relationship) ? canWrite() : true,
  );
  const authorization = new AuthorizationService({ check }, jest.fn());
  const request = jest.fn(
    options.measure ??
      (async () => ({
        data: { success: true, data: { bytes: 5_000_000, sha: "abc123" } },
      })),
  );
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({ request }),
  };
  const ownerLimits = jest.fn(async (owner: string) => ({
    maxDirectives: owner === "alice" ? 1000 : -1,
    maxRepoSizeKb: owner === "alice" ? 102400 : -1,
  }));
  const services = {
    ledgerData: new LedgerDataService(
      factory as never,
      authorization,
      ownerLimits,
    ),
  };
  resolver = new LedgerDataQueryResolver(services.ledgerData);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerDataQueryResolver],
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
  rest.setIdentity(identity);
  const mcp = identity
    ? await (async () => {
        const server = assembleMcpRegistry(
          { identity, services } as unknown as McpRequestContext,
          config,
        );
        const client = new Client({ name: "ledger-size-parity", version: "1" });
        const [a, b] = InMemoryTransport.createLinkedPair();
        await Promise.all([client.connect(a), server.connect(b)]);
        return { server, client };
      })()
    : undefined;
  return {
    request,
    ownerLimits,
    rest: async () => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/size`,
      );
      expect(response.status).toBe(identity ? 200 : 401);
      return response.json();
    },
    mcp: async () => {
      if (!mcp) throw new Error("MCP takes no signed-out caller");
      const { contents } = await mcp.client.readResource({
        uri: "beancount://alice/main/size",
      });
      const content = contents[0];
      if (!("text" in content)) throw new Error("Expected JSON resource");
      return JSON.parse(content.text);
    },
    gql: async () => {
      const result = await graphql({
        schema,
        source: `{
          getLedgerSize(ledgerId: "alice/main") { bytes sha maxRepoSizeKb }
        }`,
        contextValue: { identity },
      });
      expect(result.errors).toBeUndefined();
      return result.data?.getLedgerSize;
    },
    close: async () => {
      await mcp?.client.close();
      await mcp?.server.close();
      await rest.close();
    },
  };
}

describe("a ledger's size reads alike on REST and GraphQL, and without maxRepoSizeKb on MCP", () => {
  it.each([
    ["a writer's ledger-pinned write token", pinnedWriteToken],
    ["a writer's dashboard session", sessionIdentity],
  ])(
    "returns the size and the ledger owner's limit to %s on REST and GraphQL, and omits maxRepoSizeKb on MCP",
    async (_caller, identity) => {
      const f = await fixture({ identity });
      try {
        const expected = {
          bytes: 5_000_000,
          sha: "abc123",
          maxRepoSizeKb: 102400,
        };
        expect(await f.rest()).toEqual(expected);
        expect(await f.gql()).toEqual(expected);
        const mcpSize = await f.mcp();
        expect(mcpSize).toEqual({ bytes: 5_000_000, sha: "abc123" });
        expect(mcpSize).not.toHaveProperty("maxRepoSizeKb");
        expect(f.request).toHaveBeenCalledTimes(3);
        expect(f.request).toHaveBeenCalledWith(
          expect.objectContaining({
            path: "/ledgers/alice/main/size",
            method: "GET",
          }),
        );
        // The owner's limit, never the reader's.
        expect(f.ownerLimits.mock.calls).toEqual([
          ["alice"],
          ["alice"],
          ["alice"],
        ]);
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    [
      "a read-only collaborator",
      { identity: sessionIdentity, canWrite: async () => false },
    ],
    // A writer's read-only credential cannot write either.
    ["a read-only token", { identity: pinnedReadToken }],
  ])(
    "gives %s the size without the owner's limit on REST and GraphQL, and omits maxRepoSizeKb on MCP",
    async (_caller, options) => {
      const f = await fixture(options);
      try {
        const expected = {
          bytes: 5_000_000,
          sha: "abc123",
          maxRepoSizeKb: null,
        };
        expect(await f.rest()).toEqual(expected);
        expect(await f.gql()).toEqual(expected);
        const mcpSize = await f.mcp();
        expect(mcpSize).toEqual({ bytes: 5_000_000, sha: "abc123" });
        expect(mcpSize).not.toHaveProperty("maxRepoSizeKb");
        // Nor does its read cost the owner a tier lookup.
        expect(f.ownerLimits).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("gives a signed-out visitor of a public ledger the size but not the owner's limit", async () => {
    const f = await fixture({ identity: null });
    try {
      expect(await f.gql()).toEqual({
        bytes: 5_000_000,
        sha: "abc123",
        maxRepoSizeKb: null,
      });
      // REST asks for a credential before reading anything.
      expect(await f.rest()).toMatchObject({
        ok: false,
        error: { code: "UNAUTHENTICATED" },
      });
      expect(f.ownerLimits).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("reads the limit as unknown when write access cannot be decided", async () => {
    const f = await fixture({
      canWrite: async () => {
        throw new Error("relationship source unavailable");
      },
    });
    try {
      const expected = { bytes: 5_000_000, sha: "abc123", maxRepoSizeKb: null };
      expect(await f.rest()).toEqual(expected);
      expect(await f.gql()).toEqual(expected);
      const mcpSize = await f.mcp();
      expect(mcpSize).toEqual({ bytes: 5_000_000, sha: "abc123" });
      expect(mcpSize).not.toHaveProperty("maxRepoSizeKb");
      expect(f.ownerLimits).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("reads the size as unknown, not an error, when the ledger service cannot measure", async () => {
    const f = await fixture({
      measure: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });
    try {
      const expected = { bytes: null, sha: null, maxRepoSizeKb: 102400 };
      expect(await f.rest()).toEqual(expected);
      expect(await f.gql()).toEqual(expected);
      const mcpSize = await f.mcp();
      expect(mcpSize).toEqual({ bytes: null, sha: null });
      expect(mcpSize).not.toHaveProperty("maxRepoSizeKb");
    } finally {
      await f.close();
    }
  });

  it("reads the limit as unknown when the owner's plan cannot be resolved", async () => {
    const f = await fixture();
    f.ownerLimits.mockRejectedValue(new Error("database unavailable"));
    try {
      const expected = { bytes: 5_000_000, sha: "abc123", maxRepoSizeKb: null };
      expect(await f.rest()).toEqual(expected);
      expect(await f.gql()).toEqual(expected);
      const mcpSize = await f.mcp();
      expect(mcpSize).toEqual({ bytes: 5_000_000, sha: "abc123" });
      expect(mcpSize).not.toHaveProperty("maxRepoSizeKb");
    } finally {
      await f.close();
    }
  });
});
