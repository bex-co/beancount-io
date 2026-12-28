import {
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);

import {
  ANONYMOUS_BUDGETS,
  OP_BUDGETS,
  clearRateLimitShadows,
  consume,
  consumeAnonymous,
  consumeIntrospection,
  type RateLimitDecision,
} from "../rate-limit";

/**
 * Every per-IP family charges a source rather than a literal address string:
 * an IPv6 /64 however its addresses are spelled, and an IPv4 address whether
 * the socket reports it plainly or IPv4-mapped.
 */

type Charge = (ip: string) => Promise<RateLimitDecision>;

const families: { family: string; max: number; charge: Charge }[] = [
  {
    family: "an anonymous REST intake",
    max: ANONYMOUS_BUDGETS.oauth.max,
    charge: (ip) => consumeAnonymous({ path: "/api-gateway/oauth/token", ip }),
  },
  {
    family: "an anonymous operation",
    max: OP_BUDGETS["GQL Mutation.signIn"].max,
    charge: (ip) => consume({ opId: "GQL Mutation.signIn", ip }),
  },
  {
    family: "the introspection family",
    max: ANONYMOUS_BUDGETS.introspection.max,
    charge: (ip) => consumeIntrospection(ip),
  },
];

beforeEach(() => {
  fakeRedisCounterState.reset();
  clearRateLimitShadows();
});

/**
 * Spends a whole budget, cycling through `addresses`, then answers whether
 * `next` is still admitted.
 */
async function admittedAfterSpending(
  { max, charge }: { max: number; charge: Charge },
  addresses: readonly string[],
  next: string,
): Promise<boolean> {
  for (let i = 0; i < max; i++) {
    expect(await charge(addresses[i % addresses.length])).toMatchObject({
      allowed: true,
    });
  }
  return (await charge(next)).allowed;
}

describe.each(families)("$family", (limit) => {
  it("charges every address in one IPv6 /64 to one budget", async () => {
    const addresses = Array.from(
      { length: limit.max },
      (_, i) => `2001:db8:1:2::${(i + 1).toString(16)}`,
    );

    expect(
      await admittedAfterSpending(
        limit,
        addresses,
        "2001:db8:1:2:ffff:ffff:ffff:ffff",
      ),
    ).toBe(false);
  });

  it("keeps different IPv6 /64s on separate budgets", async () => {
    expect(
      await admittedAfterSpending(
        limit,
        ["2001:db8:1:2::1"],
        "2001:db8:1:3::1",
      ),
    ).toBe(true);
  });

  it("charges zero-compressed and expanded spellings to one budget", async () => {
    expect(
      await admittedAfterSpending(
        limit,
        ["2001:db8::1", "2001:0DB8:0000:0000:0000:0000:0000:0001"],
        "2001:db8:0:0::1",
      ),
    ).toBe(false);
  });

  it("charges an IPv4-mapped IPv6 address to its IPv4 address", async () => {
    expect(
      await admittedAfterSpending(
        limit,
        ["192.0.2.1", "::ffff:192.0.2.1"],
        "::ffff:c000:201",
      ),
    ).toBe(false);
  });

  it("keeps each IPv4 address on its own budget, under its own key", async () => {
    expect(await admittedAfterSpending(limit, ["192.0.2.1"], "192.0.2.2")).toBe(
      true,
    );
    expect((await limit.charge("192.0.2.1")).allowed).toBe(false);
    const subjects = [...fakeRedisCounterState.counters.keys()].map((key) =>
      key.split(":"),
    );
    expect(
      subjects.filter((parts) => parts.includes("192.0.2.1")),
    ).toHaveLength(1);
    expect(
      subjects.filter((parts) => parts.includes("192.0.2.2")),
    ).toHaveLength(1);
  });
});
