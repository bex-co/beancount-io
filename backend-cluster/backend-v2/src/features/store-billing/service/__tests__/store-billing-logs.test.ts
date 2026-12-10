/**
 * No log line carries a StoreKit token, a signed transaction or notification,
 * or anything an error message drags along (w7/m3 definition of done).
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
