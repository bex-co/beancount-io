/** Every log line written, as `[level, message, meta]`. */
const mockLines: unknown[][] = [];
jest.mock("@/shared/logger", () => {
  const record =
    (level: string) =>
    (...args: unknown[]) =>
      mockLines.push([level, ...args]);
  const logger = {
    debug: record("debug"),
    info: record("info"),
    warn: record("warn"),
    error: record("error"),
    child: () => logger,
  };
  return { logger };
});

import { register } from "prom-client";
import { aiQuotaHoldUsageRatio } from "@/metrics/metrics-definitions";
import { observed } from "@/metrics/__tests__/metric-values";
import {
  AiCfoUsageService,
  type AiUsageHold,
  AllowanceTooSmallError,
  FEATURE_KEY_AI_CFO,
} from "../ai-cfo-usage-service";
import { billingMonthReset } from "../feature-usage-service";
import type { IFeatureUsageService } from "../feature-usage-service";
import { SubscriptionTier } from "@/features/stripe/service/stripe";
import {
  getUserTier,
  type TierDeps,
} from "@/features/stripe/operations/get-user-tier";
import type { Identity } from "@/server/api/identity";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization";

// Mock the cross-service tier operation; the pure getTierLimits runs for real.
jest.mock("@/features/stripe/operations/get-user-tier");

const mockGetUserTier = getUserTier as jest.Mock;

// Real tier-limit token caps (from TIER_LIMITS)
const FREE_TOKENS = 20_000;
const PREMIUM_TOKENS = 500_000;

