import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import { LedgerDataQueryResolver } from "@/features/ledger/api/resolvers/ledger-data-resolver.query";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { FavaApiError } from "@/foundation/fava/api-client";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import {
  pinnedReadToken,
  startV1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { CommodityPairWithPricesPublic } from "@/foundation/fava";
import type { McpRequestContext } from "../mcp-context";
import { resourceQuery } from "./resource-query";

/**
 * w3-routine/m69 — the commodities read takes Fava's `time` window on REST,
 * GraphQL and MCP, and nothing else: `account` and `filter` do not narrow a
 * price history in Fava either. The producer below stands in for the ledger
 * service, whose own tests hold the window against Fava 1.31.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const base = "beancount://alice/main/commodities";
const pairs: CommodityPairWithPricesPublic[] = [
  {
    base: "GLD",
    quote: "USD",
    prices: [
      { date: "2015-12-31", value: "100.00" },
      { date: "2016-01-01", value: "101.00" },
      { date: "2016-12-31", value: "102.00" },
    ],
  },
  {
    base: "OLD",
    quote: "USD",
    prices: [{ date: "2015-06-01", value: "5.00" }],
  },
];
const in2016: CommodityPairWithPricesPublic[] = [
  { ...pairs[0], prices: pairs[0].prices.slice(1) },
];
type Selection = { time?: string };
const queryOf = (selection: Selection) => {
  const query = resourceQuery(selection);
  return query ? `?${query}` : "";
};
let resolver: LedgerDataQueryResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture() {
  const identity = pinnedReadToken;
  const check = jest.fn().mockResolvedValue(true);
  const authorization = new AuthorizationService({ check }, jest.fn());
  const getLedgerCommodities = jest.fn(
    async (_owner: string, _name: string, selection: Selection = {}) => {
      if (selection.time === "not-a-period") {
        throw new FavaApiError("Failed to parse date: not-a-period", 400, {
          error: "Failed to parse date: not-a-period",
        });
      }
      const selected = selection.time
        ? pairs
            .map((pair) => ({
              ...pair,
              prices: pair.prices.filter((point) =>
                point.date.startsWith(selection.time!),
              ),
            }))
            .filter((pair) => pair.prices.length > 0)
        : pairs;
      return { data: { success: true, data: selected } };
    },
  );
  const factory = {
    getPublicApiClient: jest
      .fn()
      .mockResolvedValue({ reports: { getLedgerCommodities } }),
  };
  const services = {
    ledgerData: new LedgerDataService(factory as never, authorization),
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
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "commodities-time-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const readUri = (query: string) =>
    client.readResource({ uri: `${base}${query}` });
  return {
    getLedgerCommodities,
    client,
    restUrl: (query: string) =>
      fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/commodities${query}`,
      ),
    mcpUri: readUri,
    mcp: async (selection: Selection = {}) => {
      const { contents } = await readUri(queryOf(selection));
      const content = contents[0];
      if (!("text" in content)) throw new Error("Expected JSON resource");
      return JSON.parse(content.text);
    },
    gql: (selection: Selection = {}) =>
      graphql({
        schema,
        source: `query($time: String) {
          getLedgerCommodities(ledgerId: "alice/main", time: $time) {
            base quote prices { date value }
          }
        }`,
        variableValues: selection,
        contextValue: { identity },
      }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("commodities time window adapter parity", () => {
  it.each<{
    name: string;
    selection: Selection;
    expected: CommodityPairWithPricesPublic[];
  }>([
    { name: "every price", selection: {}, expected: pairs },
    { name: "2016's prices", selection: { time: "2016" }, expected: in2016 },
    {
      name: "no pair for an empty year",
      selection: { time: "2030" },
      expected: [],
    },
  ])("returns $name on every surface", async ({ selection, expected }) => {
    const f = await fixture();
    try {
      const rest = await f.restUrl(queryOf(selection));
      expect(rest.status).toBe(200);
      expect(await rest.json()).toEqual(expected);
      expect(await f.mcp(selection)).toEqual(expected);
      const gql = await f.gql(selection);
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getLedgerCommodities).toEqual(expected);
      expect(f.getLedgerCommodities.mock.calls).toEqual(
        Array.from({ length: 3 }, () => [
          "alice",
          "main",
          { time: selection.time },
        ]),
      );
    } finally {
      await f.close();
    }
  });

  it("reports a time the ledger service cannot read as bad input on every surface", async () => {
    const f = await fixture();
    const selection = { time: "not-a-period" };
    try {
      const rest = await f.restUrl(queryOf(selection));
      expect(rest.status).toBe(400);
      expect(await rest.json()).toMatchObject({
        error: { code: "BAD_USER_INPUT" },
      });
      await expect(f.mcp(selection)).rejects.toMatchObject({
        data: { code: "BAD_USER_INPUT" },
      });
      const gql = await f.gql(selection);
      expect(gql.errors).toHaveLength(1);
      const error = gql.errors![0];
      expect(formatError(error.toJSON(), error).extensions?.code).toBe(
        "BAD_USER_INPUT",
      );
    } finally {
      await f.close();
    }
  });

  it.each(["?account=Assets", "?filter=%23trip"])(
    "refuses %s on REST and MCP before any upstream read",
    async (query) => {
      const f = await fixture();
      try {
        const rest = await f.restUrl(query);
        expect(rest.status).toBe(400);
        await expect(f.mcpUri(query)).rejects.toMatchObject({
          data: { code: "BAD_USER_INPUT" },
        });
        expect(f.getLedgerCommodities).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("advertises the time window in the resource template", async () => {
    const f = await fixture();
    try {
      const { resourceTemplates } = await f.client.listResourceTemplates();
      expect(
        resourceTemplates.filter((entry) =>
          entry.uriTemplate.includes("/commodities"),
        ),
      ).toEqual([
        expect.objectContaining({
          name: "ledgerCommodities",
          uriTemplate: "beancount://{owner}/{name}/commodities{?time}",
        }),
      ]);
    } finally {
      await f.close();
    }
  });
});
