import { SubscriptionTier } from "@/features/stripe/service/stripe";
import type { Identity } from "@/server/api/identity";
import { ErrorCategory } from "@/shared/errors";
import type { IAppStoreSubscriptionReader } from "../../client/app-store-api";
import {
  AppStoreVerificationError,
  type IAppStoreVerifier,
} from "../../client/app-store-verifier";
import {
  aRenewalInfo,
  aTransaction,
  testChain,
  testVerifier,
} from "../../client/__tests__/app-store-test-chain";
import {
  StoreEnvironment,
  StoreProvider,
  StoreSubscriptionStatus,
} from "../../data/store-subscription-model";
import { grantedTier } from "../store-subscription-grant";
import { maskEmail } from "../store-billing-service";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "./in-memory-store-billing";

/** Between the recorded purchase and its first sandbox renewal. */
const NOW = new Date(aTransaction().purchaseDate + 6 * 60 * 60 * 1000);
const TOKEN = aTransaction().appAccountToken;

const chain = testChain();
const alice: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
};
const bob: Identity = {
  userId: "usr_bob",
  method: "session",
  scopes: new Set(),
};

function setup(
  options: {
    reader?: IAppStoreSubscriptionReader | null;
    verifier?: IAppStoreVerifier;
  } = {},
) {
  const store = inMemoryStoreBilling({
    usr_alice: "alice@example.com",
    usr_bob: "bob@example.org",
  });
  const service = storeBillingService(store.models, {
    appStore: {
      verifier: options.verifier ?? testVerifier(chain),
      reader: options.reader ?? null,
    },
    now: NOW,
  });
  const confirm = (identity: Identity, transaction: object = aTransaction()) =>
    service.confirmStorePurchase(identity, {
      provider: StoreProvider.APP_STORE,
      signedTransaction: chain.sign(transaction),
    });
  return { store, service, confirm };
}

