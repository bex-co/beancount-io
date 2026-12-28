import { createHash } from "node:crypto";
import { consumeSlidingWindows } from "@/foundation/redis/redis-admission";
import { RateLimitedError, ServiceUnavailableError } from "@/shared/errors";
import { CACHE_KEYS, TTL } from "@/shared/cache";
import { rateLimitAddress } from "@/server/client-address";

/** The digest a source's quotas are keyed on, so the key holds no address. */
const sourceDigest = (ip: string) =>
  createHash("sha256").update(rateLimitAddress(ip)).digest("hex");

/** Every password attempt spends these quotas, including successful sign-ins. */
export async function enforcePasswordRequestLimits(
  email: string,
  ip: string,
): Promise<void> {
  const address = sourceDigest(ip);
  const account = createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest("hex");
  await enforcePasswordIpLimits(ip);
  await enforce([
    {
      key: CACHE_KEYS.auth.passwordRequests("email", account, TTL.MIN_1),
      max: 30,
      windowMs: TTL.MIN_1,
    },
    {
      key: CACHE_KEYS.auth.passwordRequests("email", account, TTL.HOUR_1),
      max: 120,
      windowMs: TTL.HOUR_1,
    },
    {
      key: CACHE_KEYS.auth.passwordRequests(
        "pair",
        `${address}:${account}`,
        TTL.MIN_1,
      ),
      max: 10,
      windowMs: TTL.MIN_1,
    },
  ]);
}

/** Recovery keeps the ordinary global source cap, with a separate verified-account lane. */
export async function enforcePasswordIpLimits(ip: string): Promise<void> {
  const address = sourceDigest(ip);
  await enforce([
    {
      key: CACHE_KEYS.auth.passwordRequests("ip", address, TTL.MIN_1),
      max: 60,
      windowMs: TTL.MIN_1,
    },
    {
      key: CACHE_KEYS.auth.passwordRequests("ip", address, TTL.HOUR_1),
      max: 300,
      windowMs: TTL.HOUR_1,
    },
  ]);
}

async function enforce(
  buckets: { key: string; max: number; windowMs: number }[],
): Promise<void> {
  const decision = await consumeSlidingWindows(buckets);
  if (!decision) throw new ServiceUnavailableError("Password verification", 5);
  if (!decision.allowed) {
    throw new RateLimitedError(
      Math.max(1, Math.ceil(decision.retryAfterMs / 1000)),
      "Too many sign-in attempts. Please try again later.",
    );
  }
}
