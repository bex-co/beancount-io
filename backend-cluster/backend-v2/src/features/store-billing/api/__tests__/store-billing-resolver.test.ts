import "reflect-metadata";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import type { Identity } from "@/server/api/identity";
import {
  aTransaction,
  testChain,
  testVerifier,
} from "../../client/__tests__/app-store-test-chain";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "../../service/__tests__/in-memory-store-billing";
import {
  aPlaySubscription,
  PLAY_RENEWS_AT,
  PLAY_TOKEN,
} from "../../client/__tests__/google-play-fixtures";
import { fakeGooglePlay } from "../../service/__tests__/google-play-fakes";
import { StoreBillingResolver } from "../store-billing-resolver";

const chain = testChain();
const NOW = new Date(aTransaction().purchaseDate + 60_000);

// One schema for the file: building type-graphql's schema again re-reads
// its global metadata. Each test gets its own resolver and store.
let resolver: StoreBillingResolver;
const schema = buildSchema({
  resolvers: [StoreBillingResolver],
  container: { get: () => resolver },
});

function api() {
  const store = inMemoryStoreBilling({ usr_alice: "alice@example.com" });
  const google = fakeGooglePlay({ [PLAY_TOKEN]: aPlaySubscription() });
  resolver = new StoreBillingResolver(
    storeBillingService(store.models, {
      appStore: { verifier: testVerifier(chain), reader: null },
      googlePlay: google.access,
      now: NOW,
    }),
  );
  const run = async (
    source: string,
    identity?: Identity,
    variableValues?: Record<string, unknown>,
  ) =>
    graphql({
      schema: await schema,
      source,
      variableValues,
      contextValue: { identity, getCurrentIdentity: () => identity },
    });
  return { store, run };
}

const READ = `query {
  storeBillingIdentity { appleAppAccountToken googleObfuscatedAccountId }
}`;

const CONFIRM = `mutation Confirm($input: ConfirmStorePurchaseInput!) {
  confirmStorePurchase(input: $input) {
    provider environment productId tier interval status accessEndsAt
    willRenew grantsPlan
  }
}`;

const confirmInput = (transaction: object = aTransaction()) => ({
  input: { provider: "APP_STORE", signedTransaction: chain.sign(transaction) },
});

const oauthFrom = (oauthClientId: string): Identity => ({
  userId: "usr_alice",
  method: "oauth",
  oauthClientId,
  scopes: new Set(),
});

const session: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
};

describe("Query.storeBillingIdentity (ADR 001 D13)", () => {
  it("answers the app's OAuth credential", async () => {
    const result = await api().run(READ, oauthFrom("beancount-mobile"));

    expect(result.errors).toBeUndefined();
    expect(result.data?.storeBillingIdentity).toEqual({
      appleAppAccountToken: "00000000-0000-4000-8000-000000000100",
      googleObfuscatedAccountId: "google-usr_alice",
    });
  });

  it("answers a browser session", async () => {
    const result = await api().run(READ, session);

    expect(result.errors).toBeUndefined();
  });

  it("refuses another OAuth client", async () => {
    const result = await api().run(READ, oauthFrom("discourse-forum"));

    expect(result.errors?.[0]?.message).toBe(
      "Managing billing requires a full signed-in session",
    );
  });

  it("refuses an anonymous caller", async () => {
    const result = await api().run(READ);

    expect(result.data).toBeNull();
    expect(result.errors).toHaveLength(1);
  });
});

describe("Mutation.confirmStorePurchase (ADR 001 D7, D13)", () => {
  it("confirms the app's purchase and reports the plan it grants", async () => {
    const { store, run } = api();

    const result = await run(
      CONFIRM,
      oauthFrom("beancount-mobile"),
      confirmInput(),
    );

    expect(result.errors).toBeUndefined();
    expect(result.data?.confirmStorePurchase).toEqual({
      provider: "APP_STORE",
      environment: "SANDBOX",
      productId: "io.beancount.premium.monthly",
      tier: "PREMIUM",
      interval: "month",
      status: "ACTIVE",
      accessEndsAt: new Date(aTransaction().expiresDate).toISOString(),
      willRenew: true,
      grantsPlan: true,
    });
    expect(store.rows).toHaveLength(1);
  });

  it("confirms a Google Play purchase from its purchase token", async () => {
    const { store, run } = api();

    const result = await run(CONFIRM, oauthFrom("beancount-mobile"), {
      input: { provider: "GOOGLE_PLAY", purchaseToken: PLAY_TOKEN },
    });

    expect(result.errors).toBeUndefined();
    expect(result.data?.confirmStorePurchase).toEqual({
      provider: "GOOGLE_PLAY",
      environment: "SANDBOX",
      productId: "premium",
      tier: "PREMIUM",
      interval: "month",
      status: "ACTIVE",
      accessEndsAt: PLAY_RENEWS_AT.toISOString(),
      willRenew: true,
      grantsPlan: true,
    });
    expect(store.rows[0]).toMatchObject({ externalId: PLAY_TOKEN });
  });

  it("refuses another OAuth client with nothing written", async () => {
    const { store, run } = api();

    const result = await run(
      CONFIRM,
      oauthFrom("discourse-forum"),
      confirmInput(),
    );

    expect(result.errors?.[0]?.originalError).toMatchObject({
      category: "FORBIDDEN",
    });
    expect(store.rows).toEqual([]);
  });

  it("carries the owner's masked email on the ownership conflict", async () => {
    const { run } = api();
    const untokened = aTransaction({ appAccountToken: undefined });
    await run(CONFIRM, session, confirmInput(untokened));

    const result = await run(
      CONFIRM,
      { ...session, userId: "usr_bob" },
      confirmInput(untokened),
    );

    expect(result.errors?.[0]?.originalError).toMatchObject({
      category: "CONFLICT",
      metadata: {
        reason: "PURCHASE_OWNED_ELSEWHERE",
        provider: "APP_STORE",
        ownerEmail: "a***@e***.com",
      },
    });
  });
});
