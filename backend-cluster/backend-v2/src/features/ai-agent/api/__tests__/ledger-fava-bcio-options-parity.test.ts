import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerQueryResolver } from "@/features/ledger/api/resolvers/ledger-resolver.query";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { FavaApiError } from "@/foundation/fava/api-client";
import { AuthorizationService } from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { formatError } from "@/server/graphql/format-error";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  startV1TestServer,
  pinnedReadToken,
  readOnlyToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { Ledger } from "@/features/ledger/api/resolvers/ledger-resolver.types";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { IContext } from "@/server/graphql/context";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/m1. GraphQL answered a ledger's Fava options and beancount.io options
 * only as the nested `Ledger.favaOptions` and `Ledger.bcioOptions`; REST
 * answered 404 and MCP `NOT_FOUND`, so an agent choosing a fiscal interval or
 * a file for a new entry had to find and parse `custom` lines itself. These
 * drive REST over HTTP, GraphQL (root and nested), and an MCP client through
 * the real `LedgerWorkflow` and PDP, with only the ledger service faked.
 */

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;

// Every value differs from Fava's default, so nothing here can pass by a
// surface supplying a default of its own.
const favaEngine = {
  account_journal_include_children: false,
  auto_reload: true,
  collapse_pattern: ["^Assets:Archive"],
  conversion_currencies: ["USD", "EUR"],
  currency_column: 72,
  default_page: "balance_sheet/",
  fiscal_year_end: { month: 3, day: 31 },
  indent: 4,
  invert_income_liabilities_equity: true,
  language: "de",
  locale: "de_CH",
  show_accounts_with_zero_balance: false,
  show_accounts_with_zero_transactions: false,
  show_closed_accounts: true,
  sidebar_show_queries: 2,
  unrealized: "Unrealised",
  upcoming_events: 3,
  uptodate_indicator_grey_lookback_days: 30,
  use_external_editor: true,
};
const favaExpected = {
  accountJournalIncludeChildren: false,
  autoReload: true,
  collapsePattern: ["^Assets:Archive"],
  conversionCurrencies: ["USD", "EUR"],
  currencyColumn: 72,
  defaultPage: "balance_sheet/",
  fiscalYearEnd: { month: 3, day: 31 },
  indent: 4,
  invertIncomeLiabilitiesEquity: true,
  language: "de",
  locale: "de_CH",
  showAccountsWithZeroBalance: false,
  showAccountsWithZeroTransactions: false,
  showClosedAccounts: true,
  sidebarShowQueries: 2,
  unrealized: "Unrealised",
  upcomingEvents: 3,
  uptodateIndicatorGreyLookbackDays: 30,
  useExternalEditor: true,
};
// Fava's own defaults, as the ledger service answers for a ledger that sets
// no `fava-option`.
const favaDefaultEngine = {
  account_journal_include_children: true,
  auto_reload: false,
  collapse_pattern: [],
  conversion_currencies: [],
  currency_column: 61,
  default_page: "income_statement/",
  fiscal_year_end: { month: 12, day: 31 },
  indent: 2,
  invert_income_liabilities_equity: false,
  language: null,
  locale: null,
  show_accounts_with_zero_balance: true,
  show_accounts_with_zero_transactions: true,
  show_closed_accounts: false,
  sidebar_show_queries: 5,
  unrealized: "Unrealized",
  upcoming_events: 7,
  uptodate_indicator_grey_lookback_days: 60,
  use_external_editor: false,
};
const favaDefaultExpected = {
  accountJournalIncludeChildren: true,
  autoReload: false,
  collapsePattern: [],
  conversionCurrencies: [],
  currencyColumn: 61,
  defaultPage: "income_statement/",
  fiscalYearEnd: { month: 12, day: 31 },
  indent: 2,
  invertIncomeLiabilitiesEquity: false,
  language: null,
  locale: null,
  showAccountsWithZeroBalance: true,
  showAccountsWithZeroTransactions: true,
  showClosedAccounts: false,
  sidebarShowQueries: 5,
  unrealized: "Unrealized",
  upcomingEvents: 7,
  uptodateIndicatorGreyLookbackDays: 60,
  useExternalEditor: false,
};
const bcioEngine = {
  default_file: "books.bean",
  transaction_file: "txns/{year}.bean",
  account_file: "accounts.bean",
  price_file: "prices/{year}.bean",
  balance_file: "balances.bean",
  note_file: "notes.bean",
  pad_file: "pads.bean",
  budget_file: "budget.bean",
  document_file: "documents.bean",
  receipt_base_folder: "receipts",
  receipt_storage: "git",
};
const bcioExpected = {
  defaultFile: "books.bean",
  transactionFile: "txns/{year}.bean",
  accountFile: "accounts.bean",
  priceFile: "prices/{year}.bean",
  balanceFile: "balances.bean",
  noteFile: "notes.bean",
  padFile: "pads.bean",
  budgetFile: "budget.bean",
  documentFile: "documents.bean",
  receiptBaseFolder: "receipts",
  receiptStorage: "git",
};
// Unset routing options: the engine may leave them out, and every surface
// still says `null`, which routes that type to `defaultFile`.
const bcioDefaultEngine = { default_file: "main.bean" };
const bcioDefaultExpected = {
  defaultFile: "main.bean",
  transactionFile: null,
  accountFile: null,
  priceFile: null,
  balanceFile: null,
  noteFile: null,
  padFile: null,
  budgetFile: null,
  documentFile: null,
  receiptBaseFolder: null,
  receiptStorage: null,
};

