import {
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
} from "@/foundation/redis/__tests__/fake-redis-counter";

jest.mock("@/shared/logger", () => ({
  logger: {
    child: () => ({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);

import { formatLedgerBytes, KB } from "@/foundation/fava";
import { CACHE_KEYS } from "@/shared/cache";
import type { LedgerOwner } from "@/features/ledger/operations/ledger-limits-lookup";
import { PushMeter } from "../push-allowance";

/**
 * The rule the git proxies hold every push to (ADR 001 D2): one push may carry
 * three times its owner's size limit, and the owner's ledgers may receive that
 * much over a rolling day, except that a push of a hundredth of the limit (one
 * that only deletes files, say) still lands once the day is spent, until the
 * day is a tenth past its budget. The limit here is 100 KB: cap and budget
 * 300 KB, a small push 1 KB, the ceiling 330 KB.
 */
const LIMIT = 100 * KB;
const CAP = 3 * LIMIT;
const SMALL = LIMIT / 100;
const place = { owner: "alice", repo: "book", transport: "ssh" } as const;

function owner(maxRepoSizeKb = LIMIT / KB, ownerId = "usr_1") {
  return Promise.resolve<LedgerOwner>({
    ownerId,
    limits: { maxDirectives: -1, maxRepoSizeKb },
  });
}

async function open(maxRepoSizeKb?: number, ownerId?: string) {
  const meter = await PushMeter.open(owner(maxRepoSizeKb, ownerId), place);
  if (!meter) throw new Error("expected a meter");
  return meter;
}

/** Sends a whole push of `bytes` through a fresh meter, as the proxies do. */
async function push(bytes: number, chunk = 16 * KB) {
  const meter = await open();
  if (meter.refusal) return meter.refusal;
  for (let sent = 0; sent < bytes; sent += chunk) {
    const refusal = await meter.count(Math.min(chunk, bytes - sent));
    if (refusal) {
      await meter.close();
      return refusal;
    }
  }
  await meter.close();
  return null;
}

/** What the owner's day holds, as the store says. */
const day = (ownerId = "usr_1") =>
  [
    ...(fakeRedisCounterState.windows
      .get(CACHE_KEYS.git.pushedBytesByOwner(ownerId))
      ?.values() ?? []),
  ].reduce((a, b) => a + b, 0);

beforeEach(() => fakeRedisCounterState.reset());
afterEach(() => jest.useRealTimers());

describe("one push", () => {
  it("is refused at the chunk that takes it past three times the size limit, naming that cap", async () => {
    const meter = await open();
    expect(await meter.count(CAP)).toBeNull();
    const refusal = await meter.count(1);
    expect(refusal).toMatchObject({ limit: "push" });
    expect(refusal!.reason).toContain(formatLedgerBytes(CAP));
    expect(refusal!.explanation).toContain(formatLedgerBytes(LIMIT));
    // Stopped for good: nothing more is counted or passed on.
    expect(await meter.count(1)).toBe(refusal);
  });

  it("is refused before a byte is forwarded when it declares a length past the cap", async () => {
    const meter = await open();
    expect(meter.declare(CAP)).toBeNull();
    expect(meter.declare(CAP + 1)).toMatchObject({ limit: "push" });
    expect(meter.refusal).toMatchObject({ limit: "push" });
  });

  it("is never limited for an unlimited owner", async () => {
    await expect(PushMeter.open(owner(-1), place)).resolves.toBeNull();
  });

  it("is let through uncounted when the owner's limits cannot be read", async () => {
    await expect(
      PushMeter.open(Promise.reject(new Error("db down")), place),
    ).resolves.toBeNull();
  });
});

describe("the owner's day", () => {
  it("refuses the push that would take it past the budget, and charges what landed", async () => {
    expect(await push(200 * KB)).toBeNull();
    expect(day()).toBe(200 * KB);
    expect(await push(150 * KB)).toMatchObject({ limit: "day" });
  });

  it("says how large a push may be at all when it refuses one: the meter cannot know that this one is larger", async () => {
    expect(await push(200 * KB)).toBeNull();
    const spent = await push(CAP + 50 * KB);
    expect(spent).toMatchObject({ limit: "day" });
    expect(spent!.explanation).toContain(
      `of up to ${formatLedgerBytes(CAP)} each`,
    );
  });

  it("does not count the flush packet that git sends before a push it streams", async () => {
    expect(await push(4)).toBeNull();
    expect(day()).toBe(0);
    // A chunk that ends on the cap had met a day of four bytes, and a push
    // larger than the cap was told to wait for tomorrow.
    const meter = await open();
    expect(await meter.count(CAP)).toBeNull();
    expect(await meter.count(1)).toMatchObject({ limit: "push" });
  });

  it("counts every byte of a push that begins like a flush packet", async () => {
    const meter = await open();
    await meter.count(4);
    await meter.count(1);
    await meter.close();
    expect(day()).toBe(5);
  });

  it("is shared by every ledger and transport of one owner, and by no other owner", async () => {
    expect(await push(200 * KB)).toBeNull();
    const https = await PushMeter.open(owner(), {
      ...place,
      repo: "other",
      transport: "https",
    });
    expect(https!.declare(150 * KB)).toMatchObject({ limit: "day" });

    const someoneElse = await open(undefined, "usr_2");
    expect(someoneElse.declare(150 * KB)).toBeNull();
  });

  it("takes back what a refused push was charged, so the next push may use it", async () => {
    // Charged as it went, in steps of a small push, then cut at the cap.
    expect(await push(CAP + 50 * KB)).toMatchObject({ limit: "push" });
    expect(day()).toBe(0);
    expect(await push(CAP)).toBeNull();
    expect(day()).toBe(CAP);
  });

  it("still lets a push that only deletes files through once it is spent", async () => {
    expect(await push(CAP)).toBeNull();
    expect(await push(SMALL + 1)).toMatchObject({ limit: "day" });
    // A delete is a commit and a tree or two: a few hundred bytes.
    expect(await push(400)).toBeNull();
    expect(await push(SMALL)).toBeNull();
    expect(day()).toBe(CAP + 400 + SMALL);
  });

  it("refuses every push, before any of it is forwarded, once small ones take it a tenth past the budget", async () => {
    expect(await push(CAP)).toBeNull();
    for (let i = 0; i < 30; i++) expect(await push(SMALL)).toBeNull();
    const meter = await open();
    expect(meter.refusal).toMatchObject({ limit: "day" });
    expect(meter.refusal!.explanation).toContain("dashboard");
  });

  it("refuses a small push that would take it a tenth past the budget", async () => {
    expect(await push(CAP)).toBeNull();
    for (let i = 0; i < 29; i++) expect(await push(SMALL)).toBeNull();
    expect(await push(SMALL / 2)).toBeNull();
    // Small, but it would cross the ceiling.
    expect(await push(SMALL)).toMatchObject({ limit: "day" });
  });

  it("sees a push still in progress on another connection", async () => {
    const first = await open();
    const second = await open();
    // Each charges its day as it goes, so neither can carry the whole budget
    // while the other is carrying most of it.
    for (let i = 0; i < 25; i++) expect(await first.count(8 * KB)).toBeNull();
    let refusal = null;
    for (let i = 0; i < 25 && !refusal; i++) {
      refusal = await second.count(8 * KB);
    }
    expect(refusal).toMatchObject({ limit: "day" });
  });

  it("rolls on: what was pushed a day ago no longer counts", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-26T10:30:00Z") });
    expect(await push(CAP)).toBeNull();
    jest.setSystemTime(new Date("2026-12-27T09:00:00Z"));
    expect(await push(SMALL + 1)).toMatchObject({ limit: "day" });
    jest.setSystemTime(new Date("2026-12-27T10:30:00Z"));
    expect(await push(CAP)).toBeNull();
  });

  it("fails open when the store is down, while each push is still held to its cap", async () => {
    fakeRedisCounterState.down = true;
    expect(await push(CAP)).toBeNull();
    expect(await push(CAP)).toBeNull();
    expect(await push(CAP + 1)).toMatchObject({ limit: "push" });
  });
});
