import { createHash } from "crypto";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";

jest.mock("@/shared/logger", () => ({
  logger: {
    child: jest.fn().mockReturnValue({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

import { validatePlaidWebhook } from "../plaid-webhook-verification";
import type { IPlaidClient } from "@/features/plaid/service/plaid-client";
import { TTL } from "@/shared/cache";
import {
  ErrorCategory,
  ServiceUnavailableError,
  UnauthenticatedError,
} from "@/shared/errors";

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

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let publicJwk: JWK;

beforeAll(async () => {
  keys = await generateKeyPair("ES256");
  publicJwk = await exportJWK(keys.publicKey);
});

afterEach(() => {
  jest.useRealTimers();
});

// Verified keys stay cached by kid for the life of the module, so each test
// signs under a kid of its own.
let kidCount = 0;
const nextKid = () => `test-kid-${++kidCount}`;

/** A key in the shape Plaid's `/webhook_verification_key/get` returns. */
function plaidKey(kid: string, expiredAt: number | null = null) {
  return {
    ...publicJwk,
    alg: "ES256",
    use: "sig",
    kid,
    created_at: nowSeconds() - 3600,
    expired_at: expiredAt,
  };
}

/**
 * A Plaid client whose key endpoint answers with each key in turn; null is
 * Plaid answering that it has no key with that id.
 */
function plaidClientServing(...served: (Record<string, unknown> | null)[]) {
  const getWebhookVerificationKey = jest.fn();
  for (const key of served) {
    getWebhookVerificationKey.mockResolvedValueOnce(key);
  }
  return {
    client: { getWebhookVerificationKey } as unknown as IPlaidClient,
    getWebhookVerificationKey,
  };
}

/** A Plaid-Verification JWT over `body`, signed with the test key pair. */
function signedHeader(
  kid: string,
  body: string = BODY,
  issuedAt: number = nowSeconds(),
) {
  return new SignJWT({ request_body_sha256: sha256(body) })
    .setProtectedHeader({ alg: "ES256", kid, typ: "JWT" })
    .setIssuedAt(issuedAt)
    .sign(keys.privateKey);
}

function useFakeClock() {
  jest.useFakeTimers({
    now: new Date("2026-06-01T00:00:00Z"),
    doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
  });
}

describe("validatePlaidWebhook", () => {
  it("accepts a fresh ES256 token over the body as sent", async () => {
    const kid = nextKid();
    const { client, getWebhookVerificationKey } = plaidClientServing(
      plaidKey(kid),
    );

    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).resolves.toBeUndefined();
    expect(getWebhookVerificationKey).toHaveBeenCalledWith(kid);
  });

  // Plaid hashes the bytes it sends, so a body whose formatting a
  // re-serialization would not reproduce verifies only as received.
  it("verifies the body as received, not a re-serialization of it", async () => {
    const kid = nextKid();
    const { client } = plaidClientServing(plaidKey(kid));
    const asSent = '{\n  "webhook_type": "TRANSACTIONS",\n  "amount": 1.0\n}';
    const header = await signedHeader(kid, asSent);

    await expect(
      validatePlaidWebhook(client, header, asSent),
    ).resolves.toBeUndefined();
    await expect(
      validatePlaidWebhook(
        client,
        header,
        JSON.stringify(JSON.parse(asSent), null, 2),
      ),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it("refuses a body that differs from the one signed", async () => {
    const kid = nextKid();
    const { client } = plaidClientServing(plaidKey(kid));
    const header = await signedHeader(kid, BODY);

    await expect(
      validatePlaidWebhook(client, header, BODY.replace("item-a", "item-b")),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it("refuses a token issued more than five minutes ago", async () => {
    const kid = nextKid();
    const { client } = plaidClientServing(plaidKey(kid));
    const header = await signedHeader(kid, BODY, nowSeconds() - 6 * 60);

    await expect(
      validatePlaidWebhook(client, header, BODY),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it("refuses a token signed with an algorithm other than ES256", async () => {
    const kid = nextKid();
    const { client, getWebhookVerificationKey } = plaidClientServing(
      plaidKey(kid),
    );
    const header = await new SignJWT({ request_body_sha256: sha256(BODY) })
      .setProtectedHeader({ alg: "HS256", kid })
      .setIssuedAt()
      .sign(new TextEncoder().encode("a-shared-secret-of-thirty-two-bytes"));

    await expect(
      validatePlaidWebhook(client, header, BODY),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(getWebhookVerificationKey).not.toHaveBeenCalled();
  });

  it("refuses a token whose key Plaid reports as expired", async () => {
    const kid = nextKid();
    const { client } = plaidClientServing(plaidKey(kid, nowSeconds() - 60));

    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it("refuses a cached key once its expired_at has passed", async () => {
    useFakeClock();
    const kid = nextKid();
    const { client, getWebhookVerificationKey } = plaidClientServing(
      plaidKey(kid, nowSeconds() + 60),
    );

    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).resolves.toBeUndefined();

    jest.setSystemTime(Date.now() + 2 * 60 * 1000);

    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(1);
  });

  it("reuses a cached key, then fetches it again after 24 hours", async () => {
    useFakeClock();
    const kid = nextKid();
    const { client, getWebhookVerificationKey } = plaidClientServing(
      plaidKey(kid),
      plaidKey(kid),
    );

    await validatePlaidWebhook(client, await signedHeader(kid), BODY);
    await validatePlaidWebhook(client, await signedHeader(kid), BODY);
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(1);

    jest.setSystemTime(Date.now() + TTL.HOUR_24);

    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).resolves.toBeUndefined();
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(2);
  });

  it("refuses a key Plaid retired after it was cached, once it is fetched again", async () => {
    useFakeClock();
    const kid = nextKid();
    const { client, getWebhookVerificationKey } = plaidClientServing(
      plaidKey(kid),
      plaidKey(kid, nowSeconds() + 60),
    );

    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).resolves.toBeUndefined();

    jest.setSystemTime(Date.now() + TTL.HOUR_24);

    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(2);
  });

  it("asks Plaid about a kid it has no key for once per five minutes, then verifies once Plaid has it", async () => {
    useFakeClock();
    const kid = nextKid();
    const { client, getWebhookVerificationKey } = plaidClientServing(
      null,
      plaidKey(kid),
    );

    for (let post = 0; post < 3; post++) {
      await expect(
        validatePlaidWebhook(client, await signedHeader(kid), BODY),
      ).rejects.toBeInstanceOf(UnauthenticatedError);
    }
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(1);

    jest.setSystemTime(Date.now() + TTL.MIN_5 - 1);
    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(1);

    jest.setSystemTime(Date.now() + 1);
    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).resolves.toBeUndefined();
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(2);
  });

  it("shares one Plaid call among concurrent posts under the same kid", async () => {
    const kid = nextKid();
    const { client, getWebhookVerificationKey } = plaidClientServing(null);
    const header = await signedHeader(kid);

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        validatePlaidWebhook(client, header, BODY),
      ),
    );

    for (const result of results) {
      expect(result.status).toBe("rejected");
      expect((result as PromiseRejectedResult).reason).toBeInstanceOf(
        UnauthenticatedError,
      );
    }
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(1);
  });

  // A failed fetch says nothing about the webhook, so it is not a refusal:
  // the caller answers a status Plaid retries.
  it("reports a key fetch that failed as unavailable, and asks Plaid again on the next post", async () => {
    const kid = nextKid();
    const getWebhookVerificationKey = jest
      .fn()
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce(plaidKey(kid));
    const client = { getWebhookVerificationKey } as unknown as IPlaidClient;

    const failure = validatePlaidWebhook(client, await signedHeader(kid), BODY);
    await expect(failure).rejects.toBeInstanceOf(ServiceUnavailableError);
    await expect(failure).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
    });
    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).resolves.toBeUndefined();
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(2);
  });

  it("keeps verifying with the cached key when the 24-hour refetch fails, and asks Plaid again a minute later", async () => {
    useFakeClock();
    const kid = nextKid();
    const getWebhookVerificationKey = jest
      .fn()
      .mockResolvedValueOnce(plaidKey(kid))
      .mockRejectedValueOnce(new Error("timeout of 5000ms exceeded"))
      .mockResolvedValueOnce(plaidKey(kid));
    const client = { getWebhookVerificationKey } as unknown as IPlaidClient;

    await validatePlaidWebhook(client, await signedHeader(kid), BODY);
    jest.setSystemTime(Date.now() + TTL.HOUR_24);

    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).resolves.toBeUndefined();
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(2);

    // The kept key still checks the signature over the body.
    await expect(
      validatePlaidWebhook(
        client,
        await signedHeader(kid),
        BODY.replace("item-a", "item-b"),
      ),
    ).rejects.toBeInstanceOf(UnauthenticatedError);

    jest.setSystemTime(Date.now() + TTL.MIN_1 - 1);
    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).resolves.toBeUndefined();
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(2);

    jest.setSystemTime(Date.now() + 1);
    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).resolves.toBeUndefined();
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(3);
  });

  it("refuses a cached key past its expired_at even when the refetch fails", async () => {
    useFakeClock();
    const kid = nextKid();
    const getWebhookVerificationKey = jest
      .fn()
      .mockResolvedValueOnce(plaidKey(kid, nowSeconds() + 3600))
      .mockRejectedValueOnce(new Error("socket hang up"));
    const client = { getWebhookVerificationKey } as unknown as IPlaidClient;

    await validatePlaidWebhook(client, await signedHeader(kid), BODY);
    jest.setSystemTime(Date.now() + TTL.HOUR_24);

    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(getWebhookVerificationKey).toHaveBeenCalledTimes(2);
  });

  it("drops a cached key once the refetch says Plaid has no key with its kid", async () => {
    useFakeClock();
    const kid = nextKid();
    const { client } = plaidClientServing(plaidKey(kid), null);

    await validatePlaidWebhook(client, await signedHeader(kid), BODY);
    jest.setSystemTime(Date.now() + TTL.HOUR_24);

    await expect(
      validatePlaidWebhook(client, await signedHeader(kid), BODY),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });
});
