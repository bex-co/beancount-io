import { JOURNAL_KINDS } from "@/features/ledger/utils/journal-kinds";
import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpError } from "@modelcontextprotocol/sdk/types.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerJournalQueryResolver } from "@/features/ledger/api/resolvers/ledger-journal-resolver.query";
import { LedgerDataQueryResolver } from "@/features/ledger/api/resolvers/ledger-data-resolver.query";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  AuthorizationService,
  AUTHORIZATION_ACTIONS,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { FavaApiError } from "@/foundation/fava";
import { generateV1OpenAPIDocument } from "@/server/rest/openapi-registry";
import {
  startV1TestServer,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";
import { resourceQuery } from "./resource-query";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const entry = {
  date: "2026-01-02",
  narration: "café",
  postings: [{ account: "Expenses:Café", amount: "9007199254740993.12 USD" }],
};
const envelope = (data: unknown) => ({ data: { success: true, data } });
let resolvers: Map<unknown, object>;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture() {
  const check = jest.fn().mockResolvedValue(true);
  const authorization = new AuthorizationService({ check }, jest.fn());
  const authorize = jest.spyOn(authorization, "authorizeOrThrow");
  const journal = {
    getJournal: jest
      .fn()
      .mockResolvedValue(
        envelope({ total: 1, items: [entry], is_empty: false }),
      ),
    plaintextJournal: jest.fn().mockResolvedValue(
      envelope({
        content:
          '2026-01-02 * "café"\n  Expenses:Café  12.34 USD\n  Assets:Bank\n',
        total: 1,
        truncated: false,
      }),
    ),
    getAccountJournal: jest.fn().mockResolvedValue(
      envelope({
        items: [
          {
            entry,
            change: { USD: "-12.34" },
            balance: { USD: "9007199254740993.12" },
          },
        ],
        total: 1,
        account: "Assets:Bank",
        with_children: false,
      }),
    ),
  };
  const reports = {
    getLedgerSourceFiles: jest
      .fn()
      .mockResolvedValue(envelope(["main.bean", "2026/café.bean"])),
  };
  const factory = { getPublicApiClient: async () => ({ journal, reports }) };
  const services = {
    ledgerJournal: new LedgerJournalService(factory as never, authorization),
    ledgerData: new LedgerDataService(factory as never, authorization),
  };
  resolvers = new Map<unknown, object>([
    [
      LedgerJournalQueryResolver,
      new LedgerJournalQueryResolver(services.ledgerJournal),
    ],
    [LedgerDataQueryResolver, new LedgerDataQueryResolver(services.ledgerData)],
  ]);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerJournalQueryResolver, LedgerDataQueryResolver],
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
  const client = new Client({ name: "journal-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    journal,
    reports,
    check,
    authorize,
    rest: (path: string) =>
      fetch(`${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`),
    mcp: async (path: string) => {
      const result = await client.readResource({
        uri: `beancount://alice/main/${path}`,
      });
      const content = result.contents[0];
      if (!("text" in content)) throw new Error("Expected JSON");
      return JSON.parse(content.text);
    },
    tool: (args: Record<string, unknown>) =>
      client.callTool({ name: "listLedgerEntries", arguments: args }),
    listTools: () => client.listTools(),
    listResourceTemplates: () => client.listResourceTemplates(),
    gql: (source: string) =>
      graphql({
        schema,
        source: `{ ${source} }`,
        contextValue: { identity: pinnedReadToken },
      }),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const query = {
  account: "Assets:Bank",
  filter: "#travel",
  time: "2026",
  limit: 7,
  offset: 2,
  directiveTypes: ["Transaction", "Document"],
  transactionSubtypes: ["cleared", "pending"],
  documentSubtypes: ["linked"],
  customSubtypes: [],
};
const encode = (query: Record<string, unknown>) =>
  resourceQuery(
    Object.fromEntries(
      Object.entries(query).map(([key, value]) => [
        key,
        Array.isArray(value) ? JSON.stringify(value) : String(value),
      ]),
    ),
  );
const gqlInput = (query: Record<string, unknown>) =>
  Object.entries(query)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join(", ");

describe("journal adapter contracts", () => {
  it.each([false, true])(
    "preserves journal pagination and subtype filters (filtered=%s)",
    async (filtered) => {
      const f = await fixture();
      try {
        const params = filtered ? query : {};
        const path = `journal?${encode(params)}`;
        const expected = { total: 1, data: [entry], is_empty: false };
        const rest = await f.rest(path);
        expect(rest.status).toBe(200);
        expect(await rest.json()).toEqual(expected);
        expect(await f.mcp(path)).toEqual(expected);
        const gql = await f.gql(
          `getLedgerJournal(ledgerId: "alice/main", query: { ${gqlInput(params)} }) { total data is_empty }`,
        );
        expect(gql.errors).toBeUndefined();
        expect(gql.data?.getLedgerJournal).toEqual(expected);
        const expectedParams = filtered
          ? {
              account: query.account,
              filter: query.filter,
              time: query.time,
              limit: 7,
              offset: 2,
              directive_types: query.directiveTypes,
              transaction_subtypes: query.transactionSubtypes,
              document_subtypes: query.documentSubtypes,
              custom_subtypes: [],
            }
          : {
              account: undefined,
              filter: undefined,
              time: undefined,
              limit: 20,
              offset: 0,
              directive_types: undefined,
              transaction_subtypes: undefined,
              document_subtypes: undefined,
              custom_subtypes: undefined,
            };
        expect(f.journal.getJournal).toHaveBeenCalledTimes(3);
        for (const call of f.journal.getJournal.mock.calls)
          expect(call).toEqual(["alice", "main", expectedParams]);
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    {
      path: "account-journal",
      field: "getLedgerAccountJournal",
      params: { account: "Assets:Bank" },
      selection: "items { entry change balance } total account with_children",
    },
    {
      path: "plaintext-journal",
      field: "getLedgerPlaintextJournal",
      params: { account: "Assets:Bank", filter: "#travel", time: "2026" },
      selection: "content total truncated",
    },
    {
      path: "account-journal",
      field: "getLedgerAccountJournal",
      params: {
        account: "Assets:Bank",
        filter: "#travel",
        time: "2026",
        with_children: false,
        conversion: "EUR",
        limit: 7,
        offset: 2,
      },
      selection: "items { entry change balance } total account with_children",
    },
    {
      path: "account-journal",
      field: "getLedgerAccountJournal",
      params: {
        account: "Assets:Bank",
        directiveTypes: ["Transaction", "Open"],
        transactionSubtypes: ["pending"],
        documentSubtypes: ["linked"],
        customSubtypes: ["budget"],
        limit: 7,
        offset: 2,
      },
      selection: "items { entry change balance } total account with_children",
    },
  ])("preserves $field", async (entry) => {
    const f = await fixture();
    try {
      const path = `${entry.path}?${encode(entry.params)}`;
      const response = await f.rest(path);
      expect(response.status).toBe(200);
      const rest = await response.json();
      expect(await f.mcp(path)).toEqual(rest);
      const gql = await f.gql(
        `${entry.field}(ledgerId: "alice/main", query: { ${gqlInput(entry.params)} }) { ${entry.selection} }`,
      );
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.[entry.field]).toEqual(rest);
      const method =
        entry.path === "plaintext-journal"
          ? f.journal.plaintextJournal
          : f.journal.getAccountJournal;
      expect(method).toHaveBeenCalledTimes(3);
      for (const [index, call] of method.mock.calls.entries())
        expect(call).toEqual([
          "alice",
          "main",
          entry.path === "account-journal"
            ? {
                filter: undefined,
                time: undefined,
                limit: 20,
                offset: 0,
                // The ledger's option decides (w31-routine/426).
                with_children: undefined,
                conversion: "at_cost",
                directive_types: undefined,
                transaction_subtypes: undefined,
                document_subtypes: undefined,
                custom_subtypes: undefined,
                ...Object.fromEntries(
                  Object.entries(entry.params).flatMap(([key, value]) => {
                    if (key === "directiveTypes")
                      return [["directive_types", value]];
                    if (key === "transactionSubtypes")
                      return [["transaction_subtypes", value]];
                    if (key === "documentSubtypes")
                      return [["document_subtypes", value]];
                    if (key === "customSubtypes")
                      return [["custom_subtypes", value]];
                    return [[key, value]];
                  }),
                ),
              }
            : // MCP, the second call, pages the export by default (w23-routine/044).
              { ...entry.params, ...(index === 1 && { limit: 200 }) },
        ]);
    } finally {
      await f.close();
    }
  });

  // w23-routine/044: one read returned the whole ledger's text; MCP now pages it by
  // default while REST and GraphQL keep the whole export the dashboard reads.
  it("pages the plaintext export on request on every surface", async () => {
    const f = await fixture();
    try {
      const rest = await (
        await f.rest("plaintext-journal?limit=2&offset=2")
      ).json();
      expect(rest).toMatchObject({ total: 1, truncated: false });
      expect(await f.mcp("plaintext-journal?limit=2&offset=2")).toEqual(rest);
      const gql = await f.gql(
        'getLedgerPlaintextJournal(ledgerId: "alice/main", query: { limit: 2, offset: 2 }) { content total truncated }',
      );
      expect(gql.data?.getLedgerPlaintextJournal).toEqual(rest);
      for (const [, , query] of f.journal.plaintextJournal.mock.calls)
        expect(query).toMatchObject({ limit: 2, offset: 2 });
    } finally {
      await f.close();
    }
  });

  it("refuses a plaintext page above 1000 entries on every surface", async () => {
    const f = await fixture();
    try {
      expect((await f.rest("plaintext-journal?limit=1001")).status).toBe(400);
      await expect(f.mcp("plaintext-journal?limit=1001")).rejects.toThrow();
      const gql = await f.gql(
        'getLedgerPlaintextJournal(ledgerId: "alice/main", query: { limit: 1001 }) { content }',
      );
      expect(gql.errors?.[0]?.message).toContain(
        "limit must be an integer from 1 to 1000",
      );
      expect(f.journal.plaintextJournal).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w23-routine/099: a resource-param refusal points at the template catalog,
  // not tools/list — there is no tool on a resource read.
  it("points a resource-param refusal at the template catalog", async () => {
    const f = await fixture();
    try {
      const error = await f
        .mcp("journal?limit=0")
        .then(() => undefined)
        .catch((caught: unknown) => caught as McpError);
      expect(error?.data).toMatchObject({
        code: "BAD_USER_INPUT",
        message: expect.stringContaining("limit"),
      });
      const hint = (error?.data as { hint: string }).hint;
      expect(hint).toContain("resources/templates/list");
      expect(hint).toContain("`ledgerJournal`");
      expect(hint).not.toContain("tools/list");
      expect(f.journal.getJournal).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w23-routine/m10/t002: the filter twin reaches the ledger filter on every
  // surface — filterAccount on REST/MCP, filter_account on GraphQL.
  it("accepts the filter twin on every surface", async () => {
    const f = await fixture();
    try {
      const rest = await f.rest(
        "account-journal?account=Assets:Bank&filterAccount=Assets:Cash",
      );
      expect(rest.status).toBe(200);
      const body = await rest.json();
      expect(
        await f.mcp(
          "account-journal?account=Assets:Bank&filterAccount=Assets:Cash",
        ),
      ).toEqual(body);
      const gql = await f.gql(
        'getLedgerAccountJournal(ledgerId: "alice/main", query: { account: "Assets:Bank", filter_account: "Assets:Cash" }) { items { entry change balance } total account with_children }',
      );
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getLedgerAccountJournal).toEqual(body);
      expect(f.journal.getAccountJournal).toHaveBeenCalledTimes(3);
      for (const call of f.journal.getAccountJournal.mock.calls)
        expect(call[2]).toMatchObject({ filter_account: "Assets:Cash" });
    } finally {
      await f.close();
    }
  });

  it("refuses two different filters on every surface", async () => {
    const f = await fixture();
    try {
      expect(
        (
          await f.rest(
            "account-journal?account=Assets:Bank&filter_account=Assets:Cash&filterAccount=Expenses:Food",
          )
        ).status,
      ).toBe(400);
      await expect(
        f.mcp(
          "account-journal?account=Assets:Bank&filter_account=Assets:Cash&filterAccount=Expenses:Food",
        ),
      ).rejects.toThrow(/two different accounts/);
      const gql = await f.gql(
        'getLedgerAccountJournal(ledgerId: "alice/main", query: { account: "Assets:Bank", filter_account: "Assets:Cash", filterAccount: "Expenses:Food" }) { total }',
      );
      expect(gql.errors?.[0]?.message).toContain("two different accounts");
      expect(f.journal.getAccountJournal).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w23-routine/m10/t003: the withChildren twin — the twin spelling on all
  // three surfaces — excludes children everywhere.
  it("accepts the withChildren twin on every surface", async () => {
    const f = await fixture();
    try {
      const rest = await f.rest(
        "account-journal?account=Assets:Bank&withChildren=false",
      );
      expect(rest.status).toBe(200);
      const body = await rest.json();
      expect(
        await f.mcp("account-journal?account=Assets:Bank&withChildren=false"),
      ).toEqual(body);
      const gql = await f.gql(
        'getLedgerAccountJournal(ledgerId: "alice/main", query: { account: "Assets:Bank", withChildren: false }) { items { entry change balance } total account with_children }',
      );
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getLedgerAccountJournal).toEqual(body);
      expect(f.journal.getAccountJournal).toHaveBeenCalledTimes(3);
      for (const call of f.journal.getAccountJournal.mock.calls)
        expect(call[2]).toMatchObject({ with_children: false });
    } finally {
      await f.close();
    }
  });

  it("refuses one true and one false children param on every surface", async () => {
    const f = await fixture();
    try {
      expect(
        (
          await f.rest(
            "account-journal?account=Assets:Bank&with_children=true&withChildren=false",
          )
        ).status,
      ).toBe(400);
      await expect(
        f.mcp(
          "account-journal?account=Assets:Bank&with_children=true&withChildren=false",
        ),
      ).rejects.toThrow(/with_children.*withChildren/);
      const gql = await f.gql(
        'getLedgerAccountJournal(ledgerId: "alice/main", query: { account: "Assets:Bank", with_children: true, withChildren: false }) { total }',
      );
      expect(gql.errors?.[0]?.message).toContain("with_children");
      expect(f.journal.getAccountJournal).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w23-routine/m10/t007: agreement is not a conflict — both spellings set to
  // the same filter reach the ledger filter on every surface.
  it("accepts both filter spellings when they agree", async () => {
    const f = await fixture();
    try {
      const rest = await f.rest(
        "account-journal?account=Assets:Bank&filter_account=Assets:Cash&filterAccount=Assets:Cash",
      );
      expect(rest.status).toBe(200);
      await f.mcp(
        "account-journal?account=Assets:Bank&filter_account=Assets:Cash&filterAccount=Assets:Cash",
      );
      const gql = await f.gql(
        'getLedgerAccountJournal(ledgerId: "alice/main", query: { account: "Assets:Bank", filter_account: "Assets:Cash", filterAccount: "Assets:Cash" }) { total }',
      );
      expect(gql.errors).toBeUndefined();
      expect(f.journal.getAccountJournal).toHaveBeenCalledTimes(3);
      for (const call of f.journal.getAccountJournal.mock.calls)
        expect(call[2]).toMatchObject({ filter_account: "Assets:Cash" });
    } finally {
      await f.close();
    }
  });

  it("accepts both children spellings when they agree", async () => {
    const f = await fixture();
    try {
      const rest = await f.rest(
        "account-journal?account=Assets:Bank&with_children=false&withChildren=false",
      );
      expect(rest.status).toBe(200);
      await f.mcp(
        "account-journal?account=Assets:Bank&with_children=false&withChildren=false",
      );
      const gql = await f.gql(
        'getLedgerAccountJournal(ledgerId: "alice/main", query: { account: "Assets:Bank", with_children: false, withChildren: false }) { total }',
      );
      expect(gql.errors).toBeUndefined();
      expect(f.journal.getAccountJournal).toHaveBeenCalledTimes(3);
      for (const call of f.journal.getAccountJournal.mock.calls)
        expect(call[2]).toMatchObject({ with_children: false });
    } finally {
      await f.close();
    }
  });

  it("leaves both params missing on every surface", async () => {
    const f = await fixture();
    try {
      const rest = await f.rest("account-journal?account=Assets:Bank");
      expect(rest.status).toBe(200);
      const body = await rest.json();
      // The ledger's applied value (its option, false in the fixture) is
      // what every surface echoes.
      expect(body.with_children).toBe(false);
      expect(await f.mcp("account-journal?account=Assets:Bank")).toEqual(body);
      const gql = await f.gql(
        'getLedgerAccountJournal(ledgerId: "alice/main", query: { account: "Assets:Bank" }) { items { entry change balance } total account with_children }',
      );
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getLedgerAccountJournal).toEqual(body);
      expect(f.journal.getAccountJournal).toHaveBeenCalledTimes(3);
      for (const call of f.journal.getAccountJournal.mock.calls) {
        // The adapters and the service pass the params through missing, so
        // the ledger's own account-journal-include-children option decides
        // (w31-routine/426).
        expect(call[2].filter_account).toBeUndefined();
        expect(call[2].with_children).toBeUndefined();
      }
    } finally {
      await f.close();
    }
  });

  it("reads source files using the canonical file action", async () => {
    const f = await fixture();
    try {
      const expected = ["main.bean", "2026/café.bean"];
      expect(await (await f.rest("source-files")).json()).toEqual(expected);
      expect(await f.mcp("source-files")).toEqual(expected);
      const gql = await f.gql('getLedgerSourceFiles(ledgerId: "alice/main")');
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getLedgerSourceFiles).toEqual(expected);
      expect(f.authorize).toHaveBeenCalledTimes(3);
      for (const [input] of f.authorize.mock.calls)
        expect(input.action).toBe(AUTHORIZATION_ACTIONS.LEDGER_FILES_READ);
    } finally {
      await f.close();
    }
  });

  it("rejects malformed subtype JSON and missing account before reading", async () => {
    const f = await fixture();
    try {
      for (const path of [
        "journal?directiveTypes=broken",
        "journal?directiveTypes=%7B%7D",
        "account-journal",
      ]) {
        expect((await f.rest(path)).status).toBe(400);
        await expect(f.mcp(path)).rejects.toThrow();
      }
      expect(f.journal.getJournal).not.toHaveBeenCalled();
      expect(f.journal.getAccountJournal).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  // w31-routine/036: empty or whitespace-only account must be refused as BAD_USER_INPUT
  // across REST, GraphQL, and MCP before authorization or any ledger call.
  it.each(["", "  ", "\t", "\n"])(
    "refuses account-journal with empty or whitespace-only account=%j as BAD_USER_INPUT across REST, GraphQL, and MCP",
    async (blankAccount) => {
      const f = await fixture();
      const path = `account-journal?account=${encodeURIComponent(blankAccount)}`;
      try {
        const rest = await f.rest(path);
        expect(rest.status).toBe(400);
        expect(await rest.json()).toMatchObject({
          ok: false,
          error: {
            code: "BAD_USER_INPUT",
            metadata: { field: "account" },
          },
        });
        await expect(f.mcp(path)).rejects.toMatchObject({
          code: -32602,
          data: {
            code: "BAD_USER_INPUT",
          },
        });
        const gql = await f.gql(
          `getLedgerAccountJournal(ledgerId: "alice/main", query: { account: ${JSON.stringify(blankAccount)} }) { total }`,
        );
        expect(gql.data).toBeNull();
        const [error] = gql.errors ?? [];
        expect(error).toBeDefined();
        expect(formatError(error!.toJSON(), error!).extensions).toMatchObject({
          code: "BAD_USER_INPUT",
          field: "account",
        });
        expect(f.journal.getAccountJournal).not.toHaveBeenCalled();
        expect(f.authorize).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

describe("journal access revocation", () => {
  it.each([
    ["journal", 'getLedgerJournal(ledgerId: "alice/main") { total }'],
    [
      "plaintext-journal",
      'getLedgerPlaintextJournal(ledgerId: "alice/main") { content }',
    ],
    [
      "account-journal?account=Assets%3ABank",
      'getLedgerAccountJournal(ledgerId: "alice/main", query: { account: "Assets:Bank" }) { total }',
    ],
    ["source-files", 'getLedgerSourceFiles(ledgerId: "alice/main")'],
  ])("refuses %s before reading", async (path, query) => {
    const f = await fixture();
    f.check.mockResolvedValue(false);
    try {
      expect((await f.rest(path)).status).toBe(404);
      await expect(f.mcp(path)).rejects.toThrow();
      expect((await f.gql(query)).errors).toHaveLength(1);
      for (const method of [
        ...Object.values(f.journal),
        ...Object.values(f.reports),
      ])
        expect(method).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

/**
 * w6/007. GraphQL published journal pagination as unconstrained `Number`s and
 * the ledger pages with `slice(offset, offset + limit)`: `limit: -1` returned
 * every entry but the last, `1.5` truncated, `0` answered an empty page, and
 * `offset: -1` read from the end. REST and MCP already refused these in their
 * schemas. Every surface now refuses them before reading — with its own
 * envelope — and passes every valid page through unchanged.
 */
describe("journal pagination contract", () => {
  const reads = [
    {
      name: "journal",
      call: "getJournal" as const,
      base: {},
      gql: (input: string) =>
        `getLedgerJournal(ledgerId: "alice/main", query: { ${input} }) { total }`,
    },
    {
      name: "account-journal",
      call: "getAccountJournal" as const,
      base: { account: "Assets:Bank" },
      gql: (input: string) =>
        `getLedgerAccountJournal(ledgerId: "alice/main", query: { ${input} }) { total }`,
    },
  ];
  const invalid = [
    { page: { limit: -1 }, field: "limit" },
    { page: { limit: 1.5 }, field: "limit" },
    { page: { limit: 0 }, field: "limit" },
    { page: { limit: 1001 }, field: "limit" },
    { page: { offset: -1 }, field: "offset" },
    { page: { offset: 0.5 }, field: "offset" },
    { page: { limit: 2, offset: -1 }, field: "offset" },
  ];

  it.each(
    reads.flatMap((read) => invalid.map((cases) => ({ ...read, ...cases }))),
  )(
    "refuses $name page $page on every surface before reading",
    async (read) => {
      const f = await fixture();
      try {
        const params = { ...read.base, ...read.page };
        const path = `${read.name}?${encode(params)}`;
        const rest = await f.rest(path);
        expect(rest.status).toBe(400);
        expect((await rest.json()).error.code).toBe("VALIDATION_FAILED");
        await expect(f.mcp(path)).rejects.toMatchObject({
          data: { code: "BAD_USER_INPUT" },
        });
        const gql = await f.gql(read.gql(gqlInput(params)));
        const error = gql.errors?.[0];
        expect(error).toBeDefined();
        expect(formatError(error!.toJSON(), error!).extensions).toMatchObject({
          code: "BAD_USER_INPUT",
          field: read.field,
        });
        expect(f.journal[read.call]).not.toHaveBeenCalled();
        expect(f.authorize).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(
    reads.flatMap((read) =>
      [
        { page: {}, sent: { limit: 20, offset: 0 } },
        { page: { limit: 1, offset: 0 }, sent: { limit: 1, offset: 0 } },
        { page: { limit: 1000 }, sent: { limit: 1000, offset: 0 } },
        // Past the end is a valid, empty page — not an error.
        { page: { limit: 2, offset: 50 }, sent: { limit: 2, offset: 50 } },
      ].map((cases) => ({ ...read, ...cases })),
    ),
  )("passes $name page $page through as $sent", async (read) => {
    const f = await fixture();
    try {
      const params = { ...read.base, ...read.page };
      const path = `${read.name}?${encode(params)}`;
      expect((await f.rest(path)).status).toBe(200);
      await f.mcp(path);
      const gql = await f.gql(read.gql(gqlInput(params) || 'filter: ""'));
      expect(gql.errors).toBeUndefined();
      expect(f.journal[read.call]).toHaveBeenCalledTimes(3);
      for (const [, , sent] of f.journal[read.call].mock.calls)
        expect(sent).toMatchObject(read.sent);
    } finally {
      await f.close();
    }
  });
});

/**
 * w6/008. `listLedgerEntries` is the journal verb's tool binding, so a host
 * that never reads resources can find an entry's hash. It answers exactly
 * what REST `journal` and GraphQL `getLedgerJournal` answer for the same
 * query, through the same service call.
 */
describe("listLedgerEntries tool", () => {
  const toolQuery = {
    account: "Assets:Bank",
    filter: "#travel",
    time: "2026",
    directiveTypes: ["Transaction"],
    limit: 7,
    offset: 2,
  };

  it("returns the journal REST and GraphQL return for the same query", async () => {
    const f = await fixture();
    try {
      const tool = await f.tool(toolQuery);
      expect(tool.isError).toBeFalsy();
      const result = (tool.structuredContent as { result: unknown }).result;
      const rest = await (await f.rest(`journal?${encode(toolQuery)}`)).json();
      const gql = await f.gql(
        `getLedgerJournal(ledgerId: "alice/main", query: { ${gqlInput(toolQuery)} }) { total data is_empty }`,
      );
      expect(result).toEqual(rest);
      expect(gql.data?.getLedgerJournal).toEqual(rest);
      expect(result).toEqual({ total: 1, data: [entry], is_empty: false });
      expect(f.journal.getJournal).toHaveBeenCalledTimes(3);
      const [first, ...others] = f.journal.getJournal.mock.calls;
      for (const call of others) expect(call).toEqual(first);
      expect(f.authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
        }),
      );
    } finally {
      await f.close();
    }
  });

  it("reports an empty match as an empty page, not an error", async () => {
    const f = await fixture();
    f.journal.getJournal.mockResolvedValue(
      envelope({ total: 0, items: [], is_empty: true }),
    );
    try {
      const tool = await f.tool({ filter: "payee:nobody" });
      expect(tool.isError).toBeFalsy();
      expect((tool.structuredContent as { result: unknown }).result).toEqual({
        total: 0,
        data: [],
        is_empty: true,
      });
    } finally {
      await f.close();
    }
  });

  // w31-routine/628: 1,000 transactions of the demo ledger were a 640 KB tool
  // result, and 200 with source 205 KB, past a host's tool-result limit, so
  // the host cut it before the agent read `page.hasMore`. REST, GraphQL and
  // the journal resource keep the whole page.
  it.each([
    { name: "a wide page", page: { limit: 1000 }, source: false },
    {
      name: "a page with source",
      page: { limit: 200, include_source: true },
      source: true,
    },
  ])("stops $name at 100 KB on the tool only", async ({ page, source }) => {
    const f = await fixture();
    const items = Array.from({ length: page.limit }, (_, i) => ({
      ...entry,
      narration: `${String(i).padStart(4, "0")} ${"x".repeat(source ? 200 : 480)}`,
      ...(source && {
        source: {
          path: "2026/café.bean",
          lineno: 3 + i * 4,
          text: `2026-01-02 * "${i}"\n  Expenses:Café  12.34 USD\n  Assets:Bank${" ".repeat(600)}`,
          sha256sum: "a".repeat(64),
        },
      }),
    }));
    f.journal.getJournal.mockResolvedValue(
      envelope({ total: 2053, items, is_empty: false }),
    );
    try {
      const path = `journal?${encode(page)}`;
      const rest = await (await f.rest(path)).json();
      expect(rest.data).toHaveLength(page.limit);
      expect(Buffer.byteLength(JSON.stringify(rest))).toBeGreaterThan(140_000);
      expect(await f.mcp(path)).toEqual(rest);
      const gql = await f.gql(
        `getLedgerJournal(ledgerId: "alice/main", query: { ${gqlInput(page)} }) { total data is_empty }`,
      );
      expect(gql.data?.getLedgerJournal).toEqual(rest);

      const tool = await f.tool(page);
      const { result, page: signal } = tool.structuredContent as {
        result: { data: unknown[] };
        page: Record<string, unknown>;
      };
      const kept = result.data.length;
      expect(kept).toBeGreaterThan(0);
      expect(kept).toBeLessThan(page.limit);
      expect(result).toEqual({ ...rest, data: rest.data.slice(0, kept) });
      expect(signal).toEqual({
        returned: kept,
        limit: page.limit,
        offset: 0,
        total: 2053,
        hasMore: true,
        nextOffset: kept,
      });
      const [block] = tool.content as { type: "text"; text: string }[];
      const [lead, last] = block.text.split("\n");
      expect(lead).toBe(
        `2053 entries (showing 1–${kept}, cut at 100 KB; next offset ${kept})`,
      );
      expect(JSON.parse(last)).toEqual(tool.structuredContent);
      expect(Buffer.byteLength(last)).toBeLessThanOrEqual(100_000);
    } finally {
      await f.close();
    }
  });

  it.each([{ limit: -1 }, { limit: 1.5 }, { limit: 1001 }, { offset: -1 }])(
    "refuses page %p before reading",
    async (page) => {
      const f = await fixture();
      try {
        const tool = await f.tool(page);
        expect(tool.isError).toBe(true);
        expect(f.journal.getJournal).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w23-routine/m2/t004. Every `filter` form the shared description and `docs/mcp.md`
 * document reaches the journal service byte-identical from all four surfaces
 * (MCP tool, REST, MCP resource, GraphQL). What each form *matches* is proven
 * by the ledger evaluator's own tests; here only the pass-through is in scope.
 */
describe("documented filter examples", () => {
  it.each([
    "#travel",
    "^receipt",
    "Salary",
    '"Salary"',
    "account:Checking",
    'account:"Assets:Bank:Checking"',
    "tag:trip",
    "link:receipt",
    "payee:Store",
    "narration:ramen",
    'date:"2026"',
    "amount>100",
    ">100",
    "any(account:Expenses)",
    "all(account:Assets)",
    "-#travel",
    "#a,#b",
    "(#a #b)",
  ])("passes %p through every surface untouched", async (filter) => {
    const f = await fixture();
    try {
      f.journal.getJournal.mockClear();
      const params = { filter };
      const path = `journal?${encode(params)}`;
      const tool = await f.tool(params);
      expect(tool.isError).toBeFalsy();
      const rest = await f.rest(path);
      expect(rest.status).toBe(200);
      await f.mcp(path);
      const gql = await f.gql(
        `getLedgerJournal(ledgerId: "alice/main", query: { ${gqlInput(params)} }) { total data is_empty }`,
      );
      expect(gql.errors).toBeUndefined();
      expect(f.journal.getJournal).toHaveBeenCalledTimes(4);
      for (const call of f.journal.getJournal.mock.calls) {
        expect(call[2]).toMatchObject({ filter });
      }
      const [first, ...others] = f.journal.getJournal.mock.calls;
      for (const call of others) expect(call).toEqual(first);
    } finally {
      await f.close();
    }
  });
});

/**
 * w31-routine/349. A resource URI read its query as form encoding, so `time=month+1`,
 * the form every `time` template description offers, reached the ledger as
 * `month 1`, and a filter regex `.+` as `. `, which matched nothing. Read as
 * RFC 3986, a raw `+` is a plus: the resource reads what the tool's JSON
 * argument, REST's `%2B` and GraphQL's string carry.
 */
describe("a `+` in a resource URI", () => {
  it.each([
    ["time", "month+1"],
    ["filter", 'payee:"ACME.+"'],
  ])("reads %s=%s as the tool, REST and GraphQL do", async (name, value) => {
    const f = await fixture();
    try {
      const params = { [name]: value };
      const tool = await f.tool(params);
      expect(tool.isError).toBeFalsy();
      const rest = await f.rest(`journal?${encode(params)}`);
      expect(rest.status).toBe(200);
      // As an agent writes it by hand, and as RFC 6570 expansion writes it.
      await f.mcp(`journal?${name}=${value}`);
      await f.mcp(`journal?${encode(params)}`);
      const gql = await f.gql(
        `getLedgerJournal(ledgerId: "alice/main", query: { ${gqlInput(params)} }) { total }`,
      );
      expect(gql.errors).toBeUndefined();
      expect(f.journal.getJournal).toHaveBeenCalledTimes(5);
      const [first, ...others] = f.journal.getJournal.mock.calls;
      expect(first[2]).toMatchObject(params);
      for (const call of others) expect(call).toEqual(first);
    } finally {
      await f.close();
    }
  });
});

/**
 * w31-routine/180. A filter word or value is Fava's case-insensitive regular
 * expression, so a card processor's payee as an import writes it,
 * `SQ *COFFEE`, matched nothing when quoted as written, and the description
 * said "there are no escape sequences". Every surface publishes the rule and
 * the escape; the ledger evaluator's tests prove the example matches.
 */
describe("the published filter description", () => {
  const RULE =
    "Words and values are case-insensitive regular expressions that match a substring";
  const ESCAPE =
    'a backslash makes `. * + ? ( ) [ ] { } | ^ $ \\` literal (`payee:"SQ \\*COFFEE"`)';

  it("publishes regex and source location rules on every surface", async () => {
    const f = await fixture();
    try {
      const described: Record<string, unknown> = {};
      const { tools } = await f.listTools();
      const tool = tools.find((entry) => entry.name === "listLedgerEntries");
      const properties = tool?.inputSchema.properties as
        | Record<string, { description?: string }>
        | undefined;
      described["MCP listLedgerEntries"] = properties?.filter?.description;

      const paths = generateV1OpenAPIDocument().paths ?? {};
      for (const read of ["journal", "plaintext-journal", "account-journal"]) {
        const parameters = paths[
          `/api-gateway/v1/ledgers/{owner}/{name}/${read}`
        ]?.get?.parameters as
          | Array<{ name?: string; description?: string }>
          | undefined;
        described[`REST GET …/${read}`] = parameters?.find(
          (parameter) => parameter.name === "filter",
        )?.description;
      }

      for (const input of [
        "JournalQueryInput",
        "PlaintextJournalQueryInput",
        "AccountJournalQueryInput",
      ]) {
        const gql = await f.gql(
          `__type(name: "${input}") { inputFields { name description } }`,
        );
        expect(gql.errors).toBeUndefined();
        const fields = (
          gql.data?.__type as {
            inputFields: Array<{ name: string; description: string | null }>;
          }
        ).inputFields;
        described[`GraphQL ${input}`] = fields.find(
          (field) => field.name === "filter",
        )?.description;
      }

      for (const [surface, description] of Object.entries(described)) {
        expect([surface, description]).toEqual([
          surface,
          expect.stringContaining(RULE),
        ]);
        expect([surface, description]).toEqual([
          surface,
          expect.stringContaining(ESCAPE),
        ]);
        expect([surface, description]).toEqual([
          surface,
          expect.stringContaining(
            "Source filenames are ledger-relative. Line numbers start at 1 and match as text.",
          ),
        ]);
        expect([surface, description]).toEqual([
          surface,
          expect.stringContaining('`any(lineno:"^12")`'),
        ]);
        expect([surface, description]).toEqual([
          surface,
          expect.not.stringContaining("no escape sequences"),
        ]);
      }
    } finally {
      await f.close();
    }
  });
});

/**
 * w31-routine/426. A missing `with_children` is the ledger's
 * `account-journal-include-children` option, not `true`; every surface says
 * so where it describes the param (MCP templates have no per-param
 * descriptions, so the template's own description carries it).
 */
describe("the published with_children default", () => {
  it("names the ledger's option on every surface", async () => {
    const f = await fixture();
    try {
      const described: Record<string, unknown> = {};
      const { resourceTemplates } = await f.listResourceTemplates();
      described["MCP ledgerAccountJournal"] = resourceTemplates.find(
        (template) => template.name === "ledgerAccountJournal",
      )?.description;

      const parameters = generateV1OpenAPIDocument().paths?.[
        "/api-gateway/v1/ledgers/{owner}/{name}/account-journal"
      ]?.get?.parameters as
        | Array<{ name?: string; description?: string }>
        | undefined;
      described["REST GET …/account-journal"] = parameters?.find(
        (parameter) => parameter.name === "with_children",
      )?.description;

      const gql = await f.gql(
        '__type(name: "AccountJournalQueryInput") { inputFields { name description } }',
      );
      expect(gql.errors).toBeUndefined();
      described["GraphQL AccountJournalQueryInput"] = (
        gql.data?.__type as {
          inputFields: Array<{ name: string; description: string | null }>;
        }
      ).inputFields.find(
        (field) => field.name === "with_children",
      )?.description;

      for (const [surface, description] of Object.entries(described))
        expect([surface, description]).toEqual([
          surface,
          expect.stringContaining(
            "Omitted, the ledger's `account-journal-include-children` Fava option decides",
          ),
        ]);
    } finally {
      await f.close();
    }
  });
});

/**
 * w23-routine/006. The ledger service filters kinds by exact match, so the lowercase
 * spelling `addLedgerEntries` takes — `"transaction"` — and any typo came back
 * as an empty success. Every surface now matches case-insensitively and
 * refuses an unknown kind before authorization or ledger work.
 */
describe("journal directive kinds", () => {
  const loose = {
    directiveTypes: ["transaction", "OPEN"],
    transactionSubtypes: ["Cleared"],
    documentSubtypes: ["LINKED"],
    customSubtypes: ["Budget"],
  };
  const canonical = {
    directive_types: ["Transaction", "Open"],
    transaction_subtypes: ["cleared"],
    document_subtypes: ["linked"],
    custom_subtypes: ["budget"],
  };

  it("forwards any spelling of a kind as the ledger's own, on every surface", async () => {
    const f = await fixture();
    try {
      const path = `journal?${encode(loose)}`;
      expect((await f.rest(path)).status).toBe(200);
      await f.mcp(path);
      // The tool takes the same kinds and subtypes as its siblings (w23-routine/202).
      const tool = await f.tool(loose);
      expect(tool.isError).toBeFalsy();
      const gql = await f.gql(
        `getLedgerJournal(ledgerId: "alice/main", query: { ${gqlInput(loose)} }) { total }`,
      );
      expect(gql.errors).toBeUndefined();
      const forwarded = f.journal.getJournal.mock.calls.map(
        ([, , params]) => params,
      );
      expect(forwarded).toHaveLength(4);
      for (const params of forwarded) expect(params).toMatchObject(canonical);

      const accountPath = `account-journal?${encode({ account: "Assets:Bank", ...loose })}`;
      expect((await f.rest(accountPath)).status).toBe(200);
      await f.mcp(accountPath);
      const accountGql = await f.gql(
        `getLedgerAccountJournal(ledgerId: "alice/main", query: { account: "Assets:Bank", ${gqlInput(loose)} }) { total }`,
      );
      expect(accountGql.errors).toBeUndefined();
      for (const [, , params] of f.journal.getAccountJournal.mock.calls)
        expect(params).toMatchObject(canonical);
      expect(f.journal.getAccountJournal).toHaveBeenCalledTimes(3);
    } finally {
      await f.close();
    }
  });

  // w31-routine/145: a stored query is its own kind, as the entries count counts it;
  // `["Query"]` was refused and `["Custom"]` returned the query.
  it("selects stored queries as Query on every surface, as the ledger lists them", async () => {
    const f = await fixture();
    const stored = {
      entry_hash: "1cae7d05cef116802e983623232a401d",
      directive_type: "Query",
      date: "2026-01-05",
      meta: null,
      name: "qa-q",
      query_string: "SELECT account WHERE account ~ 'Cash'",
    };
    f.journal.getJournal.mockResolvedValue(
      envelope({ total: 1, items: [stored], is_empty: false }),
    );
    try {
      const selection = { directiveTypes: ["query"] };
      const expected = { total: 1, data: [stored], is_empty: false };
      const path = `journal?${encode(selection)}`;
      const rest = await f.rest(path);
      expect(rest.status).toBe(200);
      expect(await rest.json()).toEqual(expected);
      expect(await f.mcp(path)).toEqual(expected);
      const tool = await f.tool(selection);
      expect(tool.isError).toBeFalsy();
      expect((tool.structuredContent as { result: unknown }).result).toEqual(
        expected,
      );
      const gql = await f.gql(
        `getLedgerJournal(ledgerId: "alice/main", query: { ${gqlInput(selection)} }) { total data is_empty }`,
      );
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getLedgerJournal).toEqual(expected);
      const forwarded = f.journal.getJournal.mock.calls.map(
        ([, , params]) => params,
      );
      expect(forwarded).toHaveLength(4);
      for (const params of forwarded)
        expect(params).toMatchObject({ directive_types: ["Query"] });
    } finally {
      await f.close();
    }
  });

  it.each([
    { directiveTypes: ["Txn"], field: "directiveTypes" },
    { directiveTypes: ["Transaction", "Nope"], field: "directiveTypes" },
    { transactionSubtypes: ["settled"], field: "transactionSubtypes" },
    { documentSubtypes: ["attached"], field: "documentSubtypes" },
    { customSubtypes: ["forecast"], field: "customSubtypes" },
  ])(
    "refuses an unknown $field value as BAD_USER_INPUT before reading",
    async ({ field, ...params }) => {
      const f = await fixture();
      try {
        for (const read of ["journal", "account-journal"]) {
          const path = `${read}?${encode({ account: "Assets:Bank", ...params })}`;
          const rest = await f.rest(path);
          expect(rest.status).toBe(400);
          expect((await rest.json()).error).toMatchObject({
            code: "BAD_USER_INPUT",
          });
          await expect(f.mcp(path)).rejects.toMatchObject({
            data: { code: "BAD_USER_INPUT" },
          });
        }
        const gql = await f.gql(
          `getLedgerJournal(ledgerId: "alice/main", query: { ${gqlInput(params)} }) { total }`,
        );
        const error = gql.errors?.[0];
        expect(error).toBeDefined();
        expect(formatError(error!.toJSON(), error!).extensions).toMatchObject({
          code: "BAD_USER_INPUT",
          field,
        });
        const tool = await f.tool(params);
        expect(tool.isError).toBe(true);
        expect(JSON.stringify(tool.content)).toContain("BAD_USER_INPUT");
        expect(f.journal.getJournal).not.toHaveBeenCalled();
        expect(f.journal.getAccountJournal).not.toHaveBeenCalled();
        expect(f.authorize).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("keeps an empty list as an empty filter", async () => {
    const f = await fixture();
    try {
      expect(
        (await f.rest(`journal?${encode({ directiveTypes: [] })}`)).status,
      ).toBe(200);
      expect(f.journal.getJournal.mock.calls[0]![2]).toMatchObject({
        directive_types: [],
      });
    } finally {
      await f.close();
    }
  });

  it("publishes the kinds as an enum in listLedgerEntries' input schema", async () => {
    const f = await fixture();
    try {
      const server = assembleMcpRegistry(
        {
          identity: pinnedReadToken,
          services: {},
        } as unknown as McpRequestContext,
        config,
      );
      const client = new Client({ name: "journal-kinds", version: "1" });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([client.connect(a), server.connect(b)]);
      const { tools } = await client.listTools();
      const schema = tools.find(({ name }) => name === "listLedgerEntries")
        ?.inputSchema as unknown as {
        properties: {
          directiveTypes: { items: { enum?: string[] } };
          transactionSubtypes: { items: { enum?: string[] } };
          documentSubtypes: { items: { enum?: string[] } };
          customSubtypes: { items: { enum?: string[] } };
        };
      };
      // The subtype filters are published with their allowed values too (w23-routine/202).
      expect(schema.properties.transactionSubtypes.items.enum).toEqual([
        ...JOURNAL_KINDS.transactionSubtypes,
      ]);
      expect(schema.properties.documentSubtypes.items.enum).toEqual([
        ...JOURNAL_KINDS.documentSubtypes,
      ]);
      expect(schema.properties.customSubtypes.items.enum).toEqual([
        ...JOURNAL_KINDS.customSubtypes,
      ]);
      expect(schema.properties.directiveTypes.items.enum).toEqual([
        "Transaction",
        "Balance",
        "Commodity",
        "Close",
        "Custom",
        "Document",
        "Event",
        "Note",
        "Open",
        "Pad",
        "Price",
        "Query",
      ]);
      await client.close();
      await server.close();
    } finally {
      await f.close();
    }
  });
});

describe("include_source on every surface (w1/m44)", () => {
  const source = {
    path: "2026/café.bean",
    lineno: 3,
    text: '2026-01-02 * "café"\n  Expenses:Café  9007199254740993.12 USD\n  Assets:Bank',
    sha256sum: "a".repeat(64),
  };

  it.each(["include_source", "includeSource"])(
    "forwards %s to the ledger and returns each entry's source unchanged",
    async (name) => {
      const f = await fixture();
      try {
        f.journal.getJournal.mockResolvedValue(
          envelope({
            total: 1,
            items: [{ ...entry, source }],
            is_empty: false,
          }),
        );
        const rest = await (await f.rest(`journal?${name}=true`)).json();
        const gql = await f.gql(
          'getLedgerJournal(ledgerId: "alice/main", query: { includeSource: true }) { data }',
        );
        const tool = await f.tool({ [name]: true });
        const mcp = (tool.structuredContent as { result: { data: unknown[] } })
          .result;
        for (const data of [
          (rest as { data: unknown[] }).data,
          (gql.data?.getLedgerJournal as { data: unknown[] }).data,
          mcp.data,
        ]) {
          expect(data).toEqual([{ ...entry, source }]);
        }
        // Each surface asked the ledger for the source, once, by its wire name.
        expect(f.journal.getJournal).toHaveBeenCalledTimes(3);
        for (const [, , ledgerQuery] of f.journal.getJournal.mock.calls) {
          expect(ledgerQuery).toMatchObject({ include_source: true });
        }
      } finally {
        await f.close();
      }
    },
  );

  it("asks the ledger for no source when no surface sends the flag", async () => {
    const f = await fixture();
    try {
      await f.rest("journal");
      await f.gql('getLedgerJournal(ledgerId: "alice/main") { total }');
      await f.tool({});
      for (const [, , ledgerQuery] of f.journal.getJournal.mock.calls) {
        expect(ledgerQuery).not.toHaveProperty("include_source");
      }
    } finally {
      await f.close();
    }
  });

  it("refuses the two spellings disagreeing, on every surface", async () => {
    const f = await fixture();
    try {
      const rest = await f.rest(
        "journal?include_source=true&includeSource=false",
      );
      expect(rest.status).toBe(400);
      const gql = await f.gql(
        'getLedgerJournal(ledgerId: "alice/main", query: { includeSource: true, include_source: false }) { total }',
      );
      expect(
        formatError(gql.errors![0].toJSON(), gql.errors![0]).extensions?.code,
      ).toBe("BAD_USER_INPUT");
      const tool = await f.tool({ include_source: true, includeSource: false });
      expect(tool.isError).toBe(true);
      expect(f.journal.getJournal).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

/**
 * w31-routine/284. A value of short words formed no run long enough for the w1/225
 * bound, so a refusal handed it back whole: a 1,889-character `time` in a
 * 2,037-character "Failed to parse date" relayed from the ledger, and a
 * subtype member in "Unknown … value", on every surface and twice over in an
 * MCP tool result. w31-routine/308: the same words after a `"` the message wraps the
 * value in, or a pasted CSV row, ended the quoted span early and came back
 * whole in a 1,923-character refusal.
 */
describe("a refusal of a long value of short words", () => {
  const WORDS = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
  const QUOTED = `x" ${WORDS}`;
  const CSV = `"2026-01-01","Coffee Shop","4.50" ${WORDS}`;
  /** The message is short and ends the value in an ellipsis; nothing anywhere carries its tail. */
  const expectBounded = (message: unknown, whole: unknown, value: string) => {
    expect(typeof message).toBe("string");
    expect((message as string).length).toBeLessThan(400);
    expect(message).toContain(`${value.slice(0, 120)}…`);
    expect(JSON.stringify(whole)).not.toContain("w399");
  };

  it.each([
    ["time", { time: WORDS }, WORDS],
    ["a directiveTypes member", { directiveTypes: [WORDS] }, WORDS],
    [
      "a transactionSubtypes member",
      { transactionSubtypes: ["cleared", WORDS] },
      WORDS,
    ],
    [
      "a directiveTypes member holding a quote",
      { directiveTypes: [QUOTED] },
      QUOTED,
    ],
    [
      "a transactionSubtypes member that is a CSV row",
      { transactionSubtypes: ["cleared", CSV] },
      CSV,
    ],
    [
      "a customSubtypes member holding a quote",
      { customSubtypes: [QUOTED] },
      QUOTED,
    ],
  ])("is bounded for %s on every surface", async (_case, params, value) => {
    const f = await fixture();
    // The ledger service's own time parser refuses what it cannot read.
    f.journal.getJournal.mockRejectedValue(
      new FavaApiError("Bad Request", 400, {
        error: `Failed to parse date: ${WORDS} — time takes a year, quarter, month or day such as 2016`,
      }),
    );
    try {
      const path = `journal?${encode(params)}`;
      const rest = await f.rest(path);
      expect(rest.status).toBe(400);
      const restBody = (await rest.json()) as { error: { message: string } };
      expectBounded(restBody.error.message, restBody, value);

      const resource = await f.mcp(path).catch((error: McpError) => error);
      expect(resource).toMatchObject({ data: { code: "BAD_USER_INPUT" } });
      expectBounded((resource as McpError).message, resource, value);

      const tool = await f.tool(params);
      expect(tool.isError).toBe(true);
      const structured = tool.structuredContent as {
        error: { message: string };
      };
      expectBounded(structured.error.message, tool, value);

      const gql = await f.gql(
        `getLedgerJournal(ledgerId: "alice/main", query: { ${gqlInput(params)} }) { total }`,
      );
      const error = gql.errors?.[0];
      expect(error).toBeDefined();
      const formatted = formatError(error!.toJSON(), error!);
      expect(formatted.extensions?.code).toBe("BAD_USER_INPUT");
      expectBounded(formatted.message, formatted, value);
    } finally {
      await f.close();
    }
  });
});
