import "reflect-metadata";

import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import {
  startV1TestServer,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppLayers } from "@/foundation/composition";
import { UriTemplate } from "@modelcontextprotocol/sdk/shared/uriTemplate.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { ANALYSIS_READS } from "@/features/ledger/api/rest/v1/analysis-handler";
import { LedgerDataQueryResolver } from "@/features/ledger/api/resolvers/ledger-data-resolver.query";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { AuthorizationService } from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import { MCP_TOOLS } from "../mcp-tools";
import { RESOURCE_SCHEME } from "../mcp-resources";
import { ForbiddenError } from "@/shared/errors";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "../mcp-context";
import { resourceQuery } from "./resource-query";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const LEDGER = "alice/main";

/** Each method echoes its own name, so a mixed-up wiring shows as a wrong value. */
const fakeServices = () => ({
  ledgerData: {
    getDocuments: jest.fn().mockResolvedValue(["documents"]),
    getIntervalTotals: jest.fn().mockResolvedValue(["intervalTotals"]),
    // The summary path reads the operating currency beside them (w1/216).
    getIntervalTotalsForSummary: jest
      .fn()
      .mockResolvedValue({ data: [], operatingCurrencies: [], warnings: [] }),
    getAccountReport: jest.fn().mockResolvedValue(["accountReport"]),
    getAccountLastEntries: jest.fn().mockResolvedValue(["accountLastEntries"]),
    getEntriesCountPerType: jest.fn().mockResolvedValue(["entriesCount"]),
    getLedgerSize: jest.fn().mockResolvedValue({ bytes: 1, sha: "s" }),
    getPostingsPerAccount: jest.fn().mockResolvedValue(["postingsPerAccount"]),
    getPayeeTransactions: jest.fn().mockResolvedValue(["payeeTransactions"]),
    getNarrationTransactions: jest
      .fn()
      .mockResolvedValue(["narrationTransactions"]),
    getPayeeAccounts: jest.fn().mockResolvedValue(["payeeAccounts"]),
  },
  ledgerFinance: {
    getOverview: jest.fn().mockResolvedValue(["overview"]),
    getTrialBalance: jest.fn().mockResolvedValue(["trialBalance"]),
    getHoldings: jest.fn().mockResolvedValue(["holdings"]),
    getRegister: jest.fn().mockResolvedValue(["register"]),
    getCapitalGains: jest.fn().mockResolvedValue(["capitalGains"]),
    // The summary path reads the operating currency beside it (w1/216).
    getOverviewForSummary: jest.fn().mockResolvedValue({
      data: { net_worth_data: [] },
      operatingCurrencies: [],
      warnings: [],
    }),
  },
  ledgerJournal: { getContext: jest.fn().mockResolvedValue(["entryContext"]) },
  ledgerAccount: {
    getAccountDirectives: jest.fn().mockResolvedValue(["accountDirectives"]),
  },
  ledgerShell: {},
  ledgerRepo: {},
  apiKey: {},
});

function ctx(services: ReturnType<typeof fakeServices>): McpRequestContext {
  return {
    services,
    identity: {
      userId: "usr_1",
      method: "oauth",
      scopes: new Set(["ledger.read"]),
      tokenId: "tok_1",
      ledgerScope: LEDGER,
    },
    ledgerId: LEDGER,
    llmService: {},
    ledgerReceiptWorkflow: {},
  } as unknown as McpRequestContext;
}

