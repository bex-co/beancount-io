import {
  androidpublisher,
  type androidpublisher_v3,
  auth,
} from "@googleapis/androidpublisher";
import { logger } from "@/shared/logger";

const googlePlayLogger = logger.child({ module: "google-play-api" });

/** What `purchases.subscriptionsv2.get` returns for one purchase token. */
export type GooglePlaySubscription =
  androidpublisher_v3.Schema$SubscriptionPurchaseV2;

/**
 * A Google Play Developer API call failed. `refused` when Google answered
 * that it has no such purchase of this app (400, 404 or 410), so the same
 * token will never succeed; otherwise Google could not be reached or did not
 * accept the backend's credentials, and the call may succeed later.
 */
export class GooglePlayError extends Error {
  constructor(
    readonly refused: boolean,
    readonly httpStatus: number | null,
  ) {
    super(
      refused
        ? "Google Play has no purchase of this app under that token"
        : "Google Play could not be reached",
    );
    this.name = "GooglePlayError";
  }
}

/** The Play Developer API calls the backend makes (ADR 001 D7, D10). */
export interface IGooglePlayPublisher {
  /** Google's current state of the subscription a purchase token names. */
  subscription(purchaseToken: string): Promise<GooglePlaySubscription>;
  /** Tell Google the purchase is granted, so it is not refunded (D7). */
  acknowledge(productId: string, purchaseToken: string): Promise<void>;
  /** Stop the subscription renewing; access lasts to the period's end (D10). */
  cancelRenewal(purchaseToken: string): Promise<void>;
}

/** Google's answers that name the token, not the call, as the problem. */
const REFUSALS = new Set([400, 404, 410]);

function httpStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const { status, response } = error as {
    status?: unknown;
    response?: { status?: unknown };
  };
  if (typeof response?.status === "number") return response.status;
  return typeof status === "number" ? status : null;
}

async function calling<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const status = httpStatus(error);
    throw new GooglePlayError(status !== null && REFUSALS.has(status), status);
  }
}

export class GooglePlayDeveloperApi implements IGooglePlayPublisher {
  constructor(
    private readonly packageName: string,
    private readonly api: androidpublisher_v3.Androidpublisher,
  ) {}

  async subscription(purchaseToken: string): Promise<GooglePlaySubscription> {
    const { data } = await calling(() =>
      this.api.purchases.subscriptionsv2.get({
        packageName: this.packageName,
        token: purchaseToken,
      }),
    );
    return data;
  }

  async acknowledge(productId: string, purchaseToken: string): Promise<void> {
    await calling(() =>
      this.api.purchases.subscriptions.acknowledge({
        packageName: this.packageName,
        subscriptionId: productId,
        token: purchaseToken,
      }),
    );
  }

  async cancelRenewal(purchaseToken: string): Promise<void> {
    await calling(() =>
      this.api.purchases.subscriptionsv2.cancel({
        packageName: this.packageName,
        token: purchaseToken,
        requestBody: {
          // The account holder asked for it by deleting the account; access
          // lasts to the end of the period already paid for.
          cancellationContext: {
            cancellationType: "USER_REQUESTED_STOP_RENEWALS",
          },
        },
      }),
    );
  }
}

/** The fields of a Google Cloud service account's JSON key the API needs. */
export interface GooglePlayServiceAccount {
  clientEmail: string;
  privateKey: string;
}

/**
 * The service account a JSON key names, or null when the key is empty or is
 * not a service account key.
 */
export function parseServiceAccountKey(
  json: string,
): GooglePlayServiceAccount | null {
  if (!json) return null;
  try {
    const key = JSON.parse(json) as {
      client_email?: unknown;
      private_key?: unknown;
    };
    if (
      typeof key.client_email === "string" &&
      typeof key.private_key === "string"
    ) {
      return { clientEmail: key.client_email, privateKey: key.private_key };
    }
  } catch {
    // Reported below, without the key's text.
  }
  googlePlayLogger.error(
    "GOOGLE_PLAY_SERVICE_ACCOUNT_KEY is not a service account's JSON key; Google Play purchases are refused as unavailable",
  );
  return null;
}

/** The Play Developer API as `account`, for the app `packageName`. */
export function googlePlayDeveloperApi(
  account: GooglePlayServiceAccount,
  packageName: string,
): IGooglePlayPublisher {
  return new GooglePlayDeveloperApi(
    packageName,
    androidpublisher({
      version: "v3",
      auth: new auth.GoogleAuth({
        credentials: {
          client_email: account.clientEmail,
          private_key: account.privateKey,
        },
        scopes: ["https://www.googleapis.com/auth/androidpublisher"],
      }),
      timeout: 15_000,
    }),
  );
}
