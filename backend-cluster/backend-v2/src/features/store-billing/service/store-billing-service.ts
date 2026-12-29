import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models/types";
import type {
  BillingInterval,
  SubscriptionTier,
} from "@/features/stripe/service/stripe";
import {
  AUTHORIZATION_ACTIONS,
  type IAuthorizationService,
  userResource,
} from "@/server/api/authorization";
import type { Identity } from "@/server/api/identity";
import {
  BadUserInputError,
  ServiceUnavailableError,
  StorePurchaseOwnedElsewhereError,
  UnauthenticatedError,
} from "@/shared/errors";
import { logger } from "@/shared/logger";
import {
  billingPurchasesTotal,
  storeBillingAcknowledgementFailuresTotal,
  storeBillingEventsTotal,
  storeBillingNotificationLagSeconds,
  storeBillingReconciledTotal,
  storeBillingReconciliationMismatchesTotal,
} from "@/metrics/metrics-definitions";
import type {
  AppStoreSubscriptionRead,
  IAppStoreSubscriptionReader,
} from "../client/app-store-api";
import {
  APIException,
  type ResponseBodyV2DecodedPayload,
} from "@apple/app-store-server-library";
import {
  type AppStoreRenewalInfo,
  type AppStoreTransaction,
  AppStoreVerificationError,
  type IAppStoreVerifier,
} from "../client/app-store-verifier";
import {
  GooglePlayError,
  type GooglePlaySubscription,
  type IGooglePlayPublisher,
} from "../client/google-play-api";
import {
  GooglePushRefused,
  type IGooglePushVerifier,
} from "../client/google-play-push-verifier";
import {
  FINISHED_STATUSES,
  type ReconciliationScope,
  StoreEnvironment,
  type StorePurchaseKey,
  StoreProvider,
  type StoreSubscription,
  StoreSubscriptionStatus,
  type UpsertStoreSubscriptionInput,
} from "../data/store-subscription-model";
import type { RecordStoreBillingEventInput } from "../data/store-billing-event-model";
import { type AppStoreReading, appStoreState } from "./app-store-state";
import {
  ACKNOWLEDGEMENT_PENDING,
  confirmedRevocation,
  googlePlayState,
  playEnvironment,
  replacedToken,
  stillRenews,
} from "./google-play-state";
import {
  type PlayNotificationSubject,
  playEventTime,
  playNotificationKind,
  playNotificationSubject,
  playPushMessage,
  redactedPlayNotification,
} from "./google-play-notification";
import type { StripePlanCounts } from "./plan-billing";
import {
  appStorePurchase,
  countOverlaps,
  countRefund,
  countUnknownProduct,
  countVerificationFailure,
  type NewPurchase,
  otherSources,
  playProductId,
  playPurchase,
  type Stage,
} from "./store-billing-metrics";
import { GOOGLE_PLAY_PACKAGE } from "./store-catalog";
import {
  noReconciliation,
  RECONCILIATION_PAGE,
  type ReconciliationOutcome,
  type ReconciliationRun,
  type ReconciliationSummary,
  sameState,
  scopeOf,
} from "./store-reconciliation";
import { grantedTier, RENEWING_STATUSES } from "./store-subscription-grant";

export { StoreProvider } from "../data/store-subscription-model";

const storeBillingLogger = logger.child({ module: "store-billing" });

/** What the app attaches to a purchase so the store evidence names the account. */
export interface StoreBillingIdentityView {
  appleAppAccountToken: string;
  googleObfuscatedAccountId: string;
}

export interface ConfirmStorePurchaseInput {
  provider: StoreProvider;
  /** StoreKit 2's signed transaction (`jwsRepresentation`), for the App Store. */
  signedTransaction?: string | null;
  /** Play Billing's purchase token, for Google Play. */
  purchaseToken?: string | null;
}

/** One Pub/Sub push of a Google Play notification, as the route received it. */
export interface GooglePlayPush {
  /** The request's Authorization header, which carries Google's OIDC token. */
  authorization: string | undefined;
  /** The JSON body Pub/Sub pushed. */
  body: unknown;
}

/** A confirmed store purchase, as the app needs it to finish the transaction. */
export interface StorePurchaseView {
  provider: StoreProvider;
  environment: StoreEnvironment;
  productId: string;
  tier: SubscriptionTier | null;
  interval: BillingInterval | null;
  status: StoreSubscriptionStatus;
  accessEndsAt: Date | null;
  willRenew: boolean;
  /** Whether the purchase gives the account its plan right now. */
  grantsPlan: boolean;
}

/** The App Store, as the service reaches it. */
export interface AppStoreAccess {
  verifier: IAppStoreVerifier;
  /** Null without the In-App Purchase key: the signed data in hand is used. */
  reader: IAppStoreSubscriptionReader | null;
}

/** Google Play, as the service reaches it. */
export interface GooglePlayAccess {
  publisher: IGooglePlayPublisher;
  pushes: IGooglePushVerifier;
}

/** Both stores. Google Play is null without its service account key. */
export interface StoreAccess {
  appStore: AppStoreAccess;
  googlePlay: GooglePlayAccess | null;
}

/** The account's Stripe plans, for the duplicate and switch metrics (D5). */
export type StripePlansReader = (userId: string) => Promise<StripePlanCounts>;

