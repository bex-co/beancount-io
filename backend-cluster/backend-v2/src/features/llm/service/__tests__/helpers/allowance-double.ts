/**
 * The AI allowance as parse tests see it. `check` admits unless a test says
 * otherwise, and a web parse's hold is always admitted. `charge` records what
 * the account is charged: the tokens a web parse's hold settled to, or the
 * tokens a mobile parse recorded. A hold settled to 0, as a failed parse's
 * is, charges nothing.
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
  return { check, reserve, settle, addTokenUsage: charge };
}
