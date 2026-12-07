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
import type { AccountLastEntryPublic } from "@/foundation/fava";
import type { McpRequestContext } from "../mcp-context";

/**
 * w3-routine/684 — each Account Last Entries row names its entry. Fava 1.31
 * links the date to that entry's context; the dashboard links it to the entry
 * page, which needs the hash. REST and MCP return the ledger service's rows
 * as they are (`entry_hash`), GraphQL as `entryHash`, from one service call
 * per surface. The producer stands in for the ledger service, whose own tests
 * hold which entry is last against Fava 1.31.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const rows: AccountLastEntryPublic[] = [
  {
    account: "Assets:Bank",
    date: "2024-01-12",
    balance: { USD: "-6.00" },
    entry_hash: "0f3c9a6e2b7d41c8a5e6f7a8b9c0d1e2:1",
  },
  {
    account: "Liabilities:Card",
    date: "2024-01-20",
    balance: { USD: "-12.00" },
    entry_hash: "7d2e4b1a9c8f40e3b6a5d4c3b2a1f0e9",
  },
];

async function fixture() {
  const identity = pinnedReadToken;
  const check = jest.fn().mockResolvedValue(true);
  const authorization = new AuthorizationService({ check }, jest.fn());
  const getLedgerAccountLastEntries = jest
    .fn()
    .mockResolvedValue({ data: { success: true, data: rows } });
  const factory = {
    getPublicApiClient: jest
      .fn()
      .mockResolvedValue({ reports: { getLedgerAccountLastEntries } }),
  };
  const services = {
    ledgerData: new LedgerDataService(factory as never, authorization),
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
  const client = new Client({
    name: "account-last-entries-parity",
    version: "1",
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    getLedgerAccountLastEntries,
    rest: () =>
      fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/account-last-entries`,
      ),
    mcp: async () => {
      const { contents } = await client.readResource({
        uri: "beancount://alice/main/account-last-entries",
      });
      const content = contents[0];
      if (!("text" in content)) throw new Error("Expected JSON resource");
      return JSON.parse(content.text);
    },
    gql: () =>
      graphql({
        schema,
        source: `{
          getLedgerAccountLastEntries(ledgerId: "alice/main") {
            account date balance entryHash
          }
        }`,
        contextValue: { identity },
      }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("account last entries name their entry on every surface", () => {
  it("returns each row's entry hash on REST, MCP and GraphQL", async () => {
    const f = await fixture();
    try {
      const rest = await f.rest();
      expect(rest.status).toBe(200);
      expect(await rest.json()).toEqual(rows);
      expect(await f.mcp()).toEqual(rows);
      const gql = await f.gql();
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getLedgerAccountLastEntries).toEqual(
        rows.map(({ entry_hash, ...row }) => ({
          ...row,
          entryHash: entry_hash,
        })),
      );
      expect(f.getLedgerAccountLastEntries).toHaveBeenCalledTimes(3);
    } finally {
      await f.close();
    }
  });
});
