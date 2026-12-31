import type { IModels } from "@/foundation/models";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { config } from "@/config/config";

export type UsageCheckResult = {
  allowed: boolean;
  currentCount: number;
  maxAllowed: number;
  billingMonth: string;
};

/**
 * A reservation taken before metered work. `reservedTokens` is what the
 * counter already holds on the caller's behalf, in `billingMonth`; settle it
 * against the same month once the real usage is known.
 */
export type UsageReservation = UsageCheckResult & { reservedTokens: number };

/**
 * Generic service for tracking and enforcing feature usage limits.
 * Any metered feature can use this service with a unique featureKey.
 */
export interface IFeatureUsageService {
  getCurrentBillingMonth(): string;
  checkUsage(
    userId: string,
    featureKey: string,
    maxAllowed: number,
  ): Promise<UsageCheckResult>;
  addTokenUsage(
    userId: string,
    featureKey: string,
    tokensToAdd: number,
  ): Promise<number>;
  reserveUsage(
    userId: string,
    featureKey: string,
    maxAllowed: number,
    tokens: number,
    mustFit?: number,
  ): Promise<UsageReservation>;
  settleUsage(
    userId: string,
    featureKey: string,
    reservation: Pick<UsageReservation, "billingMonth" | "reservedTokens">,
    actualTokens: number,
  ): Promise<void>;
  getUsage(
    userId: string,
    featureKey: string,
  ): Promise<{ currentCount: number; billingMonth: string }>;
}

export class FeatureUsageService implements IFeatureUsageService {
  constructor(
    private readonly models: Pick<IModels, "featureUsage">,
    private readonly postgresDb: NodePgDatabase,
  ) {}

  /**
   * Returns the current billing month in "YYYY-MM" format (UTC).
   */
  getCurrentBillingMonth(): string {
    const now = new Date();
    const year = now.getUTCFullYear();
    const month = String(now.getUTCMonth() + 1).padStart(2, "0");
    return `${year}-${month}`;
  }

  /**
   * Checks whether the user is within their token limit (read-only, no increment).
   * @param userId - The user ID
   * @param featureKey - The feature identifier (e.g., "ai_cfo")
   * @param maxAllowed - The maximum allowed token count (-1 for unlimited)
   * @returns UsageCheckResult with allowed status and current counts
   */
  async checkUsage(
    userId: string,
    featureKey: string,
    maxAllowed: number,
  ): Promise<UsageCheckResult> {
    const billingMonth = this.getCurrentBillingMonth();

    if (config.env === "development") {
      return { allowed: true, currentCount: 0, maxAllowed: -1, billingMonth };
    }

    if (maxAllowed === -1) {
      return { allowed: true, currentCount: 0, maxAllowed, billingMonth };
    }

    const currentCount = await this.models.featureUsage.getCount(
      this.postgresDb,
      userId,
      featureKey,
      billingMonth,
    );

    return {
      allowed: currentCount < maxAllowed,
      currentCount,
      maxAllowed,
      billingMonth,
    };
  }

  /**
   * Atomically adds tokensToAdd to the usage counter for this billing month.
   * Should be called after the LLM response is complete.
   * @returns The new total token count
   */
  async addTokenUsage(
    userId: string,
    featureKey: string,
    tokensToAdd: number,
  ): Promise<number> {
    if (config.env === "development" || tokensToAdd <= 0) {
      return 0;
    }

    const billingMonth = this.getCurrentBillingMonth();
    return this.models.featureUsage.addAndGetCount(
      this.postgresDb,
      userId,
      featureKey,
      billingMonth,
      tokensToAdd,
    );
  }

  /**
   * Admits metered work and holds `tokens` for it in one atomic step. The
   * work is admitted while the counter, other reservations included, is
   * below `maxAllowed`, so the reservations of concurrent callers pass the
   * limit by at most one of them; what their work then uses is added when it
   * settles. `mustFit`, the part of `tokens` that may not pass the limit, is
   * admitted only while the counter plus it stays below `maxAllowed`, in that
   * same step. Unlimited plans are admitted without a hold.
   */
  async reserveUsage(
    userId: string,
    featureKey: string,
    maxAllowed: number,
    tokens: number,
    mustFit = 0,
  ): Promise<UsageReservation> {
    const billingMonth = this.getCurrentBillingMonth();

    if (config.env === "development" || maxAllowed === -1) {
      return {
        allowed: true,
        currentCount: 0,
        maxAllowed: -1,
        billingMonth,
        reservedTokens: 0,
      };
    }

    const reservedTokens = Math.max(0, Math.ceil(tokens));
    const admitBelow = maxAllowed - Math.ceil(mustFit);
    const newCount =
      admitBelow > 0
        ? await this.models.featureUsage.reserveAndGetCount(
            this.postgresDb,
            userId,
            featureKey,
            billingMonth,
            reservedTokens,
            admitBelow,
          )
        : null;

    if (newCount === null) {
      const currentCount = await this.models.featureUsage.getCount(
        this.postgresDb,
        userId,
        featureKey,
        billingMonth,
      );
      return {
        allowed: false,
        currentCount,
        maxAllowed,
        billingMonth,
        reservedTokens: 0,
      };
    }

    return {
      allowed: true,
      currentCount: newCount,
      maxAllowed,
      billingMonth,
      reservedTokens,
    };
  }

  /**
   * Replaces a reservation with the work's real usage, in the month the
   * reservation was taken: the difference is added or released. Pass 0
   * when the work used nothing, which releases the whole reservation.
   */
  async settleUsage(
    userId: string,
    featureKey: string,
    reservation: Pick<UsageReservation, "billingMonth" | "reservedTokens">,
    actualTokens: number,
  ): Promise<void> {
    if (config.env === "development") return;

    const delta = Math.max(0, actualTokens) - reservation.reservedTokens;
    if (delta > 0) {
      await this.models.featureUsage.addAndGetCount(
        this.postgresDb,
        userId,
        featureKey,
        reservation.billingMonth,
        delta,
      );
    } else if (delta < 0) {
      await this.models.featureUsage.releaseCount(
        this.postgresDb,
        userId,
        featureKey,
        reservation.billingMonth,
        -delta,
      );
    }
  }

  /**
   * Read-only usage count for display purposes.
   */
  async getUsage(
    userId: string,
    featureKey: string,
  ): Promise<{ currentCount: number; billingMonth: string }> {
    const billingMonth = this.getCurrentBillingMonth();
    const currentCount = await this.models.featureUsage.getCount(
      this.postgresDb,
      userId,
      featureKey,
      billingMonth,
    );
    return { currentCount, billingMonth };
  }
}

/**
 * When a "YYYY-MM" billing month (from `getCurrentBillingMonth`, UTC) resets:
 * the first instant of the next UTC month, as an ISO timestamp.
 */
export function billingMonthReset(billingMonth: string): string {
  const [year, month] = billingMonth.split("-").map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString();
}
