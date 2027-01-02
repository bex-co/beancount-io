import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import {
  BALANCE_SHEET_AS_OF_DESCRIPTION,
  OVERVIEW_AS_OF_DESCRIPTION,
} from "@/features/ledger/utils/report-summaries";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  pinnedReadToken,
  startV1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import publishedSpec from "../../../../../docs/openapi/v1.json";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type {
  BalanceSheetDataPublic,
  OverviewPublic,
  SerializableTreeNodePublic,
} from "@/foundation/fava";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/813. On January 2, with February's and March's rent entered
 * ahead, the overview said `netWorth: 13498.51`, March's, and an agent told
 * its user so; the ledger held 17,098.51. The headline is now the point that
 * holds the day the ledger service gives as now, and names that day.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const envelope = (data: unknown) => ({ data: { success: true, data } });

const SERIES = [
  { date: "2026-12-31", balance: { USD: "17098.51" } },
  // Counts through today, January 2, as the ledger service reads it.
  { date: "2027-01-31", balance: { USD: "17098.51" } },
  { date: "2027-02-28", balance: { USD: "15298.51" } },
  { date: "2027-03-31", balance: { USD: "13498.51" } },
];
const root = (account: string, usd?: string): SerializableTreeNodePublic => ({
  account,
  balance: usd === undefined ? {} : { USD: usd },
  balance_children: {},
  children: [],
  has_txns: usd !== undefined,
});
const OVERVIEW: OverviewPublic = {
  as_of: "2027-01-02",
  net_worth_data: SERIES,
  assets_data: SERIES,
  liabilities_data: [],
  income_data: [],
  expenses_data: [],
  income_interval_data: [],
  expenses_interval_data: [],
  assets_hierarchy_data: root("Assets", "13498.51"),
  liabilities_hierarchy_data: root("Liabilities"),
  income_hierarchy_data: root("Income"),
  expenses_hierarchy_data: root("Expenses"),
};
const SHEET: BalanceSheetDataPublic = {
  net_worth_data: SERIES,
  assets_data: SERIES,
  liabilities_data: [],
  equity_data: [],
  assets_hierarchy_data: root("Assets", "13498.51"),
  liabilities_hierarchy_data: root("Liabilities"),
  equity_hierarchy_data: root("Equity", "-13498.51"),
};

let rest: Awaited<ReturnType<typeof startV1TestServer>>;
let client: Client;
beforeAll(async () => {
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({
      reports: {
        getLedgerOverview: async () => envelope(OVERVIEW),
        getLedgerBalanceSheet: async () => envelope(SHEET),
        getLedgerOptions: async () => envelope({ operating_currency: ["USD"] }),
      },
    }),
  };
  const services = {
    ledgerFinance: new LedgerFinanceService(
      factory as never,
      new AuthorizationService(
        { check: jest.fn().mockResolvedValue(true) },
        jest.fn(),
      ),
    ),
  };
  rest = await startV1TestServer({ services } as unknown as AppLayers, config, {
    apiKeys: false,
  });
  rest.setIdentity(pinnedReadToken);
  const server = assembleMcpRegistry(
    { identity: pinnedReadToken, services } as unknown as McpRequestContext,
    config,
  );
  client = new Client({ name: "overview-as-of-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
});
afterAll(async () => {
  await client.close();
  await rest.close();
});

/** One report on REST, which MCP must answer alike. */
async function read(path: string) {
  const response = await fetch(
    `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
  );
  expect(response.status).toBe(200);
  const body = await response.json();
  const { contents } = await client.readResource({
    uri: `beancount://alice/main/${path}`,
  });
  expect(JSON.parse((contents[0] as { text: string }).text)).toEqual(body);
  return body;
}

describe("the overview of a ledger with rent entered ahead", () => {
  it("reads today's net worth, names the day, and keeps the months ahead", async () => {
    expect(await read("overview")).toEqual({
      asOf: "2027-01-02",
      currency: "USD",
      netWorth: 17098.51,
      series: [
        { date: "2026-12-31", netWorth: 17098.51 },
        { date: "2027-01-31", netWorth: 17098.51 },
        { date: "2027-02-28", netWorth: 15298.51 },
        { date: "2027-03-31", netWorth: 13498.51 },
      ],
    });
  });

  it("gives the day beside the full chart payload", async () => {
    expect(await read("overview?shape=fava")).toEqual(OVERVIEW);
  });

  it("differs from the balance sheet together with its day", async () => {
    expect(await read("statements/balance-sheet")).toMatchObject({
      asOf: "2027-03-31",
      netWorth: 13498.51,
    });
  });
});

describe("what the two reports say about entries dated ahead", () => {
  it.each([
    ["overview", "overview", OVERVIEW_AS_OF_DESCRIPTION],
    [
      "statements/{statement}",
      "statements/balance-sheet",
      BALANCE_SHEET_AS_OF_DESCRIPTION,
    ],
  ])("is on REST and MCP for %s", async (route, resource, description) => {
    const paths = publishedSpec.paths as Record<
      string,
      { get?: { description?: string } }
    >;
    expect(
      paths[`/api-gateway/v1/ledgers/{owner}/{name}/${route}`].get?.description,
    ).toContain(description);
    const { resourceTemplates } = await client.listResourceTemplates();
    const template = resourceTemplates.find(({ uriTemplate }) =>
      uriTemplate.startsWith(`beancount://{owner}/{name}/${resource}`),
    );
    expect(template?.description).toContain(description);
  });
});
