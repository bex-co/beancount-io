import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerFinanceQueryResolver } from "@/features/ledger/api/resolvers/ledger-finance-resolver.query";
import { LedgerJournalQueryResolver } from "@/features/ledger/api/resolvers/ledger-journal-resolver.query";
import { LedgerShellQueryResolver } from "@/features/ledger/api/resolvers/ledger-shell-resolver.query";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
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
 * w31-routine/462. The ledger service refuses to load a ledger with a file
 * nested more includes deep than its engine can load, before the engine
 * runs, with a 400 naming the include; the engine's trap answered 500. The
 * stub answers every read as the ledger service does. Each surface must hand
 * the refusal on as BAD_USER_INPUT with its words: a journal, a report and a
 * BQL query, on REST, GraphQL and MCP alike.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;

const WORDS =
  'Includes nest too deep: include "f500.txt" at c/f499.txt:4 opens c/f500.txt 501 levels below main.bean, past the limit of 500. Include the deeper files from a file nearer main.bean.';

/** The ledger service's 400 for a ledger it refuses to load. */
const refuse = async (): Promise<never> => {
  throw new FavaApiError(WORDS, 400, {
    success: false,
    error: WORDS,
    code: null,
    details: null,
  });
};

type Answer = { code?: unknown; message?: unknown } | { ok: true };

let f: Awaited<ReturnType<typeof fixture>>;

async function fixture() {
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({
      reports: { getLedgerTrialBalance: refuse },
      journal: { getJournal: refuse },
      shell: { queryShellPost: refuse, queryShellTextPost: refuse },
    }),
  };
  const services = {
    ledgerFinance: new LedgerFinanceService(factory as never, {} as never),
    ledgerJournal: new LedgerJournalService(factory as never, {} as never),
    ledgerShell: new LedgerShellService(factory as never, {} as never),
  };
  const resolvers = new Map<unknown, object>([
    [
      LedgerFinanceQueryResolver,
      new LedgerFinanceQueryResolver(services.ledgerFinance),
    ],
    [
      LedgerJournalQueryResolver,
      new LedgerJournalQueryResolver(services.ledgerJournal),
    ],
    [
      LedgerShellQueryResolver,
      new LedgerShellQueryResolver(services.ledgerShell),
    ],
  ]);
  const schema = await buildSchema({
    resolvers: [
      LedgerFinanceQueryResolver,
      LedgerJournalQueryResolver,
      LedgerShellQueryResolver,
    ],
    container: { get: (ctor) => resolvers.get(ctor) },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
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
  const client = new Client({ name: "include-depth-refusal", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  const viaRest = async (path: string, init?: RequestInit): Promise<Answer> => {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
      init,
    );
    const body = await response.json();
    if (response.status === 200) return { ok: true };
    return { code: body.error?.code, message: body.error?.message };
  };

  const viaResource = async (path: string): Promise<Answer> => {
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
  ): Promise<Answer> => {
    const result = await client.callTool({ name, arguments: args });
    if (!result.isError) return { ok: true };
    const { error } = result.structuredContent as {
      error: { code: string; message: string };
    };
    return { code: error.code, message: error.message };
  };

  const viaGraphql = async (source: string): Promise<Answer> => {
    const gql = await graphql({
      schema,
      source,
      contextValue: { identity: pinnedReadToken },
    });
    const [error] = gql.errors ?? [];
    if (!error) return { ok: true };
    const formatted = formatError(error.toJSON(), error);
    return { code: formatted.extensions?.code, message: formatted.message };
  };

  const query = "SELECT account, sum(position) GROUP BY account";
  const answers = async () => ({
    journal: {
      rest: await viaRest("journal"),
      mcp: await viaResource("journal"),
      tool: await viaTool("listLedgerEntries", {}),
      gql: await viaGraphql(
        `query { getLedgerJournal(ledgerId: "alice/main", query: {}) { total } }`,
      ),
    },
    trialBalance: {
      rest: await viaRest("trial-balance"),
      mcp: await viaResource("trial-balance"),
      gql: await viaGraphql(
        `query { getLedgerTrialBalance(ledgerId: "alice/main") { roundingResidual } }`,
      ),
    },
    query: {
      rest: await viaRest("query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      }),
      tool: await viaTool("runBqlQueryStructured", { query }),
      text: await viaTool("runBqlQuery", { query }),
      gql: await viaGraphql(
        `query { queryShell(ledgerId: "alice/main", query: "${query}") { resultType } }`,
      ),
    },
  });

  return {
    answers,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("a ledger whose includes nest too deep for the engine", () => {
  beforeAll(async () => {
    f = await fixture();
  });
  afterAll(async () => {
    await f.close();
  });

  it("is BAD_USER_INPUT in the ledger service's words on the journal, a report and BQL, on every surface", async () => {
    for (const [read, surfaces] of Object.entries(await f.answers())) {
      for (const [surface, answer] of Object.entries(surfaces)) {
        // MCP leads with the code and follows with a hint; the words between
        // are the ledger service's.
        expect({ read, surface, answer }).toEqual({
          read,
          surface,
          answer: {
            code: "BAD_USER_INPUT",
            message: expect.stringContaining(WORDS),
          },
        });
      }
    }
  });
});
