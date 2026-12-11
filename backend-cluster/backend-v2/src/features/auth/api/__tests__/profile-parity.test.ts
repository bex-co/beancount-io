import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema, registerEnumType } from "type-graphql";
import { AccountResolver } from "../account-resolver";
import { AccountService } from "../../service/account-service";
import { ReportStatus } from "../../utils/report-status";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const caller: Identity = {
  userId: "usr_ada",
  method: "oauth",
  scopes: new Set(["ledger.read"]),
  ledgerScope: "ada/personal",
};
const user = {
  id: "usr_ada",
  email: "ada@example.test",
  locale: "fr",
  firstName: "Ada",
  lastName: null,
  defaultCurrency: "EUR",
  ledger_username: "ada",
  avatarUrl: "https://www.gravatar.com/avatar/ada?size=48",
};
const fields =
  "id email locale firstName lastName defaultCurrency avatarUrl emailReportStatus username tier hasEverSubscribed limits{ledgersUsed ledgersMax collaboratorsPerLedgerMax maxDirectives}";
/**
 * What MCP serves: the REST profile without the plan fields. Plan tiers and
 * usage against a plan limit stay off MCP by directory policy (ADR 019,
 * 2026-10-09 amendment; w31-routine/388); REST and GraphQL keep them.
 */
const PLAN_FIELDS = ["tier", "limits", "hasEverSubscribed"];
function withoutPlan(profile: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(profile).filter(([key]) => !PLAN_FIELDS.includes(key)),
  );
}
let resolver: AccountResolver;
let schemaPromise: ReturnType<typeof buildSchema>;
registerEnumType(ReportStatus, { name: "ReportStatus" });

