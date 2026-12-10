import { SubscriptionTier } from "@/features/stripe/service/stripe";
import { AuthorizationService } from "@/server/api/authorization";
import { ErrorCategory } from "@/shared/errors";
import type { IAppStoreSubscriptionReader } from "../../client/app-store-api";
import {
  AppStoreVerificationError,
  type IAppStoreVerifier,
} from "../../client/app-store-verifier";
import {
  aRenewalInfo,
  aTransaction,
  type TestChain,
  testChain,
  testVerifier,
} from "../../client/__tests__/app-store-test-chain";
import {
  StoreEnvironment,
  StoreProvider,
  StoreSubscriptionStatus,
} from "../../data/store-subscription-model";
import { APP_STORE_APP_APPLE_ID, APP_STORE_BUNDLE_ID } from "../store-catalog";
import { grantedTier } from "../store-subscription-grant";
import { StoreBillingService } from "../store-billing-service";
import { inMemoryStoreBilling } from "./in-memory-store-billing";

/*
 * App Store Server Notifications V2 (ADR 001 D3, D7, D11).
 *
 * No real notification has reached the backend yet: its URL answered 404
 * until this endpoint. Each fixture is the notification Apple documents for
 * its type, built around the recorded sandbox purchase (redacted) and signed
 * by a test chain generated at run time.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PURCHASED = aTransaction().purchaseDate;
const EXPIRES = aTransaction().expiresDate;
const TOKEN = aTransaction().appAccountToken;
const NOW = new Date(PURCHASED + 6 * HOUR);

const chain = testChain();

/** The renewal that follows the recorded purchase. */
const RENEWED = {
  transactionId: "2000000000000003",
  webOrderLineItemId: "2000000000000004",
  purchaseDate: EXPIRES,
  expiresDate: EXPIRES + DAY,
  transactionReason: "RENEWAL",
};
const REFUNDED = PURCHASED + 2 * HOUR;
const GRACE_ENDS = EXPIRES + 3 * DAY;

interface NotificationFixture {
  notificationType: string;
  subtype?: string;
  /** Apple's subscription status in `data.status`. */
  status?: number;
  /** When Apple signed it; the readings inside are signed then too. */
  signedDate?: number;
  /** The recorded transaction's changes; null for no transaction. */
  transaction?: Record<string, unknown> | null;
  renewal?: Record<string, unknown> | null;
  /** In place of `data`, for a notification about no subscription. */
  instead?: Record<string, unknown>;
}

let delivered = 0;

/** A notification as App Store Connect delivers it: its `signedPayload`. */
function signedPayload(
  fixture: NotificationFixture,
  options: { uuid?: string; signer?: TestChain } = {},
): string {
  const signer = options.signer ?? chain;
  const signedDate = fixture.signedDate ?? PURCHASED + MINUTE;
  delivered += 1;
  const data = fixture.instead
    ? undefined
    : {
        appAppleId: APP_STORE_APP_APPLE_ID,
        bundleId: APP_STORE_BUNDLE_ID,
        bundleVersion: "1.20261210.1",
        environment: "Sandbox",
        status: fixture.status,
        signedTransactionInfo:
          fixture.transaction === null
            ? undefined
            : signer.sign(aTransaction({ signedDate, ...fixture.transaction })),
        signedRenewalInfo:
          fixture.renewal === null || fixture.transaction === null
            ? undefined
            : signer.sign(aRenewalInfo({ signedDate, ...fixture.renewal })),
      };
  return signer.sign({
    notificationType: fixture.notificationType,
    subtype: fixture.subtype,
    notificationUUID:
      options.uuid ??
      `00000000-0000-4000-8000-${String(delivered).padStart(12, "0")}`,
    version: "2.0",
    signedDate,
    data,
    ...fixture.instead,
  });
}

function setup(
  options: {
    reader?: IAppStoreSubscriptionReader;
    verifier?: IAppStoreVerifier;
  } = {},
) {
  const store = inMemoryStoreBilling({ usr_alice: "alice@example.com" });
  const service = new StoreBillingService(
    store.models,
    {} as never,
    new AuthorizationService({
      check: async ({ user, object }) => user === object,
    }),
    {
      verifier: options.verifier ?? testVerifier(chain),
      reader: options.reader ?? null,
    },
    () => NOW,
  );
  const notify = (payload: string) =>
    service.handleAppStoreNotification(payload);
  return { store, service, notify };
}

