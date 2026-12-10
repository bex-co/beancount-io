import {
  aNotification,
  aTransaction,
  testChain,
  testVerifier,
} from "../../client/__tests__/app-store-test-chain";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "../../service/__tests__/in-memory-store-billing";
import {
  APP_STORE_NOTIFICATIONS_PATH,
  setAppStoreNotificationsRoute,
} from "../app-store-notifications-route";
import { serveRoute } from "./route-server";

const chain = testChain();
const store = inMemoryStoreBilling();
let url: string;
let close: () => void;

beforeAll(async () => {
  const storeBilling = storeBillingService(store.models, {
    appStore: { verifier: testVerifier(chain), reader: null },
    now: new Date(aTransaction().purchaseDate + 60_000),
  });
  ({ url, close } = await serveRoute(
    (router) =>
      setAppStoreNotificationsRoute(router, { services: { storeBilling } }),
    APP_STORE_NOTIFICATIONS_PATH,
  ));
});

afterAll(() => close());

beforeEach(() => {
  store.rows.length = 0;
  store.events.length = 0;
});

const post = (body: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const subscribed = (signer = chain) =>
  aNotification(
    signer,
    { notificationType: "SUBSCRIBED", subtype: "INITIAL_BUY", status: 1 },
    "00000000-0000-4000-8000-000000000a01",
  );

describe(`POST ${APP_STORE_NOTIFICATIONS_PATH} (ADR 001 D7)`, () => {
  it("acknowledges a signed notification with 200 once it is stored", async () => {
    const response = await post({ signedPayload: subscribed() });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
    expect(store.events).toHaveLength(1);
    expect(store.rows).toHaveLength(1);
  });

  it("refuses a forged notification with 400 and writes nothing", async () => {
    const response = await post({ signedPayload: subscribed(testChain()) });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: { code: "BAD_USER_INPUT", metadata: { field: "signedPayload" } },
    });
    expect(store.events).toEqual([]);
    expect(store.rows).toEqual([]);
  });

  it("refuses a body without a signed payload with 400", async () => {
    for (const body of [
      {},
      { signedPayload: 42 },
      { notificationType: "TEST" },
    ]) {
      const response = await post(body);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: {
          code: "BAD_USER_INPUT",
          message: "An App Store notification needs its signedPayload.",
        },
      });
    }
    expect(store.events).toEqual([]);
  });
});
