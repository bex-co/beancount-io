import {
  type AiUsageCall,
  type IAiCfoUsageService,
  monthlyQuotaUsedUp,
} from "@/features/feature-usage/service/ai-cfo-usage-service";
import type {
  UsageCheckResult,
  UsageReservation,
} from "@/features/feature-usage/service/feature-usage-service";
import { ResourceLimitReachedError } from "@/shared/errors";
import type { TokenUsage } from "../types";

/**
 * The plan's AI allowance as an assisted model call meters it (ADR 0011 D4):
 * checked before the work starts, an estimate held right before the model
 * call, and the hold settled to the tokens the call really used. Smart
 * Import's `LLMService` and Bank Sync's `PlaidItemService` share it.
 */
export type AssistedAiAllowance = Pick<
  IAiCfoUsageService,
  "check" | "reserve" | "settle"
>;

/**
 * What an account may use in a month while the app is exempt from its plan's
 * allowance (ADR 001 D2, ADR 0011 D4): about 450 receipts.
 */
export const EXEMPT_MONTHLY_TOKENS = 2_000_000;

/**
 * The refusal for a spent assisted-AI allowance, whether checked or reserved.
 * An exempt call's says how much was used and when it resets.
 */
function assistedQuotaReached(
  usage: UsageCheckResult,
  exempt = false,
): ResourceLimitReachedError {
  return new ResourceLimitReachedError(
    "AI CFO Token",
    usage.maxAllowed,
    usage.currentCount,
    exempt ? monthlyQuotaUsedUp(usage) : undefined,
    { limitOwner: "REQUESTER" },
  );
}

/** Refuse before any work when the caller's allowance is already spent. */
export async function assertAssistedQuota(
  allowance: Pick<AssistedAiAllowance, "check">,
  userId: string,
): Promise<void> {
  const usageCheck = await allowance.check(userId);
  if (!usageCheck.allowed) throw assistedQuotaReached(usageCheck);
}

/**
 * `assertAssistedQuota` for a call exempt from the plan's allowance: refuse
 * when the account has used `EXEMPT_MONTHLY_TOKENS`, or its plan's allowance
 * when that is more. Returns the limit, for the call's hold (-1: unlimited).
 */
export async function assertExemptQuota(
  allowance: Pick<AssistedAiAllowance, "check">,
  userId: string,
): Promise<number> {
  const usage = await allowance.check(userId);
  if (usage.maxAllowed === -1) return -1;
  const maxAllowed = Math.max(usage.maxAllowed, EXEMPT_MONTHLY_TOKENS);
  if (usage.currentCount >= maxAllowed)
    throw assistedQuotaReached({ ...usage, maxAllowed }, true);
  return maxAllowed;
}

/**
 * Hold a model call's estimated tokens, or refuse when the allowance, or an
 * exempt call's own limit, is spent. The hold is atomic, so calls in flight
 * together pass the allowance by at most one reservation.
 */
async function reserveAssistedQuota(
  allowance: Pick<AssistedAiAllowance, "reserve">,
  userId: string,
  estimatedTokens: number,
  exemptLimit: number | undefined,
): Promise<UsageReservation> {
  const reservation = await allowance.reserve(
    userId,
    estimatedTokens,
    exemptLimit,
  );
  if (!reservation.allowed)
    throw assistedQuotaReached(reservation, exemptLimit !== undefined);
  return reservation;
}

/**
 * One metered model call: hold `estimatedTokens`, run `call`, then settle the
 * hold to the tokens it reports, tagged with its `surface` and the model that
 * answered: the `modelId` the call reports (a provider fallback's when the
 * primary failed), else the `model` it asked for. A call that fails settles
 * to 0, releasing its hold. An exempt call passes the `exemptLimit` that
 * `assertExemptQuota` returned.
 */
export async function withAssistedQuota<
  T extends { tokenUsage: TokenUsage; modelId?: string },
>(
  allowance: Pick<AssistedAiAllowance, "reserve" | "settle">,
  userId: string,
  {
    estimatedTokens,
    exemptLimit,
    surface,
    model,
  }: AiUsageCall & { estimatedTokens: number; exemptLimit?: number },
  call: () => Promise<T>,
): Promise<T> {
  const reservation = await reserveAssistedQuota(
    allowance,
    userId,
    estimatedTokens,
    exemptLimit,
  );
  let usedTokens = 0;
  let answeredBy = model;
  try {
    const result = await call();
    usedTokens = result.tokenUsage.inputTokens + result.tokenUsage.outputTokens;
    answeredBy = result.modelId ?? model;
    return result;
  } finally {
    await allowance.settle(
      userId,
      { ...reservation, surface, model: answeredBy },
      usedTokens,
    );
  }
}
