import { jwtVerify, decodeProtectedHeader } from "jose";
import { createHash, timingSafeEqual } from "crypto";
import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { TTL } from "@/shared/cache";
import type { IPlaidClient } from "@/features/plaid/service/plaid-client";
import { ServiceUnavailableError, UnauthenticatedError } from "@/shared/errors";

const verificationLogger = logger.child({
  module: "plaid-webhook-verification",
});

/** A Plaid verification key as fetched, with Plaid's own expiry for it. */
interface CachedVerificationKey {
  key: CryptoKey;
  /** Plaid's `expired_at` (Unix seconds), or null while the key is current. */
  expiredAt: number | null;
  /** When to ask Plaid about this key again (ms). */
  refreshAt: number;
}

/**
 * How long a fetched key is trusted before Plaid is asked again. Plaid sets
 * `expired_at` on a key it has retired, so a refetch picks that up.
 */
const KEY_CACHE_TTL = TTL.HOUR_24;

/**
 * When a refetch cannot reach Plaid, the cached key stays in use and Plaid is
 * asked again after this long, so an outage delays one webhook a minute by a
 * failed call rather than every webhook.
 */
const KEY_REFETCH_RETRY = TTL.MIN_1;

/** Plaid verification keys by `kid`, to spare a Plaid API call per webhook. */
const publicKeyCache = new Map<string, CachedVerificationKey>();

/**
 * How long a `kid` Plaid's key endpoint said it has no key for is refused
 * without asking Plaid again, so repeated posts under one unknown kid cost one
 * Plaid call per window. Only that answer is remembered: a failed fetch
 * (network error, 5xx) is asked again on the next post.
 *
 * Plaid documents no rotation schedule. A genuine webhook's kid is one Plaid
 * has issued, so it could land here only if Plaid's key endpoint briefly lagged
 * behind a new key; the window is short (a token's own 5-minute validity) so
 * such a kid is asked about again within minutes.
 */
const UNKNOWN_KID_TTL = TTL.MIN_5;

/** At most this many unknown kids are remembered; the oldest is dropped first. */
const MAX_UNKNOWN_KIDS = 1000;

/** When Plaid answered that it has no key for each kid (ms), oldest first. */
const unknownKids = new Map<string, number>();

/** Key fetches in flight by `kid`, so concurrent posts share one Plaid call. */
const pendingKeyFetches = new Map<
  string,
  Promise<CachedVerificationKey | null>
>();

/**
 * Validates a Plaid webhook by verifying its cryptographic signature
 *
 * Implements Plaid's webhook verification protocol:
 * 1. Extract JWT from Plaid-Verification header
 * 2. Decode JWT header to get kid (key ID)
 * 3. Fetch public key from Plaid API (cached for 24 h); refuse a key whose
 *    `expired_at` has passed, and for 5 minutes refuse without asking Plaid
 *    a kid Plaid answered it has no key for. When Plaid cannot be reached, a
 *    cached key stays in use; with none, verification cannot be done yet
 * 4. Verify JWT signature with public key (ES256)
 * 5. Check timestamp (must be <5 minutes old)
 * 6. Verify request body SHA-256 hash
 *
 * @param plaidClient - Plaid client instance for fetching verification keys
 * @param verificationHeader - The Plaid-Verification JWT header value
 * @param rawBody - The request body exactly as received; Plaid's
 *   `request_body_sha256` covers those bytes, whitespace included
 * @throws {UnauthenticatedError} If the webhook fails verification
 * @throws {ServiceUnavailableError} If Plaid could not be asked for the key
 *   and none is cached, so the webhook could not be verified yet
 *
 * @see https://plaid.com/docs/api/webhooks/webhook-verification/
 */