/** The two reads, with what each surface calls them. */
const READS = {
  fava: {
    segment: "fava-options",
    engineMethod: "getLedgerFavaOptions",
    rootQuery: "getLedgerFavaOptions",
    nestedField: "favaOptions",
    selection: Object.keys(favaExpected)
      .map((key) => (key === "fiscalYearEnd" ? `${key} { month day }` : key))
      .join(" "),
    engine: favaEngine,
    expected: favaExpected,
    defaultEngine: favaDefaultEngine,
    defaultExpected: favaDefaultExpected,
  },
  bcio: {
    segment: "bcio-options",
    engineMethod: "getLedgerBcioOptions",
    rootQuery: "getLedgerBcioOptions",
    nestedField: "bcioOptions",
    selection: Object.keys(bcioExpected).join(" "),
    engine: bcioEngine,
    expected: bcioExpected,
    defaultEngine: bcioDefaultEngine,
    defaultExpected: bcioDefaultExpected,
  },
} as const;
type ReadKey = keyof typeof READS;

const envelope = (data: unknown) => ({ data: { success: true, data } });
let resolver: LedgerQueryResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture(key: ReadKey, identity: Identity = readOnlyToken) {
  const read = READS[key];
  const engine = jest.fn().mockResolvedValue(envelope(read.engine));
  const check = jest.fn().mockResolvedValue(true);
  const authorization = new AuthorizationService({ check }, jest.fn());
  const factory = {
    getPublicApiClient: jest
      .fn()
      .mockResolvedValue({ reports: { [read.engineMethod]: engine } }),
  };
  const workflow = new LedgerWorkflow(
    factory as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    config,
    authorization,
  );
  resolver = new LedgerQueryResolver(workflow);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const schema = await schemaPromise;
  const rest = await startV1TestServer(
    { workflows: { ledger: workflow } } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, ledgerWorkflow: workflow } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "ledger-options-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const context = { identity, getCurrentIdentity: () => identity };
  return {
    check,
    factory,
    engine,
    rest: (ledger = "alice/main") =>
      fetch(`${rest.url}/api-gateway/v1/ledgers/${ledger}/${read.segment}`),
    mcp: async (ledger = "alice/main") => {
      const result = await client.readResource({
        uri: `beancount://${ledger}/${read.segment}`,
      });
      const content = result.contents[0];
      expect(content.mimeType).toBe("application/json");
      if (!("text" in content)) throw new Error("Expected JSON resource");
      return JSON.parse(content.text);
    },
    gql: (ledger = "alice/main") =>
      graphql({
        schema,
        source: `query($ledgerId: String!) { ${read.rootQuery}(ledgerId: $ledgerId) { ${read.selection} } }`,
        variableValues: { ledgerId: ledger },
        contextValue: context,
      }),
    // The nested field `getLedger { favaOptions }` resolves through; driven
    // directly so the root ledger read's own dependencies stay out of it.
    nested: (ledger = "alice/main") =>
      resolver[read.nestedField]({ id: ledger } as Ledger, context as IContext),
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

/** The category GraphQL clients see, after the server's own error formatter. */
async function gqlCode(result: ReturnType<typeof graphql>) {
  const error = (await result).errors?.[0];
  if (!error) throw new Error("Expected a GraphQL error");
  return formatError(error.toJSON(), error).extensions?.code;
}

describe.each(Object.keys(READS) as ReadKey[])(
  "ledger %s options parity (w31-routine/m1)",
  (key) => {
    const read = READS[key];

    it("serves the same options on REST, GraphQL (root and nested) and MCP", async () => {
      const f = await fixture(key);
      try {
        const response = await f.rest();
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual(read.expected);
        expect(await f.mcp()).toEqual(read.expected);
        const gql = await f.gql();
        expect(gql.errors).toBeUndefined();
        expect(gql.data?.[read.rootQuery]).toEqual(read.expected);
        expect(await f.nested()).toEqual(read.expected);

        // One producer: every surface reached the same ledger the same way.
        expect(f.engine).toHaveBeenCalledTimes(4);
        for (const call of f.engine.mock.calls)
          expect(call).toEqual(["alice", "main"]);
        for (const call of f.factory.getPublicApiClient.mock.calls)
          expect(call).toEqual(["alice/main", readOnlyToken.userId]);
      } finally {
        await f.close();
      }
    });

    it("serves the same defaults for a ledger that sets none", async () => {
      const f = await fixture(key);
      f.engine.mockResolvedValue(envelope(read.defaultEngine));
      try {
        expect(await (await f.rest()).json()).toEqual(read.defaultExpected);
        expect(await f.mcp()).toEqual(read.defaultExpected);
        expect((await f.gql()).data?.[read.rootQuery]).toEqual(
          read.defaultExpected,
        );
        expect(await f.nested()).toEqual(read.defaultExpected);
      } finally {
        await f.close();
      }
    });

    it("refuses a ledger the caller cannot read before asking the ledger", async () => {
      const f = await fixture(key);
      f.check.mockResolvedValue(false);
      try {
        const response = await f.rest();
        expect(response.status).toBe(404);
        expect((await response.json()).error.code).toBe("NOT_FOUND");
        await expect(f.mcp()).rejects.toMatchObject({
          data: { code: "NOT_FOUND" },
        });
        expect(await gqlCode(f.gql())).toBe("NOT_FOUND");
        await expect(f.nested()).rejects.toMatchObject({
          category: "NOT_FOUND",
        });
        expect(f.engine).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("keeps a pinned credential on its ledger", async () => {
      const f = await fixture(key, pinnedReadToken);
      try {
        expect(await (await f.rest("alice/main")).json()).toEqual(
          read.expected,
        );
        f.engine.mockClear();

        const response = await f.rest("bob/books");
        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe("FORBIDDEN");
        await expect(f.mcp("bob/books")).rejects.toMatchObject({
          data: { code: "FORBIDDEN" },
        });
        expect(await gqlCode(f.gql("bob/books"))).toBe("FORBIDDEN");
        await expect(f.nested("bob/books")).rejects.toMatchObject({
          category: "FORBIDDEN",
        });
        expect(f.engine).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    });

    it("surfaces a ledger-service failure as the same category everywhere", async () => {
      const f = await fixture(key);
      f.engine.mockRejectedValue(new FavaApiError("upstream down", 503));
      try {
        const response = await f.rest();
        expect(response.status).toBe(503);
        expect((await response.json()).error.code).toBe("SERVICE_UNAVAILABLE");
        await expect(f.mcp()).rejects.toMatchObject({
          data: { code: "SERVICE_UNAVAILABLE" },
        });
        expect(await gqlCode(f.gql())).toBe("SERVICE_UNAVAILABLE");
      } finally {
        await f.close();
      }
    });
  },
);
