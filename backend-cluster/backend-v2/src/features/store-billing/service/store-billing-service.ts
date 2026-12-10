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
} from "@/shared/errors";
import { logger } from "@/shared/logger";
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
  type StoreEnvironment,
  StoreProvider,
  type StoreSubscription,
  type StoreSubscriptionStatus,
} from "../data/store-subscription-model";
import { type AppStoreReading, appStoreState } from "./app-store-state";
import { grantedTier } from "./store-subscription-grant";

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

export interface IStoreBillingService {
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
    private readonly appStore: AppStoreAccess,
    private readonly now: () => Date = () => new Date(),
  ) {}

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
    if (input.provider !== StoreProvider.APP_STORE) {
      throw new BadUserInputError(
        "Google Play purchases cannot be confirmed yet.",
        "provider",
      );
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
      await this.appStore.verifier.transaction(signed);
    // The token StoreKit carried names the account that bought (D4).
    const buyer = await this.tokenOwner(transaction.appAccountToken);
    if (buyer && buyer !== identity.userId) {
      throw await this.ownedElsewhere(buyer);
    }

    const state = appStoreState(
      await this.current({
        environment,
        transaction,
        renewal: null,
        status: null,
      }),
      this.now(),
    );
    if (!state) {
      throw new BadUserInputError(
        "This App Store product does not sell a Beancount plan.",
        "signedTransaction",
      );
    }
    const key = {
      provider: state.provider,
      environment: state.environment,
      externalId: state.externalId,
    };
    const stored = await this.models.storeSubscription.find(this.db, key);
    if (stored?.userId && stored.userId !== identity.userId) {
      throw await this.ownedElsewhere(stored.userId);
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
      throw await this.ownedElsewhere(row.userId);
    }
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
      await this.appStore.verifier.notification(signed);
    if (!notification.notificationUUID) {
      throw new BadUserInputError(
        "This App Store notification has no notificationUUID.",
        "signedPayload",
      );
    }
    const inHand = await this.notificationReading(environment, notification);
    const { event } = await this.models.storeBillingEvent.record(this.db, {
      provider: StoreProvider.APP_STORE,
      environment,
      externalEventId: notification.notificationUUID,
      payload: redactedNotification(notification, inHand?.transaction ?? null),
    });
    // A new event is never processed yet; this is a redelivery.
    if (event.processedAt) return;

    const outcome = {
      notificationType: notification.notificationType,
      subtype: notification.subtype,
      environment,
    };
    try {
      // A notification only says that something changed: what changed is
      // read again from Apple (D3).
      const row = inHand ? await this.refresh(inHand) : null;
      await this.models.storeBillingEvent.markProcessed(this.db, event.id);
      storeBillingLogger.info("App Store notification processed", {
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
      storeBillingLogger.warn("App Store notification failed", {
        ...outcome,
        errorType,
      });
      throw error;
    }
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
      await this.appStore.verifier.transaction(signedTransaction);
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
   * Store Apple's current state of a subscription a notification named. The
   * account its token names owns it; a token nobody has leaves it unclaimed
   * for the first account that presents it (D9). An owner is never replaced,
   * and older state never overwrites newer.
   */
  private async refresh(
    inHand: AppStoreReading,
  ): Promise<StoreSubscription | null> {
    const reading = await this.current(inHand);
    const state = appStoreState(reading, this.now());
    // Nothing outside the catalog grants a plan, so nothing is stored.
    if (!state) return null;
    return this.models.storeSubscription.upsert(this.db, {
      ...state,
      userId: await this.tokenOwner(reading.transaction.appAccountToken),
    });
  }

  /**
   * Apple's current state of the subscription a verified reading belongs to.
   * A fresh read from the App Store Server API when the key is set (D7);
   * otherwise, or when Apple cannot be reached, the reading in hand.
   */
  private async current(inHand: AppStoreReading): Promise<AppStoreReading> {
    const { environment, transaction } = inHand;
    const originalTransactionId = transaction.originalTransactionId;
    if (!this.appStore.reader || !originalTransactionId) return inHand;

    let read: AppStoreSubscriptionRead | null;
    try {
      read = await this.appStore.reader.read(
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
    if (!read) return inHand;

    const latest = await this.appStore.verifier.transaction(
      read.signedTransactionInfo,
    );
    if (
      latest.environment !== environment ||
      latest.payload.originalTransactionId !== originalTransactionId
    ) {
      return inHand;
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
      ? this.appStore.verifier.renewalInfo(signed, environment)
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

  private async ownedElsewhere(ownerId: string | null) {
    const owner = ownerId
      ? await this.models.user.getById(this.db, ownerId)
      : null;
    return new StorePurchaseOwnedElsewhereError(
      StoreProvider.APP_STORE,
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
