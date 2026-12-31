import { getTierLimits } from "@/features/stripe/service/stripe";
import {
  getUserTier,
  type TierDeps,
} from "@/features/stripe/operations/get-user-tier";
import {
  billingMonthReset,
  type IFeatureUsageService,
  type UsageCheckResult,
  type UsageReservation,
} from "./feature-usage-service";
import {
  type LimitOwner,
  type QuotaScope,
  RateLimitedError,
  ServiceUnavailableError,
} from "@/shared/errors";
import { logger } from "@/shared/logger";
import { aiQuotaHoldUsageRatio } from "@/metrics/metrics-definitions";
import type { Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  userResource,
  type IAuthorizationService,
} from "@/server/api/authorization";

const usageLogger = logger.child({ module: "ai-cfo-usage-service" });

export const FEATURE_KEY_AI_CFO = "ai_cfo";

/**
 * The metered AI calls that hold the allowance (ADR 0011 D4): the
 * OpenAI-compatible model proxy, Smart Import's statement and receipt parses
 * and category suggestions, Bank Sync's category and account-mapping
 * suggestions, and an AI assistant turn.
 */
export type AiUsageSurface =
  | "proxy"
  | "parseFile"
  | "parseReceipt"
  | "suggestCategories"
  | "bankSuggestCategories"
  | "bankAccountMapping"
  | "agent";

/** The metered call a hold is taken for. */
export type AiUsageCall = {
  surface: AiUsageSurface;
  /**
   * The model that answered the call, as its provider reports it (a
   * fallback provider's when the primary failed); the model it asked for
   * when none is reported, as when no model answered.
   */
  model?: string;
};

/** A hold to settle, with the call it was taken for. */
export type AiUsageHold = Pick<
  UsageReservation,
  "billingMonth" | "reservedTokens"
> &
  AiUsageCall;

export type AiCfoUsageInfo = {
  currentCount: number;
  maxAllowed: number;
  tier: string;
  billingMonth: string;
};

/**
 * Thin convenience wrapper around FeatureUsageService for AI CFO token billing.
 * Resolves the user's tier to determine the token limit, then delegates to the generic service.
 */
export interface IAiCfoUsageService {
  check(userId: string): Promise<UsageCheckResult>;
  addTokenUsage(userId: string, totalTokens: number): Promise<void>;
  reserve(
    userId: string,
    estimatedTokens: number,
    maxAllowed?: number,
  ): Promise<UsageReservation>;
  reserveOrRefuse(
    userId: string,
    estimatedTokens: number,
    maxAllowed?: number,
    mustFit?: number,
  ): Promise<UsageReservation>;
  settle(
    userId: string,
    hold: AiUsageHold,
    actualTokens: number,
  ): Promise<void>;
  getUsage(identity: Identity): Promise<AiCfoUsageInfo>;
}

/**
 * What a settled hold held against what its call used, so hold estimates can
 * be tuned from real traffic: one log line and one ratio observation. Only
 * counts and fixed names, never the request, its reply or a ledger. A call
 * settled to 0 (no model answered it, or none reported its usage) is
 * `released`.
 */
function recordSettledHold(
  userId: string,
  hold: AiUsageHold,
  actualTokens: number,
): void {
  const used = Math.max(0, actualTokens);
  const outcome = used > 0 ? "charged" : "released";
  usageLogger.info("AI usage hold settled", {
    userId,
    surface: hold.surface,
    model: hold.model,
    outcome,
    reservedTokens: hold.reservedTokens,
    actualTokens: used,
  });
  if (hold.reservedTokens > 0) {
    aiQuotaHoldUsageRatio.observe(
      { surface: hold.surface, outcome },
      used / hold.reservedTokens,
    );
  }
}

/** A spent monthly allowance in words: how much was used, and when it resets. */
export function monthlyQuotaUsedUp({
  currentCount,
  maxAllowed,
  billingMonth,
}: UsageCheckResult): string {
  return `This account's monthly AI quota is used up (${currentCount} of ${maxAllowed} tokens in ${billingMonth}). It resets at ${billingMonthReset(billingMonth)}.`;
}

/**
 * Work that must fit in what is left of the month's allowance (`mustFit`) and
 * does not, while some is left. The caller says what the work was.
 */
export class AllowanceTooSmallError extends Error {
  constructor(
    /** The most tokens that still fit. */
    readonly tokensLeft: number,
    /** When the allowance renews, as an ISO instant. */
    readonly blockedUntil: string,
  ) {
    super("More tokens than are left of the month's AI allowance");
  }
}

/** The account's spent monthly allowance, with when it resets. */
function monthlyQuotaRefusal(
  userId: string,
  usage: UsageCheckResult,
): RateLimitedError {
  usageLogger.warn("AI CFO token limit reached", {
    userId,
    currentCount: usage.currentCount,
    maxAllowed: usage.maxAllowed,
    billingMonth: usage.billingMonth,
  });
  return new RateLimitedError(undefined, monthlyQuotaUsedUp(usage), {
    quotaScope: "account_monthly" satisfies QuotaScope,
    blockedUntil: billingMonthReset(usage.billingMonth),
    currentCount: usage.currentCount,
    maxAllowed: usage.maxAllowed,
    billingMonth: usage.billingMonth,
    limitOwner: "REQUESTER" satisfies LimitOwner,
  });
}

