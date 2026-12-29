import {
  fakeRedisAdmission as mockAdmission,
  fakeRedisAdmissionState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
import {
  admitAccessNotice,
  consumeMailDelivery,
  enforceMailRequestLimits,
  enforceRecoveryProofLimits,
  enforceVerifiedRecoveryAccountLimit,
} from "../auth-mail-limits";
import { RateLimitedError, ServiceUnavailableError } from "@/shared/errors";
jest.mock("@/foundation/redis/redis-admission", () => mockAdmission);
let now: number;
beforeEach(() => {
  fakeRedisAdmissionState.reset();
  now = 1_000_000;
  jest.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => jest.restoreAllMocks());

test("all mail actions share cooldown and rolling hourly delivery cap", async () => {
  for (let n = 0; n < 5; n++) {
    expect(await consumeMailDelivery("person@example.com")).toBe(true);
    expect(await consumeMailDelivery(" PERSON@example.com ")).toBe(false);
    now += 60_000;
  }
  expect(await consumeMailDelivery("person@example.com")).toBe(false);
  expect(await consumeMailDelivery("other@example.com")).toBe(true);
  now = 4_600_000;
  expect(await consumeMailDelivery("person@example.com")).toBe(true);
});

test("mail request volume is charged before controlled account key allocation", async () => {
  for (let n = 0; n < 10; n++)
    await enforceMailRequestLimits(`p${n}@example.com`, "192.0.2.1");
  await expect(
    enforceMailRequestLimits("new@example.com", "192.0.2.1"),
  ).rejects.toBeInstanceOf(RateLimitedError);
  await expect(
    enforceMailRequestLimits("new@example.com", "192.0.2.2"),
  ).resolves.toBeUndefined();
  expect(
    [...fakeRedisAdmissionState.windows.keys()].some((k) => k.includes("@")),
  ).toBe(false);
});

test("mail requests from one IPv6 /64 spend one source allowance", async () => {
  for (let n = 0; n < 10; n++)
    await enforceMailRequestLimits(`p${n}@example.com`, `2001:db8:3:4::${n}`);
  await expect(
    enforceMailRequestLimits("new@example.com", "2001:db8:3:4:ffff::1"),
  ).rejects.toBeInstanceOf(RateLimitedError);
  await expect(
    enforceMailRequestLimits("new@example.com", "2001:db8:3:5::1"),
  ).resolves.toBeUndefined();
});

test("proof attempts from one IPv6 /64 spend one source allowance", async () => {
  for (let n = 0; n < 30; n++)
    await enforceRecoveryProofLimits(`challenge-${n}`, `2001:db8:3:4::${n}`);
  await expect(
    enforceRecoveryProofLimits("challenge-x", "2001:db8:3:4:ffff::1"),
  ).rejects.toBeInstanceOf(RateLimitedError);
  await expect(
    enforceRecoveryProofLimits("challenge-x", "2001:db8:3:5::1"),
  ).resolves.toBeUndefined();
});

test("OTP challenge attempts cannot be multiplied by rotating source addresses", async () => {
  for (let n = 0; n < 5; n++)
    await enforceRecoveryProofLimits("challenge-a", `192.0.2.${n}`);
  await expect(
    enforceRecoveryProofLimits("challenge-a", "192.0.2.99"),
  ).rejects.toBeInstanceOf(RateLimitedError);
  await expect(
    enforceRecoveryProofLimits("challenge-b", "192.0.2.99"),
  ).resolves.toBeUndefined();
});

test("all mail and proof admission fail closed on unavailable shared state", async () => {
  fakeRedisAdmissionState.down = true;
  await expect(consumeMailDelivery("p@example.com")).rejects.toBeInstanceOf(
    ServiceUnavailableError,
  );
  await expect(
    enforceMailRequestLimits("p@example.com", "192.0.2.1"),
  ).rejects.toBeInstanceOf(ServiceUnavailableError);
  await expect(
    enforceRecoveryProofLimits("challenge", "192.0.2.1"),
  ).rejects.toBeInstanceOf(ServiceUnavailableError);
  await expect(
    enforceVerifiedRecoveryAccountLimit("p@example.com"),
  ).rejects.toBeInstanceOf(ServiceUnavailableError);
});

test("verified-account allowance is normalized, independent and rolls over after fifteen minutes", async () => {
  for (let n = 0; n < 3; n++) {
    await enforceVerifiedRecoveryAccountLimit(
      n % 2 ? " PERSON@example.com " : "person@example.com",
    );
  }
  await expect(
    enforceVerifiedRecoveryAccountLimit("person@example.com"),
  ).rejects.toBeInstanceOf(RateLimitedError);
  await expect(
    enforceVerifiedRecoveryAccountLimit("other@example.com"),
  ).resolves.toBeUndefined();
  now += 15 * 60_000;
  await expect(
    enforceVerifiedRecoveryAccountLimit("person@example.com"),
  ).resolves.toBeUndefined();
});

test("an account is mailed twenty access notices an hour, then a last one, then none", async () => {
  const admitted: string[] = [];
  for (let n = 0; n < 23; n++) admitted.push(await admitAccessNotice("usr_a"));
  expect(admitted).toEqual([...Array(20).fill("send"), "last", "drop", "drop"]);
  expect(await admitAccessNotice("usr_b")).toBe("send");
  now += 60 * 60_000;
  expect(await admitAccessNotice("usr_a")).toBe("send");
});

test("access notices are sent while the shared state is unavailable", async () => {
  fakeRedisAdmissionState.down = true;
  for (let n = 0; n < 25; n++)
    expect(await admitAccessNotice("usr_a")).toBe("send");
});
