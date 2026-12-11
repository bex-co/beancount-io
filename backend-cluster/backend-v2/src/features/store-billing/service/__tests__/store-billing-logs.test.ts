/**
 * No log line carries a StoreKit token, a signed transaction or notification,
 * a Google Play purchase token, or anything an error message drags along
 * (w7/m3 definition of done).
 */
const mockLines: unknown[][] = [];
jest.mock("@/shared/logger", () => {
  const record =
    (level: string) =>
    (...args: unknown[]) =>
      mockLines.push([level, ...args]);
  const logger = {
    debug: record("debug"),
    info: record("info"),
    warn: record("warn"),
    error: record("error"),
    child: () => logger,
  };
  return { logger };
});

import type { Identity } from "@/server/api/identity";
import {
  aNotification,
  aTransaction,
  testChain,
  testVerifier,
} from "../../client/__tests__/app-store-test-chain";
import { StoreProvider } from "../../data/store-subscription-model";
import { GooglePlayError } from "../../client/google-play-api";
import {
  aPlaySubscription,
  minutesAfterPurchase,
  PLAY_TOKEN,
  REPLACED_PLAY_TOKEN,
} from "../../client/__tests__/google-play-fixtures";
import {
  aPush,
  aSubscriptionNotification,
  fakeGooglePlay,
  GENUINE_PUSH,
} from "./google-play-fakes";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "./in-memory-store-billing";

const chain = testChain();
const TOKEN = aTransaction().appAccountToken;
const alice: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
};

beforeEach(() => {
  mockLines.length = 0;
});

/** The signed transaction and renewal info a notification carries. */
function carried(notification: string): string[] {
  const { data } = JSON.parse(
    Buffer.from(notification.split(".")[1], "base64url").toString(),
  );
  return [data.signedTransactionInfo, data.signedRenewalInfo];
}

/** Every value a log line must never contain, and the lines written. */
function expectNothingSecretIn(secrets: string[]) {
  const written = JSON.stringify(mockLines);
  for (const secret of secrets) {
    expect(written).not.toContain(secret);
    // A JWS's signature alone identifies it too.
    if (secret.split(".").length === 3) {
      expect(written).not.toContain(secret.split(".")[2]);
    }
  }
}

it("logs a confirmed purchase, and a failed read of Apple's API, without the token or the transaction", async () => {
  const store = inMemoryStoreBilling();
  store.identify("usr_alice", TOKEN);
  const signedTransaction = chain.sign(aTransaction());
  const service = storeBillingService(store.models, {
    appStore: {
      verifier: testVerifier(chain),
      reader: {
        read: async () => {
          throw new Error(`Apple refused ${TOKEN} for ${signedTransaction}`);
        },
      },
    },
    now: new Date(aTransaction().purchaseDate + 60_000),
  });

  await service.confirmStorePurchase(alice, {
    provider: StoreProvider.APP_STORE,
    signedTransaction,
  });

  expect(mockLines.map(([level, message]) => [level, message])).toEqual([
    // The PDP's audit record of the decision.
    ["info", "audit"],
    ["warn", "App Store Server API read failed; using the signed transaction"],
    ["info", "Store purchase confirmed"],
  ]);
  expectNothingSecretIn([TOKEN, signedTransaction]);
});

it("logs processed and failed notifications without the token or the payload", async () => {
  const store = inMemoryStoreBilling();
  store.identify("usr_alice", TOKEN);
  const service = storeBillingService(store.models, {
    appStore: { verifier: testVerifier(chain), reader: null },
    now: new Date(aTransaction().purchaseDate + 60_000),
  });
  const renewed = aNotification(
    chain,
    { notificationType: "DID_RENEW", status: 1 },
    "00000000-0000-4000-8000-000000000b01",
  );
  const failing = aNotification(
    chain,
    { notificationType: "DID_CHANGE_RENEWAL_STATUS", status: 1 },
    "00000000-0000-4000-8000-000000000b02",
  );

  await service.handleAppStoreNotification(renewed);
  store.models.storeSubscription.upsert = async () => {
    throw new Error(`duplicate key (app_account_token)=(${TOKEN})`);
  };
  await expect(service.handleAppStoreNotification(failing)).rejects.toThrow();

  expect(mockLines.map(([level, message]) => [level, message])).toEqual([
    ["info", "App Store notification processed"],
    ["warn", "App Store notification failed"],
  ]);
  expectNothingSecretIn([
    TOKEN,
    renewed,
    failing,
    ...carried(renewed),
    ...carried(failing),
  ]);
  expect(JSON.stringify(store.events)).not.toContain(TOKEN);
});

it("logs Google Play confirmations, notifications and failed calls without the purchase token", async () => {
  const store = inMemoryStoreBilling();
  store.identify("usr_alice", TOKEN);
  const google = fakeGooglePlay({ [PLAY_TOKEN]: aPlaySubscription() });
  const service = storeBillingService(store.models, {
    googlePlay: google.access,
    now: minutesAfterPurchase(2),
  });
  const confirm = () =>
    service.confirmStorePurchase(alice, {
      provider: StoreProvider.GOOGLE_PLAY,
      purchaseToken: PLAY_TOKEN,
    });
  const push = (messageId: string, authorization = GENUINE_PUSH) =>
    service.handleGooglePlayNotification({
      authorization,
      body: aPush(aSubscriptionNotification(2, PLAY_TOKEN, 1), messageId),
    });

  await confirm();
  await push("m-1");
  // Google's own error text can carry the token; none of it is logged.
  google.failures.read = Object.assign(new GooglePlayError(false, 503), {
    message: `Backend error for token ${PLAY_TOKEN}`,
  });
  await expect(confirm()).rejects.toThrow();
  await expect(push("m-2", `Bearer ${PLAY_TOKEN}`)).rejects.toThrow();

  expect(mockLines.map(([level, message]) => [level, message])).toEqual([
    ["info", "audit"],
    ["info", "Store purchase confirmed"],
    ["info", "Google Play notification processed"],
    ["info", "audit"],
    ["warn", "Google Play Developer API call failed"],
    ["warn", "Google Play notification push refused"],
  ]);
  // Nor is the token of the purchase it replaced, which Google's reply names.
  expectNothingSecretIn([PLAY_TOKEN, REPLACED_PLAY_TOKEN]);
  expect(JSON.stringify(store.events)).not.toContain(PLAY_TOKEN);
  expect(JSON.stringify(store.events)).not.toContain(REPLACED_PLAY_TOKEN);
});