export class AiCfoUsageService implements IAiCfoUsageService {
  constructor(
    private readonly featureUsageService: IFeatureUsageService,
    private readonly tiers: TierDeps,
    private readonly authorization: IAuthorizationService,
  ) {}

  /**
   * Checks whether the user has remaining token quota (read-only, no increment).
   * Call this before running the LLM to gate access.
   */
  async check(userId: string): Promise<UsageCheckResult> {
    const tier = await getUserTier({ ...this.tiers, userId });
    const tierLimits = getTierLimits(tier);
    const result = await this.featureUsageService.checkUsage(
      userId,
      FEATURE_KEY_AI_CFO,
      tierLimits.aiCfoTokensMax,
    );
    return result;
  }

  /**
   * `reserve` for a caller that answers a spent allowance with the account's
   * monthly refusal (429 `account_monthly`: the model proxy and the agent):
   * holds `estimatedTokens` until `settle`, or throws that refusal and holds
   * nothing. When some of the month is left but not `mustFit` tokens, it
   * throws `AllowanceTooSmallError` instead.
   */
  async reserveOrRefuse(
    userId: string,
    estimatedTokens: number,
    maxAllowed?: number,
    mustFit = 0,
  ): Promise<UsageReservation> {
    const reservation = await this.readUsageStore(userId, () =>
      this.reserve(userId, estimatedTokens, maxAllowed, mustFit),
    );
    if (reservation.allowed) return reservation;
    const tokensLeft = reservation.maxAllowed - reservation.currentCount - 1;
    if (mustFit === 0 || tokensLeft < 0)
      throw monthlyQuotaRefusal(userId, reservation);
    usageLogger.info("AI CFO work larger than the tokens left", {
      userId,
      mustFit,
      tokensLeft,
      maxAllowed: reservation.maxAllowed,
      billingMonth: reservation.billingMonth,
    });
    throw new AllowanceTooSmallError(
      tokensLeft,
      billingMonthReset(reservation.billingMonth),
    );
  }

  /** A tier or usage-store failure is the AI service being unavailable. */
  private async readUsageStore<T>(
    userId: string,
    read: () => Promise<T>,
  ): Promise<T> {
    try {
      return await read();
    } catch (err) {
      usageLogger.error("AI CFO usage check failed", {
        userId,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new ServiceUnavailableError("AI CFO");
    }
  }

  /**
   * Adds the actual token count consumed by a completed LLM request.
   * Call this after the handler returns with token usage.
   */
  async addTokenUsage(userId: string, totalTokens: number): Promise<void> {
    await this.featureUsageService.addTokenUsage(
      userId,
      FEATURE_KEY_AI_CFO,
      totalTokens,
    );
  }

  /**
   * Admits an LLM request against the user's tier quota and holds its
   * estimated tokens until `settle`. Call it right before the model call;
   * `allowed: false` means the quota is spent. With `maxAllowed`, the limit
   * an earlier check or reservation of the same work returned, the tier is not
   * looked up again: for a paying user that is a call to Stripe. With
   * `mustFit`, that part of the estimate must fit in what is left as well.
   */
  async reserve(
    userId: string,
    estimatedTokens: number,
    maxAllowed?: number,
    mustFit = 0,
  ): Promise<UsageReservation> {
    maxAllowed ??= getTierLimits(
      await getUserTier({ ...this.tiers, userId }),
    ).aiCfoTokensMax;
    return this.featureUsageService.reserveUsage(
      userId,
      FEATURE_KEY_AI_CFO,
      maxAllowed,
      estimatedTokens,
      mustFit,
    );
  }

  /**
   * Settles a hold to the tokens its call actually used (0 when no model
   * answered it), and records the hold against that usage.
   */
  async settle(
    userId: string,
    hold: AiUsageHold,
    actualTokens: number,
  ): Promise<void> {
    await this.featureUsageService.settleUsage(
      userId,
      FEATURE_KEY_AI_CFO,
      hold,
      actualTokens,
    );
    recordSettledHold(userId, hold, actualTokens);
  }

  /**
   * Read-only usage info for display (e.g., user profile).
   */
  async getUsage(identity: Identity): Promise<AiCfoUsageInfo> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_AI_USAGE_READ,
      resource: userResource(identity.userId),
    });
    const { userId } = identity;
    const tier = await getUserTier({ ...this.tiers, userId });
    const tierLimits = getTierLimits(tier);
    const { currentCount, billingMonth } =
      await this.featureUsageService.getUsage(userId, FEATURE_KEY_AI_CFO);
    return {
      currentCount,
      maxAllowed: tierLimits.aiCfoTokensMax,
      tier,
      billingMonth,
    };
  }
}
