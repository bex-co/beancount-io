import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models/types";
import { ServiceUnavailableError } from "@/shared/errors";
import { logger } from "@/shared/logger";
import {
  GooglePlayError,
  type IGooglePlayPublisher,
} from "../client/google-play-api";
import {
  StoreProvider,
  StoreSubscriptionStatus,
} from "../data/store-subscription-model";
import { PlayState } from "../service/google-play-state";

const cancelLogger = logger.child({ module: "store-billing" });

/** A subscription in these states will never bill again. */
const FINISHED: ReadonlySet<StoreSubscriptionStatus> = new Set([
  StoreSubscriptionStatus.EXPIRED,
  StoreSubscriptionStatus.REVOKED,
]);

/** Google's states in which an auto-renewing plan can still bill. */
const BILLABLE_STATES: ReadonlySet<string> = new Set([
  PlayState.ACTIVE,
  PlayState.IN_GRACE_PERIOD,
  PlayState.ON_HOLD,
  PlayState.PAUSED,
]);

export interface CancelGooglePlayRenewalsDeps {
  models: Pick<IModels, "storeSubscription">;
  db: DbExecutor;
  /** Null on a server without Google Play's service account key. */
  googlePlay: Pick<
    IGooglePlayPublisher,
    "subscription" | "cancelRenewal"
  > | null;
}

/**
 * Before an account is deleted, stop each of its Google Play subscriptions
 * renewing (ADR 001 D10); access lasts to the end of the period paid for. The
 * stored rows can be stale, so each one not already finished is read again
 * and cancelled only if Google says it still renews.
 *
 * Throws a retryable `ServiceUnavailableError` when one cannot be cancelled,
 * so the deletion stops instead of leaving a subscription billing an account
 * that no longer exists.
 */
export async function cancelGooglePlayRenewals(
  { models, db, googlePlay }: CancelGooglePlayRenewalsDeps,
  userId: string,
): Promise<void> {
  const rows = (await models.storeSubscription.findByUserId(db, userId)).filter(
    (row) =>
      row.provider === StoreProvider.GOOGLE_PLAY &&
      row.replacedById === null &&
      !FINISHED.has(row.status),
  );
  if (rows.length === 0) return;
  if (!googlePlay) {
    throw new ServiceUnavailableError(
      "Google Play",
      undefined,
      "This server has no Google Play service account key, so it cannot cancel the account's Google Play subscription.",
    );
  }

  for (const row of rows) {
    try {
      const subscription = await googlePlay.subscription(row.externalId);
      const renews =
        BILLABLE_STATES.has(subscription.subscriptionState ?? "") &&
        (subscription.lineItems ?? []).some(
          (item) => item.autoRenewingPlan?.autoRenewEnabled === true,
        );
      if (renews) await googlePlay.cancelRenewal(row.externalId);
    } catch (error) {
      // Google no longer knows the token, so nothing bills under it.
      if (error instanceof GooglePlayError && error.refused) continue;
      cancelLogger.warn(
        "Google Play renewal could not be cancelled; account deletion stops",
        {
          environment: row.environment,
          productId: row.productId,
          errorType: error instanceof Error ? error.name : typeof error,
          ...(error instanceof GooglePlayError && {
            httpStatus: error.httpStatus,
          }),
        },
      );
      throw new ServiceUnavailableError(
        "Google Play",
        60,
        "Your Google Play subscription could not be cancelled, so the account was not deleted. Try again in a minute.",
      );
    }
  }
}
