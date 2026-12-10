import http from "node:http";
import Router from "@koa/router";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import { AuthorizationService } from "@/server/api/authorization";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import {
  aRenewalInfo,
  aTransaction,
  testChain,
  testVerifier,
} from "../../client/__tests__/app-store-test-chain";
import { inMemoryStoreBilling } from "../../service/__tests__/in-memory-store-billing";
import { StoreBillingService } from "../../service/store-billing-service";
import {
  APP_STORE_NOTIFICATIONS_PATH,
  setAppStoreNotificationsRoute,
} from "../app-store-notifications-route";

const chain = testChain();
const store = inMemoryStoreBilling();
let server: http.Server;
let url: string;

beforeAll(async () => {
  const storeBilling = new StoreBillingService(
    store.models,
    {} as never,
    new AuthorizationService({ check: async () => false }),
    { verifier: testVerifier(chain), reader: null },
    () => new Date(aTransaction().purchaseDate + 60_000),
  );
  const router = new Router();
  router.use(restErrorMiddleware());
  setAppStoreNotificationsRoute(router, { services: { storeBilling } });
  const app = new Koa();
  app.silent = true;
  app.use(bodyParser()).use(router.routes());
  server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address !== "object" || !address) throw new Error("no port");
  url = `http://127.0.0.1:${address.port}${APP_STORE_NOTIFICATIONS_PATH}`;
});

afterAll(() => {
  server.close();
});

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
  signer.sign({
    notificationType: "SUBSCRIBED",
    subtype: "INITIAL_BUY",
    notificationUUID: "00000000-0000-4000-8000-000000000a01",
    version: "2.0",
    signedDate: aTransaction().signedDate,
    data: {
      bundleId: "io.beancount.ios",
      environment: "Sandbox",
      status: 1,
      signedTransactionInfo: signer.sign(aTransaction()),
      signedRenewalInfo: signer.sign(aRenewalInfo()),
    },
  });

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
    }
    expect(store.events).toEqual([]);
  });
});
