import {
  AppStoreServerAPIClient,
  type Status,
} from "@apple/app-store-server-library";
import type { AppStoreApiConfig } from "@/config/config";
import type { StoreEnvironment } from "../data/store-subscription-model";
import { perEnvironment } from "./app-store-verifier";

/**
 * The App Store's current word on one subscription, as Apple signed it. The
 * caller verifies both signatures before trusting either.
 */
export interface AppStoreSubscriptionRead {
  status: Status;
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

class AppStoreServerApiReader implements IAppStoreSubscriptionReader {
  private readonly clients: Record<StoreEnvironment, AppStoreServerAPIClient>;

  constructor(credentials: AppStoreApiConfig, bundleId: string) {
    this.clients = perEnvironment(
      (environment) =>
        new AppStoreServerAPIClient(
          credentials.privateKey,
          credentials.keyId,
          credentials.issuerId,
          bundleId,
          environment,
        ),
    );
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
  credentials: AppStoreApiConfig,
  bundleId: string,
): IAppStoreSubscriptionReader | null {
  const { privateKey, keyId, issuerId } = credentials;
  return privateKey && keyId && issuerId
    ? new AppStoreServerApiReader(credentials, bundleId)
    : null;
}
