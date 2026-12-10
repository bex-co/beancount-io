import {
  createRemoteJWKSet,
  errors as joseErrors,
  type JWTVerifyGetKey,
  jwtVerify,
} from "jose";

/** Google signs the OIDC tokens Pub/Sub attaches to authenticated pushes. */
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const GOOGLE_SIGNING_KEYS = new URL(
  "https://www.googleapis.com/oauth2/v3/certs",
);

/**
 * The push was not signed by Google for this endpoint and sender.
 * `retryable` when only Google's signing keys could not be fetched, so the
 * same push may verify later.
 */
export class GooglePushRefused extends Error {
  constructor(readonly retryable: boolean) {
    super(
      retryable
        ? "Google's signing keys could not be fetched"
        : "The push does not carry Google's OIDC token for this endpoint",
    );
    this.name = "GooglePushRefused";
  }
}

/**
 * Checks the OIDC token on a Pub/Sub push (ADR 001 D7): Google's signature,
 * the endpoint as its audience, and the push subscription's service account
 * as its verified sender.
 */
export interface IGooglePushVerifier {
  /** Resolves for a genuine push; throws `GooglePushRefused` otherwise. */
  verify(authorization: string | undefined): Promise<void>;
}

export interface GooglePushVerifierOptions {
  /** The push endpoint's URL, which the push subscription sets as audience. */
  audience: string;
  /** The service account the push subscription signs as. */
  serviceAccount: string;
  /** Google's signing keys; tests pass their own. */
  keys?: JWTVerifyGetKey;
}

const BEARER = /^Bearer\s+(\S+)$/i;

export class GooglePushVerifier implements IGooglePushVerifier {
  private readonly keys: JWTVerifyGetKey;

  constructor(private readonly options: GooglePushVerifierOptions) {
    this.keys = options.keys ?? createRemoteJWKSet(GOOGLE_SIGNING_KEYS);
  }

  async verify(authorization: string | undefined): Promise<void> {
    const token = BEARER.exec(authorization?.trim() ?? "")?.[1];
    if (!token) throw new GooglePushRefused(false);

    let claims: Record<string, unknown>;
    try {
      ({ payload: claims } = await jwtVerify(token, this.keys, {
        issuer: GOOGLE_ISSUERS,
        audience: this.options.audience,
        algorithms: ["RS256"],
        clockTolerance: 60,
      }));
    } catch (error) {
      throw new GooglePushRefused(
        !(error instanceof joseErrors.JOSEError) ||
          error instanceof joseErrors.JWKSTimeout,
      );
    }
    if (
      claims.email !== this.options.serviceAccount ||
      claims.email_verified !== true
    ) {
      throw new GooglePushRefused(false);
    }
  }
}
