import "reflect-metadata";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PlaidEnvironments } from "plaid";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PlaidClient } from "@/features/plaid/service/plaid-client";
import { PlaidSyncService } from "@/features/plaid/service/plaid-sync-service";
import { PlaidMutationResolver } from "@/features/plaid/api/resolvers/plaid-resolver.mutation";
import { PlaidWebhookEventPostgresModel } from "@/features/plaid/data/plaid-webhook-event-model";
import { bankRefusal } from "@/features/plaid/utils/bank-errors";
import { BankLoginRequiredError } from "@/features/plaid/utils/plaid-error";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

jest.mock("@/features/plaid/utils/encryption", () => ({
  decryptToken: () => "fixture-access-token",
  encryptToken: (token: string) => `sealed:${token}`,
}));

/**
 * w2/m3/012. A sync of a bank whose login stopped working answered 500
 * "Transaction sync failed" on every surface, though the request was sound
 * and only the user can fix it. REST, GraphQL and MCP now answer the same
 * BAD_USER_INPUT, with `reasonCode: BANK_LOGIN_REQUIRED` and a hint to
 * reconnect the bank, whether Plaid refuses the sync (`ITEM_LOGIN_REQUIRED`,
 * a preview included) or the bank is already recorded as needing sign-in.
 * Every other failure answers as before. The real Plaid SDK calls a local
 * stand-in for Plaid, behind the real service, PDP and adapters.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write", "ledger.admin"]),
  tokenId: "tok_admin",
};

const LOGIN_REQUIRED = {
  error_type: "ITEM_ERROR",
  error_code: "ITEM_LOGIN_REQUIRED",
  error_message:
    "the login details of this item have changed (credentials, MFA, or required user action) and a user login is required to update this information. use Link's update mode to restore the item to a good state",
  display_message: null,
  request_id: "fixtureRequest42",
};

/** What the stand-in answers every call with. */
let answer: { status: number; body: Record<string, unknown> };
/** How many calls reached the stand-in. */
let plaidCalls = 0;
let plaid: Server;
const priorSandbox = PlaidEnvironments.sandbox;

