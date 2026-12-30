import "reflect-metadata";
import { graphql } from "graphql";
import { buildSchema, registerEnumType } from "type-graphql";
import { AccountResolver } from "../account-resolver";
import { AccountService } from "../../service/account-service";
import { ReportStatus } from "../../utils/report-status";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { Identity } from "@/server/api/identity";
import type { AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import { GooglePlayError } from "@/features/store-billing/client/google-play-api";
import { StoreProvider } from "@/features/store-billing/data/store-subscription-model";
import { StoreBillingService } from "@/features/store-billing/service/store-billing-service";
import { aStoreSubscription } from "@/features/store-billing/service/__tests__/test-fixtures";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
// The Beancount app's sign-in: every scope, on an account-wide grant.
const caller: Identity = {
  userId: "usr_ada",
  method: "oauth",
  oauthClientId: "beancount-mobile",
  scopes: new Set([
    "openid",
    "offline_access",
    "ledger.read",
    "ledger.write",
    "ledger.admin",
  ]),
};
// MCP withholds account deletion by directory policy (ADR 019, 2026-10-09
// amendment); `mcp-tool-list.test.ts` proves it.
const surfaces = ["rest", "gql"] as const;
let resolver: AccountResolver;
let schemaPromise: ReturnType<typeof buildSchema>;
registerEnumType(ReportStatus, { name: "ReportStatus" });

async function fixture(
  identity = caller,
  failure?: "billing" | "ledger" | "purged" | "google-play",
) {
  const rows = new Set([
    "user",
    "paid",
    "jwt",
    "oauth",
    "apikey",
    "plaid",
    "store",
    "store-identity",
    "email",
    "magic-link",
    "other-user",
  ]);
  const effects: string[] = [];
  const remove = (table: string) => async (_tx: unknown, userId: string) => {
    expect(userId).toBe("usr_ada");
    effects.push(table);
    rows.delete(table);
  };
  const getById = jest.fn(async () => ({
    id: "usr_ada",
    ledger_username: "ada",
  }));
  const models = {
    user: {
      getById,
      getByIdForUpdate: async () => null,
      deleteByUserId: remove("user"),
    },
    paidCustomer: {
      findByUserId: async () => [{ id: "paid" }],
      deleteByUserId: remove("paid"),
    },
    jwt: { deleteByUserId: remove("jwt") },
    oauthGrant: {
      revokeAllForUser: remove("oauth"),
      // w41 w1/m3/014: collaborators' grants pinned to a ledger the account
      // owned go once the deletion commits.
      revokePinnedToLedger: async (
        _db: unknown,
        ledgerRepoId: number,
        ledgerId: string,
      ) => {
        expect([ledgerRepoId, ledgerId]).toEqual([7, "ada/personal"]);
        effects.push("pinned-oauth");
      },
    },
    // w21/156: a deleted account's API keys go with it.
    apiKey: {
      deleteByUserId: remove("apikey"),
      revokePinnedToLedger: async (
        _db: unknown,
        ledgerRepoId: number,
        ledgerId: string,
      ) => {
        expect([ledgerRepoId, ledgerId]).toEqual([7, "ada/personal"]);
        effects.push("pinned-apikey");
      },
    },
    oidcIdentity: { deleteByUserId: remove("oidc") },
    plaidItem: { getByUserId: async () => [], deleteByUserId: remove("plaid") },
    // ADR 001 D10: Google Play renewals are cancelled first; then every
    // store purchase is released and the account's store tokens forgotten.
    storeSubscription: {
      findByUserId: async () => [
        aStoreSubscription({
          userId: "usr_ada",
          provider: StoreProvider.GOOGLE_PLAY,
          externalId: "play-token",
        }),
      ],
      releaseByUserId: remove("store"),
    },
    billingIdentity: { deleteByUserId: remove("store-identity") },
    receiptCleanup: { record: async () => undefined },
    emailToken: {
      deleteByUserId: async (userId: string) => remove("email")(null, userId),
    },
    magicLinkToken: {
      deleteByUserId: async (userId: string) =>
        remove("magic-link")(null, userId),
    },
  };
  const cancel = jest.fn(async () => {
    effects.push("cancel");
    return { success: failure !== "billing" };
  });
  const publisher = {
    subscription: async () => ({
      subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
      lineItems: [{ autoRenewingPlan: { autoRenewEnabled: true } }],
    }),
    cancelRenewal: jest.fn(async (token: string) => {
      expect(token).toBe("play-token");
      if (failure === "google-play") {
        throw new GooglePlayError(false, 503);
      }
      effects.push("google-play");
    }),
  };
  const db = {
    transaction: async (run: (tx: unknown) => Promise<void>) => {
      const before = new Set(rows);
      try {
        await run({});
      } catch (error) {
        rows.clear();
        for (const row of before) rows.add(row);
        throw error;
      }
    },
  };
  const deleteLedgerUser = jest.fn(async (username: string) => {
    expect(username).toBe("ada");
    effects.push("ledger");
    if (failure === "ledger") throw new Error("Ledger service unavailable");
    // A retry after a lost response: the user is already purged.
    if (failure === "purged")
      throw Object.assign(new Error("Not Found"), { status: 404 });
  });
  // The ledgers the account owns, read before the purge removes them.
  const listOwnedLedgers = jest.fn(async (username: string) => {
    expect(username).toBe("ada");
    if (failure === "purged")
      throw Object.assign(new Error("Not Found"), { status: 404 });
    return {
      data: {
        success: true,
        data: [
          {
            id: 7,
            full_name: "ada/personal",
            created_at: "2024-01-01T00:00:00Z",
          },
        ],
      },
    };
  });
  const service = new AccountService(
    models as never,
    db as never,
    {
      listSubscriptions: async () => [
        { id: "sub_live", clientId: "client", status: "active" },
        { id: "sub_ended", clientId: "client", status: "canceled" },
      ],
      deleteSubscription: cancel,
    } as never,
    {
      getAdminClient: () => ({
        ledgers: { listUserLedgers: listOwnedLedgers },
        admin: { deleteUser: deleteLedgerUser },
      }),
    } as never,
    {} as never,
    new AuthorizationService(
      new SourceBackedRelationshipEvaluator(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      ),
    ),
    new StoreBillingService(models as never, db as never, {} as never, {
      appStore: {} as never,
      googlePlay: { publisher: publisher as never, pushes: {} as never },
    }),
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
  return {
    rows,
    url: rest.url,
    effects,
    cancel,
    getById,
    delete: async (surface: (typeof surfaces)[number]) => {
      if (surface === "rest") {
        const r = await fetch(`${rest.url}/api-gateway/v1/account`, {
          method: "DELETE",
        });
        return { success: r.ok, result: await r.json() };
      }
      const r = await graphql({
        schema,
        source: "mutation{deleteAccount}",
        contextValue: {
          identity,
          userId: identity.userId,
          getCurrentIdentity: () => identity,
        },
      });
      return { success: !r.errors, result: r.data?.deleteAccount };
    },
    close: async () => {
      await rest.close();
    },
  };
}

describe("account deletion through real transports and the existing cleanup service", () => {
  it.each(surfaces)(
    "%s preserves OAuth eligibility and all cleanup effects",
    async (surface) => {
      const f = await fixture();
      try {
        expect(await f.delete(surface)).toEqual({
          success: true,
          result: true,
        });
        // w21/157: the ledger purge first, then what cannot be undone.
        expect(f.effects).toEqual([
          "ledger",
          "google-play",
          "cancel",
          "plaid",
          "paid",
          "jwt",
          "oauth",
          "apikey",
          "oidc",
          "store",
          "store-identity",
          "user",
          "pinned-oauth",
          "pinned-apikey",
          "email",
          "magic-link",
        ]);
        expect([...f.rows]).toEqual(["other-user"]);
        expect(f.cancel).toHaveBeenCalledTimes(1);
        expect(f.cancel).toHaveBeenCalledWith("sub_live", "usr_ada", "client");
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "%s rejects API keys before any account lookup or cleanup",
    async (surface) => {
      const f = await fixture({
        ...caller,
        method: "apikey",
        scopes: new Set(["ledger.admin"]),
      });
      try {
        expect((await f.delete(surface)).success).toBe(false);
        expect(f.effects).toEqual([]);
        expect(f.getById).not.toHaveBeenCalled();
        expect([...f.rows]).toEqual([
          "user",
          "paid",
          "jwt",
          "oauth",
          "apikey",
          "plaid",
          "store",
          "store-identity",
          "email",
          "magic-link",
          "other-user",
        ]);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "%s deletes for a browser session and refuses a CLI sign-in before any account lookup or cleanup",
    async (surface) => {
      const session = { ...caller, method: "session", scopes: new Set() };
      const cli = await fixture({ ...session, cli: true } as Identity);
      try {
        expect((await cli.delete(surface)).success).toBe(false);
        expect(cli.effects).toEqual([]);
        expect(cli.getById).not.toHaveBeenCalled();
      } finally {
        await cli.close();
      }
      const browser = await fixture({ ...session, cli: false } as Identity);
      try {
        expect((await browser.delete(surface)).success).toBe(true);
        expect([...browser.rows]).toEqual(["other-user"]);
      } finally {
        await browser.close();
      }
    },
  );
  it.each(
    surfaces.flatMap((surface) =>
      (
        [
          ["an openid-only", { scopes: new Set(["openid"]) }],
          ["a ledger-pinned", { ledgerScope: "ada/personal" }],
        ] as const
      ).map(([label, narrowed]) => [surface, label, narrowed] as const),
    ),
  )(
    "%s refuses %s OAuth token before any account lookup or cleanup",
    async (surface, _label, narrowed) => {
      const f = await fixture({ ...caller, ...narrowed });
      try {
        expect((await f.delete(surface)).success).toBe(false);
        expect(f.effects).toEqual([]);
        expect(f.getById).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "%s stops at failed subscription cancellation",
    async (surface) => {
      const f = await fixture(caller, "billing");
      try {
        expect((await f.delete(surface)).success).toBe(false);
        expect(f.effects).toEqual(["ledger", "google-play", "cancel"]);
        expect([...f.rows]).toEqual([
          "user",
          "paid",
          "jwt",
          "oauth",
          "apikey",
          "plaid",
          "store",
          "store-identity",
          "email",
          "magic-link",
          "other-user",
        ]);
      } finally {
        await f.close();
      }
    },
  );
  // ADR 001 D10: a Google Play subscription that would keep billing a
  // deleted account stops the deletion, retryably, before Stripe or a row.
  it.each(surfaces)(
    "%s stops, retryably, at a failed Google Play cancellation",
    async (surface) => {
      const f = await fixture(caller, "google-play");
      try {
        const { success, result } = await f.delete(surface);
        expect(success).toBe(false);
        if (surface === "rest") {
          expect(result).toMatchObject({
            error: { code: "SERVICE_UNAVAILABLE" },
          });
        }
        expect(f.effects).toEqual(["ledger"]);
        expect(f.cancel).not.toHaveBeenCalled();
        expect([...f.rows]).toEqual([
          "user",
          "paid",
          "jwt",
          "oauth",
          "apikey",
          "plaid",
          "store",
          "store-identity",
          "email",
          "magic-link",
          "other-user",
        ]);
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "%s leaves billing, banks and rows alone when ledger-user deletion fails",
    async (surface) => {
      const f = await fixture(caller, "ledger");
      try {
        expect((await f.delete(surface)).success).toBe(false);
        expect([...f.rows]).toEqual([
          "user",
          "paid",
          "jwt",
          "oauth",
          "apikey",
          "plaid",
          "store",
          "store-identity",
          "email",
          "magic-link",
          "other-user",
        ]);
        // w21/157: nothing irreversible ran before the purge failed.
        expect(f.effects).toEqual(["ledger"]);
        expect(f.cancel).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it.each(surfaces)(
    "%s completes a retry whose ledger purge already happened",
    async (surface) => {
      const f = await fixture(caller, "purged");
      try {
        expect(await f.delete(surface)).toEqual({
          success: true,
          result: true,
        });
        expect([...f.rows]).toEqual(["other-user"]);
        expect(f.cancel).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );
  it("rejects target selectors instead of deleting a different account", async () => {
    const f = await fixture();
    try {
      const rest = await fetch(
        `${f.url}/api-gateway/v1/account?userId=other-user`,
        { method: "DELETE" },
      );
      expect(rest.status).toBe(400);
      expect(f.getById).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});
