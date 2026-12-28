import http from "node:http";
import { createHash } from "node:crypto";
import { Writable } from "node:stream";
import Koa from "koa";
import Router from "@koa/router";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import winston from "winston";
import { logger } from "@/shared/logger";

// The deployed logger: production's winston JSON format, one line per entry.
jest.mock("@/config/config", () => {
  const actual =
    jest.requireActual<typeof import("@/config/config")>("@/config/config");
  return { ...actual, config: { ...actual.config, env: "production" } };
});

// Storage is not under test: the service only records what it was handed.
const mockRecordEvent = jest.fn();
jest.mock("@/features/plaid/service/plaid-webhook-service", () => ({
  PlaidWebhookService: jest.fn().mockImplementation(() => ({
    recordEvent: mockRecordEvent,
  })),
}));

import { setPlaidWebhookHandler } from "../../api/rest/plaid-webhook-handler";
import { bodyParserMiddleware } from "@/server/middleware/body-parser-middleware";

/**
 * Every line the webhook receiver writes for a signed webhook that does not
 * match the webhook schema, as the production logger writes it (w2/m2/009).
 * The event is still stored; the line names the webhook and which fields
 * failed, and carries none of the body's other values: a Link webhook has no
 * Item id and carries the Link session's public token.
 */

const LINK_WEBHOOK = {
  webhook_type: "LINK",
  webhook_code: "SESSION_FINISHED",
  status: "SUCCESS",
  link_session_id: "fixture-link-session",
  link_token: "fixture-link-token",
  public_token: "fixture-public-token",
  public_tokens: ["fixture-public-token"],
  environment: "sandbox",
};
const SENT = [
  "fixture-link-session",
  "fixture-link-token",
  "fixture-public-token",
  "public_token",
  "link_token",
];

const written: string[] = [];
const lines = () =>
  written.map((line) => JSON.parse(line) as Record<string, unknown>);

/** Plaid's key endpoint. */
const getWebhookVerificationKey = jest.fn();
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let publicJwk: JWK;
let server: http.Server;
let port: number;

beforeAll(async () => {
  keys = await generateKeyPair("ES256");
  publicJwk = await exportJWK(keys.publicKey);

  const router = new Router();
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
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;

  const winstonInstance = (
    logger as unknown as { winstonInstance: winston.Logger }
  ).winstonInstance;
  winstonInstance.clear();
  winstonInstance.add(
    new winston.transports.Stream({
      stream: new Writable({
        write(chunk, _encoding, done) {
          written.push(...String(chunk).trim().split("\n"));
          done();
        },
      }),
    }),
  );
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  written.length = 0;
  mockRecordEvent.mockReset();
  mockRecordEvent.mockResolvedValue({ id: "whevt_fixture" });
});

afterEach(() => {
  for (const line of written) {
    for (const sent of SENT) expect(line).not.toContain(sent);
  }
});

let kidCount = 0;

/** POSTs `payload` signed as Plaid signs it; resolves with the status. */
async function deliver(payload: unknown): Promise<number> {
  const body = JSON.stringify(payload, null, 2);
  const kid = `parser-log-kid-${++kidCount}`;
  getWebhookVerificationKey.mockResolvedValueOnce({
    ...publicJwk,
    alg: "ES256",
    use: "sig",
    kid,
    created_at: Math.floor(Date.now() / 1000) - 3600,
    expired_at: null,
  });
  const header = await new SignJWT({
    request_body_sha256: createHash("sha256").update(body).digest("hex"),
  })
    .setProtectedHeader({ alg: "ES256", kid, typ: "JWT" })
    .setIssuedAt()
    .sign(keys.privateKey);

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

const MESSAGE = "Webhook schema validation failed, using fallback";

describe("a signed webhook that fails schema validation", () => {
  it("is logged by its type and code and the failing field, without its public token", async () => {
    // Production JSON lines.
    expect(logger.level).toBe("info");

    expect(await deliver(LINK_WEBHOOK)).toBe(200);

    expect(mockRecordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        webhookType: "LINK",
        webhookCode: "SESSION_FINISHED",
        itemId: "unknown",
      }),
    );
    expect(lines()).toEqual([
      {
        level: "warn",
        module: "plaid-webhook-parser",
        message: MESSAGE,
        timestamp: expect.any(String),
        webhookType: "LINK",
        webhookCode: "SESSION_FINISHED",
        issues: [{ path: ["item_id"], code: "invalid_type" }],
      },
    ]);
  });

  it("names its Item when it has one", async () => {
    expect(
      await deliver({
        webhook_type: "ITEM",
        item_id: "fixture-item",
        error: { error_message: "fixture-account-detail" },
      }),
    ).toBe(200);

    expect(lines()).toEqual([
      {
        level: "warn",
        module: "plaid-webhook-parser",
        message: MESSAGE,
        timestamp: expect.any(String),
        webhookType: "ITEM",
        itemId: "fixture-item",
        issues: [{ path: ["webhook_code"], code: "invalid_type" }],
      },
    ]);
    expect(written.join("\n")).not.toContain("fixture-account-detail");
  });

  it("is logged without its values when the body is not an object", async () => {
    expect(await deliver(["fixture-public-token"])).toBe(200);

    expect(lines()).toEqual([
      {
        level: "warn",
        module: "plaid-webhook-parser",
        message: MESSAGE,
        timestamp: expect.any(String),
        issues: [{ path: [], code: "invalid_type" }],
      },
    ]);
  });
});