export interface IStoreBillingService {
  /**
   * The tiers the user's store subscriptions grant now (ADR 001 D3), read
   * from Beancount's own rows: no store is called.
   */
  grantedStoreTiers(userId: string): Promise<SubscriptionTier[]>;
  /** The caller's identifiers, created on first read (ADR 001 D4). */
  storeBillingIdentity(identity: Identity): Promise<StoreBillingIdentityView>;
  /**
   * Verify a store purchase and record it for the caller (ADR 001 D7, D8,
   * D9). Also how the app restores purchases and claims unclaimed ones.
   */
  confirmStorePurchase(
    identity: Identity,
    input: ConfirmStorePurchaseInput,
  ): Promise<StorePurchaseView>;
  /**
   * Take an App Store Server Notification V2 (ADR 001 D3, D7): verify it,
   * record it once, and bring the subscription it names up to date from
   * Apple. Delivered again, it changes nothing.
   */
  handleAppStoreNotification(signedPayload: string | undefined): Promise<void>;
  /**
   * Take a Google Play real-time developer notification (ADR 001 D7, D11):
   * check the push's OIDC token, record the message once, and bring the
   * subscription it names up to date from Google. Delivered again, it
   * changes nothing.
   */
  handleGooglePlayNotification(push: GooglePlayPush): Promise<void>;
  /**
   * Stop each of the account's Google Play subscriptions renewing before the
   * account is deleted (ADR 001 D10); access lasts to the end of the period
   * paid for. The caller has authorized the deletion. App Store
   * subscriptions cannot be cancelled by the server: the app warns first.
   * Throws a retryable `ServiceUnavailableError` when one cannot be
   * cancelled, so the deletion stops instead of leaving it billing.
   */
  cancelGooglePlayRenewals(userId: string): Promise<void>;
  /**
   * Re-read store purchases and correct the stored rows (ADR 001 D12).
   * Hourly: rows that changed or whose access ends within 48 hours, and
   * Google Play purchases not yet acknowledged, which it acknowledges. Daily:
   * every active row. A row the store confirms is left as it is, so running
   * twice changes nothing more. Every mismatch is counted and logged.
   */
  reconcile(run: "hourly" | "daily"): Promise<ReconciliationSummary>;
  /**
   * The same re-read of one account's purchases, for support. It writes only
   * what a store verifies, so it can correct a plan but never grant one. The
   * caller has authorized it.
   */
  reconcileAccount(userId: string): Promise<ReconciliationSummary>;
}

/** What `store_billing_events` keeps of a notification: nothing personal. */
function redactedNotification(
  notification: ResponseBodyV2DecodedPayload,
  transaction: AppStoreTransaction | null,
) {
  return {
    notificationType: notification.notificationType ?? null,
    subtype: notification.subtype ?? null,
    signedDate: notification.signedDate ?? null,
    status: notification.data?.status ?? null,
    productId: transaction?.productId ?? null,
    originalTransactionId: transaction?.originalTransactionId ?? null,
  };
}

/** The key that names a stored purchase. */
const purchaseKey = (row: StorePurchaseKey): StorePurchaseKey => ({
  provider: row.provider,
  environment: row.environment,
  externalId: row.externalId,
});

/** A failure as `store_billing_events.last_error` may hold it: its kind only. */
const redactedError = (error: unknown) =>
  error instanceof Error ? error.name : typeof error;