interface Expected {
  productId?: string;
  status: StoreSubscriptionStatus;
  accessEndsAt: number | null;
  willRenew: boolean;
  pendingProductId?: string | null;
  revokedAt?: number | null;
  /** The plan the row grants a minute after Apple signed the notification. */
  grants: SubscriptionTier | null;
}

/** Every subscription notification type and subtype Apple sends. */
const SUBSCRIPTION_NOTIFICATIONS: [string, NotificationFixture, Expected][] = [
  [
    "SUBSCRIBED INITIAL_BUY",
    { notificationType: "SUBSCRIBED", subtype: "INITIAL_BUY", status: 1 },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "SUBSCRIBED RESUBSCRIBE",
    {
      notificationType: "SUBSCRIBED",
      subtype: "RESUBSCRIBE",
      status: 1,
      signedDate: EXPIRES + 2 * DAY,
      transaction: {
        ...RENEWED,
        purchaseDate: EXPIRES + 2 * DAY,
        expiresDate: EXPIRES + 3 * DAY,
        transactionReason: "PURCHASE",
      },
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES + 3 * DAY,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "DID_RENEW",
    {
      notificationType: "DID_RENEW",
      status: 1,
      signedDate: EXPIRES,
      transaction: RENEWED,
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES + DAY,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "DID_RENEW BILLING_RECOVERY",
    {
      notificationType: "DID_RENEW",
      subtype: "BILLING_RECOVERY",
      status: 1,
      signedDate: EXPIRES + 2 * HOUR,
      transaction: { ...RENEWED, purchaseDate: EXPIRES + 2 * HOUR },
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES + DAY,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "DID_CHANGE_RENEWAL_PREF DOWNGRADE",
    {
      notificationType: "DID_CHANGE_RENEWAL_PREF",
      subtype: "DOWNGRADE",
      status: 1,
      renewal: { autoRenewProductId: "io.beancount.premium.yearly" },
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      pendingProductId: "io.beancount.premium.yearly",
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "DID_CHANGE_RENEWAL_PREF UPGRADE",
    {
      notificationType: "DID_CHANGE_RENEWAL_PREF",
      subtype: "UPGRADE",
      status: 1,
      signedDate: PURCHASED + HOUR,
      transaction: {
        ...RENEWED,
        productId: "io.beancount.growth.monthly",
        purchaseDate: PURCHASED + HOUR,
        expiresDate: PURCHASED + HOUR + DAY,
        transactionReason: "PURCHASE",
      },
      renewal: {
        productId: "io.beancount.growth.monthly",
        autoRenewProductId: "io.beancount.growth.monthly",
      },
    },
    {
      productId: "io.beancount.growth.monthly",
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: PURCHASED + HOUR + DAY,
      willRenew: true,
      pendingProductId: null,
      grants: SubscriptionTier.GROWTH,
    },
  ],
  [
    "DID_CHANGE_RENEWAL_PREF, a pending change undone",
    { notificationType: "DID_CHANGE_RENEWAL_PREF", status: 1 },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      pendingProductId: null,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "DID_CHANGE_RENEWAL_STATUS AUTO_RENEW_DISABLED",
    {
      notificationType: "DID_CHANGE_RENEWAL_STATUS",
      subtype: "AUTO_RENEW_DISABLED",
      status: 1,
      renewal: { autoRenewStatus: 0 },
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: false,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "DID_CHANGE_RENEWAL_STATUS AUTO_RENEW_ENABLED",
    {
      notificationType: "DID_CHANGE_RENEWAL_STATUS",
      subtype: "AUTO_RENEW_ENABLED",
      status: 1,
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "DID_FAIL_TO_RENEW, billing retry",
    {
      notificationType: "DID_FAIL_TO_RENEW",
      status: 3,
      signedDate: EXPIRES,
      renewal: { isInBillingRetryPeriod: true, expirationIntent: 2 },
    },
    {
      status: StoreSubscriptionStatus.ON_HOLD,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: null,
    },
  ],
  [
    "DID_FAIL_TO_RENEW GRACE_PERIOD",
    {
      notificationType: "DID_FAIL_TO_RENEW",
      subtype: "GRACE_PERIOD",
      status: 4,
      signedDate: EXPIRES,
      renewal: {
        isInBillingRetryPeriod: true,
        expirationIntent: 2,
        gracePeriodExpiresDate: GRACE_ENDS,
      },
    },
    {
      status: StoreSubscriptionStatus.GRACE,
      accessEndsAt: GRACE_ENDS,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "GRACE_PERIOD_EXPIRED",
    {
      notificationType: "GRACE_PERIOD_EXPIRED",
      status: 3,
      signedDate: GRACE_ENDS,
      renewal: {
        isInBillingRetryPeriod: true,
        expirationIntent: 2,
        gracePeriodExpiresDate: GRACE_ENDS,
      },
    },
    {
      status: StoreSubscriptionStatus.ON_HOLD,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: null,
    },
  ],
  [
    "EXPIRED VOLUNTARY",
    {
      notificationType: "EXPIRED",
      subtype: "VOLUNTARY",
      status: 2,
      signedDate: EXPIRES,
      renewal: { autoRenewStatus: 0, expirationIntent: 1 },
    },
    {
      status: StoreSubscriptionStatus.EXPIRED,
      accessEndsAt: EXPIRES,
      willRenew: false,
      grants: null,
    },
  ],
  [
    "EXPIRED BILLING_RETRY",
    {
      notificationType: "EXPIRED",
      subtype: "BILLING_RETRY",
      status: 2,
      signedDate: EXPIRES + 60 * DAY,
      renewal: { expirationIntent: 2, isInBillingRetryPeriod: false },
    },
    {
      status: StoreSubscriptionStatus.EXPIRED,
      accessEndsAt: EXPIRES,
      willRenew: false,
      grants: null,
    },
  ],
  [
    "EXPIRED PRICE_INCREASE",
    {
      notificationType: "EXPIRED",
      subtype: "PRICE_INCREASE",
      status: 2,
      signedDate: EXPIRES,
      renewal: {
        autoRenewStatus: 0,
        expirationIntent: 3,
        priceIncreaseStatus: 0,
      },
    },
    {
      status: StoreSubscriptionStatus.EXPIRED,
      accessEndsAt: EXPIRES,
      willRenew: false,
      grants: null,
    },
  ],
  [
    "EXPIRED PRODUCT_NOT_FOR_SALE",
    {
      notificationType: "EXPIRED",
      subtype: "PRODUCT_NOT_FOR_SALE",
      status: 2,
      signedDate: EXPIRES,
      renewal: { autoRenewStatus: 0, expirationIntent: 4 },
    },
    {
      status: StoreSubscriptionStatus.EXPIRED,
      accessEndsAt: EXPIRES,
      willRenew: false,
      grants: null,
    },
  ],
  [
    "REFUND",
    {
      notificationType: "REFUND",
      status: 5,
      signedDate: REFUNDED,
      transaction: { revocationDate: REFUNDED, revocationReason: 0 },
    },
    {
      status: StoreSubscriptionStatus.REVOKED,
      accessEndsAt: REFUNDED,
      willRenew: false,
      revokedAt: REFUNDED,
      grants: null,
    },
  ],
  [
    "REVOKE",
    {
      notificationType: "REVOKE",
      status: 5,
      signedDate: REFUNDED,
      transaction: {
        revocationDate: REFUNDED,
        revocationReason: 0,
        inAppOwnershipType: "FAMILY_SHARED",
      },
    },
    {
      status: StoreSubscriptionStatus.REVOKED,
      accessEndsAt: REFUNDED,
      willRenew: false,
      revokedAt: REFUNDED,
      grants: null,
    },
  ],
  [
    "REFUND_REVERSED",
    {
      notificationType: "REFUND_REVERSED",
      status: 1,
      signedDate: REFUNDED + HOUR,
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      revokedAt: null,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "REFUND_DECLINED",
    { notificationType: "REFUND_DECLINED", status: 1 },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "CONSUMPTION_REQUEST",
    { notificationType: "CONSUMPTION_REQUEST", status: 1 },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "PRICE_INCREASE PENDING",
    {
      notificationType: "PRICE_INCREASE",
      subtype: "PENDING",
      status: 1,
      renewal: { priceIncreaseStatus: 0, renewalPrice: 19990 },
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "PRICE_INCREASE ACCEPTED",
    {
      notificationType: "PRICE_INCREASE",
      subtype: "ACCEPTED",
      status: 1,
      renewal: { priceIncreaseStatus: 1, renewalPrice: 19990 },
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "RENEWAL_EXTENDED",
    {
      notificationType: "RENEWAL_EXTENDED",
      status: 1,
      transaction: { expiresDate: EXPIRES + 7 * DAY },
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES + 7 * DAY,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "RENEWAL_EXTENSION FAILURE",
    {
      notificationType: "RENEWAL_EXTENSION",
      subtype: "FAILURE",
      status: 1,
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "OFFER_REDEEMED",
    {
      notificationType: "OFFER_REDEEMED",
      status: 1,
      transaction: { offerType: 2, offerIdentifier: "winback" },
    },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "METADATA_UPDATE",
    { notificationType: "METADATA_UPDATE", status: 1 },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "MIGRATION",
    { notificationType: "MIGRATION", status: 1 },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
  [
    "PRICE_CHANGE",
    { notificationType: "PRICE_CHANGE", status: 1 },
    {
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: EXPIRES,
      willRenew: true,
      grants: SubscriptionTier.PREMIUM,
    },
  ],
];

/** Notifications about no Beancount subscription: recorded, nothing stored. */
const OTHER_NOTIFICATIONS: [string, NotificationFixture][] = [
  ["TEST", { notificationType: "TEST", transaction: null }],
  [
    "RENEWAL_EXTENSION SUMMARY",
    {
      notificationType: "RENEWAL_EXTENSION",
      subtype: "SUMMARY",
      instead: {
        summary: {
          requestIdentifier: "00000000-0000-4000-8000-0000000000c1",
          environment: "Sandbox",
          appAppleId: APP_STORE_APP_APPLE_ID,
          bundleId: APP_STORE_BUNDLE_ID,
          productId: "io.beancount.premium.monthly",
          storefrontCountryCodes: ["USA"],
          succeededCount: 1,
          failedCount: 0,
        },
      },
    },
  ],
  [
    "EXTERNAL_PURCHASE_TOKEN UNREPORTED",
    {
      notificationType: "EXTERNAL_PURCHASE_TOKEN",
      subtype: "UNREPORTED",
      instead: {
        externalPurchaseToken: {
          externalPurchaseId: "SANDBOX_00000000-0000-4000-8000-0000000000d1",
          tokenCreationDate: PURCHASED,
          appAppleId: APP_STORE_APP_APPLE_ID,
          bundleId: APP_STORE_BUNDLE_ID,
        },
      },
    },
  ],
  [
    "ONE_TIME_CHARGE, a product outside the plans",
    {
      notificationType: "ONE_TIME_CHARGE",
      transaction: {
        productId: "io.beancount.tip",
        type: "Consumable",
        expiresDate: undefined,
      },
      renewal: null,
    },
  ],
  [
    "RESCIND_CONSENT",
    {
      notificationType: "RESCIND_CONSENT",
      instead: {
        appData: {
          appAppleId: APP_STORE_APP_APPLE_ID,
          bundleId: APP_STORE_BUNDLE_ID,
          environment: "Sandbox",
        },
      },
    },
  ],
];

describe("App Store Server Notifications (ADR 001 D3, D7, D11)", () => {
  it.each(SUBSCRIPTION_NOTIFICATIONS)(
    "%s brings the sandbox row to Apple's state",
    async (_name, fixture, expected) => {
      const { store, notify } = setup();
      store.identify("usr_alice", TOKEN);

      await notify(signedPayload(fixture));

      expect(store.rows).toHaveLength(1);
      const [row] = store.rows;
      expect(row).toMatchObject({
        userId: "usr_alice",
        provider: StoreProvider.APP_STORE,
        environment: StoreEnvironment.SANDBOX,
        externalId: aTransaction().originalTransactionId,
        productId: expected.productId ?? "io.beancount.premium.monthly",
        status: expected.status,
        accessEndsAt:
          expected.accessEndsAt === null
            ? null
            : new Date(expected.accessEndsAt),
        willRenew: expected.willRenew,
        pendingProductId: expected.pendingProductId ?? null,
        revokedAt:
          expected.revokedAt === undefined || expected.revokedAt === null
            ? null
            : new Date(expected.revokedAt),
      });
      const signed = fixture.signedDate ?? PURCHASED + MINUTE;
      expect(grantedTier(row, new Date(signed + MINUTE))).toBe(expected.grants);
      expect(store.events).toEqual([
        expect.objectContaining({
          provider: StoreProvider.APP_STORE,
          environment: StoreEnvironment.SANDBOX,
          attempts: 1,
          processedAt: expect.any(Date),
          lastError: null,
        }),
      ]);
    },
  );

  it.each(OTHER_NOTIFICATIONS)(
    "%s is recorded and acknowledged with no row written",
    async (_name, fixture) => {
      const { store, notify } = setup();

      await notify(signedPayload(fixture));

      expect(store.rows).toEqual([]);
      expect(store.events).toEqual([
        expect.objectContaining({
          environment: StoreEnvironment.SANDBOX,
          processedAt: expect.any(Date),
        }),
      ]);
    },
  );

  it("covers every notification type Apple's library knows", () => {
    const covered = new Set(
      [...SUBSCRIPTION_NOTIFICATIONS, ...OTHER_NOTIFICATIONS].map(
        ([, fixture]) => fixture.notificationType,
      ),
    );
    // NotificationTypeV2 in @apple/app-store-server-library 3.1.0.
    const { NotificationTypeV2 } = jest.requireActual(
      "@apple/app-store-server-library",
    ) as { NotificationTypeV2: Record<string, string> };

    expect([...covered].sort()).toEqual(
      Object.values(NotificationTypeV2).sort(),
    );
  });

  it("keeps only the notification's kind and the purchase it names", async () => {
    const { store, notify } = setup();

    await notify(
      signedPayload({
        notificationType: "DID_RENEW",
        status: 1,
        signedDate: EXPIRES,
        transaction: RENEWED,
      }),
    );

    expect(store.events[0].payload).toEqual({
      notificationType: "DID_RENEW",
      subtype: null,
      signedDate: EXPIRES,
      status: 1,
      productId: "io.beancount.premium.monthly",
      originalTransactionId: aTransaction().originalTransactionId,
    });
    expect(JSON.stringify(store.events[0])).not.toContain(TOKEN);
  });

  it("leaves a purchase for a token nobody holds unclaimed, for the first account that presents it", async () => {
    const { store, service, notify } = setup();

    await notify(
      signedPayload({
        notificationType: "SUBSCRIBED",
        subtype: "INITIAL_BUY",
        status: 1,
      }),
    );
    expect(store.rows[0].userId).toBeNull();

    await service.confirmStorePurchase(
      { userId: "usr_alice", method: "session", scopes: new Set() },
      {
        provider: StoreProvider.APP_STORE,
        signedTransaction: chain.sign(aTransaction()),
      },
    );
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].userId).toBe("usr_alice");
  });

  it("never gives an owned purchase to the account a later token names", async () => {
    const { store, notify } = setup();
    store.identify("usr_alice", TOKEN);
    await notify(signedPayload({ notificationType: "SUBSCRIBED", status: 1 }));
    store.identify("usr_bob", "00000000-0000-4000-8000-0000000000e1");

    await notify(
      signedPayload({
        notificationType: "DID_RENEW",
        status: 1,
        signedDate: EXPIRES,
        transaction: {
          ...RENEWED,
          appAccountToken: "00000000-0000-4000-8000-0000000000e1",
        },
      }),
    );

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      userId: "usr_alice",
      accessEndsAt: new Date(EXPIRES + DAY),
    });
  });
});

describe("duplicate and out-of-order notifications (ADR 001 D3)", () => {
  const renewal = (): NotificationFixture => ({
    notificationType: "DID_RENEW",
    status: 1,
    signedDate: EXPIRES,
    transaction: RENEWED,
  });
  const failure = (): NotificationFixture => ({
    notificationType: "DID_FAIL_TO_RENEW",
    status: 3,
    signedDate: EXPIRES - HOUR,
    renewal: { isInBillingRetryPeriod: true },
  });

  it("processes a redelivered notification once", async () => {
    const { store, notify } = setup();
    store.identify("usr_alice", TOKEN);
    const payload = signedPayload(renewal());

    await notify(payload);
    const once = structuredClone(store.rows);
    await notify(payload);

    expect(store.rows).toEqual(once);
    expect(store.events).toHaveLength(1);
    expect(store.events[0].attempts).toBe(1);
  });

  it("does not move a row back when an older notification arrives late", async () => {
    const { store, notify } = setup();
    store.identify("usr_alice", TOKEN);

    await notify(signedPayload(renewal()));
    await notify(signedPayload(failure()));

    expect(store.rows[0]).toMatchObject({
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: new Date(EXPIRES + DAY),
    });
    expect(store.events).toHaveLength(2);
  });

  it("does not move a row back when a delivery of an older notification is repeated", async () => {
    const { store, notify } = setup();
    store.identify("usr_alice", TOKEN);
    const late = signedPayload(failure());

    await notify(late);
    await notify(signedPayload(renewal()));
    await notify(late);

    expect(store.rows[0]).toMatchObject({
      status: StoreSubscriptionStatus.ACTIVE,
      accessEndsAt: new Date(EXPIRES + DAY),
    });
  });

  it("ends access at the refund even when the renewal arrives after it", async () => {
    const { store, notify } = setup();
    store.identify("usr_alice", TOKEN);

    await notify(
      signedPayload({
        notificationType: "REFUND",
        status: 5,
        signedDate: EXPIRES + HOUR,
        transaction: { ...RENEWED, revocationDate: EXPIRES + HOUR },
      }),
    );
    await notify(signedPayload(renewal()));

    expect(store.rows[0]).toMatchObject({
      status: StoreSubscriptionStatus.REVOKED,
      accessEndsAt: new Date(EXPIRES + HOUR),
      revokedAt: new Date(EXPIRES + HOUR),
    });
    expect(grantedTier(store.rows[0], new Date(EXPIRES + 2 * HOUR))).toBeNull();
  });

  it("retries a notification whose processing failed, and records only the error's kind", async () => {
    const { store, notify } = setup();
    store.identify("usr_alice", TOKEN);
    const upsert = store.models.storeSubscription.upsert;
    store.models.storeSubscription.upsert = async () => {
      throw new TypeError(`database refused ${TOKEN}`);
    };
    const payload = signedPayload(renewal());

    await expect(notify(payload)).rejects.toThrow(TypeError);
    expect(store.rows).toEqual([]);
    expect(store.events[0]).toMatchObject({
      processedAt: null,
      attempts: 1,
      lastError: "TypeError",
    });

    store.models.storeSubscription.upsert = upsert;
    await notify(payload);

    expect(store.rows).toHaveLength(1);
    expect(store.events[0]).toMatchObject({
      processedAt: expect.any(Date),
      attempts: 2,
      lastError: null,
    });
  });
});

describe("the re-read a notification triggers (ADR 001 D3)", () => {
  it("stores what Apple's API says, not what the notification carried", async () => {
    const reader: IAppStoreSubscriptionReader = {
      read: jest.fn(async () => ({
        status: 1,
        signedTransactionInfo: chain.sign(
          aTransaction({ ...RENEWED, signedDate: EXPIRES + HOUR }),
        ),
        signedRenewalInfo: chain.sign(
          aRenewalInfo({ signedDate: EXPIRES + HOUR, autoRenewStatus: 1 }),
        ),
      })),
    };
    const { store, notify } = setup({ reader });
    store.identify("usr_alice", TOKEN);

    await notify(
      signedPayload({
        notificationType: "DID_CHANGE_RENEWAL_STATUS",
        subtype: "AUTO_RENEW_DISABLED",
        status: 1,
        renewal: { autoRenewStatus: 0 },
      }),
    );

    expect(reader.read).toHaveBeenCalledWith(
      StoreEnvironment.SANDBOX,
      aTransaction().originalTransactionId,
    );
    expect(store.rows[0]).toMatchObject({
      willRenew: true,
      accessEndsAt: new Date(EXPIRES + DAY),
      providerStatus: "1",
    });
  });

  it("falls back to the notification's signed state when Apple's API fails", async () => {
    const reader: IAppStoreSubscriptionReader = {
      read: async () => {
        throw new Error("503");
      },
    };
    const { store, notify } = setup({ reader });
    store.identify("usr_alice", TOKEN);

    await notify(
      signedPayload({
        notificationType: "EXPIRED",
        subtype: "VOLUNTARY",
        status: 2,
        signedDate: EXPIRES,
        renewal: { autoRenewStatus: 0 },
      }),
    );

    expect(store.rows[0]).toMatchObject({
      status: StoreSubscriptionStatus.EXPIRED,
      willRenew: false,
      providerStatus: "2",
    });
  });
});

describe("unsigned and forged notifications (ADR 001 D7)", () => {
  const refusal = {
    category: ErrorCategory.BAD_USER_INPUT,
    metadata: expect.objectContaining({ field: "signedPayload" }),
  };
  const subscribed: NotificationFixture = {
    notificationType: "SUBSCRIBED",
    subtype: "INITIAL_BUY",
    status: 1,
  };

  it.each([
    ["no payload at all", undefined],
    ["an empty payload", "  "],
    ["a payload that is not a JWS", "not-a-signed-payload"],
    [
      "a notification signed by another chain",
      signedPayload(subscribed, { signer: testChain() }),
    ],
    [
      "a chain whose intermediate is not Apple's",
      signedPayload(subscribed, {
        signer: testChain({ plainIntermediate: true }),
      }),
    ],
    [
      "a tampered notification",
      (() => {
        const [header, , signature] = signedPayload(subscribed).split(".");
        const forged = Buffer.from(
          JSON.stringify({ notificationType: "REFUND_REVERSED" }),
        ).toString("base64url");
        return `${header}.${forged}.${signature}`;
      })(),
    ],
    [
      "an Apple-signed notification for another app",
      signedPayload({
        ...subscribed,
        instead: {
          data: {
            bundleId: "com.example.other",
            environment: "Sandbox",
            status: 1,
          },
        },
      }),
    ],
  ])("refuses %s with nothing written", async (_name, payload) => {
    const { store, notify } = setup();

    await expect(notify(payload as string)).rejects.toMatchObject(refusal);
    expect(store.events).toEqual([]);
    expect(store.rows).toEqual([]);
  });

  it("refuses a notification whose transaction another chain signed", async () => {
    const { store, notify } = setup();
    const foreign = testChain();
    const payload = chain.sign({
      notificationType: "SUBSCRIBED",
      notificationUUID: "00000000-0000-4000-8000-0000000000f1",
      signedDate: PURCHASED,
      data: {
        bundleId: APP_STORE_BUNDLE_ID,
        environment: "Sandbox",
        status: 1,
        signedTransactionInfo: foreign.sign(aTransaction()),
      },
    });

    await expect(notify(payload)).rejects.toMatchObject(refusal);
    expect(store.events).toEqual([]);
    expect(store.rows).toEqual([]);
  });

  it("asks Apple to deliver again when the revocation check cannot be reached", async () => {
    const verifier = testVerifier(chain);
    const { store, notify } = setup({
      verifier: {
        transaction: verifier.transaction.bind(verifier),
        renewalInfo: verifier.renewalInfo.bind(verifier),
        notification: async () => {
          throw new AppStoreVerificationError(true);
        },
      },
    });

    await expect(notify(signedPayload(subscribed))).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
    });
    expect(store.events).toEqual([]);
  });
});

describe("after the owner deletes the account (ADR 001 D9, D10)", () => {
  const alice = {
    userId: "usr_alice",
    method: "session" as const,
    scopes: new Set<string>(),
  };
  const bob = { ...alice, userId: "usr_bob" };

  /** What account deletion does to the store tables. */
  async function deleteAccount(
    store: ReturnType<typeof inMemoryStoreBilling>,
    userId: string,
  ) {
    await store.models.storeSubscription.releaseByUserId({} as never, userId);
    await store.models.billingIdentity.deleteByUserId({} as never, userId);
  }

  it("keeps the purchase, ownerless and granting nothing, until another account presents it", async () => {
    const { store, service, notify } = setup();
    store.identify("usr_alice", TOKEN);
    await service.confirmStorePurchase(alice, {
      provider: StoreProvider.APP_STORE,
      signedTransaction: chain.sign(aTransaction()),
    });

    await deleteAccount(store, "usr_alice");

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].userId).toBeNull();
    expect(grantedTier(store.rows[0], NOW)).toBeNull();

    // Apple keeps billing and notifying; the old token names nobody now.
    await notify(
      signedPayload({
        notificationType: "DID_RENEW",
        status: 1,
        signedDate: EXPIRES,
        transaction: RENEWED,
      }),
    );
    expect(store.rows[0]).toMatchObject({
      userId: null,
      accessEndsAt: new Date(EXPIRES + DAY),
    });

    const claimed = await service.confirmStorePurchase(bob, {
      provider: StoreProvider.APP_STORE,
      signedTransaction: chain.sign(aTransaction()),
    });
    expect(claimed.grantsPlan).toBe(true);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      userId: "usr_bob",
      accessEndsAt: new Date(EXPIRES + DAY),
    });
  });
});
