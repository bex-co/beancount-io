import {
  Environment,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
  type ResponseBodyV2DecodedPayload,
  SignedDataVerifier,
  VerificationException,
  VerificationStatus,
} from "@apple/app-store-server-library";
import { StoreEnvironment } from "../data/store-subscription-model";

export type AppStoreTransaction = JWSTransactionDecodedPayload;
export type AppStoreRenewalInfo = JWSRenewalInfoDecodedPayload;

/** Apple-signed data, and the App Store environment that signed it. */
export interface Verified<T> {
  environment: StoreEnvironment;
  payload: T;
}

/**
 * Checks App Store signatures (ADR 001 D7): the certificate chain up to
 * Apple's root, the app's bundle ID, and the environment. Anything it returns
 * was signed by Apple for this app.
 */
export interface IAppStoreVerifier {
  transaction(signed: string): Promise<Verified<AppStoreTransaction>>;
  renewalInfo(
    signed: string,
    environment: StoreEnvironment,
  ): Promise<AppStoreRenewalInfo>;
  notification(signed: string): Promise<Verified<ResponseBodyV2DecodedPayload>>;
}

/**
 * Apple's signature was not accepted. `retryable` when only the revocation
 * check failed to reach Apple, so the same data may verify later.
 */
export class AppStoreVerificationError extends Error {
  constructor(readonly retryable: boolean) {
    super(
      retryable
        ? "Apple's certificate revocation check could not be reached"
        : "The data is not signed by the App Store for this app",
    );
    this.name = "AppStoreVerificationError";
  }
}

export interface AppStoreVerifierOptions {
  /** PEM certificates the chain must end in: Apple's root, or a test root. */
  rootCertificates: readonly string[];
  bundleId: string;
  appAppleId: number;
  /**
   * Ask Apple whether a certificate was revoked, and check certificate dates
   * against today. Off, the dates are checked at the signing date instead.
   */
  onlineChecks: boolean;
}

const refusal = (error: unknown) =>
  new AppStoreVerificationError(
    error instanceof VerificationException &&
      error.status === VerificationStatus.RETRYABLE_VERIFICATION_FAILURE,
  );

async function verified<T>(verify: () => Promise<T>): Promise<T> {
  try {
    return await verify();
  } catch (error) {
    throw refusal(error);
  }
}

/** One `make` per App Store environment Beancount accepts (D8). */
export function perEnvironment<T>(
  make: (environment: Environment) => T,
): Record<StoreEnvironment, T> {
  return {
    [StoreEnvironment.PRODUCTION]: make(Environment.PRODUCTION),
    [StoreEnvironment.SANDBOX]: make(Environment.SANDBOX),
  };
}

export class AppStoreVerifier implements IAppStoreVerifier {
  private readonly verifiers: Record<StoreEnvironment, SignedDataVerifier>;

  constructor(options: AppStoreVerifierOptions) {
    const roots = options.rootCertificates.map((pem) => Buffer.from(pem));
    this.verifiers = perEnvironment(
      (environment) =>
        new SignedDataVerifier(
          roots,
          options.onlineChecks,
          environment,
          options.bundleId,
          options.appAppleId,
        ),
    );
  }

  transaction(signed: string) {
    return this.inEither((each) => each.verifyAndDecodeTransaction(signed));
  }

  renewalInfo(signed: string, environment: StoreEnvironment) {
    return verified(() =>
      this.verifiers[environment].verifyAndDecodeRenewalInfo(signed),
    );
  }

  notification(signed: string) {
    return this.inEither((each) => each.verifyAndDecodeNotification(signed));
  }

  /**
   * Production and sandbox data are signed alike, and each verifier accepts
   * only its own environment. Production goes first. Data it refuses only
   * for naming another environment or app identity (a sandbox notification
   * carries no Apple ID) is checked again, in full, as sandbox data, which
   * App Review and TestFlight buy with (D8). Xcode and local StoreKit test
   * data match neither.
   */
  private async inEither<T>(
    verify: (verifier: SignedDataVerifier) => Promise<T>,
  ): Promise<Verified<T>> {
    try {
      return {
        environment: StoreEnvironment.PRODUCTION,
        payload: await verify(this.verifiers[StoreEnvironment.PRODUCTION]),
      };
    } catch (error) {
      const maybeSandbox =
        error instanceof VerificationException &&
        (error.status === VerificationStatus.INVALID_ENVIRONMENT ||
          error.status === VerificationStatus.INVALID_APP_IDENTIFIER);
      if (!maybeSandbox) throw refusal(error);
    }
    return {
      environment: StoreEnvironment.SANDBOX,
      payload: await verified(() =>
        verify(this.verifiers[StoreEnvironment.SANDBOX]),
      ),
    };
  }
}