let resolver: PlaidMutationResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  plaid = createServer((request, response) => {
    plaidCalls += 1;
    request.resume();
    request.on("end", () => {
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => plaid.listen(0, "127.0.0.1", resolve));
  PlaidEnvironments.sandbox = `http://127.0.0.1:${(plaid.address() as AddressInfo).port}`;
  schema = await buildSchema({
    resolvers: [PlaidMutationResolver, HealthResolver],
    container: {
      get: (target) =>
        target === PlaidMutationResolver ? resolver : new HealthResolver(),
    },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

afterAll(async () => {
  PlaidEnvironments.sandbox = priorSandbox;
  await new Promise((resolve) => plaid.close(resolve));
});

beforeEach(() => {
  answer = { status: 400, body: LOGIN_REQUIRED };
  plaidCalls = 0;
});

type Surface = "rest" | "gql" | "mcp";
const SURFACES: Surface[] = ["rest", "gql", "mcp"];

/** A refusal as each surface puts it on the wire, in one shape. */
type Refusal = {
  code?: unknown;
  message?: unknown;
  hint?: unknown;
  reasonCode?: unknown;
};

async function fixture(
  status: "active" | "requires_reauth" | "disabled",
  errorCode?: string,
) {
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const item = {
    id: "pitm_main",
    userId: "usr_alice",
    ledgerRepoId: 1,
    itemId: "fixture-item",
    accessToken: "sealed:fixture",
    status,
    errorCode,
    transactionsCursor: null,
    institutionId: "ins_fixture",
    institutionName: "Fixture Bank",
  };
  const fava = {
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope({ id: 1 }) },
      admin: {
        getLedgerByRepoId: async () => envelope({ full_name: "alice/main" }),
      },
    }),
  };
  const gitea = {
    getUserApiClient: async () => ({
      repos: {
        repoGet: async () => ({
          data: { id: 1, permissions: { admin: true, push: true, pull: true } },
        }),
      },
    }),
  };
  const models = {
    plaidItem: {
      getById: async (_db: unknown, id: string) =>
        id === item.id ? item : null,
      updateForBinding: jest.fn(async () => true),
    },
    plaidAccount: { getEnabledByItemId: async () => [] },
    plaidTransaction: {},
    plaidSyncLog: { create: jest.fn(async () => undefined) },
    user: {},
  };
  const db = {
    transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(db),
  };
  const authorization = new AuthorizationService(
    new SourceBackedRelationshipEvaluator(
      db as never,
      models as never,
      gitea as never,
      fava as never,
    ),
    jest.fn(),
  );
  const plaidSync = new PlaidSyncService(
    new PlaidClient({
      clientId: "fixture-client",
      secret: "fixture-secret",
      environment: "sandbox",
      webhookUrl: "",
    }),
    fava as never,
    models as never,
    db as never,
    authorization,
  );
  const services = { plaidSync };
  resolver = new PlaidMutationResolver({} as never, plaidSync);
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "bank-login-required", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  /** Sync the bank the way each surface spells it; the refusal it answers. */
  const sync = async (
    surface: Surface,
    dryRun = false,
  ): Promise<Refusal & { status?: number }> => {
    if (surface === "rest") {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/banks/${item.id}/sync${dryRun ? "?dry_run=true" : ""}`,
        { method: "POST" },
      );
      const { error } = (await response.json()) as {
        error: {
          code: string;
          message: string;
          metadata?: Record<string, unknown>;
        };
      };
      return {
        status: response.status,
        code: error.code,
        message: error.message,
        hint: error.metadata?.hint,
        reasonCode: error.metadata?.reasonCode,
      };
    }
    if (surface === "gql") {
      const result = await graphql({
        schema,
        source: `mutation { syncPlaidTransactions(itemId: "${item.id}", ledgerId: "alice/main", dryRun: ${dryRun}) { success } }`,
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      const [error] = result.errors ?? [];
      const { message, extensions } = formatError(error.toJSON(), error);
      return {
        code: extensions?.code,
        message,
        hint: extensions?.hint,
        reasonCode: extensions?.reasonCode,
      };
    }
    const result = await client.callTool({
      name: "syncBankTransactions",
      arguments: { ledger: "alice/main", itemId: item.id, dry_run: dryRun },
    });
    expect(result.isError).toBe(true);
    const { error } = result.structuredContent as { error: Refusal };
    return {
      code: error.code,
      message: error.message,
      hint: error.hint,
      reasonCode: error.reasonCode,
    };
  };

  /** The refusal on every surface, after checking REST's status. */
  const everySurface = async (restStatus: number, dryRun = false) => {
    const refusals: Refusal[] = [];
    for (const surface of SURFACES) {
      const { status, ...refusal } = await sync(surface, dryRun);
      if (surface === "rest") expect(status).toBe(restStatus);
      refusals.push(refusal);
    }
    return refusals;
  };

  return {
    everySurface,
    models,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const expected = new BankLoginRequiredError();
const SIGN_IN_AGAIN: Refusal = {
  code: "BAD_USER_INPUT",
  message: expected.message,
  hint: expected.metadata?.hint,
  reasonCode: "BANK_LOGIN_REQUIRED",
};

describe("a sync of a bank that needs its user to sign in again (w2/m3/012)", () => {
  it("names the reconnect in its hint", () => {
    expect(SIGN_IN_AGAIN.hint).toEqual(expect.stringContaining("Reconnect"));
  });

  it.each([
    ["a sync", false],
    ["a preview", true],
  ])(
    "answers 400 with the reconnect hint on REST, GraphQL and MCP when Plaid refuses %s",
    async (_case, dryRun) => {
      const f = await fixture("active");
      try {
        expect(await f.everySurface(400, dryRun)).toEqual([
          SIGN_IN_AGAIN,
          SIGN_IN_AGAIN,
          SIGN_IN_AGAIN,
        ]);
        // A real sync records the bank as needing sign-in; a preview does not.
        expect(f.models.plaidItem.updateForBinding).toHaveBeenCalledTimes(
          dryRun ? 0 : 3,
        );
      } finally {
        await f.close();
      }
    },
  );

  it("answers the same once the bank is recorded as needing sign-in, without asking Plaid", async () => {
    const f = await fixture("requires_reauth");
    try {
      expect(await f.everySurface(400)).toEqual([
        SIGN_IN_AGAIN,
        SIGN_IN_AGAIN,
        SIGN_IN_AGAIN,
      ]);
      expect(plaidCalls).toBe(0);
    } finally {
      await f.close();
    }
  });
});

// Every code is in plaid-webhook-order.integration.test.ts; these are one of each
// answer.
describe("a sync of a bank that only its user can mend in another way (w31-routine/772)", () => {
  it.each([
    ["ITEM_LOCKED", "requires_reauth", "BANK_LOGIN_REQUIRED", "own website"],
    ["ITEM_NOT_FOUND", "disabled", "BANK_CONNECTION_ENDED", "connect it again"],
  ] as const)(
    "says on REST, GraphQL and MCP alike what mends it: %s",
    async (errorCode, status, reasonCode, remedy) => {
      const refusal = bankRefusal({ status, errorCode });
      const whatMendsIt: Refusal = {
        code: "BAD_USER_INPUT",
        message: refusal?.message,
        hint: refusal?.metadata?.hint,
        reasonCode,
      };
      expect(whatMendsIt.hint).toEqual(expect.stringContaining(remedy));
      answer.body = { ...LOGIN_REQUIRED, error_code: errorCode };

      const everywhere = [whatMendsIt, whatMendsIt, whatMendsIt];

      const refused = await fixture("active");
      try {
        expect(await refused.everySurface(400)).toEqual(everywhere);
        expect(await refused.everySurface(400, true)).toEqual(everywhere);
        // The three real syncs record it, and the previews nothing.
        expect(
          refused.models.plaidItem.updateForBinding.mock.calls.map(
            (call: unknown[]) => call[3],
          ),
        ).toEqual(
          Array(3).fill(expect.objectContaining({ status, errorCode })),
        );
      } finally {
        await refused.close();
      }

      plaidCalls = 0;
      const recorded = await fixture(status, errorCode);
      try {
        expect(await recorded.everySurface(400)).toEqual(everywhere);
        expect(plaidCalls).toBe(0);
      } finally {
        await recorded.close();
      }
    },
  );
});

describe("a sync of a bank that only Plaid can mend (w31-routine/773)", () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    "INSTITUTION_NO_LONGER_SUPPORTED",
    "UNSUPPORTED_RESPONSE",
    "TRANSACTIONS_SYNC_ITEM_LIMIT_EXCEEDED",
  ])("says so on REST, GraphQL and MCP alike, each time: %s", async (code) => {
    const events = PlaidWebhookEventPostgresModel.prototype;
    jest.spyOn(events, "hasBankRepaired").mockResolvedValue(true);
    answer.body = {
      error_type: "INSTITUTION_ERROR",
      error_code: code,
      error_message: "Plaid's words for developers",
      display_message: null,
    };
    const refusal = bankRefusal({ status: "disabled", errorCode: code });
    const whyNothingComesIn: Refusal = {
      code: "BAD_USER_INPUT",
      message: expect.stringContaining("no new transactions come in"),
      hint: refusal?.metadata?.hint,
      reasonCode: "BANK_CONNECTION_ENDED",
    };

    for (const status of ["active", "disabled"] as const) {
      plaidCalls = 0;
      const f = await fixture(status, status === "disabled" ? code : undefined);
      try {
        for (const dryRun of [false, true])
          expect(await f.everySurface(400, dryRun)).toEqual(
            SURFACES.map(() => whyNothingComesIn),
          );
        // Only a sync shows whether Plaid has mended it, so each asks.
        expect(plaidCalls).toBeGreaterThanOrEqual(6);
        expect(
          f.models.plaidItem.updateForBinding.mock.calls.map(
            (call: unknown[]) => call[3],
          ),
        ).toEqual(
          Array(3).fill({
            status: "disabled",
            errorCode: code,
            errorMessage: `${refusal?.message} ${refusal?.metadata?.hint}`,
          }),
        );
      } finally {
        await f.close();
      }
    }
  });
});

describe("every other sync failure answers as before", () => {
  it.each([
    [
      "a bank outage",
      400,
      { error_type: "INSTITUTION_ERROR", error_code: "INSTITUTION_DOWN" },
    ],
    [
      "a Plaid server error",
      500,
      { error_type: "API_ERROR", error_code: "INTERNAL_SERVER_ERROR" },
    ],
  ])(
    "%s is still a 500 with no reconnect on any surface",
    async (_case, status, error) => {
      answer = {
        status,
        body: { ...error, error_message: "", display_message: null },
      };
      const f = await fixture("active");
      try {
        const refusals = await f.everySurface(500);
        for (const refusal of refusals) {
          expect(refusal).toMatchObject({
            code: "INTERNAL_SERVER_ERROR",
            message: `Transaction sync failed: Request failed with status code ${status}`,
            reasonCode: undefined,
          });
          expect(refusal.hint).not.toBe(SIGN_IN_AGAIN.hint);
        }
        expect(f.models.plaidItem.updateForBinding).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("a disconnected bank is still refused with its status", async () => {
    const f = await fixture("disabled");
    try {
      const refusals = await f.everySurface(400);
      for (const refusal of refusals) {
        expect(refusal).toMatchObject({
          code: "BAD_USER_INPUT",
          message:
            'Cannot sync transactions for Plaid Item with status "disabled". Item must be in "active" status.',
          reasonCode: undefined,
        });
        expect(refusal.hint).not.toBe(SIGN_IN_AGAIN.hint);
      }
      expect(plaidCalls).toBe(0);
    } finally {
      await f.close();
    }
  });
});