async function connect(toolCtx: McpRequestContext) {
  const server = assembleMcpRegistry(toolCtx, config);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

/** Enough of a query to satisfy the reads that require an argument. */
const SAMPLE_QUERY: Record<string, string> = {
  account: "Expenses:Food & Drink",
  filter: "#travel + #café",
  time: "2026-01",
  interval: "month",
  conversion: "USD",
  payee: "Whole Foods",
  narration: "groceries",
  entryHash: "abc123",
  // The entry_hash alias (w23-routine/m3/t001) agrees with entryHash here: the
  // REST harness sends every schema key, and two different hashes refuse.
  // MCP omits it from entry-context's template via `mcpOmitQueryNames` (w31-routine/506).
  entry_hash: "abc123",
  accountName: "Expenses:Groceries",
  groupBy: "commodity",
  // The group_by alias (w23-routine/144) agrees with groupBy here: the harness
  // sends every schema key, and two different groupings refuse.
  group_by: "commodity",
  fromDate: "2024-01-01",
  toDate: "2024-12-31",
  // This suite's property is that both surfaces resolve through the same
  // service call, which it checks by comparing the raw result — so it asks
  // for the unprojected shape (w2/m28:t002). The summary projection has its
  // own coverage in statement-parity.
  shape: "fava",
};

const queryFor = (read: (typeof ANALYSIS_READS)[number]) =>
  Object.fromEntries(
    Object.keys(read.query.shape).map((key) => [key, SAMPLE_QUERY[key]]),
  );

const uriFor = (read: (typeof ANALYSIS_READS)[number]) => {
  const path = new UriTemplate(
    `${RESOURCE_SCHEME}://alice/main/${read.segment}${read.uriPath}`,
  ).expand(SAMPLE_QUERY);
  const query = Object.fromEntries(
    Object.entries(queryFor(read)).filter(
      ([key]) =>
        !read.uriPath.includes(`{${key}}`) &&
        !read.mcpOmitQueryNames?.includes(key),
    ),
  );
  return Object.keys(query).length ? `${path}?${resourceQuery(query)}` : path;
};

/**
 * w3-routine/m7 — the ten analysis reads on REST and MCP.
 *
 * As in m6, the property under test is that the two surfaces resolve through
 * the same service call. Each fake returns a value naming its own method, so a
 * template wired to the wrong read fails loudly instead of returning
 * plausible-looking data.
 */
describe("ledger analysis reads", () => {
  it("ports seventeen analysis reads", () => {
    expect(ANALYSIS_READS).toHaveLength(17);
  });

  // w23-routine/148: entryCount counts postings, so the shared REST/MCP
  // description says so — the bare "open and close directives" text
  // misled readers into a directive count.
  it("account-directives describes entryCount as postings", () => {
    const read = ANALYSIS_READS.find(
      (entry) => entry.segment === "account-directives",
    );
    expect(read?.description).toContain("`entryCount` counts");
    expect(read?.description).toContain("postings, not its directives");
    expect(read?.description).toContain(
      "`referenceCount` counts loaded directives",
    );
    // w0/m13: what an agent reads to learn which currencies an account takes.
    expect(read?.description).toContain(
      "`currencies` lists the currencies the account's open directive allows",
    );
    expect(read?.description).toContain("the account takes any currency");
  });

  it.each(ANALYSIS_READS)(
    "$segment resolves through the same service call on both surfaces",
    async (read) => {
      const services = fakeServices();
      const context = ctx(services);
      const rest = await startV1TestServer(
        { services } as unknown as AppLayers,
        config,
        { apiKeys: false },
      );
      rest.setIdentity(context.identity);
      const { client, close } = await connect(context);
      try {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/${read.segment}?${resourceQuery(queryFor(read))}`,
        );
        expect(response.status).toBe(200);
        const viaRest: unknown = await response.json();
        const restCalls = Object.values(services)
          .flatMap((group) => Object.values(group))
          .filter(jest.isMockFunction)
          .map((fn) => fn.mock.calls.slice());
        Object.values(services)
          .flatMap((group) => Object.values(group))
          .filter(jest.isMockFunction)
          .forEach((fn) => fn.mockClear());
        const result = await client.readResource({ uri: uriFor(read) });
        const content = result.contents[0];
        if (!("text" in content))
          throw new Error(`${read.segment} returned a blob`);
        expect(JSON.parse(String(content.text))).toEqual(viaRest);
        const mcpCalls = Object.values(services)
          .flatMap((group) => Object.values(group))
          .filter(jest.isMockFunction)
          .map((fn) => fn.mock.calls.slice());
        expect(mcpCalls).toEqual(restCalls);
      } finally {
        await close();
        await rest.close();
      }
    },
  );

  it("publishes a template carrying each read's parameters", async () => {
    const { client, close } = await connect(ctx(fakeServices()));

    const { resourceTemplates } = await client.listResourceTemplates();
    const uris = resourceTemplates.map((t) => t.uriTemplate);

    for (const read of ANALYSIS_READS) {
      const optional = Object.keys(read.query.shape).filter(
        (name) =>
          !read.uriPath.includes(`{${name}}`) &&
          !read.mcpOmitQueryNames?.includes(name),
      );
      expect(uris).toContain(
        `${RESOURCE_SCHEME}://{owner}/{name}/${read.segment}${read.uriPath}${optional.length ? `{?${optional.join(",")}}` : ""}`,
      );
    }
    await close();
  });

  it("still does not grow the tool list", async () => {
    const { client, close } = await connect(ctx(fakeServices()));
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(MCP_TOOLS.length);
    await close();
  });

  it("refuses an analysis read once access is revoked", async () => {
    const services = fakeServices();
    services.ledgerFinance.getTrialBalance.mockRejectedValue(
      new ForbiddenError("You no longer have access to this ledger"),
    );
    const { client, close } = await connect(ctx(services));

    await expect(
      client.readResource({
        uri: `${RESOURCE_SCHEME}://alice/main/trial-balance`,
      }),
    ).rejects.toThrow(/no longer have access/i);
    await close();
  });
});

