import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerFinanceQueryResolver } from "@/features/ledger/api/resolvers/ledger-finance-resolver.query";
import { LedgerJournalQueryResolver } from "@/features/ledger/api/resolvers/ledger-journal-resolver.query";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { FavaApiError } from "@/foundation/fava/api-client";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  startV1TestServer,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

jest.mock("@/features/ledger/utils/authorize-ledger", () => ({
  ...jest.requireActual("@/features/ledger/utils/authorize-ledger"),
  authorizeLedger: jest.fn().mockResolvedValue({}),
}));

/**
 * w31/281. The ledger service computes the statements, the trial balance and
 * the journal, and now refuses an `account` value Python's `re` cannot
 * compile as `bea report` does; it compared `*Food*` as plain text and
 * answered zero totals and no rows. The stub below answers as the ledger
 * service does. Each surface must hand that refusal on as `BAD_USER_INPUT`
 * with its words, the same answer the register gives, which backend-v2
 * computes and refuses itself (w31/280).
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;

/** What Python's `re` says of each value, as the ledger service quotes it. */
const PYTHON_REFUSES: Record<string, string> = {
  "*Food*": "nothing to repeat",
  "Fo)(od": "unbalanced parenthesis",
  "\\1": "invalid group reference 1",
  "[": "unterminated character set",
};

const refusal = (account: string) =>
  `Invalid account filter '${account}': ${PYTHON_REFUSES[account]}. Pass a parent account such as Expenses:Food, or a regular expression such as 'Expenses:(Food|Rent)' or '.*Food.*'.`;

/** The ledger service's 400 for an `account` value it refuses. */
function ledgerRead(query: { account?: string } = {}) {
  const { account } = query;
  if (account !== undefined && account in PYTHON_REFUSES) {
    const error = refusal(account);
    throw new FavaApiError(error, 400, {
      success: false,
      error,
      code: null,
      details: null,
    });
  }
  throw new Error(`the stub answers only a refused account, not ${account}`);
}

let resolvers: Map<unknown, object>;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture() {
  const reports = {
    getLedgerIncomeStatement: jest.fn(
      async (_o: string, _n: string, query: { account?: string }) =>
        ledgerRead(query),
    ),
    getLedgerTrialBalance: jest.fn(
      async (_o: string, _n: string, query: { account?: string }) =>
        ledgerRead(query),
    ),
    getLedgerOptions: async () => ({
      data: { success: true, data: { operating_currency: ["USD"] } },
    }),
  };
  const journal = {
    getJournal: jest.fn(
      async (_o: string, _n: string, query: { account?: string }) =>
        ledgerRead(query),
    ),
  };
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({ reports, journal }),
  };
  const services = {
    ledgerFinance: new LedgerFinanceService(factory as never, {} as never),
    ledgerJournal: new LedgerJournalService(factory as never, {} as never),
  };
  resolvers = new Map<unknown, object>([
    [
      LedgerFinanceQueryResolver,
      new LedgerFinanceQueryResolver(services.ledgerFinance),
    ],
    [
      LedgerJournalQueryResolver,
      new LedgerJournalQueryResolver(services.ledgerJournal),
    ],
  ]);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerFinanceQueryResolver, LedgerJournalQueryResolver],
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
  const client = new Client({ name: "account-pattern-refusal", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  type Refused = { code?: unknown; message?: unknown } | { ok: true };

  const viaRest = async (path: string): Promise<Refused> => {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
    );
    const body = await response.json();
    if (response.status === 200) return { ok: true };
    return { code: body.error?.code, message: body.error?.message };
  };

  const viaMcp = async (path: string): Promise<Refused> => {
    try {
      await client.readResource({ uri: `beancount://alice/main/${path}` });
      return { ok: true };
    } catch (error) {
      const { data, message } = error as {
        data?: { code?: string };
        message: string;
      };
      return { code: data?.code, message };
    }
  };

  const viaTool = async (
    name: string,
    args: Record<string, unknown>,
  ): Promise<Refused> => {
    const result = await client.callTool({ name, arguments: args });
    if (!result.isError) return { ok: true };
    const { error } = result.structuredContent as {
      error: { code: string; message: string };
    };
    return { code: error.code, message: error.message };
  };

  const viaGraphql = async (
    source: string,
    account: string,
  ): Promise<Refused> => {
    const gql = await graphql({
      schema,
      source,
      variableValues: { a: account },
      contextValue: { identity: pinnedReadToken },
    });
    const [error] = gql.errors ?? [];
    if (!error) return { ok: true };
    const formatted = formatError(error.toJSON(), error);
    return { code: formatted.extensions?.code, message: formatted.message };
  };

  /** Each surface's answer to one read with `account`. */
  const read = async (account: string) => {
    const query = new URLSearchParams({ account });
    return {
      register: {
        rest: await viaRest(`register?${query}`),
        mcp: await viaMcp(`register/${encodeURIComponent(account)}`),
        gql: await viaGraphql(
          `query($a: String!) { getLedgerRegister(ledgerId: "alice/main", account: $a) { account } }`,
          account,
        ),
      },
      incomeStatement: {
        rest: await viaRest(`statements/income-statement?${query}`),
        restFava: await viaRest(
          `statements/income-statement?${query}&shape=fava`,
        ),
        mcp: await viaMcp(`statements/income-statement?${query}`),
        gql: await viaGraphql(
          `query($a: String) { getLedgerIncomeStatement(ledgerId: "alice/main", account: $a) { netProfitData { date } } }`,
          account,
        ),
      },
      trialBalance: {
        rest: await viaRest(`trial-balance?${query}`),
        mcp: await viaMcp(`trial-balance?${query}`),
        gql: await viaGraphql(
          `query($a: String) { getLedgerTrialBalance(ledgerId: "alice/main", account: $a) { roundingResidual } }`,
          account,
        ),
      },
      journal: {
        rest: await viaRest(`journal?${query}`),
        mcp: await viaMcp(`journal?${query}`),
        tool: await viaTool("listLedgerEntries", { account }),
        gql: await viaGraphql(
          `query($a: String) { getLedgerJournal(ledgerId: "alice/main", query: { account: $a }) { total } }`,
          account,
        ),
      },
    };
  };

  return {
    read,
    reports,
    journal,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("an account pattern Python's re cannot compile", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    f = await fixture();
  });
  afterAll(async () => {
    await f.close();
  });

  it.each(Object.keys(PYTHON_REFUSES))(
    "%j is the register's BAD_USER_INPUT on the statements, trial balance and journal, on every surface",
    async (account) => {
      f.reports.getLedgerIncomeStatement.mockClear();
      f.reports.getLedgerTrialBalance.mockClear();
      f.journal.getJournal.mockClear();
      const answers = await f.read(account);
      // MCP leads with the code and follows with a hint; the words between
      // are the ledger service's.
      const refused = {
        code: "BAD_USER_INPUT",
        message: expect.stringContaining(refusal(account)),
      };
      for (const [readName, surfaces] of Object.entries(answers)) {
        for (const [surface, answer] of Object.entries(surfaces)) {
          expect({ read: readName, surface, answer }).toEqual({
            read: readName,
            surface,
            answer: refused,
          });
        }
      }
      // Each surface sent the value to the ledger service as it was written.
      for (const calls of [
        f.reports.getLedgerIncomeStatement.mock.calls,
        f.reports.getLedgerTrialBalance.mock.calls,
        f.journal.getJournal.mock.calls,
      ]) {
        expect(calls.length).toBeGreaterThan(0);
        for (const [, , query] of calls) expect(query.account).toBe(account);
      }
    },
  );
});
