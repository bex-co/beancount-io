import {
  type AiUsageCall,
  type IAiCfoUsageService,
  monthlyQuotaUsedUp,
} from "@/features/feature-usage/service/ai-cfo-usage-service";
import type {
  UsageCheckResult,
  UsageReservation,
} from "@/features/feature-usage/service/feature-usage-service";
import {
  DomainError,
  ErrorCategory,
  ResourceLimitReachedError,
} from "@/shared/errors";
import { ModelCallError } from "../utils/ai-error-summary";
import type { LLMClient } from "../utils/llm-client";

/**
 * The plan's AI allowance as an assisted model call meters it (ADR 0011 D4):
 * checked before the work starts, an estimate held right before the model
 * call, and the hold settled to the tokens the model's answers used, whether
 * or not they could be used. Smart Import's `LLMService` and Bank Sync's
 * `PlaidItemService` share it.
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
 * exempt call's own limit, is spent. The hold is atomic, so the holds of calls
 * in flight together pass the allowance by at most one of them.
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
 * A metered call that failed after the model had answered: the failure it
 * was, saying that the attempt used part of the month's allowance, in words
 * and as `aiAllowanceUsed` for a client that shows its own.
 */
class ChargedCallError extends DomainError {
  constructor(readonly cause: DomainError | ModelCallError) {
    const failure = cause instanceof DomainError ? cause : undefined;
    const message = failure?.message ?? "The AI could not finish this request";
    super(
      failure?.category ?? ErrorCategory.SERVICE_UNAVAILABLE,
      `${message.replace(/\.?$/, ".")} This attempt used part of this month's AI allowance.`,
      {
        hint: "Trying again uses more of this month's AI allowance.",
        ...failure?.metadata,
        aiAllowanceUsed: true,
      },
      failure?.httpStatusHint,
    );
  }
}

/**
 * One metered model call: hold `estimatedTokens`, run `call` with a client
 * that counts every answer it gets, then settle the hold to that count, tagged
 * with its `surface` and the model that gave the first answer (a provider
 * fallback's when the primary failed), or the one asked for when none did. A
 * call that fails after an answer is charged for it, and its error says so;
 * one the model never answered settles to 0, releasing its hold. An exempt
 * call passes the `exemptLimit` that `assertExemptQuota` returned.
 */
export async function withAssistedQuota<T>(
  allowance: Pick<AssistedAiAllowance, "reserve" | "settle">,
  userId: string,
  {
    estimatedTokens,
    exemptLimit,
    surface,
    llmClient,
  }: Pick<AiUsageCall, "surface"> & {
    estimatedTokens: number;
    exemptLimit?: number;
    llmClient: LLMClient;
  },
  call: (llmClient: LLMClient) => Promise<T>,
): Promise<T> {
  const reservation = await reserveAssistedQuota(
    allowance,
    userId,
    estimatedTokens,
    exemptLimit,
  );
  let usedTokens = 0;
  let answeredBy: string | undefined;
  const counted = llmClient.metered(({ tokens, modelId }) => {
    usedTokens += tokens;
    answeredBy ??= modelId;
  });
  try {
    return await call(counted);
  } catch (error) {
    // Anything else is a fault nobody shaped for a reader; it stays itself.
    const shaped =
      error instanceof DomainError || error instanceof ModelCallError;
    throw usedTokens > 0 && shaped ? new ChargedCallError(error) : error;
  } finally {
    await allowance.settle(
      userId,
      { ...reservation, surface, model: answeredBy ?? llmClient.modelId },
      usedTokens,
    );
  }
}
