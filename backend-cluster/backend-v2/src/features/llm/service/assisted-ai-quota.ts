import type {
  AiUsageCall,
  IAiCfoUsageService,
} from "@/features/feature-usage/service/ai-cfo-usage-service";
import type { UsageReservation } from "@/features/feature-usage/service/feature-usage-service";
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

/** The refusal for a spent assisted-AI allowance, whether checked or reserved. */
function assistedQuotaReached({
  maxAllowed,
  currentCount,
}: {
  maxAllowed: number;
  currentCount: number;
}): ResourceLimitReachedError {
  return new ResourceLimitReachedError(
    "AI CFO Token",
    maxAllowed,
    currentCount,
    undefined,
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
 * Hold a model call's estimated tokens, or refuse when the allowance is
 * spent. The hold is atomic, so calls in flight together pass the allowance
 * by at most one reservation.
 */
async function reserveAssistedQuota(
  allowance: Pick<AssistedAiAllowance, "reserve">,
  userId: string,
  estimatedTokens: number,
): Promise<UsageReservation> {
  const reservation = await allowance.reserve(userId, estimatedTokens);
  if (!reservation.allowed) throw assistedQuotaReached(reservation);
  return reservation;
}

/**
 * One metered model call: hold `estimatedTokens`, run `call`, then settle the
 * hold to the tokens it reports, tagged with its `surface` and the model that
 * answered: the `modelId` the call reports (a provider fallback's when the
 * primary failed), else the `model` it asked for. A call that fails settles
 * to 0, releasing its hold.
 */
export async function withAssistedQuota<
  T extends { tokenUsage: TokenUsage; modelId?: string },
>(
  allowance: Pick<AssistedAiAllowance, "reserve" | "settle">,
  userId: string,
  {
    estimatedTokens,
    surface,
    model,
  }: AiUsageCall & { estimatedTokens: number },
  call: () => Promise<T>,
): Promise<T> {
  const reservation = await reserveAssistedQuota(
    allowance,
    userId,
    estimatedTokens,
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
