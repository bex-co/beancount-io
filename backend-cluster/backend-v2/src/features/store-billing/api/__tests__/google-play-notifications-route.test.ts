import http from "node:http";
import Router from "@koa/router";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { GooglePushVerifier } from "../../client/google-play-push-verifier";
import {
  aPlaySubscription,
  minutesAfterPurchase,
  PLAY_TOKEN,
} from "../../client/__tests__/google-play-fixtures";
import {
  PUSH_AUDIENCE,
  PUSH_SENDER,
  pushSigner,
  type PushSigner,
} from "../../client/__tests__/google-play-push-signer";
import {
  aPush,
  aSubscriptionNotification,
  fakeGooglePlay,
} from "../../service/__tests__/google-play-fakes";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "../../service/__tests__/in-memory-store-billing";
import {
  GOOGLE_PLAY_NOTIFICATIONS_PATH,
  setGooglePlayNotificationsRoute,
} from "../google-play-notifications-route";

const store = inMemoryStoreBilling();
const google = fakeGooglePlay({ [PLAY_TOKEN]: aPlaySubscription() });
let signer: PushSigner;
let server: http.Server;
let url: string;

beforeAll(async () => {
  signer = await pushSigner();
  // The real OIDC check, against keys generated for the test.
  google.access.pushes = new GooglePushVerifier({
    audience: PUSH_AUDIENCE,
    serviceAccount: PUSH_SENDER,
    keys: signer.keys,
  });
  const storeBilling = storeBillingService(store.models, {
    googlePlay: google.access,
    now: minutesAfterPurchase(2),
  });
  const router = new Router();
  router.use(restErrorMiddleware());
  setGooglePlayNotificationsRoute(router, { services: { storeBilling } });
  const app = new Koa();
  app.silent = true;
  app.use(bodyParser()).use(router.routes());
  server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address !== "object" || !address) throw new Error("no port");
  url = `http://127.0.0.1:${address.port}${GOOGLE_PLAY_NOTIFICATIONS_PATH}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  store.rows.length = 0;
  store.events.length = 0;
  google.calls.length = 0;
});

const purchased = aPush(
  aSubscriptionNotification(4, PLAY_TOKEN, minutesAfterPurchase(1).getTime()),
  "2000000000000001",
);

const post = (body: unknown, authorization?: string) =>
  fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(authorization && { Authorization: authorization }),
    },
    body: JSON.stringify(body),
  });

describe(`POST ${GOOGLE_PLAY_NOTIFICATIONS_PATH} (ADR 001 D7)`, () => {
  it("answers an authenticated push with 200 once it is stored", async () => {
    const response = await post(purchased, await signer.authorization());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
    expect(store.events).toHaveLength(1);
    expect(store.rows).toHaveLength(1);
  });

  it.each([
    ["without a token", async () => undefined],
    ["with a forged token", async () => (await pushSigner()).authorization()],
    [
      "with a token for another audience",
      () => signer.authorization({ aud: "https://beancount.example/other" }),
    ],
    [
      "from another service account",
      () =>
        signer.authorization({
          email: "intruder@example-project.iam.gserviceaccount.com",
        }),
    ],
  ])("refuses a push %s with 401 and writes nothing", async (_case, header) => {
    const response = await post(purchased, await header());

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
    expect(google.calls).toEqual([]);
    expect(store.events).toEqual([]);
    expect(store.rows).toEqual([]);
  });

  it("refuses an authenticated body that is not a push with 400", async () => {
    const response = await post(
      { message: { messageId: "1" } },
      await signer.authorization(),
    );

    expect(response.status).toBe(400);
    expect(store.events).toEqual([]);
  });
});