export async function validatePlaidWebhook(
  plaidClient: IPlaidClient,
  verificationHeader: string | undefined,
  rawBody: string,
): Promise<void> {
  if (!verificationHeader) {
    verificationLogger.warn("Missing Plaid-Verification header");
    throw new UnauthenticatedError("Missing webhook verification header");
  }

  try {
    // Step 1: Decode JWT header to get kid (key ID)
    const header = decodeProtectedHeader(verificationHeader);
    const kid = header.kid;

    if (!kid) {
      verificationLogger.warn("Missing kid in JWT header");
      throw new UnauthenticatedError("Invalid verification token");
    }

    // Verify algorithm is ES256
    if (header.alg !== "ES256") {
      verificationLogger.warn("Invalid JWT algorithm", {
        algorithm: header.alg,
      });
      throw new UnauthenticatedError("Invalid verification algorithm");
    }

    // Step 2: Get public key (cached or fetch from Plaid)
    const publicKey = await getVerificationKey(plaidClient, kid);

    // Step 3: Verify JWT signature and check timestamp (max age: 5 minutes)
    const { payload } = await jwtVerify(verificationHeader, publicKey, {
      algorithms: ["ES256"],
      maxTokenAge: "5m", // Prevent replay attacks
    });

    // Step 4: Verify request body hash
    const requestBodySha256 = payload.request_body_sha256;

    if (!requestBodySha256 || typeof requestBodySha256 !== "string") {
      verificationLogger.warn("Missing request_body_sha256 in JWT payload");
      throw new UnauthenticatedError("Invalid verification payload");
    }

    // Calculate SHA-256 of request body using Node.js built-in crypto
    const calculatedHash = createHash("sha256")
      .update(rawBody, "utf8")
      .digest("hex");

    // Use constant-time comparison to prevent timing attacks
    // Convert strings to Buffers for timingSafeEqual (requires equal-length buffers)
    const expectedBuffer = Buffer.from(requestBodySha256, "utf8");
    const calculatedBuffer = Buffer.from(calculatedHash, "utf8");

    if (
      expectedBuffer.length !== calculatedBuffer.length ||
      !timingSafeEqual(expectedBuffer, calculatedBuffer)
    ) {
      verificationLogger.warn("Request body hash mismatch", {
        expected: requestBodySha256,
        calculated: calculatedHash,
      });
      throw new UnauthenticatedError("Invalid webhook signature");
    }

    verificationLogger.debug("Webhook signature verified successfully", {
      kid,
      iat: payload.iat,
    });
  } catch (error) {
    if (
      error instanceof UnauthenticatedError ||
      error instanceof ServiceUnavailableError
    ) {
      throw error;
    }

    // Log unexpected errors
    verificationLogger.error("Webhook verification failed", {
      error: summarizeHttpError(error),
    });
    throw new UnauthenticatedError("Webhook verification failed");
  }
}

/**
 * The verification key for `kid`: from the cache while it is fresh, otherwise
 * fetched from Plaid again. A key Plaid reports as expired is refused.
 */
async function getVerificationKey(
  plaidClient: IPlaidClient,
  kid: string,
): Promise<CryptoKey> {
  let entry = publicKeyCache.get(kid);

  if (!entry) {
    entry = await fetchVerificationKey(plaidClient, kid);
  } else if (Date.now() >= entry.refreshAt) {
    entry = await refreshVerificationKey(plaidClient, kid, entry);
  }

  if (entry.expiredAt !== null && entry.expiredAt * 1000 <= Date.now()) {
    verificationLogger.warn("Plaid verification key has expired", {
      kid,
      expiredAt: entry.expiredAt,
    });
    throw new UnauthenticatedError("Expired verification key");
  }

  return entry.key;
}

/**
 * Asks Plaid about a cached key again. If Plaid cannot be reached, the cached
 * key stays in use (its `expired_at` is still checked) and Plaid is asked again
 * after `KEY_REFETCH_RETRY`. Plaid answering that it has no such key, or with
 * an expired one, replaces the cached key as usual.
 */
