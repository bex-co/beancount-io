/** A Free account's month as `check` reads it, with this many tokens used. */
export function freeMonth(currentCount: number) {
  return {
    allowed: currentCount < 20_000,
    currentCount,
    maxAllowed: 20_000,
    billingMonth: "2026-12",
  };
}

/**
 * The AI allowance as parse and suggestion tests see it. `check` admits unless
 * a test says otherwise, and a call's hold is always admitted. `charge`
 * records what the account is charged: the tokens a hold settled to. A hold
 * settled to 0, as that of a call no model answered is, charges nothing.
 */
export function allowanceDouble({
  check = jest.fn().mockResolvedValue({ allowed: true }),
  charge = jest.fn(),
}: { check?: jest.Mock; charge?: jest.Mock } = {}) {
  const reserve = jest.fn(async (_userId: string, tokens: number) => ({
    allowed: true,
    currentCount: 0,
    maxAllowed: 20_000,
    billingMonth: "2026-12",
    reservedTokens: tokens,
  }));
  const settle = jest.fn(
    async (userId: string, _hold: unknown, tokens: number) => {
      if (tokens > 0) await charge(userId, tokens);
    },
  );
  return { check, reserve, settle };
}