/**
 * Regression: `accountName` used to be defaulted *before* `...query` was
 * spread, so a caller omitting it sent `undefined` to a service expecting a
 * string. `JSON.stringify` hides the difference, which is why this asserts the
 * argument the service actually received.
 */
describe("optional account narrowing", () => {
  it.each(["interval-totals", "account-report"])(
    "%s defaults accountName rather than passing undefined",
    async (segment) => {
      const services = fakeServices();
      const read = ANALYSIS_READS.find((r) => r.segment === segment)!;

      await read.fetch(services as never, {
        ledgerId: LEDGER,
        identity: undefined,
        query: { accountName: undefined },
      });

      const call =
        segment === "interval-totals"
          ? services.ledgerData.getIntervalTotalsForSummary
          : services.ledgerData.getAccountReport;
      expect(call).toHaveBeenCalledWith(
        expect.objectContaining({ accountName: "" }),
      );
    },
  );
});

/**
 * The parity case above proves REST and MCP call the service the *same*
 * way — these prove they pass the *right* arguments. A `fetch` that
 * dropped `groupBy` on both surfaces would still pass parity.
 */
describe("report reads wire their queries", () => {
  const read = (segment: string) =>
    ANALYSIS_READS.find((r) => r.segment === segment)!;

  it("holdings passes its filters and defaults the grouping", async () => {
    const services = fakeServices();
    await read("holdings").fetch(services as never, {
      ledgerId: LEDGER,
      identity: undefined,
      query: {
        account: "Assets:Broker",
        conversion: "EUR",
        groupBy: "commodity",
      },
    });
    expect(services.ledgerFinance.getHoldings).toHaveBeenCalledWith({
      ledgerId: LEDGER,
      identity: undefined,
      account: "Assets:Broker",
      conversion: "EUR",
      groupBy: "commodity",
    });

    await read("holdings").fetch(services as never, {
      ledgerId: LEDGER,
      identity: undefined,
      query: {},
    });
    expect(services.ledgerFinance.getHoldings).toHaveBeenLastCalledWith({
      ledgerId: LEDGER,
      identity: undefined,
      groupBy: "account",
    });
  });

  // w23-routine/144: the holdings read echoes group_by, so the shared REST/MCP
  // seam accepts it as an alias of groupBy.
  it("holdings folds the echoed group_by spelling", async () => {
    const services = fakeServices();
    await read("holdings").fetch(services as never, {
      ledgerId: LEDGER,
      identity: undefined,
      query: { group_by: "commodity" },
    });
    expect(services.ledgerFinance.getHoldings).toHaveBeenCalledWith({
      ledgerId: LEDGER,
      identity: undefined,
      groupBy: "commodity",
    });
  });

  it("holdings refuses a split grouping pair", async () => {
    const services = fakeServices();
    // The fold throws before the fetch reaches the service, so the
    // refusal is synchronous, not a rejected promise.
    expect(() =>
      read("holdings").fetch(services as never, {
        ledgerId: LEDGER,
        identity: undefined,
        query: { groupBy: "account", group_by: "commodity" },
      }),
    ).toThrow("Pass group_by or groupBy, not two different groupings.");
    expect(services.ledgerFinance.getHoldings).not.toHaveBeenCalled();
  });

  it("register passes its filters and guards a bypassed account", async () => {
    const services = fakeServices();
    await read("register").fetch(services as never, {
      ledgerId: LEDGER,
      identity: undefined,
      query: {
        account: "Assets:Bank:Checking",
        time: "2024",
        conversion: "USD",
      },
    });
    expect(services.ledgerFinance.getRegister).toHaveBeenCalledWith({
      ledgerId: LEDGER,
      identity: undefined,
      account: "Assets:Bank:Checking",
      time: "2024",
      conversion: "USD",
    });

    await read("register").fetch(services as never, {
      ledgerId: LEDGER,
      identity: undefined,
      query: { account: undefined },
    });
    expect(services.ledgerFinance.getRegister).toHaveBeenLastCalledWith(
      expect.objectContaining({ account: "" }),
    );
  });

  it("capital-gains passes its bounds and filters", async () => {
    const services = fakeServices();
    await read("capital-gains").fetch(services as never, {
      ledgerId: LEDGER,
      identity: undefined,
      query: {
        account: "Assets:Broker",
        time: "2024",
        fromDate: "2024-01-01",
        toDate: "2024-12-31",
      },
    });
    expect(services.ledgerFinance.getCapitalGains).toHaveBeenCalledWith({
      ledgerId: LEDGER,
      identity: undefined,
      account: "Assets:Broker",
      time: "2024",
      fromDate: "2024-01-01",
      toDate: "2024-12-31",
    });
  });

  it("refuses a register read without an account before reading", async () => {
    const services = fakeServices();
    const rest = await startV1TestServer(
      { services } as unknown as AppLayers,
      config,
      { apiKeys: false },
    );
    rest.setIdentity(ctx(services).identity);
    try {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/register`,
      );
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(services.ledgerFinance.getRegister).not.toHaveBeenCalled();
    } finally {
      await rest.close();
    }
  });
});

describe("report query validation", () => {
  it.each(["account=one&account=two", "owner=bob", "unknown=value"])(
    "refuses %s before reading",
    async (query) => {
      const services = fakeServices();
      const { client, close } = await connect(ctx(services));
      try {
        await expect(
          client.readResource({
            uri: `beancount://alice/main/trial-balance?${query}`,
          }),
        ).rejects.toThrow();
        expect(services.ledgerFinance.getTrialBalance).not.toHaveBeenCalled();
      } finally {
        await close();
      }
    },
  );
});