describe("confirmStorePurchase for the App Store (ADR 001 D7, D8, D9)", () => {
  it("stores a valid sandbox purchase as an active sandbox row that grants its tier", async () => {
    const { store, confirm } = setup();
    store.identify("usr_alice", TOKEN);

    const confirmed = await confirm(alice);

    expect(confirmed).toEqual({
      provider: StoreProvider.APP_STORE,
      environment: StoreEnvironment.SANDBOX,
      productId: "io.beancount.premium.monthly",
      tier: SubscriptionTier.PREMIUM,
      interval: "month",
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: new Date(aTransaction().expiresDate),
      willRenew: true,
      grantsPlan: true,
    });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      environment: StoreEnvironment.SANDBOX,
      externalId: aTransaction().originalTransactionId,
      status: StoreSubscriptionStatus.ACTIVE,
    });
    expect(grantedTier(store.rows[0], NOW)).toBe(SubscriptionTier.PREMIUM);
  });

  it("records a production purchase apart from the same sandbox purchase", async () => {
    const { store, confirm } = setup();
    store.identify("usr_alice", TOKEN);

    await confirm(alice);
    await confirm(alice, aTransaction({ environment: "Production" }));

    expect(store.rows.map((row) => row.environment).sort()).toEqual([
      StoreEnvironment.PRODUCTION,
      StoreEnvironment.SANDBOX,
    ]);
  });

  it.each([
    ["another app's bundle", { bundleId: "com.example.other" }],
    ["a product outside the catalog", { productId: "io.beancount.lifetime" }],
    ["Xcode's local StoreKit environment", { environment: "Xcode" }],
  ])("refuses %s with nothing written", async (_case, overrides) => {
    const { store, confirm } = setup();
    store.identify("usr_alice", TOKEN);

    await expect(confirm(alice, aTransaction(overrides))).rejects.toMatchObject(
      {
        category: ErrorCategory.BAD_USER_INPUT,
        metadata: { field: "signedTransaction" },
      },
    );
    expect(store.rows).toEqual([]);
  });

  it("refuses a purchase signed by anyone but the App Store, with nothing written", async () => {
    const { store, service } = setup();

    await expect(
      service.confirmStorePurchase(alice, {
        provider: StoreProvider.APP_STORE,
        signedTransaction: testChain().sign(aTransaction()),
      }),
    ).rejects.toMatchObject({ category: ErrorCategory.BAD_USER_INPUT });
    expect(store.rows).toEqual([]);
  });

  it("refuses a purchase whose token names another account, and records it for that account", async () => {
    const { store, service, confirm } = setup();
    store.identify("usr_alice", TOKEN);

    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
      metadata: {
        reason: "PURCHASE_OWNED_ELSEWHERE",
        provider: StoreProvider.APP_STORE,
        ownerEmail: "a***@e***.com",
      },
    });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      externalId: aTransaction().originalTransactionId,
      status: StoreSubscriptionStatus.ACTIVE,
    });
    await expect(service.grantedStoreTiers("usr_alice")).resolves.toEqual([
      SubscriptionTier.PREMIUM,
    ]);
    await expect(service.grantedStoreTiers("usr_bob")).resolves.toEqual([]);

    // Presented again, it is refused again and changes nothing.
    const before = structuredClone(store.rows);
    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
    });
    expect(store.rows).toEqual(before);
  });

  it("asks for a retry when the purchase cannot be recorded for its buyer", async () => {
    const { store, confirm } = setup();
    store.identify("usr_alice", TOKEN);
    jest
      .spyOn(store.models.storeSubscription, "upsert")
      .mockRejectedValueOnce(new Error("connection terminated"));

    const refused = await confirm(bob).catch((error: unknown) => error);

    expect(refused).toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
      metadata: { retryAfter: 60 },
    });
    expect(refused).not.toHaveProperty("metadata.ownerEmail");
    expect(store.rows).toEqual([]);

    // The app retries: the purchase is recorded then.
    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
    });
    expect(store.rows[0].userId).toBe("usr_alice");
  });

  it("claims a purchase stored unclaimed in newer state for its buyer", async () => {
    const { store, confirm } = setup();
    // The token was unknown when the newer state was stored.
    await confirm(
      alice,
      aTransaction({ signedDate: aTransaction().signedDate + 60_000 }),
    );
    store.rows[0].userId = null;
    store.identify("usr_alice", TOKEN);
    const before = structuredClone(store.rows[0]);

    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
    });

    expect(store.rows).toEqual([{ ...before, userId: "usr_alice" }]);
  });

  it("keeps a refunded purchase refunded when another account presents it", async () => {
    const { store, confirm } = setup();
    store.identify("usr_alice", TOKEN);
    await confirm(
      alice,
      aTransaction({
        revocationDate: aTransaction().purchaseDate + 60 * 60 * 1000,
        revocationReason: 0,
        signedDate: aTransaction().signedDate + 60_000,
      }),
    );
    const before = structuredClone(store.rows);

    await expect(confirm(bob)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
    });

    expect(store.rows).toEqual(before);
    expect(store.rows[0].status).toBe(StoreSubscriptionStatus.REVOKED);
  });

  it("answers another account's purchase outside the catalog with the conflict, with nothing written", async () => {
    const { store, confirm } = setup();
    store.identify("usr_alice", TOKEN);

    await expect(
      confirm(bob, aTransaction({ productId: "io.beancount.lifetime" })),
    ).rejects.toMatchObject({ category: ErrorCategory.CONFLICT });
    expect(store.rows).toEqual([]);
  });

  it("is idempotent when the same purchase is presented twice", async () => {
    const { store, confirm } = setup();
    store.identify("usr_alice", TOKEN);

    const first = await confirm(alice);
    const second = await confirm(alice);

    expect(second).toEqual(first);
    expect(store.rows).toHaveLength(1);
  });

  it("answers another account's purchase with the conflict and never transfers it", async () => {
    const { store, confirm } = setup();
    // Bought before sign-in, so no token: Alice claimed it first.
    const untokened = aTransaction({ appAccountToken: undefined });
    await confirm(alice, untokened);

    await expect(confirm(bob, untokened)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
      metadata: { ownerEmail: "a***@e***.com" },
    });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].userId).toBe("usr_alice");
  });

  describe("when an untokened purchase renews after its owner's plan lapsed", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const renewed = aTransaction({ appAccountToken: undefined });
    const lapsed = {
      ...renewed,
      purchaseDate: renewed.purchaseDate - 40 * DAY,
      expiresDate: renewed.purchaseDate - 10 * DAY,
      signedDate: renewed.signedDate - 40 * DAY,
    };

    it("stores the newer state for its owner before refusing another account", async () => {
      const { store, service, confirm } = setup();
      await confirm(alice, lapsed);
      expect(store.rows[0].status).toBe(StoreSubscriptionStatus.EXPIRED);

      await expect(confirm(bob, renewed)).rejects.toMatchObject({
        category: ErrorCategory.CONFLICT,
        metadata: {
          reason: "PURCHASE_OWNED_ELSEWHERE",
          ownerEmail: "a***@e***.com",
        },
      });

      expect(store.rows).toHaveLength(1);
      expect(store.rows[0]).toMatchObject({
        userId: "usr_alice",
        status: StoreSubscriptionStatus.ACTIVE,
        accessEndsAt: new Date(renewed.expiresDate),
      });
      await expect(service.grantedStoreTiers("usr_alice")).resolves.toEqual([
        SubscriptionTier.PREMIUM,
      ]);
      await expect(service.grantedStoreTiers("usr_bob")).resolves.toEqual([]);
    });

    it("asks for a retry when the newer state cannot be stored", async () => {
      const { store, confirm } = setup();
      await confirm(alice, lapsed);
      const before = structuredClone(store.rows);
      jest
        .spyOn(store.models.storeSubscription, "upsert")
        .mockRejectedValueOnce(new Error("connection terminated"));

      const refused = await confirm(bob, renewed).catch(
        (error: unknown) => error,
      );

      expect(refused).toMatchObject({
        category: ErrorCategory.SERVICE_UNAVAILABLE,
        metadata: { retryAfter: 60 },
      });
      expect(refused).not.toHaveProperty("metadata.ownerEmail");
      expect(store.rows).toEqual(before);
    });

    it("keeps the owner's newer state when another account presents older evidence", async () => {
      const { store, confirm } = setup();
      await confirm(alice, renewed);
      const before = structuredClone(store.rows);

      await expect(confirm(bob, lapsed)).rejects.toMatchObject({
        category: ErrorCategory.CONFLICT,
      });

      expect(store.rows).toEqual(before);
    });
  });

  it("refuses when another account took the purchase between the check and the write", async () => {
    const { store, confirm } = setup();
    const untokened = aTransaction({ appAccountToken: undefined });
    await confirm(alice, untokened);
    // Bob's read ran before Alice's write landed.
    jest
      .spyOn(store.models.storeSubscription, "find")
      .mockResolvedValueOnce(null);

    await expect(confirm(bob, untokened)).rejects.toMatchObject({
      category: ErrorCategory.CONFLICT,
      metadata: { ownerEmail: "a***@e***.com" },
    });
    expect(store.rows[0].userId).toBe("usr_alice");
  });

  it("ends a refunded purchase's access at the refund (ADR 001 D11)", async () => {
    const { store, confirm } = setup();
    store.identify("usr_alice", TOKEN);
    const refundedAt = aTransaction().purchaseDate + 60 * 60 * 1000;

    const confirmed = await confirm(
      alice,
      aTransaction({ revocationDate: refundedAt, revocationReason: 0 }),
    );

    expect(confirmed).toMatchObject({
      status: StoreSubscriptionStatus.REVOKED,
      accessEndsAt: new Date(refundedAt),
      willRenew: false,
      grantsPlan: false,
    });
    expect(store.rows[0].revokedAt).toEqual(new Date(refundedAt));
  });

  it("gives a purchase with no known token to the account that presents it", async () => {
    const { store, confirm } = setup();

    await confirm(bob);

    expect(store.rows[0].userId).toBe("usr_bob");
  });

  it("lets the first signed-in account claim a purchase stored unclaimed", async () => {
    const { store, confirm } = setup();
    // A notification stored newer state before anyone presented the purchase.
    await store.models.storeSubscription.upsert({} as never, {
      userId: null,
      provider: StoreProvider.APP_STORE,
      environment: StoreEnvironment.SANDBOX,
      externalId: aTransaction().originalTransactionId,
      replacedById: null,
      productId: "io.beancount.premium.monthly",
      basePlanId: null,
      tier: SubscriptionTier.PREMIUM,
      cycle: "month",
      providerStatus: "1",
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: new Date(aTransaction().expiresDate),
      willRenew: false,
      pendingProductId: null,
      acknowledgedAt: null,
      revokedAt: null,
      providerUpdatedAt: new Date(aTransaction().signedDate + 60_000),
      lastVerifiedAt: NOW,
    });

    const claimed = await confirm(bob);

    expect(store.rows).toHaveLength(1);
    // Bob owns it now, and the newer state stays.
    expect(store.rows[0]).toMatchObject({
      userId: "usr_bob",
      willRenew: false,
    });
    expect(claimed.willRenew).toBe(false);
  });

  it("re-reads the subscription from the App Store when it can", async () => {
    const reader: IAppStoreSubscriptionReader = {
      read: jest.fn(async () => ({
        status: 1,
        signedTransactionInfo: chain.sign(
          aTransaction({ signedDate: aTransaction().signedDate + 1000 }),
        ),
        signedRenewalInfo: chain.sign(
          aRenewalInfo({
            autoRenewProductId: "io.beancount.premium.yearly",
            signedDate: aTransaction().signedDate + 1000,
          }),
        ),
      })),
    };
    const { store, confirm } = setup({ reader });
    store.identify("usr_alice", TOKEN);

    await confirm(alice);

    expect(reader.read).toHaveBeenCalledWith(
      StoreEnvironment.SANDBOX,
      aTransaction().originalTransactionId,
    );
    expect(store.rows[0]).toMatchObject({
      providerStatus: "1",
      willRenew: true,
      pendingProductId: "io.beancount.premium.yearly",
    });
  });

  describe("when only Apple's current transaction carries a token", () => {
    const untokened = aTransaction({ appAccountToken: undefined });
    const readerOfCurrent = (): IAppStoreSubscriptionReader => ({
      read: async () => ({
        status: 1,
        signedTransactionInfo: chain.sign(
          aTransaction({ signedDate: aTransaction().signedDate + 1000 }),
        ),
        signedRenewalInfo: null,
      }),
    });

    it("records the purchase for the account it names and refuses another", async () => {
      const { store, service, confirm } = setup({ reader: readerOfCurrent() });
      store.identify("usr_alice", TOKEN);

      await expect(confirm(bob, untokened)).rejects.toMatchObject({
        category: ErrorCategory.CONFLICT,
        metadata: {
          reason: "PURCHASE_OWNED_ELSEWHERE",
          ownerEmail: "a***@e***.com",
        },
      });

      expect(store.rows.map((row) => row.userId)).toEqual(["usr_alice"]);
      await expect(service.grantedStoreTiers("usr_alice")).resolves.toEqual([
        SubscriptionTier.PREMIUM,
      ]);
      await expect(confirm(alice, untokened)).resolves.toMatchObject({
        grantsPlan: true,
      });
    });

    it("leaves a purchase with the owner already stored", async () => {
      const { store, confirm } = setup({ reader: readerOfCurrent() });
      // Nobody had the token when Bob claimed the purchase.
      await confirm(bob, untokened);
      store.identify("usr_alice", TOKEN);

      await expect(confirm(bob, untokened)).resolves.toMatchObject({
        grantsPlan: true,
      });

      expect(store.rows.map((row) => row.userId)).toEqual(["usr_bob"]);
    });
  });

  it("falls back to the signed transaction when the App Store cannot be read", async () => {
    const reader: IAppStoreSubscriptionReader = {
      read: jest.fn(async () => {
        throw new Error("socket hang up");
      }),
    };
    const { store, confirm } = setup({ reader });
    store.identify("usr_alice", TOKEN);

    await confirm(alice);

    expect(store.rows[0]).toMatchObject({
      providerStatus: "transaction",
      status: StoreSubscriptionStatus.ACTIVE,
    });
  });

  it("refuses a re-read the App Store did not sign", async () => {
    const reader: IAppStoreSubscriptionReader = {
      read: async () => ({
        status: 1,
        signedTransactionInfo: testChain().sign(aTransaction()),
        signedRenewalInfo: null,
      }),
    };
    const { store, confirm } = setup({ reader });

    await expect(confirm(alice)).rejects.toMatchObject({
      category: ErrorCategory.BAD_USER_INPUT,
    });
    expect(store.rows).toEqual([]);
  });

  it("asks for a retry when Apple's revocation check is unreachable", async () => {
    const verifier: IAppStoreVerifier = {
      transaction: async () => {
        throw new AppStoreVerificationError(true);
      },
      renewalInfo: jest.fn(),
      notification: jest.fn(),
    };
    const { store, confirm } = setup({ verifier });

    await expect(confirm(alice)).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
    });
    expect(store.rows).toEqual([]);
  });

  it.each([
    [
      "a Google Play purchase without its purchase token",
      { provider: StoreProvider.GOOGLE_PLAY, signedTransaction: "x" },
      "purchaseToken",
    ],
    [
      "an App Store purchase without its transaction",
      { provider: StoreProvider.APP_STORE, signedTransaction: "  " },
      "signedTransaction",
    ],
  ])("refuses %s", async (_case, input, field) => {
    const { store, service } = setup();

    await expect(
      service.confirmStorePurchase(alice, input),
    ).rejects.toMatchObject({
      category: ErrorCategory.BAD_USER_INPUT,
      metadata: { field },
    });
    expect(store.rows).toEqual([]);
  });

  it("asks the PDP once, for the caller's own billing, before reading the purchase", async () => {
    const store = inMemoryStoreBilling();
    const order: string[] = [];
    const authorizeOrThrow = jest.fn(async () => {
      order.push("authorize");
    });
    const verifier = testVerifier(chain);
    const transaction = verifier.transaction.bind(verifier);
    verifier.transaction = async (signed) => {
      order.push("verify");
      return transaction(signed);
    };
    const service = storeBillingService(store.models, {
      appStore: { verifier, reader: null },
      now: NOW,
      authorization: { authorizeOrThrow } as never,
    });

    await service.confirmStorePurchase(alice, {
      provider: StoreProvider.APP_STORE,
      signedTransaction: chain.sign(aTransaction()),
    });

    expect(authorizeOrThrow).toHaveBeenCalledTimes(1);
    expect(authorizeOrThrow).toHaveBeenCalledWith({
      principal: alice,
      action: "user.billing.store_purchase.confirm",
      resource: "user:usr_alice",
    });
    expect(order).toEqual(["authorize", "verify"]);
  });

  it("writes nothing for a credential that may not manage billing", async () => {
    const { store, confirm } = setup();

    await expect(confirm({ ...alice, method: "apikey" })).rejects.toMatchObject(
      { category: ErrorCategory.FORBIDDEN },
    );
    expect(store.rows).toEqual([]);
  });
});

describe("maskEmail", () => {
  it.each([
    ["alice@example.com", "a***@e***.com"],
    ["bob@mail.example.co.uk", "b***@m***.example.co.uk"],
    ["x@localhost", "x***@l***"],
    ["not-an-address", "***"],
  ])("masks %s as %s", (email, masked) => {
    expect(maskEmail(email)).toBe(masked);
  });
});
