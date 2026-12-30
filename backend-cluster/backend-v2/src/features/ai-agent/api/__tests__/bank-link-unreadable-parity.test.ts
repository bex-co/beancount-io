import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PlaidItemService } from "@/features/plaid/service/plaid-item-service";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { encryptToken } from "@/features/plaid/utils/encryption";
import { BankLinkUnreadableError } from "@/features/plaid/utils/plaid-error";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import { config as appConfig, type AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * Every bank action that needs the bank's stored token, on a server whose
 * `AUTH_SECRET` is not the one that encrypted it. Each was a 500. REST,
 * GraphQL and MCP answer one BAD_USER_INPUT with `reasonCode:
 * BANK_LINK_UNREADABLE` and what to do. Opening Link in update mode exists on
 * GraphQL alone. The real encryption module decrypts, behind the real
 * services and adapters.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};
const ITEM_ID = "pitm_main";
const LEDGER = "alice/main";

type Surface = "rest" | "gql" | "mcp";
/** A refusal as each surface puts it on the wire, in one shape. */
type Refusal = {
  code?: unknown;
  message?: unknown;
  hint?: unknown;
  reasonCode?: unknown;
};

interface Action {
  name: string;
  /** Method and path under the bank, or none where REST has no such route. */
  rest?: [method: string, path: string];
  gql: string;
  mcp?: [tool: string, args: Record<string, unknown>];
}
const target = `itemId: "${ITEM_ID}", ledgerId: "${LEDGER}"`;
const ACTIONS: Action[] = [
  {
    name: "a sync",
    rest: ["POST", "/sync"],
    gql: `syncPlaidTransactions(${target}) { success }`,
    mcp: ["syncBankTransactions", {}],
  },
  {
    name: "a sync's preview",
    rest: ["POST", "/sync?dry_run=true"],
    gql: `syncPlaidTransactions(${target}, dryRun: true) { success }`,
    mcp: ["syncBankTransactions", { dry_run: true }],
  },
  {
    name: "a status refresh",
    rest: ["POST", "/refresh"],
    gql: `refreshPlaidItemStatus(${target}) { id }`,
    mcp: ["refreshBankConnection", {}],
  },
  {
    name: "a reconcile",
    rest: ["POST", "/reconcile"],
    gql: `reconcilePlaidAccounts(${target}) { success }`,
    mcp: ["reconcileBankAccounts", {}],
  },
  {
    name: "a reconcile's preview",
    rest: ["POST", "/reconcile?dry_run=true"],
    gql: `reconcilePlaidAccounts(${target}, dryRun: true) { success }`,
    mcp: ["reconcileBankAccounts", { dry_run: true }],
  },
  {
    name: "opening Link in update mode",
    gql: `createPlaidUpdateModeLinkToken(${target}) { linkToken }`,
  },
];

const priorSecret = appConfig.jwt.secret;
afterAll(() => {
  appConfig.jwt.secret = priorSecret;
});

async function fixture() {
  appConfig.jwt.secret = "old-secret";
  const item = {
    id: ITEM_ID,
    userId: identity.userId,
    ledgerRepoId: 1,
    itemId: "plaid-item",
    accessToken: encryptToken("access-token"),
    status: "active",
    institutionId: "ins_fixture",
    institutionName: "Fixture Bank",
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  appConfig.jwt.secret = "new-secret";

  const ledger = async () => ({
    data: { success: true, data: { id: 1, full_name: LEDGER } },
  });
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: ledger },
      admin: { getLedgerByRepoId: ledger },
    }),
  };
  const models = {
    plaidItem: {
      getById: async () => item,
      updateForBinding: jest.fn(async () => true),
    },
    plaidAccount: { getByItemId: async () => [] },
    plaidSyncLog: { create: async () => undefined },
  };
  // No method: a call to Plaid would fail as another error.
  const plaidClient = {};
  const authorization = { authorizeOrThrow: async () => ({ allowed: true }) };
  const deps = [plaidClient, fava, models, {}, authorization] as unknown[];
  const services = {
    plaidItem: new PlaidItemService(
      ...([...deps, {}] as ConstructorParameters<typeof PlaidItemService>),
    ),
    plaidSync: new PlaidSyncService(
      ...(deps as ConstructorParameters<typeof PlaidSyncService>),
    ),
  };

  const resolver = new PlaidMutationResolver(
    services.plaidItem,
    services.plaidSync,
  );
  const schema = await buildSchema({
    resolvers: [PlaidMutationResolver, HealthResolver],
    container: {
      get: (wanted) =>
        wanted === PlaidMutationResolver ? resolver : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "bank-link-unreadable", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  /** What each surface that has the action answers it with. */
  const refusals = async ({ rest: route, gql, mcp }: Action) => {
    const answers: Partial<Record<Surface, Refusal & { status?: number }>> = {};
    if (route) {
      const [method, path] = route;
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/${LEDGER}/banks/${ITEM_ID}${path}`,
        { method },
      );
      const { error } = (await response.json()) as {
        error: Refusal & { metadata?: Refusal };
      };
      answers.rest = {
        status: response.status,
        code: error.code,
        message: error.message,
        hint: error.metadata?.hint,
        reasonCode: error.metadata?.reasonCode,
      };
    }
    const result = await graphql({
      schema,
      source: `mutation { ${gql} }`,
      contextValue: { identity, getCurrentIdentity: () => identity },
    });
    const [error] = result.errors ?? [];
    const { message, extensions } = formatError(error.toJSON(), error);
    answers.gql = {
      code: extensions?.code,
      message,
      hint: extensions?.hint,
      reasonCode: extensions?.reasonCode,
    };
    if (mcp) {
      const [name, args] = mcp;
      const called = await client.callTool({
        name,
        arguments: { ledger: LEDGER, itemId: ITEM_ID, ...args },
      });
      expect(called.isError).toBe(true);
      const envelope = called.structuredContent as { error: Refusal };
      answers.mcp = {
        code: envelope.error.code,
        message: envelope.error.message,
        hint: envelope.error.hint,
        reasonCode: envelope.error.reasonCode,
      };
    }
    return answers;
  };

  return {
    refusals,
    models,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const { message, metadata } = new BankLinkUnreadableError(undefined);
const UNREADABLE: Refusal = {
  code: "BAD_USER_INPUT",
  message,
  hint: metadata?.hint,
  reasonCode: "BANK_LINK_UNREADABLE",
};

describe("a bank whose stored token the server cannot read", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    f = await fixture();
  });
  afterAll(() => f.close());

  it.each(ACTIONS)(
    "refuses $name alike on every surface that has it, and writes nothing to the bank",
    async (action) => {
      expect(await f.refusals(action)).toEqual({
        ...(action.rest && { rest: { status: 400, ...UNREADABLE } }),
        gql: UNREADABLE,
        ...(action.mcp && { mcp: UNREADABLE }),
      });
      expect(f.models.plaidItem.updateForBinding).not.toHaveBeenCalled();
    },
  );
});