/**
 * w31-routine/142. The SDK matches a simple `{var}` as `([^/,]+)`, because RFC 6570
 * separates list values with commas, so a raw comma in a payee ended the
 * variable early, matched no template, and the catch-all answered NOT_FOUND
 * — while REST took the same comma in its query. No template here takes a
 * list, so a raw comma and `%2C` read the same value REST reads.
 */
describe("a raw comma in a resource path value (w31-routine/142)", () => {
  it.each([
    ["payee-transactions", "getPayeeTransactions", "payee", "Acme, Inc."],
    ["payee-accounts", "getPayeeAccounts", "payee", "Smith, John"],
    [
      "narration-transactions",
      "getNarrationTransactions",
      "narration",
      "Transit,pass",
    ],
  ] as const)(
    "%s reads a raw comma as %%2C and REST do",
    async (segment, method, name, value) => {
      const services = fakeServices();
      const context = ctx(services);
      const rest = await startV1TestServer(
        { services } as unknown as AppLayers,
        config,
        { apiKeys: false },
      );
      rest.setIdentity(context.identity);
      const { client, close } = await connect(context);
      const raw = value.replace(/ /g, "%20");
      try {
        const response = await fetch(
          `${rest.url}/api-gateway/v1/ledgers/alice/main/${segment}?${name}=${raw}`,
        );
        expect(response.status).toBe(200);
        const viaRest: unknown = await response.json();
        for (const path of [raw, encodeURIComponent(value)]) {
          const result = await client.readResource({
            uri: `${RESOURCE_SCHEME}://alice/main/${segment}/${path}`,
          });
          const content = result.contents[0];
          if (!("text" in content)) throw new Error("Expected JSON");
          expect(JSON.parse(content.text)).toEqual(viaRest);
        }
        const calls = services.ledgerData[method].mock.calls;
        expect(calls).toHaveLength(3);
        for (const [args] of calls) {
          expect(args).toMatchObject({ ledgerId: LEDGER, [name]: value });
        }
      } finally {
        await close();
        await rest.close();
      }
    },
  );
});

