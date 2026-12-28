import http from "node:http";
import { createHash } from "crypto";
import Koa from "koa";
import Router from "@koa/router";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";

jest.mock("@/shared/logger", () => {
  const make = (): Record<string, unknown> => ({
    child: () => make(),
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  });
  return { logger: make() };
});

// Storage is the webhook service's concern; this test is about which status
// Plaid gets back, so the service only records what it was handed.
const mockRecordEvent = jest.fn();
jest.mock("@/features/plaid/service/plaid-webhook-service", () => ({
  PlaidWebhookService: jest.fn().mockImplementation(() => ({
    recordEvent: mockRecordEvent,
  })),
}));

import { setPlaidWebhookHandler } from "../plaid-webhook-handler";
import { bodyParserMiddleware } from "@/server/middleware/body-parser-middleware";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { TTL } from "@/shared/cache";

const BODY = JSON.stringify(
  {
    webhook_type: "TRANSACTIONS",
    webhook_code: "SYNC_UPDATES_AVAILABLE",
    item_id: "item-a",
  },
  null,
  2,
);

const sha256 = (body: string) =>
  createHash("sha256").update(body, "utf8").digest("hex");

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Plaid's key endpoint, answered per test. */
const getWebhookVerificationKey = jest.fn();

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let publicJwk: JWK;
let server: http.Server;
let port: number;

beforeAll(async () => {
  keys = await generateKeyPair("ES256");
  publicJwk = await exportJWK(keys.publicKey);

  // The production order: body parser on the app, the REST error adapter
  // outermost on the router, then the route.
  const router = new Router();
  router.use(restErrorMiddleware());
  setPlaidWebhookHandler(router, {
    database: { db: {}, models: {} },
    clients: {
      plaidClient: { getWebhookVerificationKey },
      favaClientFactory: {},
    },
    services: { plaidSync: {}, authorization: {} },
  } as never);
  const app = new Koa();
  app.use(bodyParserMiddleware());
  app.use(router.routes());
  server = http.createServer(app.callback());
  // Bound to the address the requests go to: on macOS a wildcard listen(0)
  // can be handed a port another server holds on 127.0.0.1, which then
  // answers these requests with its own 404.
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  getWebhookVerificationKey.mockReset();
  mockRecordEvent.mockReset();
  mockRecordEvent.mockResolvedValue({ id: "whevt_1" });
});

afterEach(() => {
  jest.useRealTimers();
});

// Keys stay cached by kid for the life of the module, so each test signs
// under a kid of its own.
let kidCount = 0;
const nextKid = () => `route-kid-${++kidCount}`;

/** A key in the shape Plaid's `/webhook_verification_key/get` returns. */
function plaidKey(kid: string) {
  return {
    ...publicJwk,
    alg: "ES256",
    use: "sig",
    kid,
    created_at: nowSeconds() - 3600,
    expired_at: null,
  };
}

function signedHeader(kid: string, body: string = BODY) {
  return new SignJWT({ request_body_sha256: sha256(body) })
    .setProtectedHeader({ alg: "ES256", kid, typ: "JWT" })
    .setIssuedAt()
    .sign(keys.privateKey);
}

/** POSTs `body` to the webhook as Plaid does; resolves with the status. */
function postWebhook(header: string, body: string = BODY): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        path: "/api/plaid/webhook",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Plaid-Verification": header,
        },
      },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode ?? 0));
      },
    );
    request.on("error", reject);
    request.end(body);
  });
}

describe("POST /api/plaid/webhook", () => {
  it("answers 200 and stores a webhook that verifies", async () => {
    const kid = nextKid();
    getWebhookVerificationKey.mockResolvedValueOnce(plaidKey(kid));

    expect(await postWebhook(await signedHeader(kid))).toBe(200);
    expect(mockRecordEvent).toHaveBeenCalledTimes(1);
  });

  // Plaid does not retry a 4xx other than 408, 425 or 429, so a key Plaid's
  // endpoint could not serve must not be answered with 401.
  it("answers 503, which Plaid retries, when the verification key cannot be fetched", async () => {
    const kid = nextKid();
    getWebhookVerificationKey
      .mockRejectedValueOnce(new Error("Request failed with status code 500"))
      .mockResolvedValueOnce(plaidKey(kid));
    const header = await signedHeader(kid);

    expect(await postWebhook(header)).toBe(503);
    expect(mockRecordEvent).not.toHaveBeenCalled();

    // Plaid's redelivery verifies once its key endpoint answers.
    expect(await postWebhook(header)).toBe(200);
    expect(mockRecordEvent).toHaveBeenCalledTimes(1);
  });

  it("accepts a webhook with the cached key when the 24-hour refetch fails", async () => {
    // Only the clock moves; the server's own timers run as usual.
    jest.useFakeTimers({
      now: new Date("2026-06-01T00:00:00Z"),
      doNotFake: [
        "hrtime",
        "nextTick",
        "performance",
        "queueMicrotask",
        "setImmediate",
        "clearImmediate",
        "setInterval",
        "clearInterval",
        "setTimeout",
        "clearTimeout",
      ],
    });
    const kid = nextKid();
    getWebhookVerificationKey
      .mockResolvedValueOnce(plaidKey(kid))
      .mockRejectedValueOnce(new Error("timeout of 5000ms exceeded"));

    expect(await postWebhook(await signedHeader(kid))).toBe(200);
    jest.setSystemTime(Date.now() + TTL.HOUR_24);

    expect(await postWebhook(await signedHeader(kid))).toBe(200);
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(2);
    expect(mockRecordEvent).toHaveBeenCalledTimes(2);
  });

  it("still answers 401 to a body that differs from the one signed", async () => {
    const kid = nextKid();
    getWebhookVerificationKey.mockResolvedValueOnce(plaidKey(kid));

    expect(
      await postWebhook(
        await signedHeader(kid),
        BODY.replace("item-a", "item-b"),
      ),
    ).toBe(401);
    expect(mockRecordEvent).not.toHaveBeenCalled();
  });

  it("still answers 401 to a kid Plaid has no key for", async () => {
    const kid = nextKid();
    getWebhookVerificationKey.mockResolvedValueOnce(null);

    expect(await postWebhook(await signedHeader(kid))).toBe(401);
    expect(mockRecordEvent).not.toHaveBeenCalled();
  });
});
