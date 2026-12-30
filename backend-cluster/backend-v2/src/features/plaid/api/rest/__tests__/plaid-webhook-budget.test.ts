/**
 * What a sender of `POST /api/plaid/webhook` spends, driven over HTTP through
 * the real composition root: the body parser, the caller's identity, the rate
 * limiter, the scope gate and the handler are the ones production runs. Plaid,
 * Redis, the sessions and the event table are stand-ins.
 */
import "reflect-metadata";
import {
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);

jest.mock("@/features/plaid/service/plaid-webhook-service", () => ({
  PlaidWebhookService: jest.fn().mockImplementation(() => ({
    recordEvent: jest.fn().mockResolvedValue({ id: "whevt_1" }),
  })),
}));

import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import Koa from "koa";
import Router from "@koa/router";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { config } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { assembleApi } from "@/server/api/composition-root";
import {
  ANONYMOUS_BUDGETS,
  clearRateLimitShadows,
} from "@/server/api/rate-limit";
import { trustProxyHops } from "@/server/client-address";
import { bodyParserMiddleware } from "@/server/middleware/body-parser-middleware";
import { fakeClockOnly } from "@/shared/__tests__/helpers/fake-time";

const BUDGET = ANONYMOUS_BUDGETS.webhook.max;
const BODY = JSON.stringify(
  {
    webhook_type: "TRANSACTIONS",
    webhook_code: "SYNC_UPDATES_AVAILABLE",
    item_id: "item-a",
  },
  null,
  2,
);

type Headers = Record<string, string>;

/** Answers any property access or call with itself, but for `members`. */
function partial(members: Record<string, unknown> = {}): unknown {
  const stub: unknown = new Proxy(function stub() {}, {
    get: (_target, prop) =>
      typeof prop === "string" && prop in members
        ? members[prop]
        : prop === "then" || typeof prop === "symbol"
          ? undefined
          : partial(),
    apply: () => partial(),
  });
  return stub;
}

/** Plaid's key endpoint: it has the key of every kid that starts "plaid-". */
const getWebhookVerificationKey = jest.fn(async (kid: string) =>
  kid.startsWith("plaid-")
    ? { ...publicJwk, kid, alg: "ES256", use: "sig", expired_at: null }
    : null,
);

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let publicJwk: JWK;
let server: http.Server;

beforeAll(async () => {
  keys = await generateKeyPair("ES256");
  publicJwk = await exportJWK(keys.publicKey);
  const layers = partial({
    clients: partial({ plaidClient: { getWebhookVerificationKey } }),
    database: partial({
      db: {},
      models: partial({
        // `session-<user>` is a live session of that user.
        jwt: {
          verify: async (_db: unknown, token: string) => {
            const userId = /^session-(\w+)$/.exec(token)?.[1];
            return userId ? { userId, tokenId: `tok_${userId}` } : null;
          },
          isCliSession: () => false,
        },
        user: {
          getById: async (_db: unknown, id: string) => ({
            id,
            isBlocked: false,
          }),
        },
      }),
    }),
  }) as AppLayers;
  const router = new Router();
  await assembleApi(http.createServer(), router, { layers, config });
  const app = new Koa();
  app.silent = true;
  trustProxyHops(app, 1);
  app.use(bodyParserMiddleware());
  app.use(router.routes()).use(router.allowedMethods());
  server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
}, 60_000);

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  // One minute is one window; hold the clock so no test straddles two.
  fakeClockOnly(new Date("2026-06-01T00:00:00Z"));
  fakeRedisCounterState.reset();
  clearRateLimitShadows();
  getWebhookVerificationKey.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
});

async function post(headers: Headers): Promise<number> {
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/api/plaid/webhook`, {
    method: "POST",
    body: BODY,
    headers: { "content-type": "application/json", ...headers },
  });
  await response.arrayBuffer();
  return response.status;
}

// Keys and unknown kids stay remembered for the life of the module, so every
// kid is used once unless a test means to use it again.
let kidCount = 0;
const nextKid = (prefix: string) => `${prefix}-${++kidCount}`;

/** A webhook signed by Plaid, sent from `address`. */
async function sendGenuine(address: string, kid: string): Promise<number> {
  const token = await new SignJWT({
    request_body_sha256: createHash("sha256").update(BODY).digest("hex"),
  })
    .setProtectedHeader({ alg: "ES256", kid })
    .setIssuedAt(Math.floor(Date.now() / 1000))
    .sign(keys.privateKey);
  return post({ "plaid-verification": token, "x-forwarded-for": address });
}

/** `count` posts from `address`, each under a kid Plaid never issued. */
async function sendForged(
  count: number,
  address: string,
  credential: (index: number) => Headers,
): Promise<number[]> {
  const statuses: number[] = [];
  while (statuses.length < count) {
    const batch = Math.min(50, count - statuses.length);
    const start = statuses.length;
    statuses.push(
      ...(await Promise.all(
        Array.from({ length: batch }, (_, i) => {
          const header = Buffer.from(
            JSON.stringify({ alg: "ES256", kid: nextKid("forged") }),
          ).toString("base64url");
          return post({
            "plaid-verification": `${header}.e30.AA`,
            "x-forwarded-for": address,
            ...credential(start + i),
          });
        }),
      )),
    );
  }
  return statuses;
}

const CREDENTIALS: [string, (index: number) => Headers][] = [
  ["no bearer", () => ({})],
  ["a valid bearer", () => ({ authorization: "Bearer session-u0" })],
  [
    "five valid bearers",
    (index) => ({ authorization: `Bearer session-u${index % 5}` }),
  ],
  ["an invalid bearer", () => ({ authorization: "Bearer nonsense" })],
];

describe.each(CREDENTIALS)("posts with %s", (_name, credential) => {
  it("spend the sender's address budget, and cost Plaid no more calls than it holds", async () => {
    const statuses = await sendForged(700, "203.0.113.1", credential);

    expect(statuses.filter((status) => status === 401)).toHaveLength(BUDGET);
    expect(statuses.filter((status) => status === 429)).toHaveLength(
      700 - BUDGET,
    );
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(BUDGET);
    expect([...fakeRedisCounterState.counters.keys()]).toEqual([
      "ratelimit:anon:webhook:203.0.113.1",
    ]);
  }, 30_000);

  it.each([
    ["any number from another address", 700, "203.0.113.1"],
    ["110 a minute from Plaid's own address", 110, "198.51.100.9"],
  ])(
    "leave Plaid's webhooks accepted: %s",
    async (_case, count, address) => {
      const kid = nextKid("plaid");
      expect(await sendGenuine("198.51.100.9", kid)).toBe(200);

      await sendForged(count, address, credential);

      // Under the key already known, and under one Plaid has just rotated to.
      expect(await sendGenuine("198.51.100.9", kid)).toBe(200);
      expect(await sendGenuine("198.51.100.9", nextKid("plaid"))).toBe(200);
    },
    30_000,
  );
});