describe("account-report and interval-totals blank accountName parity (w31-routine/040, w31-routine/045)", () => {
  let resolvers: Map<unknown, object>;
  let schemaPromise: ReturnType<typeof buildSchema> | undefined;

  async function realLedgerDataFixture() {
    const check = jest.fn().mockResolvedValue(true);
    const authorization = new AuthorizationService({ check }, jest.fn());
    const authorize = jest.spyOn(authorization, "authorizeOrThrow");
    const envelope = (data: unknown) => ({ data: { success: true, data } });
    const reports = {
      getLedgerAccountReport: jest.fn().mockResolvedValue(
        envelope({
          linechart_data: [],
          interval_totals_data: [],
          account_balance_data: [],
        }),
      ),
      getLedgerIntervalTotals: jest.fn().mockResolvedValue(
        envelope([
          {
            date: "2026-01-31",
            balance: { USD: "10.00" },
            account_balances: { "Expenses:Food": { USD: "10.00" } },
          },
        ]),
      ),
      getLedgerOptions: jest
        .fn()
        .mockResolvedValue(envelope({ operating_currency: ["USD"] })),
    };
    const factory = { getPublicApiClient: async () => ({ reports }) };
    const services = {
      ledgerData: new LedgerDataService(factory as never, authorization),
    };
    resolvers = new Map<unknown, object>([
      [
        LedgerDataQueryResolver,
        new LedgerDataQueryResolver(services.ledgerData),
      ],
    ]);
    schemaPromise ??= buildSchema({
      resolvers: [LedgerDataQueryResolver],
      container: { get: (ctor) => resolvers.get(ctor) },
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
    const client = new Client({ name: "analysis-parity", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    return {
      reports,
      authorize,
      rest: (path: string) =>
        fetch(`${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`),
      mcp: async (path: string) => {
        const result = await client.readResource({
          uri: `${RESOURCE_SCHEME}://alice/main/${path}`,
        });
        const content = result.contents[0];
        if (!("text" in content)) throw new Error("Expected JSON");
        return JSON.parse(content.text);
      },
      gql: (selection: string) =>
        graphql({
          schema,
          source: `query { ${selection} }`,
          contextValue: { identity: pinnedReadToken },
        }),
      close: async () => {
        await client.close();
        await server.close();
        await rest.close();
      },
    };
  }

  it.each(["", "  ", "\t", "\n"])(
    "refuses account-report with empty or whitespace-only accountName=%j as BAD_USER_INPUT across REST, GraphQL, and MCP",
    async (blankAccountName) => {
      const f = await realLedgerDataFixture();
      try {
        const rest = await f.rest(
          `account-report?accountName=${encodeURIComponent(blankAccountName)}`,
        );
        expect(rest.status).toBe(400);
        expect(await rest.json()).toMatchObject({
          ok: false,
          error: {
            code: "BAD_USER_INPUT",
            metadata: { field: "accountName" },
          },
        });

        if (blankAccountName !== "") {
          await expect(
            f.mcp(`account-report/${encodeURIComponent(blankAccountName)}`),
          ).rejects.toMatchObject({
            code: -32602,
            data: {
              code: "BAD_USER_INPUT",
            },
          });
        }

        const gql = await f.gql(
          `getLedgerAccountReport(ledgerId: "alice/main", accountName: ${JSON.stringify(blankAccountName)}) { linechartData { date } }`,
        );
        expect(gql.data).toBeNull();
        const [error] = gql.errors ?? [];
        expect(error).toBeDefined();
        expect(formatError(error!.toJSON(), error!).extensions).toMatchObject({
          code: "BAD_USER_INPUT",
          field: "accountName",
        });

        expect(f.reports.getLedgerAccountReport).not.toHaveBeenCalled();
        expect(f.authorize).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(["  ", "\t", "\n"])(
    "refuses interval-totals with whitespace-only accountName=%j as BAD_USER_INPUT across REST, MCP (summary and fava), and GraphQL",
    async (blankAccountName) => {
      const f = await realLedgerDataFixture();
      const encoded = encodeURIComponent(blankAccountName);
      try {
        for (const query of [
          `interval-totals?accountName=${encoded}`,
          `interval-totals?shape=fava&accountName=${encoded}`,
        ]) {
          const rest = await f.rest(query);
          expect(rest.status).toBe(400);
          expect(await rest.json()).toMatchObject({
            ok: false,
            error: {
              code: "BAD_USER_INPUT",
              metadata: { field: "accountName" },
            },
          });

          await expect(f.mcp(query)).rejects.toMatchObject({
            code: -32602,
            data: {
              code: "BAD_USER_INPUT",
            },
          });
        }

        const gql = await f.gql(
          `getLedgerIntervalTotals(ledgerId: "alice/main", accountName: ${JSON.stringify(blankAccountName)}) { date }`,
        );
        expect(gql.data).toBeNull();
        const [error] = gql.errors ?? [];
        expect(error).toBeDefined();
        expect(formatError(error!.toJSON(), error!).extensions).toMatchObject({
          code: "BAD_USER_INPUT",
          field: "accountName",
        });

        expect(f.reports.getLedgerIntervalTotals).not.toHaveBeenCalled();
        expect(f.reports.getLedgerOptions).not.toHaveBeenCalled();
        expect(f.authorize).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("keeps interval-totals working with omitted or empty accountName across REST, MCP, and GraphQL", async () => {
    const f = await realLedgerDataFixture();
    try {
      const restSummaryOmitted = await f.rest("interval-totals");
      expect(restSummaryOmitted.status).toBe(200);
      const restSummaryEmpty = await f.rest("interval-totals?accountName=");
      expect(restSummaryEmpty.status).toBe(200);
      const restFavaOmitted = await f.rest("interval-totals?shape=fava");
      expect(restFavaOmitted.status).toBe(200);
      const restFavaEmpty = await f.rest(
        "interval-totals?shape=fava&accountName=",
      );
      expect(restFavaEmpty.status).toBe(200);

      const mcpSummaryOmitted = await f.mcp("interval-totals");
      expect(mcpSummaryOmitted.intervals).toHaveLength(1);
      const mcpSummaryEmpty = await f.mcp("interval-totals?accountName=");
      expect(mcpSummaryEmpty.intervals).toHaveLength(1);
      const mcpFavaOmitted = await f.mcp("interval-totals?shape=fava");
      expect(mcpFavaOmitted).toHaveLength(1);
      const mcpFavaEmpty = await f.mcp(
        "interval-totals?shape=fava&accountName=",
      );
      expect(mcpFavaEmpty).toHaveLength(1);

      const gqlEmpty = await f.gql(
        `getLedgerIntervalTotals(ledgerId: "alice/main", accountName: "") { date }`,
      );
      expect(gqlEmpty.errors).toBeUndefined();
      expect(gqlEmpty.data).toEqual({
        getLedgerIntervalTotals: [{ date: "2026-01-31" }],
      });
    } finally {
      await f.close();
    }
  });
});