async function fixture(
  identity: Identity | undefined = caller,
  exists = true,
  subscriptions: unknown[] = [],
  stored: Record<string, unknown> = user,
) {
  const getById = jest.fn(async () => (exists ? stored : null));
  const models = {
    user: { getById },
    paidCustomer: {
      findByUserId: async () => [{ id: "historical" }],
      findByUserIdWithActivePeriod: async () => null,
    },
  };
  // The owner's own list: shared ledgers are not in it.
  const ledgers = jest.fn(async () => ({
    data: { success: true, data: [{ full_name: "ada/personal" }] },
  }));
  const factory = {
    getApiContext: async () => ({
      favaApiClient: { ledgers: { listUserLedgers: ledgers } },
    }),
  };
  const service = new AccountService(
    models as never,
    {} as never,
    { listSubscriptions: async () => subscriptions } as never,
    factory as never,
    {} as never,
    new AuthorizationService(
      new SourceBackedRelationshipEvaluator(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      ),
    ),
    { grantedStoreTiers: async () => [] } as never,
  );
  resolver = new AccountResolver(service);
  schemaPromise ??= buildSchema({
    resolvers: [AccountResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const schema = await schemaPromise;
  const rest = await startV1TestServer(
    { services: { account: service } } as unknown as AppLayers,
    config,
  );
  rest.setIdentity(identity);
  const mcp = assembleMcpRegistry(
    {
      identity: identity ?? caller,
      accountService: service,
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "profile-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), mcp.connect(b)]);
  return {
    getById,
    ledgers,
    rest: (suffix = "") =>
      fetch(`${rest.url}/api-gateway/v1/user-profile${suffix}`),
    gql: (args = "") =>
      graphql({
        schema,
        source: `{userProfile${args}{${fields}}}`,
        contextValue: {
          identity,
          userId: identity?.userId,
          getCurrentIdentity: () => identity,
        },
      }),
    read: async (suffix = "") => {
      const r = await client.readResource({
        uri: `beancount://account/profile${suffix}`,
      });
      const c = r.contents[0];
      if (!("text" in c)) throw new Error("Expected JSON profile");
      return JSON.parse(c.text);
    },
    close: async () => {
      await client.close();
      await mcp.close();
      await rest.close();
    },
  };
}

describe("profile reads through actual adapters and exact-self authorization", () => {
  it.each(["", "?userId=usr_ada"])(
    "returns the same profile, with limits on REST and GraphQL only: %s",
    async (suffix) => {
      const f = await fixture();
      try {
        const r = await f.rest(suffix);
        expect(r.status).toBe(200);
        const profile = await r.json();
        expect(profile).toMatchObject({
          id: "usr_ada",
          locale: "fr",
          lastName: "",
          defaultCurrency: "EUR",
          avatarUrl: "https://www.gravatar.com/avatar/ada?size=48",
          emailReportStatus: "OFF",
          tier: "FREE",
          hasEverSubscribed: true,
          limits: { ledgersUsed: 1, ledgersMax: 1 },
        });
        const g = await f.gql(suffix ? '(userId:"usr_ada")' : "");
        expect(g.errors).toBeUndefined();
        expect(g.data?.userProfile).toEqual(profile);
        expect(await f.read(suffix)).toEqual(withoutPlan(profile));
        expect(f.getById).toHaveBeenCalledTimes(3);
      } finally {
        await f.close();
      }
    },
  );
  it("returns Organization quotas through REST and GraphQL despite historical rows, and none of the plan through MCP", async () => {
    const f = await fixture(caller, true, [
      {
        id: "sub_synthetic",
        clientId: "beancount-web-prod",
        customer: "cus_synthetic",
        livemode: true,
        status: "active",
        items: { data: [{ price: { id: "price_1SyPdcEqsEqs2tLVCWEgU1PZ" } }] },
      },
    ]);
    try {
      const profile = await (await f.rest()).json();
      expect(profile).toMatchObject({
        tier: "ORGANIZATION",
        limits: { ledgersMax: 500, collaboratorsPerLedgerMax: 50 },
      });
      expect((await f.gql()).data?.userProfile).toEqual(profile);
      // ADR 019, 2026-10-09 amendment: the plan's name, its limits, usage
      // against them, and subscription history are plan data (w31-routine/388).
      const read = await f.read();
      expect(read).toEqual(withoutPlan(profile));
      expect(read).toMatchObject({ id: "usr_ada", username: "ada" });
      for (const field of PLAN_FIELDS) expect(read).not.toHaveProperty(field);
      expect(JSON.stringify(read)).not.toMatch(/ORGANIZATION|ledgersMax/);
    } finally {
      await f.close();
    }
  });
  it("returns a null defaultCurrency alike when none is saved (ADR026, w3-routine/m60/t001)", async () => {
    const { defaultCurrency: _, ...unset } = user;
    const f = await fixture(caller, true, [], unset);
    try {
      const profile = await (await f.rest()).json();
      expect(profile.defaultCurrency).toBeNull();
      expect((await f.gql()).data?.userProfile).toEqual(profile);
      expect(await f.read()).toEqual(withoutPlan(profile));
    } finally {
      await f.close();
    }
  });
  it("returns JSON null for a user that no longer exists", async () => {
    const f = await fixture(caller, false);
    try {
      const r = await f.rest();
      expect(r.status).toBe(200);
      expect(await r.json()).toBeNull();
      expect((await f.gql()).data?.userProfile).toBeNull();
      expect(await f.read()).toBeNull();
      expect(f.ledgers).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it("preserves the anonymous probe without reading account data", async () => {
    const f = await fixture();
    await f.close();
    // Explicit undefined would trigger the fixture's default caller.
    const server = await startV1TestServer({} as AppLayers, config);
    try {
      const r = await fetch(
        `${server.url}/api-gateway/v1/user-profile?userId=usr_ada`,
      );
      expect(r.status).toBe(200);
      expect(await r.json()).toBeNull();
      const schema = await schemaPromise;
      const g = await graphql({
        schema,
        source: `{userProfile{${fields}}}`,
        contextValue: {},
      });
      expect(g.data?.userProfile).toBeNull();
      expect(f.getById).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });
  it("refuses another user target as FORBIDDEN with an account-only hint before loading data", async () => {
    const f = await fixture();
    try {
      const rest = await f.rest("?userId=someone");
      expect(rest.status).toBe(403);
      expect(await rest.json()).toMatchObject({
        ok: false,
        error: {
          code: "FORBIDDEN",
          metadata: {
            reason: "relationship_denied",
            resourceType: "user",
            hint: "This operation reaches only the credential's own account.",
          },
        },
      });
      const gql = await f.gql('(userId:"someone")');
      const [error] = gql.errors ?? [];
      expect(error).toBeDefined();
      expect(formatError(error!.toJSON(), error!).extensions).toMatchObject({
        code: "FORBIDDEN",
        reason: "relationship_denied",
        resourceType: "user",
        hint: "This operation reaches only the credential's own account.",
      });
      await expect(f.read("?userId=someone")).rejects.toMatchObject({
        code: -32003,
        data: {
          code: "FORBIDDEN",
          hint: "This operation reaches only the credential's own account.",
        },
      });
      expect(f.getById).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  // w31-routine/037: empty or whitespace-only userId must be refused as BAD_USER_INPUT
  // across REST, GraphQL, and MCP — never FORBIDDEN unknown_resource or a
  // ledger-metadata hint.
  it.each(["", "  ", "\t", "\n"])(
    "refuses empty or whitespace-only userId=%j as BAD_USER_INPUT across REST, GraphQL, and MCP",
    async (blankUserId) => {
      const f = await fixture();
      const suffix = `?userId=${encodeURIComponent(blankUserId)}`;
      const expectedHint =
        "Omit userId to read your own profile, or pass your own user ID.";
      try {
        const rest = await f.rest(suffix);
        expect(rest.status).toBe(400);
        const restBody = await rest.json();
        expect(restBody).toMatchObject({
          ok: false,
          error: {
            code: "BAD_USER_INPUT",
            metadata: {
              field: "userId",
              hint: expectedHint,
            },
          },
        });
        expect(JSON.stringify(restBody)).not.toContain("/metadata");

        const gql = await f.gql(`(userId:${JSON.stringify(blankUserId)})`);
        expect(gql.data?.userProfile).toBeNull();
        const [error] = gql.errors ?? [];
        expect(error).toBeDefined();
        const formatted = formatError(error!.toJSON(), error!);
        expect(formatted.extensions).toMatchObject({
          code: "BAD_USER_INPUT",
          field: "userId",
          hint: expectedHint,
        });
        expect(JSON.stringify(formatted)).not.toContain("/metadata");

        const mcpFailure = await f.read(suffix).catch((err: unknown) => err);
        expect(mcpFailure).toMatchObject({
          code: -32602,
          data: {
            code: "BAD_USER_INPUT",
            hint: expectedHint,
          },
        });
        expect(String((mcpFailure as Error).message)).not.toContain(
          "/metadata",
        );
        expect(f.getById).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it("refuses a credential without read scope before loading data", async () => {
    const f = await fixture({ ...caller, scopes: new Set() });
    try {
      expect((await f.rest()).status).toBe(403);
      expect((await f.gql()).errors).toBeDefined();
      await expect(f.read()).rejects.toThrow();
      expect(f.getById).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});