/** Enough of an address for its owner to recognize it: `a***@e***.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "***";
  const domain = email.slice(at + 1);
  const dot = domain.indexOf(".");
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  return `${email[0]}***@${host.slice(0, 1)}***${dot > 0 ? domain.slice(dot) : ""}`;
}

export class StoreBillingService implements IStoreBillingService {
  constructor(
    private readonly models: Pick<
      IModels,
      "billingIdentity" | "storeBillingEvent" | "storeSubscription" | "user"
    >,
    private readonly db: DbExecutor,
    private readonly authorization: Pick<
      IAuthorizationService,
      "authorizeOrThrow"
    >,
    private readonly stores: StoreAccess,
    private readonly now: () => Date = () => new Date(),
    private readonly stripePlans: StripePlansReader | null = null,
  ) {}

  public async grantedStoreTiers(userId: string): Promise<SubscriptionTier[]> {
    const subscriptions = await this.models.storeSubscription.findByUserId(
      this.db,
      userId,
    );
    const now = this.now();
    return subscriptions.flatMap((row) => grantedTier(row, now) ?? []);
  }

  public async storeBillingIdentity(
    identity: Identity,
  ): Promise<StoreBillingIdentityView> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_BILLING_STORE_IDENTITY_READ,
      resource: userResource(identity.userId),
    });
    const { appleAppAccountToken, googleObfuscatedAccountId } =
      await this.models.billingIdentity.findOrCreate(this.db, identity.userId);
    return { appleAppAccountToken, googleObfuscatedAccountId };
  }

  public async confirmStorePurchase(
    identity: Identity,
    input: ConfirmStorePurchaseInput,
  ): Promise<StorePurchaseView> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_BILLING_STORE_PURCHASE_CONFIRM,
      resource: userResource(identity.userId),
    });
    if (input.provider === StoreProvider.GOOGLE_PLAY) {
      const token = input.purchaseToken?.trim();
      if (!token) {
        throw new BadUserInputError(
          "A Google Play purchase needs its purchase token.",
          "purchaseToken",
          "Send the purchase's purchaseToken from Play Billing.",
        );
      }
      return this.confirmGooglePlayPurchase(identity, token);
    }
    const signed = input.signedTransaction?.trim();
    if (!signed) {
      throw new BadUserInputError(
        "An App Store purchase needs its signed transaction.",
        "signedTransaction",
        "Send the transaction's jwsRepresentation from StoreKit.",
      );
    }

    return this.refusingUnsigned("signedTransaction", () =>
      this.confirmAppStorePurchase(identity, signed),
    );
  }

  public async handleAppStoreNotification(
    signedPayload: string | undefined,
  ): Promise<void> {
    const signed = signedPayload?.trim();
    if (!signed) {
      throw new BadUserInputError(
        "An App Store notification needs its signedPayload.",
        "signedPayload",
      );
    }
    await this.refusingUnsigned("signedPayload", () =>
      this.processAppStoreNotification(signed),
    );
  }

  private async confirmAppStorePurchase(
    identity: Identity,
    signed: string,
  ): Promise<StorePurchaseView> {
    const { environment, payload: transaction } =
      await this.stores.appStore.verifier.transaction(signed);
    // The token StoreKit carried names the account that bought (D4).
    const buyer = await this.tokenOwner(transaction.appAccountToken);
    if (buyer && buyer !== identity.userId) {
      await this.recordForBuyer(
        {
          provider: StoreProvider.APP_STORE,
          environment,
          externalId: transaction.originalTransactionId ?? "",
        },
        buyer,
        () =>
          this.refresh(
            { environment, transaction, renewal: null, status: null },
            "purchase",
          ),
      );
      throw await this.ownedElsewhere(StoreProvider.APP_STORE, buyer);
    }

    const reading = await this.current({
      environment,
      transaction,
      renewal: null,
      status: null,
    });
    const key: StorePurchaseKey = {
      provider: StoreProvider.APP_STORE,
      environment,
      externalId: transaction.originalTransactionId ?? "",
    };
    const stored = await this.models.storeSubscription.find(this.db, key);
    // Apple's current transaction may name an account the presented one does
    // not. An owner already stored stands (D9).
    const currentBuyer = stored?.userId
      ? null
      : await this.tokenOwner(reading.transaction.appAccountToken);
    if (currentBuyer && currentBuyer !== identity.userId) {
      await this.recordForBuyer(key, currentBuyer, () =>
        this.storeReading(reading, "purchase"),
      );
      throw await this.ownedElsewhere(StoreProvider.APP_STORE, currentBuyer);
    }

    const state = appStoreState(reading, this.now());
    if (!state) {
      countUnknownProduct(
        StoreProvider.APP_STORE,
        "purchase",
        transaction.productId,
      );
      throw new BadUserInputError(
        "This App Store product does not sell a Beancount plan.",
        "signedTransaction",
      );
    }
    const row = await this.recordForCaller(identity, state, stored);
    await this.counted(stored, row, appStorePurchase(transaction));
    return this.confirmed(row);
  }

  private async confirmGooglePlayPurchase(
    identity: Identity,
    purchaseToken: string,
  ): Promise<StorePurchaseView> {
    const play = this.googlePlay();
    const subscription = await this.readPlay(play, purchaseToken, "purchase");
    if (!subscription) {
      throw new BadUserInputError(
        "This is not a Google Play purchase of the Beancount app.",
        "purchaseToken",
      );
    }
    const environment = playEnvironment(subscription);
    const key: StorePurchaseKey = {
      provider: StoreProvider.GOOGLE_PLAY,
      environment,
      externalId: purchaseToken,
    };
    const stored = await this.models.storeSubscription.find(this.db, key);
    // The account ID Play Billing carried names the account that bought (D4);
    // failing that, the purchase it replaced does (D6), as in a notification.
    // An owner already stored stands (D9).
    const buyer =
      (await this.googleAccountOwner(subscription)) ??
      (stored?.userId
        ? null
        : await this.predecessorOwner(subscription, environment));
    if (buyer && buyer !== identity.userId) {
      await this.recordForBuyer(key, buyer, () =>
        this.refreshPlay(
          play,
          { purchaseToken, revocationReportedAt: null },
          subscription,
          environment,
          "purchase",
        ),
      );
      throw await this.ownedElsewhere(StoreProvider.GOOGLE_PLAY, buyer);
    }

    const state = googlePlayState(
      {
        purchaseToken,
        subscription,
        revokedAt: stored?.revokedAt ?? null,
      },
      this.now(),
    );
    if (!state) {
      countUnknownProduct(
        StoreProvider.GOOGLE_PLAY,
        "purchase",
        playProductId(subscription),
      );
      throw new BadUserInputError(
        "This Google Play product does not sell a Beancount plan.",
        "purchaseToken",
      );
    }
    const row = await this.recordForCaller(identity, state, stored);
    // Counted before the acknowledgement, which may fail and be retried.
    await this.counted(stored, row, playPurchase(subscription));
    return this.confirmed(
      await this.settlePlayPurchase(play, row, subscription, "purchase"),
    );
  }

  /**
   * Store a verified purchase for the account confirming it (D9): a purchase
   * nobody owns yet goes to that account. One another account owns is stored
   * for that account, then refused with its masked email.
   */
  private async recordForCaller(
    identity: Identity,
    state: Omit<UpsertStoreSubscriptionInput, "userId">,
    stored: StoreSubscription | null,
  ): Promise<StoreSubscription> {
    const key = purchaseKey(state);
    const owner = stored?.userId;
    if (owner && owner !== identity.userId) {
      await this.recordForBuyer(key, owner, async () => {
        const row = await this.models.storeSubscription.upsert(this.db, {
          ...state,
          userId: owner,
        });
        countRefund(stored, row);
        return row;
      });
      throw await this.ownedElsewhere(state.provider, owner);
    }

    let row = await this.models.storeSubscription.upsert(this.db, {
      ...state,
      userId: identity.userId,
    });
    if (row.userId === null) {
      // Newer state was already stored unclaimed, so the upsert left it
      // alone: claim it without touching that state (D9).
      row =
        (await this.models.storeSubscription.claim(
          this.db,
          key,
          identity.userId,
        )) ??
        (await this.models.storeSubscription.find(this.db, key)) ??
        row;
    }
    if (row.userId !== identity.userId) {
      throw await this.ownedElsewhere(state.provider, row.userId);
    }
    return row;
  }

  /**
   * Before a purchase is refused to the account presenting it, `record` it
   * for its `buyer`, the account the store's evidence names or the one that
   * already owns it, as a notification would: the app finishes a purchase
   * refused as another account's, so that account must have it by then. A
   * failure that leaves it without the plan asks for a retry instead, which
   * leaves the purchase unfinished. One after the row is stored, such as
   * Google refusing the acknowledgement, does not: the hourly reconciliation
   * acknowledges it.
   */
  private async recordForBuyer(
    key: StorePurchaseKey,
    buyer: string,
    record: () => Promise<StoreSubscription | null>,
  ): Promise<void> {
    try {
      const row = await record();
      if (row && row.userId === null) {
        // Newer state was already stored unclaimed (D9).
        await this.models.storeSubscription.claim(
          this.db,
          purchaseKey(row),
          buyer,
        );
      }
    } catch (error) {
      storeBillingLogger.warn(
        "Could not record a store purchase for the account that bought it",
        { provider: key.provider, errorType: redactedError(error) },
      );
      const stored = await this.models.storeSubscription
        .find(this.db, key)
        .catch(() => null);
      if (stored?.userId === buyer && grantedTier(stored, this.now())) return;
      if (error instanceof ServiceUnavailableError) throw error;
      throw new ServiceUnavailableError("Store purchase confirmation", 60);
    }
  }

  private confirmed(row: StoreSubscription): StorePurchaseView {
    storeBillingEventsTotal.inc({
      provider: row.provider,
      environment: row.environment,
      kind: "confirmation",
    });
    storeBillingLogger.info("Store purchase confirmed", {
      provider: row.provider,
      environment: row.environment,
      productId: row.productId,
      status: row.status,
    });
    return this.view(row);
  }

  private async processAppStoreNotification(signed: string): Promise<void> {
    const { environment, payload: notification } =
      await this.stores.appStore.verifier.notification(signed);
    if (!notification.notificationUUID) {
      throw new BadUserInputError(
        "This App Store notification has no notificationUUID.",
        "signedPayload",
      );
    }
    const inHand = await this.notificationReading(environment, notification);
    await this.processOnce(
      "App Store notification",
      {
        provider: StoreProvider.APP_STORE,
        environment,
        externalEventId: notification.notificationUUID,
        payload: redactedNotification(
          notification,
          inHand?.transaction ?? null,
        ),
      },
      notification.signedDate ? new Date(notification.signedDate) : null,
      {
        notificationType: notification.notificationType,
        subtype: notification.subtype,
        environment,
      },
      // A notification only says that something changed: what changed is
      // read again from Apple (D3).
      async () => (inHand ? this.refresh(inHand, "notification") : null),
    );
  }

  /**
   * Record a notification once and run `work` for it, marking the event
   * processed, or failed with the error's kind and rethrowing so the store
   * delivers it again. A redelivery of a processed event does nothing.
   * `sentAt`, when the store signed or sent it, measures the lag.
   */
  private async processOnce(
    label: string,
    record: RecordStoreBillingEventInput,
    sentAt: Date | null,
    outcome: Record<string, unknown>,
    work: () => Promise<StoreSubscription | null>,
  ): Promise<void> {
    const { event } = await this.models.storeBillingEvent.record(
      this.db,
      record,
    );
    // A new event is never processed yet; this is a redelivery.
    if (event.processedAt) return;

    try {
      const row = await work();
      await this.models.storeBillingEvent.markProcessed(this.db, event.id);
      const labels = {
        provider: record.provider,
        environment: record.environment,
      };
      storeBillingEventsTotal.inc({ ...labels, kind: "notification" });
      if (sentAt) {
        storeBillingNotificationLagSeconds.observe(
          labels,
          Math.max(0, this.now().getTime() - sentAt.getTime()) / 1000,
        );
      }
      storeBillingLogger.info(`${label} processed`, {
        ...outcome,
        status: row?.status ?? null,
      });
    } catch (error) {
      const errorType = redactedError(error);
      await this.models.storeBillingEvent.markFailed(
        this.db,
        event.id,
        errorType,
      );
      storeBillingLogger.warn(`${label} failed`, { ...outcome, errorType });
      throw error;
    }
  }

  public async handleGooglePlayNotification(
    push: GooglePlayPush,
  ): Promise<void> {
    const play = this.googlePlay();
    await this.verifyPush(play, push.authorization);
    const { messageId, notification } = playPushMessage(push.body);
    const kind = playNotificationKind(notification);
    if (notification.packageName !== GOOGLE_PLAY_PACKAGE) {
      storeBillingLogger.warn("Google Play notification for another app", {
        kind,
      });
      return;
    }
    const subject = playNotificationSubject(notification, this.now());
    if (!subject) {
      // Play Console's test, or a product Beancount does not sell.
      storeBillingLogger.info("Google Play notification needs no action", {
        kind,
      });
      return;
    }

    // A notification only says that something changed: what changed is read
    // again from Google (D7), which also says whether it was a test purchase.
    const subscription = await this.readPlay(
      play,
      subject.purchaseToken,
      "notification",
    );
    if (!subscription) {
      storeBillingLogger.warn(
        "Google Play notification names a purchase Google does not know",
        { kind: subject.kind },
      );
      return;
    }
    const environment = playEnvironment(subscription);
    await this.processOnce(
      "Google Play notification",
      {
        provider: StoreProvider.GOOGLE_PLAY,
        environment,
        externalEventId: messageId,
        payload: redactedPlayNotification(
          subject.kind,
          notification,
          subscription,
        ),
      },
      playEventTime(notification),
      { kind: subject.kind, environment },
      () =>
        this.refreshPlay(
          play,
          subject,
          subscription,
          environment,
          "notification",
        ),
    );
  }

  /**
   * Store Google's current state of the subscription a notification named,
   * or of a purchase that another account than its buyer presented.
   * Its account ID names the owner; failing that, the purchase it replaced
   * does (D6); failing both, it stays unclaimed for the first account that
   * presents it (D9). An owner is never replaced.
   */
  private async refreshPlay(
    play: GooglePlayAccess,
    subject: Omit<PlayNotificationSubject, "kind">,
    subscription: GooglePlaySubscription,
    environment: StoreEnvironment,
    stage: Exclude<Stage, "reconciliation">,
  ): Promise<StoreSubscription | null> {
    const now = this.now();
    const { purchaseToken, revocationReportedAt } = subject;
    const stored = await this.models.storeSubscription.find(this.db, {
      provider: StoreProvider.GOOGLE_PLAY,
      environment,
      externalId: purchaseToken,
    });
    const revokedAt =
      stored?.revokedAt ??
      (revocationReportedAt &&
        confirmedRevocation(subscription, revocationReportedAt, now));
    const state = googlePlayState(
      { purchaseToken, subscription, revokedAt },
      now,
    );
    // Nothing outside the catalog grants a plan, so nothing is stored.
    if (!state) {
      countUnknownProduct(
        StoreProvider.GOOGLE_PLAY,
        stage,
        playProductId(subscription),
      );
      return null;
    }
    const owner =
      (await this.googleAccountOwner(subscription)) ??
      (await this.predecessorOwner(subscription, environment));
    const row = await this.models.storeSubscription.upsert(this.db, {
      ...state,
      userId: owner,
    });
    await this.counted(stored, row, playPurchase(subscription));
    return this.settlePlayPurchase(play, row, subscription, stage);
  }

  /**
   * After a Google Play purchase is stored: mark the purchase it replaced
   * (D6), and acknowledge it if Google still waits for that (D7), since
   * Google refunds a purchase nobody acknowledges within three days.
   */
  private async settlePlayPurchase(
    play: GooglePlayAccess,
    row: StoreSubscription,
    subscription: GooglePlaySubscription,
    stage: Stage,
  ): Promise<StoreSubscription> {
    const replaced = replacedToken(subscription);
    if (replaced) {
      await this.models.storeSubscription.markReplaced(
        this.db,
        { ...purchaseKey(row), externalId: replaced },
        row.id,
      );
    }
    if (
      subscription.acknowledgementState !== ACKNOWLEDGEMENT_PENDING ||
      !RENEWING_STATUSES.has(row.status)
    ) {
      return row;
    }
    try {
      await play.publisher.acknowledge(row.productId, row.externalId);
    } catch (error) {
      // A notification or a second confirmation may have acknowledged it
      // first; anything else is retried, and the row stays unacknowledged.
      const again = await this.readPlay(play, row.externalId).catch(() => null);
      if (!again || again.acknowledgementState === ACKNOWLEDGEMENT_PENDING) {
        storeBillingAcknowledgementFailuresTotal.inc({ stage });
        throw this.playUnavailable(error);
      }
    }
    return (
      (await this.models.storeSubscription.markAcknowledged(
        this.db,
        purchaseKey(row),
        this.now(),
      )) ?? row
    );
  }

  public async cancelGooglePlayRenewals(userId: string): Promise<void> {
    const live = (
      await this.models.storeSubscription.findByUserId(this.db, userId)
    ).filter(
      (row) =>
        row.provider === StoreProvider.GOOGLE_PLAY &&
        row.replacedById === null &&
        !FINISHED_STATUSES.includes(row.status),
    );
    if (live.length === 0) return;
    const play = this.googlePlay();
    // A stored row can be stale, so each is read again and cancelled only
    // if Google says it still renews.
    for (const row of live) {
      try {
        const subscription = await play.publisher.subscription(row.externalId);
        if (stillRenews(subscription)) {
          await play.publisher.cancelRenewal(row.externalId);
        }
      } catch (error) {
        // Google no longer knows the token, so nothing bills under it.
        if (error instanceof GooglePlayError && error.refused) continue;
        throw this.playUnavailable(
          error,
          "Your Google Play subscription could not be cancelled, so the account was not deleted. Try again in a minute.",
        );
      }
    }
  }

  public reconcile(run: "hourly" | "daily"): Promise<ReconciliationSummary> {
    return this.reconcileScope(run, scopeOf(run, this.now()));
  }

  public reconcileAccount(userId: string): Promise<ReconciliationSummary> {
    return this.reconcileScope("support", { kind: "account", userId });
  }

  /** Re-read every row in `scope` that no other purchase replaced. */
  private async reconcileScope(
    run: ReconciliationRun,
    scope: ReconciliationScope,
  ): Promise<ReconciliationSummary> {
    const summary = noReconciliation();
    let afterId: string | null = null;
    for (;;) {
      const page = await this.models.storeSubscription.findForReconciliation(
        this.db,
        scope,
        { afterId, limit: RECONCILIATION_PAGE },
      );
      for (const row of page) summary[await this.reconcileRow(run, row)] += 1;
      if (page.length < RECONCILIATION_PAGE) break;
      afterId = page[page.length - 1].id;
    }
    storeBillingLogger.info("Store reconciliation finished", {
      run,
      ...summary,
    });
    return summary;
  }

  /** Re-read one row from its store and correct it, never throwing. */
  private async reconcileRow(
    run: ReconciliationRun,
    row: StoreSubscription,
  ): Promise<ReconciliationOutcome> {
    let outcome: ReconciliationOutcome;
    try {
      outcome =
        row.provider === StoreProvider.GOOGLE_PLAY
          ? await this.reconcilePlay(run, row)
          : await this.reconcileAppStore(run, row);
    } catch (error) {
      outcome = "failed";
      storeBillingLogger.warn("Store reconciliation could not re-read a row", {
        run,
        provider: row.provider,
        errorType: redactedError(error),
      });
    }
    storeBillingReconciledTotal.inc({ run, provider: row.provider, outcome });
    return outcome;
  }

  private async reconcileAppStore(
    run: ReconciliationRun,
    row: StoreSubscription,
  ): Promise<ReconciliationOutcome> {
    const reader = this.stores.appStore.reader;
    // Without the In-App Purchase key there is nothing newer to read.
    if (!reader) return "skipped";
    const reading = await this.verifiedRead(
      await reader.read(row.environment, row.externalId),
      row.environment,
      row.externalId,
    );
    if (!reading) return "gone";
    const state = appStoreState(reading, this.now());
    if (!state) {
      countUnknownProduct(
        StoreProvider.APP_STORE,
        "reconciliation",
        reading.transaction.productId,
      );
      return "failed";
    }
    const owner =
      row.userId ??
      (await this.tokenOwner(reading.transaction.appAccountToken));
    const { corrected } = await this.apply(run, row, {
      ...state,
      userId: owner,
    });
    return corrected ? "corrected" : "confirmed";
  }

  private async reconcilePlay(
    run: ReconciliationRun,
    row: StoreSubscription,
  ): Promise<ReconciliationOutcome> {
    const play = this.stores.googlePlay;
    if (!play) return "skipped";
    const subscription = await this.readPlay(play, row.externalId);
    if (!subscription) return "gone";
    const state = googlePlayState(
      { purchaseToken: row.externalId, subscription, revokedAt: row.revokedAt },
      this.now(),
    );
    if (!state) {
      countUnknownProduct(
        StoreProvider.GOOGLE_PLAY,
        "reconciliation",
        playProductId(subscription),
      );
      return "failed";
    }
    const owner =
      row.userId ??
      (await this.googleAccountOwner(subscription)) ??
      (await this.predecessorOwner(subscription, row.environment));
    const applied = await this.apply(run, row, { ...state, userId: owner });
    // Acknowledges a purchase Google still waits on: Google refunds one left
    // unacknowledged for three days (D12).
    await this.settlePlayPurchase(
      play,
      applied.row,
      subscription,
      "reconciliation",
    );
    return applied.corrected ? "corrected" : "confirmed";
  }

  /**
   * Store what a store said about a row when it differs from what the row
   * holds, counting and logging the mismatch; otherwise only note that the
   * row was verified. A mismatch that changed the plan the row grants is
   * logged as an error, so it raises an alert.
   */
  private async apply(
    run: ReconciliationRun,
    row: StoreSubscription,
    fresh: UpsertStoreSubscriptionInput,
  ): Promise<{ row: StoreSubscription; corrected: boolean }> {
    const now = this.now();
    if (sameState(row, fresh)) {
      await this.models.storeSubscription.markVerified(
        this.db,
        purchaseKey(row),
        now,
      );
      return { row, corrected: false };
    }
    const written = await this.models.storeSubscription.upsert(this.db, fresh);
    countRefund(row, written);
    const affectsPlan = grantedTier(row, now) !== grantedTier(written, now);
    const labels = {
      run,
      provider: row.provider,
      environment: row.environment,
    };
    storeBillingReconciliationMismatchesTotal.inc({
      ...labels,
      affects_plan: String(affectsPlan),
    });
    const details = {
      ...labels,
      affectsPlan,
      from: row.status,
      to: written.status,
    };
    if (affectsPlan) {
      storeBillingLogger.error(
        "Store reconciliation corrected a plan a missed notification left wrong",
        details,
      );
    } else {
      storeBillingLogger.warn(
        "Store reconciliation corrected a stored subscription",
        details,
      );
    }
    return { row: written, corrected: true };
  }

  /**
   * Count a purchase stored for the first time, and a refund. A new
   * purchase is compared with the account's other sources. Metrics never
   * fail the write they describe.
   */
  private async counted(
    before: StoreSubscription | null,
    after: StoreSubscription,
    purchase: NewPurchase,
  ): Promise<void> {
    countRefund(before, after);
    if (before !== null) return;
    storeBillingEventsTotal.inc({
      provider: after.provider,
      environment: after.environment,
      kind: "purchase",
    });
    // Sandbox and test purchases are not sales (D8), and a Google plan
    // change continues the purchase it replaced.
    if (
      after.environment !== StoreEnvironment.PRODUCTION ||
      purchase.replacesAnother
    ) {
      return;
    }
    billingPurchasesTotal.inc({
      surface: purchase.surface,
      provider: after.provider,
      tier: after.tier ?? "UNKNOWN",
      interval: after.cycle ?? "UNKNOWN",
    });
    if (!after.userId) return;
    try {
      const [stores, stripe] = await Promise.all([
        this.models.storeSubscription.findByUserId(this.db, after.userId),
        this.stripePlans ? this.stripePlans(after.userId) : null,
      ]);
      countOverlaps(
        after.provider,
        otherSources(stores, stripe, this.now(), after.id),
      );
    } catch (error) {
      storeBillingLogger.warn(
        "Could not compare a store purchase with other billing sources",
        { provider: after.provider, errorType: redactedError(error) },
      );
    }
  }

  /** Google Play, or a retryable refusal when this server has no key. */
  private googlePlay(): GooglePlayAccess {
    if (!this.stores.googlePlay) {
      throw new ServiceUnavailableError(
        "Google Play",
        undefined,
        "This server has no Google Play service account key.",
      );
    }
    return this.stores.googlePlay;
  }

  /**
   * Google's current state of a purchase, or null for a token it refuses.
   * With a `stage`, a refusal or an outage counts as a failed verification.
   */
  private async readPlay(
    play: GooglePlayAccess,
    purchaseToken: string,
    stage?: Exclude<Stage, "reconciliation">,
  ): Promise<GooglePlaySubscription | null> {
    try {
      return await play.publisher.subscription(purchaseToken);
    } catch (error) {
      const refused = error instanceof GooglePlayError && error.refused;
      if (stage) {
        countVerificationFailure(StoreProvider.GOOGLE_PLAY, stage, !refused);
      }
      if (refused) return null;
      throw this.playUnavailable(error);
    }
  }

  private playUnavailable(
    error: unknown,
    hint?: string,
  ): ServiceUnavailableError {
    storeBillingLogger.warn("Google Play Developer API call failed", {
      errorType: redactedError(error),
      ...(error instanceof GooglePlayError && {
        httpStatus: error.httpStatus,
      }),
    });
    return new ServiceUnavailableError("Google Play", 60, hint);
  }

  private async verifyPush(
    play: GooglePlayAccess,
    authorization: string | undefined,
  ): Promise<void> {
    try {
      await play.pushes.verify(authorization);
    } catch (error) {
      if (!(error instanceof GooglePushRefused)) throw error;
      countVerificationFailure(
        StoreProvider.GOOGLE_PLAY,
        "notification",
        error.retryable,
      );
      storeBillingLogger.warn("Google Play notification push refused", {
        retryable: error.retryable,
      });
      if (error.retryable) {
        throw new ServiceUnavailableError(
          "Google Play notification verification",
          60,
        );
      }
      throw new UnauthenticatedError(
        "This push does not carry Google's OIDC token for the Beancount notification subscription.",
      );
    }
  }

  /** The account a purchase's Play Billing account ID names, or null. */
  private async googleAccountOwner(
    subscription: GooglePlaySubscription,
  ): Promise<string | null> {
    const accountId =
      subscription.externalAccountIdentifiers?.obfuscatedExternalAccountId ??
      // A resubscription from Play's subscriptions center carries the
      // expired purchase's identifiers instead.
      subscription.outOfAppPurchaseContext?.expiredExternalAccountIdentifiers
        ?.obfuscatedExternalAccountId;
    if (!accountId) return null;
    const owner = await this.models.billingIdentity.findByGoogleAccountId(
      this.db,
      accountId,
    );
    return owner?.userId ?? null;
  }

  /** The owner of the purchase this one replaced or renewed, or null. */
  private async predecessorOwner(
    subscription: GooglePlaySubscription,
    environment: StoreEnvironment,
  ): Promise<string | null> {
    for (const externalId of [
      replacedToken(subscription),
      subscription.outOfAppPurchaseContext?.expiredPurchaseToken,
    ]) {
      if (!externalId) continue;
      const predecessor = await this.models.storeSubscription.find(this.db, {
        provider: StoreProvider.GOOGLE_PLAY,
        environment,
        externalId,
      });
      if (predecessor?.userId) return predecessor.userId;
    }
    return null;
  }

  /**
   * The subscription a notification names, every part of it verified. Null
   * for a notification about no subscription: Apple's TEST, a renewal
   * extension's summary, an external purchase token.
   */
  private async notificationReading(
    environment: StoreEnvironment,
    notification: ResponseBodyV2DecodedPayload,
  ): Promise<AppStoreReading | null> {
    const data = notification.data;
    const signedTransaction = data?.signedTransactionInfo;
    if (!signedTransaction) return null;
    const transaction =
      await this.stores.appStore.verifier.transaction(signedTransaction);
    if (transaction.environment !== environment) {
      throw new BadUserInputError(
        "This App Store notification mixes sandbox and production data.",
        "signedPayload",
      );
    }
    return {
      environment,
      transaction: transaction.payload,
      renewal: await this.renewalInfo(data.signedRenewalInfo, environment),
      status: typeof data.status === "number" ? data.status : null,
    };
  }

  /**
   * Store Apple's current state of a subscription a notification named, or
   * that another account than its buyer presented. The account its token
   * names owns it; a token nobody has leaves it unclaimed
   * for the first account that presents it (D9). An owner is never replaced,
   * and older state never overwrites newer.
   */
  private async refresh(
    inHand: AppStoreReading,
    stage: Exclude<Stage, "reconciliation">,
  ): Promise<StoreSubscription | null> {
    return this.storeReading(await this.current(inHand), stage);
  }

  /** Store a verified reading for the account its token names, if any. */
  private async storeReading(
    reading: AppStoreReading,
    stage: Exclude<Stage, "reconciliation">,
  ): Promise<StoreSubscription | null> {
    const state = appStoreState(reading, this.now());
    // Nothing outside the catalog grants a plan, so nothing is stored.
    if (!state) {
      countUnknownProduct(
        StoreProvider.APP_STORE,
        stage,
        reading.transaction.productId,
      );
      return null;
    }
    const stored = await this.models.storeSubscription.find(
      this.db,
      purchaseKey(state),
    );
    const row = await this.models.storeSubscription.upsert(this.db, {
      ...state,
      userId: await this.tokenOwner(reading.transaction.appAccountToken),
    });
    await this.counted(stored, row, appStorePurchase(reading.transaction));
    return row;
  }

  /**
   * Apple's current state of the subscription a verified reading belongs to.
   * A fresh read from the App Store Server API when the key is set (D7);
   * otherwise, or when Apple cannot be reached, the reading in hand.
   */
  private async current(inHand: AppStoreReading): Promise<AppStoreReading> {
    const { environment, transaction } = inHand;
    const originalTransactionId = transaction.originalTransactionId;
    if (!this.stores.appStore.reader || !originalTransactionId) return inHand;

    let read: AppStoreSubscriptionRead | null;
    try {
      read = await this.stores.appStore.reader.read(
        environment,
        originalTransactionId,
      );
    } catch (error) {
      storeBillingLogger.warn(
        "App Store Server API read failed; using the signed transaction",
        {
          errorType: redactedError(error),
          ...(error instanceof APIException && {
            httpStatusCode: error.httpStatusCode,
            apiError: error.apiError,
          }),
        },
      );
      return inHand;
    }
    return (
      (await this.verifiedRead(read, environment, originalTransactionId)) ??
      inHand
    );
  }

  /**
   * An App Store Server API read, every part of it verified, or null when
   * Apple has nothing under that original transaction ID.
   */
  private async verifiedRead(
    read: AppStoreSubscriptionRead | null,
    environment: StoreEnvironment,
    originalTransactionId: string,
  ): Promise<AppStoreReading | null> {
    if (!read) return null;
    const latest = await this.stores.appStore.verifier.transaction(
      read.signedTransactionInfo,
    );
    if (
      latest.environment !== environment ||
      latest.payload.originalTransactionId !== originalTransactionId
    ) {
      return null;
    }
    return {
      environment,
      transaction: latest.payload,
      renewal: await this.renewalInfo(read.signedRenewalInfo, environment),
      status: read.status,
    };
  }

  private async renewalInfo(
    signed: string | null | undefined,
    environment: StoreEnvironment,
  ): Promise<AppStoreRenewalInfo | null> {
    return signed
      ? this.stores.appStore.verifier.renewalInfo(signed, environment)
      : null;
  }

  /** The account a StoreKit `appAccountToken` names, or null for none. */
  private async tokenOwner(token: string | undefined): Promise<string | null> {
    if (!token) return null;
    const owner = await this.models.billingIdentity.findByAppleToken(
      this.db,
      token,
    );
    return owner?.userId ?? null;
  }

  /**
   * Apple's verification failure, refused as the caller's input that carried
   * the data, or as a retryable outage when only Apple's revocation check
   * could not be reached.
   */
  private async refusingUnsigned<T>(
    field: "signedTransaction" | "signedPayload",
    run: () => Promise<T>,
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof AppStoreVerificationError)) throw error;
      countVerificationFailure(
        StoreProvider.APP_STORE,
        field === "signedPayload" ? "notification" : "purchase",
        error.retryable,
      );
      if (error.retryable) {
        throw new ServiceUnavailableError("App Store verification", 60);
      }
      throw new BadUserInputError(
        field === "signedPayload"
          ? "This notification is not signed by the App Store for the Beancount app."
          : "This purchase is not signed by the App Store for the Beancount app.",
        field,
      );
    }
  }

  private async ownedElsewhere(
    provider: StoreProvider,
    ownerId: string | null,
  ) {
    const owner = ownerId
      ? await this.models.user.getById(this.db, ownerId)
      : null;
    return new StorePurchaseOwnedElsewhereError(
      provider,
      owner ? maskEmail(owner.email) : null,
    );
  }

  private view(row: StoreSubscription): StorePurchaseView {
    return {
      provider: row.provider,
      environment: row.environment,
      productId: row.productId,
      tier: row.tier,
      interval: row.cycle,
      status: row.status,
      accessEndsAt: row.accessEndsAt,
      willRenew: row.willRenew,
      grantsPlan: grantedTier(row, this.now()) !== null,
    };
  }
}