async function refreshVerificationKey(
  plaidClient: IPlaidClient,
  kid: string,
  cached: CachedVerificationKey,
): Promise<CachedVerificationKey> {
  try {
    return await fetchVerificationKey(plaidClient, kid);
  } catch (error) {
    if (!(error instanceof ServiceUnavailableError)) throw error;
    verificationLogger.warn(
      "Plaid verification key refetch failed; using the cached key",
      { kid },
    );
    cached.refreshAt = Date.now() + KEY_REFETCH_RETRY;
    return cached;
  }
}

/**
 * Fetches the key for `kid` from Plaid, sharing one call among concurrent
 * requests. A kid Plaid answered it has no key for within `UNKNOWN_KID_TTL` is
 * refused without a call.
 */
async function fetchVerificationKey(
  plaidClient: IPlaidClient,
  kid: string,
): Promise<CachedVerificationKey> {
  const unknownSince = unknownKids.get(kid);
  if (unknownSince !== undefined) {
    if (Date.now() - unknownSince < UNKNOWN_KID_TTL) {
      verificationLogger.debug("Refusing a kid Plaid has no key for", { kid });
      throw new UnauthenticatedError("Unknown verification key");
    }
    unknownKids.delete(kid);
  }

  let pending = pendingKeyFetches.get(kid);
  if (!pending) {
    pending = loadVerificationKey(plaidClient, kid).finally(() =>
      pendingKeyFetches.delete(kid),
    );
    pendingKeyFetches.set(kid, pending);
  }

  const entry = await pending;
  if (!entry) {
    throw new UnauthenticatedError("Unknown verification key");
  }
  return entry;
}

/**
 * One Plaid call for `kid`; caches the key, or remembers that it is unknown.
 * Any failure other than Plaid's "no such key" answer (network, timeout, a
 * Plaid error) says nothing about the webhook, so it is a
 * `ServiceUnavailableError`, not a refusal.
 */
async function loadVerificationKey(
  plaidClient: IPlaidClient,
  kid: string,
): Promise<CachedVerificationKey | null> {
  verificationLogger.debug("Fetching public key from Plaid", { kid });
  let jwk: Record<string, unknown> | null;
  try {
    jwk = await plaidClient.getWebhookVerificationKey(kid);
  } catch (error) {
    verificationLogger.warn("Could not fetch a Plaid verification key", {
      kid,
      reason: error instanceof Error ? error.message : String(error),
    });
    throw new ServiceUnavailableError("Plaid webhook verification");
  }

  if (!jwk) {
    verificationLogger.warn("Plaid has no verification key with this kid", {
      kid,
    });
    publicKeyCache.delete(kid);
    if (unknownKids.size >= MAX_UNKNOWN_KIDS) {
      const oldest = unknownKids.keys().next().value;
      if (oldest !== undefined) unknownKids.delete(oldest);
    }
    unknownKids.set(kid, Date.now());
    return null;
  }

  const entry: CachedVerificationKey = {
    key: await importJWK(jwk),
    expiredAt: typeof jwk.expired_at === "number" ? jwk.expired_at : null,
    refreshAt: Date.now() + KEY_CACHE_TTL,
  };
  publicKeyCache.set(kid, entry);
  verificationLogger.debug("Public key cached", { kid });
  return entry;
}

/**
 * Import JWK (JSON Web Key) from Plaid's webhook verification key format
 */
async function importJWK(jwk: Record<string, unknown>): Promise<CryptoKey> {
  // Convert Plaid's JWK format to Web Crypto API format
  // Note: kid is not part of JsonWebKey type, it's just metadata
  const keyData: JsonWebKey = {
    kty: jwk.kty as string,
    use: jwk.use as string,
    alg: jwk.alg as string,
    crv: jwk.crv as string,
    x: jwk.x as string,
    y: jwk.y as string,
  };

  return await crypto.subtle.importKey(
    "jwk",
    keyData,
    {
      name: "ECDSA",
      namedCurve: "P-256",
    },
    false,
    ["verify"],
  );
}
