import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import { LedgerDataQueryResolver } from "@/features/ledger/api/resolvers/ledger-data-resolver.query";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import {
  pinnedReadToken,
  startV1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w7/m10 — a ledger's size against its owner's size limit reads alike on
 * REST, MCP and GraphQL, from one service call per surface. The limit is the
 * ledger owner's, whoever reads it: a collaborator's own plan never shows.
 * The ledger service stands in for `/size`; its own tests hold the measure.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;

async function fixture(options: { measure?: () => Promise<unknown> } = {}) {
  const identity = pinnedReadToken;
  const check = jest.fn().mockResolvedValue(true);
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
  const resolver = new LedgerDataQueryResolver(services.ledgerData);
  const schema = await buildSchema({
    resolvers: [LedgerDataQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "ledger-size-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    request,
    ownerLimits,
    rest: async () => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/size`,
      );
      expect(response.status).toBe(200);
      return response.json();
    },
    mcp: async () => {
      const { contents } = await client.readResource({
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
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("a ledger's size reads alike on every surface", () => {
  it("returns the size and the ledger owner's limit on REST, MCP and GraphQL", async () => {
    const f = await fixture();
    try {
      const expected = {
        bytes: 5_000_000,
        sha: "abc123",
        maxRepoSizeKb: 102400,
      };
      expect(await f.rest()).toEqual(expected);
      expect(await f.mcp()).toEqual(expected);
      expect(await f.gql()).toEqual(expected);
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
      expect(await f.mcp()).toEqual(expected);
      expect(await f.gql()).toEqual(expected);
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
      expect(await f.mcp()).toEqual(expected);
      expect(await f.gql()).toEqual(expected);
    } finally {
      await f.close();
    }
  });
});