describe("AiCfoUsageService", () => {
  let service: AiCfoUsageService;
  // Typed against the INTERFACE: no `as unknown as` cast, and every
  // `mockResolvedValue` below is checked against the real method signatures.
  let mockFeatureUsageService: jest.Mocked<IFeatureUsageService>;
  // The plan sources are forwarded to getUserTier (mocked), never called here.
  const tiers = { stripe: {}, stores: {} } as TierDeps;
  const identity: Identity = {
    userId: "user1",
    method: "session",
    scopes: new Set(),
  };
  const authorizeOrThrow = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockLines.length = 0;
    register.resetMetrics();

    mockFeatureUsageService = {
      checkUsage: jest.fn(),
      addTokenUsage: jest.fn(),
      reserveUsage: jest.fn(),
      settleUsage: jest.fn(),
      getUsage: jest.fn(),
      getCurrentBillingMonth: jest.fn(),
    };

    service = new AiCfoUsageService(mockFeatureUsageService, tiers, {
      authorize: jest.fn(),
      authorizeOrThrow,
    });
  });

  describe("reserveOrRefuse", () => {
    it("returns the hold the tier's limit admitted", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);
      const held = {
        allowed: true,
        currentCount: 21_499,
        maxAllowed: FREE_TOKENS,
        billingMonth: "2026-12",
        reservedTokens: 1_500,
      };
      mockFeatureUsageService.reserveUsage.mockResolvedValue(held);

      await expect(service.reserveOrRefuse("user-1", 1_500)).resolves.toBe(
        held,
      );
      expect(mockFeatureUsageService.reserveUsage).toHaveBeenCalledWith(
        "user-1",
        FEATURE_KEY_AI_CFO,
        FREE_TOKENS,
        1_500,
        0,
      );
    });

    it("holds against an earlier reservation's limit without looking the plan up", async () => {
      mockFeatureUsageService.reserveUsage.mockResolvedValue({
        allowed: true,
        currentCount: 1_500,
        maxAllowed: PREMIUM_TOKENS,
        billingMonth: "2026-12",
        reservedTokens: 1_500,
      });

      await service.reserveOrRefuse("user-1", 1_500, PREMIUM_TOKENS);

      expect(mockGetUserTier).not.toHaveBeenCalled();
      expect(mockFeatureUsageService.reserveUsage).toHaveBeenCalledWith(
        "user-1",
        FEATURE_KEY_AI_CFO,
        PREMIUM_TOKENS,
        1_500,
        0,
      );
    });

    it("refuses a spent allowance as the account's monthly quota", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);
      mockFeatureUsageService.reserveUsage.mockResolvedValue({
        allowed: false,
        currentCount: 20_000,
        maxAllowed: 20_000,
        billingMonth: "2026-12",
        reservedTokens: 0,
      });

      const error = await service
        .reserveOrRefuse("user-1", 1_500)
        .catch((e: unknown) => e);

      expect(error).toMatchObject({
        category: "RATE_LIMITED",
        metadata: {
          quotaScope: "account_monthly",
          blockedUntil: "2027-01-01T00:00:00.000Z",
          limitOwner: "REQUESTER",
        },
      });
      expect((error as Error).message).toBe(
        "This account's monthly AI quota is used up (20000 of 20000 tokens in 2026-12). It resets at 2027-01-01T00:00:00.000Z.",
      );
      expect(
        (error as { metadata: Record<string, unknown> }).metadata,
      ).not.toHaveProperty("retryAfter");
    });

    it.each([
      ["some is left, but less than must fit", 19_990, 9],
      ["one token is left, which nothing fits in", 19_999, 0],
    ])("says how many tokens are left when %s", async (_name, used, left) => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);
      mockFeatureUsageService.reserveUsage.mockResolvedValue({
        allowed: false,
        currentCount: used,
        maxAllowed: FREE_TOKENS,
        billingMonth: "2026-12",
        reservedTokens: 0,
      });

      const error = await service
        .reserveOrRefuse("user-1", 1_500, undefined, 500)
        .catch((e: unknown) => e);

      expect(mockFeatureUsageService.reserveUsage).toHaveBeenCalledWith(
        "user-1",
        FEATURE_KEY_AI_CFO,
        FREE_TOKENS,
        1_500,
        500,
      );
      expect(error).toBeInstanceOf(AllowanceTooSmallError);
      expect(error).toMatchObject({
        tokensLeft: left,
        blockedUntil: "2027-01-01T00:00:00.000Z",
      });
    });

    it("refuses a spent allowance as the monthly quota, whatever must fit", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);
      mockFeatureUsageService.reserveUsage.mockResolvedValue({
        allowed: false,
        currentCount: FREE_TOKENS,
        maxAllowed: FREE_TOKENS,
        billingMonth: "2026-12",
        reservedTokens: 0,
      });

      await expect(
        service.reserveOrRefuse("user-1", 1_500, undefined, 500),
      ).rejects.toMatchObject({ category: "RATE_LIMITED" });
    });

    it("answers a usage-store failure as the AI service being unavailable", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);
      mockFeatureUsageService.reserveUsage.mockRejectedValue(
        new Error("connection refused"),
      );

      await expect(
        service.reserveOrRefuse("user-1", 1_500),
      ).rejects.toMatchObject({ category: "SERVICE_UNAVAILABLE" });
    });
  });

  describe("billingMonthReset", () => {
    it.each([
      ["2026-11", "2026-12-01T00:00:00.000Z"],
      ["2026-12", "2027-01-01T00:00:00.000Z"],
    ])("resets %s at %s", (month, reset) => {
      expect(billingMonthReset(month)).toBe(reset);
    });
  });

  describe("FEATURE_KEY_AI_CFO", () => {
    it("should equal ai_cfo", () => {
      expect(FEATURE_KEY_AI_CFO).toBe("ai_cfo");
    });
  });

  describe("check", () => {
    it("should resolve user tier and delegate to FeatureUsageService.checkUsage", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);
      mockFeatureUsageService.checkUsage.mockResolvedValue({
        allowed: true,
        currentCount: 1000,
        maxAllowed: FREE_TOKENS,
        billingMonth: "2025-01",
      });

      const result = await service.check("user1");

      expect(mockGetUserTier).toHaveBeenCalledWith({
        ...tiers,
        userId: "user1",
      });
      expect(mockFeatureUsageService.checkUsage).toHaveBeenCalledWith(
        "user1",
        FEATURE_KEY_AI_CFO,
        FREE_TOKENS,
      );
      expect(result.allowed).toBe(true);
    });

    it("should return denied result when token limit is exceeded", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);
      mockFeatureUsageService.checkUsage.mockResolvedValue({
        allowed: false,
        currentCount: FREE_TOKENS,
        maxAllowed: FREE_TOKENS,
        billingMonth: "2025-01",
      });

      const result = await service.check("user1");

      expect(result.allowed).toBe(false);
      expect(result.currentCount).toBe(FREE_TOKENS);
      expect(result.maxAllowed).toBe(FREE_TOKENS);
    });

    it("should use PREMIUM tier limits when user is PREMIUM", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.PREMIUM);
      mockFeatureUsageService.checkUsage.mockResolvedValue({
        allowed: true,
        currentCount: 0,
        maxAllowed: PREMIUM_TOKENS,
        billingMonth: "2025-01",
      });

      await service.check("user1");

      expect(mockFeatureUsageService.checkUsage).toHaveBeenCalledWith(
        "user1",
        FEATURE_KEY_AI_CFO,
        PREMIUM_TOKENS,
      );
    });
  });

  describe("addTokenUsage", () => {
    it("should delegate to FeatureUsageService.addTokenUsage with the correct key", async () => {
      mockFeatureUsageService.addTokenUsage.mockResolvedValue(5000);

      await service.addTokenUsage("user1", 2500);

      expect(mockFeatureUsageService.addTokenUsage).toHaveBeenCalledWith(
        "user1",
        FEATURE_KEY_AI_CFO,
        2500,
      );
    });
  });

  describe("reserve", () => {
    it.each([
      [SubscriptionTier.FREE, FREE_TOKENS],
      [SubscriptionTier.PREMIUM, PREMIUM_TOKENS],
    ])(
      "holds the estimate against the %s tier's token limit",
      async (tier, limit) => {
        mockGetUserTier.mockResolvedValue(tier);
        const reservation = {
          allowed: true,
          currentCount: 700,
          maxAllowed: limit,
          billingMonth: "2026-11",
          reservedTokens: 700,
        };
        mockFeatureUsageService.reserveUsage.mockResolvedValue(reservation);

        await expect(service.reserve("user1", 700)).resolves.toEqual(
          reservation,
        );
        expect(mockFeatureUsageService.reserveUsage).toHaveBeenCalledWith(
          "user1",
          FEATURE_KEY_AI_CFO,
          limit,
          700,
          0,
        );
      },
    );
  });

  describe("settle", () => {
    const hold: AiUsageHold = {
      billingMonth: "2026-11",
      reservedTokens: 700,
      surface: "parseReceipt",
      model: "claude-test-model",
    };
    const settledLines = () =>
      mockLines.filter(([, message]) => message === "AI usage hold settled");

    it("settles the reservation under the AI CFO key", async () => {
      await service.settle("user1", hold, 640);

      expect(mockFeatureUsageService.settleUsage).toHaveBeenCalledWith(
        "user1",
        FEATURE_KEY_AI_CFO,
        hold,
        640,
      );
    });

    it("records the call's surface, model, held and used tokens: one log line and the ratio", async () => {
      await service.settle("user1", hold, 875);

      // Exactly these fields: counts and fixed names, nothing from the call.
      expect(settledLines()).toEqual([
        [
          "info",
          "AI usage hold settled",
          {
            userId: "user1",
            surface: "parseReceipt",
            model: "claude-test-model",
            outcome: "charged",
            reservedTokens: 700,
            actualTokens: 875,
          },
        ],
      ]);
      await expect(
        observed(aiQuotaHoldUsageRatio, {
          surface: "parseReceipt",
          outcome: "charged",
        }),
      ).resolves.toEqual({ count: 1, sum: 1.25 });
    });

    it("records a failed call, settled to 0, as released rather than charged", async () => {
      await service.settle("user1", { ...hold, surface: "proxy" }, 0);

      expect(settledLines()).toEqual([
        [
          "info",
          "AI usage hold settled",
          expect.objectContaining({
            surface: "proxy",
            outcome: "released",
            reservedTokens: 700,
            actualTokens: 0,
          }),
        ],
      ]);
      await expect(
        observed(aiQuotaHoldUsageRatio, {
          surface: "proxy",
          outcome: "released",
        }),
      ).resolves.toEqual({ count: 1, sum: 0 });
      await expect(
        observed(aiQuotaHoldUsageRatio, { outcome: "charged" }),
      ).resolves.toEqual({ count: 0, sum: 0 });
    });

    it("logs a call that held nothing (an unlimited plan) without a ratio", async () => {
      await service.settle(
        "user1",
        { ...hold, surface: "agent", reservedTokens: 0 },
        900,
      );

      expect(settledLines()).toEqual([
        [
          "info",
          "AI usage hold settled",
          expect.objectContaining({
            surface: "agent",
            reservedTokens: 0,
            actualTokens: 900,
          }),
        ],
      ]);
      await expect(observed(aiQuotaHoldUsageRatio)).resolves.toEqual({
        count: 0,
        sum: 0,
      });
    });
  });

  describe("getUsage", () => {
    it("should return usage info with tier and tier limits", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);
      mockFeatureUsageService.getUsage.mockResolvedValue({
        currentCount: 3000,
        billingMonth: "2025-01",
      });

      const result = await service.getUsage(identity);

      expect(result.currentCount).toBe(3000);
      expect(result.maxAllowed).toBe(FREE_TOKENS);
      expect(result.tier).toBe(SubscriptionTier.FREE);
      expect(result.billingMonth).toBe("2025-01");
    });

    it("should call getUsage with correct feature key", async () => {
      mockGetUserTier.mockResolvedValue(SubscriptionTier.FREE);
      mockFeatureUsageService.getUsage.mockResolvedValue({
        currentCount: 0,
        billingMonth: "2025-01",
      });

      await service.getUsage({ ...identity, userId: "user123" });

      expect(mockFeatureUsageService.getUsage).toHaveBeenCalledWith(
        "user123",
        FEATURE_KEY_AI_CFO,
      );
    });

    it("authorizes exact-self usage before reading billing or usage data", async () => {
      const denied = new Error("denied");
      authorizeOrThrow.mockRejectedValueOnce(denied);

      await expect(service.getUsage(identity)).rejects.toBe(denied);

      expect(authorizeOrThrow).toHaveBeenCalledWith({
        principal: identity,
        action: AUTHORIZATION_ACTIONS.USER_AI_USAGE_READ,
        resource: "user:user1",
      });
      expect(mockGetUserTier).not.toHaveBeenCalled();
      expect(mockFeatureUsageService.getUsage).not.toHaveBeenCalled();
    });
  });
});
