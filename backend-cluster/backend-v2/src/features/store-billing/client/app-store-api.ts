import {
  AppStoreServerAPIClient,
  Environment,
} from "@apple/app-store-server-library";
import { StoreEnvironment } from "../data/store-subscription-model";

/**
 * The App Store's current word on one subscription, as Apple signed it. The
 * caller verifies both signatures before trusting either.
 */
export interface AppStoreSubscriptionRead {
  /** Apple's subscription status: 1 active through 5 revoked. */
  status: number;
  signedTransactionInfo: string;
  signedRenewalInfo: string | null;
}

/** Reads a subscription's current state from the App Store Server API. */
export interface IAppStoreSubscriptionReader {
  /** Null when Apple has no subscription under that original transaction. */
  read(
    environment: StoreEnvironment,
    originalTransactionId: string,
  ): Promise<AppStoreSubscriptionRead | null>;
}

/** The In-App Purchase key from App Store Connect (w7/m2/t002). */
export interface AppStoreApiCredentials {
  /** The `.p8` file's contents. */
  privateKey: string;
  keyId: string;
  issuerId: string;
}

class AppStoreServerApiReader implements IAppStoreSubscriptionReader {
  private readonly clients: Record<StoreEnvironment, AppStoreServerAPIClient>;

  constructor(credentials: AppStoreApiCredentials, bundleId: string) {
    const client = (environment: Environment) =>
      new AppStoreServerAPIClient(
        credentials.privateKey,
        credentials.keyId,
        credentials.issuerId,
        bundleId,
        environment,
      );
    this.clients = {
      [StoreEnvironment.PRODUCTION]: client(Environment.PRODUCTION),
      [StoreEnvironment.SANDBOX]: client(Environment.SANDBOX),
    };
  }

  async read(
    environment: StoreEnvironment,
    originalTransactionId: string,
  ): Promise<AppStoreSubscriptionRead | null> {
    const response = await this.clients[environment].getAllSubscriptionStatuses(
      originalTransactionId,
    );
    const latest = (response.data ?? [])
      .flatMap((group) => group.lastTransactions ?? [])
      .find((each) => each.originalTransactionId === originalTransactionId);
    if (!latest?.signedTransactionInfo || latest.status === undefined) {
      return null;
    }
    return {
      status: latest.status,
      signedTransactionInfo: latest.signedTransactionInfo,
      signedRenewalInfo: latest.signedRenewalInfo ?? null,
    };
  }
}

/** A reader when the whole key is configured; null otherwise. */
export function appStoreSubscriptionReader(
  credentials: AppStoreApiCredentials,
  bundleId: string,
): IAppStoreSubscriptionReader | null {
  const { privateKey, keyId, issuerId } = credentials;
  return privateKey && keyId && issuerId
    ? new AppStoreServerApiReader(credentials, bundleId)
    : null;
}
